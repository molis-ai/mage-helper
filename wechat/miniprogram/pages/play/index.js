const { plays, restyle, tones } = require('../../lib/engine')
const { notify } = require('../../lib/store')
const { rescue } = require('../../lib/drafts')
Page({
  ...require('../../lib/share-editor'),
  data: { play: null, pick: 0, speech: '', tones, preview: null, approved: false, exporting: false },
  onLoad({ s, o }) {
    this.index = /^[0-5]$/.test(s) ? Number(s) : 0
    const play = plays[this.index]
    this.edits = play.options.map(option => option.speech)
    const pick = o === '1' ? 1 : 0
    this.setData({ play, pick, speech: this.edits[pick] })
  },
  onHide() { this.hidden = true },
  onShow() { this.hidden = false },
  onUnload() { this.gone = true },
  select(e) { this.choose(Number(e.currentTarget.dataset.index)) },
  choose(pick) {
    if (pick === 0 || pick === 1) this.setData({ pick, speech: this.edits[pick] })
  },
  start(e) { this.touch = e.touches[0] },
  end(e) {
    if (!this.touch) return
    const point = e.changedTouches[0]
    const dx = point.clientX - this.touch.clientX
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(point.clientY - this.touch.clientY) * 2) this.choose(dx < 0 ? 1 : 0)
    this.touch = null
  },
  edit(e) { this.update(e.detail.value) },
  update(speech) {
    this.edits[this.data.pick] = speech
    this.setData({ speech })
  },
  reset() { this.update(this.data.play.options[this.data.pick].speech) },
  style(e) {
    const next = restyle(this.data.speech, e.currentTarget.dataset.tone)
    if (next === this.data.speech) return notify('已改过或暂无短版，请直接编辑')
    this.update(next)
  },
  copy() {
    const data = this.data.speech.trim()
    if (!data) return notify('请先写好回复')
    wx.setClipboardData({ data, success: () => notify('已复制这句'), fail: () => notify('复制失败，请长按文字') })
  },
  use() { rescue({ scene: this.data.play.label, goal: this.data.play.options[this.data.pick].goal }) },
  makeCard() {
    const { play, speech } = this.data
    const fields = require('../../lib/sanitize').sanitize({ input: play.quote, advice: { judge: play.judge, caution: play.step } }, speech)
    this.setData({ preview: fields, approved: false })
  },
  onShareAppMessage() {
    const { play, pick } = this.data
    return { title: '「' + play.quote + '」怎么回？', path: '/pages/play/index?s=' + this.index + '&o=' + pick, imageUrl: '/assets/wink.jpg' }
  }
})
