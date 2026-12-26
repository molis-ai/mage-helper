const { kinds, fields } = require('../../lib/workspace')
const { lifecycle, uid, confirmRemove } = require('../../lib/records')
const { request, notify } = require('../../lib/store')
const { rescue } = require('../../lib/drafts')

const labels = {
  people: { name: '怎么称呼', role: '身份或分工', how: '怎么合作', cares: '现在关心什么', notes: '依据与备注' },
  projects: { name: '项目名', goal: '要达成的结果', risks: '风险', blockers: '卡点', decisions: '待决策' }
}
function formFields(type) {
  return Object.entries(labels[type]).map(([key, label]) => ({ key, label, limit: fields[type][key] }))
}
Page({
  ...lifecycle,
  data: {
    type: 'people', kind: '人物', term: '', caseId: '', caseTitle: '', candidate: '', selected: null,
    items: [], fields: [], editing: false, values: {}, related: [], peers: [], edges: [], graph: false,
    kinds, relation: null, loading: true, busy: false, error: ''
  },
  onLoad({ type, id, caseId } = {}) {
    this.selectedId = id
    this.setData({ caseId: caseId || '' })
    this.choose(type)
  },
  choose(type) {
    const projects = type === 'projects'
    type = projects ? 'projects' : 'people'
    this.setData({ type, kind: projects ? '项目' : '人物', fields: formFields(type), graph: false, term: '', relation: null })
  },
  tab(e) {
    this.choose(e.currentTarget.dataset.type)
    this.render()
  },
  search(e) { this.setData({ term: e.detail.value }); this.render() },
  clearSearch() { this.setData({ term: '' }); this.render() },
  graph() { this.setData({ graph: !this.data.graph, term: '' }); this.render() },
  render() {
    if (!this.book) return
    const { caseId, type, term } = this.data
    const current = this.cases.find(c => c._id === caseId)
    if (caseId && !current) return this.setData({ error: '事情已删除，请返回' })
    const hint = current && (type === 'people' ? current.person || current.personHint : current.project || current.projectHint)
    const all = this.book[type]
    const selected = all.find(row => row.id === this.selectedId)
    const query = term.trim().toLowerCase()
    const matches = row => Object.keys(labels[type]).some(key => row[key].toLowerCase().includes(query))
    const visible = all.filter(matches)
    const items = visible.map(row => ({
      id: row.id, name: row.name, description: row.role || row.goal || row.cares || row.risks || '',
      linked: !!caseId && row.caseIds.includes(caseId), count: row.caseIds.length,
      candidate: !!hint && row.name === hint
    })).sort((a,b) => Number(b.linked) - Number(a.linked) || Number(b.candidate) - Number(a.candidate))
    const names = new Map(this.book.people.map(p => [p.id, p.name]))
    const edges = this.book.relations.filter(r => selected ? r.from === selected.id || r.to === selected.id
      : visible.some(p => r.from === p.id || r.to === p.id)).map(r => ({ ...r, source: names.get(r.from), target: names.get(r.to) }))
    const peers = this.book.people.filter(p => !selected || p.id !== selected.id).map(p => ({ id: p.id, name: p.name }))
    const related = selected ? this.cases.filter(c => selected.caseIds.includes(c._id)) : []
    this.setData({
      items, selected: selected || null, related, openCount: related.filter(r => r.status !== 'closed').length,
      caseTitle: current ? current.title : '', candidate: hint && !all.some(row => row.name === hint) ? hint : '',
      edges, peers, relation: null, error: this.selectedId && !selected ? '该档案已删除' : ''
    })
  },
  async edit(e) {
    if (this.data.loading || this.data.busy) return
    const { type, selected, caseId } = this.data
    const values = {}
    for (const key of Object.keys(labels[type])) values[key] = selected ? selected[key] : ''
    let suggestion = ''
    if (caseId && !selected) {
      const current = this.cases.find(c => c._id === caseId)
      if (!current) return
      values.name = type === 'people' ? current.person || current.personHint || '' : current.project || current.projectHint || ''
      this.setData({ busy: true })
      try {
        const { item } = await request({ action: 'read', id: caseId })
        if (this.gone || this.data.type !== type) return
        if (type === 'people') {
          values.notes = [item.title, item.outcome, item.notes].filter(Boolean).join('\n').slice(0, 1000)
          if (item.review) values.how = item.review.used || ''
        } else {
          values.goal = item.goal || ''
          values.blockers = (item.unknown || '').slice(0, 800)
          values.decisions = (item.outcome || '').slice(0, 800)
        }
        suggestion = '已从这件事带入线索，改好再保存。'
      } catch (err) { return notify(err.message) }
      finally { if (!this.gone) this.setData({ busy: false }) }
    }
    this.setData({ editing: true, error: '', values, suggestion, relation: null })
    wx.pageScrollTo({ scrollTop: 0, duration: 0 })
  },
  cancel() { this.setData({ editing: false, relation: null, error: '' }) },
  field(e) { this.setData({ [e.currentTarget.dataset.key]: e.detail.value }) },
  save() {
    const { type, selected, values, caseId } = this.data
    const id = selected ? selected.id : uid()
    return this.commit({ type, id, op: 'save', values, ...(caseId ? { caseId } : {}) }, () => {
      this.setData({ editing: false, term: '' })
      notify(caseId ? '已保存并关联' : '已保存')
    })
  },
  remove() {
    const { type, selected, kind } = this.data
    confirmRemove('删除' + kind + '档案？', '一并移除关联关系。原事情和聊天会保留。', () =>
      this.commit({ op: 'remove', id: selected.id, type }, () => {
        this.selectedId = ''
        wx.navigateBack({ fail: () => this.render() })
      }))
  },
  link(e) {
    const { type, caseId } = this.data
    const id = e.currentTarget.dataset.id
    const row = this.book[type].find(r => r.id === id)
    const op = row.caseIds.includes(caseId) ? 'unlink' : 'link'
    return this.commit({ type, caseId, op, id }, () => notify(op === 'link' ? '已关联' : '已解除'))
  },
  use() {
    const { type, selected } = this.data
    rescue(type === 'people' ? { person: selected.name } : { project: selected.name })
  },
  editRelation(e) {
    const { selected, peers } = this.data
    if (!peers.length) return notify('请先添加另一位人物')
    const existing = this.book.relations.find(r => r.id === e.currentTarget.dataset.id)
    const relation = existing || { from: selected.id, to: peers[0].id, kind: kinds[0], note: '' }
    this.setData({ relation, peerNames: this.book.people.map(p => p.name),
      fromName: this.book.people.find(p => p.id === relation.from).name,
      toName: this.book.people.find(p => p.id === relation.to).name, error: '' })
  },
  chooseRelation(e) {
    const i = Number(e.detail.value)
    if (e.currentTarget.dataset.key === 'kind') this.setData({ 'relation.kind': kinds[i] })
    else {
      const key = e.currentTarget.dataset.key
      const person = this.book.people[i]
      this.setData({ ['relation.' + key]: person.id, [key + 'Name']: person.name })
    }
  },
  saveRelation() {
    const { relation } = this.data
    return this.commit({ op: 'save', id: relation.id || uid(), type: 'relations', values: relation }, () => notify('已记录关系'))
  },
  removeRelation(e) {
    const id = e.currentTarget.dataset.id
    confirmRemove('删除这条关系？', '两人的档案和事情都会保留。', () =>
      this.commit({ op: 'remove', id, type: 'relations' }, () => notify('已删除')))
  }
})
