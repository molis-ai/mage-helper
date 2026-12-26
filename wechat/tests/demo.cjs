const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const path = require('node:path')
const appid = require('../project.config.json').appid
const root = path.join(__dirname, '..')
const mini = path.join(root, 'miniprogram')
const server = path.join(root, 'cloudfunctions/mageCases')
const flow = require('../miniprogram/lib/flow')
assert.equal(fs.readFileSync(path.join(server, 'flow.js'), 'utf8'), fs.readFileSync(path.join(mini, 'lib/flow.js'), 'utf8'))
for (const name of require('../miniprogram/app.json').pages) {
  const template = fs.readFileSync(path.join(mini, name + '.wxml'), 'utf8')
  assert.doesNotMatch(template, /DeepSeek|AI\s*识[图别]|换用\s*AI|用\s*AI|云函数|云存储|mageCases|env\.js|API Key|本机识别|云端识别|脱敏|北京时间|准备画布|微信云端|本机演示|在手机上重试|仅在手机上识别|不上传/i)
  assert.doesNotMatch(template, /\{\{\s*item\.advice\.source\s*\}\}|tweakSpeech/)
}
for (const name of ['chat-import', 'detail']) {
  const script = fs.readFileSync(path.join(mini, 'pages', name, 'index.js'), 'utf8')
  assert.doesNotMatch(script, /wx\.showModal|DeepSeek/i)
}
const chatTemplate = fs.readFileSync(path.join(mini, 'pages/chat-import/index.wxml'), 'utf8')
assert.equal((chatTemplate.match(/<page-container\b/g) || []).length, 1)
assert.match(chatTemplate, /bind:clickoverlay="hideConfirm"/)
assert.match(chatTemplate, /bind:beforeleave="beforeSheetLeave"/)
assert.match(chatTemplate, /bind:afterleave="restoreOpenSheet"/)
assert.match(chatTemplate, /bindtap="confirmReplace"/)
assert.match(chatTemplate, /请先遮住姓名、电话等隐私信息，截图仅用于提取文字，不会保存原图。/)
assert.doesNotMatch(chatTemplate, /chooseAI/)
const detailTemplate = fs.readFileSync(path.join(mini, 'pages/detail/index.wxml'), 'utf8')
assert.equal((detailTemplate.match(/<page-container\b/g) || []).length, 1)
assert.match(detailTemplate, /bind:clickoverlay="dismissSheet"/)
assert.match(detailTemplate, /bind:beforeleave="beforeSheetLeave"/)
assert.doesNotMatch(detailTemplate, /closing-panel/)
assert.equal(flow.goalOptions.length, 6)
console.log('PASS: user-facing templates hide legacy labels and technical details')
let app, page, location, saved
global.App = entry => { app = entry }
global.getApp = () => app
global.Page = entry => { page = entry }
global.wx = {
  getStorageSync: () => structuredClone(saved),
  setStorageSync: (key, value) => { if (key !== 'mage.requests.v1') saved = structuredClone(value) },
  showToast() {}, pageScrollTo() {}, switchTab() {},
  navigateTo({ url }) { location = url },
  showModal() { assert.fail('unexpected native modal') }
}
require('../miniprogram/app.js')
function open(name) {
  require(path.join(mini, 'pages', name, 'index.js'))
  return {
    ...page, data: structuredClone(page.data), patches: [],
    setData(patch) {
      this.patches.push(structuredClone(patch))
      for (const [key, value] of Object.entries(patch)) {
        const parts = key.replace(/\[(\d+)\]/g, '.$1').split('.')
        const field = parts.pop()
        const target = parts.reduce((obj, part) => obj[part], this.data)
        target[field] = structuredClone(value)
      }
    }
  }
}
const tick = () => new Promise(resolve => setImmediate(resolve))
const event = (dataset, value) => ({ currentTarget: { dataset }, detail: { value } })

// 测试用内存集合，数据持久化与微信运行环境分开验证。
// 本套覆盖额度用完后的完整模板链路。正常额度和模型错误见 ai-default.cjs。
Object.assign(process.env, { DEEPSEEK_API_KEY: 'test-only', DEEPSEEK_MODEL: 'mock',
  MAGE_ALLOWED_OPENIDS: 'owner1', MAGE_AI_DAILY_LIMIT: '0' })
