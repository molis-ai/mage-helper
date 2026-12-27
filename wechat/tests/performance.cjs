const assert = require('node:assert/strict')
let app, pageDefinition
global.App = options => { app = options }
global.getApp = () => app
global.Page = options => { pageDefinition = options }
const queue = []
let stops = 0, favorites = []
global.wx = {
  cloud: {
    init() {},
    callFunction({ data }) {
      return new Promise(resolve => queue.push({
        data, finish: result => resolve({ result: { ok: true, ...result } })
      }))
    }
  },
  getStorageSync(key) { return key.includes('favs') ? favorites.slice() : undefined },
  setStorageSync(key, value) { if (key.includes('favs')) favorites = value.slice() },
  stopPullDownRefresh() { stops++ },
  showToast() {},
  pageScrollTo() {},
  navigateTo() {}
}
require('../miniprogram/app')
app.globalData.mode = 'cloud'
const { request } = require('../miniprogram/lib/store')
const tick = () => new Promise(resolve => setImmediate(resolve))
const definitions = {}
function open(name, copy = structuredClone) {
  if (!definitions[name]) {
    require('../miniprogram/pages/' + name + '/index')
    definitions[name] = pageDefinition
  }
  const page = definitions[name]
  return {
    ...page, data: structuredClone(page.data), patches: [],
    setData(patch, done) {
      this.patches.push(structuredClone(patch))
      for (const [key, value] of Object.entries(patch)) {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
        const field = parts.pop()
        const target = parts.reduce((obj, part) => obj[part], this.data)
        target[field] = copy(value)
      }
      if (done) done()
    }
  }
}
const row = id => ({ _id: id, title: id, status: 'active', version: 1, updated: 1, count: 0 })
async function test() {
  const desk = open('desk')
  const things = open('things')
  desk.onShow()
  assert.equal(desk.data.busy, false)
  desk.field({ currentTarget: { dataset: { key: 'input' } }, detail: { value: '正在编辑' } })
  desk.onHide()
  things.onShow()
  desk.onShow()
  assert.equal(queue.length, 1)
  queue.shift().finish({ items: [row('first')] })
  await tick()
  assert.equal(desk.data.input, '正在编辑')
  assert.equal(things.data.items[0]._id, 'first')
  desk.patches.length = things.patches.length = 0
  await desk.loadList()
  await things.load(false)
  assert.deepEqual(desk.patches, [])
  assert.deepEqual(things.patches, [])
  assert.equal(queue.length, 0)
  app.caseList.until = 0
  const slow = desk.loadList()
  const newer = desk.loadList(true)
  const stale = queue.shift()
  queue.shift().finish({ items: [row('second')] })
  await newer
  stale.finish({ items: [row('stale')] })
  await slow
  assert.equal(desk.data.recent[0]._id, 'second')

  for (const action of ['reply', 'close', 'delete']) {
    const pending = request({ action, id: 'second' })
    assert.equal(app.caseList, null)
    queue.shift().finish(action === 'delete' ? { ok: false, message: '事项已更新，请返回列表重新打开' }
      : { item: row('second'), turns: [] })
    if (action === 'delete') await assert.rejects(pending, /事项已更新，请返回列表重新打开/)
    else await pending
    const reload = desk.loadList()
    queue.shift().finish({ items: [] })
    await reload
    assert.equal(desk.data.recent.length, 0)
  }
  app.onHide()
  assert.equal(app.caseList, null)
  const legacy = desk.loadList()
  queue.shift().finish({ items: Array.from({ length: 50 }, (_, i) => ({ ...row(i), status: 'closed' })) })
  await tick()
  assert.equal(queue[0].data.offset, 50)
  queue.shift().finish({ ok: false, message: '服务暂时不可用，请稍后再试' })
  await legacy
  assert.equal(desk.data.error, '服务暂时不可用，请稍后再试')
  const retry = desk.loadList()
  await tick()
  queue.shift().finish({ items: [row('older')] })
  await boundary(50, { ...row(49), status: 'closed' }, [row('older')])
  await verifyFirst(Array.from({ length: 50 }, (_, i) => ({ ...row(i), status: 'closed' })))
  await retry
  assert.equal(desk.data.recent[0]._id, 'older')

  desk.data.goal = '约时间'
  const create = desk.create()
  const result = { item: row('new'), turns: [] }
  queue.shift().finish(result)
  await create
  assert.equal(app.caseList, null)
  const detail = open('detail')
  detail.onLoad({ id: 'new' })
  assert.equal(detail.data.item._id, 'new')
  assert.equal(queue.length, 0)
  assert.equal(app.newCase, null)
  detail.onLoad({ id: 'new' })
  assert.equal(queue[0].data.action, 'read')
  queue.shift().finish({ item: { ...row('new'), count: 1 }, turns: [{ seq: 1 }] })
  await tick()
  detail.data.reply = '收到'
  for (const [id, turns] of [['new', []], ['new', [{ seq: 3 }]], ['other', [{ seq: 2 }]]]) {
    const broken = detail.run('reply')
    take('reply')({ item: { ...row(id), count: 2 }, appendTurns: true, turns })
    await broken
    assert.ok(detail.data.error)
    assert.equal(detail.data.busy, false)
    assert.equal(detail.data.reply, '收到')
    assert.equal(detail.data.item._id, 'new')
    assert.deepEqual(detail.data.turns.map(t => t.seq), [1])
  }
  const reply = detail.run('reply')
  assert.equal(queue[0].data.knownTurns, 1)
  detail.patches.length = 0
  queue.shift().finish({ item: { ...row('new'), count: 2 }, appendTurns: true, turns: [{ seq: 2 }] })
  await reply
  assert.deepEqual(detail.data.turns.map(t => t.seq), [1, 2])
  assert(!detail.patches.some(p => p.turns))
  assert.deepEqual(detail.patches.find(p => p['turns[1]'])['turns[1]'], { seq: 2 })
  for (const [id, until] of [['other', Infinity], ['new', 0]]) {
    app.newCase = { res: result, mode: 'cloud', until }
    detail.onLoad({ id })
    assert.equal(queue[0].data.action, 'read')
    queue.shift().finish({ item: row(id), turns: [] })
    await tick()
    assert.equal(detail.data.item._id, id)
  }
  assert.equal(queue.length, 0)
  console.log('PASS: nonblocking input, shared requests, expiry, late responses, invalidation, retries, detail handoff and turn updates')
}


const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })
const batch = prefix => Array.from({ length: 50 }, (_, i) => row(prefix + i))
function take(action = 'list', offset = 0) {
  const call = queue.shift()
  assert.ok(call, 'expected ' + action)
  assert.equal(call.data.action === 'advise' ? call.data.operation : call.data.action, action)
  if (action === 'list') assert.equal(call.data.offset, offset)
  return call.finish
}

async function boundary(offset, last, items) {
  await tick()
  take('list', offset - 1)({ items: [last, ...items.slice(0, 49)] })
}

async function verifyFirst(items) {
  await tick()
  assert.equal(queue[0].data.withSummary, undefined)
  take()({ items: items.slice(0, 50) })
}

async function filterDuringBoundary() {
  const things = open('things')
  const rows = batch('a'), second = batch('b'), tail = [row('最后一条')]
  const initial = things.onShow()
  take()({ items: rows })
  await initial
  const paging = things.next()
  take('list', 50)({ items: second })
  await tick()
  // 第二页已返回，复核两页边界时才开始检索。
  assert.equal(queue[0].data.offset, 49)
  await things.filteredList({ term: '最后' })
  await boundary(50, rows[49], second)
  await verifyFirst(rows)
  await tick()
  take('list', 100)({ items: tail })
  await boundary(100, second[49], tail)
  await verifyFirst(rows)
  await paging
  assert.deepEqual(things.data.items.map(r => r.title), ['最后一条'])
  assert.equal(things.data.more, false)
  assert.equal(things.data.error, '')
}

async function clearWhilePaging() {
  const things = open('things')
  const rows = batch('a'), tail = [row('末尾')]
  const initial = things.onShow()
  take()({ items: rows })
  await initial
  const paging = things.next()
  await things.filteredList({ term: 'a17' })
  assert.deepEqual(things.data.items.map(r => r._id), ['a17'])
  // 用户用退格清空输入框。分页响应比输入防抖更早到达。
  things.search(event({}, ''))
  take('list', 50)({ items: tail })
  await boundary(50, rows[49], tail)
  await verifyFirst(rows)
  await paging
  assert.deepEqual(things.data.items.map(r => r._id), rows.map(r => r._id))
  await things.next()
  assert.deepEqual(things.data.items.map(r => r._id), [...rows, ...tail].map(r => r._id))
}

async function localListReturn() {
  const read = wx.getStorageSync
  app.globalData.mode = 'local'
  const rows = [...batch('a'), ...batch('b'), ...batch('c'), row('final')]
  const stored = key => key === 'mage.demo.cases.v2' ? { items: structuredClone(rows), logs: {} } : read(key)
  wx.getStorageSync = stored
  try {
    const things = open('things')
    await things.onShow()
    await things.select(event({ index: 2 }))
    await things.next()
    assert.equal(things.data.items.length, 100)
    app.caseList.until = 0
    await things.onShow()
    assert.equal(things.data.items.length, 100)
    assert.equal(things.data.counts[2], 151)
    await things.onShow()
    await things.select(event({ index: 0 }))
    app.caseList.until = 0
    await things.onShow()
    assert.equal(things.data.items.length, 50)
    assert.equal(things.data.more, true)
    await things.next()
    app.caseList.until = 0
    await things.onShow()
    assert.deepEqual(things.data.items.map(r => r._id), rows.slice(0, 100).map(r => r._id))
    await things.onPullDownRefresh()
    assert.equal(things.data.items.length, 50)
    wx.getStorageSync = () => { throw Error('本机暂时不可读') }
    await things.onPullDownRefresh()
    assert.ok(things.data.error)
    wx.getStorageSync = stored
    rows.unshift({ ...row('新数据'), updated: 2 })
    await things.next()
    assert.equal(things.data.error, '')
    assert.deepEqual(things.data.items.map(r => r._id), rows.slice(0, 100).map(r => r._id))
  } finally {
    wx.getStorageSync = read
  }
}

