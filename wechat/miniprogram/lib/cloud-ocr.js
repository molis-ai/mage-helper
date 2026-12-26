const { ocrError } = require('./ocr-error')
const { request } = require('./store')
// 保留完整布局，优先压到微信调用的小包目标，避免裁掉发言人和气泡位置。
const target = 86 * 1024
const maxLength = 640 * 1024

function read(path) {
  return new Promise((resolve, reject) => {
    wx.getFileSystemManager().readFile({
      filePath: path, encoding: 'base64',
      success: res => resolve(res.data),
      fail: () => reject(ocrError('未能读取图片，请重新选择。'))
    })
  })
}

function compress(path, compressedWidth, quality) {
  return new Promise((resolve,reject) => {
    wx.compressImage({
      src: path, quality, compressedWidth,
      success: res => resolve(res.tempFilePath),
      fail: () => reject(ocrError('请裁剪后选择 PNG 或 JPG 截图。'))
    })
  })
}

function recognize(page,path) {
  return new Promise((resolve,reject) => {
    const start = Date.now()
    let closed = false
    function finish(error, rows) {
      if (closed) return
      closed = true
      clearInterval(timer)
      page.abortOCR = page.checkOCR = null
      if (error) reject(error)
      else resolve(rows)
    }
    function check() {
      if (closed) return false
      const elapsed = Math.floor((Date.now()-start)/1000)
      if (page.gone) finish(ocrError('cancel'))
      else if (elapsed >= 25) finish(ocrError('识图超时，请裁剪截图后重试或粘贴文字。'))
      else if (page.data.elapsed !== elapsed) page.setData({elapsed})
      return !closed
    }
    const timer = setInterval(check, 500)
    page.checkOCR = check
    page.abortOCR = () => finish(ocrError('cancel'))
    async function run() {
      page.setData({stage:'正在读取截图…'})
      let imageBase64 = await read(path)
      if (!check()) return
      const encoded = value => typeof value === 'string' && /^(iVBORw0KGgo|\/9j\/)/.test(value)
      // 保持长宽比，每档均从原图压缩，避免重复转码。
      if (!encoded(imageBase64) || imageBase64.length > target) {
        page.setData({stage:'正在优化截图…'})
        for (const [width, quality] of [[1200, 84], [900, 68], [640, 54]]) {
          if (!wx.compressImage) break
          const small = await compress(path, width, quality).catch(() => null)
          if (!check()) return
          const candidate = small && await read(small).catch(() => null)
          if (!check()) return
          if (encoded(candidate) && (!encoded(imageBase64) || candidate.length < imageBase64.length)) {
            imageBase64 = candidate
          }
          if (encoded(imageBase64) && imageBase64.length <= target) break
        }
      }
      if (!check()) return
      if (!encoded(imageBase64)) throw ocrError('请裁剪后选择 PNG 或 JPG 截图。')
      if (imageBase64.length > maxLength) throw ocrError('截图过大，请裁剪后重试。')
      page.setData({stage:'正在识别聊天文字…'})
      // 只在本次操作内复用 ID 与最终压缩结果，断网重试不重复计额。
      const requestId = Date.now().toString(36) + '-' + Math.random().toString(36).slice(2)
      const payload = { action: 'chatVision', aiConsent: true, imageBase64, requestId }
      let result
      try {
        result = await request(payload, 'cloud')
      } catch (error) {
        if (!check() || !error.retryOCR || Date.now()-start > 16500) throw error
        page.setData({stage:'网络波动，正在重试…'})
        await new Promise(done=>setTimeout(done,450))
        if (!check()) return
        result = await request({ ...payload, retry: true }, 'cloud')
      }
      if (!check()) return
      const rows = (Array.isArray(result.rows) ? result.rows : []).filter(row => row &&
        (row.role === 'peer' || row.role === 'me') && typeof row.text === 'string' && row.text.trim())
      if (!rows.length) throw ocrError('没找到聊天文字，请保留左右气泡后重试。')
      finish(null,rows)
    }
    run().catch(e => finish(e))
  })
}
module.exports = { recognize }
