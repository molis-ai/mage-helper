const labels = ['情景', '马哥拆局', '可用话术', '这招别乱用']
const rules = [
  [/(?:https?:\/\/|www\.)[^\s，。！？、；“”《》）]+/gi, '［链接］'],
  [/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi, '［邮箱］'],
  [/(?:[a-z0-9-]+\.)+(?:com|cn|net|org|io|co|dev|app|ai)(?:\/[^\s，。！？、；]*)?/gi, '［链接］'],
  [/(?:工号|员工编号|员工ID|职工号)\s*[为是:#：-]?\s*[a-z0-9_-]+/gi, '［工号］'],
  [/(?:\+?86[- ]?)?\d{3}[- ]?\d{4}[- ]?\d{4}/g, '［电话］'],
  [/(?:[￥¥$€]|人民币|金额[为是:：]?)\s*\d[\d,]*(?:\.\d+)?[千万元亿块美欧]*|\d[\d,]*(?:\.\d+)?\s*(?:[千万元亿块]+|美元|人民币|港币|[kKwW]\b)|[一二三四五六七八九十百千万亿两零]+[元块]/g, '［金额］']
]

// 每次只扫描尚未被遮盖的片段，避免把占位符再次计入。
function sanitize(item, speech) {
  const advice = item.advice || {}
  const names = [[item.person, '某位同事/领导'], [item.project, '某项目'],
    [item.personHint, '某位同事/领导'], [item.projectHint, '某项目']]
    .filter(([name]) => typeof name === 'string' && name.trim())
    .sort((a, b) => b[0].length - a[0].length)
  const patterns = rules.concat(names.map(([name, label]) =>
    [new RegExp(name.trim().replace(/[.*+?^$()|[\]\\]/g, '\\$&'), 'gi'), label]))
  let count = 0
  const fields = [item.input || item.title, advice.judge, speech, advice.caution].map((value, index) => {
    let parts = [{ text: value || '' }]
    patterns.forEach(([pattern, mask]) => {
      const next = []
      parts.forEach(part => {
        if (part.hidden) return next.push(part)
        part.text.split(pattern).forEach((text, i) => {
          if (i) next.push({ text: mask, hidden: true })
          if (text) next.push({ text })
        })
      })
      parts = next
    })
    const limit = [160, 400, 1200, 400][index]
    let text = ''
    for (const part of parts) {
      if (text.length + part.text.length > limit) {
        const rest = limit - text.length
        text += (part.hidden ? '' : part.text.slice(0, rest).replace(/[\uD800-\uDBFF]$/, '')) + '…'
        break
      }
      if (part.hidden) count++
      text += part.text
    }
    return { label: labels[index], text: text.replace(/某项目项目/g, '某项目'), limit: limit + 1 }
  })
  return { fields, count }
}

// 默认概括卡只使用公开情景，私人原话、手动改稿和模型复述都不参与。
function generic(item) {
  const { lookup, sceneFor } = require('./engine')
  const scene = sceneFor(item.goal) || lookup(item.input || '')
  const option = scene && (scene.options.find(o => o.goal === item.goal) || scene.options[0])
  const input = scene ? scene.quote : '工作上碰到一件难回的事。'
  const advice = scene ? { judge: scene.judge, caution: scene.step }
    : { judge: '先对齐预期，再商量下一步。', caution: '不确定的事情先核实。' }
  return { ...sanitize({ input, advice }, option ? option.speech : '我想先确认一下，你最希望先解决哪件事？'), generic: true }
}
function shareText(fields) {
  const body = fields.filter(field => field.text.trim()).map(field => field.label + '\n' + field.text.trim()).join('\n\n')
  return body ? body + '\n\n马哥的馊主意 · Molis AI 出品 · molis.ai/work' : ''
}
module.exports = { sanitize, shareText, generic }