async function leaveExport() {
  const { backup, shareBackup } = require('../miniprogram/lib/archive')
  const { empty } = require('../miniprogram/lib/workspace')
  const settings = open('settings')
  const { shareFileMessage, getFileSystemManager } = wx
  let writes = 0
  wx.shareFileMessage = () => { throw Error('不应发起分享') }
  wx.getFileSystemManager = () => { writes++; throw Error('不应写文件') }
  try {
    const stopped = assert.rejects(shareBackup(settings), /变化/)
    settings.onHide()
    settings.onShow()
    take()({ items: batch('a'), exportBatchSize: 6 })
    take('book')({ book: empty() })
    await tick()
    assert.equal(queue.length, 0)
    await stopped
    assert.equal(writes, 0)
    const failed = assert.rejects(backup(), /操作没成功/)
    const first = take()
    take('book')({ ok: false, message: '读取失败' })
    await failed
    first({ items: batch('b') })
    await tick()
    assert.equal(queue.length, 0)
  } finally {
    Object.assign(wx, { shareFileMessage, getFileSystemManager })
  }
}

async function cancelRelationEdit() {
  const { empty } = require('../miniprogram/lib/workspace')
  // 逻辑层保留传给 setData 的对象时，输入也不能改写共享的档案。
  const detail = open('library', value => value)
  detail.onLoad({ id: 'p1' })
  const initial = detail.onShow()
  const book = { ...empty(), people: [{ id: 'p1', name: '小林', caseIds: [] }, { id: 'p2', name: '小王', caseIds: [] }],
    relations: [{ id: 'r1', from: 'p1', to: 'p2', kind: '同事', note: '原有内容' }] }
  take()({ items: [] })
  take('book')({ book })
  await initial
  detail.editRelation(event({ id: 'r1' }))
  detail.field(event({ key: 'relation.note' }, '未保存修改'))
  assert.equal(detail.data.relation.note, '未保存修改')
  await detail.cancel()
  assert.equal(detail.data.edges[0].note, '原有内容')
  const peer = open('library')
  peer.onLoad({ id: 'p2' })
  await peer.onShow()
  assert.equal(peer.data.edges[0].note, '原有内容')
}

async function sharedRecords() {
  const { empty } = require('../miniprogram/lib/workspace')
  const today = open('today')
  const calendar = open('calendar')
  calendar.onLoad()
  const list = open('library')
  list.onLoad()
  const hiddenList = list.onShow()
  const lateBook = take('book')
  app.onHide()
  lateBook({ book: { ...empty(), people: [{ id: 'old', name: '旧档案', caseIds: [] }] } })
  await hiddenList
  assert.equal(list.data.items.length, 0)
  assert.match(list.data.error, /变化/)
  const first = list.onShow()
  // 普通人物列表不等待事情分页。
  take('book')({ book: empty() })
  await first
  assert.equal(list.data.error, '')
  const start = Promise.all([today.onShow(), calendar.onShow()])
  const initial = batch('case')
  take()({ items: initial })
  take('book')({ book: empty() })
  await tick()
  assert.equal(queue.length, 1)
  take('list', 50)({ ok: false, message: '服务开小差了，请稍后再试' })
  await start
  for (const p of [today, calendar]) assert.ok(p.data.error)
  const retry = Promise.all([today.onShow(), calendar.onShow()])
  await tick()
  const older = [{ ...row('last'), status: 'waiting', person: '田宁' }]
  take('list', 50)({ items: older })
  await boundary(50, initial[49], older)
  await verifyFirst(initial)
  await retry
  assert.equal(today.data.waiting[0]._id, 'last')
  assert.equal(calendar.data.error, '')
  assert.equal(today.data.candidateCount, 1)

  const late = list.refresh(true)
  const release = take('book')
  const writing = request({ action: 'updateBook', version: 0 })
  const book = { ...empty(), version: 1, people: [{ id: 'person_1', name: '田宁', caseIds: ['last'] }] }
  take('updateBook')({ book })
  await writing
  release({ book: empty() })
  await late
  assert.match(list.data.error, /变化/)
  const reload = today.onShow()
  take('book')({ book })
  await reload
  assert.equal(today.data.candidateCount, 0)
  await list.onShow()
  assert.equal(list.data.items[0].name, '田宁')
  assert.equal(queue.length, 0)
  const pull = today.refresh(true)
  take()({ items: [row('updated')] })
  take('book')({ book })
  await pull
  assert.equal(today.data.actions[0]._id, 'updated')
  app.onHide()
  const hidden = calendar.onShow()
  take()({ items: [row('invalidated')] })
  take('book')({ book })
  app.onHide()
  await hidden
  assert.ok(calendar.data.error)
  assert.ok(!calendar.cases.some(r => r._id === 'invalidated'))
}

async function filterDuringAppend() {
  const things = open('things')
  const first = things.onShow()
  const rows = batch('a'), second = batch('b')
  take()({ items: rows })
  await first
  const paging = things.next()
  await things.filteredList({ term: '最早' })
  take('list', 50)({ items: second })
  await tick()
  const tail = [row('最早')]
  take('list', 100)({ items: tail })
  await boundary(100, second[49], tail)
  await verifyFirst(rows)
  await paging
  assert.deepEqual(things.data.items.map(r => r._id), ['最早'])
  await things.clearSearch()
  assert.equal(things.data.counts[0], 101)
  assert.equal(things.data.items.length, 50)
  things.patches.length = 0
  await things.next()
  await things.onReachBottom()
  assert.deepEqual(things.data.items.map(r => r._id), [...rows, ...second, ...tail].map(r => r._id))
  assert.equal(things.data.moreMatches, false)
  assert(!things.patches.some(p => p.items))
  assert.equal(queue.length, 0)
}

async function exportRecovery() {
  const { backup } = require('../miniprogram/lib/archive')
  const { empty } = require('../miniprogram/lib/workspace')
  const rows = batch('export').slice(0, 20)
  let pending = backup()
  take()({ items: rows.slice(0, 2) }) // 兼容没有批量接口的云函数
  take('book')({ book: empty() })
  await tick()
  const readFirst = take('read')
  take('read')({ item: rows[1], turns: [] })
  readFirst({ item: rows[0], turns: [] })
  assert.deepEqual(JSON.parse(await pending).items.map(e => e.item._id), ['export0', 'export1'])

  for (const cause of ['hidden', 'changed', 'incomplete']) {
    let active = true
    pending = backup(() => active)
    take()({ items: rows, exportBatchSize: 6 })
    take('book')({ book: empty() })
    await tick()
    assert.equal(queue.length, 3)
    for (let i = 0; i < 3; i++) {
      const records = rows.slice(i * 6, i * 6 + 6).map(item => ({ item: { ...item }, turns: [] }))
      if (cause === 'changed') records[0].item.updated++
      if (cause === 'incomplete') records.pop()
      take('readBatch')({ records })
    }
    if (cause === 'hidden') active = false
    await assert.rejects(pending, /变化/)
    assert.equal(queue.length, 0)
  }
}

function searchAndTyping() {
  const fs = require('node:fs')
  const markup = name => fs.readFileSync(require.resolve('../miniprogram/pages/' + name + '/index.wxml'), 'utf8')
  for (const name of ['desk', 'things']) {
    assert.equal(require('../miniprogram/pages/' + name + '/index.json').enablePullDownRefresh, true)
  }
  assert.match(markup('things'), /loadingMore.*正在加载更多/)
  assert.equal(markup('ideas').split('{{totalCount}}').length, 3)
  for (const binding of ['inputText', 'goalText', 'inputLen', 'hasInput', 'goalLen', 'goalIndex === index']) {
    assert(markup('desk').includes(binding))
  }
  const desk = open('desk')
  const long = '字'.repeat(1500)
  desk.field(event({ key: 'input' }, long))
  assert.deepEqual(desk.patches, [{ inputLen: 1500, hasInput: true }])
  assert.equal(desk.data.input, long)
  assert.equal(desk.data.inputText, '')
  console.log('1500 chars, input patch bytes:', Buffer.byteLength(JSON.stringify(desk.patches[0])))
  // 中间等长替换只改变逻辑层的原文，长度和清空按钮状态都没变。
  const edited = long.slice(0, 750) + '改' + long.slice(751)
  desk.patches.length = 0
  desk.field(event({ key: 'input' }, edited))
  assert.equal(desk.data.input, edited)
  assert.deepEqual(desk.patches, [])
  desk.clearInput()
  assert.deepEqual(desk.patches.at(-1), { input: '', inputText: '', inputLen: 0, hasInput: false, suggest: '' })
  desk.pickGoal(event({ value: desk.data.goalOptions[0] }))
  const chosen = desk.data.goalOptions[0]
  assert.deepEqual(desk.patches.at(-1), {
    goal: chosen, goalText: chosen, goalLen: chosen.length, goalIndex: 0, suggest: ''
  })
  const goal = '目'.repeat(300)
  desk.field(event({ key: 'goal' }, goal))
  assert.equal(desk.data.goal, goal)
  assert.deepEqual(desk.patches.at(-1), { goalLen: 300, goalIndex: -1 })
  desk.field(event({ key: 'goal' }, desk.data.goalOptions[1]))
  assert.equal(desk.data.goalIndex, 1)
  desk.pickGoal(event({ value: desk.data.goalOptions[0] }))
  assert.equal(desk.data.goal, desk.data.goalText)
  assert.equal(desk.data.goalIndex, 0)

  const ideas = open('ideas')
  const library = require('../miniprogram/lib/ideas')
  assert.equal(ideas.data.totalCount, library.length)
  const id = library[0].id
  function once(method, dataset) {
    ideas.patches.length = 0
    ideas[method](event(dataset))
    assert.equal(ideas.patches.length, 1, method)
    assert.ok(ideas.patches[0].items, method)
  }
  once('pickWho', { value: '老板' })
  assert(ideas.data.items.every(item => item.who.includes('老板')))
  once('pickWhat', { value: '汇报' })
  once('pickSituation', { value: '被甩锅' })
  once('resetFilters')
  once('toggleFav', { id })
  once('toggleFavOnly')
  assert.deepEqual(ideas.data.items.map(item => item.id), [id])
  once('toggleFav', { id })
  assert.deepEqual(ideas.data.items, [])
  favorites = [id]
  once('onShow')
  assert.equal(ideas.data.items[0].id, id)
  ideas.patches.length = 0
  ideas.onShow()
  assert.deepEqual(ideas.patches, [])
  once('resetFilters')

  const things = open('things')
  things.all = [row('匹配'), row('其他')]
  let now = 0
  const timers = new Map()
  const { setTimeout, clearTimeout } = global
  global.setTimeout = (fn, delay) => {
    timers.set(fn, now + delay)
    return fn
  }
  global.clearTimeout = fn => timers.delete(fn)
  function advance(ms) {
    now += ms
    for (const [fn, at] of timers) {
      if (at > now) continue
      timers.delete(fn)
      fn()
    }
  }
  try {
    for (const page of [ideas, things]) {
      page.patches.length = 0
      const query = page === ideas ? '汇报' : '匹配'
      for (const value of ['无', '无匹配', query]) {
        advance(70)
        page.search(event({}, value))
      }
      advance(149)
      assert.equal(page.data.term, query)
      assert.equal(page.patches.filter(p => p.items).length, 0)
      advance(1)
      assert.equal(page.patches.filter(p => p.items).length, 1)
      if (page === things) assert.deepEqual(page.data.items.map(item => item.title), [query])
      else assert(page.data.items.length && page.data.items.length < library.length)
      for (const method of ['clearSearch', page === ideas ? 'resetFilters' : 'resetFilter', 'onUnload']) {
        page.search(event({}, '取消'))
        page.patches.length = 0
        page[method]()
        advance(200)
        assert.equal(page.patches.length, method === 'onUnload' ? 0 : 1)
        if (method !== 'onUnload') assert.equal(page.data.term, '')
        assert.equal(timers.size, 0)
      }
    }
  } finally {
    Object.assign(global, { setTimeout, clearTimeout })
  }
}

