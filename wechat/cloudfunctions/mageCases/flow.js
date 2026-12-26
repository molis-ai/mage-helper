// 客户端本机演示与云函数复用同一份状态规则。
const { sceneAdvice, restyle, plays } = require('./engine')
const labels = { draft: '待确认', active: '待行动', waiting: '等回复', closed: '已结案' }

function required(value, limit, label) {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (!clean || clean.length > limit) throw new Error('请检查' + label + '（1–' + limit + '字）')
  return clean
}

const speakers = ['双方对话', '主要是我', '主要是对方']
function sceneName(value) {
  if (!value) return ''
  if (!plays.some(play => play.label === value)) throw Error(invalid)
  return value
}
// 旧记录的材料仍按字符串数组读取。归属与原文一起校验、一起增删。
function sources(form) {
  const materials = list(form.materials, 10, raw => required(raw, 1500, '事情描述'))
  const roles = form.speakers == null ? materials.map(() => speakers[0]) : form.speakers
  if (!Array.isArray(roles) || roles.length !== materials.length || roles.some(r => !speakers.includes(r))) throw Error(invalid)
  return { materials, speakers: roles.slice() }
}

function draft(form) {
  const input = required(form.input, 1500, '事情描述')
  const context = form.materials ? sources(form) : {}
  const caption = form.chatOnly === true && context.materials && context.materials[0] || input
  return {
    ...(typeof form.eventId === 'string' && /^[a-z0-9_-]{1,64}$/i.test(form.eventId) ? { eventId: form.eventId } : {}),
    ...(form.draftGoal ? { goal: required(form.draftGoal, 300, '目标') } : {}),
    ...(form.scene ? { scene: sceneName(form.scene) } : {}),
    ...context,
    input, title: Array.from(caption.split(/[。！？\n]/)[0] || caption).slice(0, 28).join(''),
    person: (form.person || '').trim().slice(0, 40),
    project: (form.project || '').trim().slice(0, 60),
    idea: (form.idea || '').trim().slice(0, 40),
    status: 'draft', version: 1, count: 0
  }
}

// 兼容尚未升级的客户端，它们仍会先建草稿再单独确认。
function create(form, useTemplate = true) {
  const item = draft(form)
  if (form.goal === undefined) return item
  item.goal = required(form.goal, 300, '沟通目标')
  item.status = 'active'
  if (useTemplate) item.advice = plan(item, '')
  return item
}

const goals = {
  '看懂对方': {
    judge: '先核对你听到的意思，给对方留出解释的空间。',
    steps: ['找出你最拿不准的那句话', '请对方说说最在意的部分'],
    speech: '我怕自己理解偏了，你刚才说的这件事，最在意的是哪一点？'
  },
  '高情商回复': {
    judge: '先回应对方的关切，再问清楚对方期待你怎么做。',
    steps: ['接住对方刚才表达的感受', '问一句对方希望你做什么'],
    speech: '谢谢你愿意跟我说这些。我想听听，你希望我接下来怎么做？'
  },
  '推进事情': {
    judge: '把讨论落到一个明确的下一步。',
    steps: ['商量先做哪一件事', '约定负责人和下次同步时间'],
    speech: '咱们先定一下下一步吧。你觉得哪件事最优先，由谁来跟进，什么时候再碰一下？'
  },
  '缓和关系': {
    judge: '先让对方有机会把话说完，再解释你的想法。',
    steps: ['表达愿意听的态度', '听完后再核对有没有误会'],
    speech: '我挺在意咱们之间的沟通。你愿意跟我说说刚才的感受吗？我想先听听你的想法。'
  },
  '委婉拒绝': {
    judge: '简短说明你的决定，避免留下含糊的承诺。',
    steps: ['先感谢对方的邀请或信任', '明确说出这次无法答应'],
    speech: '谢谢你想到我。考虑了一下，这次我没办法答应，希望你能理解。'
  },
  '维护利益': {
    judge: '把双方的约定和边界说清楚，再决定是否接受调整。',
    steps: ['核对已经说好的范围', '确认变化带来的影响和各自承担的部分'],
    speech: '我想先把双方各自负责的部分核对一下。如果要调整，我们能不能先把具体影响和承担方式说清楚？'
  }
}
const goalOptions = Object.keys(goals)