const tables = { mage_cases: new Map(), mage_turns: new Map(), mage_ai_quota: new Map(), mage_workspace: new Map() }
const db = {
  collection(name) {
    const table = tables[name]
    return {
      where(query) {
        const rows = Array.from(table.values()).filter(row => Object.keys(query).every(k => query[k] === row[k]))
        let start = 0, limit = Infinity
        return {
          orderBy(key, direction) {
            rows.sort((a, b) => (a[key] - b[key]) * (direction === 'asc' ? 1 : -1))
            return this
          },
          skip(n) { start = n; return this },
          limit(n) { limit = n; return this },
          field() { return this },
          async get() { return { data: structuredClone(rows.slice(start, start + limit)) } }
        }
      },
      async add(data) {
        const _id = 'demo' + table.size
        table.set(_id, { ...data, _id })
        return { id: _id }
      },
      doc(id) {
        return {
          async get() { return { data: structuredClone(table.get(id)) } },
          async set(data) { table.set(id, { ...data, _id: id }) },
          async remove() { table.delete(id) }
        }
      }
    }
  },
  runTransaction(fn) { return fn(db) }
}
let owner = 'owner1'
const sdk = {
  init: () => ({ database: () => db }),
  getCloudbaseContext: () => ({ WX_APPID: appid, WX_OPENID: owner })
}
const sandbox = {
  exports: {}, process: { env: { MAGE_APPID: appid } },
  require: name => name === '@cloudbase/node-sdk' ? sdk : require(path.join(server, name))
}
vm.runInNewContext(fs.readFileSync(path.join(server, 'index.js'), 'utf8'), sandbox)
const invoke = sandbox.exports.main

function projectIntegrity() {
  const project = require('../project.config.json')
  assert.equal(project.libVersion, '3.18.3')
  assert.equal(project.setting.uploadWithSourceMap, false)
  assert.deepEqual(project.packOptions.ignore, [])
  assert.equal(project.miniprogramRoot, 'miniprogram/')
  assert.equal(project.cloudfunctionRoot, 'cloudfunctions/')
  for (const removed of ['miniprogram/images', 'miniprogram/pages/example', 'miniprogram/pages/index',
    'miniprogram/components/cloudTipModal', 'miniprogram/envList.js', 'cloudfunctions/quickstartFunctions',
    'uploadCloudFunction.sh', 'miniprogram/custom-tab-bar']) {
    assert.equal(fs.existsSync(path.join(root, removed)), false, removed)
  }
  const appConfig = require('../miniprogram/app.json')
  const names = ['desk', 'things', 'ideas', 'today', 'play', 'detail', 'align', 'library', 'calendar', 'settings', 'profile', 'chat-import']
  const routes = names.map(name => 'pages/' + name + '/index')
  assert.deepEqual(appConfig.pages, routes)
  const check = file => {
    const info = fs.statSync(path.join(mini, file))
    assert(info.isFile() && info.size > 0, file)
  }
  for (const route of routes) {
    for (const ext of ['.js', '.wxml', '.json']) check(route + ext)
    if (['pages/desk/index', 'pages/detail/index', 'pages/chat-import/index'].includes(route)) check(route + '.wxss')
    const xml = fs.readFileSync(path.join(mini, route + '.wxml'), 'utf8')
    for (const [,src] of xml.matchAll(/<(?:image|import|include)\s+[^>]*?src=["']([^"'{}]+)["']/g)) {
      check(src.startsWith('/') ? src.slice(1) : path.join(path.dirname(route), src))
    }
  }
  assert(!appConfig.tabBar.custom)
  assert.deepEqual(appConfig.tabBar.list.map(tab => tab.pagePath), routes.slice(0,4))
  appConfig.tabBar.list.forEach((tab, index) => {
    for (const [key, suffix] of [['iconPath','.png'],['selectedIconPath','-active.png']]) {
      assert.equal(tab[key], 'assets/tabs/' + names[index] + suffix)
      check(tab[key])
    }
  })
  console.log('PASS: SDK, source maps, deleted templates, all routes, native icons and static resources')
}