async function cacheAndTime() {
  const desk = open('desk')
  const things = open('things')
  const clock = Date.now
  let now = new Date(2026, 0, 1, 23, 59, 59).getTime()
  Date.now = () => now
  try {
    const wait = { ...row('wait'), status: 'waiting', updated: now - 86400000, person: '同事', project: '项目' }
    const start = Promise.all([desk.onShow(), things.onShow()])
    const initial = app.caseList
    assert.equal(initial.until, now + 12000)
    assert.equal(things.data.loading, true)
    take()({ items: [wait], extra: [wait, row('extra')] })
    await start
    assert.equal(desk.summaryState, initial)
    assert.equal(things.page, initial)
    assert.deepEqual(desk.data.recent.map(r => r._id), ['extra', 'wait'])
    assert.deepEqual(things.data.items.map(r => r._id), ['wait'])
    assert.equal(desk.data.recent[1].overdue, false)
    desk.patches.length = things.patches.length = 0
    await desk.onShow()
    await things.onShow()
    assert.deepEqual(desk.patches, [])
    assert.deepEqual(things.patches, [])
    now++
    app.selectedIdea = '新主意'
    await desk.onShow()
    await things.onShow()
    assert.deepEqual(desk.patches, [{ idea: '新主意', 'recent[1].overdue': true }])
    assert.deepEqual(things.patches, [{ 'items[0].overdue': true }])
    assert.equal(desk.data.recent[1].date, '昨天')
    now += 11998
    const date = '2025年12月31日'
    await desk.onShow()
    await things.onShow()
    assert.deepEqual(desk.patches[1], { 'recent[1].date': date })
    assert.deepEqual(things.patches[1], { 'items[0].date': date })
    assert.equal(queue.length, 0)
    now++
    const expired = Promise.all([desk.onShow(), things.onShow()])
    assert.notEqual(app.caseList, initial)
    assert.equal(desk.data.listLoading, false)
    assert.equal(things.data.loading, false)
    assert.equal(things.data.refreshing, true)
    assert.equal(things.data.items.length, 1)
    take()({ ok: false, message: '服务开小差了，请稍后再试' })
    await expired
    assert.deepEqual(desk.data.people, ['同事'])
    assert.deepEqual(desk.data.projects, ['项目'])
    assert.equal(desk.data.recent.length, 2)
    assert.equal(things.data.items.length, 1)
    assert.equal(things.data.refreshing, false)
    for (const page of [desk, things]) assert.equal(page.data.error, '服务开小差了，请稍后再试')
    const slow = Promise.all([desk.onShow(), things.onShow()])
    now += 12000
    take()({ items: [row('expired')] })
    await slow
    assert.equal(desk.data.recent[0]._id, 'extra')
    assert.equal(things.data.items[0]._id, 'wait')
    assert.equal(things.data.refreshing, false)
    const restart = things.onShow()
    take()({ items: batch('fresh') })
    await restart
    now += 13000
    const append = things.next()
    now += 12000
    take('list', 50)({ items: [row('too late')] })
    await append
    assert.equal(things.data.items.length, 50)
    assert.equal(things.data.loadingMore, false)
    assert.equal(things.data.more, true)
  } finally {
    Date.now = clock
  }
}

async function pagingAndRefresh() {
  const desk = open('desk')
  const things = open('things')
  const start = Promise.all([desk.onShow(), things.onShow()])
  take()({ items: batch('a'), extra: [] })
  await start
  const before = things.all
  things.patches.length = 0
  const append = things.next()
  await things.load(true)
  await things.onShow()
  assert.equal(things.all, before)
  assert.deepEqual(things.patches, [{ loadingMore: true }])
  take('list', 50)({ ok: false, message: '服务正在准备中，请稍后再试' })
  await append
  assert.equal(things.all, before)
  assert.equal(things.data.more, true)
  assert.equal(things.data.loadingMore, false)
  assert.equal(things.data.error, '服务正在准备中，请稍后再试')
  things.patches.length = 0
  await things.onShow()
  assert.deepEqual(things.patches, [])
  const retry = things.retry()
  take('list', 50)({ items: batch('b') })
  await boundary(50, row('a49'), batch('b'))
  await verifyFirst(batch('a'))
  await retry
  assert.equal(things.all.length, 100)
  assert.equal(things.data.counts[0], 100)
  assert.equal(things.data.items[50]._id, 'b0')
  await things.onShow()
  assert.equal(things.data.items.length, 100)
  const old = things.all
  const stopCount = stops
  for (const page of [desk, things]) {
    const pull = page.onPullDownRefresh()
    assert.equal(desk.data.listLoading, false)
    assert.equal(things.data.loading, false)
    assert.equal(things.data.items.length, 100)
    take()({ ok: false, message: '服务暂时不可用，请稍后再试' })
    await pull
    assert.equal(page.data.error, '服务暂时不可用，请稍后再试')
    assert.equal(desk.data.recent[0]._id, 'a0')
    assert.equal(things.all, old)
    assert.equal(things.data.more, true)
  }
  assert.equal(stops, stopCount + 2)
  const late = things.next()
  const finishLate = take('list', 100)
  things.patches.length = 0
  const pull = things.onPullDownRefresh()
  await things.load(true)
  assert.equal(things.data.loadingMore, false)
  assert.equal(things.data.refreshing, true)
  assert.equal(things.all, old)
  assert.equal(things.patches.some(patch => patch.items), false)
  take()({ items: batch('c'), extra: [] })
  await pull
  assert.equal(things.patches.filter(patch => patch.items).length, 1)
  finishLate({ items: [row('late')] })
  await late
  assert.equal(things.all.length, 50)
  assert.equal(things.data.items[0]._id, 'c0')
  assert.equal(things.data.more, true)
  assert.equal(things.data.refreshing, false)
  const pending = things.next()
  const older = take('list', 50)
  const fresh = desk.onPullDownRefresh()
  take()({ items: [row('fresh')] })
  await fresh
  older({ items: [row('stale')] })
  await pending
  assert.equal(things.data.loadingMore, false)
  assert.equal(things.all.length, 50)
  await things.onShow()
  assert.equal(things.data.more, false)
  assert.equal(things.data.items[0]._id, 'fresh')
  assert.equal(desk.data.recent[0]._id, 'fresh')
  assert.equal(stops, stopCount + 4)
  const competing = things.load(false, true)
  const first = take()
  const current = things.load(false, true)
  take()({ items: [row('winner')] })
  await current
  first({ ok: false, message: '迟到的错误' })
  await competing
  assert.equal(things.data.items[0]._id, 'winner')
  assert.equal(things.data.error, '')
}

async function invalidation() {
  const desk = open('desk')
  const things = open('things')
  const show = () => Promise.all([desk.onShow(), things.onShow()])
  const load = show()
  take()({ items: batch('old'), extra: [] })
  await load
  const append = things.next()
  const latePage = take('list', 50)
  const oldRefresh = desk.loadList(true)
  const lateSummary = take()
  const write = request({ action: 'delete' })
  const deleted = take('delete')
  assert.equal(app.caseList, null)
  const during = things.onShow()
  const duringWrite = take()
  assert.deepEqual(things.data.items, [])
  assert.equal(things.data.more, false)
  latePage({ items: [row('obsolete')] })
  lateSummary({ items: [row('obsolete')] })
  await Promise.all([append, oldRefresh])
  assert.deepEqual(desk.data.recent, [])
  deleted({ deleted: true })
  await write
  duringWrite({ items: [row('during')] })
  await during
  assert.deepEqual(things.all, [])
  assert.equal(things.data.loading, false)
  assert.equal(app.caseList, null)
  const after = show()
  take()({ items: batch('new'), extra: [] })
  await after
  const paging = things.next()
  const more = take('list', 50)
  const saving = request({ action: 'close' })
  take('close')({ item: row('saved'), turns: [] })
  await saving
  more({ items: [row('obsolete')] })
  await paging
  assert.equal(things.data.loadingMore, false)
  assert.deepEqual(things.data.items, [])
  const fail = show()
  assert.deepEqual(desk.data.recent, [])
  take()({ ok: false, message: '写后刷新失败' })
  await fail
  assert.deepEqual(desk.data.recent, [])
  assert.deepEqual(things.data.items, [])
  const write1 = request({ action: 'ai' })
  const write2 = request({ action: 'sent' })
  take('ai')({ item: row('saved'), turns: [] })
  await write1
  const finishWrite = take('sent')
  const overlapping = desk.onShow()
  take()({ items: [row('not committed')] })
  await overlapping
  assert.deepEqual(desk.data.recent, [])
  finishWrite({ item: row('saved'), turns: [] })
  await write2
  const cloud = show()
  take()({ items: [{ ...row('cloud'), person: '人物', project: '项目' }] })
  await cloud
  const slow = desk.loadList(true)
  const late = take()
  const slowThings = things.onShow()
  app.globalData.mode = 'local'
  const local = show()
  assert.deepEqual(desk.data.people, [])
  assert.deepEqual(desk.data.projects, [])
  assert.deepEqual(things.data.items, [])
  await local
  app.globalData.mode = 'cloud'
  const again = show()
  take()({ ok: false, message: '状态已变化，请刷新' })
  await again
  late({ items: [row('wrong mode')] })
  await Promise.all([slow, slowThings])
  assert.deepEqual(desk.data.recent, [])
  assert.deepEqual(things.data.items, [])
  assert.equal(things.data.error, '状态已变化，请刷新')
  const legacy = desk.onShow()
  take()({ items: batch('closed').map(r => ({ ...r, status: 'closed' })) })
  await tick()
  const second = take('list', 50)
  const newer = things.load(false, true)
  take()({ items: [row('replacement')] })
  await newer
  second({ items: batch('retired') })
  await legacy
  assert.deepEqual(desk.data.recent, [])
  await desk.onShow()
  assert.equal(desk.data.recent[0]._id, 'replacement')
  const last = things.load(false, true)
  things.onUnload()
  things.patches.length = 0
  take()({ items: [row('gone')] })
  await last
  assert.deepEqual(things.patches, [])
}

