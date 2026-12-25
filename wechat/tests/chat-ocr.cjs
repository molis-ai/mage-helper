const assert = require('node:assert/strict')
const { chatRows, selectRows, formatRows } = require('../miniprogram/lib/chat-layout')
const vision = require('../miniprogram/lib/vision')
function line(subtext, left, top, right, h = .02) {
  return { text: '整图文本不应重复', subtext, box: [
    { x: left, y: top }, { x: right, y: top }, { x: right, y: top + h }, { x: left, y: top + h }
  ] }
}
const anchors = [
  { text: '整图文本不应重复' },
  line('9:41', .055, .012, .14),
  line('李经理', .41, .07, .59),
  line('昨天 20:15', .38, .15, .62),
  line('周五可以上线吗？', .18, .21, .61),
  line('我可以先发演示版，正式上线', .26, .3, .82),
  line('要等联调。', .26, .331, .46),
  line('行', .18, .45, .24),
  line('几点？', .18, .527, .34),
  line('按住 说话', .32, .96, .56)
]
const frame = { width: 400, height: 840, data: new Uint8ClampedArray(400 * 840 * 4) }
for (let y = 239; y < 302; y++) for (let x = 98; x < 340; x++) {
  frame.data.set([120, 215, 90, 255], (400 * y + x) * 4)
}
const expected = [
  { text: '周五可以上线吗？', role: 'peer' },
  { text: '我可以先发演示版，正式上线要等联调。', role: 'me' },
  { text: '行', role: 'peer' },
  { text: '几点？', role: 'peer' }
]
assert.deepEqual(chatRows(anchors.slice().reverse(), frame), expected)
assert.equal(formatRows(selectRows(expected, true), true), '行\n几点？')
assert.equal(formatRows(selectRows(expected, false), false),
  '对方：周五可以上线吗？\n我：我可以先发演示版，正式上线要等联调。\n对方：行\n对方：几点？')
assert.deepEqual(chatRows([{ text: '10:23\n甲\n乙' }], frame), [{ text: '甲', role: '' }, { text: '乙', role: '' }])
assert.equal(chatRows([line('绿色长句', .18, .31, .8)], frame)[0].role, 'me')
assert.equal(chatRows([line('未知', .34, .65, .65)], frame)[0].role, '')
assert.deepEqual(chatRows([line('带像素坐标', 72, 200, 175, 18)], frame), [{ text: '带像素坐标', role: 'peer' }])
assert.equal(formatRows(selectRows([{ text: '我说的', role: 'me' }], true), true), '')
assert.deepEqual(chatRows([], frame), [])
assert.deepEqual(chatRows([line('开会', .4, .622, .49), line('下午三点', .18, .625, .39)], frame),
  [{ text: '下午三点开会', role: 'peer' }])
// 模拟深色单聊里的图片卡片和绿色小按钮，避免把图片内部文字当作右侧消息。
const embedded = { ...frame, data: frame.data.slice() }
for (let y = 85; y < 166; y++) for (let x = 170; x < 345; x++) {
  const button = x > 210 && x < 285 && y < 130
  embedded.data.set(button ? [35, 205, 70, 255] : [56, 51, 52, 255], (400 * y + x) * 4)
}
const mixed = [line('按钮', .56, .12, .66), line('图片内容', .51, .16, .74),
  line('本周交付', .52, .31, .81), line('可以', .15, .52, .34)]
