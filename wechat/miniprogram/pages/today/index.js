const { lifecycle } = require('../../lib/records')
const { day, describe, waitingAge } = require('../../lib/dates')
const ideas = require('../../lib/ideas')
const { badge, overdue } = require('../../lib/badge')
const { rescue, recall, stash, discard } = require('../../lib/drafts')
const { notify, storageMode, displayDate } = require('../../lib/store')

Page({
  ...lifecycle,
  onLoad() {
    this.mode = storageMode()
    const draft = recall('today')
    if (draft && draft.text) this.setData({ text: draft.text })
  },
  onShow() {
    const app = getApp()
    if (app.consumedToday === this.data.text.trim()) this.clearText()
    app.consumedToday = null
    return lifecycle.onShow.call(this)
  },
  onHide() {
    if (this.mode !== storageMode()) return
    if (this.data.text.trim()) stash('today', { text: this.data.text })
    else discard('today')
  },
  clearText() { this.setData({ text: '' }); discard('today') },
  field(e) { this.setData({ text: e.detail.value }) },
  startCase() {
    const input = this.data.text.trim()
    if (!input) return notify('先贴入一条消息')
    rescue({ input, replace: true }, () => { if (!this.gone && this.data.text.trim() === input) this.clearText() })
  },
  reply(e) {
    const text = this.data.text.trim()
    if (!text || text.length > 1200) return notify('回复请控制在 1–1200 字')
    const row = this.waiting[e.detail.value]
    if (!row) return
    wx.navigateTo({ url: '/pages/detail/index?id=' + row._id,
      success: r => r.eventChannel.emit('incoming', { text, source: 'today' }),
      fail: () => notify('打开失败，消息已保留') })
  },
  data: { text: '', waitTitles: [], loading: true, error: '', actions: [], waiting: [], events: [], risks: [], candidates: [], candidateCount: 0, idea: null },
  render() {
    const now = Date.now()
    const date = new Date(now)
    const actions = this.cases.filter(c => c.status === 'draft' || c.status === 'active')
      .slice(0, 3).map(c => ({ _id: c._id, title: c.title, goal: c.goal || '', action: c.status === 'draft' ? '核对事实' : c.eventId ? '准备会议' : '继续改稿' }))
    const waiting = this.cases.filter(c => c.status === 'waiting')
      .sort((a,b) => (a.sentAt || a.updated) - (b.sentAt || b.updated))
    this.waiting = waiting
    badge(this.cases)
    const events = this.book.events.filter(e => e.start <= now + 3 * 3600000 && e.end > now)
      .sort((a, b) => a.start - b.start)
      .map(e => ({ name: e.name, date: day(Math.max(e.start, now)), time: describe(e), id: e.id }))
    const risks = this.book.projects.filter(p => p.risks || p.blockers || p.decisions)
      .map(p => ({ name: p.name, id: p.id, risk: p.blockers || p.risks || p.decisions }))
    const linked = new Set(this.book.people.flatMap(p => p.caseIds))
    const projects = new Set(this.book.projects.flatMap(p => p.caseIds))
    const candidates = []
    for (const c of this.cases) {
      if ((c.person || c.personHint) && !linked.has(c._id)) candidates.push({ id: c._id + '_p', caseId: c._id,
        title: c.title, type: 'people', kind: '人物', name: c.person || c.personHint })
      if ((c.project || c.projectHint) && !projects.has(c._id)) candidates.push({ id: c._id + '_j', caseId: c._id,
        title: c.title, type: 'projects', kind: '项目', name: c.project || c.projectHint })
    }
    this.candidates = candidates
    const idea = ideas[Math.floor(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) / 86400000) % ideas.length]
    this.setData({
      date: (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日 · 周' + '日一二三四五六'[date.getDay()],
      actions, waitTitles: waiting.map(c => c.title + ' · ' + (c.person || displayDate(c.updated, now))),
      waiting: waiting.slice(0, 3).map(row => ({
        _id: row._id, title: row.title, overdue: overdue(row, now), waited: waitingAge(row, now)
      })),
      waitCount: waiting.length, events, risks, idea,
      candidateCount: candidates.length, candidates: this.data.expanded ? candidates : candidates.slice(0, 3)
    })
  },
  expand() {
    const expanded = !this.data.expanded
    this.setData({ expanded, candidates: expanded ? this.candidates : this.candidates.slice(0, 3) })
  },
  readIdea() {
    const app = getApp()
    app.openIdea = this.data.idea.id
    wx.switchTab({ url: '/pages/ideas/index', fail: () => { app.openIdea = null } })
  },
  waits() {
    const app = getApp()
    app.waitingOnly = true
    wx.switchTab({ url: '/pages/things/index', fail: () => { app.waitingOnly = false } })
  }
})