async function foregroundRefresh() {
  const desk = open('desk')
  const things = open('things')
  const first = Promise.all([desk.onShow(), things.onShow()])
  const late = take()
  app.onHide()
  const second = Promise.all([desk.onShow(), things.onShow()])
  take()({ items: [row('current')] })
  await second
  desk.patches.length = things.patches.length = 0
  late({ items: [row('background')] })
  await first
  assert.deepEqual(desk.patches, [])
  assert.deepEqual(things.patches, [])
  assert.equal(desk.data.recent[0]._id, 'current')
  assert.equal(things.data.items[0]._id, 'current')

  // 即使加载方法本身抛出异常，也要结束原生下拉动画。
  for (const [page, method] of [[desk, 'loadList'], [things, 'load']]) {
    const before = stops
    page[method] = async () => { throw new Error('刷新异常') }
    await assert.rejects(page.onPullDownRefresh(), /刷新异常/)
    assert.equal(stops, before + 1)
  }
}

async function backgroundAfterFailedRefresh() {
  const things = open('things')
  const first = things.onShow()
  take()({ items: batch('kept') })
  await first
  const original = things.all
  const refresh = things.load(false, true)
  take()({ ok: false, message: '服务开小差了，请稍后再试' })
  await refresh
  assert.equal(app.caseList, null)

  things.patches.length = 0
  const pending = things.next()
  const late = take('list', 50)
  app.onHide()
  late({ items: [row('background')] })
  await pending
  assert.equal(things.all, original)
  assert.equal(things.all.length, 50)
  assert.equal(things.data.loadingMore, false)
  assert.equal(things.data.more, true)
  assert.equal(things.retryAppend, false)
  const returning = things.onShow()
  take()({ ok: false, message: '前台刷新失败' })
  await returning
  assert.equal(things.data.items.length, 50)
  assert.equal(things.data.counts[0], 50)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p))

  // 另一页刷新失败也不能让刷新前发出的翻页请求再次生效。
  const competing = things.next()
  const superseded = take('list', 50)
  const desk = open('desk')
  const reload = desk.onShow()
  take()({ ok: false, message: '首页刷新失败' })
  await reload
  superseded({ items: [row('obsolete')] })
  await competing
  assert.equal(things.all, original)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p))

  // 未切后台时允许从有效旧列表继续翻页，临时标记不能成为首批缓存。
  const next = things.next()
  take('list', 50)({ items: [row('foreground')] })
  await boundary(50, row('kept49'), [row('foreground')])
  await verifyFirst(batch('kept'))
  await next
  assert.equal(things.data.items[50]._id, 'foreground')
  assert.equal(app.caseList, null)
}

async function retryTimedOutAppend() {
  const things = open('things')
  const clock = Date.now
  let now = clock()
  Date.now = () => now
  try {
    const first = things.onShow()
    take()({ items: batch('first') })
    await first
    const second = things.next()
    take('list', 50)({ items: batch('second') })
    await boundary(50, row('first49'), batch('second'))
    await verifyFirst(batch('first'))
    await second
    const original = things.all
    const visible = structuredClone(things.data.items)
    things.patches.length = 0
    const third = things.next()
    now += 12001
    take('list', 100)({ items: [row('late')] })
    await third
    assert.equal(things.retryAppend, true)
    assert.equal(things.data.loadingMore, false)
    assert.equal(things.data.more, true)
    assert.ok(things.data.error)
    assert.equal(things.all, original)
    assert.deepEqual(things.data.items, visible)
    assert(!things.patches.some(p => 'items' in p || 'counts' in p))
    const retry = things.retry()
    assert.equal(things.data.loadingMore, true)
    take('list', 100)({ items: [row('third')] })
    await boundary(100, row('second49'), [row('third')])
    await verifyFirst(batch('first'))
    await retry
    assert.deepEqual(things.data.items.slice(0, 100), visible)
    assert.equal(things.data.items[100]._id, 'third')
    assert.equal(things.data.counts[0], 101)
    assert.equal(things.data.more, false)
    assert.equal(things.retryAppend, false)
    assert.equal(things.patches.filter(p => p['items[100]']).length, 1)
    assert(!things.patches.some(p => p.items))
  } finally {
    Date.now = clock
  }
}

async function overdueAfterFailedRefresh() {
  const desk = open('desk')
  const things = open('things')
  const clock = Date.now
  let now = clock()
  Date.now = () => now
  try {
    const wait = { ...row('wait'), status: 'waiting', updated: now - 86400000 }
    const other = { ...wait, _id: 'other', updated: wait.updated + 13000 }
    const show = () => Promise.all([desk.onShow(), things.onShow()])
    const first = show()
    take()({ items: [{ ...row('active'), updated: now }, other, wait], extra: [] })
    await first
    things.select(event({ index: 3 }))
    assert.equal(desk.data.recent[2].overdue, false)
    assert.equal(things.data.items[1].overdue, false)
    desk.patches.length = things.patches.length = 0
    now += 13000
    const refresh = show()
    take()({ ok: false, message: '服务开小差了，请稍后再试' })
    await refresh
    assert.equal(desk.data.recent[2].overdue, true)
    assert.equal(things.data.items[1].overdue, true)
    assert.equal(desk.data.recent[1].overdue, false)
    assert.equal(things.data.items[0].overdue, false)
    assert.deepEqual(desk.patches, [{ 'recent[2].overdue': true, error: '服务开小差了，请稍后再试' }])
    assert.deepEqual(things.patches, [
      { refreshing: true },
      { 'items[1].overdue': true, refreshing: false, error: '服务开小差了，请稍后再试' }
    ])

    // 第二条记录在请求途中越过阈值，即使响应过期也须更新保留行。
    desk.patches.length = things.patches.length = 0
    const slow = show()
    now += 12000
    take()({ ok: false, message: '迟到的失败' })
    await slow
    for (const [page, path] of [[desk, 'recent[1].overdue'], [things, 'items[0].overdue']]) {
      assert.equal(page.patches.at(-1)[path], true)
      assert(!page.patches.some(p => 'items' in p || 'recent' in p || 'counts' in p))
    }
  } finally {
    Date.now = clock
  }
}

async function appendAfterExpiredPull() {
  const things = open('things')
  const clock = Date.now
  let now = clock()
  Date.now = () => now
  try {
    const first = things.onShow()
    const rows = batch('a')
    rows[0] = { ...rows[0], status: 'waiting', updated: now - 86400000 }
    take()({ items: rows })
    await first
    const second = things.next()
    take('list', 50)({ items: batch('b') })
    await boundary(50, row('a49'), batch('b'))
    await verifyFirst(rows)
    await second
    const original = things.all
    const before = stops
    things.patches.length = 0
    const pull = things.onPullDownRefresh()
    now += 12001
    take()({ items: batch('expired') })
    await pull
    assert.equal(stops, before + 1)
    assert.equal(app.caseList, null)
    assert.equal(things.all, original)
    assert.equal(things.data.counts[0], 100)
    assert.equal(things.data.more, true)
    assert.equal(things.data.refreshing, false)
    assert.equal(things.patches.at(-1)['items[0].overdue'], true)
    assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))

    const third = things.next()
    take('list', 100)({ items: [row('third')] })
    await boundary(100, row('b49'), [row('third')])
    await verifyFirst(rows)
    await third
    const updates = things.patches.filter(p => p['items[100]'])
    assert.equal(updates.length, 1)
    assert.equal(updates[0]['items[100]']._id, 'third')
    assert(!things.patches.some(p => p.items))
    assert.deepEqual(things.data.items.map(r => r._id), [...original.map(r => r._id), 'third'])
    assert.equal(new Set(things.data.items.map(r => r._id)).size, 101)
    assert.equal(updates[0].counts[0], 101)
    assert.equal(updates[0].more, false)

    // 较早的下拉请求超时，不能误删另一页刚刚创建的有效首批。
    const older = things.onPullDownRefresh()
    const late = take()
    now += 12001
    const desk = open('desk')
    const newer = desk.onShow()
    const current = app.caseList
    late({ items: batch('obsolete') })
    await older
    assert.equal(app.caseList, current)
    assert.equal(things.data.counts[0], 101)
    take()({ items: [row('newest')] })
    await newer
    assert.equal(desk.data.recent[0]._id, 'newest')
  } finally {
    Date.now = clock
  }
}

async function recoverMovedRecord() {
  const things = open('things')
  const records = Array.from({ length: 52 }, (_, i) => ({ ...row('id' + (i + 1)), updated: 1000 - i }))
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  const refresh = things.onPullDownRefresh()
  take()({ ok: false, message: '服务暂时不可用，请稍后再试' })
  await refresh
  const original = things.all
  // 另一客户端更新第 52 条，旧偏移量现在读到第 50、51 条。
  const moved = { ...records[51], title: '刚刚更新', updated: 2000 }
  const reordered = [moved, ...records.slice(0, 51)]
  things.patches.length = 0
  const next = things.next()
  take('list', 50)({ items: reordered.slice(50) })
  await tick()
  take()({ items: reordered.slice(0, 50) })
  await tick()
  assert.equal(things.all, original)
  assert.equal(things.data.counts[0], 50)
  assert.equal(things.data.more, true)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
  take('list', 50)({ items: reordered.slice(50) })
  await boundary(50, reordered[49], reordered.slice(50))
  await verifyFirst(reordered)
  await next
  const updates = things.patches.filter(p => p.items)
  assert.equal(updates.length, 1)
  const ids = updates[0].items.map(r => r._id)
  assert.deepEqual(ids, reordered.map(r => r._id))
  assert.equal(new Set(ids).size, 52)
  assert.deepEqual(things.all.map(r => r._id), ids)
  assert.equal(things.data.items[0].title, '刚刚更新')
  assert.deepEqual(updates[0].counts, [52, 0, 52, 0, 0])
  assert.equal(updates[0].more, false)
  assert.equal(things.data.error, '')
  assert.equal(things.data.loadingMore, false)
  assert.equal(things.page, app.caseList)
  await things.onShow()
  assert.equal(things.data.items.length, 52)
}

