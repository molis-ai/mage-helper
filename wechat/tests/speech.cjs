const assert = require('node:assert/strict')
const speech = require('../miniprogram/lib/speech')
const markup = require('node:fs').readFileSync(require.resolve('../miniprogram/pages/desk/index.wxml'), 'utf8')
assert.doesNotMatch(markup, /开启语音|腾讯云|voiceState === 'intro'|正在检查语音权限|允许使用麦克风后|去设置|speech-actions|voiceState === 'settings'/)
assert.match(markup, /bindtap="voiceTap"/)
let permissionCalls = 0, checks = 0, settings = 0, systemSettings = 0
let micPermission = 'authorized'
const tick = () => new Promise(resolve => setImmediate(resolve))
let page, toast, starts = 0, stops = 0, uploads = 0, files = 0
let allowed = true, access = true, transcript = { ok: true, text: '下午开会。' }
const mic = {
  onStart(fn) { this.started = fn },
  onStop(fn) { this.stopped = fn },
  onError(fn) { this.error = fn },
  onInterruptionBegin(fn) { this.interrupt = fn },
  start(opts) {
    assert.deepEqual(opts, { duration:30000, sampleRate:16000, numberOfChannels:1, encodeBitRate:48000, format:'mp3' })
    starts++
  },
  stop() { stops++ }
}
global.wx = {
  showToast({ title }) { toast = title },
  getRecorderManager: () => mic,
  requirePrivacyAuthorize: opts => opts.success(),
  getSetting: opts => opts.success({ authSetting: { 'scope.record': allowed } }),
  getPrivacySetting: opts => opts.success({ needAuthorization: false }),
  authorize(opts) {
    permissionCalls++
    assert.equal(opts.scope, 'scope.record')
    if (allowed) opts.success()
    else opts.fail()
  },
  openSetting(opts) {
    settings++
    opts.success({ authSetting: { 'scope.record': allowed } })
  },
  getAppAuthorizeSetting: () => ({ microphoneAuthorized: micPermission }),
  openAppAuthorizeSetting() { systemSettings++ },
  getFileSystemManager: () => ({
    readFile(opts) { assert.equal(opts.encoding,'base64'); opts.success({data:'audio'}) },
    unlink() { files++ }
  }),
  cloud: {
    async callFunction({ name, data }) {
      assert.equal(name, 'mageSpeech')
      if (data.action === 'check') {
        checks++
        return { result: access ? {ok:true} : {ok:false,code:'DENIED'} }
      }
      uploads++
      assert.deepEqual(data, {action:'transcribe', audio:'audio', consent:true})
      return { result: await transcript }
    }
  }
}
const app = { globalData: { mode: 'cloud' }, connect() {} }
global.getApp = () => app
global.Page = obj => { page = { ...obj, setData(patch) { Object.assign(this.data,patch) } } }
require('../miniprogram/pages/desk/index.js')
const touch = y => ({touches:[{clientY:y}]})
const start = () => page.voiceStart(touch(200))
const record = () => { start(); mic.started(); assert.equal(page.data.voiceState,'recording') }
const end = async (duration = 1000) => {
  page.voiceEnd()
  mic.stopped({tempFilePath:'tmp.mp3', duration})
  await tick()
}

