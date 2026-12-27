const { request, storageMode, present, displayDate, notify } = require('../../lib/store')
const { goalOptions } = require('../../lib/flow')
const { waitingAge } = require('../../lib/dates')
const { restyle, tones, caseScene } = require('../../lib/engine')
const { recall, stash, discard } = require('../../lib/drafts')

const OUTCOME_PRESETS = [
  '真管用，谈成了',
  '一般，还在磨',
  '翻车了，要补救',
  '最后没敢用'
]

const { importChat } = require('../../lib/ocr')
// 微信的加载提示全局共享，只有当前请求能关闭它。
let maskOwner
function showMask(mask) {
  if (!mask || maskOwner === mask) return
  maskOwner = mask
  wx.showLoading(mask)
}
function releaseMask(mask) {
  if (!mask || maskOwner !== mask) return
  maskOwner = null
  wx.hideLoading()
}

Page({
  scan() { return importChat(this, 'reply', 1200) },
  data: {
    tones, expanded: '', instruction: '', question: '', used: '', counterpart: '',
    preview: null,
    confirmSheet: '',
    restoringSheet: false,
    approved: false,
    exporting: false,
    item: null,
    turns: [],
    busy: false,
    error: '',
    speech: '',
    reply: '',
    outcome: '',
    outcomeTag: '',
    facts: '',
    goal: '',
    unknown: '',
    closing: false,
    showContext: false,
    copied: false,
    ai: false,
    cloud: false,
    goalOptions,
    outcomePresets: OUTCOME_PRESETS
  },
  onLoad({ id }) {
    this.id = id
    this.localDraft = recall('case.' + id)
    const channel = this.getOpenerEventChannel && this.getOpenerEventChannel()
    if (channel && channel.on) channel.on('incoming', value => {
      this.incoming = typeof value === 'string' ? value : value.text
      this.fromToday = !!value && value.source === 'today'
      if (this.data.item) this.acceptIncoming()
    })
    const app = getApp()
    const fresh = app.newCase
    app.newCase = null
    const cloud = storageMode() === 'cloud'
    this.setData({ cloud })
    if (fresh && fresh.mode === storageMode() && fresh.res.item._id === id && Date.now() < fresh.until) {
      this.applyResult(fresh.res)
    } else {
      this.run('read')
    }
  },
  onShow() {
    if (this.gone) return
    this.hidden = false
    const { item } = this.data
    if (item) {
      const date = displayDate(item.updated)
      if (date !== item.date) this.setData({ 'item.date': date })
      const waited = waitingAge(item)
      if (waited !== this.data.waited) this.setData({ waited })
    }
    showMask(this.mask)
    const effect = this.pendingEffect
    this.pendingEffect = null
    if (effect) effect()
  },
  acceptIncoming() {
    const { item, reply } = this.data
    const text = this.incoming
    if (!text || !item || item.status !== 'waiting') return
    this.incoming = ''
    const combined = reply === text || reply.endsWith('\n' + text) ? reply : reply ? reply + '\n' + text : text
    if (combined.length > 1200) return notify(this.fromToday ? '回复太长，原文留在今天' : '回复太长，原文留在救个急')
    this.fromDesk = text
    this.setData({ reply: combined })
  },
  keepDraft() {
    const { item, speech, reply, copied, question, instruction, outcome, used, counterpart } = this.data
    if (!item || !this.id || this.gone || this.data.cloud !== (storageMode() === 'cloud')) return
    if (item.status === 'closed') return discard('case.' + this.id)
    stash('case.' + this.id, { version: item.version, speech, reply, copied, question, instruction, outcome, used, counterpart })
  },
  onHide() {
    this.keepDraft()
    this.clipboardTask = null
    this.pasteToken = null
    this.hidden = true
    // 离开后不沿用旧的删除或覆盖确认。
    this.hideConfirm()
    releaseMask(this.mask)
  },
  onUnload() {
    this.keepDraft()
    this.confirmItem = null
    this.clipboardTask = null
    this.gone = true
    releaseMask(this.mask)
    this.mask = this.pendingEffect = null
  },
  field(e) {
    const key = e.currentTarget.dataset.key
    const patch = { [key]: e.detail.value }
    if (key === 'speech' && this.data.copied) patch.copied = false
    this.setData(patch)
  },
  fillFactsFromInput() {
    if (!this.data.item) return
    this.setData({ facts: (this.data.item.input || '').slice(0, 1000) })
    notify('已带入原始描述，可删掉猜测部分')
  },
  pickGoal(e) {
    const value = e.currentTarget.dataset.value || ''
    this.setData({ goal: value })
  },
  restoreSpeech() {
    const base = this.data.item && this.data.item.advice ? this.data.item.advice.speech : ''
    if (!base || this.data.busy) return
    this.setData({ speech: base, copied: false })
    notify('已恢复马哥原稿')
  },
  pickOutcome(e) {
    if (!this.data.closing || this.data.busy) return
    const value = e.currentTarget.dataset.value || ''
    const current = (this.data.outcome || '').trim()
    const stripped = OUTCOME_PRESETS.reduce((acc, p) => acc.replace(p + '：', '').replace(p, ''), current).trim()
    const next = stripped ? value + '：' + stripped : value
    this.setData({ outcomeTag: value, outcome: next.slice(0, 800) })
  },
  pasteReply() {
    if (this.data.busy) return
    const token = this.pasteToken = {}
    const active = () => this.pasteToken === token && !this.gone && !this.hidden && !this.data.busy
    wx.getClipboardData({
      success: ({ data }) => {
        if (!active()) return
        const text = (data || '').trim()
        if (!text) return notify('剪贴板是空的')
        const merged = this.data.reply.trim() ? this.data.reply.trim() + '\n' + text : text
        if (merged.length > 1200) return notify('回复超过 1200 字，请精简后粘贴')
        this.setData({ reply: merged })
        notify('已贴入对方回复')
      },
      fail: () => active() && notify('读取剪贴板失败，请长按输入框粘贴')
    })
  },
  toggleContext() {
    this.setData({ showContext: !this.data.showContext })
  },
  panel(e) {
    const key = e.currentTarget.dataset.key
    this.setData({ expanded: this.data.expanded === key ? '' : key })
  },
  tone(e) {
    if (this.data.busy) return
    const tone = e.currentTarget.dataset.tone
    const next = restyle(this.data.speech, tone)
    if (next !== this.data.speech) return this.setData({ speech: next, copied: false })
    if (this.data.ai) return this.setData({ expanded: 'revise', instruction: tone })
    notify('已改过或没有短版，请直接编辑')
  },
  history(e) {
    if (this.data.busy) return
    const speech = this.data.item.history[e.currentTarget.dataset.index]
    if (speech) this.setData({ speech, copied: false, expanded: '' })
  },
  align() {
    if (!this.canOpenSheet()) return
    const { item, speech } = this.data
    wx.navigateTo({
      url: '/pages/align/index?id=' + item._id,
      events: { saved: res => {
        if (this.gone || this.data.item !== item) return
        const reply = this.data.reply
        this.applyResult(res)
        if (reply && res.item.status === 'waiting') this.setData({ reply })
      } },
      success: res => res.eventChannel.emit('case', { item, speech, knownTurns: this.data.turns.length })
    })
  },
  applyResult(res, action = 'read') {
    this.confirmItem = null
    const row = present(res.item)
    // 同一个问题可以在不同轮次再次追问。
    if (row.questions) row.questions = row.questions.map((q, index) => ({ ...q, index }))
    const history = {}
    if (!res.appendTurns) history.turns = res.turns
    else res.turns.forEach((turn, i) => { history['turns[' + (this.data.turns.length + i) + ']'] = turn })
    const previous = this.data
    const saved = this.localDraft
    this.localDraft = null
    const restored = saved && saved.version === row.version ? saved : null
    const base = row.status === 'waiting' || (row.status === 'closed' && row.closedFrom === 'waiting') ? row.sent : (row.edited || (row.advice ? row.advice.speech : ''))
    const sameDraft = action === 'ask' || action === 'edit'
    const scene = caseScene(row)
    this.setData({
      item: row, waited: waitingAge(row),
      scene: scene ? scene.label : '',
      expanded: action === 'ask' ? 'ask' : '',
      instruction: '', question: '', counterpart: '', used: '',
      ...history,
      ai: Boolean(res.ai),
      copied: sameDraft && previous.copied,
      closing: false,
      confirmSheet: '',
      preview: null,
      approved: false,
      outcomeTag: '',
      speech: action === 'ask' ? previous.speech : base,
      reply: '', outcome: '',
      ...(sameDraft ? {
        instruction: previous.instruction, question: action === 'ask' ? '' : previous.question,
        outcome: previous.outcome, counterpart: previous.counterpart, used: previous.used
      } : {}),
      ...(restored ? {
        speech: typeof restored.speech === 'string' ? restored.speech : base,
        reply: restored.reply || '', copied: !!restored.copied, question: restored.question || '',
        instruction: restored.instruction || '', outcome: restored.outcome || '',
        counterpart: restored.counterpart || '', used: restored.used || ''
      } : {})
    })
    this.acceptIncoming()
  },
  async run(action, doneNotice = '') {
    const { busy, exporting, closing, preview, confirmSheet } = this.data
    if (this.gone || busy || exporting || preview || confirmSheet || (closing && action !== 'close')) return
    const { item, facts, goal, unknown, speech, reply, outcome } = this.data
    const { used, counterpart, question, instruction } = this.data
    const forms = {
      confirm: { facts, goal, unknown }, sent: { speech }, edit: { speech }, reply: { reply },
      close: { outcome, used, counterpart, speech }, shelve: { speech },
      ask: { question, speech }, revise: { style: instruction, speech }
    }
    const checks = {
      confirm: [[facts, 1000, '已确认事实'], [goal, 300, '沟通目标']],
      ask: [[question, 300, '问题']],
      revise: [[instruction, 300, '要求'], [speech, 1200, '实际发送的话']],
      edit: [[speech, 1200, '实际发送的话']],
      sent: [[speech, 1200, '实际发送的话']],
      reply: [[reply, 1200, '对方回复']],
      close: [[outcome, 800, '实际结果']]
    }
    for (const [value, limit, label] of checks[action] || []) {
      const size = (value || '').trim().length
      if (!size || size > limit) return notify('请检查' + label + '（1–' + limit + '字）')
    }
    const generating = ['ai', 'confirm', 'reply', 'revise', 'ask'].includes(action)
    this.pasteToken = this.clipboardTask = null
    const mask = this.mask = action !== 'read' && wx.showLoading && wx.hideLoading
      ? { title: generating ? '马哥正在拆局…' : '正在处理…', mask: true } : null
    this.pendingEffect = null
    let effect
    this.setData({ busy: true, error: '' })
    try {
      if (!this.hidden) showMask(mask)
      const res = await request({
        id: this.id,
        action,
        version: item ? item.version : 0,
        form: forms[action] || {},
        ...(item && action !== 'read' ? { knownTurns: this.data.turns.length } : {})
      })
      if (this.gone) return
      if (action === 'reply' && this.fromDesk && reply.includes(this.fromDesk)) {
        getApp()[this.fromToday ? 'consumedToday' : 'consumedReply'] = this.fromDesk
        this.fromDesk = null
      }
      if (action !== 'read') discard('case.' + this.id)
      if (action === 'delete') {
        this.setData({ item: null, turns: [] })
        effect = () => wx.switchTab({ url: '/pages/things/index', success: () => notify('已删除') })
        return
      }
      this.applyResult(res, action)
      if (action !== 'read') effect = () => {
        if (action === 'ask') wx.pageScrollTo({ selector: '#last-answer', duration: 180 })
        else wx.pageScrollTo({ scrollTop: 0, duration: 200 })
        if (doneNotice) notify(doneNotice)
      }
    } catch (error) {
      if (!this.gone) {
        this.setData({ error: error.message })
        if (action !== 'read') effect = () => notify(error.message)
      }
    } finally {
      releaseMask(mask)
      this.mask = null
      if (!this.gone) {
        this.setData({ busy: false })
        if (this.hidden) this.pendingEffect = effect
        else if (effect) effect()
      }
    }
  },
  canOpenSheet() {
    const { item, busy, exporting, preview, closing, confirmSheet } = this.data
    return !this.gone && !this.hidden && !!item && !busy && !exporting && !preview && !closing && !confirmSheet
  },
  openSheet(patch) {
    // 不让弹层下方迟到的复制、粘贴回调改变当前事项。
    this.pasteToken = this.clipboardTask = null
    this.setData({ preview: null, closing: false, confirmSheet: '', approved: false, ...patch })
  },
  dismissSheet() {
    if (this.data.preview) return this.hideCard()
    if (this.data.closing) return this.hideCloseSheet()
    this.hideConfirm()
  },
  beforeSheetLeave() {
    const { busy, exporting, restoringSheet, preview, closing, confirmSheet } = this.data
    if (this.gone || restoringSheet || !(preview || closing || confirmSheet)) return
    // 系统返回会让原生容器先退出。在途操作保留表单，等退出动画结束再显示。
    if (busy || exporting) return this.setData({ restoringSheet: true })
    this.dismissSheet()
  },
  restoreOpenSheet() {
    if (!this.gone && this.data.restoringSheet) this.setData({ restoringSheet: false })
  },
  showCard() {
    const { item } = this.data
    if (!this.canOpenSheet() || item.status === 'draft') return
    this.cards = {}
    this.openSheet({ preview: require('../../lib/sanitize').generic(item) })
  },
  ...require('../../lib/share-editor'),
  openCloseSheet() {
    if (!this.canOpenSheet() || !['active', 'waiting'].includes(this.data.item.status)) return
    this.openSheet({ closing: true })
  },
  hideCloseSheet() {
    if (this.gone || !this.data.closing || this.data.busy || this.data.exporting) return
    this.setData({ closing: false })
  },
  removeCase() {
    if (!this.canOpenSheet()) return
    this.confirmItem = this.data.item
    this.openSheet({ confirmSheet: 'delete' })
  },
  ai() {
    if (!this.canOpenSheet() || this.data.item.status !== 'active') return
    const original = (this.data.item.advice && this.data.item.advice.speech || '').trim()
    if (this.data.speech.trim() === original) return this.run('ai')
    this.confirmItem = this.data.item
    this.openSheet({ confirmSheet: 'rethink' })
  },
  hideConfirm() {
    if (this.gone || !this.data.confirmSheet || this.data.busy || this.data.exporting) return
    this.confirmItem = null
    this.setData({ confirmSheet: '' })
  },
  confirmAction() {
    const { confirmSheet, busy, exporting, item } = this.data
    if (this.gone || this.hidden || busy || exporting || !confirmSheet) return
    const current = item && this.confirmItem === item
    this.hideConfirm()
    if (!current) return
    if (confirmSheet === 'delete') return this.run('delete')
    if (confirmSheet === 'rethink') return this.run('ai')
  },
  reload() { this.run('read') },
  submit(e) {
    const action = e.currentTarget.dataset.action
    if (this.hidden || (action === 'close' && !this.data.closing)) return
    return this.run(action, action === 'edit' ? '已保存改稿' : action === 'sent' ? '已标记发出，等对方回复' : '')
  },
  async copy() {
    const { item, speech, busy } = this.data
    if (this.gone || this.hidden || busy || this.clipboardTask || !item || item.status !== 'active') return
    const text = (speech || '').trim()
    if (!text || text.length > 1200) return notify('请检查实际发送的话（1–1200字）')
    // 忽略切页、重新拆局或编辑期间返回的旧结果。复制成功也必须等用户确认已发。
    const task = this.clipboardTask = {}
    return new Promise(resolve => {
      const finish = ok => {
        if (this.clipboardTask !== task) return resolve()
        this.clipboardTask = null
        if (this.gone || this.hidden || this.data.busy || this.data.item !== item) return resolve()
        if (!ok) {
          notify('复制失败，请长按选择文字')
        } else if (this.data.speech.trim() !== text) {
          notify('话术已修改，请重新复制')
        } else {
          this.setData({ copied: true })
          notify('已复制，发出后回来标记')
          this.keepDraft()
        }
        resolve()
      }
      try {
        wx.setClipboardData({ data: text, success: () => finish(true), fail: () => finish(false) })
      } catch (_) { finish(false) }
    })
  },
  copySent() {
    const text = this.data.item && this.data.item.sent ? this.data.item.sent.trim() : ''
    if (!text) return
    wx.setClipboardData({
      data: text,
      success: () => !this.gone && !this.hidden && notify('已复制发出的话'),
      fail: () => !this.gone && !this.hidden && notify('复制失败，请长按选择文字')
    })
  }
})