async function interruptedPageRecovery() {
  const things = open('things')
  const start = things.onShow()
  const rows = batch('kept')
  take()({ items: rows })
  await start
  const original = things.all
  things.patches.length = 0
  const next = things.next()
  take('list', 50)({ items: [{ ...row('newer'), updated: rows[49].updated + 1 }] })
  await tick()
  take()({ items: batch('changed') })
  await tick()
  // 重读仍重叠，不能无限重试、发布半批或把更多按钮关掉。
  take('list', 50)({ items: [row('changed49')] })
  await next
  assert.equal(queue.length, 0)
  assert.ok(things.data.error)
  assert.equal(app.caseList, null)
  assert.equal(things.all, original)
  assert.equal(things.data.more, true)

  const retry = things.retry()
  take()({ items: batch('new') })
  await tick()
  const late = take('list', 50)
  app.onHide()
  late({ items: [row('late')] })
  await retry
  assert.equal(things.all, original)
  assert.equal(things.data.counts[0], 50)
  assert.equal(things.data.more, true)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
  const returning = things.onShow()
  take()({ items: batch('current') })
  await tick()
  take('list', 50)({ items: batch('tail') })
  await boundary(50, row('current49'), batch('tail'))
  await verifyFirst(batch('current'))
  await returning
  assert.equal(things.data.items[0]._id, 'current0')
  assert.equal(things.data.items[99]._id, 'tail49')
  assert.equal(things.data.counts[0], 100)
  assert.equal(things.data.more, true)
  assert.equal(things.patches.filter(p => p.items).length, 1)
}

const ordered = () => Array.from({ length: 52 }, (_, i) => ({
  ...row('id' + (i + 1)), updated: 1000 - i, status: i < 49 ? 'closed' : 'active'
}))
const idsOf = rows => rows.map(r => r._id)

async function legacyMovedRecord() {
  const desk = open('desk')
  const things = open('things')
  const records = ordered()
  const moved = [{ ...records[51], updated: 2000 }, ...records.slice(0, 51)]
  const pending = desk.onShow()
  const shared = things.onShow()
  take()({ items: records.slice(0, 50) })
  await shared
  await tick()
  assert.equal(things.data.items[0]._id, 'id1')
  // 旧首批最后是第 50 条，置顶后下一页又返回第 50、51 条。
  take('list', 50)({ items: moved.slice(50) })
  await tick()
  take()({ items: moved.slice(0, 50) })
  await tick()
  take('list', 50)({ items: moved.slice(50) })
  await tick()
  assert.equal(desk.patches.some(p => p.recent), false)
  const reload = things.onShow()
  await tick()
  assert.equal(things.data.items[0]._id, 'id1')
  take('list', 49)({ items: moved.slice(49) })
  await verifyFirst(moved)
  await Promise.all([pending, reload])
  const updates = desk.patches.filter(p => p.recent)
  assert.equal(updates.length, 1)
  const cached = await app.caseList.summary
  for (const recent of [updates[0].recent, desk.data.recent, cached.recent]) {
    assert.deepEqual(idsOf(recent), ['id52', 'id50', 'id51'])
    assert.equal(new Set(idsOf(recent)).size, 3)
    assert.equal(recent[0].updated, 2000)
  }
  assert.deepEqual((await app.caseList.first).items, moved.slice(0, 50))
  assert.deepEqual(idsOf(things.data.items), idsOf(moved.slice(0, 50)))
  desk.patches.length = 0
  await desk.onShow()
  assert.deepEqual(desk.patches, [])
}

async function deletedBeforeOffset() {
  const things = open('things')
  const records = ordered()
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  const pull = things.onPullDownRefresh()
  take()({ ok: false, message: '服务开小差了，请稍后再试' })
  await pull
  assert.equal(things.data.error, '服务开小差了，请稍后再试')
  assert.equal(app.caseList, null)
  const original = things.all
  const kept = records.slice(1)
  things.patches.length = 0
  const next = things.next()
  // 第 1 条删除后，旧偏移只读到第 52 条。无重复、没有时间倒挂。
  take('list', 50)({ items: kept.slice(50) })
  await tick()
  take('list', 49)({ items: kept.slice(49) })
  await tick()
  take()({ items: kept.slice(0, 50) })
  await tick()
  take('list', 50)({ items: kept.slice(50) })
  await tick()
  assert.equal(things.all, original)
  assert.equal(things.data.more, true)
  assert.equal(things.data.counts[0], 50)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
  take('list', 49)({ items: kept.slice(49) })
  await verifyFirst(kept)
  await next
  const updates = things.patches.filter(p => 'items' in p || 'counts' in p || 'more' in p)
  assert.equal(updates.length, 1)
  const ids = idsOf(updates[0].items)
  assert.deepEqual(ids, idsOf(kept))
  assert.equal(new Set(ids).size, 51)
  assert(!ids.includes('id1'))
  assert(ids.includes('id51'))
  assert.deepEqual(idsOf(things.all), ids)
  assert.deepEqual(updates[0].counts, [51, 0, 3, 0, 48])
  assert.equal(updates[0].more, false)
  assert.equal(things.data.error, '')
  assert.equal(things.data.loadingMore, false)
}

async function legacyConflictOnReread() {
  const desk = open('desk')
  const start = desk.onShow()
  take()({ items: [{ ...row('good'), person: '人物', project: '项目' }] })
  await start
  const previous = desk.summaryState
  const records = ordered()
  desk.patches.length = 0
  const pull = desk.onPullDownRefresh()
  const rejected = app.caseList
  take()({ items: records.slice(0, 50) })
  await tick()
  take('list', 50)({ items: [{ ...records[50], updated: 2000 }] })
  await tick()
  take()({ items: records.slice(0, 50) })
  await tick()
  take('list', 50)({ items: records.slice(50) })
  await tick()
  take('list', 49)({ items: records.slice(50) })
  await pull
  assert.equal(desk.summaryState, previous)
  assert.deepEqual(idsOf(desk.data.recent), ['good'])
  assert.deepEqual(desk.data.people, ['人物'])
  assert.deepEqual(desk.data.projects, ['项目'])
  assert(!desk.patches.some(p => p.recent || p.people || p.projects))
  assert.match(desk.data.error, /重试/)
  assert.equal(rejected.summary, null)
  assert.equal(app.caseList, null)
  assert.equal(queue.length, 0)
}

async function emptyTailConflict() {
  const things = open('things')
  const records = ordered()
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  const original = things.all
  const counts = things.data.counts
  things.patches.length = 0
  const next = things.next()
  // 两次都恰好只剩一整页，空尾页也要核对边界。
  for (const shift of [1, 2]) {
    if (shift === 2) {
      take()({ items: records.slice(1, 51) })
      await tick()
    }
    take('list', 50)({ items: [] })
    await tick()
    take('list', 49)({ items: [records[49 + shift]] })
    await tick()
  }
  await next
  assert.equal(things.all, original)
  assert.equal(things.data.counts, counts)
  assert.equal(things.data.more, true)
  assert.equal(things.data.refreshing, false)
  assert.match(things.data.error, /重试/)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
  assert.equal(app.caseList, null)
  assert.equal(queue.length, 0)
}

function assertPublishedList(things, expected, counts) {
  const updates = things.patches.filter(p => 'items' in p || 'counts' in p || 'more' in p)
  assert.equal(updates.length, 1)
  assert.deepEqual(idsOf(things.all), idsOf(expected))
  for (const view of [updates[0], things.data]) {
    assert.deepEqual(idsOf(view.items), idsOf(expected))
    assert.equal(new Set(idsOf(view.items)).size, expected.length)
    assert.deepEqual(view.counts, counts)
    assert.equal(view.more, false)
    assert.equal(view.loadingMore, false)
    assert.equal(view.loading, false)
    assert.equal(view.refreshing, false)
  }
  assert.equal(things.data.error, '')
}

async function cancelledOffset() {
  const records = ordered()
  const things = open('things')
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  const pull = things.onPullDownRefresh()
  take()({ ok: false, message: '服务开小差了，请稍后再试' })
  await pull
  assert.equal(things.data.error, '服务开小差了，请稍后再试')
  assert.equal(app.caseList, null)
  const original = things.all
  // 删第 1 条、置顶第 52 条，旧偏移和边界都看不出第 1 条已被替换。
  const current = [{ ...records[51], updated: 2000 }, ...records.slice(1, 51)]
  assert.deepEqual(current.slice(49), records.slice(49, 51))
  things.patches.length = 0
  const next = things.next()
  take('list', 50)({ items: current.slice(50) })
  await boundary(50, current[49], current.slice(50))
  await verifyFirst(current)
  await tick()
  assert.equal(queue[0].data.withSummary, true)
  take()({ items: current.slice(0, 50) })
  await tick()
  take('list', 50)({ items: current.slice(50) })
  await boundary(50, current[49], current.slice(50))
  assert.equal(things.all, original)
  assert.equal(things.data.more, true)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
  await verifyFirst(current)
  await next
  assertPublishedList(things, current, [51, 0, 3, 0, 48])
  assert.equal(things.data.items[0]._id, 'id52')
  assert(!idsOf(things.data.items).includes('id1'))
  assert.deepEqual((await app.caseList.first).items, current.slice(0, 50))
}