function plan(item, reply) {
  if (!reply && goalOptions.includes(item.goal)) {
    const preset = goals[item.goal]
    return { ...preset, steps: preset.steps.slice(), source: '本地模板', caution: '发出前核对人名、时间和承诺。' }
  }
  return sceneAdvice(item, reply)
}

const pending = item => (item.evidence || []).some(f => f.status === '待确认')
const ready = item => !!(item.goal || '').trim() && !pending(item)
const invalid = '请检查填写内容或长度'
function text(value, limit) {
  if (value == null) return ''
  if (typeof value !== 'string' || value.trim().length > limit) throw Error(invalid)
  return value.trim()
}
function list(values, limit, normalize) {
  if (!Array.isArray(values) || values.length > limit) throw Error(invalid)
  return values.map(normalize)
}

function alignment(form) {
  const title = text(form.title, 80)
  if (!title) throw Error('请填写事情标题')
  const evidence = list(form.evidence, 15, fact => {
    const value = text(fact && fact.text, 500)
    if (!value || !['已确认', '推测', '待确认'].includes(fact.status)) throw Error(invalid)
    const question = text(fact.question, 500)
    if (question && fact.status === '已确认' && value === question) throw Error('先回答问题，再标为已确认')
    return { status: fact.status, text: value, ...(question ? { question } : {}) }
  })
  return {
    title, evidence, ...sources(form), scene: sceneName(form.scene), goal: text(form.goal, 300), notes: text(form.notes, 1000),
    person: text(form.person, 40), project: text(form.project, 60), idea: text(form.idea, 40),
    facts: evidence.filter(f => f.status === '已确认').map(f => f.text).join('\n'),
    unknown: evidence.filter(f => f.status === '待确认').map(f => f.text).join('\n')
  }
}