async function run() {
  page.setInput('已有背景')
  page.data.mode = 'local'
  start()
  assert.equal(page.data.voiceState,'')
  page.data.mode = 'cloud'
  const privacy = wx.requirePrivacyAuthorize
  wx.requirePrivacyAuthorize = opts => opts.fail()
  start()
  assert.equal(permissionCalls,0)
  assert.equal(page.voiceSession,null)
  let delayed
  wx.requirePrivacyAuthorize = opts => { delayed = opts.success }
  start()
  page.onHide()
  delayed()
  page.hidden = false
  assert.equal(permissionCalls,0)
  wx.requirePrivacyAuthorize = privacy
  start()
  page.voiceEnd()
  assert.equal(permissionCalls,1)
  assert.equal(page.data.voiceState,'')
  assert(page.voiceReady)
  assert.equal(starts,0)
  assert.equal(checks,0)
  // 已授权的用户重新进首页时，第一次按住即可录音。
  speech.refreshPermission(page)
  assert(page.voiceReady)
  // 首次拒绝不追弹设置，不显示卡片。用户主动再点才打开设置。
  allowed = false
  page.voiceReady = false
  start()
  page.voiceEnd()
  page.voiceTap()
  assert.equal(permissionCalls,2)
  assert.equal(settings,0)
  assert.equal(page.data.voiceState,'')
  assert(page.voiceDenied)
  speech.refreshPermission(page)
  assert(!page.voiceReady)
  start()
  page.voiceInterrupted()
  page.voiceTap()
  assert.equal(settings,0)
  start()
  page.voiceEnd()
  page.voiceTap()
  assert.equal(settings,1)
  assert.equal(page.data.voiceState,'')
  assert(!page.voiceReady)
  start()
  allowed = true
  page.voiceEnd()
  page.voiceTap()
  assert.equal(settings,2)
  assert(page.voiceReady)
  micPermission = 'denied'
  start()
  page.voiceEnd()
  page.voiceTap()
  assert.equal(systemSettings,1)
  assert.equal(settings,2)
  assert.equal(page.data.voiceState,'')
  micPermission = 'authorized'
  assert.equal(starts,0)
  assert.equal(checks,0)
  start()
  page.voiceEnd()
  mic.started()
  mic.stopped({tempFilePath:'short.mp3',duration:1200})
  assert.equal(uploads,0)
  record()
  page.voiceMove(touch(135))
  assert(page.data.voiceCancel)
  await end()
  record()
  page.voiceInterrupted()
  await end()
  record()
  mic.interrupt()
  await end()
  record()
  page.onHide()
  await end()
  page.hidden = false
  record()
  await end(200)
  assert.equal(uploads,0)
  assert.equal(files,6)
  assert.equal(stops,7)
  assert.equal(checks,0)
  access = false
  record()
  await end()
  assert.match(toast,/未开通/)
  assert.equal(checks,1)
  assert.equal(uploads,0)
  assert.equal(page.data.input,'已有背景')
  access = true
  const { mock } = require('node:test')
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 100000 })
  try {
    record()
    for (let t = 1; t <= 24; t++) {
      mock.timers.tick(1000)
      assert.equal(page.data.voiceSeconds,t)
      assert.equal(page.data.voiceCountdown,0)
    }
    for (let t = 5; t >= 1; t--) {
      mock.timers.tick(1000)
      assert.equal(page.data.voiceCountdown,t)
      assert.equal(page.data.voiceState,'recording')
    }
    page.voiceMove(touch(110))
    mock.timers.tick(1000)
    assert.equal(page.data.voiceState,'')
    assert.equal(page.data.voiceCountdown,0)
    mic.stopped({tempFilePath:'cancel-on-timeout.mp3',duration:30000})
    assert.equal(uploads,0)
    record()
    assert.equal(page.data.voiceSeconds,0)
    assert.equal(page.data.voiceCountdown,0)
    mock.timers.tick(30000)
    assert.equal(page.data.voiceState,'stopping')
    page.voiceEnd()
    mic.stopped({tempFilePath:'timeout.mp3',duration:30000})
    await tick()
    assert.equal(uploads,1)
    assert.equal(page.data.inputText,'已有背景\n下午开会。')
  } finally {
    mock.timers.reset()
  }
  page.setInput('已有背景')
  uploads = 0
  record()
  page.voiceMove(touch(110))
  mic.stopped({tempFilePath:'discard-at-limit.mp3',duration:30000})
  assert.equal(page.data.voiceState,'')
  assert.equal(uploads,0)
  record()
  page.voiceMove(touch(100))
  page.voiceMove(touch(190))
  assert(!page.data.voiceCancel)
  page.clearInput()
  page.pasteInput()
  page.scanChat()
  page.file()
  page.attachReply({currentTarget:{dataset:{id:'mock'}}})
  await page.saveDraft()
  await page.create()
  assert.equal(page.data.input,'已有背景')
  await end()
  assert.equal(page.data.inputText,'已有背景\n下午开会。')
  assert.equal(page.data.inputLen,page.data.input.length)
  assert.equal(uploads,1)
  assert.equal(checks,2)
  assert.equal(permissionCalls,2)
  record()
  mic.stopped({tempFilePath:'automatic.mp3',duration:30000})
  await tick()
  assert.equal(page.data.inputText,'已有背景\n下午开会。\n下午开会。')
  assert.equal(page.data.voiceState,'')
  page.setInput('已有背景\n下午开会。')
  for (const cancel of ['dismissVoice','onHide']) {
    let resolve
    transcript = new Promise(r => { resolve = r })
    record()
    await end()
    assert.equal(page.data.voiceState,'sending')
    page[cancel]()
    page.hidden = false
    resolve({ok:true,text:'迟到的内容'})
    await tick()
    assert.equal(page.data.inputText,'已有背景\n下午开会。')
  }
  page.setInput('已有背景')
  page.setChat('单独的聊天')
  transcript = {ok:true,text:'老板临时让我加班'}
  record()
  await end()
  assert.equal(page.data.scene,'临时加活')
  assert(page.data.quickGoals.length > 0)
  page.onHide()
  assert.equal(app.writing.desk.input,page.data.input)
  assert.equal(app.writing.desk.chat,'单独的聊天')
  page.hidden = false
  page.setInput('')
  page.onLoad()
  assert.match(page.data.inputText,/老板临时让我加班$/)
  assert.equal(page.data.scene,'临时加活')
  transcript = {ok:false,code:'QUOTA'}
  record()
  await end()
  assert.match(toast,/额度/)
  transcript = {ok:true,text:'太长了。'}
  page.setInput('a'.repeat(1498))
  record()
  await end()
  assert.equal(page.data.input.length,1498)
  assert.match(toast,/1500/)
  page.setInput('原文')
  const original = global.setTimeout
  let timeout
  global.setTimeout = (fn, ms) => {
    if (ms === 18000) timeout = fn
    return original(fn,ms)
  }
  transcript = new Promise(()=>{})
  record()
  await end()
  timeout()
  global.setTimeout = original
  assert.match(toast,/超时/)
  assert.equal(page.data.voiceState,'')
  record()
  allowed = false
  mic.error()
  assert(!page.voiceReady)
  assert.equal(page.data.input,'原文')
  console.log('PASS: 30s auto-stop, 5s countdown, native permission, prior denial, system settings, cancellation, interruption, append, limits, timeout and stale responses')
}
run().catch(error => { console.error(error); process.exit(1) })
