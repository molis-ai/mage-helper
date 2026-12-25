const { isNotice } = require('./chat-noise')
// VisionKit 可能同时提供整图 text 和每个框的 subtext，整图不能重复拼入对话。
function lineBox(box, width, height) {
  if (!Array.isArray(box) || box.length < 2) return null
  const xs = box.map(p => Number(p.x))
  const ys = box.map(p => Number(p.y))
  if (![...xs, ...ys].every(Number.isFinite)) return null
  const pixel = Math.max(...xs, ...ys) > 1.2
  const left = Math.min(...xs) / (pixel ? width : 1)
  const right = Math.max(...xs) / (pixel ? width : 1)
  const top = Math.min(...ys) / (pixel ? height : 1)
  const bottom = Math.max(...ys) / (pixel ? height : 1)
  if (right <= left || bottom <= top) return null
  return { left, right, top, bottom, mid: (top + bottom) / 2, h: bottom - top }
}

function asText(value) {
  return typeof value === 'string' ? value.trim() : ''
}

function readLines(anchors, width, height) {
  const parts = anchors.filter(a => asText(a.subtext || a.subText))
  const source = parts.length ? parts : anchors
  const lines = source.map(a => ({
    text: asText(a.subtext || a.subText || a.text),
    box: lineBox(a.box, width, height)
  })).filter(a => a.text)
  if (lines.length && lines.every(line => line.box)) {
    // 同行的文字块可能因基线偏差先返回右半句，先按纵向分行再按横向拼接。
    lines.sort((a, b) => a.box.mid - b.box.mid)
    const ordered = []
    let row = []
    for (const line of lines) {
      const b = line.box
      const first = row.length && row[0].box
      if (first && b.mid - first.mid > 0.4 * Math.min(first.h, b.h)) {
        ordered.push(...row.sort((a, b) => a.box.left - b.box.left))
        row = []
      }
      row.push(line)
    }
    return ordered.concat(row.sort((a, b) => a.box.left - b.box.left))
  }
  // 缺少几何信息时，保留模型给出的行序，不根据句意猜测发言人。
  return lines.map(line => line.text).join('\n').split(/\r?\n/).map(s => ({ text: s.trim() })).filter(a => a.text)
}

function chrome(text, b, aspect) {
  if (isNotice(text)) return true
  if (!b) return false
  const centered = Math.abs((b.left + b.right) / 2 - 0.5) < 0.085
  if (centered && /^(以下为新消息|.*撤回了一条消息|以上是打招呼的内容)$/.test(text)) return true
  if (aspect > 1.42 && b.mid * aspect < 0.215 &&
    (centered || b.left < 0.13 || b.right > 0.88)) return true
  if (b.mid > 0.9 && /^(发送|按住\s*说话|微信输入法|[+＋]|切换到键盘)$/.test(text)) return true
  return (b.right < 0.13 || b.left > 0.87)
}

// 在文字框附近取样，辅助判断绿色气泡中跨过屏幕中线的长句。
// 只读本次截图的 RGBA，不保留任何图像数据。
function sample(frame, x, y) {
  const { width, height, data } = frame
  const i = (Math.min(height - 1, Math.max(0, Math.round(y * height))) * width +
    Math.min(width - 1, Math.max(0, Math.round(x * width)))) * 4
  return [data[i], data[i + 1], data[i + 2]]
}

function isGreen([r, g, blue]) {
  return g > 105 && g > r + 32 && g > blue + 24
}

function greenBubble(frame, b) {
  if (!frame.data) return false
  let green = 0
  for (let j = 0; j < 12; j++) {
    const x = b.left + (b.right - b.left) * (j + 0.5) / 12
    for (const y of [b.top - 0.16 * b.h, b.mid, b.bottom + 0.16 * b.h]) {
      if (isGreen(sample(frame, x, y))) green++
    }
  }
  return green >= 10
}

