const { request, storageMode, present, notify } = require('./store')
const { firstPage, pageGuard, nextBatch, validBatch, pageSize, listTime } = require('./desk')

function uid() { return Date.now().toString(36) + '_' + Math.random().toString(36).slice(2) }
// 仅在进入今天、日历或资料页时取完整摘要，沿用列表的分页冲突检测。
async function allCases(fresh = false) {
  const state = firstPage(storageMode(), fresh)
  const { items } = await state.first
  const active = pageGuard(state, false)
  const rows = items.slice()
  const ids = new Set()
  const check = () => active() === 'current'
  const error = '事情列表已变化，请刷新'
  if (!check() || !validBatch(rows, ids)) throw Error(error)
  let length = rows.length
  while (length === pageSize) {
    const batch = await nextBatch(rows, ids, state.mode, check, () => true)
    if (!batch || !check()) throw Error(error)
    rows.push(...batch)
    length = batch.length
  }
  return rows.map(row => ({ ...present(row), ...listTime(row) }))
}
function getBook() { return request({ action: 'book' }).then(result => result.book) }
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
      const [book, cases] = await Promise.all([getBook(), allCases(fresh)])
      if (this.gone || this.loader !== token) return
      this.book = book
      this.cases = cases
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
module.exports = { uid, getBook, allCases, changeBook, lifecycle, confirmRemove }
