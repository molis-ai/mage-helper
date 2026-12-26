const { env } = require('./env')
App({
  globalData: { mode: env ? 'cloud' : 'local' },
  onHide() {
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
