// 无网络验收。真实页面和 mageCases 入口，替换微信、数据库、DeepSeek HTTP。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const root = path.resolve(__dirname, '../cloudfunctions/mageCases')
const appid = require('../project.config.json').appid
let now = Date.parse('2026-02-01T15:59:00Z')
Date.now = () => now
let user = 'alice', failQuota = false, failCommit = false
let tables = { mage_cases: new Map(), mage_turns: new Map(), mage_ai_quota: new Map(), mage_workspace: new Map() }
function collection(data, name) {
  const table = data[name]
  return {
    async add(record) {
      const id = 'legacy_' + table.size
      table.set(id, structuredClone({ ...record, _id:id }))
      return { id }
    },
    doc(id) {
      return {
        async get() {
          if (name === 'mage_ai_quota' && failQuota) throw Error('permission denied')
          if (!table.has(id)) throw Object.assign(Error('not found'), { code: 'DOCUMENT_NOT_FOUND' })
          return { data: structuredClone(table.get(id)) }
        },
        async remove() { table.delete(id) },
        async set(row) {
          if (name === 'mage_ai_quota' && failCommit && !row.pending && row.count > 0) {
            failCommit = false
            throw Error('write failed')
          }
          table.set(id, structuredClone({ ...row, _id: id }))
        }
      }
    },
    where(query) {
      const rows = [...table.values()].filter(r => Object.keys(query).every(k => typeof query[k] === 'function' ? query[k](r[k]) : query[k] === r[k]))
      return {
        offset: 0, size: rows.length,
        orderBy(key, direction) {
          rows.sort((a, b) => (a[key] - b[key]) * (direction === 'asc' ? 1 : -1))
          return this
        },
        skip(n) { this.offset = n; return this },
        limit(n) { this.size = n; return this },
        field() { return this },
        async get() {
          if (name === 'mage_turns') turnReads.push([this.offset, this.size])
          return { data: structuredClone(rows.slice(this.offset, this.offset + this.size)) }
        }
      }
    }
  }
}
const turnReads = []
let serial = Promise.resolve()
const db = {
  command: { in: ids => value => ids.includes(value) },
  collection: name => collection(tables, name),
  runTransaction(fn) {
    const work = serial.then(async () => {
      const copy = structuredClone(tables)
      const result = await fn({ collection: name => collection(copy, name) })
      tables = copy
      return result
    })
    serial = work.catch(() => {})
    return work
  }
}
const sdk = { init: () => ({ database: () => db }),
  getCloudbaseContext: () => ({ WX_APPID: appid, WX_OPENID: user }) }
const sandbox = { exports: {}, console, process: { env: { MAGE_APPID: appid } }, require: name =>
  name === '@cloudbase/node-sdk' ? sdk : require(path.join(root, name)) }
