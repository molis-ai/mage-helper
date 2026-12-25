// 在导入微信开发者工具前运行。重复执行时保留已有的本地配置。
const fs = require('node:fs')
const path = require('node:path')

function init(file, content) {
  const dest = path.join(__dirname, file)
  if (fs.existsSync(dest)) return
  fs.writeFileSync(dest, content, {flag: 'wx'})
  console.log('已创建', file)
}

for (const name of ['project.config', 'cloudbaserc']) {
  init(name + '.json', fs.readFileSync(path.join(__dirname, name + '.example.json')))
}
init('miniprogram/env.js', "module.exports = { env: '' }\n")
