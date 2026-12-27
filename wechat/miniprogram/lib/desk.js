const { localIndex, localPage, displayDate, request, storageMode } = require('./store')
const { labels } = require('./flow')
const { overdue } = require('./badge')
const ranks = { active: 0, draft: 1, waiting: 2 }
const limit = 3
const listTTL = 12000
const requestTimeout = 12000
const pageSize = 50
const byTime = (a, b) => b.updated - a.updated

function listTime(row, now = Date.now()) {
  return { date: displayDate(row.updated, now), overdue: overdue(row, now) }
}

function listRow(row, now) {
  return { ...row, label: labels[row.status], ...listTime(row, now) }
}

// 仅通过路径更新可见行，不把整组卡片传回视图。
function timePatch(rows, key) {
  const patch = {}
  const now = Date.now()
  rows.forEach((row, i) => {
    const time = listTime(row, now)
    for (const field of ['date', 'overdue']) {
      if (time[field] !== row[field]) patch[key + '[' + i + '].' + field] = time[field]
    }
  })
  return patch
}

function setChanged(page, patch) {
  const changed = {}
  for (const key of Object.keys(patch)) {
    if (page.data[key] !== patch[key]) changed[key] = patch[key]
  }
  if (Object.keys(changed).length) page.setData(changed)
}

function summarize(items, now = Date.now()) {
  const list = items.slice().sort(byTime)
  const suggestions = key => [...new Set(list.map(row => (row[key] || '').trim()).filter(Boolean))].slice(0, 5)
  const people = suggestions('person')
  const projects = suggestions('project')
  const recent = list.filter(row => Object.prototype.hasOwnProperty.call(ranks, row.status))
    .sort((a, b) => ranks[a.status] - ranks[b.status] || byTime(a, b))
    .slice(0, limit).map(row => listRow(row, now))
  return { recent, people, projects }
}

// 短缓存到期仍可展示旧数据，但写入和模式切换会使整个快照失效。
function validSnapshot(state) {
  const app = getApp()
  return state && state.mode === storageMode() && state.revision === app.caseRevision && !app.caseWrites
}

function currentPage(state) {
  const app = getApp()
  if (!validSnapshot(state)) return false
  // 首批失败立即淘汰；只有最后一次请求能显示失败信息。
  if (state.failed) return !app.caseList && state.serial === app.listSerial
  return app.caseList === state
}

// 单次响应超时与缓存复用期限独立，多页遍历没有总时限。
async function readList(state, offset, withSummary = false) {
  const { mode } = state
  if (mode === 'local') {
    if (!state.localRows) {
      const { rows, book } = localIndex()
      state.localRows = rows
      state.book = { revision: getApp().bookRevision, value: Promise.resolve(book) }
    }
    return localPage(state.localRows, offset, withSummary)
  }
  const started = Date.now()
  const data = { action: 'list', offset }
  if (withSummary) data.withSummary = true
  const result = await request(data, mode)
  if (Date.now() - started >= requestTimeout) {
    throw new Error('读取超时，请重试')
  }
  if (!withSummary || !result.extra) return result

  // 同一 ID 在首批和各状态分支间取最新版本，摘要补充项不占用分页位置。
  const key = row => row._id == null ? row : row._id
  const first = new Set(result.items.map(key))
  const latest = new Map()
  for (const row of result.items.concat(result.extra)) {
    const previous = latest.get(key(row))
    if (!previous || row.updated >= previous.updated) latest.set(key(row), row)
  }
  const items = [], extra = []
  for (const [id, row] of latest) {
    if (first.has(id)) items.push(row)
    else extra.push(row)
  }
  return { ...result, items: items.sort(byTime), extra }
}

// 共享前台会话的首批与在途请求。后续遍历仍要验证首尾边界。
function cachedPage(mode) {
  const state = getApp().caseList
  return state && state.mode === mode && Date.now() < state.until && currentPage(state) ? state : null
}

function firstPage(mode, refresh = false) {
  const app = getApp()
  if (app.listMode !== mode) {
    app.caseRevision = {}
    app.listMode = mode
  }
  const cached = !refresh && cachedPage(mode)
  if (cached) return cached
  const serial = app.listSerial = (app.listSerial || 0) + 1
  const state = { mode, serial, revision: app.caseRevision, until: Date.now() + listTTL }
  app.caseList = state
  state.first = readList(state, 0, true).catch(error => {
    if (app.caseList === state) {
      state.failed = true
      app.caseList = null
    }
    throw error
  })
  return state
}

