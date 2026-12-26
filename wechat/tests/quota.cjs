const appid = require('../project.config.json').appid
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const { createRequire } = require('node:module')
const entry = require.resolve('../cloudfunctions/mageChatOcr/index.js')
const local = createRequire(entry)
const { reserve } = local('./quota')
const sample = fs.readFileSync(__dirname + '/fixtures/unread.png','base64')
const doc = new Map()
let serial = Promise.resolve(), writes = 0
const db = {
  collection(name) {
    assert.equal(name, 'mage_ocr_quota')
    return { doc(id) {
      return {
        async get() { return { data:structuredClone(doc.get(id)) } },
        async set(next) { writes++; doc.set(id, structuredClone(next)) }
      }
    } }
  },
  runTransaction(fn) {
    const result = serial.then(()=>fn(db))
    serial = result.catch(()=>{})
    return result
  }
}
module.exports = async function quotaTests() {
  const limit = process.env.MAGE_OCR_DAILY_LIMIT
  const logs = []
  const warn = console.warn
  let calls = 0
  const context = { WX_APPID:appid, WX_OPENID:'private_user' }
  const sdk = { getCloudbaseContext:()=>context, init:()=>({ database:()=>db }) }
  const sandbox = {
    exports:{}, process, console,
    require(name) {
      if (name==='@cloudbase/node-sdk') return sdk
      if (name==='./chat-ocr') return { ...local(name), async recognizeChat() {
        calls++
        if(calls===1) throw Error('private_user')
        return { rows:[] }
      } }
      return local(name)
    }
  }
  vm.runInNewContext(fs.readFileSync(entry,'utf8'),sandbox)
  const run=sandbox.exports.main
  const event={action:'chatOcr',imageBase64:sample,requestId:'one-click-1',owner:'forged'}
  const retry={...event,retry:true}
  try {
    console.warn=(...args)=>logs.push(args)
    process.env.MAGE_OCR_DAILY_LIMIT='1'
    assert.equal((await run({...event,action:'list'})).ok,false)
    assert.equal((await run({...event,imageBase64:'invalid'})).ok,false)
    for (const imageBase64 of ['/9j/A','/9j/==','iVBORw0KGgoAA',sample.slice(0,-4),sample.slice(0,-2)+'==A=']) {
      assert.equal((await run({...event,imageBase64})).ok,false)
    }
    assert.equal(writes,0)
    delete process.env.MAGE_APPID
    assert.equal((await run(event)).ok,false)
    process.env.MAGE_APPID=appid
    context.WX_APPID='wrong'
    assert.equal((await run(event)).ok,false)
    context.WX_APPID=appid
    context.WX_OPENID=''
    assert.equal((await run({...event,WX_OPENID:'forged'})).ok,false)
    assert.equal(calls+writes,0)
    context.WX_OPENID='private_user'
    const failure=await run(event)
    assert(!failure.ok && !failure.message.includes('private_user'))
    assert.equal((await run({...retry,imageBase64:fs.readFileSync(__dirname+'/fixtures/light.png','base64')})).code,'OCR_DAILY_LIMIT')
    assert.equal((await run(retry)).ok,true)
    assert.equal((await run(retry)).code,'OCR_DAILY_LIMIT')
    assert.equal(calls,2)
    assert.deepEqual([...doc.values()][0].recent,[])
    assert(!JSON.stringify([...doc.values()]).includes(sample))
    const at=Date.parse('2026-12-26T15:59:59Z')
    const consume=(id,t=at,data=event)=>reserve(()=>db,id,data,t)
    // PG Document 首次事务读取不存在的文档会抛 DOCUMENT_NOT_FOUND。
    for (const throws of [true, false]) {
      const owner = 'first-read-' + throws
      const firstRead = () => ({runTransaction: fn=>db.runTransaction(tx=>fn({
        collection: name=>({doc(id){
          const ref=tx.collection(name).doc(id)
          return {...ref,async get(){
            const result=await ref.get()
            if(result.data)return result
            const error=Object.assign(Error('document not found'),{code:'DOCUMENT_NOT_FOUND'})
            if(throws)throw error
            return error
          }}
        }})
      }))})
      assert.equal(await reserve(firstRead,owner,event,at),null)
      assert.equal(await reserve(firstRead,owner,retry,at+100),null)
      assert.equal(await reserve(firstRead,owner,retry,at+200),'OCR_DAILY_LIMIT')
      assert.equal(doc.get(owner+'_20261226').count,1)
    }
    const failedWrite=()=>({runTransaction:fn=>fn({collection:()=>({doc:()=>({
      get:async()=>{throw Object.assign(Error('document not found'),{code:'PERMISSION_DENIED'})},
      set:async()=>assert.fail('permission denied must not write')
    })})})})
    await assert.rejects(reserve(failedWrite,'blocked',event,at),{code:'PERMISSION_DENIED'})
    console.log('PASS: first PG document, missing previous day, quota and denied access')
    const results=await Promise.all(Array.from({length:10},()=>consume('atomic')))
    assert.equal(results.filter(r=>r===null).length,1)
    assert.equal( doc.get('atomic_20261226').count,1)
    assert.equal(await consume('atomic',at+1000),null)
    assert.equal(doc.get('atomic_20261227').count,1)
    assert.equal(await consume('atomic',at+50000,retry),'OCR_DAILY_LIMIT')
    assert.equal(await consume('midnight'),null)
    assert.equal(await consume('midnight',at+1200,retry),null)
    assert.equal(doc.get('midnight_20261226').count,1)
    assert(!doc.has('midnight_20261227'))
    assert.equal(await consume('midnight',at+1400,{...event,requestId:'next-day'}),null)
    assert.equal(doc.get('midnight_20261227').count,1)
    for (const delay of [100,1200]) {
      const owner = 'reversed'+delay
      let resume
      const slow = reserve(()=>({runTransaction(fn) {
        return new Promise(resolve=>{resume=()=>resolve(db.runTransaction(fn))})
      }}),owner,event,at)
      assert.equal(await consume(owner,at+delay,retry),null)
      resume()
      assert.equal(await slow,null)
      const data=doc.get(owner+(delay===100?'_20261226':'_20261227'))
      assert.equal(data.count,1)
      assert.deepEqual(data.recent,[])
      assert.equal(await consume(owner,at+delay+1,retry),'OCR_DAILY_LIMIT')
    }
    const midday=at-60000
    assert.equal(await consume('expire',midday),null)
    const expiry=doc.get('expire_20261226').expiresAt
    assert.equal(await consume('expire',midday+45000,retry),'OCR_DAILY_LIMIT')
    assert.deepEqual(doc.get('expire_20261226').recent,[])
    assert.equal(doc.get('expire_20261226').count,1)
    assert.equal(expiry.toISOString(),'2026-12-27T16:00:00.000Z')
    process.env.MAGE_OCR_DAILY_LIMIT='3'
    // 重试时延长的保护期可能越过第二天零点后的第 45 秒。
    for (const start of [at, midday - 60000]) {
      const owner='guard'+start
      for (const [elapsed,data] of [[0,event],[11000,retry],[46100,event],[47000,retry]]) {
        assert.equal(await consume(owner,start+elapsed,data),null)
      }
      const total = [...doc].filter(([id])=>id.startsWith(owner+'_')).reduce((n,[,data])=>n+data.count,0)
      assert.equal(total,3)
    }
    for (const first of [true,false]) {
      const owner='alternate'+first
      const outcomes=await Promise.all(Array.from({length:8},(_,i)=>
        consume(owner,midday+i, (i%2===0)===first ? event : retry)))
      assert.deepEqual(outcomes.slice(0,4),[null,null,null,null])
      assert(outcomes.slice(4).every(code=>code==='OCR_DAILY_LIMIT'))
      assert.equal(doc.get(owner+'_20261226').count,3)
      assert.deepEqual(doc.get(owner+'_20261226').recent,[])
    }
    delete process.env.MAGE_OCR_DAILY_LIMIT
    for (let i=0;i<30;i++) assert.equal(await consume('standard'),null)
    assert.equal(await consume('standard'),'OCR_DAILY_LIMIT')
    const missing=()=>{throw Object.assign(Error('private_user'),{code:'DATABASE_COLLECTION_NOT_EXIST'})}
    for(let i=0;i<6;i++) assert.equal(await reserve(missing,'local',event,at),null)
    assert.equal(await reserve(missing,'local',event,at),'OCR_MINUTE_LIMIT')
    assert.equal(await reserve(missing,'local',event,at+60000),null)
    await assert.rejects(reserve(()=>{throw Error('permission denied')},'limited',event),/permission denied/)
    for (const error of [
      Object.assign(Error('collection does not exist or permission denied'),{code:'PERMISSION_DENIED'}),
      Object.assign(Error('collection does not exist'),{code:'UNAVAILABLE'}),
      Error('collection does not exist or permission denied')
    ]) await assert.rejects(reserve(()=>{throw error},'blocked',event), e=>e===error)
    assert.equal(await reserve(missing,'minute',event,at),null)
    const fresh={...event,requestId:'late-in-minute'}
    assert.equal(await reserve(missing,'minute',fresh,at+59000),null)
    assert.equal(await reserve(missing,'minute',{...fresh,retry:true},at+60200),null)
    for (let i=0;i<6;i++) assert.equal(await reserve(missing,'minute',event,at+60300),null)
    assert.equal(await reserve(missing,'minute',fresh,at+61000),'OCR_MINUTE_LIMIT')
    console.log('PASS: preflight, reversed transactions, replay, midnight and minute boundaries, cleanup, denied access')
    process.env.MAGE_OCR_DAILY_LIMIT='0'
    assert.equal(await reserve(()=>{throw Error('should not open DB')},'off',event),null)
    assert(logs.every(r=>r.length===1 && ['ocr_unavailable','ocr_quota_collection_missing'].includes(r[0])))
    console.log('PASS: OCR identity, quota, concurrent attempts, automatic retry, rollover, safe logs and fallback')
  } finally {
    console.warn=warn
    if(limit===undefined) delete process.env.MAGE_OCR_DAILY_LIMIT
    else process.env.MAGE_OCR_DAILY_LIMIT=limit
  }
}
