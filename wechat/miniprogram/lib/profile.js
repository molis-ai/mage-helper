const options = {
  who: ['研发/技术', '产品/设计', '运营/市场', '管理/老板', '其他打工人'],
  where: ['大厂业务线', '创业公司', '传统企业', '外包/乙方', '自由职业'],
  with: ['直属老板', '跨部门同事', '客户', '下属', '平级搭档'],
  tone: ['不限（默认务实）', '稳妥保底', '直接利落', '毒舌点醒', '柔和留面子']
}

function cleanProfile(value) {
  const raw = value && typeof value === 'object' && !Array.isArray(value) ? value : {}
  const one = key => options[key].includes(raw[key]) ? raw[key] : ''
  const contacts = Array.isArray(raw.with) ? raw.with.slice(0, 5) : []
  const tone = one('tone')
  return {
    who: one('who'), where: one('where'),
    with: options.with.filter(name => contacts.includes(name)),
    tone: tone === options.tone[0] ? '' : tone
  }
}

module.exports = { options, cleanProfile }
