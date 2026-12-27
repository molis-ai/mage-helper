const { request, storageMode, readProfile, caseKey, readLocalData } = require('./store')
const { create } = require('./flow')
const { plays } = require('./engine')
const { firstPage, currentPage } = require('./desk')
const { empty } = require('./workspace')
const { readAllCases, getBook } = require('./records')
const { recall, stash } = require('./drafts')
const ideas = require('./ideas')

function legacy() {
  if (storageMode() !== 'local') return { threads: [], input: '' }
  const rows = wx.getStorageSync('threads.v1')
  const input = wx.getStorageSync('unsent.v1')
  return { threads: Array.isArray(rows) ? rows : [], input: typeof input === 'string' ? input : '' }
}
function convert(thread) {
  const { id, turns, draft, pick, edits, status, updatedAt } = thread
  if (typeof id !== 'string' || !/^[a-z0-9_-]{1,55}$/i.test(id) || !Array.isArray(turns) ||
      !['draft','waiting','closed'].includes(status) || !Number.isSafeInteger(updatedAt)) throw Error()
  const slip = draft.slips[pick]
  const original = slip.speech
  const speech = typeof edits[pick] === 'string' ? edits[pick] : original
  const ref = ideas.find(i => i.id === thread.ideaId)
  // 多轮对话的「接着往下推」等目标不含场景信息，不能靠它恢复手选场景。
  const scene = plays.some(p => p.label === thread.scene) ? thread.scene : ''
  const item = create({ input: turns[0].text, goal: slip.goal, scene, idea: ref ? ref.title : '' })
  if (![draft.judge, draft.step, original, speech].every(s => typeof s === 'string' && s.length <= 1200)) throw Error()
  Object.assign(item, {
    _id: 'legacy_' + id, updated: updatedAt, edited: speech,
    advice: { ...item.advice, judge: draft.judge, speech: original, steps: [draft.step] }
  })
  const logs = []
  let sent
  for (const line of turns.slice(1)) {
    if (!line || typeof line.text !== 'string' || line.text.length > 1200) throw Error()
    if (line.who === 'mage') continue
    if (!sent && line.who === 'me') sent = line
    else if (sent && line.who === 'them') {
      logs.push({ seq: logs.length + 1, speech: sent.text, reply: line.text })
      sent = null
    } else throw Error()
  }
  item.count = logs.length
  if (item.count > 40 || (status === 'waiting' && !sent)) throw Error()
  if (sent) Object.assign(item, { status: 'waiting', sent: sent.text, sentAt: Number.isSafeInteger(sent.at) && sent.at > 0 ? sent.at : updatedAt })
  if (status === 'closed') {
    item.closedFrom = item.status
    item.status = 'closed'
    item.outcome = typeof thread.outcome === 'string' ? thread.outcome : '已结案'
  }
  return { item, logs }
}
function importLegacy() {
  if (storageMode() !== 'local') throw Error('请在本机模式下导入')
  const { threads, input } = legacy()
  const data = readLocalData()
  let added = 0, skipped = 0
  const ids = new Set(data.items.map(row => row._id))
  for (const thread of threads) {
    let next
    try { next = convert(thread) } catch (_) { skipped++; continue }
    const { item, logs } = next
    if (ids.has(item._id)) continue
    ids.add(item._id)
    data.items.push(item)
    data.logs[item._id] = logs
    added++
  }
  if (added) {
    wx.setStorageSync(caseKey, data)
    getApp().caseRevision = {}
  }
  if (input && input.length <= 1500 && !recall('desk')) {
    stash('desk', { input })
    getApp().rescueSeed = { input }
  }
  return { added, skipped }
}

const changed = '事情有变化，请刷新后重试'
function entry(row, item, turns) {
  if (!item || row._id !== item._id || row.updated !== item.updated || row.count !== item.count ||
      !Array.isArray(turns) || turns.length !== item.count || turns.some((turn, i) => turn.seq !== i + 1)) {
    throw Error(changed)
  }
  return { item, turns }
}