vm.runInNewContext(fs.readFileSync(path.join(root, 'index.js'), 'utf8'), sandbox)
const invoke = sandbox.exports.main
Object.assign(process.env, { DEEPSEEK_API_KEY: 'mock', DEEPSEEK_MODEL: 'mock', MAGE_ALLOWED_OPENIDS: 'alice,bob' })
delete process.env.MAGE_AI_DAILY_LIMIT
let fault, onModel, prompts = []
global.fetch = async (url, opts) => {
  const context = JSON.parse(JSON.parse(opts.body).messages[1].content)
  prompts.push(context)
  if (onModel) await onModel()
  if (fault === 'timeout') throw Object.assign(Error('timeout'), {name:'TimeoutError'})
  if (fault === 'http') return { ok:false, status:429 }
  const advice = fault === 'needs-fact' ? { missing:['周几必须交？'] } :
    fault === 'hints' ? { judge:'一句判断', speech:'可发的话', steps:['约时间'], personHint:'小陈', projectHint:'编的项目' } :
    context.question ? { answer: '先查原定交付时间。' } : { judge:'判断', steps:['确认时间'], speech:'第' + prompts.length + '次建议' }
  return { ok:true, json:async () => ({ choices: [{ finish_reason:'stop',
    message:{ content:fault === 'invalid' ? '{}' : JSON.stringify(advice) } }] }) }
}
let app, page, consent = true, dialogs = 0, disconnect = false, nav = ''
global.App = a => { app = a }
global.Page = p => { page = p }
global.getApp = () => app
global.wx = {
  cloud: { init() {}, async callFunction({ data }) {
    const result = await invoke(data)
    if (disconnect && result.ok && data.operation === 'create') {
      disconnect = false
      throw Error('timeout')
    }
    return { result }
  } },
  showToast() {}, pageScrollTo() {}, navigateTo({ url }) { nav = url },
  getStorageSync() { return { who:'研发/技术' } },
  showModal(opts) { dialogs++; opts.success({ confirm:consent }) }
}
require('../miniprogram/app')
app.globalData.mode = 'cloud'
function open(name) {
  require('../miniprogram/pages/' + name + '/index')
  return { ...page, data:structuredClone(page.data), setData(patch) {
    for (const [key, value] of Object.entries(patch)) {
      const turn = /^turns\[(\d+)\]$/.exec(key)
      if (turn) this.data.turns[turn[1]] = value
      else this.data[key] = value
    }
  } }
}
const form = { input:'客户想改会议时间', goal:'确定一个新时间' }
const create = (requestId, extra) => invoke({ action:'advise', operation:'create', form,
  aiConsent:true, requestId, ...extra })