async function replacedFirstAppend() {
  const desk = open('desk')
  const things = open('things')
  const records = ordered()
  const moved = [{ ...records[51], updated: 2000 }, ...records.slice(0, 51)]
  const summary = desk.onShow()
  const first = things.onShow()
  take()({ items: records.slice(0, 50) })
  await first
  const page = things.page
  const original = things.all
  await tick()
  take('list', 50)({ items: moved.slice(50) })
  await tick()
  take()({ items: moved.slice(0, 50) })
  await tick()
  take('list', 50)({ items: moved.slice(50) })
  await boundary(50, moved[49], moved.slice(50))
  await verifyFirst(moved)
  await summary
  assert.equal(page, app.caseList)
  assert.notEqual(things.loadedFirst, page.first)
  assert.deepEqual(idsOf((await page.summary).recent), ['id52', 'id50', 'id51'])
  things.patches.length = 0
  const next = things.next()
  await tick()
  await things.onShow()
  take('list', 50)({ items: moved.slice(50) })
  await boundary(50, moved[49], moved.slice(50))
  assert.deepEqual(things.patches, [{ loadingMore: true }])
  assert.equal(things.all, original)
  await verifyFirst(moved)
  await next
  assertPublishedList(things, moved, [52, 0, 3, 0, 49])
  assert.equal(things.loadedFirst, page.first)
  things.patches.length = 0
  await things.onShow()
  assert.deepEqual(things.patches, [])
}

async function latestSummaryById() {
  const desk = open('desk')
  const stable = { ...row('stable'), updated: 60, person: '甲' }
  const shared = { ...row('shared'), updated: 20, person: '旧人物' }
  const branch = { ...row('branch'), updated: 10, project: '旧项目' }
  const pending = desk.onShow()
  take()({
    items: [stable, shared],
    extra: [
      branch, { ...stable, updated: 30, status: 'draft' },
      { ...shared, updated: 40, status: 'waiting', person: '乙' },
      { ...branch, updated: 50, status: 'waiting', project: '新项目' },
      { ...branch, updated: 25 }
    ]
  })
  await pending
  const updates = desk.patches.filter(p => p.recent || p.people || p.projects)
  assert.equal(updates.length, 1)
  for (const view of [updates[0], desk.data, await app.caseList.summary]) {
    assert.deepEqual(view.recent.map(r => [r._id, r.status, r.updated]), [
      ['stable', 'active', 60], ['branch', 'waiting', 50], ['shared', 'waiting', 40]
    ])
    assert.deepEqual(view.people, ['甲', '乙'])
    assert.deepEqual(view.projects, ['新项目'])
  }
  desk.patches.length = 0
  await desk.onShow()
  assert.deepEqual(desk.patches, [])
}

async function firstPageConflictTwice() {
  const things = open('things')
  const records = ordered()
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  const original = things.all
  const counts = things.data.counts
  things.patches.length = 0
  const next = things.next()
  for (const index of [12, 32]) {
    if (index === 32) {
      take()({ items: records.slice(0, 50) })
      await tick()
    }
    take('list', 50)({ items: records.slice(50) })
    await boundary(50, records[49], records.slice(50))
    // 首尾不变，只有首批中间一条发生变化。
    records[index] = { ...records[index], status: 'waiting', updated: records[index].updated + 1 }
    await verifyFirst(records)
    await tick()
  }
  await next
  assert.equal(queue.length, 0)
  assert.equal(app.caseList, null)
  assert.equal(things.all, original)
  assert.equal(things.data.counts, counts)
  assert.equal(things.data.more, true)
  assert.equal(things.data.loadingMore, false)
  assert.match(things.data.error, /重试/)
  assert(!things.patches.some(p => 'items' in p || 'counts' in p || 'more' in p))
}

async function replacedFirstEndsList() {
  const desk = open('desk')
  const things = open('things')
  const records = ordered()
  const summary = desk.onShow()
  const first = things.onShow()
  take()({ items: records.slice(0, 50) })
  await first
  await tick()
  take('list', 50)({ items: records.slice(49) })
  await tick()
  const short = records.slice(49)
  take()({ items: short })
  await summary
  assert.notEqual(things.loadedFirst, app.caseList.first)
  things.patches.length = 0
  await things.next()
  assert.deepEqual(things.patches[0], { loadingMore: true })
  assertPublishedList(things, short, [3, 0, 3, 0, 0])
  assert.equal(queue.length, 0)
}

async function sharedLatestFirst() {
  const desk = open('desk')
  const things = open('things')
  const first = Promise.all([things.onShow(), desk.onShow()])
  const updated = { ...row('changed'), status: 'waiting', updated: 30 }
  const other = { ...row('other'), updated: 20 }
  take()({ items: [other, row('changed')], extra: [updated, row('older'), row('changed')] })
  await first
  assert.equal(things.page, desk.summaryState)
  const shared = await things.page.first
  assert.deepEqual(shared.items, [updated, other])
  assert.deepEqual(idsOf(shared.extra), ['older'])
  assertPublishedList(things, shared.items, [2, 0, 1, 1, 0])
  for (const view of [things.data.items, desk.data.recent, (await things.page.summary).recent]) {
    assert.deepEqual(view.filter(r => r._id === 'changed').map(r => r.status), ['waiting'])
  }
}

async function longLegacyScan() {
  const desk = open('desk')
  const clock = Date.now
  let now = clock()
  Date.now = () => now
  try {
    const pending = desk.onShow()
    const page = app.caseList
    const closed = Array.from({ length: 300 }, (_, i) => ({ ...row('old' + i), status: 'closed' }))
    const tail = [row('last')]
    const offsets = []
    for (const offset of [0, 50, 100, 150, 200, 250, 300, 299, 0]) {
      assert.equal(queue.length, 1)
      offsets.push(queue[0].data.offset)
      now += 2500
      take('list', offset)({ items: closed.concat(tail).slice(offset, offset + 50) })
      await tick()
    }
    await pending
    assert(now > page.until)
    assert.equal(offsets.length, 9)
    assert.equal(desk.data.error, '')
    assert.deepEqual(idsOf(desk.data.recent), ['last'])
    assert.deepEqual(idsOf((await page.summary).recent), ['last'])
    const refresh = desk.onShow()
    assert.notEqual(app.caseList, page)
    now += 12001
    take()({ items: [row('late')] })
    await refresh
    assert.deepEqual(idsOf(desk.data.recent), ['last'])
    assert.match(desk.data.error, /超时/)
  } finally {
    Date.now = clock
  }
}

async function explicitRefreshAfterConflict() {
  const things = open('things')
  const start = things.onShow()
  take()({ items: batch('old') })
  await start
  const next = things.next()
  take('list', 50)({ items: [row('old49')] })
  await tick()
  take()({ items: batch('new') })
  await tick()
  take('list', 50)({ ok: false, message: '重读超时' })
  await next
  assert.equal(things.reloadLimit, 100)
  assert.equal(things.data.items[0]._id, 'old0')
  const pull = things.onPullDownRefresh()
  assert.equal(things.reloadLimit, 0)
  take()({ ok: false, message: '服务暂时不可用，请稍后再试' })
  await pull
  const retry = things.retry()
  take()({ items: batch('fresh') })
  await tick()
  assert.equal(queue.length, 0)
  await retry
  assert.deepEqual(idsOf(things.data.items), idsOf(batch('fresh')))
  assert.equal(things.data.more, true)
  assert.equal(things.data.error, '')
}

async function recoverReturnedAppend() {
  for (const action of ['retry', 'onShow', 'onPullDownRefresh', 'late']) {
    app.onHide()
    const things = open('things')
    const desk = open('desk')
    const records = ordered()
    const moved = [{ ...records[51], updated: 2000 }, ...records.slice(0, 51)]
    const start = things.onShow()
    take()({ items: records.slice(0, 50) })
    await start
    things.patches.length = 0
    const pending = things.next()
    const late = take('list', 50)
    const summary = desk.onShow()
    await tick()
    take('list', 50)({ items: moved.slice(50) })
    await tick()
    take()({ ok: false, message: '首页重读失败' })
    await summary
    assert.equal(app.caseList, null)
    if (action !== 'late') {
      late({ items: records.slice(50) })
      await pending
      assert.equal(things.retryAppend, true)
    }
    for (let n = 0; n < (action === 'onShow' ? 2 : 1); n++) {
      const back = things.onShow()
      take()({ ok: false, message: '自动刷新失败' })
      await back
      assert.equal(things.reloadLimit, 100)
      assert.deepEqual(idsOf(things.data.items), idsOf(records.slice(0, 50)))
    }
    const retry = action === 'late' ? things.retry() : things[action]()
    take()({ items: moved.slice(0, 50) })
    if (action !== 'onPullDownRefresh') {
      await tick()
      take('list', 50)({ items: moved.slice(50) })
      await boundary(50, moved[49], moved.slice(50))
      await verifyFirst(moved)
    }
    await retry
    if (action === 'late') {
      late({ items: records.slice(50) })
      await pending
    }
    if (action === 'onPullDownRefresh') {
      assert.deepEqual(idsOf(things.data.items), idsOf(moved.slice(0, 50)))
      assert.equal(things.data.more, true)
    } else {
      assertPublishedList(things, moved, [52, 0, 3, 0, 49])
    }
    assert.equal(things.reloadLimit, 0)
  }
}

async function retryReplacedDuringAppend() {
  const things = open('things')
  const desk = open('desk')
  const records = ordered()
  const moved = [{ ...records[51], updated: 2000 }, ...records.slice(0, 51)]
  const start = things.onShow()
  take()({ items: records.slice(0, 50) })
  await start
  things.patches.length = 0
  const pending = things.next()
  const late = take('list', 50)
  const summary = desk.onShow()
  await tick()
  take('list', 50)({ items: moved.slice(50) })
  await tick()
  take()({ items: moved.slice(0, 50), extra: moved.slice(50) })
  await summary
  assert.notEqual(things.loadedFirst, things.page.first)
  await things.onShow()
  assert.equal(things.data.loadingMore, true)
  late({ items: records.slice(50) })
  await pending
  assert.equal(things.retryAppend, true)
  assert.equal(things.data.loadingMore, false)
  assert.ok(things.data.error)
  await things.onShow()
  assert.equal(things.retryAppend, true)
  assert(!things.patches.some(p => p.items))
  const retry = things.retry()
  assert.equal(things.data.loadingMore, true)
  await tick()
  take('list', 50)({ items: moved.slice(50) })
  await boundary(50, moved[49], moved.slice(50))
  await verifyFirst(moved)
  await retry
  assertPublishedList(things, moved, [52, 0, 3, 0, 49])
  assert.equal(things.retryAppend, false)
}

