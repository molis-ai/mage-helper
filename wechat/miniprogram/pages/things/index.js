const { storageMode } = require('../../lib/store')
const {
  firstPage, currentPage, pageGuard, validSnapshot, listRow, timePatch, setChanged,
  pageSize, validBatch, nextBatch
} = require('../../lib/desk')
const { allCases } = require('../../lib/records')
const { labels } = require('../../lib/flow')
const filters = ['全部', '待确认', '待行动', '等回复', '已结案']

// 发生偏移漂移时，从头读到用户请求的那一页。全部通过校验后才替换视图。
async function readPages(page, limit, active, filtered) {
  const { items } = await page.first
  if (!active()) return
  if (filtered()) {
    const rows = await allCases(page)
    return { rows, more: false, scanned: true }
  }
  const ids = new Set()
  if (!validBatch(items, ids)) throw new Error('列表仍在变化，请重试')
  const rows = items.slice()
  let more = items.length === pageSize
  // 首屏请求可能还没返回，用户已经点了状态或输入了关键词。
  const needed = count => filtered() || count < limit
  while (more && needed(rows.length)) {
    const batch = await nextBatch(rows, ids, page, active, () => needed(rows.length + pageSize))
    if (!batch) return null
    rows.push(...batch)
    more = batch.length === pageSize
  }
  return { rows, more }
}