const ledger = (who='alice', stamp='20260201') => tables.mage_ai_quota.get(who+'_'+stamp)
const tick = () => new Promise(resolve => setImmediate(resolve))
async function test() {
  for (const aiConsent of [false, 'true', 1]) {
    const rejected = await create('noconsent', { aiConsent })
    assert.equal(rejected.ok, false)
    assert.equal(rejected.message, '请先确认使用说明')
  }
  assert.equal((await create('short')).message, '版本已更新，请重新进入小程序')
  assert.equal((await invoke({action:'advise',operation:'create',form,requestId:'no-marker'})).ok,false)
  assert.equal((await invoke({action:'create',form,aiProtocol:1})).ok,false)
  const old = await invoke({action:'create',form})
  assert.equal(old.ai,false)
  assert.equal(old.item.advice.source,'本地模板')
  const oldId = old.item._id
  await invoke({action:'sent',id:oldId,version:1,form:{speech:'明天可以吗？'}})
  const oldReply = await invoke({action:'reply',id:oldId,version:2,form:{reply:'可以'}})
  assert.equal(oldReply.item.advice.source,'本地模板')
  assert.equal(prompts.length,0)
  tables.mage_cases.clear()
  tables.mage_turns.clear()
  console.log('PASS: 1.0.1230 keeps its original template protocol with zero model requests, new protocol requires consent')
  user = 'guest'
  assert.equal((await create('unlisted')).message, '当前暂未开通智能拆局')
  user = 'alice'
  process.env.DEEPSEEK_API_KEY = ''
  assert.equal((await create('nokeytest')).ok,false)
  process.env.DEEPSEEK_API_KEY = 'mock'
  failQuota = true
  assert.equal((await create('unavailable')).ok,false)
  failQuota = false
  const desk = open('desk')
  Object.assign(desk.data, form)
  const current = wx.cloud.callFunction
  wx.cloud.callFunction = async ({ data }) => {
    if (data.action === 'list') return { result: await invoke(data) }
    assert.equal(data.action, 'advise')
    return { result:{ ok:false, message:'不支持此操作' } }
  }
  await desk.create()
  await tick()
  assert.equal(nav, '')
  assert.equal(desk.data.input, form.input)
  wx.cloud.callFunction = current
  disconnect = true
  await desk.create()
  await tick()
  assert.equal(desk.data.input,form.input)
  assert.equal(nav,'')
  await desk.create()
  assert.equal(dialogs,0)
  assert.equal(tables.mage_cases.size,1)
  assert.equal(prompts.length,1)
  assert.equal(prompts[0].profile.who,'研发/技术')
  assert.equal(ledger().count,1)
  const detail = open('detail')
  const id = nav.split('=')[1]
  detail.onLoad({ id })
  assert.equal(detail.data.speech,'第1次建议')
  assert.equal(detail.data.item.advice.source,'马哥拆局')
  console.log('PASS: consent, whitelist, config, quota outage, AI first, response loss and idempotent retry')
  await detail.run('sent')
  detail.data.reply = '下午三点行吗'
  for (fault of ['timeout','http','invalid']) {
    await detail.run('reply')
    assert.equal(detail.data.reply,'下午三点行吗')
    assert.equal(tables.mage_cases.get(id).status,'waiting')
    assert.equal(tables.mage_turns.size,0)
    assert.equal(ledger().count,1)
    assert.equal(ledger().pending,null)
  }
  fault = null
  failCommit = true
  await detail.run('reply')
  assert.equal(tables.mage_turns.size,0)
  assert.equal(ledger().count,1)
  await detail.run('reply')
  assert.equal(ledger().count,2)
  assert.equal(prompts.at(-1).turns[0].reply,'下午三点行吗')
  assert.equal(detail.data.item.advice.source,'马哥拆局')
  assert.equal(dialogs,0)
  await detail.run('sent')
  detail.data.reply = '不然四点'
  await detail.run('reply')
  assert.equal(ledger().count,3)
  assert.deepEqual(prompts.at(-1).turns.map(t=>t.reply),['下午三点行吗','不然四点'])
  assert.equal(detail.data.turns.length,2)
  console.log('PASS: automatic follow-up includes new and prior turns, timeout/429/invalid/transaction failure never substitutes a template')
  process.env.MAGE_AI_DAILY_LIMIT = '3'
  const calls = prompts.length
  const prior = detail.data.speech
  await detail.run('ai')
  assert.equal(detail.data.speech,prior)
  assert.match(detail.data.error,/已用完/)
  await detail.run('sent')
  detail.data.reply = '还是明天吧'
  await detail.run('reply')
  assert.equal(detail.data.item.advice.quotaExhausted,true)
  // 原话必须留在来回记录里。额度用尽时也不能把私聊原文拼入对外文稿。
  assert.equal(detail.data.turns.at(-1).reply, '还是明天吧')
  assert.equal([...tables.mage_turns.values()].find(t => t.seq === 3).reply, '还是明天吧')
  assert.doesNotMatch(detail.data.speech, /还是明天吧/)
  assert.equal(detail.data.speech, '好，我把刚才这一点加进议题。我们结束前留几分钟，确认一下谁来做、什么时候再同步。')
  const full = await create('quota-test',{limit:9999,owner:'bob'})
  assert.equal(full.item.advice.quotaExhausted,true)
  assert.equal(prompts.length,calls)
  assert.equal(ledger().count,3)
  user = 'bob'
  assert.equal((await create('quota-test')).item.advice.source,'马哥拆局')
  assert.equal(ledger('bob').count,1)
  user = 'alice'
  now += 60000
  await detail.run('ai')
  assert.equal(detail.data.item.advice.source,'马哥拆局')
  assert.equal(ledger('alice','20260202').count,1)
  console.log('PASS: quota-only fallback on create and reply, manual reanalysis keeps prior advice, independent accounts, Beijing midnight reset')
  let release, entered
  const started = new Promise(resolve => { entered = resolve })
  onModel = () => new Promise(resolve => { release = resolve; entered() })
  const pending = create('concurrent')
  await Promise.race([started,tick().then(()=>{if(!release)throw Error('model did not start')})])
  assert.match((await create('duplicate')).message,/处理/)
  release()
  assert.equal((await pending).ok,true)
  onModel = null
  assert.equal(ledger('alice','20260202').count,2)
  delete process.env.MAGE_AI_DAILY_LIMIT
  ledger('alice','20260202').count = 9998
  assert.equal((await create('last-allowed')).item.advice.source,'马哥拆局')
  assert.equal((await create('first-over')).item.advice.quotaExhausted,true)
  assert.equal(ledger('alice','20260202').count,9999)
  console.log('PASS: in-flight exclusion, default 9999th AI and 10000th template')
  now += 86400000
  const gate = desk
  gate.setInput('小陈让我改期')
  gate.data.goal = '守住原排期'
  fault = 'needs-fact'
  await gate.create()
  const gated = tables.mage_cases.get(nav.split('=')[1])
  assert.equal(gated.status,'draft')
  assert.equal(gated.evidence[0].status,'待确认')
  assert.equal(gated.advice,undefined)
  assert.equal(gated.evidence[0].question,'周几必须交？')
  const countBeforeConfirm = prompts.length
  const invalid = await invoke({action:'compose',aiConsent:true,id:gated._id,version:gated.version,form:{
    title:'改期', goal:'守住原排期', materials:[], evidence:[{...gated.evidence[0], status:'已确认'}]
  }})
  assert.equal(invalid.ok,false)
  assert.equal(prompts.length,countBeforeConfirm)
  fault = 'hints'
  const confirmed = await invoke({ action:'compose',aiConsent:true,id:gated._id,version:gated.version, form:{
    title:'改期', goal:'守住原排期', materials:[], evidence:[{status:'已确认',text:'周五'}]
  }})
  assert.equal(confirmed.item.status, 'active')
  assert.equal(confirmed.item.personHint,'小陈')
  assert.equal(confirmed.item.projectHint,undefined)
  fault = null
  const cap = { action:'capture', requestId:'new-draft-001', form:{ input:'会议明天举行', draftGoal:'约时间' } }
  const draft = (await invoke(cap)).item
  assert.equal(draft._id, (await invoke(cap)).item._id)
  const sample = { type:'people', id:'p_12345', op:'save', values:{ name:'合作方' }, caseId:draft._id }
  const write = form => invoke({action:'updateBook',version:0,form})
  const results = await Promise.all([write(sample),write({...sample, id:'p_12346'})])
  assert.equal(results.filter(r=>r.ok).length,1)
  const readBook = async () => (await invoke({ action:'book', owner:'alice' })).book
  assert.equal((await readBook()).people[0].caseIds[0], draft._id)
  user = 'bob'
  assert.equal((await readBook()).people.length,0)
  assert.equal((await write(sample)).ok,false)
  assert.equal((await readBook()).version,0)
  user = 'alice'
  const fields = { title:'对齐排期', goal:'不把日期说死', evidence:[{text:'原定日期',status:'待确认'}],
    materials:['会议纪要'], speakers:['主要是我'], scene:'被催进度', notes:'核对后回复' }
  const call = (action,version,form,aiConsent=true) => invoke({action,version,form,id:draft._id,aiConsent})
  const before = prompts.length
  assert.equal((await call('compose',1,fields)).ok,false)
  fields.evidence[0].status = '已确认'
  assert.equal((await call('compose',1,fields,false)).ok,false)
  assert.equal(prompts.length,before)
  const composed = (await call('compose',1,fields)).item
  assert.equal(prompts.at(-1).materials[0],'会议纪要')
  assert.deepEqual(prompts.at(-1).speakers,['主要是我'])
  assert.equal(prompts.at(-1).scene,'被催进度')
  assert.equal(prompts.at(-1).evidence[0].status,'已确认')
  assert.equal(prompts.at(-1).notes,'核对后回复')
  const asked = (await call('ask',2,{question:'该问什么？',speech:'刚改过的那句'})).item
  assert.equal(prompts.at(-1).speech,'刚改过的那句')
  assert.equal(asked.edited || '', '')
  assert.equal(asked.questions[0].answer,'先查原定交付时间。')
  assert.equal(asked.advice.speech,composed.advice.speech)
  assert.equal((await call('revise',3,{speech:'手改稿',style:'简短点'})).item.history[0], '手改稿')
  assert.equal(prompts.at(-1).rewrite,'简短点')
  assert.equal(prompts.at(-1).speech,'手改稿')
  await call('sent',4,{speech:'实际发出'})
  assert.equal((await call('undo',5,{})).item.edited,'实际发出')
  assert.equal((await call('delete',6,{})).ok,true)
  assert.equal((await readBook()).people[0].caseIds.length,0)
  assert.equal((await call('read',7,{})).ok,false)
  console.log('PASS: tenant-checked book, transactional links, capture retry, alignment, private Q&A, rewrite and cleanup')
  const long = (await create('long-history')).item
  const caseId = long._id
  tables.mage_cases.get(caseId).count = 39
  for (let seq = 39; seq > 0; seq--) {
    tables.mage_turns.set(caseId + '_' + seq, { owner: user, caseId, seq, speech:'之前', reply:'回复' + seq })
  }
  tables.mage_turns.set('foreign', { owner: 'bob', caseId, seq: 37, reply:'无关回复' })
  const update = (action, version, form, knownTurns = 39) =>
    invoke({ action, version, form, id: caseId, knownTurns, aiConsent: true })
  turnReads.length = 0
  const edited = await update('edit', 1, { speech:'新稿' })
  assert.ok(edited.appendTurns)
  assert.equal(edited.turns.length, 0)
  assert.equal(edited.item.edited, '新稿')
  assert.deepEqual(turnReads, [])
  const mismatch = await update('notes', 2, { notes:'同步笔记' }, 38)
  assert.ok(!mismatch.appendTurns)
  assert.equal(mismatch.turns.length, 39)
  assert.equal(mismatch.turns[0].seq, 1)
  turnReads.length = 0
  const askedAgain = await update('ask', 3, { question:'还要问什么？' })
  assert.ok(askedAgain.appendTurns)
  assert.deepEqual(prompts.at(-1).turns.map(t => t.reply), Array.from({length:10}, (_,i) => '回复' + (30 + i)))
  await update('sent', 4, { speech:'确认排期' })
  const answered = await update('reply', 5, { reply:'回复40' })
  assert.equal(answered.turns.length, 1)
  assert.equal(answered.turns[0].seq, 40)
  assert.deepEqual(prompts.at(-1).turns.map(t => t.reply), Array.from({length:10}, (_,i) => '回复' + (31 + i)))
  assert.deepEqual(turnReads, [[29, 10], [30, 9]])
  const reopened = await invoke({ action:'read', id:caseId })
  assert.equal(reopened.turns.length, 40)
  assert.equal(reopened.turns[39].reply, '回复40')
  console.log('PASS: incremental edit, stale history recovery, 10-turn AI context and full reopen at 40 turns')
  const batch = ids => invoke({ action:'readBatch', ids })
  const empty = (await create('empty-history')).item._id
  const listed = await invoke({ action:'list', withSummary:true })
  assert.equal(listed.exportBatchSize, 6)
  const exported = await batch([empty, caseId])
  assert.deepEqual(exported.records.map(r => r.item._id), [empty, caseId])
  assert.equal(exported.records[1].turns.length, 40)
  assert.equal(exported.records[1].turns[0].reply, '回复1')
  assert.ok(!JSON.stringify(exported.records).includes('owner'))
  assert.equal((await batch([id, caseId])).ok, false) // 合计超 40 轮
  assert.equal((await batch([empty, empty])).ok, false)
  user = 'bob'
  const foreign = (await create('private-history')).item._id
  user = 'alice'
  const mixed = await batch([empty, foreign])
  assert.equal(mixed.ok, false)
  assert.equal(mixed.records, undefined)
  tables.mage_turns.delete(caseId + '_12')
  assert.equal((await batch([empty, caseId])).ok, false)
  console.log('PASS: bounded export, order, owner isolation, duplicate IDs and missing turns')
}
process.exitCode = 1
test().then(() => { process.exitCode = 0 }).catch(e => console.error(e))