async function expireAfterReplacement() {
  for (const failed of [false, true]) {
    app.onHide()
    const things = open('things')
    const records = ordered()
    const start = things.onShow()
    take()({ items: records.slice(0, 50) })
    await start
    const pending = things.next()
    const late = take('list', 50)
    things.page.first = Promise.resolve({ items: records.slice(0, 50) })
    if (failed) {
      things.page.failed = true
      app.caseList = null
    }
    late({ items: records.slice(50) })
    await pending
    assert.equal(things.retryAppend, true)
    things.page.until = 0
    const retry = failed ? things.retry() : things.onShow()
    take()({ items: records.slice(0, 50) })
    if (failed) {
      await tick()
      take('list', 50)({ items: records.slice(50) })
      await boundary(50, records[49], records.slice(50))
      await verifyFirst(records)
    }
    await retry
    assert.equal(things.data.items.length, failed ? 52 : 50)
    assert.equal(things.data.error, '')
  }
}

async function slowActions() {
  const old = global.wx
  const nav = [], notices = []
  let paste
  global.wx = { ...old, getClipboardData: opts => { paste = opts },
    navigateTo: opts => nav.push(opts.url), showToast: opts => notices.push(opts.title) }
  try {
    for (const exit of ['onUnload','onHide']) {
      for (const ok of [true,false]) {
        const home = open('desk')
        home.setInput('网络较慢')
        home.data.goal = '确认时间'
        home.pasteInput()
        const create = home.create()
        const finish = take('create')
        home[exit]()
        const before = home.patches.length
        finish({ ok, item: row('delayed'), turns: [], message:'事项已更新，请返回列表重新打开' })
        await create
        paste.success({ data: '过期剪贴板' })
        assert.equal(home.patches.length, before)
        assert.equal(nav.length, 0)
        assert.equal(notices.length, 0)
        assert.equal(app.newCase, null)
        if (exit === 'onHide') {
          const show = home.onShow()
          take()({ items: ok ? [row('delayed')] : [] })
          await show
          assert.equal(home.data.busy, false)
          assert.equal(home.data.input, ok ? '' : '网络较慢')
          assert.equal(notices.length, 1)
          assert.match(notices.pop(), ok ? /已保存/ : /事项已更新，请返回列表重新打开/)
        }
      }
    }
    const detail = open('detail')
    detail.data.item = { ...row('chosen'), status:'waiting' }
    detail.data.reply = '提交的回复'
    detail.pasteReply()
    const reply = detail.run('reply')
    paste.success({ data:'过期剪贴板' })
    assert.equal(detail.data.reply,'提交的回复')
    take('reply')({item:row('chosen'),turns:[]})
    await reply
    paste.success({ data:'过期剪贴板' })
    assert.equal(detail.data.reply,'')
    assert.deepEqual(notices,[])
  } finally { global.wx = old }
}

async function detailLifecycle() {
  const previous = global.wx
  const now = Date.now
  const calls = []
  let copy, paste
  global.wx = { ...previous,
    showLoading: ({ title, mask }) => calls.push(mask && title), hideLoading: () => calls.push('hide'),
    showToast: ({ title }) => calls.push(title), pageScrollTo: () => calls.push('scroll'),
    setClipboardData: o => { copy = o }, getClipboardData: o => { paste = o },
    showModal() { assert.fail('unexpected native modal') }
  }
  try {
    for (const ok of [true, false]) {
      calls.length = 0
      const a = open('detail'), b = open('detail')
      a.data.item = row('a')
      a.data.speech = '抄一下'
      a.copy()
      a.pasteReply()
      a.ai()
      assert.equal(a.data.confirmSheet, 'rethink')
      a.hideConfirm()
      assert.equal(a.data.confirmSheet, '')
      assert.equal(queue.length, 0)
      a.ai()
      a.confirmAction()
      assert.equal(a.data.confirmSheet, '')
      const late = take('ai')
      a.onUnload()
      const count = a.patches.length
      assert.deepEqual(calls, ['马哥正在拆局…', 'hide'])
      b.data.item = row('b')
      b.data.speech = '发送'
      const pending = b.run('sent')
      late({ ok, item: row('旧详情'), turns: [], message: '迟到失败' })
      copy.success()
      paste.success({ data: '迟到的粘贴' })
      await tick()
      assert.equal(a.patches.length, count)
      assert(!a.copyTimer)
      assert.deepEqual(calls, ['马哥正在拆局…', 'hide', '正在处理…'])
      assert(b.data.busy)
      take('sent')({ ok: false, message: '状态已变化，请刷新' })
      await pending
      assert.deepEqual(calls.slice(-2), ['hide', '状态已变化，请刷新'])
    }
    for (const unload of [false, true]) {
      calls.length = 0
      const detail = open('detail')
      detail.data.speech = '发出'
      const pending = detail.run('sent')
      detail.onHide()
      detail.onShow()
      detail.onShow()
      detail.onHide()
      take('sent')({ ok: false, message: '服务开小差了，请稍后再试' })
      await pending
      assert.deepEqual(calls, ['正在处理…', 'hide', '正在处理…', 'hide'])
      if (unload) detail.onUnload()
      detail.onShow()
      detail.onShow()
      assert.equal(calls.filter(v => v === '服务开小差了，请稍后再试').length, unload ? 0 : 1)
    }
    const detail = open('detail')
    const updated = new Date(2026, 11, 31, 23, 59).getTime()
    Date.now = () => updated
    detail.applyResult({ item: { ...row('跨年'), updated }, turns: [] })
    detail.patches.length = 0
    detail.onShow()
    assert.deepEqual(detail.patches, [])
    for (const [day, date] of [[1, '昨天'], [2, '2026年12月31日']]) {
      detail.onHide()
      Date.now = () => new Date(2027, 0, day).getTime()
      detail.onShow()
      detail.onShow()
      assert.deepEqual(detail.patches.splice(0), [{ 'item.date': date }])
    }
  } finally { global.wx = previous; Date.now = now }
}

async function directSubmission() {
  const fs = require('node:fs')
  const deskWxml = fs.readFileSync(require.resolve('../miniprogram/pages/desk/index.wxml'), 'utf8')
  assert.match(deskWxml, /发送内容仅用于生成建议/)
  const previous = global.wx
  let modals = 0
  global.wx = { ...previous, showModal() { modals++ } }
  try {
    const desk = open('desk')
    desk.setInput('客户临时改期')
    desk.data.goal = '确认新时间'
    const pending = desk.create()
    const call = queue.shift()
    assert.equal(modals, 0)
    assert.equal(call.data.aiConsent, true)
    call.finish({ item: row('direct'), turns: [] })
    await pending
    for (const action of ['confirm', 'reply', 'ai']) {
      const detail = open('detail')
      const status = { confirm: 'draft', reply: 'waiting', ai: 'active' }[action]
      Object.assign(detail.data, {
        item: { ...row('direct'), status, advice: { speech: '原稿' } },
        speech: ' 原稿 ', goal: '确认时间', reply: '行', facts: '周五有空'
      })
      const task = action === 'ai' ? detail.ai() : detail.run(action)
      assert.equal(modals, 0)
      const req = queue.shift()
      assert.equal(req.data.operation || req.data.action, action)
      assert.equal(req.data.aiConsent, true)
      req.finish({ item: row('direct'), turns: [] })
      await task
    }
  } finally {
    global.wx = previous
  }
}

async function clipboardAndClosing() {
  const previous = global.wx
  let clipboard, writes = 0, scrolls = 0
  const notices = []
  global.wx = { ...previous,
    showToast: o => notices.push(o.title), showModal() { assert.fail('unexpected native modal') },
    setClipboardData: opts => { clipboard = opts; writes++ },
    pageScrollTo: () => { scrolls++ }
  }
  const detail = open('detail')
  detail.data.item = row('edit')
  try {
    for (const invalid of ['  ', '长'.repeat(1201)]) {
      detail.data.speech = invalid
      const ignored = detail.copy()
      assert(ignored instanceof Promise)
      await ignored
    }
    assert.equal(writes, 0)
    detail.data.speech = ' 第一稿 '
    const first = detail.copy()
    detail.copy()
    detail.copy()
    assert.equal(writes, 1)
    assert.equal(clipboard.data, '第一稿')
    detail.field(event({ key: 'speech' }, '第二稿'))
    clipboard.success()
    await first
    assert.equal(queue.length, 0)
    assert.equal(detail.data.speech, '第二稿')
    assert.match(notices.at(-1), /已修改/)
    const late = detail.copy()
    detail.onHide()
    detail.onShow()
    clipboard.success()
    await late
    assert.equal(queue.length, 0)
    const write = wx.setClipboardData
    wx.setClipboardData = () => { throw Error('unavailable') }
    await detail.copy()
    assert.match(notices.at(-1), /复制失败/)
    wx.setClipboardData = write
    const copied = detail.copy()
    clipboard.success()
    await copied
    assert.equal(queue.length, 0)
    assert.equal(detail.data.copied, true)
    assert.equal(detail.data.item.status, 'active')
    const failed = detail.submit(event({ action: 'sent' }))
    const req = queue.shift()
    assert.equal(req.data.action, 'sent')
    assert.equal(req.data.form.speech, '第二稿')
    assert.equal(req.data.aiConsent, undefined)
    req.finish({ ok: false, message: '服务暂时不可用，请稍后再试' })
    await failed
    assert.equal(detail.data.item.status, 'active')
    assert.equal(detail.data.speech, '第二稿')
    assert.doesNotMatch(notices.at(-1), /进入/)
    detail.openCloseSheet()
    assert.equal(detail.data.closing, true)
    assert.equal(scrolls, 0)
    detail.data.outcome = '保留结果'
    detail.hideCloseSheet()
    assert.equal(detail.data.closing, false)
    assert.equal(detail.data.outcome, '保留结果')
    detail.removeCase()
    assert.equal(detail.data.confirmSheet, 'delete')
    detail.hideConfirm()
    assert.equal(queue.length, 0)
    const unloaded = detail.copy()
    detail.onUnload()
    clipboard.success()
    await unloaded
    assert.equal(queue.length, 0)
  } finally { global.wx = previous }
}

