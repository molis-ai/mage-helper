const { lifecycle } = require('../../lib/records')
const { day, describe } = require('../../lib/dates')
const ideas = require('../../lib/ideas')
const { badge } = require('../../lib/badge')

Page({
  ...lifecycle,
  data: { loading: true, error: '', actions: [], waiting: [], events: [], risks: [], candidates: [], idea: null },
  render() {
    const now = Date.now()
    const date = new Date(now)
    const actions = this.cases.filter(c => c.status === 'draft' || c.status === 'active')
      .slice(0, 3).map(c => ({ ...c, action: c.status === 'draft' ? '核对事实' : c.eventId ? '准备会议' : '继续改稿' }))
    const waiting = this.cases.filter(c => c.status === 'waiting')
      .sort((a,b) => (a.sentAt || a.updated) - (b.sentAt || b.updated))
    badge(this.cases)
    const events = this.book.events.filter(e => e.start <= now + 3 * 3600000 && e.end > now)
      .sort((a, b) => a.start - b.start)
      .map(e => ({ name: e.name, date: day(Math.max(e.start, now)), time: describe(e), id: e.id }))
    const risks = this.book.projects.filter(p => p.risks || p.blockers || p.decisions)
      .map(p => ({ name: p.name, id: p.id, risk: p.blockers || p.risks || p.decisions }))
    const linked = new Set(this.book.people.flatMap(p => p.caseIds))
    const candidates = this.cases.filter(c => (c.person || c.personHint) && !linked.has(c._id))
    const idea = ideas[Math.floor(Date.UTC(date.getFullYear(),date.getMonth(),date.getDate()) / 86400000) % ideas.length]
    this.setData({
      date: (date.getMonth() + 1) + ' 月 ' + date.getDate() + ' 日 · 周' + '日一二三四五六'[date.getDay()],
      actions, waiting: waiting.slice(0,3), waitCount: waiting.length, events, risks, candidates: candidates.slice(0,3), idea
    })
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
