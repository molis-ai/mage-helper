// 离线草稿可跨启动恢复。云模式不把聊天草稿落到可能换账号的设备存储。
const key = id => 'mage.writing.v1.' + id
function recall(id) {
  const app = getApp()
  if (app.globalData.mode === 'cloud') return app.writing && app.writing[id]
  try { return wx.getStorageSync(key(id)) } catch (_) { return null }
}
function stash(id, value) {
  const app = getApp()
  if (app.globalData.mode === 'cloud') {
    if (!app.writing) app.writing = Object.create(null)
    app.writing[id] = value
    return
  }
  try { wx.setStorageSync(key(id), value) }
  catch (_) { wx.showToast({ title: '草稿未保存，请检查存储空间', icon: 'none' }) }
}
function discard(id) {
  const app = getApp()
  if (app.writing) delete app.writing[id]
  if (app.globalData.mode === 'local') {
    try { wx.removeStorageSync(key(id)) } catch (_) { /* 详情按版本校验 */ }
  }
}
function rescue(seed, success) {
  const app = getApp()
  const go = () => {
    app.rescueSeed = seed
    wx.switchTab({ url: '/pages/desk/index', success, fail() {
      if (app.rescueSeed === seed) app.rescueSeed = null
      wx.showToast({ title: '没能打开救个急', icon: 'none' })
    } })
  }
  const saved = recall('desk')
  if (saved && (seed.eventId || seed.replace || ['input','goal','person','project'].some(k => seed[k] && saved[k] && saved[k] !== seed[k]))) {
    return wx.showModal({ title: '救个急里还有草稿', content: seed.replace ? '将用这条新消息替换首页草稿，包括材料和已选目标。' : seed.eventId ? '开始会前准备将替换当前草稿，包括人物和项目。' : '要用这次的内容替换相应的字段吗？', confirmText: '替换', success: r => { if (r.confirm) go() } })
  }
  go()
}
module.exports = { recall, stash, discard, rescue }
