const { safeCaseMessage, labels, create, change, plan } = require('./flow')
const workspace = require('./workspace')
const unverified = '未单独核实'
const key = 'mage.demo.cases.v2'
const storageMode = () => getApp().globalData.mode

function readLocalData() {
  try {
    const data = wx.getStorageSync(key) || { items: [], logs: {} }
    if (!Array.isArray(data.items) || !data.logs) throw Error()
    return data
  } catch (_) { throw Error('没能读写记录，请检查手机存储空间后重试') }
}

// 不在前台缓存原文、历史或可写的存储对象。
function localIndex() {
  const data = readLocalData()
  const rows = data.items.map(({ _id, title, status, updated, person, project, goal, count, eventId, sentAt }) =>
    ({ _id, title, status, updated, person, project, goal, count, eventId, sentAt }))
  return { rows: rows.sort((a, b) => b.updated - a.updated), book: data.book || workspace.empty() }
}

function localPage(rows, offset, withSummary) {
  const items = rows.slice(offset, offset + 50)
  if (!withSummary || offset) return { items }
  const extra = []
  const remaining = { active: 3, draft: 3, waiting: 3 }
  for (let i = 50; i < rows.length && extra.length < 9; i++) {
    const row = rows[i]
    if (remaining[row.status] > 0) {
      extra.push(row)
      remaining[row.status]--
    }
  }
  return { items, extra }
}

function local({ action, form, id, version, knownTurns, offset = 0, withSummary }) {
  if (action === 'list') return localPage(localIndex().rows, offset, withSummary)
  const data = readLocalData()
  if (action === 'book') return { book: data.book || workspace.empty() }
  if (action === 'updateBook') {
    if (form.caseId && !data.items.some(r => r._id === form.caseId)) throw Error('事情不存在')
    data.book = workspace.update(data.book || workspace.empty(), version, form)
    wx.setStorageSync(key, data)
    return { book: data.book }
  }
  let item, appended
  if (action === 'create' || action === 'capture') {
    item = { ...create(form), _id: Date.now().toString(36) + Math.random().toString(36).slice(2) }
    data.items.push(item)
    data.logs[item._id] = []
  } else {
    item = data.items.find(row => row._id === id)
    if (!item) throw new Error('事情不存在')
    if (action === 'read') return { item, turns: data.logs[id] }
    if (item.version !== version) throw new Error('请返回事情列表重新打开')
    if (action === 'delete') {
      data.items = data.items.filter(row => row._id !== id)
      delete data.logs[id]
      const detached = workspace.detach(data.book, id)
      if (detached) data.book = detached
      wx.setStorageSync(key, data)
      return { deleted: true }
    }
    const { result, turn } = change(item, action, form)
    if (Number.isSafeInteger(knownTurns) && knownTurns === item.count &&
        knownTurns === data.logs[id].length) appended = turn ? [turn] : []
    Object.assign(item, result)
    if (turn) data.logs[id].push(turn)
  }
  item.updated = Date.now()
  wx.setStorageSync(key, data)
  if (appended) return { item, appendTurns: true, turns: appended }
  return { item, turns: data.logs[item._id] }
}

async function request(data, mode = storageMode()) {
  if (data.action === 'updateBook') {
    const app = getApp()
    app.bookWrites = (app.bookWrites || 0) + 1
    app.bookRevision = {}
    try { return await execute(data, mode) } finally {
      app.bookWrites--
      app.bookRevision = {}
    }
  }
  const writes = !['read', 'readBatch', 'list', 'book', 'modelStatus', 'chatVision'].includes(data.action)
  if (!writes) return execute(data, mode)
  const app = getApp()
  if (mode === 'cloud' && ['create', 'confirm', 'reply', 'ai', 'ask', 'revise', 'compose'].includes(data.action)) {
    data = { ...data, aiConsent: true, profile: readProfile() }
    if (data.action === 'create') data.reviewFacts = true
  }
  // 旧视图和在写入期间取得的快照都不能作为刷新或翻页的基准。
  app.caseWrites = (app.caseWrites || 0) + 1
  app.caseRevision = {}
  app.caseList = app.newCase = null
  try {
    return await execute(data, mode)
  } finally {
    // 请求超时或写入期间启动的列表查询也不能继续复用。
    app.caseWrites--
    app.caseRevision = {}
    app.caseList = null
  }
}

// 成功响应也可能不完整，不能清空输入后才在页面里发现缺少事项。
function validResult({ action, id, knownTurns }, result) {
  if (action === 'modelStatus') return typeof result.ai === 'boolean' && typeof result.model === 'string'
  if (action === 'chatVision') return true // 识图模块单独校验气泡
  if (action === 'book' || action === 'updateBook') {
    const book = result.book
    return book && Number.isSafeInteger(book.version) && ['people','projects','relations','events'].every(k => Array.isArray(book[k]))
  }
  if (action === 'readBatch') return Array.isArray(result.records) &&
    result.records.every(record => record && validResult({ action: 'read' }, record))
  if (action === 'delete') return result.deleted === true
  if (action === 'list') {
    const rows = values => Array.isArray(values) && values.every(row => row && typeof row === 'object')
    return rows(result.items) && (result.extra == null || rows(result.extra))
  }
  const { item, turns, appendTurns } = result
  if (!item || item._id == null || !Array.isArray(turns)) return false
  if (!appendTurns) return true
  // 只有当前事项的连续增量可以追加。旧版服务返回的完整历史仍整体替换。
  const added = action === 'reply' ? 1 : 0
  return appendTurns === true && item._id === id && Number.isSafeInteger(knownTurns) &&
    item.count === knownTurns + added && turns.length === added &&
    (!added || (turns[0] && turns[0].seq === item.count))
}

