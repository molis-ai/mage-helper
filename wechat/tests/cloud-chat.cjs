const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { chatRows, formatRows, selectRows } = require('../miniprogram/lib/chat-layout')
const { recognizeChat } = require('../cloudfunctions/mageChatOcr/chat-ocr')
const { isNotice } = require('../cloudfunctions/mageChatOcr/chat-noise')
const base64 = name => fs.readFileSync(path.join(__dirname,'fixtures',name)).toString('base64')

async function crops() {
  const {createRequire} = require('node:module')
  const {PNG} = createRequire(require.resolve('../cloudfunctions/mageChatOcr/chat-ocr'))('pngjs')
  const original = PNG.sync.read(Buffer.from(base64('light.png'),'base64'))
  const crop = (x,y,width,height,offset=0) => {
    const frame = new PNG({width:width+offset, height})
    frame.data.fill(235)
    PNG.bitblt(original,frame,x,y,width,height,offset,0)
    return PNG.sync.write(frame).toString('base64')
  }
  const tests = [
    [crop(168,275,630,116), 'peer','明天10:30开会'],
    [crop(282,1010,630,116), 'me','好的'],
    [crop(150,245,700,170,1450), 'peer','明天10:30开会'],
    [crop(150,610,700,270), 'peer','带上电脑和资料,会议室在三楼。']
  ]
  for (const [data,role,text] of tests) {
    const {rows} = await recognizeChat(data)
    assert.deepEqual(rows.map(r=>[r.role,r.text.replace(/，/g,',')]),[[role,text]])
  }
  for (const data of [crop(0,0,1080,220),crop(0,250,350,160),crop(0,1180,1080,360)]) {
    await assert.rejects(recognizeChat(data), /未找到/)
  }
  console.log('PASS: cropped bubbles, no avatars, wide window, clipped text, UI only')
}
async function inference() {
  assert.deepEqual(fs.readFileSync(require.resolve('../miniprogram/lib/chat-noise')),
    fs.readFileSync(require.resolve('../cloudfunctions/mageChatOcr/chat-noise')))
  for (const text of ['21:38','9：41','星期日 20:20','昨天 下午 3:21','上午10:00:05',
    '可按住转文字','可 按 住 转 文 字','（可长按转文字）','按住说话','语音转文字']) {
    assert(isNotice(text),text)
    assert.deepEqual(chatRows([{text}],{width:400,height:800}),[])
  }
  for (const text of ['21:38出发','明天10:30开会','我刚按住转文字了','时间是21:38']) assert(!isNotice(text))
  const line=(text,x,y,w)=>({text,box:[{x,y},{x:x+w,y:y+.02}]})
  assert.deepEqual(chatRows([line('21:38',.16,.22,.12),line('可按住',.15,.38,.12),
    line('转文字',.28,.38,.12),line('明天',.18,.5,.07),line('10:30',.26,.5,.1),
    line('开会',.37,.5,.1)],{width:400,height:800}), [{role:'peer',text:'明天10:30开会'}])
  // 同一张图里导航栏和对方消息都显示 21，只保留消息。
  const sample = base64('unread.png')
  const {decode} = require('../cloudfunctions/mageChatOcr/chat-ocr')
  const {bubbles} = require('../cloudfunctions/mageChatOcr/bubbles')
  assert.deepEqual(bubbles(decode(sample)).map(b=>b.role),['peer','me','peer'])
  assert.deepEqual((await recognizeChat(sample)).rows, [
    {role:'peer',text:'21'}, {role:'me',text:'99'}, {role:'peer',text:'1234'}
  ])
  console.log('PASS: exclude navigation count and retain numeric messages')
  await assert.rejects(recognizeChat('invalid'),/格式/)
  await assert.rejects(recognizeChat('a'.repeat(2097153)),/大小/)
  // 虚构样图中，气泡外和气泡内都有时间与语音提示。直接运行随函数发布的模型。
  for (const file of ['light.png','dark.jpeg']) {
    const {rows} = await recognizeChat(base64(file))
    assert.deepEqual(rows.map(r=>r.role),['peer','me','peer','me','me'])
    assert.deepEqual(rows.map(r=>r.text.replace(/[,，?？。]/g,'')),
      ['明天10:30开会','需要准备什么','带上电脑和资料会议室在三楼','好的','我刚按住转文字了'])
  }
  console.log('PASS: CPU OCR on light PNG / dark JPEG, timestamp, UI labels, multiline, speaker order')
  if (process.argv[2]) {
    const {rows} = await recognizeChat(fs.readFileSync(process.argv[2]).toString('base64'))
    console.log(formatRows(selectRows(rows,false),false))
  }
}

