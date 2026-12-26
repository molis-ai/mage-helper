// 每个拥有者一个带版本的资料簿。服务端只接受单项操作，绝不接收客户端提供的整本资料。
const kinds = ['汇报', '平级', '下属', '客户', '合作', '其他']
const invalid = '请检查填写内容或长度'
const stale = '资料已变化，请刷新后再操作'
const fields = {
  people: { name: 40, role: 80, how: 600, cares: 600, notes: 1000 },
  projects: { name: 60, goal: 300, risks: 800, blockers: 800, decisions: 800 },
  events: { name: 80, location: 200, url: 400, attendees: 300, notes: 1000 },
  relations: { from: 64, to: 64, kind: 12, note: 200 }
}
function empty() { return { version: 0, people: [], projects: [], events: [], relations: [] } }
function validate(book, type, values, id) {
  const clean = {}
  for (const key of Object.keys(fields[type])) {
    const value = values[key] == null ? '' : values[key]
    if (typeof value !== 'string' || value.length > fields[type][key]) throw Error(invalid)
    clean[key] = value.trim()
  }
  if (type === 'relations') {
    const { from, to, kind } = clean
    if (from === to || !kinds.includes(kind) || ![from, to].every(x => book.people.some(p => p.id === x))) throw Error(invalid)
    if (book.relations.some(r => r.id !== id && r.from === from && r.to === to && r.kind === kind)) throw Error('已记录这条关系')
  } else if (!clean.name) throw Error('请填写名称')
  if (type === 'events') {
    const { start, end } = values
    if (![start, end].every(n => Number.isSafeInteger(n) && n > 0 && n < 4102444800000) || start >= end) throw Error('请检查日程起止时间')
    Object.assign(clean, { start, end, allDay: values.allDay === true })
  }
  return clean
}
function update(book, version, form, now = Date.now()) {
  if (version !== book.version) throw Error(stale)
  const { type, op, id, caseId, values } = form
  if (!Object.prototype.hasOwnProperty.call(fields, type) || typeof id !== 'string' || !/^[a-z0-9_-]{6,64}$/i.test(id)) throw Error(invalid)
  const rows = book[type]
  const current = rows.find(row => row.id === id)
  const canLink = type === 'people' || type === 'projects'
  if (caseId != null && (!canLink || typeof caseId !== 'string' || !/^[a-z0-9_-]{1,64}$/i.test(caseId))) throw Error(invalid)
  const next = { ...book, version: version + 1 }
  if (!current && op !== 'save') throw Error(stale)
  if (op === 'remove') {
    next[type] = rows.filter(row => row.id !== id)
    if (type === 'people') next.relations = book.relations.filter(r => r.from !== id && r.to !== id)
  } else {
    let row
    if (op === 'save') {
      row = { ...validate(book, type, values, id), id, updated: now }
      if (canLink) row.caseIds = current ? current.caseIds : []
    } else if ((op === 'link' || op === 'unlink') && caseId) row = { ...current, updated: now }
    else throw Error(invalid)
    if (caseId) {
      const ids = row.caseIds.filter(x => x !== caseId)
      row.caseIds = op === 'unlink' ? ids : [caseId, ...ids]
    }
    next[type] = [row, ...rows.filter(r => r.id !== id)]
  }
  if (JSON.stringify(next).length > 180000) throw Error('资料空间已满，请先整理旧记录')
  return next
}
function detach(book, id) {
  if (!book) return
  let changed = false
  const next = { ...book }
  for (const type of ['people', 'projects']) {
    next[type] = book[type].map(row => {
      if (!row.caseIds.includes(id)) return row
      changed = true
      return { ...row, caseIds: row.caseIds.filter(x => x !== id) }
    })
  }
  if (changed) return { ...next, version: book.version + 1 }
}
module.exports = { empty, update, detach, kinds, fields }
