const cloud = require('@cloudbase/node-sdk')
const flow = require('./flow')
let db, app
function cloudApp() {
  if (!app) app = cloud.init({ env: process.env.TCB_ENV || cloud.SYMBOL_CURRENT_ENV })
  return app
}
function database() {
  if (!db) db = cloudApp().database()
  return db
}
const workspace = require('./workspace')
const cases = 'mage_cases'
const turns = 'mage_turns'
const exportBatchSize = 6
const validId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,64}$/.test(id)
const conflict = '事项已更新，请返回列表重新打开'

const { canUseAI, generate, createId, readDoc, writeDoc } = require('./ai-quota')

async function history(owner, item, limit = 40) {
  if (!item.count) return []
  let query = database().collection(turns).where({ owner, caseId: item._id }).orderBy('seq', 'asc')
  if (item.count > limit) query = query.skip(item.count - limit)
  const rows = await query.limit(limit).get()
  return rows.data.filter(row => row.seq <= item.count)
}

function publicItem(record) {
  const { owner, _openid, ...item } = record
  return item
}

const listFields = { personHint: true, projectHint: true, eventId: true, sentAt: true, title: true, status: true, updated: true, person: true, project: true, goal: true, count: true }

// 首批若大多是结案记录，只补查可能进入首页前三的状态。普通分页不受影响。
async function olderCandidates(table, owner, page) {
  const queries = []
  let remaining = 3
  for (const status of ['active', 'draft', 'waiting']) {
    const loaded = page.filter(row => row.status === status).length
    remaining -= loaded
    if (remaining <= 0) break
    queries.push(table.where({ owner, status }).orderBy('updated', 'desc')
      .skip(loaded).limit(remaining).field(listFields).get())
  }
  const pages = await Promise.all(queries)
  return pages.reduce((rows, result) => rows.concat(result.data.map(publicItem)), [])
}

// 备份按列表顺序返回。每批限制事项数和总轮次，任一记录缺失都不交付部分结果。
async function readBatch(db, owner, ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > exportBatchSize ||
      !ids.every(validId) || new Set(ids).size !== ids.length) throw Error('事项不存在')
  const found = await db.collection(cases).where({ owner, _id: db.command.in(ids) }).limit(ids.length).get()
  const byId = new Map(found.data.map(row => [row._id, { item: publicItem(row), turns: [] }]))
  if (byId.size !== ids.length) throw Error('事项不存在')
  const count = found.data.reduce((sum, item) => sum + item.count, 0)
  if (count > 40) throw Error(conflict)
  if (count) {
    const result = await db.collection(turns).where({ owner, caseId: db.command.in(ids) }).limit(41).get()
    for (const row of result.data) byId.get(row.caseId).turns.push(publicItem(row))
    for (const { item, turns } of byId.values()) {
      turns.sort((a, b) => a.seq - b.seq)
      if (turns.length !== item.count || turns.some((row, i) => row.seq !== i + 1)) throw Error(conflict)
    }
  }
  return { records: ids.map(id => byId.get(id)) }
}

