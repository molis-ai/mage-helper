// 首页独占微信全局录音器。停止事件到达前不复用它，防止上一次录音写进新草稿。
const { notify } = require('./store')
const messages = {
  DENIED: '当前账号还未开通语音输入',
  DISABLED: '语音暂不可用，请直接输入',
  LIMIT: '说得太频繁了，请稍后再试',
  EMPTY: '没听清，请靠近麦克风再说一次',
  AUDIO: '录音无效，请重试',
  QUOTA: '本月语音额度已用完，请用键盘输入'
}
const options = { duration: 30000, sampleRate: 16000, numberOfChannels: 1, encodeBitRate: 48000, format: 'mp3' }
const initial = { voiceState: '', voiceCancel: false, voiceSeconds: 0, voiceCountdown: 0 }
let recorder, recording

function clearFile(path) {
  if (!path) return
  try { wx.getFileSystemManager().unlink({ filePath: path, fail() {} }) } catch (_) {}
}

function active(s) {
  return s.page.voiceSession === s && !s.page.hidden && !s.page.gone
}

function finish(s, message) {
  clearTimeout(s.timer)
  if (s.page.voiceSession !== s) return
  s.page.voiceSession = null
  if (!s.page.gone && s.page.data.voiceState) s.page.setData(initial)
  if (message && !s.page.gone && !s.page.hidden) notify(message)
}

function expire(s, ms, fn) {
  clearTimeout(s.timer)
  s.timer = setTimeout(fn, ms)
}

function service(data) {
  getApp().connect()
  return wx.cloud.callFunction({ name: 'mageSpeech', data }).then(r => r.result)
}

async function transcribe(s, path) {
  const page = s.page
  page.setData({ voiceState: 'sending' })
  expire(s, 18000, () => finish(s, '语音识别超时，请重试'))
  try {
    const audio = await new Promise((resolve, reject) => {
      wx.getFileSystemManager().readFile({
        filePath: path, encoding: 'base64',
        success: r => resolve(r.data), fail: reject
      })
    }).finally(() => clearFile(path))
    if (!active(s)) return
    if (!audio || audio.length > 560000) return finish(s, '录音过长，请分段说')
    // 首次上传前先确认白名单，权限弹窗和录音均不等待网络。
    if (!page.speechAvailable) {
      const check = await service({ action: 'check' })
      if (!active(s)) return
      if (!check?.ok) return finish(s, messages[check?.code] || '语音暂不可用')
      page.speechAvailable = true
    }
    const result = await service({ action: 'transcribe', consent: true, audio })
    if (!active(s)) return
    if (!result?.ok) return finish(s, messages[result?.code] || '识别失败，请重试或用键盘输入')
    const text = typeof result.text === 'string' && result.text.trim()
    if (!text) return finish(s, messages.EMPTY)
    const before = page.data.input
    const next = before + (before && !before.endsWith('\n') ? '\n' : '') + text
    if (next.length > 1500) return finish(s, '超过 1500 字，原文已保留，请分段说')
    page.setInput(next)
    finish(s)
  } catch (_) {
    if (active(s)) finish(s, '识别失败，请重试或用键盘输入')
  }
}

function stop(s, discard, message) {
  if (discard) s.discard = true
  if (s.discard) finish(s, message)
  if (recording !== s || s.stopping) return
  s.stopping = true
  if (active(s)) s.page.setData({ voiceState: 'stopping' })
  clearTimeout(s.timer)
  s.drain = setTimeout(() => {
    if (recording !== s) return
    recording = null
    finish(s, '录音中断，请重试')
  }, 4000)
  try { recorder.stop() } catch (_) {
    clearTimeout(s.drain)
    if (recording === s) recording = null
    finish(s, '录音中断，请重试')
  }
}

// 按录音开始时间校准，页面繁忙时跳到当前秒，避免累计计时偏差。
function updateClock(s) {
  if (!active(s) || recording !== s || s.stopping) return
  const elapsed = Math.max(0, Date.now() - s.started)
  if (elapsed >= options.duration) return stop(s, s.discard)
  const seconds = Math.floor(elapsed / 1000)
  const remaining = options.duration / 1000 - seconds
  s.page.setData(remaining <= 5 ? { voiceCountdown: remaining } : { voiceSeconds: seconds })
  expire(s, 1000 - elapsed % 1000, () => updateClock(s))
}

function manager() {
  if (recorder) return recorder
  const m = wx.getRecorderManager()
  m.onStart(() => {
    const s = recording
    if (!s || !active(s) || s.stopping) {
      try { m.stop() } catch (_) {}
      return
    }
    s.started = Date.now()
    s.page.setData({ voiceState: 'recording' })
    expire(s, 1000, () => updateClock(s))
  })
  m.onStop(({ tempFilePath, duration } = {}) => {
    const s = recording
    recording = null
    if (s) { clearTimeout(s.drain); clearTimeout(s.timer) }
    if (!s || !active(s) || s.discard) {
      clearFile(tempFilePath)
      if (s) finish(s)
      return
    }
    const elapsed = duration || (s.started ? Date.now() - s.started : 0)
    if (!s.started || !tempFilePath || elapsed < 500) {
      clearFile(tempFilePath)
      return finish(s, '请按住说话，松开后转文字')
    }
    if (!s.stopping && elapsed < options.duration - 1000) {
      clearFile(tempFilePath)
      return finish(s, '录音已中断，请重试')
    }
    transcribe(s, tempFilePath)
  })
  m.onError(() => {
    const s = recording
    recording = null
    if (s) {
      clearTimeout(s.drain)
      finish(s, '暂时无法录音，请重试')
      if (!s.page.hidden && !s.page.gone) refreshPermission(s.page)
    }
  })
  if (m.onInterruptionBegin) m.onInterruptionBegin(() => {
    if (recording) stop(recording, true, '录音已中断')
  })
  recorder = m
  return m
}

