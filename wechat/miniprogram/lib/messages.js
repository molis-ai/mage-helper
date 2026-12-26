// 仅提取消息中的可见文字。离线解析，不读取或保存 token、用户 ID 和附件地址。
const { notify } = require('./store')
function message(row) {
  if (!row || typeof row !== 'object') return ''
  const event = row.event || row
  const body = event.message || event.edited_message || event
  if (typeof body === 'string') return body.trim()
  if (!body || typeof body !== 'object') return ''
  let text = body.text
  if (Array.isArray(text)) text = text.map(part => typeof part === 'string' ? part : part && part.text || '').join('')
  if (!text && typeof body.content === 'string') {
    try { text = JSON.parse(body.content).text } catch (_) { return '' }
  }
  if (typeof text !== 'string' || !text.trim()) return ''
  const author = body.from && (body.from.first_name || (typeof body.from === 'string' && body.from)) || body.username
  return (typeof author === 'string' && author ? author + '：' : '') + text.trim()
}
function parseMessages(value, isJSON) {
  if (typeof value !== 'string' || !value.trim()) throw Error('没有找到聊天文字')
  if (!isJSON) return value.trim()
  let data
  try { data = JSON.parse(value) } catch (_) { throw Error('聊天文件格式不正确') }
  if (!data || typeof data !== 'object') throw Error('没有找到聊天文字')
  const rows = Array.isArray(data) ? data : data.messages || data.result || (data.data && data.data.items) || [data]
  if (!Array.isArray(rows)) throw Error('没有找到聊天文字')
  const text = rows.map(message).filter(Boolean).join('\n')
  if (!text) throw Error('没有找到聊天文字')
  return text
}
function importFile(page, key) {
  if (page.data.busy || page.fileTask) return
  if (!wx.chooseMessageFile) return notify('当前微信版本请直接粘贴')
  const token = page.fileTask = {}
  const finish = () => {
    if (page.fileTask !== token || page.gone) return false
    page.fileTask = null
    return !page.data.busy
  }
  const fail = err => {
    if (finish() && !/cancel/i.test(err && err.errMsg || '')) notify('未能读取文件，请直接粘贴')
  }
  wx.chooseMessageFile({
    count: 1, type: 'file', extension: ['txt','json'], fail,
    success({ tempFiles }) {
      if (page.gone || page.fileTask !== token) return
      const file = tempFiles && tempFiles[0]
      if (!file || !file.path || !/\.(txt|json)$/i.test(file.name) || !(file.size > 0 && file.size <= 256 * 1024)) {
        if (finish()) notify('请选 256 KB 内的 TXT 或 JSON')
        return
      }
      wx.getFileSystemManager().readFile({
        filePath: file.path, encoding: 'utf8', fail,
        success({ data }) {
          if (!finish()) return
          let text
          try { text = parseMessages(data, /\.json$/i.test(file.name)) }
          catch (err) { return notify(err.message) }
          const merged = [page.data[key], text].filter(Boolean).join('\n')
          if (merged.length > 1500) return notify('合计超过 1500 字，请分段粘贴')
          if (key === 'input') page.setInput(merged)
          else if (key === 'chat') page.setChat(merged)
          else page.setData({ material: merged })
          notify('已带入文字，请核对后提交')
        }
      })
    }
  })
}
module.exports = { parseMessages, importFile }