function bookRef(db, owner) {
  return db.collection('mage_workspace').doc(createId(owner, 'workspace'))
}
async function ownBook(ref, owner) {
  const saved = await readDoc(ref)
  if (saved && saved.owner !== owner) throw Error('不支持此操作')
  return saved ? saved.book : workspace.empty()
}
async function execute(event, owner, legacyClient) {
  if (event.action === 'modelStatus') {
    const name = process.env.DEEPSEEK_MODEL
    return { model: canUseAI(owner) && /^deepseek-[\w.-]{1,48}$/i.test(name) ? name : 'DeepSeek' }
  }
  if (event.action === 'readBatch') return readBatch(database(), owner, event.ids)
  if (event.action === 'book' || event.action === 'updateBook') {
    const db = database()
    if (event.action === 'book') return { book: await ownBook(bookRef(db, owner), owner) }
    return db.runTransaction(async tx => {
      const ref = bookRef(tx, owner)
      const old = await ownBook(ref, owner)
      const book = workspace.update(old, event.version, event.form)
      if (event.form.caseId) {
        const row = await readDoc(tx.collection(cases).doc(event.form.caseId))
        if (!row || row.owner !== owner) throw Error('事项不存在')
      }
      await writeDoc(ref, { owner, book })
      return { book }
    })
  }
  const { action, id, form = {}, version } = event
  if (!['capture', 'align', 'compose', 'notes', 'shelve', 'edit', 'undo', 'ask', 'revise', 'create', 'read', 'list', 'delete', 'confirm', 'sent', 'reply', 'close', 'reopen', 'ai'].includes(action)) {
    throw Error('不支持此操作')
  }
  const db = database()
  const table = db.collection(cases)
  if (action === 'list') {
    const offset = Number.isSafeInteger(event.offset) && event.offset >= 0 ? event.offset : 0
    const { data } = await table.where({ owner }).orderBy('updated', 'desc')
      .skip(offset).limit(50).field(listFields).get()
    const items = data.map(publicItem)
    const page = { items }
    if (event.withSummary === true && !offset) page.exportBatchSize = exportBatchSize
    if (event.withSummary === true && !offset && items.length === 50) {
      try {
        page.extra = await olderCandidates(table, owner, items)
      } catch (error) {
        // 未建组合索引的环境仍可由客户端按原路径继续翻页。
        console.warn('summary_fallback')
      }
    }
    return page
  }
  if (action === 'capture') {
    const key = createId(owner, event.requestId)
    const record = { ...flow.draft(form), owner, updated: Date.now() }
    const saved = await db.runTransaction(async tx => {
      const ref = tx.collection(cases).doc(key)
      const old = await readDoc(ref)
      if (old) {
        if (old.owner !== owner || old.input !== record.input || old.status !== 'draft') throw Error(conflict)
        return old
      }
      await writeDoc(ref, record)
      return record
    })
    return { item: publicItem({ ...saved, _id: key }), turns: [] }
  }
  if (action === 'create') {
    const record = { ...flow.create(form, legacyClient), owner, updated: Date.now() }
    if (legacyClient || record.status === 'draft') {
      const added = await db.runTransaction(tx => tx.collection(cases).add(record))
      return { item: publicItem({ ...record, _id: added.id }), turns: [] }
    }
    const newId = createId(owner, event.requestId)
    const existing = await generate({
      db, owner, event, item: record, history: () => [], existingId: newId
    }, async tx => {
      const ref = tx.collection(cases).doc(newId)
      if (await readDoc(ref)) throw Error(conflict)
      await writeDoc(ref, record)
    })
    if (existing) return { item: publicItem({ ...existing, _id: newId }), turns: await history(owner, { ...existing, _id: newId }) }
    return { item: publicItem({ ...record, _id: newId }), turns: [] }
  }
  if (!validId(id)) throw new Error('事项不存在')
  const found = await table.where({ owner, _id: id }).limit(1).get()
  const current = found.data[0]
  if (!current) throw new Error('事项不存在')
  if (action === 'delete') {
    if (!Number.isSafeInteger(version) || current.version !== version) throw new Error(conflict)
    // 每件事最多 40 轮。事务内只按文档 ID 操作，父记录的版本也保护轮次集合。
    const rows = await db.collection(turns).where({ owner, caseId: id }).limit(41).get()
    if (rows.data.length > 40 || rows.data.length < current.count) throw new Error(conflict)
    await db.runTransaction(async tx => {
      const ref = tx.collection(cases).doc(id)
      const latest = (await ref.get()).data
      if (!latest || latest.owner !== owner || latest.version !== version) throw new Error(conflict)
      const refs = rows.data.map(row => tx.collection(turns).doc(row._id))
      for (const child of refs) {
        const { data } = await child.get()
        if (!data || data.owner !== owner || data.caseId !== id) throw new Error(conflict)
      }
      const refBook = bookRef(tx, owner)
      const detached = workspace.detach(await ownBook(refBook, owner), id)
      if (detached) await writeDoc(refBook, { owner, book: detached })
      for (const child of refs) await child.remove()
      await ref.remove()
    })
    return { deleted: true }
  }
  if (action === 'read') return { item: publicItem(current), turns: await history(owner, current) }
  if (current.version !== version) throw new Error(conflict)
  // 轮次只追加。版本和轮数都匹配时，普通状态更新无需再读、再传已有历史。
  const incremental = Number.isSafeInteger(event.knownTurns) && event.knownTurns === current.count
  const generates = !legacyClient && ['ai', 'confirm', 'reply', 'ask', 'revise', 'compose'].includes(action)
  if (action === 'ai' && (current.status !== 'active' || !flow.ready(current))) throw new Error('当前状态无法重新拆局')
  const { result, turn } = action === 'ai'
    ? { result: { ...current, version: version + 1 } }
    : flow.change(current, action, form, !generates)
  const records = incremental ? [] : await history(owner, current)
  const save = async transaction => {
    result.updated = Date.now()
    const ref = transaction.collection(cases).doc(id)
    const latest = (await ref.get()).data
    if (!latest || latest.owner !== owner || latest.version !== version) throw new Error(conflict)
    const { _id, ...data } = result
    await writeDoc(ref, data)
    if (turn) {
      await writeDoc(transaction.collection(turns).doc(id + '_' + turn.seq), {
        ...turn, caseId: id, owner, updated: result.updated
      })
    }
  }
  if (generates) {
    await generate({
      db, owner, event, item: result,
      history: async () => {
        // 增量响应只影响前端传输。模型仍需服务端历史和刚提交的新一轮。
        const limit = require('./advice').contextTurns - (turn ? 1 : 0)
        const prior = incremental ? await history(owner, current, limit) : records
        return turn ? [...prior, turn] : prior
      }
    }, save)
  } else {
    await db.runTransaction(save)
  }
  if (incremental) return { item: publicItem(result), appendTurns: true, turns: turn ? [turn] : [] }
  return { item: publicItem(result), turns: turn ? [...records, turn] : records }
}

