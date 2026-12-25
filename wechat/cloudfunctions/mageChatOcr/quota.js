const { createHash } = require('node:crypto')
const minute = 60000
const day = 24 * 60 * minute
const windowMs = 45000
const buckets = new Map()

function limitOf(value) {
  const n = Number(value)
  return /^\d+$/.test(value) && Number.isSafeInteger(n) ? n : 30
}

const hash = value => createHash('sha256').update(value).digest('hex')

function operation({ action, requestId, imageBase64, retry }) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,96}$/.test(requestId)) return null
  return { key: hash((action === 'chatVision' ? 'vision:' : '') + requestId + ':' + imageBase64), id: hash(requestId), retry: retry === true }
}

function ledger(data, now) {
  const { count, recent = [], spent = [] } = data || { count: 0 }
  if (!Number.isSafeInteger(count) || count < 0) throw Error('invalid_quota')
  const pending = recent.filter(entry => entry.until > now)
  const used = spent.filter(entry => entry.until > now)
  return { count, recent: pending, spent: used, dirty: pending.length !== recent.length || used.length !== spent.length }
}

// 同图同 ID 的首请求和自动重试可任意顺序到达。配对后移除图像摘要，
// 只留下短期的请求 ID 摘要，防止重复提交首请求重新获得豁免。
function advance(ledgers, max, op, now) {
  const current = ledgers[0]
  const eligible = op && !ledgers.some(l => l.spent.some(r => r.id === op.id))
  const source = eligible && ledgers.find(l => l.recent.some(r => r.key === op.key))
  if (source) {
    const entry = source.recent.find(r => r.key === op.key)
    if (!!entry.retry !== op.retry && entry.until <= now + 2 * windowMs) {
      source.recent.splice(source.recent.indexOf(entry), 1)
      source.spent.push({ id: op.id, until: Math.max(entry.until, now + windowMs) })
      source.dirty = true
      return true
    }
  }
  if (current.count >= max) return false
  if (eligible && !source) current.recent.push({ key: op.key, retry: op.retry, until: now + windowMs })
  current.count++
  current.dirty = true
  return true
}

function fallback(owner, op, now) {
  for (const [id, bucket] of buckets) {
    if (bucket.end + windowMs <= now) buckets.delete(id)
  }
  const previous = buckets.get(owner)
  const current = ledger(previous, now)
  current.end = previous && previous.end
  if (!previous || previous.end <= now) {
    current.end = now + minute
    current.count = 0
  }
  const allowed = advance([current], 6, op, now)
  buckets.set(owner, current)
  return allowed ? null : 'OCR_MINUTE_LIMIT'
}

function missingCollection(err) {
  const message = [err.message, err.errMsg].filter(Boolean).join(' ').trim()
  if (/permission|denied|forbidden|unauthori[sz]ed|权限/i.test(message)) return false
  const codes = [err.code, err.errCode].filter(code => code != null && code !== '')
  if (codes.length) return codes.every(code => /^(?:DATABASE_)?COLLECTION_NOT_EXIST(?:S)?$/.test(code))
  return /^collection (?:mage_ocr_quota )?(?:does not exist|not exist)\.?$/i.test(message)
}

// 新用户或跨日后尚未建档。只将单条文档缺失视作零次，权限、集合及事务错误继续上抛。
async function readQuota(ref) {
  try {
    const result = await ref.get()
    if (result.code || result.errCode || !('data' in result)) throw result
    return result.data
  } catch (error) {
    if ((error.code || error.errCode) === 'DOCUMENT_NOT_FOUND') return null
    throw error
  }
}

async function reserve(database, owner, event, now = Date.now()) {
  const limit = limitOf(process.env.MAGE_OCR_DAILY_LIMIT)
  if (!limit) return null
  const op = operation(event)
  const offset = 8 * 3600000
  const midnight = now - (now + offset) % day
  const starts = [midnight]
  // 最迟可在第 45 秒配对，此后还须保护 45 秒，防止跨日重放。
  // 前后日期都必须可见，兼容事务逆序提交。
  if (op && now - midnight < 2 * windowMs) starts.push(midnight - day)
  if (op && midnight + day - now < 2 * windowMs) starts.push(midnight + day)
  try {
    return await database().runTransaction(async tx => {
      const docs = []
      for (const start of starts) {
        const stamp = new Date(start + offset).toISOString().slice(0, 10).replace(/-/g, '')
        const ref = tx.collection('mage_ocr_quota').doc(owner + '_' + stamp)
        const state = ledger(await readQuota(ref), now)
        docs.push({ ref, expiresAt: new Date(start + 2 * day), state })
      }
      const allowed = advance(docs.map(doc => doc.state), limit, op, now)
      for (const { ref, expiresAt, state } of docs) {
        if (!state.dirty) continue
        const { count, recent, spent } = state
        const write = await ref.set({ count, recent, spent, expiresAt })
        if (write && (write.code || write.errCode)) throw write
      }
      return allowed ? null : 'OCR_DAILY_LIMIT'
    })
  } catch (err) {
    if (!missingCollection(err)) throw err
    console.warn('ocr_quota_collection_missing')
    return fallback(owner, op, now)
  }
}
module.exports = { reserve }
