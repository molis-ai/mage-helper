// 原生代码包和每个云函数必须自包含。生成内容随源码提交，校验时不改文件。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const check = process.argv.includes('--check')
const read = file => fs.readFileSync(path.join(__dirname, file), 'utf8')
const emit = (file, data) => {
  if (check) {
    if (read(file) !== data) throw Error(file + ' 与源文件不一致，请运行 node sync.cjs')
  } else fs.writeFileSync(path.join(__dirname, file), data)
}
execFileSync(process.execPath, ['../miniprogram/scripts/sync-ideas.mjs', ...(check ? ['--check'] : [])], {cwd:__dirname})
const lib = 'miniprogram/lib/'
const generated = '// 由 wechat/sync.cjs 生成，修改桌面原稿后重新同步。\nmodule.exports = '
emit(lib + 'ideas.js', generated + read('../miniprogram/src/lib/ideas.json'))
emit(lib + 'plays.js', generated + read('../app/src/lib/rescuePlays.json'))
for (const name of ['flow', 'profile', 'plays', 'engine', 'workspace']) {
  emit('cloudfunctions/mageCases/' + name + '.js', read(lib + name + '.js'))
}