async function lifecycle() {
  let page, picked=0, calls=0, pending, late
  global.getApp = () => ({globalData:{mode:'cloud'},connect(){}})
  global.Page = data => {page = {...data, setData(patch){Object.assign(this.data,patch)}}}
  global.wx = {
    async chooseMedia(){picked++; return {tempFiles:[{tempFilePath:'sample',size:32000}]}},
    getFileSystemManager(){return {readFile({success}){success({data:base64('dark.jpeg')})}}},
    cloud:{callFunction({name,data}){
      calls++
      assert.equal(name,'mageChatOcr')
      assert.equal(data.action,'chatVision')
      assert.equal(data.aiConsent,true)
      if(calls<=2) return new Promise(resolve => {late=resolve})
      return recognizeChat(data.imageBase64).then(out=>({result:{ok:true,...out}}))
    }}
  }
  require('../miniprogram/pages/chat-import/index')
  page.onLoad({mode:'input'})
  assert(page.data.cloud)
  assert.equal(page.data.engine, 'cloud')
  const firstPicker=wx.chooseMedia
  wx.chooseMedia = async () => { throw Error('cancel') }
  assert.equal(page.data.pickerClosed,false)
  await page.onReady()
  assert(page.data.pickerClosed && !page.data.busy && !page.data.error)
  assert.equal(calls,0)
  wx.chooseMedia = firstPicker
  pending = page.choose()
  assert.equal(picked,1)
  await new Promise(setImmediate)
  assert(page.data.busy && picked===1 && calls===1)
  const now=Date.now
  Date.now=()=>now()+26000
  try {page.onShow()} finally {Date.now=now}
  await pending
  assert(!page.data.busy && page.data.canRetry)
  assert.match(page.data.error,/超时/)
  const stale=late
  pending=page.retry()
  assert.equal(page.data.confirmMode,'')
  await new Promise(setImmediate)
  page.stop()
  await pending
  assert(!page.data.busy && page.data.canRetry)
  await page.retry()
  for(const cb of [late,stale]) cb({result:{ok:true,rows:[{role:'me',text:'过期'}]}})
  await new Promise(setImmediate)
  assert.equal(picked,1)
  assert.equal(calls,3)
  assert(!page.data.busy && !page.data.canRetry && !page.data.error)
  assert.equal(page.data.rows.length,5)
  wx.chooseMedia = async () => {throw Error('cancel')}
  await page.choose()
  assert.equal(page.data.rows.length,5)
  wx.chooseMedia = async () => ({tempFiles:[{tempFilePath:'other', size:512}]})
  wx.cloud.callFunction = async () => ({result:{ok:false,message:'未找到完整消息'}})
  await page.choose()
  assert.equal(page.data.rows.length,0)
  assert.equal(page.data.size,0)
  assert.equal(page.path,null)
  assert.match(page.data.error,/未找到/)
  for (const transport of [true,false]) {
    let attempts = 0
    wx.cloud.callFunction = async () => {
      attempts++
      const failure = {ok:false,code:'INTERNAL',message:'private-input fake-user-id fake-token'}
      if (transport) throw {...failure,errCode:-1}
      return {result:failure}
    }
    await page.choose()
    assert(page.data.error && !/private|fake|INTERNAL/.test(page.data.error))
    assert.equal(attempts, transport ? 2 : 1)
  }
  delete wx.chooseMedia
  wx.chooseImage = async () => ({tempFiles:[{path:'fallback.png',size:512}]})
  wx.cloud.callFunction = async ({data})=>({result:{ok:true,...await recognizeChat(data.imageBase64)}})
  await page.choose()
  assert.equal(page.path,'fallback.png')
  assert.equal(page.data.rows.length,5)
  let reads = 0, uploads = 0
  wx.navigateBack = () => {} // 模拟导航未完成，onUnload 尚未到达
  wx.getFileSystemManager = () => { reads++; throw Error('不应读取文件') }
  wx.cloud.callFunction = async () => { uploads++; throw Error('不应上传') }
  const before = structuredClone(page.data.rows)
  const picker = wx.chooseImage
  wx.chooseImage = async () => { throw Error('cancel') }
  await page.choose()
  assert.equal(reads,0)
  assert.equal(uploads,0)
  assert.deepEqual(page.data.rows,before)
  wx.chooseImage = picker
  for (const method of ['chooseMedia', 'chooseImage']) {
    delete wx.chooseMedia
    let resolve, reject
    wx[method] = () => new Promise((ok, fail) => { resolve = ok; reject = fail })
    const first = page.choose()
    const delayed = resolve
    page.stop()
    delayed({tempFiles:[{path:'late.png', tempFilePath:'late.png', size:1}]})
    await first
    assert.equal(reads, 0)
    assert.equal(uploads, 0)
    assert.equal(page.path, 'fallback.png')
    assert.deepEqual(page.data.rows, before)
    assert.equal(page.data.busy, false)
    const old = page.choose()
    const fail = reject
    page.stop()
    const current = page.choose()
    fail(Error('迟到的选图失败'))
    await old
    assert(page.data.busy)
    assert.equal(page.data.error, '')
    reject(Error('cancel'))
    await current
    assert.equal(page.data.busy, false)
    assert.deepEqual(page.data.rows, before)
  }
  const files = []
  wx.getFileSystemManager = () => ({readFile({filePath,success}) {
    files.push(filePath)
    success({data:base64('dark.jpeg')})
  }})
  wx.cloud.callFunction = async () => {
    uploads++
    return {result:{ok:true,rows:[{role:'me',text:'新图'}]}}
  }
  for (const method of ['chooseMedia','chooseImage']) {
    delete wx.chooseMedia
    for (const during of [true,false]) {
      let finish
      wx[method] = () => new Promise(resolve => { finish=resolve })
      const old=page.choose()
      const late=finish
      page.stop()
      const current=page.choose()
      if (!during) {
        finish({tempFiles:[{path:'new.png'}]})
        await current
      }
      late({tempFiles:[{path:'old.png'}]})
      await old
      if (during) {
        assert(page.data.busy)
        finish({tempFiles:[{path:'new.png'}]})
        await current
      }
      assert.equal(page.path,'new.png')
      assert.equal(page.data.rows[0].text,'新图')
    }
  }
  assert.deepEqual(files,Array(4).fill('new.png'))
  assert.equal(uploads,4)
  console.log('PASS: stopped chooseMedia and chooseImage, zero reads/uploads before unload, no stale updates')
  page.onUnload()
  console.log('PASS: opt-in, timeout, cancel, retry, late responses')
}
require('./quota.cjs')().then(inference).then(crops).then(lifecycle).catch(e=>{console.error(e);process.exitCode=1})
