const { request, storageMode, notify } = require('./store')
const { firstPage, cachedPage, currentPage, nextBatch, validBatch, pageSize } = require('./desk')

function uid() { return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2) }
// 完整遍历成功才可复用。首页摘要冲突恢复可能在同一 state 内替换首批。
function allCases(state, prefix) {
  const first = state.first
  if (state.full && state.full.first === first) return state.full.value
  const value = readAllCases(state, { prefix }).catch(error => {
    if (state.full && state.full.value === value) state.full = null
    throw error
  })
  state.full = { first, value }
  return value
}

// 可取消的导出单独遍历，避免把页面退出的结果写入共享缓存。
async function readAllCases(state, { prefix, active = () => true }) {
  const first = state.first
  const { items } = await first
  // 翻到一半开始检索时，已有各批均已去重并校验顺序，沿用同一组 ID 继续读取。
  const rows = prefix ? prefix.rows : items.slice()
  const ids = prefix ? prefix.ids : new Set()
  const check = () => active() && state.first === first && currentPage(state)
  const error = '事情列表已变化，请刷新'
  if (!check() || (!prefix && !validBatch(rows, ids))) throw Error(error)
  let length = prefix ? pageSize : rows.length
  while (length === pageSize) {
    const batch = await nextBatch(rows, ids, state, check, () => true)
    if (!batch || !check()) throw Error(error)
    rows.push(...batch)
    length = batch.length
  }
  return rows
}
function getBook() { return request({ action: 'book' }).then(result => result.book) }

function bookFor(state, fresh) {
  if (!state) return getBook()
  const revision = getApp().bookRevision
  if (fresh || !state.book || state.book.revision !== revision) {
    const value = getBook().catch(error => {
      if (state.book && state.book.value === value) state.book = null
      throw error
    })
    state.book = { revision, value }
  }
  return state.book.value
}

async function changeBook(book, form) {
  const result = await request({ action: 'updateBook', version: book.version, form })
  return result.book
}

const lifecycle = {
  onUnload() { this.gone = true },
  onShow() { if (!this.data.editing && !this.data.relation && !this.data.busy) return this.refresh() },
  async onPullDownRefresh() {
    try {
      if (this.data.editing || this.data.relation) return notify('编辑中，先保存或取消')
      await this.refresh(true)
    } finally { wx.stopPullDownRefresh() }
  },
  async refresh(fresh = false) {
    if (this.data.busy) return
    const token = this.loader = {}
    this.setData({ loading: true, error: '' })
    try {
      const mode = storageMode()
      const needsCases = !this.needsCases || this.needsCases()
      const state = needsCases ? firstPage(mode, fresh) : cachedPage(mode)
      const app = getApp()
      const revision = app.bookRevision
      const caseRevision = app.caseRevision
      const first = state && state.first
      const [book, rows] = await Promise.all([
        bookFor(state, fresh && !needsCases),
        needsCases ? allCases(state) : []
      ])
      if (this.gone || this.loader !== token) return
      if (mode !== storageMode() || revision !== app.bookRevision || app.bookWrites ||
          caseRevision !== app.caseRevision || app.caseWrites ||
          (state && (!currentPage(state) || state.first !== first))) throw Error('资料已变化，请刷新')
      this.book = book
      this.cases = rows
      this.render()
    } catch (error) {
      if (!this.gone && this.loader === token) this.setData({ error: error.message })
    } finally {
      if (!this.gone && this.loader === token) this.setData({ loading: false })
    }
  },
  async commit(form, done) {
    if (this.gone || this.data.busy || this.data.loading || !this.book) return
    this.setData({ busy: true, error: '' })
    try {
      this.book = await changeBook(this.book, form)
      if (!this.gone) {
        this.setData({ busy: false })
        done()
        this.render()
      }
    } catch (err) {
      if (!this.gone) this.setData({ busy: false, error: err.message })
    }
  }
}
function confirmRemove(title, content, action) {
  wx.showModal({ title, content, confirmText: '删除', confirmColor: '#b23721', success: r => { if (r.confirm) action() } })
}
module.exports = { uid, getBook, allCases, readAllCases, changeBook, lifecycle, confirmRemove }
