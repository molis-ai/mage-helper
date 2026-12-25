const { options, cleanProfile } = require('../../lib/profile')
const { readProfile, saveProfile, notify } = require('../../lib/store')
const labels = { who: '我是谁', where: '在哪混', with: '常跟谁打交道 · 多选', tone: '马哥说话风格' }
const lines = [
  '先把能交什么讲明白，再约下次确认时间。',
  '先报确定能交的部分。没排准的日子，咱先别拍板。',
  '先讲结论。能交什么、缺什么、谁拍板？',
  '嘴上抢跑，周五加班的可是你。先报能交的。',
  '先接住对方的着急，再一起商量能先交哪一块。'
]

Page({
  data: { groups: [], example: '' },
  onLoad() { this.draw(readProfile()) },
  draw(profile) {
    this.profile = profile
    const groups = Object.keys(labels).map(key => ({
      key, title: labels[key],
      choices: options[key].map((label, index) => ({
        label, selected: key === 'with' ? profile.with.includes(label)
          : (key === 'tone' && !profile.tone ? index === 0 : profile[key] === label)
      }))
    }))
    this.setData({ groups, example: lines[Math.max(0, options.tone.indexOf(profile.tone))] })
  },
  pick(e) {
    const { key, label } = e.currentTarget.dataset
    const current = this.profile[key]
    const value = key === 'with'
      ? (current.includes(label) ? current.filter(v => v !== label) : [...current, label])
      : (current === label ? '' : label)
    this.draw(cleanProfile({ ...this.profile, [key]: value }))
  },
  reset() { this.draw(cleanProfile()) },
  save() {
    try { saveProfile(this.profile) }
    catch (_) { return notify('保存失败，请检查本机存储空间') }
    const success = () => notify('偏好已保存')
    wx.navigateBack({
      success,
      fail: () => wx.switchTab({ url: '/pages/desk/index', success })
    })
  }
})