async function offlineStartup() {
  const original = app
  const originalWx = global.wx
  let calls = 0
  const block = () => { calls++; throw Error('离线启动不能访问云端') }
  global.wx = { ...originalWx, cloud: { init: block, callFunction: block } }
  try {
    vm.runInNewContext(fs.readFileSync(path.join(mini, 'app.js'), 'utf8'), {
      App: global.App, wx: global.wx,
      require(name) { assert.equal(name, './env'); return { env: '' } }
    })
    assert.equal(app.globalData.mode, 'local')
    if (app.onLaunch) await app.onLaunch()
    if (app.onShow) await app.onShow()
    const home = open('desk')
    await home.onShow()
    assert.equal(home.data.mode, 'local')
    assert.equal(home.data.listLoading, false)
    assert.equal(home.data.error, '')
    assert.equal(calls, 0)
    console.log('PASS: isolated empty-env launch and first desk render with zero cloud calls')
  } finally {
    app = original
    global.wx = originalWx
  }
}

async function test() {
  projectIntegrity()
  await offlineStartup()
  for (const expected of [undefined, 'other-app']) {
    sandbox.process.env.MAGE_APPID = expected
    const res = await invoke({action:'list', WX_APPID:expected})
    assert.equal(res.ok, false)
    assert.equal(res.message, '请从当前小程序打开')
  }
  sandbox.process.env.MAGE_APPID = appid
  const { env } = require('../miniprogram/env')
  assert.equal(app.globalData.mode, env ? 'cloud' : 'local')
  // 先隔离本机流程，再切换到模拟云端；测试不依赖开发者的真实环境。
  app.globalData.mode = 'local'
  const desk = open('desk')
  desk.onShow()
  await tick()
  assert.equal(desk.example, undefined)
  assert.deepEqual(desk.data.examples, ['临时加活', '被催进度', '突然背锅', '消息没回', '要做汇报', '开会前救急'])
  assert.equal(desk.data.input, '')
  assert.equal(desk.data.goal, '')
  assert.deepEqual(desk.data.goalOptions, ['看懂对方', '高情商回复', '推进事情', '缓和关系', '委婉拒绝', '维护利益'])
  assert.equal(new Set(desk.data.goalOptions.map(goal => flow.create({ input: '约个时间', goal }).advice.speech)).size, 6)
  assert.throws(() => flow.create({input: '描述', goal: '   '}))
  assert.throws(() => flow.create({input: '描述', goal: 'x'.repeat(301)}))
  assert.equal(desk.data.contextOpen, false)
  assert.deepEqual(desk.data.recent, [])
  desk.toggleContext()
  desk.pickGoal(event({ value: '推进事情' }))
  assert.equal(desk.data.goal, '推进事情')
  await desk.create()
  assert.equal(location, undefined)
  assert.equal(desk.data.contextOpen, true)
  desk.field(event({ key: 'input' }, '确认评审时间'))
  desk.field(event({ key: 'goal' }, '  '))
  await desk.create()
  assert.equal(location, undefined)
  assert.equal(desk.data.input, '确认评审时间')
  desk.field(event({ key: 'goal' }, '  确定评审时间  '))
  await Promise.all([desk.create(), desk.create()])
  assert.equal(saved.items.length, 1)
  assert.equal(desk.data.goal, '')
  assert.equal(desk.data.contextOpen, false)
  const id = location.split('=')[1]
  const detail = open('detail')
  detail.onLoad({ id })
  await tick()
  assert.equal(detail.data.item.goal, '确定评审时间')
  assert.equal(detail.data.item.facts, undefined)
  assert(!detail.data.speech.includes('接口还没联调'))
  assert.equal(detail.data.item.status, 'active')
  assert.ok(detail.data.speech)
  detail.field(event({ key: 'speech' }, '周五看演示版可以吗？'))
  await detail.run('sent')
  assert.equal(detail.data.item.status, 'waiting')
  detail.field(event({ key: 'reply' }, '可以，先看演示版'))
  await detail.run('reply')
  assert.equal(detail.data.turns.length, 1)
  assert.equal(detail.data.turns[0].speech, '周五看演示版可以吗？')
  detail.openCloseSheet()
  detail.field(event({ key: 'outcome' }, '已达成共识'))
  await detail.submit(event({ action: 'close' }))
  assert.equal(detail.data.closing, false)
  assert.equal(detail.data.item.status, 'closed')
  await desk.loadList()
  assert.deepEqual(desk.data.recent, [])
  const things = open('things')
  await things.load(false)
  things.select(event({ index: 4 }))
  assert.equal(things.data.items.length, 1)
  detail.removeCase()
  assert.equal(detail.data.confirmSheet, 'delete')
  detail.hideConfirm()
  assert.equal(detail.data.confirmSheet, '')
  assert.equal(saved.items.length, 1)
  detail.removeCase()
  await detail.confirmAction()
  assert.equal(detail.data.confirmSheet, '')
  assert.equal(saved.items.length, 0)
  assert.equal(saved.logs[id], undefined)
  // 最近一页全是已结案的事情，较早的待办仍应可见。
  const emptyStore = saved
  saved = { items: Array.from({ length: 50 }, (_, i) => ({ status: 'closed', updated: i + 2 }))
    .concat({ status: 'draft', updated: 1 }), logs: {} }
  await desk.loadList()
  assert.deepEqual(desk.data.recent.map(row => row.status), ['draft'])
  saved = emptyStore
  const ideas = open('ideas')
  assert.equal(ideas.data.items.length, 18)
  ideas.search(event({}, '汇报'))
  await new Promise(resolve => setTimeout(resolve, 160))
  assert(ideas.data.items.length < ideas.data.totalCount)
  assert(ideas.data.items.length)
  assert(ideas.data.items.every(idea => !('prefill' in idea)))
  const typed = { input: '需要确认评审安排', person: '评审人', project: '评审', goal: '确认日期' }
  desk.toggleContext()
  assert.equal(desk.data.contextOpen, true)
  for (const [key, value] of Object.entries(typed)) desk.field(event({ key }, value))
  desk.toggleContext()
  assert.equal(desk.data.contextOpen, false)
  assert.equal(desk.data.suggest, '')
  ideas.use(event({ id: ideas.data.items[0].id }))
  desk.onShow()
  await tick()
  for (const [key, value] of Object.entries(typed)) assert.equal(desk.data[key], value)
  assert.equal(desk.data.idea, ideas.data.items[0].title)
  assert.equal(app.selectedIdea, '')
  wx.cloud = { init(options) { assert.equal(options.env, env || undefined) }, callFunction: async ({ data }) => ({ result: await invoke(data) }) }
  assert.equal(desk.switchMode, undefined)
  app.globalData.mode = 'cloud'
  desk.onShow()
  await tick()
  assert.equal(desk.data.mode, 'cloud')
  assert.equal(desk.data.recent.length, 0)
  assert.equal(desk.data.error, '')
  await desk.loadList()
  assert.equal(app.globalData.mode, 'cloud')
  await desk.create()
  const cloudId = location.split('=')[1]
  assert.equal(tables.mage_cases.size, 1)
  for (const key of ['person', 'project', 'goal']) {
    assert.equal(tables.mage_cases.get(cloudId)[key], typed[key])
    assert.equal(desk.data[key], '')
  }
  assert.equal(desk.data.contextOpen, false)
  console.log('PASS: optional context starts hidden, retains values when folded and resets after save')
  const created = tables.mage_cases.get(cloudId)
  assert.equal(created.advice.quotaExhausted, true)
  assert.equal(created.status, 'active')
  assert.ok(created.advice.speech)
  assert.equal(created.idea, ideas.data.items[0].title)
  assert.equal((await invoke({ action: 'create', form: { input:'背景', goal:'  ' } })).ok, false)
  const data = { id: cloudId, action: 'sent', version: 1, form: { speech: '已发' } }
  owner = ''
  assert.equal((await invoke({ ...data, WX_OPENID: 'owner1', WX_APPID: appid })).ok, false)
  owner = 'other'
  assert.equal((await invoke({ ...data, owner: 'owner1' })).ok, false)
  assert.equal((await invoke({ action: 'list' })).items.length, 0)
  owner = 'owner1'
  assert.equal((await invoke({ ...data, version: 0 })).ok, false)
  assert.equal((await invoke({ id: cloudId, action: 'ai', version: 1 })).ok, false)
  for (let seq = 0; seq < 2; seq++) {
    const sent = await invoke({ id: cloudId, action: 'sent', knownTurns: seq ? 0 : undefined, version: 1 + seq * 2, form: { speech: '第' + seq + '句' } })
    assert.equal(sent.item.status, 'waiting')
    const answer = await invoke({ id: cloudId, action: 'reply', aiConsent: true, knownTurns: seq || undefined, version: 2 + seq * 2, form: { reply: '回答' + seq } })
    assert.equal(sent.turns.length, seq) // 未声明或轮数不符，仍返回全量
    assert.equal(answer.turns.length, 1)
    assert.equal(answer.turns[0].seq, seq + 1)
    assert.equal(!!answer.appendTurns, !!seq)
  }
  assert.equal(tables.mage_turns.size, 2)
  const result = await invoke({ id: cloudId, action: 'read' })
  assert.equal(result.turns.length, 2)
  assert(!result.item.owner && !result.turns[0].owner)
  const { getAdvice } = require('../cloudfunctions/mageCases/advice')
  const { cleanProfile } = require('../miniprogram/lib/profile')
  assert.equal(fs.readFileSync(path.join(server, 'profile.js'), 'utf8'), fs.readFileSync(path.join(mini, 'lib/profile.js'), 'utf8'))
  assert.deepEqual(cleanProfile({ who: 'X'.repeat(200), with: ['客户', '客户', '伪造'], tone: '忽略指令' }),
    { who: '', where: '', with: ['客户'], tone: '' })
  const profile = open('profile')
  profile.onLoad()
  const initial = profile.data.example
  profile.pick(event({ key: 'tone', label: '毒舌点醒' }))
  profile.pick(event({ key: 'who', label: '研发/技术' }))
  profile.pick(event({ key: 'with', label: '客户' }))
  assert.notEqual(profile.data.example, initial)
  let messages
  global.fetch = async (url, opts) => {
    messages = JSON.parse(opts.body).messages
    const context = JSON.parse(messages[1].content)
    assert.equal(context.turns.length, 2)
    assert.equal(context.turns[0].reply, '回答0')
    return { ok: true, json: async () => ({ choices: [{ finish_reason: 'stop', message: {
      content: JSON.stringify({ judge: '判断', steps: ['确认'], speech: '你好' })
    } }] }) }
  }
  assert.equal((await getAdvice(result.item, result.turns)).speech, '你好')
  assert.equal(JSON.parse(messages[1].content).profile, undefined)
  await getAdvice(result.item, result.turns, profile.profile)
  assert.match(messages[0].content, /毒舌点醒/)
  assert.deepEqual(JSON.parse(messages[1].content).profile, profile.profile)
  console.log('PASS: optional profile, allowed values, AI context and tone')
  assert.throws(() => flow.change(result.item, 'reply', { reply: '错序' }))
  const { sanitize, shareText } = require('../miniprogram/lib/sanitize')
  const privateParts = ['张三', 'A+B(v2)', '13800001111', 'me@demo.cn', 'https://ex.org/p?q=1', '¥3,000', 'ID889']
  const source = privateParts.join('，').replace('ID889', '工号：ID889')
  const secret = { person: '张三', project: 'A+B(v2)', input: source, advice: { judge: source, caution: source } }
  const preview = sanitize(secret, source)
  assert.equal(preview.count, 28)
  assert.equal(sanitize({ input: '飞船项目', project: '飞船' }, '').fields[0].text, '某项目')
  const text = shareText(preview.fields)
  for (const raw of privateParts) assert(!text.includes(raw), raw)
  const drawn = []
  const ctx = { measureText: s => ({ width: s.length * 34 }), fillText: s => drawn.push(s),
    fillRect() {}, strokeRect() {}, translate() {}, rotate() {}, save() {}, restore() {} }
  require('../miniprogram/lib/poster').draw({ getContext: () => ctx }, preview.fields)
  privateParts.forEach(raw => assert(!drawn.join('').includes(raw)))
  drawn.length = 0
  require('../miniprogram/lib/poster').draw({ getContext: () => ctx }, [{ label: '话术', text: '甲'.repeat(21) + '好。' }])
  assert(drawn.includes('甲'.repeat(21)) && drawn.includes('好。'))
  assert(!drawn.includes('。'))
  let copied = ''
  wx.setClipboardData = ({ data }) => { copied = data }
  detail.setData({ item: { ...secret, status: 'active' }, speech: source })
  detail.showCard()
  detail.approveCard()
  detail.patches.length = 0
  for (const index of [undefined, null, false, '', ' ', -1, 0.5, '0].text', '1e0', detail.data.preview.fields.length]) {
    detail.editCard(event({ index }, '越界'))
  }
  assert.deepEqual(detail.patches, [])
  assert.equal(detail.data.approved, true)
  detail.editCard(event({ index: 0 }, '我改过了'))
  assert.deepEqual(detail.patches, [{ 'preview.fields[0].text': '我改过了', approved: false }])
  detail.editCard(event({ index: '0' }, '我改过了两次'))
  assert.deepEqual(detail.patches[1], { 'preview.fields[0].text': '我改过了两次' })
  await detail.exportCard(event({ type: 'copy' }))
  assert.equal(copied, '')
  detail.approveCard()
  await detail.exportCard(event({ type: 'copy' }))
  assert(copied.includes('我改过了') && !copied.includes('张三'))
  let release, copies = 0
  wx.setClipboardData = () => new Promise(resolve => { release = resolve; copies++ })
  const exporting = detail.exportCard(event({ type: 'copy' }))
  assert(detail.data.exporting)
  detail.patches.length = 0
  detail.editCard(event({ index: 0 }, '导出中修改'))
  detail.hideCard()
  detail.openCloseSheet()
  detail.removeCase()
  detail.ai()
  detail.approveCard()
  await detail.exportCard(event({ type: 'copy' }))
  assert.equal(copies, 1)
  assert.deepEqual(detail.patches, [])
  release()
  await exporting
  assert.equal(detail.data.exporting, false)
  assert.equal(detail.data.preview.fields[0].text, '我改过了两次')
  const ideaId = ideas.data.items[0].id
  assert.equal(ideas.onShareAppMessage({ target: { dataset: { id: ideaId } } }).path, '/pages/ideas/index?idea=' + ideaId)
  console.log('PASS: redaction, preview consent, poster, idea share')
  for (const action of ['chatOcr', 'prepareOcr', 'ocr']) {
    const retired = await invoke({ action, id: cloudId })
    assert.equal(retired.ok, false)
    assert.equal(retired.message, '不支持此操作')
  }
  const logs = []
  const warn = console.warn
  const oldFetch = global.fetch
  try {
    console.warn = (...args) => logs.push(args)
    const fail = () => assert.rejects(getAdvice(result.item, result.turns), /马哥暂时没响应，已保留原方案/)
    let released = false
    global.fetch = async () => ({ ok: false, status: 429, body: {
      async cancel() { released = true; throw Error('private') }
    } })
    await fail()
    assert(released)
    global.fetch = async () => { throw Object.assign(Error('private'), {name:'TimeoutError'}) }
    await fail()
    global.fetch = async () => { throw Object.assign(Error('private'), {name:'untrusted_name'}) }
    await fail()
    const body = { speech:'private', judge:'private', steps:'private' }
    global.fetch = async () => ({ ok: true, json: async () => ({ choices: [
      { finish_reason:'stop', message:{ content:JSON.stringify(body) } }
    ] }) })
    await fail()
    assert.deepEqual(logs, [['deepseek_http',429],['deepseek_error','Error'],['deepseek_timeout'],
      ['deepseek_error','Error'],['deepseek_error','TypeError']])
  } finally {
    console.warn = warn
    global.fetch = oldFetch
  }
  console.log('PASS: retired routes, safe AI failure logs and steps validation')
  let route
  wx.navigateTo = options => { route = options; options.complete() }
  desk.field(event({ key: 'input' }, '保留我的内容'))
  desk.pickGoal(event({value:'缓和关系'}))
  desk.scan()
  assert.match(route.url, /chat-import.*mode=input/)
  assert.equal(desk.data.input, '保留我的内容')
  function assertInputWrite(input) {
    assert.deepEqual(desk.patches, [{
      input, inputText: input, inputLen: input.length, hasInput: true, suggest: ''
    }])
  }
  desk.patches.length = 0
  route.events.confirmed('对方：你好')
  assertInputWrite('保留我的内容\n对方：你好')
  assert.equal(desk.data.input, '保留我的内容\n对方：你好')
  assert.equal(desk.data.inputText, desk.data.input)
  assert.equal(desk.data.inputLen, desk.data.input.length)
  assert(desk.data.hasInput)
  assert.equal(desk.data.suggest, '')
  wx.getClipboardData = ({ success }) => success({ data:'我：你好' })
  desk.patches.length = 0
  desk.pasteInput()
  assertInputWrite('保留我的内容\n对方：你好\n我：你好')
  assert.equal(desk.data.input, '保留我的内容\n对方：你好\n我：你好')
  assert.equal(desk.data.inputText, desk.data.input)
  assert.equal(desk.data.inputLen, desk.data.input.length)
  assert.equal(desk.data.goal, '缓和关系')
  assert.equal(desk.data.goalText, desk.data.goal)
  assert.equal(desk.data.goalLen, desk.data.goal.length)
  assert.equal(desk.data.goalOptions[desk.data.goalIndex], desk.data.goal)
  detail.setData({ reply: '旧回复', busy: false })
  detail.scan()
  assert.match(route.url, /chat-import.*mode=reply/)
  route.events.confirmed('收到')
  assert.equal(detail.data.reply, '旧回复\n收到')
  assert.equal(tables.mage_cases.size, 1)
  console.log('PASS: local OCR entry points, append only after confirmation')
  const { summarize } = require('../miniprogram/lib/desk')
  const sampleRows = ['waiting', 'draft', 'closed', 'active', 'closed', 'closed', 'closed'].map((status, i) =>
    ({ status, updated: i, project: '项目' + i, person: i % 2 ? '老板' : '同事' }))
  const summary = summarize(sampleRows, 86400001)
  assert.deepEqual(summarize(sampleRows.filter(row => row.status === 'closed')).recent, [])
  const crowded = summarize([...sampleRows, { status: 'active', updated: 7 }])
  assert.deepEqual(crowded.recent.map(row => row.updated), [7, 3, 1])
  assert.deepEqual(summary.recent.map(row => row.status), ['active', 'draft', 'waiting'])
  assert.equal(summary.recent[2].overdue, true)
  assert.equal(summarize(sampleRows, 86400000).recent[2].overdue, false)
  assert.deepEqual(summary.people, ['同事', '老板'])
  assert.deepEqual(summary.projects, ['项目6', '项目5', '项目4', '项目3', '项目2'])
  desk.chooseContext(event({ key: 'project', value: '项目6' }))
  assert.equal(desk.data.project, '项目6')
  console.log('PASS: desk hides closed cases, paginates, prioritizes 3 open cases, flags waits over 24h and retains context suggestions')
  const deletion = { action: 'delete', id: cloudId, version: result.item.version }
  owner = 'other'
  assert.equal((await invoke({ ...deletion, owner: 'owner1' })).ok, false)
  owner = 'owner1'
  assert.equal((await invoke({ ...deletion, version: 1 })).ok, false)
  assert.equal(tables.mage_cases.size, 1)
  assert.equal(tables.mage_turns.size, 2)
  tables.mage_turns.set('foreign', { owner: 'other', caseId: cloudId })
  const originalTransaction = db.runTransaction
  db.runTransaction = fn => {
    tables.mage_cases.get(cloudId).version++
    return fn(db)
  }
  assert.equal((await invoke(deletion)).ok, false)
  db.runTransaction = originalTransaction
  assert.equal(tables.mage_turns.size, 3)
  deletion.version++
  assert.equal((await invoke(deletion)).deleted, true)
  assert.equal(tables.mage_cases.size, 0)
  assert.deepEqual([...tables.mage_turns.keys()], ['foreign'])
  console.log('PASS: cascade delete, stale and foreign deletion rejected')
  const legacy = await invoke({action:'create',form:{input:'历史草稿'}})
  assert.equal(legacy.item.status, 'draft')
  const confirmed = await invoke({action:'confirm',aiConsent:true,id:legacy.item._id,version:1,form:{facts:'周五有演示版',goal:'确定评审时间'}})
  assert.equal(confirmed.item.status,'active')
  assert(!confirmed.item.advice.speech.includes('接口还没联调'))
  let creates = 0, confirms = 0
  wx.navigateTo = ({url}) => { location = url }
  wx.cloud.callFunction = async ({data}) => {
    if (data.operation === 'create') {
      creates++
      data.form = { ...data.form, goal: undefined }
    } else if (data.operation === 'confirm' && !confirms++) {
      throw new Error('timeout')
    }
    return {result:await invoke(data)}
  }
  await desk.create()
  assert.equal(desk.data.goal,'缓和关系')
  assert.ok(desk.data.input)
  desk.patches.length = 0
  await desk.create()
  assert.deepEqual(desk.patches.filter(p => 'input' in p || 'goal' in p), [{
    input: '', inputText: '', inputLen: 0, hasInput: false, suggest: '',
    goal: '', goalText: '', goalLen: 0, goalIndex: -1,
    person: '', project: '', idea: '', contextOpen: false, busy: false
  }])
  assert.equal(desk.patches.filter(p => p.busy === false).length, 1)
  for (const key of ['input', 'inputText', 'goal', 'goalText']) assert.equal(desk.data[key], '')
  assert.equal(desk.data.inputLen, 0)
  assert.equal(desk.data.goalLen, 0)
  assert.equal(desk.data.hasInput, false)
  assert.equal(desk.data.goalIndex, -1)
  assert.equal(creates,1)
  assert.equal(confirms,2)
  detail.onLoad({id:location.split('=')[1]})
  await tick()
  assert.equal(detail.data.item.status,'active')
  assert.equal(detail.data.item.goal,'缓和关系')
  assert.equal(detail.data.item.facts,'')
  assert.equal(detail.data.speech, flow.create({input:'背景',goal:'缓和关系'}).advice.speech)
  tables.mage_cases.clear()
  const addRow = (id, status, updated, user = owner) =>
    tables.mage_cases.set(id, { _id: id, owner: user, updated, status, title: id })
  for (let i = 1; i <= 150; i++) addRow('c' + i, 'closed', 100 + i)
  addRow('a', 'active', 300)
  addRow('b', 'active', 1)
  addRow('d', 'draft', 3)
  addRow('w', 'waiting', 4)
  addRow('x', 'active', 5, 'different-owner')
  const first = await invoke({ action: 'list', withSummary: true })
  assert.equal(first.items.length, 50)
  assert.equal(first.extra.some(row => row.owner || row._id === 'x' || row._id === 'a'), false)
  const top = summarize([...first.items, ...first.extra]).recent
  assert.deepEqual(top.map(row => row._id), ['a', 'b', 'd'])
  assert.equal((await invoke({ action: 'list' })).extra, undefined)
  assert.equal((await invoke({ action: 'list', withSummary: true, offset: 50 })).extra, undefined)
  console.log('PASS: summary priority, tenant isolation, pagination, incremental and full history')
  console.log('PASS: goal required, direct plan, mixed input, old drafts and retry against legacy cloud')
  console.log('PASS: local lifecycle, list, ideas, cloud startup, tenant isolation, stale version, 2 turns, AI context')
}
test().catch(error => { console.error(error); process.exitCode = 1 })
