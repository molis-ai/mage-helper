// 用真实 Page、存储入口和手写期望串起两份客户端与 PC 的关键动线。
const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
let app,
  definition,
  nav,
  clipboard,
  modal,
  failWrite = false
const storage = new Map()
global.App = (a) => {
  app = a
}
global.Page = (page) => {
  definition = page
}
global.getApp = () => app
global.wx = {
  getStorageSync: (key) => structuredClone(storage.get(key)),
  setStorageSync(key, value) {
    if (failWrite) throw Error('quota')
    storage.set(key, structuredClone(value))
  },
  removeStorageSync: (key) => storage.delete(key),
  showModal(options) {
    modal = options
  },
  showToast() {},
  pageScrollTo() {},
  setClipboardData(options) {
    clipboard = options.data
    options.success?.()
  },
  navigateTo(options) {
    nav = options
  },
  navigateBack() {},
  switchTab(options) {
    nav = options
  },
  nextTick: (f) => f(),
  cloud: {
    callFunction() {
      assert.fail('unexpected network')
    }
  }
}
require('../miniprogram/app')
app.globalData.mode = 'local'
const { request, caseKey } = require('../miniprogram/lib/store')
const { getBook, changeBook } = require('../miniprogram/lib/records')
const { backup, importLegacy } = require('../miniprogram/lib/archive')
const { parseMessages } = require('../miniprogram/lib/messages')
const { calendar, day, stamp, move } = require('../miniprogram/lib/dates')
const { lookup } = require('../miniprogram/lib/engine')
const tick = () => new Promise((resolve) => setImmediate(resolve))
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })
const field = (page, key, value) => page.field(event({ key }, value))
const defs = {}
function page(name, channel) {
  if (!defs[name]) {
    require('../miniprogram/pages/' + name + '/index')
    defs[name] = definition
  }
  const def = defs[name]
  return {
    ...def,
    data: structuredClone(def.data),
    getOpenerEventChannel: () => channel,
    setData(patch) {
      for (const [key, v] of Object.entries(patch)) {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
        const last = parts.pop()
        parts.reduce((obj, k) => obj[k], this.data)[last] = structuredClone(v)
      }
    }
  }
}

