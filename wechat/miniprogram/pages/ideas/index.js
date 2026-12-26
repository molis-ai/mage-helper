const ideas = require('../../lib/ideas').map(({ prefill, ...row }) => row)
const { notify } = require('../../lib/store')

const FAV_KEY = 'mage.demo.idea.favs.v1'
const WHO_OPTIONS = ['', '老板', '同事', '下属', '跨团队', '客户']
const WHAT_OPTIONS = ['', '汇报', '推动', '拒绝', '决策', '留痕', '开会', '处理冲突']
const SIT_OPTIONS = ['', '时间不够', '目标不清', '被质疑', '被甩锅', '推不动', '情绪上头', '不知道怎么说']

function readFavIds() {
  try {
    const raw = wx.getStorageSync(FAV_KEY)
    return Array.isArray(raw) ? raw.filter(x => typeof x === 'string') : []
  } catch (_) {
    return []
  }
}

function toFavMap(ids) {
  const map = {}
  for (const id of ids) map[id] = true
  return map
}

Page({
  data: {
    items: ideas,
    totalCount: ideas.length,
    expanded: '',
    term: '',
    who: '',
    what: '',
    situation: '',
    favOnly: false,
    showFilters: false,
    whoOptions: WHO_OPTIONS,
    whatOptions: WHAT_OPTIONS,
    sitOptions: SIT_OPTIONS,
    favIds: [],
    favMap: {},
    favCount: 0
  },
  onLoad({ idea } = {}) {
    if (ideas.some(row => row.id === idea)) this.setData({ expanded: idea })
  },
  onReady() {
    if (this.data.expanded) wx.pageScrollTo({ selector: '#' + this.data.expanded, duration: 0 })
  },
  onShareAppMessage({ target } = {}) {
    const id = target ? target.dataset.id : this.data.expanded
    const idea = ideas.find(row => row.id === id)
    return {
      title: idea ? idea.title + ' · 马哥的馊主意' : '马哥的职场主意库',
      path: '/pages/ideas/index' + (idea ? '?idea=' + encodeURIComponent(idea.id) : ''),
      imageUrl: '/assets/mage.jpg'
    }
  },
  onShow() {
    const favIds = readFavIds()
    const app = getApp()
    if (app.openIdea) {
      const id = app.openIdea
      app.openIdea = null
      this.applyFilter({ term: '', who: '', what: '', situation: '', favOnly: false, expanded: id, favIds, favMap: toFavMap(favIds), favCount: favIds.length })
      wx.nextTick(() => wx.pageScrollTo({ selector: '#' + id, duration: 180 }))
      return
    }
    if (favIds.length === this.data.favIds.length && favIds.every((id, i) => id === this.data.favIds[i])) return
    this.applyFilter({ favIds, favMap: toFavMap(favIds), favCount: favIds.length })
  },
  onUnload() { clearTimeout(this.searchTimer) },
  applyFilter(patch = {}) {
    clearTimeout(this.searchTimer)
    const { term, who, what, situation, favOnly, favMap } = { ...this.data, ...patch }
    const q = term.trim().toLowerCase()
    const items = ideas.filter(i => {
      if (favOnly && !favMap[i.id]) return false
      if (who && !(i.who || []).includes(who)) return false
      if (what && !(i.what || []).includes(what)) return false
      if (situation && !(i.situation || []).includes(situation)) return false
      if (!q) return true
      return [i.title, i.scene, i.signal || '', i.body, ...i.who, ...i.what, ...i.situation]
        .join(' ')
        .toLowerCase()
        .includes(q)
    })
    this.setData({ ...patch, items })
  },
  search(e) {
    clearTimeout(this.searchTimer)
    this.setData({ term: e.detail.value })
    this.searchTimer = setTimeout(() => this.applyFilter(), 150)
  },
  clearSearch() {
    this.applyFilter({ term: '' })
  },
  pickWho(e) {
    const val = e.currentTarget.dataset.value || ''
    this.applyFilter({ who: this.data.who === val ? '' : val })
  },
  pickWhat(e) {
    const val = e.currentTarget.dataset.value || ''
    this.applyFilter({ what: this.data.what === val ? '' : val })
  },
  pickSituation(e) {
    const val = e.currentTarget.dataset.value || ''
    this.applyFilter({ situation: this.data.situation === val ? '' : val })
  },
  toggleFavOnly() {
    this.applyFilter({ favOnly: !this.data.favOnly })
  },
  toggleMoreFilters() {
    this.setData({ showFilters: !this.data.showFilters })
  },
  resetFilters() {
    this.applyFilter({ term: '', who: '', what: '', situation: '', favOnly: false })
  },
  toggleFav(e) {
    const id = e.currentTarget.dataset.id
    const current = this.data.favIds || []
    const exists = current.includes(id)
    const next = exists ? current.filter(x => x !== id) : [id, ...current]
    try { wx.setStorageSync(FAV_KEY, next) } catch (_) { return notify('收藏保存失败，请重试') }
    this.applyFilter({ favIds: next, favMap: toFavMap(next), favCount: next.length })
    notify(exists ? '已取消收藏' : '已收藏到主意库')
  },
  expand(e) {
    const id = e.currentTarget.dataset.id
    this.setData({ expanded: id === this.data.expanded ? '' : id })
  },
  use(e) {
    const idea = ideas.find(i => i.id === e.currentTarget.dataset.id)
    if (!idea) return
    const app = getApp()
    const previous = app.selectedIdea
    app.selectedIdea = idea.title
    wx.switchTab({
      url: '/pages/desk/index',
      success: () => notify('已带入参考主意'),
      fail: () => {
        if (app.selectedIdea === idea.title) app.selectedIdea = previous
        notify('没能返回首页，请再试一次')
      }
    })
  }
})