async function detailSheets() {
  const previous = global.wx
  global.wx = { ...previous, showModal() { assert.fail('unexpected native modal') } }
  const sheet = page => {
    const { closing, preview, confirmSheet } = page.data
    const visible = [closing && 'close', preview && 'share', confirmSheet].filter(Boolean)
    assert(visible.length <= 1)
    return visible[0] || ''
  }
  const detail = open('detail')
  const item = { ...row('sheet'), advice: { speech: '原稿' } }
  Object.assign(detail.data, { item, speech: '手改' })
  try {
    const openers = { share: 'showCard', close: 'openCloseSheet', delete: 'removeCase', rethink: 'ai' }
    for (const [type, method] of Object.entries(openers)) {
      detail[method]()
      assert.equal(sheet(detail), type)
      for (const other of Object.values(openers)) detail[other]()
      assert.equal(sheet(detail), type)
      assert.equal(queue.length, 0)
      detail.dismissSheet()
      assert.equal(sheet(detail), '')
      assert.equal(detail.data.speech, '手改')
      await detail.confirmAction()
      assert.equal(queue.length, 0)
    }
    for (const lock of ['busy', 'exporting']) {
      detail.data[lock] = true
      for (const method of Object.values(openers)) detail[method]()
      assert.equal(sheet(detail), '')
      detail.data[lock] = false
    }
    for (const method of ['removeCase', 'ai']) {
      for (const change of ['replace', 'hide', 'unload', 'refresh']) {
        const page = open('detail')
        Object.assign(page.data, { item, speech: '手改' })
        page[method]()
        assert.equal(page.confirmItem, item)
        if (change === 'replace') page.data.item = { ...item }
        if (change === 'hide') {
          page.onHide()
          await page.confirmAction()
          page.onShow()
        }
        if (change === 'unload') page.onUnload()
        if (change === 'refresh') page.applyResult({ item, turns: [] })
        await page.confirmAction()
        assert.equal(queue.length, 0)
        assert.equal(page.confirmItem, null)
      }
    }
    detail.data.item = { ...item, status: 'draft' }
    detail.openCloseSheet()
    detail.showCard()
    assert.equal(sheet(detail), '')
    detail.data.item = { ...item, status: 'waiting' }
    detail.openCloseSheet()
    detail.pickOutcome(event({ value: '谈成了' }))
    const close = () => detail.submit(event({ action: 'close' }))
    const pending = close()
    const finish = take('close')
    detail.hideCloseSheet()
    detail.dismissSheet()
    detail.beforeSheetLeave()
    assert.equal(detail.data.restoringSheet, true)
    await close()
    assert.equal(queue.length, 0)
    assert.equal(sheet(detail), 'close')
    finish({ ok: false, message: '服务暂时不可用，请稍后再试' })
    await pending
    detail.restoreOpenSheet()
    assert.equal(detail.data.restoringSheet, false)
    assert.equal(sheet(detail), 'close')
    assert.equal(detail.data.outcome, '谈成了')
    const retry = close()
    take('close')({ item: { ...item, status: 'closed' }, turns: [] })
    await retry
    assert.equal(sheet(detail), '')
    detail.openCloseSheet()
    assert.equal(sheet(detail), '')
    detail.removeCase()
    const deleting = detail.confirmAction()
    const finishDelete = take('delete')
    await detail.confirmAction()
    assert.equal(queue.length, 0)
    assert.equal(sheet(detail), '')
    finishDelete({ ok: false, message: '事项已更新，请返回列表重新打开' })
    await deleting
    assert(detail.data.item)
  } finally { global.wx = previous }
}

async function pageInteractions() {
  const { tabBar } = require('../miniprogram/app.json')
  assert(!tabBar.custom)
  assert.deepEqual(tabBar.list.map(x => x.pagePath), ['pages/desk/index','pages/things/index','pages/ideas/index','pages/today/index'])
  for (const tab of tabBar.list) {
    for (const icon of [tab.iconPath, tab.selectedIconPath]) require.resolve('../miniprogram/' + icon)
  }
  const previous = global.wx
  const signals = []
  global.wx = { ...previous, showToast: o => signals.push(o.title) }
  try {
    const desk = open('desk')
    for (const [profile, tag] of [[{},'调教马哥'],[{ who:'研发/技术' },'已设偏好'],
      [{ where:'创业公司' },'已设偏好'],[{ with:['客户'] },'已设偏好'],[{ tone:'直接利落' },'直接利落']]) {
      wx.getStorageSync = () => profile
      const show = desk.onShow()
      if (queue.length) take()({ items: [], extra: [] })
      await show
      assert.equal(desk.data.profileTag, tag)
    }
    const detail = open('detail')
    assert.deepEqual(detail.data.goalOptions, desk.data.goalOptions)
    let modalShown = false
    wx.showModal = () => { modalShown = true }
    detail.data.item = { ...row('unedited'), advice: { speech: '原稿' } }
    detail.data.speech = '原稿'
    const directAi = detail.ai()
    assert.equal(modalShown, false)
    take('ai')({ item: { ...row('unedited'), advice: { speech: '新稿' } }, turns: [] })
    await directAi
    assert.equal(detail.data.speech, '新稿')
    detail.data.speech = ''
    detail.ai()
    detail.ai()
    assert.equal(detail.data.confirmSheet, 'rethink')
    assert.equal(modalShown, false)
    detail.hideConfirm()
    assert.equal(detail.data.speech, '')
    assert.equal(queue.length, 0)
    detail.restoreSpeech()
    assert.equal(detail.data.speech, '新稿')
    wx.setClipboardData = ({ data, success }) => { assert.equal(data, '新稿'); success() }
    detail.copy()
    assert.equal(signals.at(-1), '已复制，发出后回来标记')
    wx.setClipboardData = ({ fail }) => fail()
    detail.copy()
    assert.equal(queue.length, 0)
    assert.match(signals.at(-1), /复制失败/)
    wx.setClipboardData = ({ data, success }) => { assert.equal(data, '新稿'); return success() }
    await detail.copy()
    assert.equal(queue.length, 0)
    assert.equal(detail.data.item.status, 'active')
    const sent = detail.submit(event({ action: 'sent' }))
    take('sent')({ item: { ...row('unedited'), status: 'waiting', sent: '新稿' }, turns: [] })
    await sent
    assert.equal(detail.data.item.status, 'waiting')
    assert.equal(signals.at(-1), '已标记发出，等对方回复')
    detail.onUnload()
    wx.setStorageSync = () => { throw Error('写入失败') }
    const ideas = open('ideas')
    const idea = ideas.data.items[0]
    const previousIdea = app.selectedIdea
    wx.switchTab = ({ fail }) => fail()
    ideas.use(event({ id: idea.id }))
    assert.equal(app.selectedIdea, previousIdea)
    wx.switchTab = ({ url, success }) => { assert.equal(url, '/pages/desk/index'); success() }
    ideas.use(event({ id: idea.id }))
    assert.equal(app.selectedIdea, idea.title)
    assert.equal(modalShown, false)
    assert.equal(signals.at(-1), '已带入参考主意')
    app.selectedIdea = previousIdea
    ideas.toggleFav(event({ id: ideas.data.items[0].id }))
    assert.equal(ideas.data.favCount, 0)
    assert.match(signals.at(-1), /失败/)
  } finally { global.wx = previous }
}

async function detailFeedback() {
  const { displayDate } = require('../miniprogram/lib/store')
  const now = new Date(2026, 2, 2, 9, 5).getTime()
  assert.equal(displayDate(now, now), '今天 09:05')
  assert.equal(displayDate(new Date(2026, 2, 1), now), '昨天')
  assert.equal(displayDate(new Date(2026, 0, 11), now), '1月11日')
  const detail = open('detail')
  detail.data.item = { ...row('test'), advice: { speech: '原稿' } }
  detail.field(event({ key: 'speech' }, '手改。'))
  assert.equal(detail.data.speech, '手改。')
  detail.restoreSpeech()
  assert.equal(detail.data.speech, '原稿')
  const previous = global.wx
  const signals = []
  global.wx = { ...previous,
    showToast: ({ title }) => signals.push(title),
    showLoading: o => signals.push(o.mask && o.title),
    hideLoading: () => signals.push('hide')
  }
  try {
    Object.assign(detail.data, { facts: '测试', goal: '约时间' })
    for (const [action, key, size] of [['sent','speech',1200],['reply','reply',1200],['close','outcome',800],
      ['confirm','facts',1000],['confirm','goal',300]]) {
      for (const bad of ['  ', '字'.repeat(size + 1)]) {
        detail.data[key] = bad
        const rejected = detail.run(action)
        assert.equal(queue.length, 0)
        await rejected
      }
      detail.data[key] = '字'.repeat(size)
      const send = detail.run(action)
      take(action)({ ok: false, message: '服务暂时不可用，请稍后再试' })
      await send
      assert.deepEqual(signals.slice(-3), [['confirm','reply'].includes(action) ? '马哥正在拆局…' : '正在处理…', 'hide', '服务暂时不可用，请稍后再试'])
      assert.equal(detail.data.busy, false)
    }
    const prefs = open('profile')
    let switched
    wx.setStorageSync = () => {}
    wx.navigateBack = o => o.fail()
    wx.switchTab = o => { switched = o.url; o.success() }
    prefs.onLoad()
    prefs.save()
    assert.equal(switched, '/pages/desk/index')
    assert.equal(signals.at(-1), '偏好已保存')
  } finally { global.wx = previous }
}

let failed = false
async function run() {
  const regressions = [
    sharedRecords, cancelRelationEdit, filterDuringAppend, filterDuringBoundary, clearWhilePaging, localListReturn, leaveExport, exportRecovery,
    slowActions, detailLifecycle, directSubmission, clipboardAndClosing, detailSheets, pageInteractions, detailFeedback, expireAfterReplacement, sharedLatestFirst, longLegacyScan, explicitRefreshAfterConflict, retryReplacedDuringAppend,
    cancelledOffset, replacedFirstAppend, latestSummaryById, firstPageConflictTwice, replacedFirstEndsList,
    recoverReturnedAppend, legacyMovedRecord, deletedBeforeOffset, legacyConflictOnReread, emptyTailConflict,
    appendAfterExpiredPull, recoverMovedRecord, interruptedPageRecovery,
    backgroundAfterFailedRefresh, retryTimedOutAppend, overdueAfterFailedRefresh
  ]
  for (const check of [...regressions, test, searchAndTyping, cacheAndTime, pagingAndRefresh, invalidation, foregroundRefresh]) {
    app.onHide()
    app.globalData.mode = 'cloud'
    try {
      await check()
      assert.equal(queue.length, 0)
      console.log('PASS:', check.name)
    } catch (error) {
      console.error(check.name, error)
      failed = true
      queue.length = 0
    }
  }
}
// 未响应的模拟请求不会保持 Node 事件循环，不能把提前退出算作通过。
process.exitCode = 1
run().then(() => { process.exitCode = failed ? 1 : 0 })
