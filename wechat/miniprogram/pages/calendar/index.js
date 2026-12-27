const { uid, lifecycle, confirmRemove } = require('../../lib/records')
const { notify } = require('../../lib/store')
const { rescue } = require('../../lib/drafts')
const { calendar, marked, move, month, day, clock, stamp, describe } = require('../../lib/dates')

Page({
  ...lifecycle,
  data: {
    date: '', range: 1, ranges: [1, 7, 14], focus: '', week: ['一','二','三','四','五','六','日'], grid: [], events: [],
    editing: false, form: {}, error: '', busy: false, loading: true, upcoming: false, phone: false
  },
  onLoad({ date, event } = {}) {
    if (!date || !/^\d{4}-\d\d-\d\d$/.test(date) || day(stamp(date)) !== date || date < '1971' || date > '2099-12-31') date = day(Date.now())
    this.setData({ date, focus: /^[a-z0-9_-]{6,64}$/i.test(event || '') ? event : '', phone: typeof wx.addPhoneCalendar === 'function' })
  },
  render() {
    if (!this.book) return
    const { date, upcoming, range, focus } = this.data
    const first = stamp(date)
    const end = stamp(move(date, range))
    const now = Date.now()
    const byEvent = new Map()
    for (const row of this.cases) {
      if (row.eventId && !byEvent.has(row.eventId)) byEvent.set(row.eventId, row._id)
    }
    const events = this.book.events.filter(e => upcoming ? e.end > now : e.start < end && e.end > first)
      .sort((a,b) => Number(b.id === focus) - Number(a.id === focus) || a.start - b.start).map(e => {
        return { ...e, when: describe(e), caseId: byEvent.get(e.id) || '' }
      })
    const days = range === 1 ? [] : Array.from({ length: range }, (_, i) => {
      const value = move(date, i)
      return { date: value, n: +value.slice(-2), label: this.data.week[(new Date(stamp(value)).getDay() + 6) % 7],
        marked: marked(events, value) }
    })
    this.setData({ days, grid: range === 1 ? calendar(date, this.book.events) : [], events, month: date.slice(0,7),
      period: range === 1 ? date : date.slice(5) + ' 至 ' + move(date, range - 1).slice(5) })
  },
  setRange(e) {
    const range = Number(e.currentTarget.dataset.days)
    if (!this.data.ranges.includes(range)) return
    this.setData({ range, upcoming: false, focus: '' })
    this.render()
  },
  select(e) {
    const { date, offset } = e.currentTarget.dataset
    const { range } = this.data
    const next = date || (offset ? (range === 1 ? month(this.data.date, Number(offset))
      : move(this.data.date, Number(offset) * range)) : day(Date.now()))
    if (next < '1971' || next > '2099-12-31') return
    this.setData({ date: next, range: date ? 1 : range, focus: '', upcoming: false })
    this.render()
  },
  toggle() { this.setData({ focus: '', upcoming: !this.data.upcoming }); this.render() },
  event(e) { return this.book.events.find(r => r.id === e.currentTarget.dataset.id) },
  edit(e) {
    if (!this.book || this.data.busy) return
    const event = this.event(e)
    const today = day(Date.now())
    const start = this.data.date === today ? Math.ceil((Date.now() + 60000) / 1800000) * 1800000 : stamp(this.data.date,'10:00')
    const row = event || { start, end: start + 1800000, name: '', location: '', attendees: '', notes: '', url: '', allDay: false }
    this.setData({
      editing: true, error: '', form: { ...row, startDate: day(row.start), startTime: clock(row.start),
        endDate: day(row.end - (row.allDay ? 1 : 0)), endTime: clock(row.end) }
    })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  field(e) {
    const key = e.currentTarget.dataset.key
    const value = e.detail.value
    const patch = { ['form.' + key]: value }
    if (key === 'allDay' && !value && this.data.form.startTime === this.data.form.endTime) {
      patch['form.startTime'] = '10:00'
      patch['form.endTime'] = '10:30'
    }
    if (key === 'startDate' && this.data.form.startDate === this.data.form.endDate) patch['form.endDate'] = value
    this.setData(patch)
  },
  cancel() { this.setData({ editing: false, error: '' }); return this.refresh() },
  save() {
    const form = this.data.form
    const start = stamp(form.startDate, form.allDay ? '00:00' : form.startTime)
    const end = form.allDay ? stamp(move(form.endDate, 1)) : stamp(form.endDate, form.endTime)
    return this.commit({ type: 'events', id: form.id || uid(), op: 'save', values: { ...form, start, end } }, () => {
      this.setData({ editing: false, focus: form.id || '', date: form.startDate, upcoming: false })
      notify('已保存到小程序日历')
    })
  },
  remove(e) {
    const { id } = this.event(e)
    confirmRemove('删除这次日程？', '保留会前准备记录。已添加的手机日历副本需在手机中管理。', () =>
      this.commit({ type: 'events', id, op: 'remove' }, () => notify('日程已删除')))
  },
  prepare(e) {
    const event = this.event(e)
    const known = this.cases.find(c => c.eventId === event.id)
    if (known) return wx.navigateTo({ url: '/pages/detail/index?id=' + known._id })
    const input = ['会前准备 · ' + event.name, describe(event), event.attendees, event.notes].filter(Boolean).join('\n')
    rescue({ input, goal: '明确会议目标', eventId: event.id })
  },
  phone(e) {
    const event = this.event(e)
    if (this.sending || !wx.addPhoneCalendar) return
    this.sending = true
    wx.addPhoneCalendar({
      title: event.name, startTime: Math.floor(event.start / 1000), endTime: String(Math.floor(event.end / 1000)),
      allDay: event.allDay, location: event.location, description: [event.notes, event.url].filter(Boolean).join('\n'),
      success: () => notify('已添加副本，后续修改不会同步'),
      fail: err => notify(/cancel/i.test(err.errMsg || '') ? '已取消，本地日程保留' : '未能添加，请检查日历权限'),
      complete: () => { this.sending = false }
    })
  },
  copy(e) { wx.setClipboardData({ data: this.event(e).url, fail: () => notify('复制失败') }) }
})
