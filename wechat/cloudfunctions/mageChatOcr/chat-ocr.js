const fs = require('node:fs')
const path = require('node:path')
const { bubbles, textLines } = require('./bubbles')
const { isNotice } = require('./chat-noise')
const tooBig = '请检查截图大小，裁剪后再识别。'
const invalid = '请检查图片格式，请选择 PNG 或 JPG 截图。'
const empty = '请检查截图，未找到微信文字消息，请保留完整文字气泡后重试。'

function preflight(base64) {
  if (typeof base64 !== 'string' || !base64) throw Error(invalid)
  if (base64.length > 2097152) throw Error(tooBig)
  if (base64.length < 48 || base64.length % 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)) throw Error(invalid)
  // 只核对文件签名、结束标记和 Base64 末组，像素解码仍在计额之后。
  const tail = Buffer.from(base64.slice(-20), 'base64')
  if (tail.toString('base64') !== base64.slice(-20)) throw Error(invalid)
  if (base64.startsWith('iVBORw0KGgo')) {
    if (base64.length < 80 || tail.subarray(-12).toString('hex') !== '0000000049454e44ae426082') throw Error(invalid)
  } else if (!base64.startsWith('/9j/') || tail.readUInt16BE(tail.length - 2) !== 0xffd9) throw Error(invalid)
}

function decode(base64) {
  preflight(base64)
  const bytes = Buffer.from(base64, 'base64')
  try {
    if (bytes.length > 32 && bytes.readUInt32BE(0) === 0x89504e47) {
      const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20)
      if (w*h > 8000000 || w > 4096 || h > 10000 || !w || !h) throw Error(tooBig)
      if (bytes[28] !== 0) throw Error(invalid)
      return require('pngjs').PNG.sync.read(bytes)
    }
    if (bytes[0] === 255 && bytes[1] === 216) {
      return require('jpeg-js').decode(bytes, {maxResolutionInMP:8, maxMemoryUsageInMB:180})
    }
  } catch (e) {
    if (e.message === tooBig) throw e
  }
  throw Error(invalid)
}

let loading
async function loadModel() {
  const ort = require('onnxruntime-web')
  ort.env.wasm.numThreads = 1
  const assets = path.join(path.dirname(require.resolve('@gutenye/ocr-models/node')), 'assets')
  const chars = fs.readFileSync(path.join(assets, 'ppocr_keys_v1.txt'), 'utf8').trimEnd().split(/\r?\n/)
  const session = await ort.InferenceSession.create(fs.readFileSync(path.join(assets,'ch_PP-OCRv4_rec_infer.onnx')), {executionProviders:['wasm']})
  return { ort, session, dict:['', ...chars, ' '] }
}

// 单行灰度转黑字白底，等比缩放至 48 高，右侧补零。
function tensor({data,width,height}, line, ort) {
  const {top,bottom,left,right,dark} = line
  const margin = Math.ceil((bottom-top)*.17)
  const scale = (bottom-top+2*margin)/48
  const n = Math.min(1024, Math.ceil((right-left+2*margin)/scale))
  const w = Math.max(320,Math.ceil(n/8)*8)
  const plane = w*48, input = new Float32Array(3*plane)
  const gray = (x,y) => data[(Math.min(height-1,y)*width + Math.min(width-1,x))*4+1]
  for (let j=0;j<48;j++) {
    const y = Math.max(0,top-margin+(j+.5)*scale-.5), iy = Math.floor(y), fy = y-iy
    for (let i=0;i<n;i++) {
      const x = Math.max(0,left-margin+(i+.5)*(right-left+2*margin)/n-.5), ix = Math.floor(x), fx = x-ix
      const v = (1-fy)*((1-fx)*gray(ix,iy)+fx*gray(ix+1,iy)) + fy*((1-fx)*gray(ix,iy+1)+fx*gray(ix+1,iy+1))
      const value = Math.max(-1,Math.min(1,(dark ? 135-v : v-112)/87))
      input[j*w+i] = value
    }
  }
  input.set(input.subarray(0,plane),plane)
  input.set(input.subarray(0,plane),2*plane)
  return new ort.Tensor('float32',input,[1,3,48,w])
}

async function readLine(frame,line) {
  if (!loading) loading = loadModel().catch(e => { loading = null; throw e })
  const {ort,session,dict} = await loading
  const result = await session.run({[session.inputNames[0]]: tensor(frame,line,ort)})
  const {data,dims} = result[session.outputNames[0]]
  let prev = 0, text = '', score = 0, count = 0
  for (let i=0;i<data.length;i+=dims[2]) {
    let best = 0
    for (let j=1;j<dims[2];j++) if (data[i+j]>data[i+best]) best=j
    if (best && best!==prev) {
      text += dict[best]
      score += data[i+best]
      count++
    }
    prev = best
  }
  return {text:text.trim(), confidence:count ? score/count : 0}
}

async function recognizeChat(imageBase64) {
  const started = Date.now()
  const frame = decode(imageBase64)
  if (frame.width<20 || frame.height<18 || frame.height>10000 || frame.width>4096) throw Error(tooBig)
  const rows = []
  let count = 0
  for (const box of bubbles(frame)) {
    const parts = []
    for (const line of textLines(frame,box)) {
      if (++count > 28 || Date.now()-started > 19000) throw Error(tooBig)
      const {text,confidence} = await readLine(frame,line)
      if (confidence >= .6 && !isNotice(text)) parts.push(text)
    }
    const text = parts.join('').replace(/([a-zA-Z0-9]) +(?=[\u4e00-\u9fff])/g, '$1')
    if (!isNotice(text)) rows.push({role:box.role, text})
  }
  if (!rows.length) throw Error(empty)
  return {rows}
}
module.exports = { recognizeChat, readLine, decode, preflight, safeErrors: [tooBig, invalid, empty] }