// 分页和边界核对共用同一会话，最后一次检查才释放标记。
function pageGuard(state, append) {
  if (!append || state.mode === 'local') return () => currentPage(state) ? 'current' : 'stale'
  const app = getApp()
  // 刷新失败后没有首批句柄。临时标记不含首批数据，不能被 firstPage
  // 复用，但仍会被 App.onHide 清除，避免把两次 null 当作同一前台会话。
  const cached = app.caseList
  const session = cached || { until: 0 }
  if (!cached) app.caseList = session
  const serial = app.listSerial
  return (release = false) => {
    if (app.caseList !== session) return 'stale'
    if (release && !cached) app.caseList = null
    if (app.listSerial !== serial || !validSnapshot(state)) return 'stale'
    return 'current'
  }
}

function validBatch(items, ids, previous) {
  if (items.length > pageSize) return false
  for (const item of items) {
    if (previous && item.updated > previous.updated) return false
    if (item._id == null || ids.has(item._id)) return false
    ids.add(item._id)
    previous = item
  }
  return true
}

function sameRecord(a, b) {
  return a._id === b._id && a.updated === b.updated && a.status === b.status
}

// 删除会使后页前移，且可能没有重复 ID。跨边界回读一段，同时核对
// 上页末项和本页前缀，即使本页为空也必须确认上页末项仍在原位。
async function nextBatch(rows, ids, state, active, continues) {
  const { mode } = state
  const offset = rows.length
  const { items } = await readList(state, offset)
  if (!active()) throw new Error('列表已变化，请刷新')
  const last = rows[offset - 1]
  if (!validBatch(items, ids, last)) return null
  // 连续遍历逐页检查顺序及重复，只在整组结束时复核末页边界和首批。
  if (items.length === pageSize && continues && continues(items)) return items
  if (mode === 'cloud') {
    const { items: check } = await readList(state, offset - 1)
    if (!active()) throw new Error('列表已变化，请刷新')
    if (check.length !== Math.min(pageSize, items.length + 1)) return null
    for (let i = 0; i < check.length; i++) {
      const expected = i ? items[i - 1] : last
      if (!sameRecord(check[i], expected)) return null
    }
    // 删除和置顶可能抵消偏移，边界完全相同。绕过首批缓存复核整页，
    // 不请求摘要，也不把核对结果写回共享句柄。
    const { items: first } = await readList(state, 0)
    if (!active()) throw new Error('列表已变化，请刷新')
    if (first.length !== pageSize || !first.every((row, i) => sameRecord(row, rows[i]))) return null
  }
  return items
}

async function collectCandidates(state, { items, extra }) {
  if (!currentPage(state)) throw new Error('列表已变化，请刷新')
  if (extra) return items.concat(extra)
  // 兼容仍只返回普通列表的旧云函数，按更新时间翻页直到凑齐三条待行动。
  const ids = new Set()
  if (!validBatch(items, ids)) return null
  const rows = items.slice()
  let batch = items
  let activeCount = items.filter(row => row.status === 'active').length
  while (batch.length === pageSize && activeCount < limit) {
    batch = await nextBatch(rows, ids, state, () => currentPage(state),
      items => activeCount + items.filter(row => row.status === 'active').length < limit)
    if (!batch) return null
    rows.push(...batch)
    activeCount += batch.filter(row => row.status === 'active').length
  }
  return rows
}

async function candidates(state) {
  const rows = await collectCandidates(state, await state.first)
  if (rows) return rows
  if (!currentPage(state)) throw new Error('列表已变化，请刷新')
  // 同一句柄内只重读一次。其他标签页等整组验证成功再使用新的首批。
  let recovered
  state.first = readList(state, 0, true).then(async first => {
    recovered = await collectCandidates(state, first)
    if (!recovered) throw new Error('列表仍在变化，请重试')
    return first
  })
  try {
    await state.first
    return recovered
  } catch (error) {
    const app = getApp()
    if (app.caseList === state) {
      state.failed = true
      app.caseList = null
    }
    throw error
  }
}

async function loadSummary(refresh = false, state = firstPage(storageMode(), refresh)) {
  if (!state.summary) {
    state.summary = candidates(state).then(rows => summarize(rows)).catch(error => {
      state.summary = null
      throw error
    })
  }
  const summary = await state.summary
  // 切页时重算等待时间，避免短缓存跨过 24 小时的提醒边界。
  return { ...summary, recent: summary.recent.map(row => ({
    ...row, ...listTime(row)
  })) }
}

module.exports = {
  summarize, cachedPage, firstPage, loadSummary, currentPage, pageGuard, validSnapshot,
  listRow, timePatch, setChanged, pageSize, validBatch, nextBatch
}
