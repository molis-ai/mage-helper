const cloud = require('@cloudbase/node-sdk')
const { reserve } = require('./quota')
const { preflight, recognizeChat, safeErrors } = require('./chat-ocr')
const flash = require('./flash')
const rejection = {
  OCR_DAILY_LIMIT: '今日截图识别次数已达上限，请直接复制聊天文字粘贴。',
  OCR_MINUTE_LIMIT: '截图识别过于频繁，请稍后重试或粘贴文字。'
}

let db
function database() {
  if (!db) db = cloud.init({ env: process.env.TCB_ENV || cloud.SYMBOL_CURRENT_ENV }).database()
  return db
}

exports.main = async (event = {}) => {
  try {
    const { WX_OPENID: owner, WX_APPID: appid } = cloud.getCloudbaseContext()
    if (!owner || !appid || appid !== process.env.MAGE_APPID) return { ok: false, message: '请从当前小程序打开' }
    // 老版本只请求本服务的传统 OCR，不能把其截图自动转交第三方。
    const vision = event.action === 'chatVision'
    if (vision && (event.aiConsent !== true || !flash.enabled(owner))) {
      return { ok: false, message: '识图暂时不可用，请换种方式或粘贴文字。' }
    }
    if (!vision && event.action !== 'chatOcr') return { ok: false, message: '不支持此操作' }
    const image = vision ? flash.stripTrailer(event.imageBase64) : event.imageBase64
    preflight(image)
    const code = await reserve(database, owner, event)
    if (code) return { ok: false, code, message: rejection[code] }
    const recognize = vision ? flash.transcribe : recognizeChat
    return { ok: true, ...await recognize(image) }
  } catch (error) {
    if (safeErrors.includes(error?.message) || flash.safeErrors.includes(error?.message)) return { ok: false, message: error.message }
    console.warn('ocr_unavailable')
    return { ok: false, message: '识图暂时不可用，请稍后重试或粘贴文字。' }
  }
}
