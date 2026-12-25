const { selectRows, formatRows } = require('../../lib/chat-layout')
const { notify, storageMode } = require('../../lib/store')

Page({
  data: {
    cloud: false, localSupported: false, engine: 'local', reply: false, busy: false, supported: true, stage: '', error: '', elapsed: 0, canRetry: false,
    confirmMode: '', restoringSheet: false, pickerClosed: false,
    canUndo: false, rows: [], selected: 0, unknown: 0, size: 0, remaining: 1500
  },
  onLoad(options) {
    const reply = options.mode === 'reply'
    const limit = reply ? 1200 : 1500
    const remaining = Math.min(limit, Math.max(0, parseInt(options.remaining, 10) || limit))
    const cloud = typeof getApp === 'function' && storageMode() === 'cloud'
    this.vision = require('../../lib/vision')
    const localSupported = this.vision.available()
    const engine = cloud ? 'cloud' : 'local'
    this.setData({ cloud, localSupported, engine, reply, remaining, supported: cloud || localSupported })
  },
  onReady() {
    if (this.data.supported) return this.choose()
    this.setData({ error: this.vision.unsupported })
  },
  onShow() {
    // 从后台切回时立刻检查截止时间，即使微信暂停了页面计时器。
    if (this.checkOCR) this.checkOCR()
  },
  onHide() {
    this.hideConfirm()
  },
  onUnload() {
    this.hideConfirm()
    this.gone = true
    this.operation = null
    if (this.abortOCR) this.abortOCR()
    this.path = this.retryPath = this.removed = null
  },
  choose() {
    // 备用方式只针对上次失败的图片。重新选图恢复默认方式。
    return this.readImage(null, this.data.cloud ? 'cloud' : 'local')
  },
  chooseLocal() {
    const { engine, localSupported, canRetry, rows, canUndo } = this.data
    if (engine !== 'cloud' || !localSupported || !canRetry || !this.retryPath || rows.length || canUndo) return
    return this.readImage(this.retryPath, 'local')
  },
  switchToCloud() {
    if (!this.data.cloud || this.data.engine !== 'local') return
    return this.requestReplace('cloud', this.retryPath || this.path)
  },
  retry() {
    return this.requestReplace('retry', this.retryPath)
  },
  requestReplace(mode, path) {
    if (!path || this.gone || this.sent || this.data.busy || this.data.confirmMode) return
    if (!this.data.rows.length && !this.data.canUndo) {
      return this.readImage(path, mode === 'cloud' ? 'cloud' : this.data.engine)
    }
    this.confirmPath = path
    this.setData({ confirmMode: mode })
  },
  hideConfirm() {
    this.confirmPath = null
    if (this.data.confirmMode || this.data.restoringSheet) {
      this.setData({ confirmMode: '', restoringSheet: false })
    }
  },
  confirmReplace() {
    const { confirmMode, busy, restoringSheet, engine } = this.data
    const path = this.confirmPath
    if (this.gone || this.sent || busy || restoringSheet || !confirmMode) return
    this.hideConfirm()
    if (!path || path !== (this.retryPath || this.path)) return
    if (confirmMode === 'retry' && path !== this.retryPath) return
    return this.readImage(path, confirmMode === 'cloud' ? 'cloud' : engine)
  },
  beforeSheetLeave() {
    if (this.gone || this.data.restoringSheet || !this.data.confirmMode) return
    if (this.data.busy) return this.setData({ restoringSheet: true })
    this.hideConfirm()
  },
  restoreOpenSheet() {
    if (!this.gone && this.data.restoringSheet) this.setData({ restoringSheet: false })
  },
  stop() {
    if (this.abortOCR) return this.abortOCR()
    // 相册返回前没有识别任务可终止。先使选图失效，不依赖导航或卸载时机。
    if (!this.operation) return
    this.operation = null
    this.setData({ busy: false, stage: '', canRetry: !!this.retryPath, pickerClosed: true })
  },
  async readImage(path, engine = this.data.engine) {
    if (this.data.busy || this.data.confirmMode || this.gone || this.sent || !this.data.supported) return
    const upload = engine === 'cloud'
    if (upload && (!this.data.cloud || storageMode() !== 'cloud')) return
    const operation = this.operation = {}
    const active = () => !this.gone && this.operation === operation
    this.setData({ busy: true, stage: path ? '正在重试…' : '请选择一张微信单聊截图', elapsed: 0, error: '' })
    try {
      if (!path) {
        const options = { count: 1, sourceType: ['album'], sizeType: ['original'] }
        const { tempFiles } = typeof wx.chooseMedia === 'function'
          ? await wx.chooseMedia({ ...options, mediaType: ['image'] })
          : await wx.chooseImage(options)
        if (!active() || !tempFiles || !tempFiles.length) return
        const file = tempFiles[0]
        // 选择新图后不再允许确认旧结果，取消相册则保留原有编辑。
        this.path = this.retryPath = this.removed = null
        this.updateRows([])
        if (file.size > 12 * 1024 * 1024) {
          this.setData({ error: '截图过大，请裁剪后重试。' })
          return
        }
        path = file.tempFilePath || file.path
        if (!path) throw new Error()
      }
      this.setData({ engine })
      this.retryPath = path
      if (upload && storageMode() !== 'cloud') return
      const rows = await (upload ? require('../../lib/cloud-ocr') : this.vision).recognize(this, path)
      if (!active()) return
      this.retryPath = null
      this.path = path
      this.removed = null
      this.updateRows(selectRows(rows, this.data.reply))
    } catch (err) {
      if (!active() || /cancel/i.test(err && (err.errMsg || err.message) || '')) return
      const hint = err && err.isOcrHint ? err.message : '识别没成功，请重试或粘贴聊天文字。'
      this.setData({ error: path ? hint : '未能选择截图，请检查相册权限或返回粘贴文字。' })
    } finally {
      if (active()) {
        this.operation = null
        this.setData({ busy: false, stage: '', canRetry: !!this.retryPath, pickerClosed: true })
      }
    }
  },
  previewImage() {
    if (this.path) wx.previewImage({ urls: [this.path] })
  },
  updateRows(rows, field) {
    const size = formatRows(rows, this.data.reply).length
    const selected = rows.filter(r => r.selected && r.text.trim()).length
    const unknown = rows.filter(r => !r.role).length
    const patch = { size, selected, unknown, canUndo: !!this.removed }
    // 编辑时只同步当前文本，避免重建整列输入框导致键盘跳动。
    if (field !== undefined) patch['rows[' + field + '].text'] = rows[field].text
    else patch.rows = rows
    this.setData(patch)
  },
  // 删除后数组下标会变化。按稳定的行 ID 找目标，避免迟到的输入或重复点击改到下一条。
  rowIndex(e) {
    const id = Number(e.currentTarget.dataset.id)
    return this.data.rows.findIndex(row => row.id === id)
  },
  removeRow(e) {
    const index = this.rowIndex(e)
    if (index < 0 || this.data.busy || this.sent) return
    const rows = this.data.rows.slice()
    const [row] = rows.splice(index, 1)
    this.removed = { index, row }
    this.updateRows(rows)
  },
  undoRemove() {
    if (!this.removed || this.data.busy || this.sent) return
    const rows = this.data.rows.slice()
    rows.splice(this.removed.index, 0, this.removed.row)
    this.removed = null
    this.updateRows(rows)
  },
  edit(e) {
    const i = this.rowIndex(e)
    if (i < 0) return
    const rows = this.data.rows.slice()
    rows[i] = { ...rows[i], text: e.detail.value }
    this.updateRows(rows, i)
  },
  setRole(e) {
    const index = this.rowIndex(e)
    if (index < 0) return
    const { role } = e.currentTarget.dataset
    if (role !== 'peer' && role !== 'me') return
    const rows = this.data.rows.slice()
    rows[index] = { ...rows[index], role, selected: !this.data.reply || role === 'peer' }
    this.updateRows(rows)
  },
  toggle(e) {
    const index = this.rowIndex(e)
    if (index < 0) return
    const rows = this.data.rows.slice()
    const row = rows[index]
    if (!row.role) return notify('先点「我」或「对方」标记发言人')
    if (this.data.reply && row.role !== 'peer') return notify('回复只带入对方说的话')
    rows[index] = { ...row, selected: !row.selected }
    this.updateRows(rows)
  },
  confirm() {
    if (this.data.busy || this.data.confirmMode || this.sent || this.gone) return
    const text = formatRows(this.data.rows, this.data.reply)
    if (!text || text.length > this.data.remaining) return
    const channel = this.getOpenerEventChannel()
    if (!channel || !channel.emit) return notify('请从输入框旁的识图入口打开')
    this.sent = true
    channel.emit('confirmed', text)
    wx.navigateBack()
  },
  back() {
    this.stop()
    wx.navigateBack()
  }
})