// 标准微信单聊的右侧文字带有绿色底色。内嵌图片也有文字，
// 只有同屏检测到绿色气泡且左边留白、右边是宽幅非绿色内容时才跳过。
function insideRightImage(frame, b) {
  if (!b || b.left < 0.32 || !frame.data || !frame.data.length) return false
  let imageRows = 0
  for (const y of [b.top, b.mid, b.bottom]) {
    // 气泡里的绿色会延伸到头像旁；图片内部的小绿按钮通常不会。
    if ([0.795, 0.813, 0.832, 0.85].some(x => isGreen(sample(frame, x, y)))) return false
    const bg = sample(frame, 0.015, y)
    const different = x => sample(frame, x, y).some((v, i) => Math.abs(v - bg[i]) > 5)
    if ([0.16, 0.2, 0.25, 0.3].some(different)) continue
    if ([0.58, 0.63, 0.68, 0.73, 0.78, 0.82, 0.84].filter(different).length >= 5) imageRows++
  }
  return imageRows >= 2
}

function speaker(frame, b) {
  if (!b) return ''
  if (greenBubble(frame, b)) return 'me'
  // 长气泡往往跨过中心线，优先看文字与两边头像栏的距离。
  const left = b.left
  const right = 1 - b.right
  if (left < 0.225 && right > left + 0.045) return 'peer'
  if (right < 0.225 && left > right + 0.045) return 'me'
  if (b.right < 0.48) return 'peer'
  if (b.left > 0.52) return 'me'
  return ''
}

function joins(a, b) {
  const unit = Math.max(a.h, b.h)
  const gap = b.top - a.bottom
  if (gap < -0.55 * Math.min(a.h, b.h)) return b.left >= a.right - 0.01 && b.left - a.right < 0.07
  return gap < 0.8 * unit && Math.abs(a.left - b.left) < 0.043
}

function chatRows(anchors, frame) {
  const lines = []
  for (const part of readLines(anchors, frame.width, frame.height)) {
    // 先拼同一行的碎片，再识别界面标签，保留正文中的时间。
    const prev = lines[lines.length - 1]
    const a = prev && prev.box, b = part.box
    if (a && b && Math.abs(a.mid-b.mid) <= Math.min(a.h,b.h)*.4 && joins(a,b)) {
      prev.text += /[a-z0-9]$/i.test(prev.text) && /^[a-z0-9]/i.test(part.text) ? ' '+part.text : part.text
      a.right = Math.max(a.right,b.right)
    } else lines.push(part)
  }
  const hasGreen = lines.some(({ box }) => box && greenBubble(frame, box))
  const groups = []
  let last
  for (const { text, box } of lines) {
    if (chrome(text, box, frame.height / frame.width)) {
      last = null
      continue
    }
    if (hasGreen && insideRightImage(frame, box)) {
      last = null
      continue
    }
    const role = speaker(frame, box)
    const prev = groups[groups.length - 1]
    const sameLine = last && box && Math.abs(last.mid - box.mid) <= Math.min(last.h, box.h) * 0.4
    if (last && box && joins(last, box) && (sameLine || !prev.role || !role || prev.role === role)) {
      prev.text += /[a-z0-9]$/i.test(prev.text) && /^[a-z0-9]/i.test(text) ? ' ' + text : text
      if (sameLine) {
        box.left = Math.min(last.left, box.left)
        prev.role = speaker(frame, box)
      } else if (!prev.role) prev.role = role
    } else {
      groups.push({ text, role })
    }
    last = box
  }
  return groups.filter(row => !isNotice(row.text))
}

function selectRows(rows, reply) {
  let lastMe = -1
  rows.forEach((row, i) => { if (row.role === 'me') lastMe = i })
  return rows.map((row, i) => ({
    ...row, id: i, selected: reply ? i > lastMe && row.role === 'peer' : Boolean(row.role)
  }))
}

function formatRows(rows, reply) {
  return rows.filter(row => row.selected && row.text.trim() &&
    (reply ? row.role === 'peer' : row.role === 'me' || row.role === 'peer'))
    .map(row => (reply ? '' : (row.role === 'me' ? '我：' : '对方：')) + row.text.trim()).join('\n')
}

module.exports = { chatRows, selectRows, formatRows }