async function main() {
  const plays = require('../../app/src/lib/rescuePlays.json')
  const { plan } = require('../miniprogram/lib/flow')
  assert.equal(lookup('[消息没回] 对方问会议谁负责').label, '消息没回')
  const personal = { input: '原文保密，内部报价 3355 元', goal: '先看看' }
  assert.equal(
    plan({ ...personal, materials: ['临下班又加活'], goal: '不加班' }, '').speech,
    plays[0].options[1].speech
  )
  assert.equal(
    plan({ ...personal, goal: '我不想接' }, '').speech,
    '这件事我现在没法接下来，先跟你说一声，免得耽误你后面的安排。'
  )
  assert.match(plan(personal, '没问题！').speech, /刚才确认/)
  for (const reply of ['同意吗', '不同意', '同意，不过先等一下', '可以的？', '内部联系人小齐，报价 3355 元']) {
    assert.equal(plan(personal, reply).speech, '收到。我再确认一下，接下来你最希望我先处理哪一部分？')
  }
  assert.equal(lookup('下班又要加活\n消息没回').label, '临时加活')
  for (const [i, play] of plays.entries()) {
    const sample = page('play')
    sample.onLoad({ s: String(i), o: '0' })
    sample.update('不要转发我的修改')
    sample.start({ touches: [{ clientX: 200, clientY: 15 }] })
    sample.end({ changedTouches: [{ clientX: 30, clientY: 17 }] })
    assert.equal(sample.data.speech, play.options[1].speech)
    sample.style(event({ tone: '短一点' }))
    sample.copy()
    assert.equal(clipboard, play.options[1].short)
    sample.choose(0)
    assert.equal(sample.data.speech, '不要转发我的修改')
    assert.equal(sample.onShareAppMessage().path, '/pages/play/index?s=' + i + '&o=0')
    assert(!JSON.stringify(sample.onShareAppMessage()).includes('修改'))
  }
  assert.equal(storage.has(caseKey), false)
  assert.equal(parseMessages('{"event":{"message":{"content":"{\\"text\\":\\"飞书通知\\"}"}}}', true), '飞书通知')
  assert.equal(parseMessages('{"result":[{"message":{"text":"一"}},{"message":{"text":"二"}}]}', true), '一\n二')
  assert.equal(parseMessages('[{"user":"U001","text":"Slack 消息","token":"private"}]', true), 'Slack 消息')
  assert.throws(() => parseMessages('{"secret":"token"}', true))
  console.log('PASS: six public examples, per-goal edits, swipe, clipboard isolation and three message formats')

  const desk = page('desk')
  desk.onLoad()
  await desk.onShow()
  field(desk, 'input', '明天评审，有人让我临时加活。')
  field(desk, 'person', '小齐')
  field(desk, 'project', '望远镜')
  desk.pickGoal(event({ value: '守住原排期' }))
  desk.onHide()
  const resumed = page('desk')
  resumed.onLoad()
  await resumed.onShow()
  assert.equal(resumed.data.goal, '守住原排期')
  await resumed.saveDraft()
  const id = nav.url.split('=')[1]
  let detail = page('detail')
  detail.onLoad({ id })
  assert.equal(detail.data.item.status, 'draft')
  assert.equal(detail.data.item.goal, '守住原排期')
  assert.equal(storage.has('mage.writing.v1.desk'), false)
  function alignPage() {
    detail.align()
    const channel = new EventEmitter()
    channel.on('saved', nav.events.saved)
    const editor = page('align', channel)
    editor.onLoad({ id })
    nav.success({ eventChannel: channel })
    return editor
  }
  let editor = alignPage()
  field(editor, 'newText', '原定交付时间')
  field(editor, 'newStatus', '待确认')
  field(editor, 'material', '原话只有一句')
  await editor.save(event({ action: 'align' }))
  const draft = detail.data.item
  assert.equal(draft.materials[0], '原话只有一句')
  assert.equal(draft.status, 'draft')
  const rejectAction = (action) =>
    request({ action, id, form: { ...draft, speech: '不能抢跑', facts: '旧协议确认' }, version: draft.version })
  for (const action of ['confirm', 'compose', 'sent']) await assert.rejects(rejectAction(action))
  assert.equal((await request({ action: 'read', id })).item.version, draft.version)
  editor = alignPage()
  editor.status(event({ index: 0 }, 0))
  field(editor, 'evidence[0].text', '周五交付')
  field(editor, 'notes', '先核范围')
  await editor.save(event({ action: 'compose' }))
  assert.equal(detail.data.item.status, 'active')
  assert.equal(detail.data.item.facts, '周五交付')
  assert.equal(detail.data.speech, plays[0].options[1].speech)
  field(detail, 'speech', '先保住本周约定')
  await detail.run('edit')
  assert.equal(detail.data.item.history[0], plays[0].options[1].speech)
  detail.history(event({ index: 0 }))
  await detail.run('edit')
  assert.equal(detail.data.item.history[0], '先保住本周约定')
  detail.history(event({ index: 0 }))
  await detail.copy()
  assert.equal(clipboard, '先保住本周约定')
  assert.equal(detail.data.item.status, 'active')
  detail.onUnload()
  detail = page('detail')
  detail.onLoad({ id })
  await tick()
  assert(detail.data.copied)
  assert.equal(detail.data.speech, clipboard)
  await detail.run('sent')
  await detail.run('undo')
  assert.equal(detail.data.item.status, 'active')
  assert.equal(detail.data.speech, clipboard)
  await detail.run('sent')
  detail.openCloseSheet()
  field(detail, 'outcome', '先告一段落')
  await detail.run('close')
  await detail.run('reopen')
  assert.equal(detail.data.item.status, 'waiting')
  field(detail, 'reply', '稍后再看看')
  failWrite = true
  await detail.run('reply')
  assert.equal(detail.data.reply, '稍后再看看')
  failWrite = false
  await detail.run('reply')
  assert.equal(detail.data.turns[0].speech, '先保住本周约定')
  field(detail, 'question', '有什么风险？')
  await detail.run('ask')
  assert.equal(detail.data.item.questions[0].answer, detail.data.item.advice.caution)
  assert.equal(detail.data.speech, plays[0].follow)
  detail.showCard()
  assert(!JSON.stringify(detail.data.preview).includes('明天评审'))
  detail.changeTier()
  assert(detail.data.preview.fields[0].text.includes('明天评审'))
  detail.approveCard()
  detail.toggleSection(event({ index: 0 }))
  assert.equal(detail.data.approved, false)
  detail.approveCard()
  await detail.exportCard(event({ type: 'copy' }))
  assert(!clipboard.includes('明天评审'))
  assert(clipboard.includes('Molis AI'))
  console.log(
    'PASS: draft recovery, evidence gate, material, edit history, explicit send/undo, close/reopen, storage failure, reply and share'
  )

  const lib = page('library')
  lib.onLoad({ caseId: id })
  await lib.onShow()
  await lib.edit()
  assert.equal(lib.data.values.name, '小齐')
  field(lib, 'values.role', '同事')
  await lib.save()
  const person = lib.data.items[0]
  assert.equal(person.linked, true)
  lib.tab(event({ type: 'projects' }))
  await lib.edit()
  field(lib, 'values.risks', '评审人出差')
  await lib.save()
  const before = await getBook()
  const writes = await Promise.allSettled(
    ['小明', '小白'].map((name, i) =>
      changeBook(before, {
        type: 'people',
        id: 'member' + i,
        op: 'save',
        values: { name }
      })
    )
  )
  assert.equal(writes.filter((w) => w.status === 'fulfilled').length, 1)
  assert.match(writes[1].reason.message, /资料已变化/)
  const profile = page('library')
  profile.onLoad({ id: person.id })
  await profile.onShow()
  assert.equal(profile.data.related[0].title, draft.title)
  profile.editRelation(event({}))
  field(profile, 'relation.note', '每周同步')
  await profile.onShow()
  assert.equal(profile.data.relation.note, '每周同步')
  await profile.saveRelation()
  assert.equal(profile.data.edges[0].target, '小明')
  await assert.rejects(
    changeBook(await getBook(), {
      op: 'save',
      type: 'relations',
      id: 'invalid',
      values: { from: person.id, to: person.id, kind: '平级' }
    })
  )
  profile.remove()
  modal.success({ confirm: false })
  assert.equal((await getBook()).people.length, 2)
  profile.remove()
  modal.success({ confirm: true })
  await tick()
  assert.equal((await getBook()).relations.length, 0)
  const cal = page('calendar')
  cal.onLoad()
  await cal.onShow()
  cal.edit(event({}))
  field(cal, 'name', '材料评审')
  field(cal, 'startDate', '2028-02-29')
  field(cal, 'endDate', '2028-02-29')
  field(cal, 'startTime', '11:00')
  field(cal, 'endTime', '10:30')
  await cal.save()
  assert(cal.data.editing)
  assert.match(cal.data.error, /起止时间/)
  field(cal, 'endTime', '12:00')
  await cal.save()
  assert.equal(cal.data.editing, false)
  assert.equal(cal.data.events.length, 1)
  const ev = cal.data.events[0]
  const eventTap = event({ id: ev.id })
  let phoneRequest,
    phoneCalls = 0
  wx.addPhoneCalendar = (options) => {
    phoneRequest = options
    phoneCalls++
  }
  cal.phone(eventTap)
  cal.phone(eventTap)
  assert.equal(phoneCalls, 1)
  assert.equal(phoneRequest.title, '材料评审')
  assert.equal(phoneRequest.startTime, stamp(cal.data.date, '11:00') / 1000)
  assert.equal(Number(phoneRequest.endTime), stamp(cal.data.date, '12:00') / 1000)
  phoneRequest.fail({ errMsg: 'cancel' })
  phoneRequest.complete()
  assert.equal((await getBook()).events.length, 1)
  cal.phone(eventTap)
  assert.equal(phoneCalls, 2)
  phoneRequest.success()
  phoneRequest.complete()
  delete wx.addPhoneCalendar
  cal.prepare(eventTap)
  const prep = page('desk')
  prep.onLoad()
  await prep.onShow()
  assert.equal(prep.data.goal, '明确会议目标')
  await prep.create()
  const meetingId = nav.url.split('=')[1]
  await cal.onShow()
  cal.prepare(eventTap)
  assert.equal(nav.url, '/pages/detail/index?id=' + meetingId)
  const today = page('today')
  await today.onShow()
  assert.equal(today.data.risks[0].risk, '评审人出差')
  assert(today.data.actions.some((row) => row._id === meetingId && row.action === '准备会议'))
  assert.equal(day(stamp('2028-02-29')), '2028-02-29')
  assert.equal(move('2028-02-29', 1), '2028-03-01')
  assert.equal(calendar('2028-02-11', []).filter((r) => !r.other).length, 29)
  const data = JSON.parse(await backup())
  assert.equal(data.items.length, 2)
  assert.equal(data.items.find((r) => r.item._id === id).turns[0].reply, '稍后再看看')
  assert.equal(data.book.projects[0].caseIds[0], id)
  await request({ action: 'delete', id, version: detail.data.item.version })
  assert.deepEqual((await getBook()).projects[0].caseIds, [])
  assert.equal(storage.get(caseKey).logs[id], undefined)
  console.log(
    'PASS: people, relations, project risk, case cleanup, concurrent writes, calendar, meeting reuse, today and backup'
  )

  const thread = {
    id: 'abc',
    scene: '要做汇报',
    updatedAt: Date.now(),
    status: 'waiting',
    pick: 0,
    edits: { 0: '改过的回复' },
    draft: { judge: '判断', step: '建议', slips: [{ goal: '接着往下推', speech: '初稿' }] },
    turns: [
      { who: 'them', text: '旧版起因' },
      { who: 'mage', text: '批注' },
      { who: 'me', text: '第一句' },
      { who: 'them', text: '对方回复' },
      { who: 'me', text: '改过的回复' }
    ]
  }
  storage.set('threads.v1', [thread, { id: 'invalid' }])
  assert.deepEqual(importLegacy(), { added: 1, skipped: 1 })
  assert.deepEqual(importLegacy(), { added: 0, skipped: 1 })
  const old = await request({ action: 'read', id: 'legacy_abc' })
  assert.equal(old.turns[0].reply, '对方回复')
  assert.equal(old.item.sent, '改过的回复')
  assert.equal(storage.get('threads.v1')[0], thread)
  const legacyDetail = page('detail')
  legacyDetail.onLoad({ id: 'legacy_abc' })
  await tick()
  assert.equal(legacyDetail.data.scene, '要做汇报')
  assert.equal(legacyDetail.data.waited, '刚发出')
  const realClock = Date.now
  try {
    Date.now = () => thread.updatedAt + 26 * 3600000
    await request({ id: 'legacy_abc', action: 'notes', version: old.item.version, form: { notes: '等他确认' } })
    const waiting = page('today')
    waiting.onLoad()
    await waiting.onShow()
    assert.equal(waiting.data.waiting[0].waited, '已等 26 小时')
    Date.now = () => thread.updatedAt + 50 * 3600000
    legacyDetail.onShow()
    assert.equal(legacyDetail.data.waited, '已等约 2 天')
  } finally {
    Date.now = realClock
  }
  await legacyDetail.run('read')
  field(legacyDetail, 'reply', '还有哪些需要说明的？')
  await legacyDetail.run('reply')
  assert.equal(legacyDetail.data.speech, plays[4].follow)
  await secondPass()
  app.globalData.mode = 'cloud'
  assert.throws(importLegacy)
  console.log('PASS: legacy waiting conversation, deduplication, invalid rows and no cross-mode import')
}
async function secondPass() {
  storage.clear()
  app.caseList = null
  const desk = page('desk')
  desk.onLoad()
  await desk.onShow()
  field(desk, 'chat', '下班之前能给版本吗？明天要做汇报。')
  desk.speaker(event({ value: '主要是对方' }))
  desk.pickScene(event({}, 2))
  desk.pickGoal(event({ value: '先满足眼下需要' }))
  desk.onHide()
  const today = page('today')
  today.onLoad()
  await today.onShow()
  today.field(event({}, '临时的另一件事'))
  today.startCase()
  modal.success({ confirm: false })
  assert.equal(today.data.text, '临时的另一件事')
  assert(!app.rescueSeed)
  const saved = page('desk')
  saved.onLoad()
  await saved.onShow()
  assert.equal(saved.data.manual, '被催进度')
  assert.equal(saved.data.input, '')
  assert.equal(saved.data.goal, '先满足眼下需要')
  assert.equal(saved.data.speaker, '主要是对方')
  await saved.saveDraft()
  const id = nav.url.split('=')[1]
  const detail = page('detail')
  detail.onLoad({ id })
  const draft = detail.data.item
  assert.equal(draft.title, '下班之前能给版本吗')
  assert.equal(draft.scene, '被催进度')
  assert.deepEqual(draft.materials, ['下班之前能给版本吗？明天要做汇报。'])
  assert.deepEqual(draft.speakers, ['主要是对方'])
  for (const speakers of [[], ['无效']]) {
    await assert.rejects(
      request({ action: 'notes', id, version: draft.version, form: { materials: ['临时'], speakers } })
    )
  }
  detail.align()
  const channel = new EventEmitter()
  channel.on('saved', nav.events.saved)
  const align = page('align', channel)
  align.onLoad({ id })
  nav.success({ eventChannel: channel })
  align.scene(event({}, 0))
  assert.equal(align.data.goal, '')
  align.select(event({ key: 'goal', value: '守住原排期' }))
  field(align, 'material', '原定交付优先')
  align.addMaterial()
  align.source(event({ index: 1 }, 1))
  align.remove(event({ key: 'materials', index: 0 }))
  field(align, 'person', '叶组长')
  align.updateEvidence([{ key: 1, text: '交付时间？', question: '交付时间？', status: '待确认' }])
  align.resolve(event({ index: 0 }))
  assert.equal(align.data.pending, 1)
  field(align, 'evidence[0].text', '可能周五')
  align.resolve(event({ index: 0, unsure: 'yes' }))
  await align.save(event({ action: 'compose' }))
  assert.equal(detail.data.item.scene, '临时加活')
  assert.deepEqual(detail.data.item.materials, ['原定交付优先'])
  assert.deepEqual(detail.data.item.speakers, ['主要是我'])
  assert.equal(detail.data.item.evidence[0].text, '可能周五')
  assert.equal(detail.data.item.facts, '')
  field(detail, 'question', '怎样问不尴尬？')
  field(detail, 'speech', '先看看原来的安排')
  await detail.run('edit')
  assert.equal(detail.data.question, '怎样问不尴尬？')
  await detail.run('sent')
  await today.onShow()
  const text = '好，先按原定时间来。'
  today.field(event({}, text))
  today.onHide()
  const back = page('today')
  back.onLoad()
  await back.onShow()
  assert.equal(back.data.text, text)
  assert.equal(back.data.waitTitles.length, 1)
  const receive = async () => {
    back.reply(event({}, 0))
    const channel = new EventEmitter()
    const view = page('detail', channel)
    view.onLoad({ id })
    nav.success({ eventChannel: channel })
    await tick()
    assert.equal(view.data.reply, text)
    return view
  }
  const left = await receive()
  left.onUnload()
  await back.onShow()
  assert.equal(back.data.text, text)
  const active = await receive()
  await active.run('reply')
  await back.onShow()
  assert.equal(back.data.text, '')
  assert.equal(active.data.turns.length, 1)
  field(active, 'outcome', '保住原交期')
  field(active, 'counterpart', '同意分两次交付')
  await active.run('close')
  await active.run('reopen')
  assert.equal(active.data.item.reviews[0].counterpart, '同意分两次交付')
  console.log(
    'PASS: chat-only draft and scene correction, role edits, partial answers, today cancel, single reply and review'
  )

  for (const type of ['people', 'projects']) {
    const row = type === 'people' ? { name: '叶组长', notes: '上次记录' } : { name: '新品路演', risks: '预算未定' }
    const ref = 'test_' + type
    await changeBook(await getBook(), { type, op: 'save', id: ref, values: row })
    const profile = page('library')
    profile.onLoad({ id: ref, type })
    await profile.onShow()
    await profile.linkCase(event({}, 0))
    assert.equal(profile.data.related[0]._id, id)
    await profile.unlinkCase(event({ case: id }))
    assert.equal(profile.data.related.length, 0)
    assert.equal((await request({ action: 'read', id })).item.status, 'active')
    const fromCase = page('library')
    fromCase.onLoad({ caseId: id, type })
    await fromCase.onShow()
    const enrich = event({ enrich: ref })
    await fromCase.edit(enrich)
    const key = type === 'people' ? 'notes' : 'decisions'
    const proposed = fromCase.data.values[key]
    assert.match(proposed, /保住原交期/)
    if (type === 'people') {
      assert.match(proposed, /上次记录/)
      assert.match(proposed, /同意分两次交付/)
    }
    await fromCase.cancel()
    assert.equal((await getBook())[type][0][key], row[key] || '')
    await fromCase.edit(enrich)
    await fromCase.save()
    assert.deepEqual((await getBook())[type][0].caseIds, [id])
    await fromCase.edit(enrich)
    assert.equal(fromCase.data.values[key], proposed)
  }
  const dates = [
    ['before', '2028-02-28', '23:00', '2028-02-29', '00:00'],
    ['across', '2028-02-28', '23:00', '2028-02-29', '01:30'],
    ['allday', '2028-02-29', '00:00', '2028-03-01', '00:00'],
    ['target', '2028-02-29', '14:00', '2028-02-29', '15:30'],
    ['second', '2028-03-07', '10:00', '2028-03-07', '11:00']
  ]
  for (const [name, d, s, e, f] of dates) {
    await changeBook(await getBook(), {
      type: 'events',
      id: name,
      op: 'save',
      values: { name, start: stamp(d, s), end: stamp(e, f), allDay: name === 'allday' }
    })
  }
  const cal = page('calendar')
  cal.onLoad({ date: '2028-02-29', event: 'target' })
  await cal.onShow()
  const names = () => cal.data.events.map((e) => e.name)
  assert.deepEqual(names(), ['target', 'across', 'allday'])
  cal.setRange(event({ days: 7 }))
  assert.deepEqual(names(), ['across', 'allday', 'target'])
  cal.select(event({ offset: 1 }))
  assert.deepEqual(names(), ['second'])
  cal.select(event({ offset: -1 }))
  cal.setRange(event({ days: 14 }))
  assert.deepEqual(names(), ['across', 'allday', 'target', 'second'])
  cal.select(event({ date: '2028-02-29' }))
  cal.edit(event({ id: 'allday' }))
  field(cal, 'allDay', false)
  assert.equal(cal.data.form.endTime, '10:30')
  await cal.cancel()
  cal.remove(event({ id: 'target' }))
  modal.success({ confirm: true })
  await tick()
  assert.deepEqual(names(), ['across', 'allday'])
  console.log(
    'PASS: reverse linking, review suggestions and cancel, overnight, leap day, week boundaries, calendar focus and deletion'
  )

  const settingsEnv = require('../miniprogram/env')
  const original = settingsEnv.env
  settingsEnv.env = 'offline-test'
  const settings = page('settings')
  settingsEnv.env = original
  settings.onShow()
  const files = new Map()
  wx.env = { USER_DATA_PATH: '/mock' }
  wx.getFileSystemManager = () => ({
    writeFileSync: (f, d) => files.set(f, d),
    unlinkSync: (f) => files.delete(f)
  })
  let exported
  wx.shareFileMessage = (o) => {
    exported = JSON.parse(files.get(o.filePath))
    o.fail({ errMsg: 'cancel' })
  }
  settings.exportData()
  await modal.success({ confirm: false })
  assert.equal(exported, undefined)
  settings.exportData()
  await modal.success({ confirm: true })
  assert.equal(exported.items[0].item._id, id)
  assert.equal(files.size, 0)
  assert(!settings.data.busy)
  settings.switchMode()
  modal.success({ confirm: false })
  assert.equal(app.globalData.mode, 'local')
  wx.reLaunch = (o) => o.fail()
  settings.switchMode()
  modal.success({ confirm: true })
  assert.equal(app.globalData.mode, 'local')
  assert.equal(storage.get('mage.local-only'), true)
  const local = structuredClone(storage.get(caseKey))
  wx.reLaunch = (o) => {
    nav = o
  }
  settings.switchMode()
  modal.success({ confirm: true })
  assert.equal(app.globalData.mode, 'cloud')
  assert.equal(nav.url, '/pages/desk/index')
  const cloud = page('settings')
  cloud.onShow()
  assert.equal(cloud.data.cloud, true)
  require('../miniprogram/lib/drafts').stash('today', { text: '云端输入' })
  cloud.switchMode()
  modal.success({ confirm: true })
  assert.equal(app.globalData.mode, 'local')
  assert.deepEqual(storage.get(caseKey), local)
  assert(!require('../miniprogram/lib/drafts').recall('today'))
  console.log('PASS: private export cancellation and cleanup, storage mode rollback and cross-mode isolation')

  await active.run('sent')
  await new Promise((resolve) => setTimeout(resolve, 5))
  for (let i = 0; i < 51; i++) await request({ action: 'capture', form: { input: '第' + i + '条补充说明' } })
  const things = page('things')
  await things.onShow()
  assert.equal(things.data.items.length, 50)
  await things.select(event({ index: 3 }))
  assert.deepEqual(
    things.data.items.map((r) => r._id),
    [id]
  )
  const search = page('things')
  await search.onShow()
  assert.equal(search.data.more, true)
  await search.filteredList({ term: '叶组长' })
  assert.deepEqual(
    search.data.items.map((r) => r._id),
    [id]
  )
  const race = page('things')
  const opening = race.onShow()
  await race.select(event({ index: 3 }))
  await opening
  assert.deepEqual(
    race.data.items.map((r) => r._id),
    [id]
  )
  console.log('PASS: waiting filter and search find records beyond the first 50, including selection during load')
}
main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
