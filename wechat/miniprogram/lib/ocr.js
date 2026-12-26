const { notify } = require('./store')

// 截图和临时路径留在识别页，父页面只接收用户主动确认的文字。
function importChat(page, key, limit) {
  if (page.gone || page.data.busy || page.openingChat) return
  const remaining = limit - page.data[key].length - (page.data[key] ? 1 : 0)
  if (remaining <= 0) return notify('输入已满，请先精简内容')
  page.openingChat = true
  wx.navigateTo({
    url: '/pages/chat-import/index?mode=' + key + '&remaining=' + remaining,
    events: {
      confirmed(text) {
        if (page.gone || typeof text !== 'string' || !text.trim()) return
        const current = page.data[key]
        const value = (current ? current + '\n' : '') + text
        if (value.length > limit) return notify('输入框空间不足，原文已保留')
        if (key === 'input') page.setInput(value)
        else if (key === 'chat') page.setChat(value)
        else page.setData({ [key]: value })
      }
    },
    fail: () => notify('打开识图页失败，请返回后重试'),
    complete: () => { page.openingChat = false }
  })
}
function available() {
  try {
    const device = wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()
    return !!device.platform && device.platform !== 'devtools' &&
      typeof wx.createVKSession === 'function' && typeof wx.chooseMedia === 'function'
  } catch (_) { return false }
}

module.exports = { importChat, available }
