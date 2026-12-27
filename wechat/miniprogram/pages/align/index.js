const { request, notify, storageMode } = require('../../lib/store')
const { goalOptions, speakers } = require('../../lib/flow')
const { caseScene, plays, sceneFor } = require('../../lib/engine')
const { importChat } = require('../../lib/ocr')
const ideas = require('../../lib/ideas')

function oldFacts(item) {
  if (item.evidence) return item.evidence
  const evidence = []
  for (const [status, value] of [['已确认', item.facts], ['待确认', item.unknown]]) {
    for (let i = 0; value && i < value.length; i += 500) evidence.push({ status, text: value.slice(i, i + 500) })
  }
  return evidence
}
Page({
  data: {
    more: false, title: '', goal: '', input: '', evidence: [], materials: [], person: '', project: '', notes: '', idea: '',
    newText: '', newStatus: '已确认', material: '', busy: false, error: '', limited: false, pending: 0, loaded: false,
    speakers, speaker: speakers[0], manual: '', scene: '', goals: goalOptions, statuses: ['已确认', '推测', '待确认'], scenes: plays.map(p => p.label),
    references: ['不引用主意', ...ideas.map(i => i.title)]
  },
  onLoad({ id }) {
    this.id = id
    this.channel = this.getOpenerEventChannel()
    this.channel.on('case', ({ item, speech, knownTurns }) => {
      if (item._id !== this.id || this.gone) return
      this.version = item.version
      this.knownTurns = knownTurns
      this.speech = speech
      this.nextId = 0
      const evidence = oldFacts(item).map(f => ({ ...f, key: ++this.nextId }))
      const materials = (item.materials || []).map((text, i) => ({
        text, key: ++this.nextId, speaker: (item.speakers || [])[i] || speakers[0]
      }))
      const scene = caseScene(item)
      this.setData({
        more: !!(item.notes || (item.materials || []).length), loaded: true, limited: ['waiting', 'closed'].includes(item.status), cloud: storageMode() === 'cloud',
        input: item.input, manual: item.scene || '', title: item.title, goal: item.goal || '', evidence, materials,
        person: item.person || '', project: item.project || '', idea: item.idea || '', notes: item.notes || '',
        pending: evidence.filter(f => f.status === '待确认').length
      })
      if (scene) this.selectScene(scene)
    })
  },
  more() { this.setData({ more: !this.data.more }) },
  onUnload() { this.gone = true },
  field(e) {
    if (!this.data.busy) this.setData({ [e.currentTarget.dataset.key]: e.detail.value })
  },
  scene(e) {
    const play = plays[e.detail.value]
    if (!play || this.data.busy) return
    const previous = sceneFor(this.data.goal)
    this.setData({ manual: play.label, ...(previous && previous !== play ? { goal: '' } : {}) })
    this.selectScene(play)
  },
  source(e) {
    if (this.data.busy) return
    const speaker = speakers[e.detail.value]
    const i = e.currentTarget.dataset.index
    if (speaker && this.data.materials[i]) this.setData({ ['materials[' + i + '].speaker']: speaker })
  },
  selectScene(play) { this.setData({ scene: play.label, goals: [...play.options.map(o => o.goal), ...goalOptions] }) },
  chooseIdea(e) { this.setData({ idea: Number(e.detail.value) ? this.data.references[e.detail.value] : '' }) },
  select(e) {
    if (this.data.busy) return
    const { key, value } = e.currentTarget.dataset
    this.setData({ [key]: value })
  },
  updateEvidence(evidence) {
    this.setData({ evidence, pending: evidence.filter(f => f.status === '待确认').length })
  },
  status(e) {
    const at = e.currentTarget.dataset.index
    const evidence = this.data.evidence.slice()
    const fact = evidence[at]
    const status = this.data.statuses[e.detail.value]
    if (this.data.busy || !fact || !status) return
    if (status === '已确认' && (!fact.text.trim() || fact.question === fact.text.trim())) return notify('先回答问题，再标为已确认')
    evidence[at] = { ...fact, status }
    this.updateEvidence(evidence)
  },
  resolve(e) {
    const { index, unsure } = e.currentTarget.dataset
    const fact = this.data.evidence[index]
    if (!fact || this.data.busy) return
    if (unsure === 'yes') {
      const list = this.data.evidence.slice()
      list[index] = { ...fact, status: '推测', text: fact.text.trim() || fact.question }
      this.updateEvidence(list)
    } else this.status({ currentTarget: e.currentTarget, detail: { value: 0 } })
  },
  remove(e) {
    const { key, index } = e.currentTarget.dataset
    const next = this.data[key].filter((_, i) => i !== Number(index))
    if (key === 'evidence') this.updateEvidence(next)
    else this.setData({ materials: next })
  },
  addFact() {
    const { newText, newStatus, evidence } = this.data
    if (!newText.trim() || evidence.length >= 15) return notify('请填写事实，最多 15 条')
    this.updateEvidence([...evidence, { key: ++this.nextId, status: newStatus, text: newText.trim() }])
    this.setData({ newText: '' })
  },
  file() { require('../../lib/messages').importFile(this, 'material') },
  scan() { return importChat(this, 'material', 1500) },
  addMaterial() {
    const { material, materials, speaker } = this.data
    if (!material.trim() || materials.length >= 10) return notify('请填写材料，最多 10 份')
    this.setData({ materials: [...materials, { key: ++this.nextId, text: material.trim(), speaker }], material: '', speaker: speakers[0] })
  },
  async save(e) {
    if (!this.data.loaded || this.data.busy || this.gone) return
    if (this.data.newText.trim()) this.addFact()
    if (this.data.material.trim()) this.addMaterial()
    if (this.data.newText.trim() || this.data.material.trim()) return
    this.fileTask = null
    const { limited, title, goal, person, project, idea, notes, pending } = this.data
    const materials = this.data.materials.map(m => m.text)
    const roles = this.data.materials.map(m => m.speaker)
    const evidence = this.data.evidence.map(({ status, text, question }) => ({ status, text: text.trim() || (status === '待确认' && question) || '', ...(question ? { question } : {}) }))
    const action = limited ? 'notes' : e.currentTarget.dataset.action
    if (action === 'compose' && (!goal.trim() || pending)) return notify('请先选目标并核对待确认事实')
    const context = { notes, materials, speakers: roles }
    const form = limited ? context : { ...context, title, goal, person, project, idea, evidence, scene: this.data.manual, speech: this.speech || '' }
    this.setData({ busy: true, error: '' })
    try {
      const result = await request({ id: this.id, version: this.version, action, form, knownTurns: this.knownTurns })
      if (this.gone) return
      this.channel.emit('saved', result)
      wx.navigateBack({ fail: () => wx.redirectTo({ url: '/pages/detail/index?id=' + this.id }) })
    } catch (error) {
      if (!this.gone) this.setData({ busy: false, error: error.message })
    }
  }
})
