const { notify } = require('./store')
module.exports = {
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
  toggleSection(e) {
    if (!this.data.preview || this.data.exporting) return
    const index = Number(e.currentTarget.dataset.index)
    const field = this.data.preview.fields[index]
    if (Number.isInteger(index) && field) this.setData({
      ['preview.fields[' + index + '].hidden']: !field.hidden, approved: false
    })
  },
  changeTier() {
    const { item, speech, preview, exporting } = this.data
    if (!preview || exporting || !item) return
    const { generic, sanitize } = require('./sanitize')
    const next = preview.generic ? sanitize(item, speech) : generic(item)
    this.cards = { ...this.cards, [preview.generic ? 'general' : 'personal']: preview }
    this.setData({ preview: this.cards[preview.generic ? 'personal' : 'general'] || next, approved: false })
  },
  approveCard() {
    if (this.data.preview && !this.data.exporting) this.setData({ approved: !this.data.approved })
  },
  async exportCard(e) {
    const { preview, approved, exporting } = this.data
    if (this.gone || this.hidden || this.data.busy || !preview || exporting || !approved) return
    const fields = preview.fields.filter(f => !f.hidden)
    const data = require('./sanitize').shareText(fields)
    if (!data) return notify('请保留至少一段内容')
    this.setData({ exporting: true })
    try {
      if (e.currentTarget.dataset.type === 'copy') {
        await wx.setClipboardData({ data })
        if (!this.gone && !this.hidden) notify('已抄走 ✓')
      } else if (e.currentTarget.dataset.type === 'preview') {
        const file = await require('./poster').renderPoster(this, fields)
        if (!this.hidden && !this.gone) await wx.previewImage({ urls: [file] })
      } else {
        await require('./poster').savePoster(this, fields)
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
}
