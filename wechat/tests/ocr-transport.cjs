const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const {recognize} = require('../miniprogram/lib/cloud-ocr')
const {request} = require('../miniprogram/lib/store')
const {recognizeChat} = require('../cloudfunctions/mageChatOcr/chat-ocr')
const jpeg = fs.readFileSync(path.join(__dirname,'fixtures/dark.jpeg')).toString('base64')
const page = {data:{}, setData(patch){Object.assign(this.data,patch)}}
const transient = {errCode:-1,errMsg:'cloud.callFunction:fail private-info'}
let calls = 0
const sent = []
let responses
global.getApp = () => ({connect(){},globalData:{mode:'cloud'}})
global.wx = {
  getFileSystemManager:()=>({readFile:({success})=>success({data:jpeg})}),
  cloud:{async callFunction({name,data}) {
    assert.equal(name, data.action === 'chatVision' ? 'mageChatOcr' : 'mageCases')
    sent.push(data)
    calls++
    const response=responses.shift()
    if(response instanceof Function) return response(data)
    throw response
  }}
}

async function run() {
  wx.createOffscreenCanvas=()=>assert.fail('must not crop bubbles')
  responses=[data=>{
    assert.equal(data.aiConsent,true)
    assert.equal(data.action,'chatVision')
    assert.equal(data.imageBase64,jpeg)
    return {result:{ok:true,rows:[{role:'peer',text:'10:30'}]}}
  }]
  assert.deepEqual(await recognize(page,'test'),[{role:'peer',text:'10:30'}])
  delete wx.createOffscreenCanvas
  calls=0
  sent.length=0
  responses=[transient,async data=>({result:{ok:true,...await recognizeChat(data.imageBase64)}})]
  assert.equal((await recognize(page,'test')).length,5)
  assert.equal(calls,2)
  assert(sent[0].requestId && sent[1].retry)
  assert.equal(sent[0].requestId,sent[1].requestId)
  assert.equal(sent[0].imageBase64,sent[1].imageBase64)
  for (const rejection of [{code:'OCR_DAILY_LIMIT'},()=>({result:{ok:false,code:'OCR_DAILY_LIMIT'}})]) {
    calls=0
    responses=[rejection]
    await assert.rejects(recognize(page,'test'),e=>e.message.includes('今日截图识别次数已达上限') && e.retryOCR===false)
    assert.equal(calls,1)
  }
  // 超限重压缩在首次上传前完成。网络重试复用最终载荷。
  let compressions=0
  const originalFS=wx.getFileSystemManager
  wx.getFileSystemManager=()=>({readFile:({filePath,success})=>success({
    data:filePath==='small'?jpeg:jpeg.repeat(9)
  })})
  wx.compressImage=({quality,success})=>{
    compressions++
    success({tempFilePath:quality===68?'small':'medium'})
  }
  responses=[transient,()=>({result:{ok:true,rows:[{role:'me',text:'收到'}]}})]
  await recognize(page,'large')
  assert.equal(compressions,3)
  assert.equal(sent.at(-2).requestId,sent.at(-1).requestId)
  assert.equal(sent.at(-2).imageBase64,jpeg)
  assert.equal(sent.at(-1).imageBase64,jpeg)
  const bytes = { source:152292, medium:116308, small:82136 }
  wx.getFileSystemManager=()=>({readFile:({filePath,success})=>success({
    data:'/9j/'.padEnd(bytes[filePath],'A')
  })})
  compressions=0
  const bounded=data=>{
    if(data.imageBase64.length>102400) throw transient
    return {result:{ok:true,rows:[{role:'me',text:'成功'}]}}
  }
  responses=[transient,bounded]
  await recognize(page,'source')
  assert.equal(compressions,2)
  assert.equal(sent.at(-2).imageBase64.length,bytes.small)
  assert.equal(sent.at(-2).imageBase64,sent.at(-1).imageBase64)
  assert.equal(sent.at(-2).requestId,sent.at(-1).requestId)
  compressions=0
  responses=[()=>({result:{ok:true,rows:[{role:'me',text:'测试'}]}})]
  await recognize(page,'small')
  assert.equal(compressions,0)
  assert.equal(sent.at(-1).imageBase64.length,bytes.small)
  console.log('PASS: compress to target before freezing retry ID and image')
  wx.getFileSystemManager=originalFS
  delete wx.compressImage
  calls=0
  responses=[{message:'截图识别过于频繁，请稍后重试或粘贴文字。'}]
  await assert.rejects(recognize(page,'test'),e=>/过于频繁/.test(e.message) && e.retryOCR===false)
  assert.equal(calls,1)
  responses=[{errMsg:'request failed fake-user-id-123456',errCode:-1}]
  await assert.rejects(request({action:'chatVision'}),e=>!e.message.includes('123456') && !/-1|KB/.test(e.message) && /网络/.test(e.message))
  responses=[transient]
  await assert.rejects(request({action:'chatVision'}),e=>!/KB/.test(e.message) && /网络/.test(e.message))
  calls=0
  responses=[transient,transient]
  await assert.rejects(recognize(page,'test'),e=>/网络/.test(e.message) && !/-1|KB|mageCases|private-info/.test(e.message))
  assert.equal(calls,2)
  calls=0
  responses=[{errCode:-1,errMsg:'errCode: -501000 FUNCTION_NOT_FOUND'}]
  await assert.rejects(recognize(page,'test'),e=>/暂.*不可用/.test(e.message) && e.retryOCR===false && !/-501000|FUNCTION/.test(e.message))
  assert.equal(calls,1)
  calls=0
  responses=[transient]
  const pending=recognize(page,'test')
  await new Promise(setImmediate)
  page.abortOCR()
  await assert.rejects(pending,/cancel/)
  await new Promise(done=>setTimeout(done,510))
  assert.equal(calls,1)
  calls=0
  responses=[transient]
  await assert.rejects(request({action:'create'}))
  assert.equal(calls,1)
  calls=0
  responses=[transient]
  await assert.rejects(request({action:'chatVision'}),e=>/网络/.test(e.message) && !/KB|private-info|mageCases/.test(e.message))
  assert.equal(calls,1)
  const warn = console.warn, logs = []
  console.warn = (...args) => logs.push(args)
  try {
    responses = [{ code: 'FUNCTION_NOT_FOUND' }, { errMsg: 'permission denied private-info' }]
    for (let i = 0; i < 2; i++) {
      await assert.rejects(recognize(page, 'test'), e => e.retryOCR === false && !/FUNCTION|private|KB/.test(e.message))
    }
    const rejected = message => () => ({ result: { ok: false, message } })
    const unavailable = '识图暂时不可用，请换种方式或粘贴文字。'
    responses = [rejected(unavailable)]
    await assert.rejects(recognize(page,'test'), e => e.message === unavailable && !e.retryOCR)
    responses = [rejected('请在 mageCases 配置 API Key'), rejected('不支持此操作'),
      { errCode: 'private-info', errMsg: 'timeout private-user' }, { errMsg: 'errCode: -501000 FUNCTION_NOT_FOUND' },
      rejected('DeepSeek private-info'), () => ({ result: { ok: true, rows: [null] } })]
    await assert.rejects(request({action:'create'}), /操作没成功，请稍后再试/)
    await assert.rejects(request({action:'create'}), /服务正在升级中，请稍后再试/)
    await assert.rejects(request({action:'read'}), /请求超时了，请刷新看看是否已保存/)
    await assert.rejects(request({action:'read'}), /服务暂时不可用，请稍后再试/)
    await assert.rejects(recognize(page,'test'), /识图暂时不可用/)
    await assert.rejects(recognize(page,'test'), /没找到聊天文字/)
    for (const action of ['list', 'create', 'read', 'delete']) {
      responses = [() => ({ result: { ok: true, items: [null] } })]
      await assert.rejects(request({action}), /操作没成功，请稍后再试/)
    }
    assert(logs.some(args => args[0] === 'ocr_upload_error' && /KB$/.test(args[2])))
    assert(logs.some(args => args[0] === 'cloud_call_failed' && args[2] === '-501000'))
    assert.doesNotMatch(JSON.stringify(logs), /private|API Key|DeepSeek/)
  } finally { console.warn = warn }
  console.log('PASS: recovery from -1, bounded retry, no disclosure, permanent errors, cancel, no write retry')
}
run().catch(e=>{console.error(e);process.exitCode=1})