function localBackup() {
  const { items, logs, book } = readLocalData()
  const rows = items.slice().sort((a, b) => b.updated - a.updated)
  const ids = new Set()
  return { book: book || empty(), items: rows.map(row => {
    if (row._id == null || ids.has(row._id)) throw Error(changed)
    ids.add(row._id)
    return entry(row, row, logs[row._id])
  }) }
}

function batches(rows, size) {
  const groups = []
  let group = [], count = 0
  for (const row of rows) {
    if (group.length && (group.length === size || count + row.count > 40)) {
      groups.push(group)
      group = []
      count = 0
    }
    group.push(row)
    count += row.count
  }
  if (group.length) groups.push(group)
  return groups
}

async function readGroup(group) {
  if (group.length === 1) {
    const row = group[0]
    const { item, turns } = await request({ action: 'read', id: row._id }, 'cloud')
    return [entry(row, item, turns)]
  }
  const { records } = await request({ action: 'readBatch', ids: group.map(row => row._id) }, 'cloud')
  if (records.length !== group.length) throw Error(changed)
  return records.map(({ item, turns }, i) => entry(group[i], item, turns))
}

async function cloudBackup(active) {
  const app = getApp()
  const state = firstPage('cloud', true)
  const revision = app.bookRevision
  const firstPageRequest = state.first
  let stopped = false
  const running = () => !stopped && active() && !app.bookWrites && revision === app.bookRevision &&
    state.first === firstPageRequest && currentPage(state)
  const check = () => { if (!running()) throw Error(changed) }
  const [rows, book, first] = await Promise.all([
    readAllCases(state, { active: running }),
    getBook().catch(error => { stopped = true; throw error }),
    firstPageRequest
  ])
  // 旧云函数未声明批量读取能力，继续走原有 read 接口。
  const size = Number.isSafeInteger(first.exportBatchSize) ? Math.max(1, Math.min(6, first.exportBatchSize)) : 1
  const groups = batches(rows, size)
  const items = []
  for (let i = 0; i < groups.length; i += 3) {
    check()
    const results = await Promise.all(groups.slice(i, i + 3).map(readGroup))
    for (const group of results) items.push(...group)
  }
  check()
  return { book, items }
}

// 只导出业务数据，不复制设备存储、开发配置和凭据。
async function backup(active = () => true) {
  if (!active()) throw Error(changed)
  const mode = storageMode()
  const { items, book } = mode === 'local' ? localBackup() : await cloudBackup(active)
  if (mode !== storageMode() || !active()) throw Error(changed)
  const favorites = wx.getStorageSync('mage.demo.idea.favs.v1')
  return JSON.stringify({ format: 'mage.wechat.v1', created: new Date().toISOString(), mode,
    profile: readProfile(), favorites: Array.isArray(favorites) ? favorites : [], book, items }, null, 2)
}
async function shareBackup(page) {
  const task = page.exportTask = {}
  if (!wx.shareFileMessage || !wx.getFileSystemManager) throw Error('当前微信无法导出文件')
  const active = () => !page.gone && !page.hidden && page.exportTask === task
  const content = await backup(active)
  if (!active()) return
  const fs = wx.getFileSystemManager()
  const fileName = 'mage-' + Date.now() + '.json'
  const filePath = wx.env.USER_DATA_PATH + '/' + fileName
  try {
    fs.writeFileSync(filePath, content, 'utf8')
    await new Promise((resolve, reject) => wx.shareFileMessage({ filePath, fileName,
      success: resolve, fail: () => reject(Error('未完成导出')) }))
  } finally {
    try { fs.unlinkSync(filePath) } catch (_) { /* 写入未成功时文件不存在 */ }
  }
}
module.exports = { legacy, importLegacy, backup, shareBackup }
