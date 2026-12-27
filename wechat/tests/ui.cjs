// 使用微信 CI 包内编译器生成视图树，Playwright 检查原生模板和 Page 交互。
// DOM 只模拟基础控件，不能代替微信设备上的键盘、授权、相册和系统分享。
const fs = require('fs'),
  path = require('path'),
  assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
let channel
const { chromium } = require('../../miniprogram/node_modules/playwright-core')
const src = path.resolve(__dirname, '../miniprogram')
const ci = process.env.MAGE_WX_CI
const chrome = process.env.MOLIS_WORK_TEST_CHROME
assert(ci && chrome && !/Google Chrome[.]app/.test(chrome), '请指定 MAGE_WX_CI 及独立的 MOLIS_WORK_TEST_CHROME')
const output = process.env.MAGE_QA_OUTPUT
if (output) fs.mkdirSync(output, { recursive: true })
const base = path.join(ci, 'dist/modules/fullcompiler/trans/wcc/build', process.platform + '_' + process.arch)
function compile(ext, name) {
  const cwd = src
  const files = fs
    .readdirSync(cwd, { recursive: true })
    .filter((p) => p.endsWith(ext))
    .map((p) => './' + p)
  const contents = files.map((p) => fs.readFileSync(path.resolve(cwd, p), 'utf8'))
  const data = require(path.join(base, name + '.node'))({
    files,
    contents,
    replaceContent: {},
    verbose: false,
    debug: false,
    debugWXS: false,
    showNewTree: false,
    isPlugin: false,
    addTestAttre: false,
    independent: false,
    genfuncname: '$gwx',
    isCut: false,
    cwd,
    lazyload: false,
    lazyloadConfig: '',
    pageCount: files.length,
    classPrefix: ''
  })
  console.log(name, files.length, data.length)
  return data
}
compile('.wxss', 'wcsc')
const render = new Function('window', compile('.wxml', 'wcc') + ';return $gwx')({})
let app,
  page,
  def,
  browser,
  tab,
  clipboard = '',
  notice = '',
  route
const defs = {},
  storage = new Map()