assert.deepEqual(chatRows(mixed, embedded), [{ text: '本周交付', role: 'me' }, { text: '可以', role: 'peer' }])
let definition, result, navigated = 0, destroys = 0, callbacks
global.Page = value => { definition = value }
global.wx = {
  getDeviceInfo: () => ({ platform: 'ios' }),
  cloud: new Proxy({}, { get() { throw new Error('unexpected access to cloud') } }),
  chooseMedia: async opts => {
    assert.deepEqual(opts.sourceType, ['album'])
    assert.equal(opts.count, 1)
    return { tempFiles: [{ tempFilePath: 'wxfile://sample', size: 4 * 1024 * 1024 }] }
  },
  createVKSession(opts) {
    assert.equal(opts.track.OCR.mode, 2)
    assert(opts.gl)
    callbacks = {}
    return {
      start(cb) { cb(null) }, stop() {}, destroy() { destroys++ },
      on(name, cb) { callbacks[name] = cb },
      off(name) { delete callbacks[name] },
      runOCR({ frameBuffer, width, height }) {
        assert.equal(frameBuffer.byteLength, 4 * width * height)
        assert.equal(width, 400)
        callbacks.updateAnchors(anchors)
      }
    }
  },
  navigateBack() { navigated++ }, showToast() {}
}
require('../miniprogram/pages/chat-import/index')
function open(mode) {
  const page = {
    ...definition, data: structuredClone(definition.data),
    setData(patch) {
      for (const [key, value] of Object.entries(patch)) {
        const m = key.match(/^rows\[(\d+)\]\.text$/)
        if (m) this.data.rows[m[1]].text = value
        else this.data[key] = value
      }
    },
    createSelectorQuery() {
      return {
        select() { return this }, node() { return this },
        exec(cb) {
          cb([{ node: { getContext: () => ({}) } }, { node: {
            createImage: () => ({ width: 400, height: 840, set src(v) { this.onload() } }),
            getContext: () => ({ drawImage() {}, getImageData: () => frame })
          } }])
        }
      }
    },
    getOpenerEventChannel: () => ({ emit(name, value) { assert.equal(name, 'confirmed'); result = value } })
  }
  page.onLoad({ mode })
  return page
}
const event = (index, role, value) => ({ currentTarget: { dataset: { id: index, role } }, detail: { value } })
const released = () => new Promise(resolve => setTimeout(resolve, 5))
async function test() {
  const review = open('input')
  review.updateRows(selectRows(expected, false))
  review.edit(event(1,'','改过的内容'))
  review.toggle(event(2))
  review.removeRow(event(0))
  review.removeRow(event(0))
  review.edit(event(0,'','迟到的输入'))
  assert.deepEqual(review.data.rows.map(r=>r.id),[1,2,3])
  assert.equal(review.data.rows[0].text,'改过的内容')
  assert.equal(review.data.selected,2)
  assert.equal(review.data.size,'我：改过的内容\n对方：几点？'.length)
  review.removeRow(event(2))
  assert.equal(review.data.selected,2)
  review.undoRemove()
  assert.equal(review.data.rows[1].selected,false)
  assert.equal(review.data.canUndo,false)
  review.setRole(event(3,'me'))
  assert.equal(review.data.rows[2].role,'me')
  for (const id of [2,1,3]) review.removeRow(event(id))
  assert.equal(review.data.size,0)
  assert.equal(review.data.rows.length,0)
  review.confirm()
  assert.equal(navigated,0)
  review.undoRemove()
  assert.equal(review.data.rows[0].text,'几点？')
  const replies = open('reply')
  replies.updateRows(selectRows(expected,true))
  replies.removeRow(event(2))
  replies.removeRow(event(1))
  assert.equal(formatRows(replies.data.rows,true),'几点？')
  console.log('PASS: delete/undo, preserved edits, stale events, skipped rows, empty review, replies')
  const page = open('reply')
  await page.onReady()
  assert.equal(page.data.engine, 'local')
  assert.equal(page.data.selected, 2, page.data.error)
  await released()
  assert.equal(destroys, 1)
  assert.equal(result, undefined)
  page.toggle(event(2))
  page.edit(event(3, '', '几点开会？'))
  page.confirm()
  page.confirm()
  assert.equal(result, '几点开会？')
  assert.equal(navigated, 1)
  const desk = open('input')
  await desk.choose()
  desk.setRole(event(0, 'me'))
  desk.toggle(event(1))
  desk.setData({ remaining: 3 })
  desk.confirm()
  assert.equal(navigated, 1)
  desk.setData({ remaining: 1500 })
  desk.confirm()
  assert.equal(result, '我：周五可以上线吗？\n对方：行\n对方：几点？')
  const original = wx.chooseMedia
  wx.chooseMedia = async () => { throw { errMsg: 'chooseMedia:fail cancel' } }
  const canceled = open('input')
  await canceled.onReady()
  assert(!canceled.data.busy && !canceled.data.error && !canceled.data.rows.length)
  wx.chooseMedia = original
  const create = wx.createVKSession
  wx.createVKSession = opts => ({ ...create(opts), start(cb) { cb(2000002) } })
  await canceled.choose()
  assert.equal(canceled.data.error, vision.unsupported)
  wx.createVKSession = opts => ({ ...create(opts), runOCR() {} })
  const pending = canceled.choose()
  for (let i = 0; i < 60 && canceled.data.stage !== '正在识别聊天文字…'; i++) await released()
  assert.equal(canceled.data.stage, '正在识别聊天文字…')
  const late = callbacks.updateAnchors
  canceled.onUnload()
  late(anchors)
  await pending
  await released()
  assert.equal(destroys, 4)
  assert.equal(canceled.data.rows.length, 0)
  wx.createVKSession = opts => ({ ...create(opts), runOCR() { callbacks.updateAnchors([]) } })
  const empty = open('input')
  await empty.choose()
  assert.match(empty.data.error, /没找到聊天文字/)
  assert.equal(empty.data.busy, false)
  await released()
  assert.equal(destroys, 5)
  // 所有等待都应有终点，包括原生接口沉默、后台恢复和会话销毁报错。
  async function waitStage(page, stage) {
    for (let i = 0; i < 80 && !page.data.stage.includes(stage); i++) await released()
    assert(page.data.stage.includes(stage), page.data.stage)
  }
  const now = Date.now
  async function expire(page, promise) {
    const later = now() + 13000
    Date.now = () => later
    try { page.onShow() } finally { Date.now = now }
    await promise
    assert.equal(page.data.busy, false)
    assert.equal(page.data.canRetry, true)
    assert.match(page.data.error, /超时/)
    await released()
  }
  const stuck = open('input')
  wx.createVKSession = opts => ({ ...create(opts), start() {} })
  const starting = stuck.choose()
  await waitStage(stuck, '识别聊天文字')
  await expire(stuck, starting)
  wx.createVKSession = opts => ({ ...create(opts), runOCR() {} })
  const silent = stuck.retry()
  await waitStage(stuck, '识别聊天文字')
  const stale = callbacks.updateAnchors
  await expire(stuck, silent)
  const stopTask = stuck.retry()
  await waitStage(stuck, '识别聊天文字')
  stuck.stop()
  await stopTask
  assert(!stuck.data.busy && stuck.data.canRetry)
  await released()
  wx.chooseMedia = () => { throw Error('retry should reuse the previous path') }
  wx.createVKSession = create
  const recovered = stuck.retry()
  stale([{ text: '迟到的结果' }])
  await recovered
  assert.equal(stuck.data.rows.length, 4)
  assert(!stuck.data.error && !stuck.data.canRetry)
  wx.chooseMedia = original
  const cleanup = open('input')
  const baseQuery = cleanup.createSelectorQuery()
  cleanup.createSelectorQuery = () => ({
    ...baseQuery, exec(cb) {
      baseQuery.exec(nodes => {
        Object.defineProperty(nodes[1].node, 'height', { set(n) { if (n === 1) throw Error('canvas disposed') } })
        cb(nodes)
      })
    }
  })
  wx.createVKSession = opts => ({ ...create(opts), destroy() { throw Error('disposed') } })
  await cleanup.choose()
  await released()
  assert.equal(cleanup.data.busy, false)
  assert.equal(cleanup.data.rows.length, 4)
  const drive = open('input')
  wx.createVKSession = opts => ({
    ...create(opts), runOCR() {},
    requestAnimationFrame(fn) { return setTimeout(fn, 1) },
    getVKFrame() { callbacks.updateAnchors({ anchors }) }
  })
  await drive.choose()
  assert.equal(drive.data.rows.length, 4)
  console.log('PASS: startup and recognition timeouts, cancellation, retry, stale callbacks, cleanup failure, frame delivery')
  global.getApp = () => ({globalData: {mode:'cloud'}})
  wx.createVKSession = create
  let uploads = 0, picks = 0, failUpload = false
  wx.chooseMedia = opts => { picks++; return original(opts) }
  const uploader = require('../miniprogram/lib/cloud-ocr')
  const recognize = uploader.recognize
  uploader.recognize = async (pg, path) => {
    assert.equal(path, 'wxfile://sample')
    uploads++
    if (failUpload) throw Error('cloud.callFunction:fail private-info')
    return [{role:'peer',text:'云端结果'}]
  }
  const primary = open('input')
  await primary.chooseLocal()
  assert.equal(picks, 0)
  await primary.onReady()
  assert.equal(primary.data.engine, 'cloud')
  assert.equal(primary.data.rows[0].text, '云端结果')
  assert.equal(uploads, 1)
  assert.equal(picks, 1)

  async function fallback() {
    const pg = open('input')
    const previous = picks
    failUpload = true
    await pg.onReady()
    assert(pg.data.error && pg.data.canRetry)
    assert.equal(pg.data.engine, 'cloud')
    failUpload = false
    await pg.chooseLocal()
    assert.equal(picks, previous + 1)
    assert.equal(pg.data.engine, 'local')
    return pg
  }
  const local = await fallback()
  assert.equal(local.data.rows.length, 4)
  local.switchToCloud()
  assert.equal(local.data.confirmMode, 'cloud')
  assert.equal(local.confirmPath, 'wxfile://sample')
  local.hideConfirm()
  await local.confirmReplace()
  assert.equal(local.data.engine, 'local')
  assert.equal(local.data.confirmMode, '')
  local.switchToCloud()
  local.beforeSheetLeave()
  assert.equal(local.data.confirmMode, '')
  local.switchToCloud()
  local.onHide()
  assert(!local.confirmPath && !local.data.confirmMode)
  await local.confirmReplace()
  local.onShow()
  local.switchToCloud()
  local.path = 'wxfile://changed'
  await local.confirmReplace()
  assert(!local.confirmPath && !local.data.confirmMode)
  local.switchToCloud()
  local.onUnload()
  await local.confirmReplace()
  assert(!local.confirmPath && !local.data.confirmMode)
  assert.equal(uploads, 2)

  wx.createVKSession = opts => ({ ...create(opts), start(cb) { cb(2000002) } })
  const failed = await fallback()
  assert(failed.data.canRetry && failed.data.error)
  await failed.switchToCloud()
  assert.equal(failed.data.confirmMode, '')
  assert.equal(uploads, 4)
  assert.equal(failed.data.engine, 'cloud')
  assert.equal(failed.data.rows[0].text, '云端结果')

  wx.createVKSession = create
  const edited = await fallback()
  edited.edit(event(1, '', '保留手改'))
  edited.removeRow(event(0))
  const beforeSwitch = structuredClone(edited.data.rows)
  edited.switchToCloud()
  assert.equal(edited.data.confirmMode,'cloud')
  assert.equal(uploads, 5)
  failUpload = true
  await edited.confirmReplace()
  assert.equal(edited.data.error, '识别没成功，请重试或粘贴聊天文字。')
  assert.deepEqual(edited.data.rows, beforeSwitch)
  assert(edited.data.canUndo)
  edited.retry()
  assert.equal(edited.data.confirmMode, 'retry')
  edited.hideConfirm()
  assert.deepEqual(edited.data.rows, beforeSwitch)
  assert.equal(uploads, 6)
  edited.undoRemove()
  assert.equal(edited.data.rows[1].text, '保留手改')
  for (const row of edited.data.rows) edited.removeRow(event(row.id))
  assert(edited.data.canUndo && !edited.data.rows.length)
  edited.retry()
  assert.equal(edited.data.confirmMode, 'retry')
  failUpload = false
  await Promise.all([edited.confirmReplace(),edited.confirmReplace()])
  assert.equal(uploads, 7)
  assert.equal(edited.data.rows[0].text, '云端结果')
  assert(!edited.data.canUndo && !edited.data.confirmMode)
  wx.getDeviceInfo = () => ({ platform: 'devtools' })
  let opened = 0
  wx.chooseMedia = async () => { opened++; throw { errMsg: 'chooseMedia:fail cancel' } }
  const cloudSimulator = open('input')
  await cloudSimulator.onReady()
  assert.equal(opened, 1)
  assert.equal(uploads, 7)
  assert.equal(cloudSimulator.data.engine, 'cloud')
  assert.equal(cloudSimulator.data.busy, false)
  assert.equal(cloudSimulator.data.error, '')
  wx.chooseMedia = original
  uploader.recognize = recognize
  wx.getDeviceInfo = () => { throw Error('unsupported') }
  assert.equal(vision.available(), false)
  delete global.getApp
  console.log('PASS: automatic picker, fallback, replace sheet, cancel, stale paths and unload')
  wx.getDeviceInfo = () => ({ platform: 'devtools' })
  const simulator = open('input')
  simulator.onReady()
  assert.equal(simulator.data.error, vision.unsupported)
  console.log('PASS: VisionKit mock, geometry, colors, multi-line, roles, edits, consent, limits, cancel, teardown')
}
test().catch(error => { console.error(error); process.exitCode = 1 })
