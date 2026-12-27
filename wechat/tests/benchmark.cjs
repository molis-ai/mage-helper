// 用同一脚本测两个版本。MAGE_PERF_ROOT 指向基线的 wechat/miniprogram。
// 无网络和设备延迟。计时含 Page、同步存储反序列化、setData 编码和测试桥接。
const assert = require('node:assert/strict')
const path = require('node:path')
const { performance } = require('node:perf_hooks')
const src = path.resolve(process.env.MAGE_PERF_ROOT || path.join(__dirname, '../miniprogram'))
let app, def, stats
global.App = value => { app = value }
global.getApp = () => app
global.Page = value => { def = value }
require(src + '/app')
const { caseKey } = require(src + '/lib/store')
const { backup } = require(src + '/lib/archive')
const { day } = require(src + '/lib/dates')
const count = 320
const now = new Date(2026, 6, 15, 10).getTime()
const series = (n, fn) => Array.from({ length: n }, (_, i) => fn(i))
const brief = series(count, i => ({
  _id: 'case_' + i, title: '跟进方案 ' + i, updated: now - i * 3600000,
  person: '负责人' + (i % 32), project: '项目' + (i % 8), goal: '确定本周排期',
  status: ['active', 'waiting', 'closed', 'draft'][i % 4], count: 2,
  eventId: 'event_' + i
}))
const items = brief.map(row => ({
  ...row, version: 5, input: '周五前能确认变更范围吗？'.repeat(9),
  notes: '确认资源和时间'.repeat(9), advice: { speech: '确定范围后回复。'.repeat(8) }
}))
const logs = Object.fromEntries(items.map(row => [row._id, [1, 2].map(seq => ({
  seq, speech: '请确认排期。'.repeat(8), reply: row._id + '本周内同步。'.repeat(6)
}))]))
const book = { version: 1, projects: [], relations: [],
  people: series(32, i => ({ id: 'person_' + i, name: '负责人' + i, role: '负责人', cares: '', how: '', notes: '', caseIds: [] })),
  events: series(150, i => ({ id: 'event_' + i, name: '周会' + i, start: now + i * 86400000, end: now + i * 86400000 + 1800000 }))
}
const raw = JSON.stringify({ items, logs, book })
const byId = new Map(items.map(item => [item._id, { item, turns: logs[item._id] }]))
global.wx = {
  getStorageSync(key) {
    if (key === caseKey) {
      stats.reads++
      return JSON.parse(raw)
    }
  },
  removeStorageSync() {}, showToast() {}, nextTick(fn) { fn() },
  cloud: {
    init() {},
    async callFunction({ data }) {
      stats.calls++
      if (data.action === 'book') return { result: { ok: true, book: structuredClone(book) } }
      if (data.action === 'read') return { result: { ok: true, ...structuredClone(byId.get(data.id)) } }
      if (data.action === 'readBatch') {
        assert.ok(data.ids.length <= 6)
        const records = structuredClone(data.ids.map(id => byId.get(id)))
        return { result: { ok: true, records } }
      }
      assert.equal(data.action, 'list')
      const offset = data.offset || 0
      return { result: { ok: true, items: structuredClone(brief.slice(offset, offset + 50)), extra: [], exportBatchSize: 6 } }
    }
  }
}
const defs = {}
function page(name, options = {}) {
  if (!defs[name]) {
    require(src + '/pages/' + name + '/index')
    defs[name] = def
  }
  const p = {
    ...defs[name], data: structuredClone(defs[name].data),
    setData(patch) {
      const encoded = JSON.stringify(patch)
      stats.bytes += Buffer.byteLength(encoded)
      for (const [key, value] of Object.entries(JSON.parse(encoded))) {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
        const last = parts.pop()
        parts.reduce((obj, k) => obj[k], this.data)[last] = value
      }
    }
  }
  p.onLoad?.(options)
  return p
}

async function browse() {
  const desk = page('desk')
  await desk.onShow()
  assert.equal(desk.data.recent[0]._id, 'case_0')
  const things = page('things')
  await things.onShow()
  assert.equal(things.data.items.length, 50)
  await things.filteredList({ term: '方案 319' })
  assert.equal(things.data.items[0]._id, 'case_319')
  await things.filteredList({ term: '方案' })
  assert.equal(things.data.counts[0], count)
  await things.clearSearch()
  const today = page('today')
  await today.onShow()
  assert.equal(today.data.waitCount, 80)
  const calendar = page('calendar', { date: day(now) })
  await calendar.onShow()
  assert.equal(calendar.data.events[0].caseId, 'case_0')
  const library = page('library')
  await library.onShow()
  assert.equal(library.data.items.length, 32)
  await today.onShow()
  for (const p of [desk, things, today, calendar, library]) {
    assert.ok(!p.data.error, p.data.error)
    p.onUnload?.()
  }
}
async function exportArchive() {
  const saved = JSON.parse(await backup())
  assert.deepEqual(saved.items, items.map(item => ({ item, turns: logs[item._id] })))
  assert.deepEqual(saved.book, book)
}
async function measure(mode, action, repeats) {
  const times = []
  for (let i = 0; i <= repeats; i++) {
    app.onHide()
    app.globalData.mode = mode
    stats = { reads: 0, calls: 0, bytes: 0 }
    const start = performance.now()
    await action()
    if (i) times.push(performance.now() - start)
  }
  times.sort((a, b) => a - b)
  const ms = p => Number(times[Math.ceil(times.length * p) - 1].toFixed(2))
  console.log(mode, action.name, { ...stats, runs: repeats, medianMs: ms(0.5), p95Ms: ms(0.95) })
  return stats
}
async function main() {
  console.log(count, 'cases, storage bytes', Buffer.byteLength(raw))
  const local = await measure('local', browse, 11)
  const cloud = await measure('cloud', browse, 11)
  const archive = await measure('local', exportArchive, 9)
  const remote = await measure('cloud', exportArchive, 9)
  if (process.argv.includes('--check')) {
    assert.ok(remote.calls <= 64) // 54 批明细 + 列表和资料
    assert.equal(archive.reads, 1)
    assert.equal(local.reads, 1)
    assert.equal(cloud.calls, 10) // 7 页、2 次跨页校验、1 份资料
    for (const result of [local, cloud]) assert.ok(result.bytes < 100000)
  }
}
process.exitCode = 1
main().then(() => { process.exitCode = 0 }).catch(console.error)
