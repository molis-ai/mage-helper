const { request, storageMode, notify, readProfile, unverified } = require('../../lib/store')
const { goalOptions, speakers } = require('../../lib/flow')
const { firstPage, loadSummary, validSnapshot, currentPage, timePatch, setChanged, listTime } = require('../../lib/desk')
const { importChat } = require('../../lib/ocr')
const speech = require('../../lib/speech')
const { plays, lookup } = require('../../lib/engine')
const { stash, recall, discard } = require('../../lib/drafts')
const allGoals = goalOptions.concat(...plays.map(p => p.options.map(o => o.goal)))
function scenePatch(data, value, chat = data.chat, manual = data.manual) {
  const scene = plays.find(p => p.label === manual) || lookup(value + '\n' + (chat || ''))
  return data.scene === (scene ? scene.label : '') ? {} : {
    scene: scene ? scene.label : '', quickGoals: scene ? scene.options.map(o => ({ goal: o.goal, position: allGoals.indexOf(o.goal) })) : []
  }
}
function inputPatch(input) {
  return { input, inputText: input, inputLen: input.length, hasInput: !!input, suggest: '' }
}
function goalPatch(goal) {
  return { goal, goalText: goal, goalLen: goal.length, goalIndex: allGoals.indexOf(goal), suggest: '' }
}