async function execute(data, mode) {
  if (mode !== 'cloud' || !data.aiConsent) return transport(data, mode)
  const audit = require('./audit')
  try {
    const res = await transport(data, mode)
    audit.record(data.action, res.item && res.item.advice && res.item.advice.quotaExhausted ? '额度用完' : '完成')
    return res
  } catch (error) {
    audit.record(data.action, '未确认成功')
    throw error
  }
}

async function transport(data, mode) {
  if (mode === 'local') {
    try { return local(data) }
    catch (error) {
      const message = error && error.message
      if (safeCaseMessage.test(message) || message === '事情不存在' || message === '请返回事情列表重新打开') throw error
      throw new Error('没能读写记录，请检查手机存储空间后重试')
    }
  }
  let result
  try {
    getApp().connect()
    const name = data.action === 'chatVision' ? 'mageChatOcr' : 'mageCases'
    // 使用独立的操作名，旧版云函数会拒绝请求，避免静默写入旧模板。
    const payload = ['create', 'confirm', 'reply'].includes(data.action)
      ? { ...data, action: 'advise', operation: data.action } : data
    const response = await wx.cloud.callFunction({ name, data: name === 'mageCases' ? { ...payload, aiProtocol: 1 } : payload })
    result = response && response.result
  } catch (error) {
    if (data.action === 'chatVision') throw require('./ocr-error').uploadError(error, (data.imageBase64 || '').length)
    const message = [error && error.code, error && error.errCode, error && error.errMsg,
      error && error.message, typeof error === 'string' ? error : ''].join(' ')
    const code = require('./ocr-error').diagnosticCode(error)
    console.warn('cloud_call_failed', data.action, code)
    if (/timeout|timed out|超时/i.test(message)) {
      throw new Error('请求超时了，请刷新看看是否已保存')
    }
    if (code === '-501000' || /ENV_NOT_FOUND|INVALID_ENV|invalid env|环境不存在|FUNCTION_NOT_FOUND|function not found|函数不存在|没有云开发能力|未初始化/i.test(message)) {
      throw new Error('服务暂时不可用，请稍后再试')
    }
    throw new Error('网络不太稳，请稍后重试')
  }
  if (data.action === 'chatVision' && (!result || result.ok !== true)) {
    throw require('./ocr-error').businessError(result)
  }
  if (result && !result.ok && result.message === '不支持此操作' && ['create', 'confirm', 'reply'].includes(data.action)) {
    throw new Error('服务正在升级中，请稍后再试')
  }
  if (!result || result.ok !== true || !validResult(data, result)) {
    const message = result && result.ok === false && result.message
    if (typeof message === 'string' && safeCaseMessage.test(message)) throw new Error(message)
    console.warn('unexpected_service_response', data.action)
    throw new Error('操作没成功，请稍后再试')
  }
  return result
}

function displayDate(updated, now = Date.now()) {
  const date = new Date(updated)
  const today = new Date(now)
  const two = n => String(n).padStart(2, '0')
  if (date.toDateString() === today.toDateString()) {
    return '今天 ' + two(date.getHours()) + ':' + two(date.getMinutes())
  }
  const year = date.getFullYear() === today.getFullYear() ? '' : date.getFullYear() + '年'
  today.setDate(today.getDate() - 1)
  if (date.toDateString() === today.toDateString()) return '昨天'
  return year + (date.getMonth() + 1) + '月' + date.getDate() + '日'
}
function present(item) {
  // 旧版云函数确认草稿时要求 facts 非空。此标记不代表用户确认了聊天内容。
  if (item.facts === unverified) {
    item = { ...item, facts: '' }
    if (!item.count && item.advice && !item.advice.quotaExhausted && item.advice.source === '本地模板') {
      item.advice = plan(item, '')
    }
  }
  return { ...item, label: labels[item.status], date: displayDate(item.updated) }
}
function notify(message) {
  wx.showToast({ title: message, icon: 'none' })
}
const { cleanProfile } = require('./profile')
const profileKey = 'mage.demo.profile.v1'
function readProfile() {
  try { return cleanProfile(wx.getStorageSync(profileKey)) }
  catch (_) { return cleanProfile() }
}
function saveProfile(value) {
  wx.setStorageSync(profileKey, cleanProfile(value))
}
module.exports = { readLocalData, localIndex, localPage, caseKey: key, readProfile, saveProfile, request, storageMode, present, displayDate, notify, unverified }