global.App = (x) => (app = x)
global.Page = (x) => (def = x)
global.getApp = () => app
global.wx = {
  getStorageSync: (k) => structuredClone(storage.get(k)),
  setStorageSync: (k, v) => storage.set(k, structuredClone(v)),
  removeStorageSync: (k) => storage.delete(k),
  navigateTo: (o) => (route = o),
  switchTab: (o) => (route = o),
  navigateBack() {},
  nextTick: (fn) => fn(),
  pageScrollTo() {},
  showToast: (o) => (notice = o.title),
  setClipboardData: (o) => {
    clipboard = o.data
    o.success?.()
  },
  getClipboardData: (o) => o.success({ data: clipboard })
}
require(src + '/app')
app.globalData.mode = 'local'
async function open(name, params = {}) {
  if (page) page.onHide?.()
  const source = route
  route = null
  channel = new EventEmitter()
  if (source?.events) for (const [k, v] of Object.entries(source.events)) channel.on(k, v)
  if (!defs[name]) {
    require(src + '/pages/' + name + '/index.js')
    defs[name] = def
  }
  page = {
    ...defs[name],
    name,
    nativeInputs: {},
    getOpenerEventChannel: () => channel,
    data: structuredClone(defs[name].data),
    setData(p, done) {
      for (const [k, v] of Object.entries(p)) {
        if (k === 'inputText' || k === 'goalText') delete this.nativeInputs[k.slice(0, -4)]
        const keys = k.replace(/\[(\d+)\]/g, '.$1').split('.'),
          end = keys.pop()
        keys.reduce((o, key) => o[key], this.data)[end] = structuredClone(v)
      }
      done?.()
    }
  }
  await page.onLoad?.(params)
  source?.success?.({ eventChannel: channel })
  await page.onShow?.()
  await page.onReady?.()
  await new Promise((resolve) => setImmediate(resolve))
  await draw()
}
const imageCache = {}
function images(tree) {
  if (typeof tree !== 'object') return
  const attr = tree.attr || {}
  if (attr.src?.startsWith('/'))
    attr.src = imageCache[attr.src] ||= 'data:image/jpeg;base64,' + fs.readFileSync(src + attr.src, 'base64')
  for (const child of tree.children || []) images(child)
}
async function draw() {
  const name = 'pages/' + page.name + '/index'
  // 微信原生 textarea 在 setData 未下发 value 时保留输入法中的文字。
  const fields = { ...page.data }
  for (const [k, v] of Object.entries(page.nativeInputs)) fields[k + 'Text'] = v
  const tree = render('./' + name + '.wxml')(fields)
  images(tree)
  function css(file) {
    if (!fs.existsSync(file)) return ''
    return fs
      .readFileSync(file, 'utf8')
      .replace(/@import "(.*?)";/g, (_, url) => css(path.resolve(path.dirname(file), url)))
  }
  const style =
    'page{min-height:100vh}textarea{background:transparent}' +
    css(src + '/app.wxss') +
    css(src + '/' + name + '.wxss')
  await tab.setContent(
    '<meta charset=utf-8><style>body{margin:0}view,page,navigator,scroll-view{display:block}button,input,textarea{font:inherit;display:block;resize:none;border:none;margin:0}textarea{padding:0}button{padding:0}page-container{position:fixed;bottom:0;width:100%;background:white;box-shadow:0 0 0 100vh #0006}scroll-view{overflow:auto}' +
      style.replace(/(\d+(?:\.\d+)?)rpx/g, (_, x) => (x * tab.viewportSize().width) / 750 + 'px') +
      '</style>'
  )
  await tab.evaluate((tree) => {
    function add(parent, node) {
      if (typeof node !== 'object') return parent.append(String(node))
      const tag = node.tag.slice(3),
        a = node.attr || {}
      if (tag === 'page-container' && !a.show) return
      const el = document.createElement(tag === 'image' ? 'img' : tag)
      for (const [key, value] of Object.entries(a)) {
        if (value === false || value == null) continue
        if (key === 'value' && ['textarea', 'input'].includes(tag)) el.value = value
        else el.setAttribute(key, value)
      }
      parent.append(el)
      for (const child of node.children || []) add(el, child)
      if (tag === 'textarea' && a.autoHeight) el.style.height = el.scrollHeight + 'px'
    }
    add(document.body, tree)
  }, tree)
  const over = await tab.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  assert(over <= 1, page.name + ' overflow ' + over)
}
async function act(locator, value) {
  const control = tab.locator(locator).first()
  const change = value !== undefined && !!(await control.getAttribute('bindchange', { timeout: 1500 }))
  if (value === undefined || change) await control.click({ timeout: 1500 })
  else await control.fill(value, { timeout: 1500 })
  const { dataset, handler, url } = await control.evaluate(
    (el, binding) => ({
      dataset: { ...el.dataset },
      handler: el.getAttribute(binding) || el.getAttribute('catchtap'),
      url: el.getAttribute('url')
    }),
    change ? 'bindchange' : value !== undefined ? 'bindinput' : 'bindtap'
  )
  if (page.name === 'desk' && value !== undefined && ['input', 'goal'].includes(dataset.key))
    page.nativeInputs[dataset.key] = value
  if (url) route = { url }
  else {
    assert.equal(typeof page[handler], 'function', handler)
    await page[handler]({ currentTarget: { dataset }, detail: { value } })
  }
  if (route) {
    const [_, name] = route.url.split('/').filter(Boolean)
    const args = Object.fromEntries(new URLSearchParams(route.url.split('?')[1]))
    return open(name, args)
  }
  await draw()
}
async function snap(name) {
  if (!output) return
  await tab.evaluate(() => scrollTo(0, 0))
  await tab.screenshot({ path: output + '/' + name + tab.viewportSize().width + '.png' })
}
async function main() {
  browser = await chromium.launch({ executablePath: chrome })
  try {
    for (const width of [375, 320, 430]) {
      tab = await browser.newPage({ viewport: { width, height: width === 320 ? 640 : 790 } })
      await tab.route('**/*', (r) => r.abort())
      app.onHide()
      storage.clear()
      page = null
      await open('desk')
      await snap('desk')
      assert.equal(await tab.locator('.voice-key').count(), 0)
      page.setData({ mode: 'cloud', voiceState: 'recording', voiceCountdown: 5 })
      await draw()
      const tools = tab.locator('.voice-tools button')
      assert.equal(await tools.count(), 3)
      assert.equal(await tools.evaluateAll(buttons => new Set(buttons.map(b => b.offsetTop)).size), 1)
      assert.equal(await tab.locator('.speech-countdown').textContent(), '还剩 5 秒')
      await snap('voice')
      page.setData({ mode: 'local', voiceState: '', voiceCountdown: 0 })
      await draw()
      await act('.example')
      await act('[data-index="1"]')
      await act('[data-tone="短一点"]')
      await snap('play')
      await act('[bindtap="copy"]')
      assert.match(clipboard, /我得先保原定/)
      await open('desk')
      await act('[data-key="input"]', '对方说下班前再接一个，今晚做完。')
      await act('[data-value="守住原排期"]')
      assert.equal(await tab.locator('.scene-picks .active').count(), 1)
      await act('[data-key="goal"]', '守住新排期')
      assert.equal(await tab.locator('.scene-picks .active').count(), 0)
      await act('[data-value="守住原排期"]')
      assert.equal(await tab.locator('[data-key="input"]').inputValue(), '对方说下班前再接一个，今晚做完。')
      await snap('compose')
      await act('[bindtap="create"]')
      await snap('detail')
      await act('[data-tone="软一点"]')
      await act('[bindtap="copy"]')
      assert.equal(page.data.item.status, 'active')
      assert.match(clipboard, /想跟您商量/)
      const id = page.id
      await open('detail', { id })
      assert.equal(page.data.copied, true)
      await snap('copied')
      await act('[data-action="sent"]')
      assert.equal(page.data.item.status, 'waiting')
      assert((await tab.locator('.tag.waiting').innerText()).includes('刚发出'))
      await snap('wait')
      await act('[data-key="reply"]', '好，那明天再安排。')
      await act('[data-action="reply"]')
      assert.equal(page.data.turns[0].speech, clipboard)
      await act('[bindtap="showCard"]')
      await snap('card')
      await act('[bindtap="approveCard"]')
      await act('[data-type="copy"]')
      assert(!clipboard.includes('下班前再接一个'))
      await act('[bindtap="hideCard"]')
      await act('[bindtap="openCloseSheet"]')
      await act('[data-key="used"]', '把两项交付摆出来一起选')
      await act('[data-key="counterpart"]', '同意明天再安排')
      await act('[data-key="outcome"]', '保住周五的交付，明早再定新增需求。')
      await snap('review')
      await act('[data-action="close"]')
      assert.equal(page.data.item.status, 'closed')
      await open('detail', { id })
      assert.equal(page.data.item.review.counterpart, '同意明天再安排')
      await snap('closed')
      await act('[data-action="reopen"]')
      assert.equal(page.data.item.status, 'active')
      await act('[data-key="reviews"]')
      assert((await tab.locator('body').innerText()).includes('同意明天再安排'))
      await act('[bindtap="align"]')
      await act('[bindtap="more"]')
      await act('[data-key="person"]', '叶组长')
      await act('[data-key="project"]', '新品路演')
      await act('[data-key="newText"]', '周会材料原定周五交付')
      await act('[bindtap="addFact"]')
      await snap('align')
      await act('[data-action="compose"]')
      await open('detail', { id })
      await act('navigator[url*="library"]')
      await act('[bindtap="edit"]')
      await act('[data-key="values.role"]', '产品负责人')
      await act('[bindtap="save"]')
      assert.equal(page.data.items[0].linked, true)
      await act('[data-type="projects"]')
      await act('[bindtap="edit"]')
      await act('[data-key="values.risks"]', '还差定稿人确认')
      await snap('proj')
      await act('[bindtap="save"]')
      await act('[data-type="people"]')
      await snap('lib')
      await act('navigator.grow')
      await snap('person')
      await act('[bindtap="unlinkCase"]')
      assert.equal(page.data.related.length, 0)
      await act('[bindchange="linkCase"]', '0')
      assert.equal(page.data.related[0]._id, id)
      await open('calendar')
      await act('[bindtap="edit"]')
      await act('[data-key="name"]', '新品路演方案定稿')
      await act('[data-key="notes"]', '核对路演顺序和宣发时间')
      await snap('event')
      await act('[bindtap="save"]')
      assert.equal(page.data.events.length, 1)
      await snap('cal')
      await act('[data-days="7"]')
      assert.equal(page.data.days.length, 7)
      await act('[data-days="14"]')
      await snap('fortnight')
      assert.equal(page.data.days.length, 14)
      await act('[data-date]')
      await act('[bindtap="edit"][data-id]')
      await act('[data-key="name"]', '手滑输错的标题')
      await act('[bindtap="cancel"]')
      assert.equal(page.data.events[0].name, '新品路演方案定稿')
      await act('[bindtap="prepare"]')
      assert.equal(page.data.goal, '明确会议目标')
      await act('[bindtap="create"]')
      await open('desk')
      await snap('resume')
      assert.equal(await tab.locator('.resume').count(), 1)
      await open('today')
      assert(page.data.actions.length >= 2)
      await snap('today')
      await open('settings')
      await snap('settings')
      await act('[bindtap="toggleLogs"]')
      assert(page.data.showLogs)
      await open('ideas')
      await snap('ideas')
      await act('[catchtap="toggleFav"]')
      await act('[bindtap="toggleFavOnly"]')
      assert.equal(page.data.items.length, 1)
      const idea = page.data.items[0]
      await act('[bindtap="expand"]')
      await act('[bindtap="use"]')
      assert.equal(page.data.idea, idea.title)
      assert.equal(page.data.input, '我要给老板汇报一件事，对方可能只给我 30 秒：')
      await act('[bindtap="clearIdea"]')
      await act('[bindtap="clearInput"]')
      await open('profile')
      await act('[data-label="直接利落"]')
      await act('[data-label="产品/设计"]')
      await snap('profile')
      await act('[bindtap="save"]')
      await open('desk')
      assert.equal(page.data.profileTag, '直接利落')
      await open('things')
      await snap('things')
      await act('[data-index="4"]')
      assert.equal(page.data.items.length, 0)
      await open('desk')
      await act('[data-key="input"]', '赶进度'.repeat(500))
      await act('[data-key="goal"]', '等对方确认。'.repeat(50))
      await act('[bindtap="create"]')
      await act('[data-key="speech"]', '长句'.repeat(600))
      await act('[bindtap="copy"]')
      assert.equal(clipboard.length, 1200)
      await act('[bindtap="showCard"]')
      await act('[bindtap="changeTier"]')
      await act('[bindtap="toggleSection"]')
      await act('[bindtap="approveCard"]')
      await act('[data-type="copy"]')
      assert(!clipboard.includes('赶进度'))
      await open('desk')
      await act('[bindtap="scan"]')
      assert.equal(page.name, 'chat-import')
      assert(page.data.error && !page.data.supported)
      await open('desk')
      await act('[bindtap="toggleContext"]')
      await act('[data-key="chat"]', '上周的新版本，今晚能发我看看吗？')
      await act('[data-value="主要是对方"]')
      await act('[bindchange="pickScene"]', '2')
      await act('[data-value="先满足眼下需要"]')
      await snap('speakers')
      await act('[bindtap="saveDraft"]')
      const chatId = page.id
      assert.equal(page.data.item.title, '上周的新版本，今晚能发我看看吗')
      await act('[bindtap="align"]')
      await act('[bindchange="source"]', '0')
      await act('[data-key="material"]', '我会先核对测试结果')
      await act('[data-value="主要是我"]')
      await act('[data-action="compose"]')
      await open('detail', { id: chatId })
      assert.deepEqual(page.data.item.speakers, ['双方对话', '主要是我'])
      await act('[data-key="speech"]', '我先同步已完成的部分')
      await act('[data-action="edit"]')
      await act('[data-key="history"]')
      await act('[bindtap="history"]')
      assert.notEqual(page.data.speech, '我先同步已完成的部分')
      await act('[data-key="ask"]')
      await act('[data-key="question"]', '要注意什么？')
      await act('[data-action="ask"]')
      assert(page.data.item.questions[0].answer)
      await act('[data-action="sent"]')
      await open('today')
      await act('[bindinput="field"]', '我再看看。')
      await act('[bindchange="reply"]', '0')
      assert.equal(page.data.reply, '我再看看。')
      await act('[data-action="reply"]')
      await open('today')
      assert.equal(page.data.text, '')
      await open('detail', { id: chatId })
      await act('[data-action="sent"]')
      await act('[data-action="undo"]')
      await act('[data-action="shelve"]')
      await act('[data-action="reopen"]')
      assert.equal(page.data.item.status, 'active')
      await act('[bindtap="removeCase"]')
      await act('[bindtap="hideConfirm"]')
      assert.equal(page.data.item._id, chatId)
      await act('[bindtap="removeCase"]')
      await act('[bindtap="confirmAction"]')
      assert.equal(page.name, 'things')
      assert(!page.data.items.some((row) => row._id === chatId))
      const { caseKey } = require(src + '/lib/store')
      const { create } = require(src + '/lib/flow')
      const items = Array.from({ length: 104 }, (_, i) => ({
        ...create({ input: '交付计划第' + i + '项', person: '项目负责人', goal: '确认边界和交付时间' }),
        _id: 'long_' + i, updated: Date.now() - i * 3600000
      }))
      storage.set(caseKey, { items, logs: Object.fromEntries(items.map(r => [r._id, []])) })
      app.onHide()
      await open('things')
      await act('[data-index="2"]')
      const entries = tab.locator('.entry')
      assert.equal(await entries.count(), 50)
      await act('[bindtap="next"]')
      assert.equal(await entries.count(), 100)
      const things = page
      await act('.entry[url$="=long_99"]')
      assert.equal(page.data.item._id, 'long_99')
      page.onUnload?.()
      page = things
      app.caseList.until = 0
      await page.onShow()
      await draw()
      assert.equal(await entries.count(), 100)
      await act('[bindtap="next"]')
      assert.equal(await entries.count(), 104)
      assert.equal(await tab.locator('[bindtap="next"]').count(), 0)
      await act('.search-input', '第103项')
      await new Promise(resolve => setTimeout(resolve, 180))
      await draw()
      assert.equal(await entries.count(), 1)
      await snap('old-match')
      await act('.entry')
      assert.equal(page.data.item._id, 'long_103')
      await open('today')
      const candidates = tab.locator('navigator[url*="caseId=long_"]')
      assert.equal(await candidates.count(), 3)
      await act('[bindtap="expand"]')
      assert.equal(await candidates.count(), 104)
      await act('[bindtap="expand"]')
      assert.equal(await candidates.count(), 3)
      await snap('long-today')
      console.log('PASS', width, notice, 'pagination, search, open old case and candidate expansion')
      await tab.close()
    }
  } finally {
    await browser.close()
  }
}
main().catch((e) => {
  console.error(e)
  process.exitCode = 1
})