Page({
  file() { if (!this.data.voiceState) require('../../lib/messages').importFile(this, 'chat') },
  scanChat() { if (!this.data.voiceState) return importChat(this, 'chat', 1500) },
  setChat(chat) {
    this.setData({ chat, ...scenePatch(this.data, this.data.input, chat) })
  },
  speaker(e) {
    if (!this.data.busy) this.setData({ speaker: e.currentTarget.dataset.value })
  },
  pickScene(e) {
    if (this.data.busy) return
    const manual = this.data.choices[e.detail.value] === '自动识别' ? '' : this.data.choices[e.detail.value]
    const patch = scenePatch(this.data, this.data.input, this.data.chat, manual)
    if (patch.scene !== undefined && this.data.quickGoals.some(o => o.goal === this.data.goal)) Object.assign(patch, goalPatch(''))
    this.setData({ manual, ...patch })
  },
  voiceStart(e) { speech.start(this, e) },
  voiceMove(e) { speech.move(this, e) },
  voiceEnd() { speech.release(this) },
  voiceInterrupted() {
    if (this.voiceTarget || ['starting', 'recording'].includes(this.data.voiceState)) speech.cancel(this)
  },
  voiceTap() { speech.tap(this) },
  dismissVoice() { speech.cancel(this) },
  scan() {
    if (!this.data.voiceState) return importChat(this, 'input', 1500)
  },
  data: {
    ...speech.initial,
    mode: '',
    profileTag: '调教马哥',
    scene: '', manual: '', quickGoals: [], eventId: '', choices: ['自动识别', ...plays.map(p => p.label)],
    chat: '', speakers, speaker: speakers[0],
    examples: plays.map(p => p.label),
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
  onLoad() {
    const saved = recall('desk')
    if (saved && typeof saved.input === 'string') this.setData({
      ...inputPatch(saved.input), ...goalPatch(saved.goal || ''), ...scenePatch(this.data, saved.input, saved.chat || '', saved.manual || ''),
      chat: saved.chat || '', speaker: saved.speaker || speakers[0], manual: saved.manual || '',
      contextOpen: !!(saved.chat || saved.person || saved.project),
      person: saved.person || '', project: saved.project || '', idea: saved.idea || '', eventId: saved.eventId || ''
    })
  },
  onHide() {
    speech.cancel(this)
    const { input, goal, person, project, idea, eventId, chat, speaker, manual } = this.data
    if (this.data.mode === storageMode()) {
      if (input || goal || person || project || idea || chat || manual) stash('desk', { input, goal, person, project, idea, eventId, chat, speaker, manual })
      else discard('desk')
    }
    this.pasteToken = null
    this.hidden = true
    this.listToken = null
  },
  onUnload() { this.gone = true; this.listToken = null; speech.cancel(this) },
  onShow() {
    this.hidden = false
    const app = getApp()
    app.newCase = null
    const { tone, who, where, with: contacts } = readProfile()
    const profileTag = tone || (who || where || contacts.length ? '已设偏好' : '调教马哥')
    const mode = storageMode()
    if (mode === 'cloud') speech.refreshPermission(this)
    const patch = { mode, profileTag }
    if (app.preferenceError) notify('读取偏好失败，当前仅用本机')
    if (this.savedWhileHidden) {
      Object.assign(patch, this.savedWhileHidden.patch)
      notify(this.savedWhileHidden.message)
      this.savedWhileHidden = null
    }
    if (app.consumedReply && this.data.input.trim() === app.consumedReply) {
      Object.assign(patch, inputPatch(''), scenePatch(this.data, ''))
      discard('desk')
    }
    app.consumedReply = null
    if (app.rescueSeed) {
      const seed = app.rescueSeed
      app.rescueSeed = null
      if (seed.scene || seed.replace || seed.eventId) patch.manual = seed.scene || ''
      if (seed.input) Object.assign(patch, inputPatch(seed.input))
      if (seed.goal || seed.replace) Object.assign(patch, goalPatch(seed.goal || ''))
      if (seed.replace || seed.eventId) {
        patch.chat = ''
        patch.speaker = speakers[0]
        patch.eventId = seed.eventId || ''
        patch.person = patch.project = patch.idea = ''
        patch.contextOpen = false
      }
      Object.assign(patch, scenePatch(this.data, patch.input ?? this.data.input, patch.chat, patch.manual))
      if (seed.person) patch.person = seed.person
      if (seed.project) patch.project = seed.project
      if (seed.person || seed.project) patch.contextOpen = true
      if (seed.input && !seed.eventId) patch.eventId = ''
      wx.pageScrollTo({ scrollTop: 0, duration: 0 })
    }
    if (app.selectedIdea) {
      const ref = require('../../lib/ideas').find(row => row.title === app.selectedIdea)
      if (ref && !this.data.input.trim() && !this.data.chat.trim() && !patch.input) Object.assign(patch, inputPatch(ref.prefill), scenePatch(this.data, ref.prefill))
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
      const first = await state.first
      if (token !== this.listToken || !currentPage(state)) return
      require('../../lib/badge').badge(first.items.map(row => ({ status: row.status, ...listTime(row) })), first.items.length < 50)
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
  setInput(value) { this.setData({ ...inputPatch(value), ...scenePatch(this.data, value) }) },
  pasteInput() {
    if (this.data.busy || this.data.voiceState) return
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
  clearMeeting() { this.setData({ eventId: '' }) },
  clearInput() {
    if (this.data.busy || this.data.voiceState) return
    this.setInput('')
    if (this.data.eventId) this.clearMeeting()
  },
  clearIdea() {
    this.setData({ idea: '' })
  },
  pickGoal(e) {
    if (this.data.busy) return
    const goal = e.currentTarget.dataset.value
    if (goalOptions.includes(goal) || this.data.quickGoals.some(o => o.goal === goal)) this.setData(goalPatch(goal))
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
        ? { inputLen: value.length, hasInput: !!value, ...scenePatch(this.data, value) }
        : { goalLen: value.length, goalIndex: allGoals.indexOf(value) }
      if (this.data.suggest) patch.suggest = ''
      setChanged(this, patch)
    } else if (key === 'chat') this.setChat(value)
    else if (key === 'person' || key === 'project') {
      this.setData({ [key]: value, suggest: key })
    }
  },
  attachReply(e) {
    if (this.data.busy || this.data.voiceState) return
    const input = this.data.input.trim()
    if (input.length > 1200) return notify('回复请精简至 1200 字以内')
    if (!input) return
    const id = e.currentTarget.dataset.id
    wx.navigateTo({ url: '/pages/detail/index?id=' + id, success: result => {
      result.eventChannel.emit('incoming', input)
    } })
  },
  saveDraft() { return this.create(true) },
  async create(draft) {
    draft = draft === true
    const { input, goal, person, project, idea, busy } = this.data
    if (busy || this.data.voiceState || this.hidden || this.gone) return
    const chat = this.data.chat.trim()
    if (!input.trim() && !chat) return notify('先描述情况或导入聊天')
    if (!draft && !goal.trim()) return notify('请选择或填写沟通目标')
    if (input.trim().length > 1500 || chat.length > 1500 || goal.trim().length > 300) return notify('背景或目标过长，请精简')
    this.fileTask = this.pasteToken = this.listToken = null
    this.setData({ busy: true, listLoading: false })
    try {
      const form = { input: input.trim() || '请根据补充聊天拟回复', person, project, idea }
      if (!input.trim()) form.chatOnly = true
      if (chat) Object.assign(form, { materials: [chat], speakers: [this.data.speaker] })
      if (this.data.manual) form.scene = this.data.manual
      if (draft && goal.trim()) form.draftGoal = goal.trim()
      if (this.data.eventId) form.eventId = this.data.eventId
      // 旧云函数只返回草稿。确认失败后重试同一份材料时复用该草稿。
      const key = JSON.stringify(form)
      let res
      if (draft) {
        if (!this.capture || this.capture.key !== key) {
          this.capture = { key, requestId: Date.now().toString(36) + '_' + Math.random().toString(36).slice(2) }
        }
        res = await request({ action: 'capture', form, requestId: this.capture.requestId })
      } else if (this.pending && this.pending.key === key) {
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
      if (!draft && res.item.status === 'draft' && !res.item.evidence) {
        const item = res.item
        this.pending = { key, id: item._id }
        res = await request({
          action: 'confirm', id: item._id, version: item.version,
          form: { goal: goal.trim(), facts: unverified }
        })
      }
      this.capture = this.attempt = this.pending = null
      discard('desk')
      if (this.gone) return
      const patch = { ...scenePatch(this.data, '', '', ''), ...inputPatch(''), ...goalPatch(''),
        person: '', project: '', idea: '', contextOpen: false, busy: false }
      if (this.data.eventId) patch.eventId = ''
      if (this.data.chat || this.data.manual || this.data.speaker !== speakers[0]) {
        Object.assign(patch, { chat: '', manual: '', speaker: speakers[0] })
      }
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
