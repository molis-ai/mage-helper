// 只接收用户确认过的预览字段，不读取事项、ID 或历史记录。
function draw(canvas, fields) {
  const ctx = canvas.getContext('2d')
  const ink = '#1c1410'
  const width = 960
  const font = '34px sans-serif'
  ctx.font = font
  const blocks = fields.filter(field => field.text.trim()).map(field => {
    const lines = []
    let line = ''
    for (const ch of Array.from(field.text.trim())) {
      if (ch === '\n') {
        lines.push(line)
        line = ''
        continue
      }
      if (line && ctx.measureText(line + ch).width > 778) {
        // 句末标点尽量跟着前一个字，别在新行单独落下一个句号。
        const chars = Array.from(line)
        const carry = chars.length > 1 && /[，。！？、；：）】」”]/.test(ch) ? chars.pop() : ''
        lines.push(chars.join(''))
        line = carry
      }
      line += ch
    }
    lines.push(line)
    return { label: field.label, lines, height: 126 + lines.length * 52 }
  })
  const height = 230 + blocks.reduce((sum, block) => sum + block.height + 44, 0)
  if (height > 8000) throw new Error('内容过长，请精简后再保存长图')
  canvas.width = width
  canvas.height = height
  function box(x, y, w, h, fill) {
    ctx.fillStyle = ink
    ctx.fillRect(x + 8, y + 8, w, h)
    ctx.fillStyle = fill
    ctx.fillRect(x, y, w, h)
    ctx.strokeStyle = ink
    ctx.lineWidth = 4
    ctx.strokeRect(x, y, w, h)
  }
  ctx.fillStyle = '#fff8ec'
  ctx.fillRect(0, 0, width, height)
  ctx.fillStyle = ink
  ctx.font = 'bold 54px sans-serif'
  ctx.fillText('马哥的馊主意', 52, 104)
  ctx.save()
  ctx.translate(640, 54)
  ctx.rotate(-0.055)
  box(0, 0, 254, 68, '#ffc933')
  ctx.font = 'bold 32px sans-serif'
  ctx.fillStyle = ink
  ctx.fillText('职场拆局笔记', 30, 46)
  ctx.restore()
  let y = 170
  blocks.forEach(({ label, lines, height }) => {
    box(50, y, 856, height, label === '可用话术' ? '#fff3c4' : label === '这招别乱用' ? '#ffe8e2' : '#ffffff')
    ctx.fillStyle = '#ffc933'
    ctx.fillRect(86, y + 58, label.length * 36, 14)
    ctx.fillStyle = ink
    ctx.font = 'bold 36px sans-serif'
    ctx.fillText(label, 86, y + 64)
    ctx.font = font
    lines.forEach((line, i) => ctx.fillText(line, 86, y + 128 + 52 * i))
    y += height + 44
  })
  ctx.font = 'bold 28px sans-serif'
  ctx.fillStyle = '#62513f'
  ctx.fillText('Molis AI 出品 · molis.ai/work', 52, height - 38)
}

function renderPoster(page, fields) {
  return new Promise((resolve, reject) => {
    page.createSelectorQuery().select('#poster').fields({ node: true }).exec(result => {
      try {
        const canvas = result[0].node
        draw(canvas, fields)
        wx.canvasToTempFilePath({
          canvas, fileType: 'png', destWidth: canvas.width, destHeight: canvas.height,
          success: ({ tempFilePath }) => resolve(tempFilePath),
          fail: reject
        }, page)
      } catch (err) { reject(err) }
    })
  })
}
async function savePoster(page, fields) {
  const filePath = await renderPoster(page, fields)
  if (page.gone || page.hidden) return
  return new Promise((success, fail) => wx.saveImageToPhotosAlbum({ filePath, success, fail }))
}
module.exports = { savePoster, renderPoster, draw }
