const { request, storageMode, notify, readProfile, unverified } = require('../../lib/store')
const { goalOptions } = require('../../lib/flow')
const { firstPage, loadSummary, validSnapshot, currentPage, timePatch, setChanged } = require('../../lib/desk')
const { importChat } = require('../../lib/ocr')
function inputPatch(input) {
  return { input, inputText: input, inputLen: input.length, hasInput: !!input, suggest: '' }
}
function goalPatch(goal) {
  return { goal, goalText: goal, goalLen: goal.length, goalIndex: goalOptions.indexOf(goal), suggest: '' }
}

Page({
  scan() { return importChat(this, 'input', 1500) },
  data: {
    mode: '',
    profileTag: '调教马哥',
    ...inputPatch(''),
    ...goalPatch(''),
    goalOptions,
    person: '',
    project: '',
    idea: '',
    recent: [],
    people: [],
    projects: [],
    contextOpen: false,
    busy: false,
    listLoading: true,
    error: ''
  },
  onHide() { this.pasteToken = null; this.hidden = true; this.listToken = null },
  onUnload() { this.gone = true; this.listToken = null },
  onShow() {
    this.hidden = false
    const app = getApp()
    app.newCase = null
    const { tone, who, where, with: contacts } = readProfile()
    const profileTag = tone || (who || where || contacts.length ? '已设偏好' : '调教马哥')
    const mode = storageMode()
    const patch = { mode, profileTag }
    if (this.savedWhileHidden) {
      Object.assign(patch, this.savedWhileHidden.patch)
      notify(this.savedWhileHidden.message)
      this.savedWhileHidden = null
    }
    if (app.selectedIdea) {
      patch.idea = app.selectedIdea
      patch.suggest = ''
      app.selectedIdea = ''
    }
    // 写入完成前读取的列表会立即失效，切回时避免一次无效请求。
    if (this.data.busy && !('busy' in patch)) return setChanged(this, patch)
    return this.loadList(false, patch)
  },
  async loadList(refresh = false, patch = {}) {
    const mode = storageMode()
    const state = firstPage(mode, refresh)
    const token = this.listToken = {}
    if (state === this.summaryState && !this.data.error && !this.data.listLoading) {
      setChanged(this, { ...patch, ...timePatch(this.data.recent, 'recent') })
      return
    }
    const keep = validSnapshot(this.summaryState)
    const reset = !keep && this.summaryState ? { recent: [], people: [], projects: [] } : {}
    if (!keep) this.summaryState = null
    setChanged(this, { ...patch, mode, ...reset, listLoading: !(keep && this.data.recent.length), error: '' })
    try {
      const summary = await loadSummary(refresh, state)
      if (token !== this.listToken || !currentPage(state)) return
      this.summaryState = state
      this.setData({ ...summary, listLoading: false })
    } catch (error) {
      if (token === this.listToken && currentPage(state)) {
        setChanged(this, { ...timePatch(this.data.recent, 'recent'), error: error.message, listLoading: false })
      }
    } finally {
      if (token === this.listToken && !currentPage(state)) {
        const clear = this.summaryState && !validSnapshot(this.summaryState)
        if (clear) this.summaryState = null
        setChanged(this, {
          ...(clear ? { recent: [], people: [], projects: [] } : timePatch(this.data.recent, 'recent')),
          listLoading: false,
          error: '列表已变化，请刷新'
        })
      }
    }
  },
  async onPullDownRefresh() {
    try { await this.loadList(true) }
    finally { if (wx.stopPullDownRefresh) wx.stopPullDownRefresh() }
  },
  retry() { this.loadList(true) },
  setInput(value) { this.setData(inputPatch(value)) },
  pasteInput() {
    if (this.data.busy) return
    const token = this.pasteToken = {}
    const active = () => this.pasteToken === token && !this.gone && !this.hidden && !this.data.busy
    wx.getClipboardData({
      success: ({ data }) => {
        if (!active()) return
        const text = (data || '').trim()
        if (!text) return notify('剪贴板是空的')
        const merged = this.data.input.trim() ? this.data.input.trim() + '\n' + text : text
        if (merged.length > 1500) return notify('内容超过 1500 字，请精简后粘贴')
        this.setInput(merged)
        notify('已贴入剪贴板内容')
      },
      fail: () => active() && notify('读取剪贴板失败，请长按输入框粘贴')
    })
  },
  clearInput() {
    if (this.data.busy) return
    this.setInput('')
  },
  clearIdea() {
    this.setData({ idea: '' })
  },
  pickGoal(e) {
    if (this.data.busy) return
    const goal = e.currentTarget.dataset.value
    if (goalOptions.includes(goal)) this.setData(goalPatch(goal))
  },
  toggleContext() {
    this.setData({ contextOpen: !this.data.contextOpen, suggest: '' })
  },
  suggest(e) {
    this.setData({ suggest: e.currentTarget.dataset.key })
  },
  chooseContext(e) {
    if (this.data.busy) return
    const { key, value } = e.currentTarget.dataset
    if (!['person', 'project'].includes(key)) return
    this.setData({ [key]: value, suggest: '' })
  },
  field(e) {
    const key = e.currentTarget.dataset.key
    const value = e.detail.value
    if (key === 'input' || key === 'goal') {
      // 原生输入法持有正在编辑的文本，程序写入时才同步 textarea 的 value。
      this.data[key] = value
      const patch = key === 'input'
        ? { inputLen: value.length, hasInput: !!value }
        : { goalLen: value.length, goalIndex: goalOptions.indexOf(value) }
      if (this.data.suggest) patch.suggest = ''
      setChanged(this, patch)
    } else if (key === 'person' || key === 'project') {
      this.setData({ [key]: value, suggest: key })
    }
  },
  async create() {
    const { input, goal, person, project, idea, busy } = this.data
    if (busy || this.hidden || this.gone) return
    if (!input.trim()) return notify('先描述情况或导入聊天')
    if (!goal.trim()) return notify('请选择或填写沟通目标')
    if (input.trim().length > 1500 || goal.trim().length > 300) return notify('背景或目标过长，请精简')
    this.pasteToken = this.listToken = null
    this.setData({ busy: true, listLoading: false })
    try {
      const form = { input: input.trim(), person, project, idea }
      // 旧云函数只返回草稿。确认失败后重试同一份材料时复用该草稿。
      const key = JSON.stringify(form)
      let res
      if (this.pending && this.pending.key === key) {
        // 超时也可能已经写入成功，先读回状态，不能重复建档或覆盖新版本。
        res = await request({ action: 'read', id: this.pending.id })
        if (res.item.status !== 'draft' && res.item.goal !== goal.trim()) {
          this.pending = null
          throw new Error('原事项已保存，请核对目标')
        }
      } else {
        this.pending = null
        // 连接中断后重提相同表单，服务端可找回已保存的结果。
        const submission = JSON.stringify([key, goal.trim()])
        if (!this.attempt || this.attempt.submission !== submission) {
          this.attempt = { submission, requestId: Date.now().toString(36) + '_' + Math.random().toString(36).slice(2) }
        }
        res = await request({ action: 'create', requestId: this.attempt.requestId, form: { ...form, goal: goal.trim() } })
      }
      if (res.item.status === 'draft') {
        const item = res.item
        this.pending = { key, id: item._id }
        res = await request({
          action: 'confirm', id: item._id, version: item.version,
          form: { goal: goal.trim(), facts: unverified }
        })
      }
      this.attempt = this.pending = null
      if (this.gone) return
      const patch = { ...inputPatch(''), ...goalPatch(''), person: '', project: '', idea: '', contextOpen: false, busy: false }
      if (this.hidden) {
        this.savedWhileHidden = { patch, message: '已保存，可在我的事情中查看' }
        return
      }
      this.setData(patch)
      // 一次性传递刚保存的完整响应，详情页无需再次读库。
      const app = getApp()
      const handoff = { res, mode: storageMode(), until: Date.now() + 5000 }
      app.newCase = handoff
      wx.navigateTo({
        url: '/pages/detail/index?id=' + res.item._id,
        fail: () => {
          if (app.newCase === handoff) app.newCase = null
          if (this.hidden || this.gone) return
          notify('已保存，可在我的事情中查看')
          this.loadList(true)
        }
      })
    } catch (error) {
      if (error.message === '事项不存在') this.pending = null
      if (this.gone) return
      if (this.hidden) {
        this.savedWhileHidden = { patch: { busy: false }, message: error.message }
        return
      }
      this.loadList(true, { busy: false })
      notify(error.message)
    }
  }
})