// 改稿保留最近 12 个不同版本。恢复过去的版本也可以撤回。
function remember(item, speech) {
  if (!speech) return
  item.history = [speech, ...(item.history || []).filter(s => s !== speech)].slice(0, 12)
}
function saveSpeech(item, speech) {
  const previous = item.edited || (item.advice && item.advice.speech)
  if (previous !== speech) remember(item, previous)
  item.edited = speech
}
function replaceAdvice(item, advice) {
  if (item.edited || item.advice) remember(item, item.edited || item.advice.speech)
  item.edited = ''
  item.advice = advice
}
function answer(item, question, answerText) {
  item.questions = [...(item.questions || []), { question, answer: answerText }].slice(-8)
}
function change(item, action, form = {}, useTemplate = true) {
  const result = { ...item, version: item.version + 1 }
  let turn
  if (['align', 'compose'].includes(action) && ['draft', 'active'].includes(item.status)) {
    Object.assign(result, alignment(form))
    if (action === 'compose' && !ready(result)) throw Error('请先选目标并核对待确认事实')
    if (form.speech && item.status === 'active') saveSpeech(result, required(form.speech, 1200, '实际发送的话'))
    result.status = action === 'compose' ? 'active' : 'draft'
    if (useTemplate && action === 'compose') replaceAdvice(result, plan(result, ''))
  } else if (action === 'notes') {
    result.notes = text(form.notes, 1000)
    if (form.materials) Object.assign(result, sources(form))
  } else if (item.status === 'draft' && action === 'confirm' && !item.evidence) {
    result.facts = required(form.facts, 1000, '已确认事实')
    result.goal = required(form.goal, 300, '目标')
    result.unknown = (form.unknown || '').trim().slice(0, 500)
    if (useTemplate) result.advice = plan(result, '')
    result.status = 'active'
  } else if (item.status === 'active' && ['edit', 'sent', 'revise', 'ask'].includes(action)) {
    if (!ready(item)) throw Error('请先选目标并核对待确认事实')
    if (action === 'ask') {
      const question = required(form.question, 300, '问题')
      if (useTemplate) {
        const advice = item.advice
        const reply = /风险|小心|注意|坑/.test(question) ? advice.caution
          : /为什么|怎么想|判断/.test(question) ? advice.judge : advice.steps.join('。')
        answer(result, question, reply || advice.judge)
      }
    } else {
      const speech = required(form.speech, 1200, '实际发送的话')
      saveSpeech(result, speech)
      if (action === 'sent') {
        result.sent = speech
        result.status = 'waiting'
        result.sentAt = Date.now()
      }
      if (action === 'revise') {
        const style = required(form.style, 300, '要求')
        if (useTemplate) {
          const next = restyle(speech, style)
          if (next === speech) throw Error('这句暂无本地改写，请直接编辑')
          saveSpeech(result, next)
        }
      }
    }
  } else if (item.status === 'waiting' && action === 'undo') {
    result.status = 'active'
    result.edited = item.sent
    result.sent = ''
    result.sentAt = 0
  } else if (item.status === 'waiting' && action === 'reply') {
    if (item.count >= 40) throw new Error('每件事最多记录 40 轮')
    const reply = required(form.reply, 1200, '对方回复')
    result.count++
    turn = { seq: result.count, speech: item.sent, reply }
    if (useTemplate) replaceAdvice(result, plan(result, reply))
    result.status = 'active'
  } else if ((['waiting', 'active'].includes(item.status) && action === 'close') ||
      (item.status !== 'closed' && action === 'shelve')) {
    if (item.status === 'active' && form.speech) saveSpeech(result, required(form.speech, 1200, '实际发送的话'))
    result.outcome = action === 'shelve' ? '暂时搁置' : required(form.outcome, 800, '实际结果')
    result.review = { used: text(form.used, 300), counterpart: text(form.counterpart, 500) }
    result.closedFrom = item.status
    result.status = 'closed'
  } else if (item.status === 'closed' && action === 'reopen') {
    if (item.outcome) {
      result.reviews = [{ outcome: item.outcome, ...(item.review || {}), at: item.updated }, ...(item.reviews || [])].slice(0, 12)
    }
    result.status = item.closedFrom || 'active'
    result.closedFrom = ''
    result.outcome = ''
    result.review = null
  } else {
    throw new Error('状态已变化，请刷新')
  }
  return { result, turn }
}

// 只展示约定的业务提示，旧服务和第三方异常不能把排障信息带到页面上。
const safeCaseMessage = /^(?:先回答问题，再标为已确认|资料已变化，请刷新后再操作|已记录这条关系|请检查日程起止时间|请填写名称|资料空间已满，请先整理旧记录|请先选目标并核对待确认事实|请检查填写内容或长度|这句暂无本地改写，请直接编辑|请填写事情标题|不支持此操作|状态已变化，请刷新|事项已更新，请返回列表重新打开|事项不存在|每件事最多记录 40 轮|当前状态无法重新拆局|当前暂未开通智能拆局|请先确认使用说明|版本已更新，请重新进入小程序|服务暂时不可用，请稍后再试|马哥还在处理上一条，请稍后再试|今日深度拆局次数已用完，已保留当前方案|马哥暂时没响应，已保留原方案|马哥暂时没响应，已保留你填的内容，请重试|请从当前小程序打开|服务正在准备中，请稍后再试|服务开小差了，请稍后再试|请检查(?:问题|要求|事情描述|沟通目标|已确认事实|目标|实际发送的话|对方回复|实际结果)（1–(?:300|800|1000|1200|1500)字）)$/

module.exports = { speakers, safeCaseMessage, labels, ready, answer, replaceAdvice, draft, create, plan, goalOptions, change }
