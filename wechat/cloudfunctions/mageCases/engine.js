// 同 Taro 和 Mac 的场景选择顺序，先看靠前的行，同一行优先长词。
const plays = require('./plays')
function lookup(text) {
  const label = /^\[([^\]]+)\]/.exec(text)
  if (label) {
    const manual = plays.find(play => play.label === label[1])
    if (manual) return manual
  }
  for (const line of text.split('\n')) {
    let best, length = 0
    for (const play of plays) {
      for (const tag of play.tags) {
        if (tag.length >= length && line.includes(tag)) {
          best = play
          length = tag.length
        }
      }
    }
    if (best) return best
  }
}

function sceneFor(goal) {
  return plays.find(play => play.options.some(choice => choice.goal === goal))
}
function caseScene(item) {
  return plays.find(p => p.label === item.scene) || sceneFor(item.goal) ||
    lookup([item.input, ...(item.materials || [])].join('\n'))
}
function sceneAdvice(item, reply) {
  // 与 Mac 版一致，原文仅用于选场景，绝不把私人对话直接拼入待复制的句子。
  const play = caseScene(item)
  const source = '本地模板'
  if (reply) {
    const agreed = /^(同意|就这么定|就按这个|没问题|可以的|好的，没问题)[。！!.]*$/.test(reply.trim())
    return {
      source,
      judge: agreed ? '对方似乎认可了方向，趁现在把下一步说清。' : '这条回复改变了什么？先把确定的部分挑出来。',
      steps: ['对照新回复，把已确定的安排和仍待确认的部分分开。'],
      speech: agreed ? '好，那我把刚才确认的安排整理一下，咱们就按这个方向往下走。'
        : play ? play.follow : '收到。我再确认一下，接下来你最希望我先处理哪一部分？',
      caution: '这是本地参考句，请按对方原意修改。'
    }
  }
  const boundary = /拒绝|边界|不想接|不接|守住|不承诺|不答应|不加班/.test(item.goal)
  if (!play) return {
    source,
    judge: boundary ? '不打算接，就把结论放在前面，给对方时间另作安排。' : '先问清对方要的结果和时间，再决定怎么答应。',
    steps: ['核对自己的时间和权限，不确定的地方留到确认后再回复。'],
    speech: boundary ? '这件事我现在没法接下来，先跟你说一声，免得耽误你后面的安排。'
      : '我想先弄清楚，你希望最后拿到什么结果，最晚什么时候要？我确认一下能配合到哪一步。',
    caution: '发出前核对人名、时间和承诺。'
  }
  const chosen = play.options.find(o => o.goal === item.goal) || play.options[Number(boundary)]
  const other = play.options.find(o => o !== chosen)
  return {
    source, judge: play.judge, steps: [play.step], speech: chosen.speech,
    branches: ['如果想' + other.goal + '，可以改成「' + other.speech + '」'],
    caution: '发出前核对人名、时间和承诺。'
  }
}
const tones = ['短一点', '软一点', '硬一点', '更口语']
function restyle(text, tone) {
  const bare = text.trim().replace(/^(想跟您商量一下：|需要明确一点：|跟你说下哈，)/, '')
  if (!bare || !tones.includes(tone)) return text
  if (tone === '短一点') {
    for (const play of plays) {
      const match = play.options.find(o => o.speech === bare)
      if (match) return match.short
    }
    return text
  }
  const next = (tone === '软一点' ? '想跟您商量一下：' : tone === '更口语' ? '跟你说下哈，' : '需要明确一点：') + bare
  return next.length <= 1200 ? next : text
}
module.exports = { plays, lookup, sceneFor, caseScene, sceneAdvice, restyle, tones }
