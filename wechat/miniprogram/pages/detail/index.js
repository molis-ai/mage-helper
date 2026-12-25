const { request, storageMode, present, displayDate, notify } = require('../../lib/store')
const { goalOptions } = require('../../lib/flow')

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
    }
    showMask(this.mask)
    const effect = this.pendingEffect
    this.pendingEffect = null
    if (effect) effect()
  },
  onHide() {
    this.clipboardTask = null
    this.pasteToken = null
    this.hidden = true
    // 离开后不沿用旧的删除或覆盖确认。
    this.hideConfirm()
    releaseMask(this.mask)
  },
  onUnload() {
    this.confirmItem = null
    this.clipboardTask = null
    this.gone = true
    releaseMask(this.mask)
    this.mask = this.pendingEffect = null
    if (this.copyTimer) clearTimeout(this.copyTimer)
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
        this.setData({ reply: merged.slice(0, 1200) })
        notify('已贴入对方回复')
      },
      fail: () => active() && notify('读取剪贴板失败，请长按输入框粘贴')
    })
  },
  toggleContext() {
    this.setData({ showContext: !this.data.showContext })
  },
  applyResult(res) {
    this.confirmItem = null
    const row = present(res.item)
    const history = {}
    if (!res.appendTurns) history.turns = res.turns
    else if (res.turns.length) history.turns = this.data.turns.concat(res.turns)
    this.setData({
      item: row,
      ...history,
      ai: Boolean(res.ai),
      copied: false,
      closing: false,
      confirmSheet: '',
      preview: null,
      approved: false,
      outcomeTag: '',
      speech: row.status === 'waiting' ? row.sent : (row.advice ? row.advice.speech : ''),
      reply: '',
      outcome: ''
    })
  },
  async run(action, doneNotice = '') {
    const { busy, exporting, closing, preview, confirmSheet } = this.data
    if (this.gone || busy || exporting || preview || confirmSheet || (closing && action !== 'close')) return
    const { item, facts, goal, unknown, speech, reply, outcome } = this.data
    const forms = { confirm: { facts, goal, unknown }, sent: { speech }, reply: { reply }, close: { outcome } }
    const checks = {
      confirm: [[facts, 1000, '已确认事实'], [goal, 300, '沟通目标']],
      sent: [[speech, 1200, '实际发送的话']],
      reply: [[reply, 1200, '对方回复']],
      close: [[outcome, 800, '实际结果']]
    }
    for (const [value, limit, label] of checks[action] || []) {
      const size = (value || '').trim().length
      if (!size || size > limit) return notify('请检查' + label + '（1–' + limit + '字）')
    }
    const generating = ['ai', 'confirm', 'reply'].includes(action)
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
      if (action === 'delete') {
        this.setData({ item: null, turns: [] })
        effect = () => wx.switchTab({ url: '/pages/things/index', success: () => notify('已删除') })
        return
      }
      this.applyResult(res)
      if (action !== 'read') effect = () => {
        wx.pageScrollTo({ scrollTop: 0, duration: 200 })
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
    const { item, speech } = this.data
    if (!this.canOpenSheet() || item.status === 'draft') return
    this.openSheet({ preview: require('../../lib/sanitize').sanitize(item, speech) })
  },
  hideCard() {
    if (this.gone || !this.data.preview || this.data.busy || this.data.exporting) return
    this.setData({ preview: null, approved: false })
  },
  editCard(e) {
    if (this.data.exporting || !this.data.preview) return
    const raw = e.currentTarget.dataset.index
    if (typeof raw !== 'number' && !(typeof raw === 'string' && /^(0|[1-9]\d*)$/.test(raw))) return
    const index = Number(raw)
    const { fields } = this.data.preview
    if (!Number.isInteger(index) || index < 0 || index >= fields.length || !fields[index]) return
    const patch = { ['preview.fields[' + index + '].text']: e.detail.value }
    if (this.data.approved) patch.approved = false
    this.setData(patch)
  },
  approveCard() {
    if (this.data.preview && !this.data.exporting) this.setData({ approved: !this.data.approved })
  },
  async exportCard(e) {
    const { preview, approved, exporting } = this.data
    if (this.gone || this.hidden || this.data.busy || !preview || exporting || !approved) return
    const data = require('../../lib/sanitize').shareText(preview.fields)
    if (!data) return notify('请保留至少一段内容')
    this.setData({ exporting: true })
    try {
      if (e.currentTarget.dataset.type === 'copy') {
        await wx.setClipboardData({ data })
        if (!this.gone && !this.hidden) notify('已抄走 ✓')
      } else {
        await require('../../lib/poster').savePoster(this, preview.fields)
        if (!this.gone && !this.hidden) notify('长图已存到相册')
      }
    } catch (err) {
      if (this.gone || this.hidden) return
      const reason = err && (err.errMsg || err.message) || ''
      notify(/内容过长/.test(reason) ? '内容过长，请精简后再保存长图' : /auth|deny|denied/.test(reason)
        ? '请在微信设置中允许保存到相册' : '导出未完成，预览已保留')
    } finally {
      if (!this.gone) this.setData({ exporting: false })
    }
  },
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
    return this.run(action)
  },
  async copyAndSend() { return this.copySpeech(true) },
  copy() { return this.copySpeech(false) },
  copySpeech(markSent) {
    const { item, speech, busy } = this.data
    if (this.gone || this.hidden || busy || this.clipboardTask || !item || item.status !== 'active') return
    const text = (speech || '').trim()
    if (!text || text.length > 1200) return notify('请检查实际发送的话（1–1200字）')
    // 两个复制按钮共享一次操作。切页、重新拆局或编辑期间返回的旧结果不能推进状态。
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
        } else if (markSent) {
          return resolve(this.run('sent', '已复制话术，进入「等回复」'))
        } else {
          this.setData({ copied: true })
          notify('已仅复制话术')
          if (this.copyTimer) clearTimeout(this.copyTimer)
          this.copyTimer = setTimeout(() => {
            if (!this.gone && this.data.copied) this.setData({ copied: false })
          }, 1800)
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
