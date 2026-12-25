// 不把微信异常中的参数、图片、用户标识或地址带到界面。
function ocrError(message) {
  const error = new Error(message)
  error.isOcrHint = true
  return error
}
function diagnosticCode(err) {
  const text = [err && err.errMsg, err && err.message, typeof err === 'string' ? err : ''].join(' ')
  const match = text.match(/(?:^|\s)errCode\s*[:=]\s*(-?\d{1,9})\b/i)
  if (match) return match[1]
  for (const code of [err && err.errCode, err && err.code]) {
    if (/^(?:-?\d{1,9}|ENV_NOT_FOUND|INVALID_ENV|FUNCTION_NOT_FOUND)$/.test(code)) return String(code)
  }
  return '未知'
}
function quotaError(err) {
  const code = [err && err.code, err && err.errCode, err && err.errMsg, err && err.message, typeof err === 'string' && err].join(' ')
  const daily = code.includes('OCR_DAILY_LIMIT') || code.includes('今日截图识别次数已达上限')
  if (!daily && !code.includes('OCR_MINUTE_LIMIT') && !code.includes('截图识别过于频繁，请稍后重试或粘贴文字。')) return null
  const error = ocrError(daily ? '今日截图识别次数已达上限，请直接复制聊天文字粘贴。' : '截图识别过于频繁，请稍后重试或粘贴文字。')
  error.retryOCR = false
  return error
}
function uploadError(err, length) {
  const denied = quotaError(err)
  if (denied) return denied
  const raw = [err && err.code, err && err.errCode, err && err.errMsg, err && err.message,
    typeof err === 'string' ? err : ''].join(' ')
  const code = diagnosticCode(err)
  let reason = '网络不太稳，请稍后重试或粘贴文字'
  let retry = true
  if (code === '-501000' || /ENV_NOT_FOUND|INVALID_ENV|invalid env|环境不存在|FUNCTION_NOT_FOUND|function not found|函数不存在|未初始化|没有云开发能力/i.test(raw)) {
    reason = '识图服务暂时不可用，可以先直接粘贴文字'
    retry = false
  } else if (/permission|auth deny|无权限|未授权|access denied/i.test(raw)) {
    reason = '暂时无法使用识图功能，请稍后再试'
    retry = false
  } else if (/payload|too large|exceed.*size|超过.*大小|过大|413/i.test(raw)) {
    reason = '截图太大了，裁剪一下再试试'
  } else if (/timeout|timed out|超时/i.test(raw)) {
    reason = '识图超时了，可以重试或减少截图范围'
  }
  console.warn('ocr_upload_error', code, Math.ceil((length || 0) / 1024) + 'KB')
  const error = ocrError(reason)
  error.retryOCR = retry
  return error
}
const safeMessages = [
  '未找到完整消息，请保留聊天气泡后重试。',
  '截图内容过多，请分段截图后再试。',
  '识图暂时不可用，请换种方式或粘贴文字。',
  '请检查截图大小，裁剪后再识别。',
  '请检查图片格式，请选择 PNG 或 JPG 截图。',
  '请检查截图，未找到微信文字消息，请保留完整文字气泡后重试。',
  '未找到完整消息', '请从当前小程序打开'
]
function businessError(result) {
  const denied = quotaError(result)
  if (denied) return denied
  const message = result && result.message
  const error = ocrError(safeMessages.includes(message) ? message : '识图暂时不可用，请稍后重试或粘贴文字。')
  error.retryOCR = false
  return error
}
module.exports = { uploadError, quotaError, businessError, diagnosticCode, ocrError }