Page({
  data: {
    filters,
    filter: 0,
    counts: [0, 0, 0, 0, 0],
    term: '',
    items: [],
    loading: false,
    refreshing: false,
    loadingMore: false,
    more: false,
    moreMatches: false,
    error: ''
  },
  onShow() {
    if (getApp().waitingOnly) {
      getApp().waitingOnly = false
      this.filterItems({ filter: 3, term: '' })
    }
    // 自动刷新保留未完成的恢复目标，主动下拉则从第一页开始。
    return this.load(false, false, this.reloadLimit)
  },
  filtered() { return !!(this.data.term.trim() || this.data.filter) },
  async filteredList(patch) {
    this.filterItems(patch)
    if (this.data.more && this.filtered()) await this.load(false)
  },
  onUnload() {
    this.token = null
    clearTimeout(this.searchTimer)
  },
  onReachBottom() { return this.next() },
  async onPullDownRefresh() {
    try { await this.load(false, true) }
    finally { if (wx.stopPullDownRefresh) wx.stopPullDownRefresh() }
  },
  discardInvalid() {
    if (!this.page || validSnapshot(this.page)) return {}
    this.page = null
    this.loadedFirst = null
    this.reloadLimit = 0
    this.all = []
    this.matches = []
    return { items: [], moreMatches: false, counts: [0, 0, 0, 0, 0], more: false }
  },
  async load(append, refresh = false, recovery = 0) {
    const { loading, refreshing, loadingMore, more } = this.data
    if (append && (loading || refreshing || loadingMore || !more)) return
    const mode = storageMode()
    const app = getApp()
    // 翻页依赖已展示的首批，不能把旧偏移量用于另一批数据。
    if (append && this.reloadLimit) return this.load(false, true, this.reloadLimit)
    if (append && !validSnapshot(this.page)) return this.load(false)
    if (!append && !refresh && (loadingMore || this.retryAppend) && validSnapshot(this.page) &&
      app.caseList === this.page && this.loadedFirst !== this.page.first && Date.now() < this.page.until) {
      setChanged(this, timePatch(this.data.items, 'items'))
      return
    }
    // 首页重读失败会移除共享首批。切回时从头恢复到原目标页，
    // 自动刷新再次失败也保留目标，直到成功、主动下拉或快照失效。
    if (!validSnapshot(this.page)) recovery = 0
    else if (!append && !refresh && (loadingMore || this.retryAppend) &&
      (this.page.failed || !app.caseList)) recovery = this.all.length + pageSize
    this.reloadLimit = recovery
    const sameFirst = this.page && this.loadedFirst === this.page.first && !(this.filtered() && more)
    const extend = append && sameFirst && (mode !== 'local' || app.caseList === this.page) &&
      !(app.caseList && app.caseList !== this.page && currentPage(app.caseList))
    // 首页可能在同一句柄内替换首批。保留加载更多的目标条数，
    // 从新首批读到目标页后整体替换，不把新首批单独提交给视图。
    const page = extend ? this.page : firstPage(mode, refresh)
    if (!append && page === this.page && sameFirst && (!this.data.error || this.retryAppend) && !loading && !refreshing) {
      // 命中时保留在途翻页，筛选外的行在下次展示时重新计算时间。
      setChanged(this, timePatch(this.data.items, 'items'))
      return
    }
    if (!append && loadingMore && this.token && this.token.first === page.first) return
    const first = page.first
    const token = this.token = { first }
    const guard = pageGuard(page, extend)
    const active = () => token === this.token && first === page.first && guard() === 'current'
    this.retryAppend = false
    if (append) {
      setChanged(this, { loadingMore: true, error: '' })
    } else {
      const reset = this.discardInvalid()
      const keep = !!(this.all && this.all.length)
      setChanged(this, { ...reset, loading: !keep, refreshing: keep, loadingMore: false, error: '' })
    }
    const done = { loading: false, refreshing: false, loadingMore: false }
    let result, failure
    try {
      if (extend) {
        const ids = new Set(this.all.map(row => row._id))
        // 筛选可能与在途翻页交错。接着读到末页，复核一次首尾边界。
        let scan = false
        const items = await nextBatch(this.all, ids, page, active, () => {
          scan = this.filtered()
          return scan
        })
        // 等待边界复核时也可能刚开始搜索，此时继续从下一批读到末页。
        if (items && items.length === pageSize && (scan || this.filtered())) {
          const rows = await allCases(page, { rows: this.all.concat(items), ids })
          result = { rows, more: false, scanned: true }
        } else if (items) result = { rows: items, more: items.length === pageSize }
      } else {
        const limit = append ? this.all.length + pageSize :
          this.reloadLimit || (refresh ? pageSize : this.visibleLimit || pageSize)
        result = await readPages(page, limit, active, () => this.filtered())
        if (!append && result === null) throw new Error('列表仍在变化，请重试')
      }
    } catch (error) {
      failure = error.message
    }
    const status = guard(true)
    if (token !== this.token) return
    if (status === 'stale' || first !== page.first) failure = '列表已变化，请刷新'
    if (append && !failure && !result) {
      // 仅去重会漏掉移到列表顶部的记录。一次重读仍冲突时保留旧列表并提示重试。
      return this.load(false, true, this.all.length + pageSize)
    }
    if (failure || !result) {
      if (!append && app.caseList === page && first === page.first) app.caseList = null
      // 首页替换首批后即使重读失败，也须保留用户请求的下一页。
      const replaced = first !== page.first && validSnapshot(page)
      this.retryAppend = append && (status !== 'stale' || replaced)
      const reset = this.discardInvalid()
      const times = this.page ? timePatch(this.data.items, 'items') : {}
      setChanged(this, { ...reset, ...times, ...done, error: failure || '读取失败，请重试' })
      return
    }
    const { rows } = result
    this.reloadLimit = 0
    const appendRows = extend && !result.scanned
    // 输入防抖期间，搜索框可能已清空，但视图仍是上次的部分匹配。
    const appendView = appendRows && this.data.items.length === this.all.length
    this.all = appendRows ? this.all.concat(rows) : rows
    this.page = page
    this.loadedFirst = first
    const filtered = result.scanned || this.filtered() || (appendRows && !appendView)
    const visible = refresh ? pageSize : this.visibleLimit || pageSize
    this.filterItems({ ...done, more: result.more }, filtered ? visible : this.all.length, appendView)
  },
  next() {
    if (this.data.loading || this.data.refreshing || this.data.loadingMore) return
    if (!this.data.moreMatches) {
      if (this.data.more) return this.load(true)
      return
    }
    if (!validSnapshot(this.page)) return this.load(false)
    this.showMatches({}, this.data.items.length + pageSize, true)
  },
  retry() { return this.load(this.retryAppend, !this.retryAppend, this.reloadLimit) },
  filterItems(patch = {}, limit = pageSize, append = false) {
    clearTimeout(this.searchTimer)
    const reset = this.discardInvalid()
    const { term, filter } = { ...this.data, ...patch }
    const list = this.all || []
    const q = term.trim().toLowerCase()
    const counts = [0, 0, 0, 0, 0]
    require('../../lib/badge').badge(list, !(patch.more ?? this.data.more))
    const matches = []
    for (const row of list) {
      if (q && ![row.title, row.person, row.project, row.goal].join(' ').toLowerCase().includes(q)) continue
      const index = filters.indexOf(labels[row.status])
      counts[0]++
      if (index > 0) counts[index]++
      if (!filter || index === filter) matches.push(row)
    }
    this.matches = matches
    this.showMatches({ ...patch, ...reset, counts }, limit, append && !q && !filter)
  },
  // 计数和检索覆盖完整结果，视图只接收已翻到的行。追加时保留上屏滚动位置。
  showMatches(patch, limit, append) {
    const now = Date.now()
    const end = Math.min(limit, this.matches.length)
    // 全量检索与视图翻页独立。返回时保留展开范围，切换筛选重新从首屏展示。
    this.visibleLimit = Math.max(1, Math.ceil(end / pageSize)) * pageSize
    patch.moreMatches = end < this.matches.length
    if (append) {
      Object.assign(patch, timePatch(this.data.items, 'items'))
      for (let i = this.data.items.length; i < end; i++) patch['items[' + i + ']'] = listRow(this.matches[i], now)
    } else {
      patch.items = this.matches.slice(0, end).map(row => listRow(row, now))
    }
    this.setData(patch)
  },
  search(e) {
    clearTimeout(this.searchTimer)
    this.setData({ term: e.detail.value })
    this.searchTimer = setTimeout(() => this.filteredList({}), 150)
  },
  clearSearch() { return this.filteredList({ term: '' }) },
  select(e) { return this.filteredList({ filter: Number(e.currentTarget.dataset.index) }) },
  resetFilter() { this.filterItems({ filter: 0, term: '' }) }
})
