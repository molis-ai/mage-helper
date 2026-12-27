const { env } = require('./env')
App({
  globalData: { mode: env ? 'cloud' : 'local' },
  onLaunch() {
    if (!env) return
    try {
      if (wx.getStorageSync('mage.local-only') === true) this.globalData.mode = 'local'
    } catch (_) {
      // 无法读取用户选择时，避免在不知情下启用外部服务。
      this.globalData.mode = 'local'
      this.preferenceError = true
    }
  },
  onHide() {
    // 单独打开人物或项目时，档案请求没有关联的事情列表。
    this.bookRevision = {}
    this.caseList = null
    this.newCase = null
  },
  connect() {
    if (this.connected) return
    if (!wx.cloud) throw new Error('当前环境没有云开发能力')
    wx.cloud.init(env ? { env } : {})
    this.connected = true
  }
})