// 只读授权状态。每次回到首页重新确认，避免重复提示或沿用已撤销的权限。
function refreshPermission(page) {
  page.voiceReady = false
  page.voiceDenied = false
  const probe = page.voiceProbe = {}
  const current = () => page.voiceProbe === probe && !page.hidden && !page.gone
  if (!wx.getSetting) return
  wx.getSetting({ success: ({ authSetting }) => {
    if (!current()) return
    const record = authSetting?.['scope.record']
    page.voiceDenied = record === false
    if (record !== true) return
    if (!wx.getPrivacySetting) {
      page.voiceReady = !wx.requirePrivacyAuthorize
      return
    }
    wx.getPrivacySetting({ success: ({ needAuthorization }) => {
      if (current()) page.voiceReady = needAuthorization === false
    } })
  } })
}

// 授权手势不启动录音。弹窗消失后，下一次按住才收音。
function requestPermission(page) {
  const s = page.voiceSession = { page }
  expire(s, 60000, () => finish(s))
  const allowed = () => {
    if (!active(s)) return
    page.voiceDenied = false
    page.voiceReady = true
    finish(s)
  }
  const denied = () => {
    if (!active(s)) return
    finish(s)
    // 拒绝后尊重本次选择。仅在下次主动点击时打开设置。
    refreshPermission(page)
  }
  const authorize = () => {
    if (!active(s)) return
    wx.authorize({ scope: 'scope.record', success: allowed, fail: denied })
  }
  if (wx.requirePrivacyAuthorize) {
    wx.requirePrivacyAuthorize({ success: authorize, fail: () => finish(s) })
  } else authorize()
}

function systemMicDenied() {
  try { return wx.getAppAuthorizeSetting?.().microphoneAuthorized === 'denied' }
  catch (_) { return false }
}

// 仅消费本次按下时确定的目标。拒绝权限弹窗不会紧接着跳转到设置。
function tap(page) {
  const target = page.voiceTarget
  page.voiceTarget = null
  if (!target || page.hidden || page.gone || page.data.busy || page.voiceSession) return
  if (target === 'system') {
    const fail = () => notify('请在手机设置中允许微信使用麦克风')
    if (!wx.openAppAuthorizeSetting) return fail()
    return wx.openAppAuthorizeSetting({ fail })
  }
  wx.openSetting({
    success: () => {
      if (!page.hidden && !page.gone && !page.voiceSession) refreshPermission(page)
    },
    fail: () => notify('请在小程序设置中允许使用麦克风')
  })
}

function start(page, event) {
  page.voiceTarget = null
  if (page.data.busy || page.hidden || page.gone || page.openingChat || page.voiceSession) return
  if (page.data.mode !== 'cloud' || !wx.getRecorderManager) return notify('当前环境不支持语音输入')
  if (page.data.input.length >= 1499) return notify('输入已满，请先精简内容')
  if (page.data.voiceState) return
  page.voiceProbe = null
  if (page.voiceDenied) {
    page.voiceTarget = 'mini'
    return
  }
  if (!page.voiceReady) return requestPermission(page)
  if (systemMicDenied()) {
    page.voiceTarget = 'system'
    return
  }
  if (recording) return notify('上次录音正在结束，请稍候')
  page.pasteToken = null
  const s = page.voiceSession = { page, y: event.touches[0].clientY }
  page.setData({ ...initial, voiceState: 'starting' })
  expire(s, 5000, () => stop(s, true, '麦克风启动超时'))
  try {
    const m = manager()
    recording = s
    m.start({ ...options })
  } catch (_) {
    recording = null
    finish(s, '无法启动麦克风，请重试')
  }
}

function move(page, event) {
  const s = page.voiceSession
  if (!s || s !== recording || s.stopping || !event.touches.length) return
  const discard = s.y - event.touches[0].clientY >= 45
  if (discard !== !!s.discard) {
    s.discard = discard
    page.setData({ voiceCancel: discard })
  }
}

function release(page) {
  const s = page.voiceSession
  if (s && s === recording && !s.stopping) stop(s, !s.started || s.discard, !s.started ? '请按住说话' : '')
}

function cancel(page) {
  page.voiceTarget = null
  const s = page.voiceSession
  if (s) {
    if (s === recording && !s.stopping) stop(s, true)
    else { s.discard = true; finish(s) }
  } else if (page.data.voiceState && !page.gone) page.setData(initial)
}

module.exports = { initial, refreshPermission, tap, start, move, release, cancel }
