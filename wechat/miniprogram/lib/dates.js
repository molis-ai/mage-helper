const two = n => String(n).padStart(2, '0')
function day(time) {
  const date = new Date(time)
  return [date.getFullYear(), two(date.getMonth() + 1), two(date.getDate())].join('-')
}
function clock(time) {
  const date = new Date(time)
  return two(date.getHours()) + ':' + two(date.getMinutes())
}
function stamp(value, time = '00:00') {
  const [year, month, date] = value.split('-').map(Number)
  const [h, m] = time.split(':').map(Number)
  return new Date(year, month - 1, date, h, m).getTime()
}
function move(value, days) {
  const date = new Date(stamp(value))
  date.setDate(date.getDate() + days)
  return day(date)
}
function month(value, offset) {
  const date = new Date(stamp(value))
  return day(new Date(date.getFullYear(), date.getMonth() + offset, 1))
}
function marked(events, date) {
  const start = stamp(date)
  const end = stamp(move(date, 1))
  return events.some(e => e.start < end && e.end > start)
}
function calendar(value, events) {
  const first = month(value, 0)
  const slots = []
  let date = move(first, -((new Date(stamp(first)).getDay() + 6) % 7))
  const today = day(Date.now())
  const end = month(value, 1)
  while (date < end || slots.length % 7) {
    slots.push({ date, n: Number(date.slice(-2)), other: date < first || date >= end, today: date === today,
      marked: marked(events, date) })
    date = move(date, 1)
  }
  return slots
}
function describe(event) {
  const start = day(event.start)
  const end = day(event.end - (event.allDay ? 1 : 0))
  return start.slice(5) + (event.allDay ? ' 全天' : ' ' + clock(event.start)) +
    (start === end && event.allDay ? '' : ' – ' + (end === start ? '' : end.slice(5) + ' ') + (event.allDay ? '' : clock(event.end)))
}
function waitingAge(row, now = Date.now()) {
  if (row.status !== 'waiting') return ''
  const hours = Math.floor((now - (row.sentAt || row.updated)) / 3600000)
  if (!Number.isFinite(hours)) return '等回复'
  if (hours < 1) return '刚发出'
  if (hours < 48) return '已等 ' + hours + ' 小时'
  return '已等约 ' + Math.floor(hours / 24) + ' 天'
}
module.exports = { calendar, marked, move, month, day, clock, stamp, describe, waitingAge }
