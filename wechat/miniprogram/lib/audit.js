// 仅记录来自本机的调用类别、时间与请求结果，不写入业务数据或原始错误。
const key = 'mage.requests.v1'
const names = { create: '拆局', confirm: '确认目标', compose: '重新出方案', ai: '换个思路',
  reply: '跟进回复', ask: '追问', revise: '改写', chatVision: '识别截图' }
function read() {
  const rows = wx.getStorageSync(key)
  return Array.isArray(rows) ? rows : []
}
function record(action, status) {
  if (!names[action]) return
  try {
    const rows = read()
    wx.setStorageSync(key, [{ action: names[action], at: Date.now(), status }, ...rows.slice(0, 39)])
  } catch (_) { getApp().auditFailed = true }
}
function clear() {
  wx.removeStorageSync(key)
  getApp().auditFailed = false
}
module.exports = { read, record, clear }
