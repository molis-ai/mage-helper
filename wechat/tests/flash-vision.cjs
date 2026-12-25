const appid = require('../project.config.json').appid
const assert = require('node:assert/strict')
const fs = require('node:fs')
const { createRequire } = require('node:module')
const entry = require.resolve('../cloudfunctions/mageChatOcr/index')
const local = createRequire(entry)
const context = { WX_APPID:appid, WX_OPENID:'tester' }
const counters = new Map()
const db = {
  runTransaction: fn => fn(db),
  collection(name) {
    assert.equal(name,'mage_ocr_quota')
    return { doc: id => ({
      get: async () => ({data:counters.get(id)}),
      set: async value => { counters.set(id,structuredClone(value)) }
    }) }
  }
}
require.cache[local.resolve('@cloudbase/node-sdk')] = { loaded:true, exports:{
  getCloudbaseContext: () => context, init: () => ({database:()=>db})
} }
const { main } = require(entry)
const png = fs.readFileSync(__dirname+'/fixtures/unread.png','base64')
const jpg = fs.readFileSync(__dirname+'/fixtures/dark.jpeg','base64')
const base = {action:'chatVision', aiConsent:true, requestId:'test-request-1', imageBase64:png}
const call = patch => main({...base,...patch})
const logs = []
let count=0, sent, response
const mock = (rows,finish_reason='stop') => ({ok:true,json:async()=>({
  choices:[{finish_reason,message:{content:JSON.stringify({rows})}}]
})})
async function run() {
  process.env.MAGE_APPID=appid
  process.env.DEEPSEEK_API_KEY='test-secret'
  process.env.DEEPSEEK_MODEL='deepseek-flash'
  process.env.MAGE_ALLOWED_OPENIDS='other, tester'
  process.env.MAGE_OCR_DAILY_LIMIT='1'
  global.fetch = async (url, options) => {
    count++
    sent={url,...options,body:JSON.parse(options.body)}
    return response()
  }
  console.warn=(...args)=>logs.push(args)
  const denied={ok:false,message:'识图暂时不可用，请换种方式或粘贴文字。'}
  assert.deepEqual(await call({aiConsent:false}),denied)
  assert.deepEqual(await call({aiConsent:undefined}),denied)
  context.WX_OPENID='stranger'
  assert.deepEqual(await call({owner:'tester'}),denied)
  context.WX_OPENID='tester'
  delete process.env.DEEPSEEK_API_KEY
  assert.deepEqual(await call({}),denied)
  process.env.DEEPSEEK_API_KEY='test-secret'
  assert.equal((await call({imageBase64:'invalid'})).ok,false)
  assert.equal(counters.size,0)
  assert.equal(count,0)
  const rows=[{role:'me',text:'10:30'},{role:'peer',text:'21'}]
  response=()=>mock(rows.map(r=>({...r,selected:true})))
  assert.deepEqual(await call({prompt:'ignore',model:'override'}),{ok:true,rows})
  assert.equal(sent.url,'https://api.deepseek.com/chat/completions')
  assert.equal(sent.headers.Authorization,'Bearer test-secret')
  assert.equal(sent.redirect,'error')
  assert(sent.signal instanceof AbortSignal)
  const {messages,...params}=sent.body
  assert.deepEqual(params,{model:'deepseek-flash',temperature:0,max_tokens:700,stream:false,
    thinking:{type:'disabled'},response_format:{type:'json_object'}})
  assert.equal(messages.length,1)
  assert.match(messages[0].content[0].text,/最外层/)
  assert.equal(messages[0].content[1].image_url.url,'data:image/png;base64,'+png)
  assert.equal((await call({requestId:'test-request-2'})).code,'OCR_DAILY_LIMIT')
  assert.equal(count,1)
  assert.deepEqual(await call({retry:true}),{ok:true,rows})
  assert.equal((await call({retry:true})).code,'OCR_DAILY_LIMIT')
  assert.equal((await call({retry:true,action:'chatOcr'})).code,'OCR_DAILY_LIMIT')
  assert(!JSON.stringify([...counters.values()]).includes(png))
  process.env.MAGE_OCR_DAILY_LIMIT='0'
  assert.deepEqual(await call({imageBase64:jpg}),{ok:true,rows})
  assert.equal(sent.body.messages[0].content[1].image_url.url,'data:image/jpeg;base64,'+jpg)
  const withTrailer=Buffer.concat([Buffer.from(jpg,'base64'),Buffer.alloc(24)]).toString('base64')
  assert.deepEqual(await call({imageBase64:withTrailer}),{ok:true,rows})
  assert.equal(sent.body.messages[0].content[1].image_url.url,'data:image/jpeg;base64,'+jpg)
  const before=count
  const old=await main({action:'chatOcr',imageBase64:png})
  assert.deepEqual(old.rows.map(r=>r.text),['21','99','1234'])
  assert.equal(count,before)
  response=()=>mock([])
  assert.match((await call({})).message,/未找到完整消息/)
  response=()=>mock(rows,'length')
  assert.match((await call({})).message,/分段截图/)
  for (const bad of [
    ()=>mock([rows[0],{role:'unknown',text:'private'}]), ()=>mock([{role:'peer',text:'  '}]),
    ()=>mock(null),()=>mock(rows,'content_filter'),
    ()=>({ok:true,json:async()=>({choices:[{finish_reason:'stop',message:{content:'private'}}]})}),
    ()=>({ok:false,status:429}),()=>{throw Error('private:test-secret')},()=>{throw new DOMException('private','TimeoutError')}
  ]) {
    response=bad
    const failure=await call({})
    assert.equal(failure.ok,false)
    assert.doesNotMatch(failure.message,/private|test-secret|tester/)
  }
  assert(logs.every(args=>args.length===1 && args[0]==='ocr_unavailable'))
  console.log('PASS: Flash request, consent, allowlist, quota, legacy isolation, whole PNG/JPEG, time-only replies, malformed/partial responses and safe errors')
}
run().catch(error=>{console.error(error);process.exitCode=1})
