const { randomUUID, createHash } = require('node:crypto')
const day = 86400000
const offset = 8 * 3600000
const busy = '马哥还在处理上一条，请稍后再试'

function dailyLimit() {
  const raw = process.env.MAGE_AI_DAILY_LIMIT ?? '9999'
  if (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw))) {
    console.error('ai_quota_config_invalid')
    throw Error('服务暂时不可用，请稍后再试')
  }
  return Number(raw)
}

function canUseAI(owner) {
  return Boolean(process.env.DEEPSEEK_API_KEY?.trim() && process.env.DEEPSEEK_MODEL?.trim() &&
    (process.env.MAGE_ALLOWED_OPENIDS || '').split(',').map(s => s.trim()).includes(owner))
}

async function readDoc(ref) {
  try {
    const res = await ref.get()
    if (res.code || res.errCode || !('data' in res)) throw res
    return res.data
  } catch (err) {
    if ((err.code || err.errCode) === 'DOCUMENT_NOT_FOUND') return null
    throw err
  }
}

async function writeDoc(ref, value) {
  const res = await ref.set(value)
  if (res && (res.code || res.errCode)) throw res
}

function createId(owner, requestId) {
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{8,96}$/.test(requestId)) {
    throw Error('版本已更新，请重新进入小程序')
  }
  return createHash('sha256').update(owner + ':' + requestId).digest('hex').slice(0, 32)
}

// 每个账号每天一个文档。仅占用一个在途位置，超时崩溃后自动恢复。
// 额度以请求开始时的北京时间归属，模型请求放在事务外，避免事务重试重复调用。
async function generate({ db, owner, event, item, history, existingId }, save) {
  if (event.aiConsent !== true) throw Error('请先确认使用说明')
  if (!canUseAI(owner)) throw Error('当前暂未开通智能拆局')
  const max = dailyLimit()
  const now = Date.now()
  const start = now - (now + offset) % day
  const token = randomUUID()
  const key = owner + '_' + new Date(start + offset).toISOString().slice(0, 10).replace(/-/g, '')
  const quota = tx => tx.collection('mage_ai_quota').doc(key)
  const update = (ref, count, pending = null) =>
    writeDoc(ref, { count, pending, expiresAt: new Date(start + 2 * day) })
  const state = await db.runTransaction(async tx => {
    if (existingId) {
      const old = await readDoc(tx.collection('mage_cases').doc(existingId))
      if (old) {
        if (old.owner !== owner || old.input !== item.input || old.goal !== item.goal) throw Error('事项已更新，请返回列表重新打开')
        return { existing: old }
      }
    }
    const ref = quota(tx)
    const ledger = await readDoc(ref)
    const count = ledger == null ? 0 : ledger.count
    if (!Number.isSafeInteger(count) || count < 0) {
      console.error('ai_quota_record_invalid')
      throw Error('服务暂时不可用，请稍后再试')
    }
    if (count >= max) return { exhausted: true }
    if (ledger?.pending?.until > now) throw Error(busy)
    await update(ref, count, { token, until: now + 60000 })
    return { count }
  })
  if (state.existing) return state.existing
  if (state.exhausted) {
    // 主动重算时保留已有话术，避免用模板覆盖已生成的方案。
    if (['ai', 'ask', 'revise'].includes(event.action)) throw Error('今日深度拆局次数已用完，已保留当前方案')
    const flow = require('./flow')
    flow.replaceAdvice(item, { ...flow.plan(item, event.action === 'reply' ? event.form.reply.trim() : ''), quotaExhausted: true })
    await db.runTransaction(save)
    return
  }
  try {
    const records = await history()
    const flow = require('./flow')
    const advice = await require('./advice').getAdvice(item, records, event.profile, event)
    if (advice.missing) {
      item.status = 'draft'
      item.evidence = advice.missing.map(text => ({ status: '待确认', text, question: text }))
    } else if (event.action === 'ask') flow.answer(item, event.form.question.trim(), advice.answer)
    else {
      flow.replaceAdvice(item, advice)
      if (advice.personHint) item.personHint = advice.personHint
      if (advice.projectHint) item.projectHint = advice.projectHint
    }
    await db.runTransaction(async tx => {
      const ref = quota(tx)
      const current = await readDoc(ref)
      if (current?.pending?.token !== token || current.count !== state.count) throw Error(busy)
      // 先完成业务读写，再提交扣次。版本冲突、保存失败一起回滚。
      await save(tx)
      await update(ref, current.count + 1)
    })
  } catch (err) {
    try {
      await db.runTransaction(async tx => {
        const ref = quota(tx)
        const current = await readDoc(ref)
        if (current?.pending?.token === token) await update(ref, current.count)
      })
    } catch (_) { console.warn('ai_reservation_release_failed') }
    throw err
  }
}

module.exports = { canUseAI, generate, createId, readDoc, writeDoc }