exports.main = async (event = {}, context) => {
  // 只采信微信注入的身份。业务参数中的 owner 和 OPENID 均忽略。
  const { WX_OPENID: OPENID, WX_APPID: APPID } = cloud.getCloudbaseContext()
  if (!OPENID || !APPID || APPID !== process.env.MAGE_APPID) {
    return { ok: false, message: '请从当前小程序打开' }
  }
  try {
    // 1.0.1230 仍在使用原来的模板接口。只兼容旧操作名且未携带 AI 协议的请求；
    // advise 请求即使缺少授权，也不能降级到这条路径或将材料发送给模型。
    const legacyClient = ['create', 'confirm', 'reply'].includes(event.action) &&
      event.aiConsent === undefined && event.aiProtocol === undefined && event.requestId === undefined
    if (event.action === 'advise') {
      if (!['create', 'confirm', 'reply'].includes(event.operation)) throw Error('不支持此操作')
      event = { ...event, action: event.operation }
    }
    const result = await execute(event, OPENID, legacyClient)
    return { ok: true, ai: (event.aiProtocol === 1 || event.aiConsent === true) && canUseAI(OPENID), ...result, turns: (result.turns || []).map(publicItem) }
  } catch (error) {
    const message = String(error?.message || '')
    if (event.action === 'create' && message === '马哥暂时没响应，已保留原方案') {
      return { ok: false, message: '马哥暂时没响应，已保留你填的内容，请重试' }
    }
    const code = String(error?.code || error?.errCode || '').slice(0, 64)
    if (/MISSING_CREDENTIALS|INVALID_CREDENTIALS|missing secretId|CLOUDBASE_APIKEY/i.test(code + message)) {
      console.error('mageCases_credentials_missing')
      return { ok: false, message: '服务正在准备中，请稍后再试' }
    }
    if (/COLLECTION_NOT_EXIST|collection (?:does )?not exist|DATABASE_COLLECTION_NOT_EXIST/i.test(code + message)) {
      console.error('mageCases_collection_missing')
      return { ok: false, message: '服务正在准备中，请稍后再试' }
    }
    const safe = flow.safeCaseMessage.test(message)
    if (!safe) console.error('mageCases_error')
    return { ok: false, message: safe ? message : '服务开小差了，请稍后再试' }
  }
}
