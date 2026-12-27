const { storageMode, notify, displayDate, request } = require('../../lib/store')
const { legacy, importLegacy, shareBackup } = require('../../lib/archive')
const audit = require('../../lib/audit')
const { env } = require('../../env')
Page({
  data: { cloud: false, configured: !!env, count: 0, hasText: false, logs: [], busy: false, info: '', showLogs: false },
  onShow() {
    this.hidden = false
    try {
      const { threads, input } = legacy()
      this.setData({ cloud: storageMode() === 'cloud', count: threads.length, hasText: !!input, auditFailed: !!getApp().auditFailed,
        logs: audit.read().map(row => ({ ...row, date: displayDate(row.at) })) })
    } catch (_) { notify('读取本机设置失败') }
  },
  onHide() {
    this.hidden = true
    this.exportTask = null
  },
  onUnload() { this.gone = true },
  async check() {
    if (this.data.busy || !this.data.cloud) return
    this.setData({ busy: true })
    try {
      const result = await request({ action: 'modelStatus' })
      if (!this.gone) this.setData({ modelStatus: result.ai ? '已开通 · ' + result.model : '当前账号尚未开通智能建议' })
    } catch (error) { if (!this.gone) this.setData({ modelStatus: error.message }) }
    finally { if (!this.gone) this.setData({ busy: false }) }
  },
  switchMode() {
    const app = getApp()
    if (!env || this.data.busy) return
    const local = this.data.cloud
    wx.showModal({
      title: local ? '切到本机模板？' : '启用云端服务？',
      content: '保存的两组记录彼此独立。切换会关闭当前页面，未保存的编辑可能丢失。' +
        (local ? '本机模式只在当前设备读写。' : '新提交的事项将保存到云端，智能建议和截图识别由 DeepSeek 处理。'),
      confirmText: '切换',
      success: r => {
        if (!r.confirm || this.gone || this.data.busy) return
        if (app.caseWrites || app.bookWrites) return notify('正在保存，请稍后再试')
        try { wx.setStorageSync('mage.local-only', local) }
        catch (_) { return notify('无法保存，未切换') }
        this.setData({ busy: true })
        const old = storageMode()
        app.globalData.mode = local ? 'local' : 'cloud'
        app.preferenceError = false
        app.caseRevision = {}
        app.caseList = app.newCase = app.rescueSeed = app.consumedReply = app.consumedToday = null
        app.waitingOnly = app.selectedIdea = app.openIdea = app.writing = null
        wx.reLaunch({ url: '/pages/desk/index', fail: () => {
          app.globalData.mode = old
          try { wx.setStorageSync('mage.local-only', !local) } catch (_) { app.preferenceError = true }
          this.setData({ busy: false })
          notify('切换失败，请重新打开')
        } })
      }
    })
  },
  toggleLogs() { this.setData({ showLogs: !this.data.showLogs }) },
  clearLogs() {
    wx.showModal({ title: '清空本机调用记录？', content: '不影响事情、偏好或服务端额度。', success: r => {
      if (!r.confirm || this.gone) return
      try { audit.clear(); this.setData({ logs: [], auditFailed: false }) } catch (_) { notify('清空失败') }
    } })
  },
  migrate() {
    if (this.data.busy || this.data.cloud) return
    wx.showModal({ title: '导入旧版跟进记录？', content: '仅处理同一小程序在本机的记录，按编号跳过重复项，保留旧数据。', confirmText: '导入', success: r => {
      if (!r.confirm || this.gone) return
      try {
        const { added, skipped } = importLegacy()
        this.setData({ info: '新增 ' + added + ' 件，格式异常跳过 ' + skipped + ' 件。旧数据已保留。' })
      } catch (_) { notify('导入失败，请检查存储空间') }
    } })
  },
  exportData() {
    if (this.data.busy) return
    wx.showModal({ title: '导出未加密的私密记录？', content: '文件含全部已保存的原话、聊天、档案、日程和偏好。请只选择自己信任的位置。', confirmText: '继续选择', success: async r => {
      if (!r.confirm || this.gone || this.hidden || this.data.busy) return
      this.setData({ busy: true })
      try { await shareBackup(this) }
      catch (_) { if (!this.gone && this.exportTask) notify('导出未完成，原记录已保留') }
      finally { if (!this.gone) this.setData({ busy: false }) }
    } })
  },
  copy(e) {
    const data = e.currentTarget.dataset.value
    wx.setClipboardData({ data, success: () => notify('已复制'), fail: () => notify('复制失败') })
  }
})
