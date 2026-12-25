const { ocrError } = require('./ocr-error')
const { chatRows } = require('./chat-layout')
const unsupported = '当前环境暂不支持识别截图，可以直接复制聊天文字粘贴。'
const stages = {
  canvas: ['读取截图', 2500],
  image: ['读取截图', 4000],
  pixels: ['读取截图', 3500],
  start: ['识别聊天文字', 5000],
  ocr: ['识别聊天文字', 8000],
  layout: ['整理对话', 2500]
}

const { available } = require('./ocr')

function recognize(page, filePath) {
  return new Promise((resolve, reject) => {
    let session, canvas, image, frame, raf
    let done = false
    let phase, deadline, timer, next
    const started = Date.now()

    // 不能在原生识别回调栈中销毁会话，失效的图片或画布也可能拒绝写入。
    function release() {
      if (session) {
        if (raf != null) {
          try { session.cancelAnimationFrame(raf) } catch (_) {}
        }
        try { session.off('updateAnchors', receive) } catch (_) {}
        try { session.stop() } catch (_) {}
        try { session.destroy() } catch (_) {}
      }
      try { if (image) image.onload = image.onerror = null } catch (_) {}
      try { if (canvas) canvas.width = canvas.height = 1 } catch (_) {}
      frame = image = session = canvas = null
    }
    function finish(message, rows) {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(next)
      page.abortOCR = null
      page.checkOCR = null
      if (message) reject(ocrError(message))
      else resolve(rows)
      setTimeout(release, 0)
    }
    function expired() {
      if (done) return true
      if (Date.now() < deadline) return false
      finish('识别超时了，可以重试或返回粘贴文字。')
      return true
    }
    function tick() {
      if (expired()) return
      page.setData({ elapsed: Math.floor((Date.now() - started) / 1000) })
      timer = setTimeout(tick, Math.min(1000, Math.max(1, deadline - Date.now())))
    }
    function enter(name) {
      phase = name
      deadline = Math.min(started + 12000, Date.now() + stages[name][1])
      clearTimeout(timer)
      page.setData({ stage: '正在' + stages[name][0] + '…' })
      tick()
    }
    page.abortOCR = () => finish('已停止识别')
    page.checkOCR = expired

    function receive(event) {
      if (expired() || phase !== 'ocr') return
      const anchors = Array.isArray(event) ? event : event && event.anchors
      if (!Array.isArray(anchors)) return finish('微信未返回有效文字，请重新识别。')
      enter('layout')
      try {
        const rows = chatRows(anchors, frame)
        if (rows.length) finish('', rows)
        else finish('没找到聊天文字，请选一张清晰的微信单聊截图。')
      } catch (_) { finish('无法整理对话，请换张截图或返回粘贴文字。') }
    }

    // 与微信静态 OCR 示例保持一致，仅在等待结果时驱动 VK 帧。
    function pump() {
      if (done || phase !== 'ocr' || !session.requestAnimationFrame || !session.getVKFrame) return
      try {
        raf = session.requestAnimationFrame(() => {
          if (expired() || phase !== 'ocr') return
          try { session.getVKFrame(32, 32) } catch (_) { return }
          if (!done) next = setTimeout(pump, 60)
        })
      } catch (_) { /* 部分基础库只通过 updateAnchors 返回静态结果 */ }
    }
    function start(gl) {
      if (expired()) return
      enter('start')
      try {
        session = wx.createVKSession({ version: 'v1', gl, track: { OCR: { mode: 2 } } })
        if (!session || typeof session.runOCR !== 'function') return finish(unsupported)
        session.on('updateAnchors', receive)
        session.start(error => {
          if (expired() || phase !== 'start') return
          if (error) return finish(unsupported)
          enter('ocr')
          next = setTimeout(() => {
            if (expired()) return
            try {
              session.runOCR({ frameBuffer: frame.data.buffer, width: frame.width, height: frame.height })
              pump()
            } catch (_) { finish('识别失败，请重试或返回粘贴文字。') }
          }, 0)
        })
      } catch (_) { finish(unsupported) }
    }

    const decodeError = '无法读取这张图片，请换一张清晰的截图。'
    function pixels(gl) {
      if (expired()) return
      try {
        const w = image.width
        const h = image.height
        if (!w || !h) return finish(decodeError)
        if (h / w > 4) return finish('截图太长，请裁剪到最近几条对话。')
        // 大图最多读取约 160 万像素；小图保留原始分辨率。
        const scale = Math.min(1, 1200 / w, 1920 / h, Math.sqrt(1600000 / (w * h)))
        const width = canvas.width = Math.round(w * scale)
        const height = canvas.height = Math.round(h * scale)
        const ctx = canvas.getContext('2d')
        ctx.drawImage(image, 0, 0, width, height)
        frame = { width, height, data: ctx.getImageData(0, 0, width, height).data }
        next = setTimeout(() => start(gl), 0)
      } catch (_) { finish(decodeError) }
    }
    function load(result) {
      if (expired()) return
      try {
        const gl = result[0].node.getContext('webgl')
        if (!gl) return finish(unsupported)
        canvas = result[1].node
        enter('image')
        image = canvas.createImage()
        image.onerror = () => finish(decodeError)
        image.onload = () => {
          if (expired()) return
          enter('pixels')
          next = setTimeout(() => pixels(gl), 0)
        }
        image.src = filePath
      } catch (_) { finish(decodeError) }
    }
    enter('canvas')
    try {
      const query = page.createSelectorQuery()
      query.select('#ocr-gl').node()
      query.select('#ocr-pixels').node()
      query.exec(load)
    } catch (_) { finish(unsupported) }
  })
}
module.exports = { available, recognize, unsupported }
