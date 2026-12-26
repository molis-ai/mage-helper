// 客户端本机演示与云函数复用同一份状态规则。
const labels = { draft: '待确认', active: '待行动', waiting: '等回复', closed: '已结案' }

function required(value, limit, label) {
  const clean = typeof value === 'string' ? value.trim() : ''
  if (!clean || clean.length > limit) throw new Error('请检查' + label + '（1–' + limit + '字）')
  return clean
}

function draft(form) {
  const input = required(form.input, 1500, '事情描述')
  return {
    input, title: Array.from(input.split(/[。！？\n]/)[0] || input).slice(0, 28).join(''),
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
  const context = reply || item.input
  let judge = '先把目标讲清楚，再约一个具体的回复时间。'
  let steps = ['复述双方已经确认的内容', '提出一个可以直接回答的问题']
  let speech = '我想先确认一下：' + item.goal + '。你看下一步由谁跟进，什么时候能有结果？'
  if (/插队|加塞|加需求|优先级|临时|拒绝|加活|顶回去/.test(context + item.idea)) {
    judge = '先让对方确认优先级，再承诺新任务的交付时间。'
    steps = ['列出新任务会挤占的工作', '请对方确认哪一项可以顺延']
    speech = '新需求我收到了。手上的任务已经排满，如果这件事优先，原计划里哪一项可以顺延？确认后我就更新排期。'
  } else if (/延期|来不及|赶不上|交付|汇报|进度|上线/.test(context + item.idea)) {
    judge = '先说明交付风险，给对方一个可以拍板的选择。'
    steps = ['说清哪些内容可以按期完成', '把缩小范围和调整时间两个选项摆出来']
    speech = '目前按原计划交付有风险。我们可以先交核心部分，或者调整时间一次交齐。你更倾向哪一种？'
  } else if (/没回|催|跟进|未回|不回/.test(context + item.idea)) {
    judge = '把等待的决定写具体，给对方一个简单的回复选项。'
    steps = ['简要说明目前卡在哪里', '询问能否确认，或约定下一次同步时间']
    speech = '想跟进一下上次说的事情。' + item.goal + '，你看现在方便确认吗？如果还需要时间，我们可以约个时间再碰一下。'
  }
  if (goalOptions.includes(item.goal)) {
    const preset = goals[item.goal]
    judge = preset.judge
    steps = preset.steps.slice()
    speech = preset.speech
  }
  if (reply && /可以|没问题|好的|同意|就这样/.test(reply) && !/不可以|不同意/.test(reply)) {
    judge = '对方已经给出肯定回复，先核对双方理解的范围。'
    steps = ['把已同意的内容复述一遍', '核对执行人和下一次同步时间']
    speech = '我按这个安排推进，具体进展会及时同步。有变动的话也请告诉我。'
  }
  if (reply) {
    const excerpt = Array.from(reply).slice(0, 60).join('')
    speech = '收到，你提到「' + excerpt + (excerpt === reply ? '' : '…') + '」。' + speech
  }
  return { judge, steps, speech, source: '本地模板', caution: '发出前核对人名、时间和承诺。' }
}

function change(item, action, form, useTemplate = true) {
  const result = { ...item, version: item.version + 1 }
  let turn
  if (item.status === 'draft' && action === 'confirm') {
    result.facts = required(form.facts, 1000, '已确认事实')
    result.goal = required(form.goal, 300, '目标')
    result.unknown = (form.unknown || '').trim().slice(0, 500)
    if (useTemplate) result.advice = plan(result, '')
    result.status = 'active'
  } else if (item.status === 'active' && action === 'sent') {
    result.sent = required(form.speech, 1200, '实际发送的话')
    result.status = 'waiting'
  } else if (item.status === 'waiting' && action === 'reply') {
    if (item.count >= 40) throw new Error('每件事最多记录 40 轮')
    const reply = required(form.reply, 1200, '对方回复')
    result.count++
    turn = { seq: result.count, speech: item.sent, reply }
    if (useTemplate) result.advice = plan(result, reply)
    result.status = 'active'
  } else if (['waiting', 'active'].includes(item.status) && action === 'close') {
    result.outcome = required(form.outcome, 800, '实际结果')
    result.status = 'closed'
  } else if (item.status === 'closed' && action === 'reopen') {
    result.status = 'active'
  } else {
    throw new Error('状态已变化，请刷新')
  }
  return { result, turn }
}

// 只展示约定的业务提示，旧服务和第三方异常不能把排障信息带到页面上。
const safeCaseMessage = /^(?:不支持此操作|状态已变化，请刷新|事项已更新，请返回列表重新打开|事项不存在|每件事最多记录 40 轮|当前状态无法重新拆局|当前暂未开通智能拆局|请先确认使用说明|版本已更新，请重新进入小程序|服务暂时不可用，请稍后再试|马哥还在处理上一条，请稍后再试|今日深度拆局次数已用完，已保留当前方案|马哥暂时没响应，已保留原方案|马哥暂时没响应，已保留你填的内容，请重试|请从当前小程序打开|服务正在准备中，请稍后再试|服务开小差了，请稍后再试|请检查(?:事情描述|沟通目标|已确认事实|目标|实际发送的话|对方回复|实际结果)（1–(?:300|800|1000|1200|1500)字）)$/

module.exports = { safeCaseMessage, labels, draft, create, plan, goalOptions, change }
