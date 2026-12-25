// 主意库的原稿在 Rust 里（app/src-tauri/src/domain/mod.rs）。这里转成 JSON 供小程序打包。
// node scripts/sync-ideas.mjs          重新生成
// node scripts/sync-ideas.mjs --check  只比对，不一致时退出码为 1
import { readFileSync, writeFileSync } from 'node:fs';

const source = new URL('../../app/src-tauri/src/domain/mod.rs', import.meta.url);
const target = new URL('../src/lib/ideas.json', import.meta.url);
const keys = ['id', 'title', 'body', 'prefill', 'scene', 'signal', 'steps', 'caution', 'who', 'what', 'situation'];

const rust = readFileSync(source, 'utf8');
const body = rust.match(/fn default_ideas\(\) -> Vec<Idea> \{\s*vec!\[([\s\S]*?)\n {4}\]\n\}/)?.[1];
if (!body) throw new Error('没找到 default_ideas()');

const ideas = body
  .split(/\n {8}idea\(/)
  .slice(1)
  .map((block) => {
    const args = JSON.parse('[' + block.replace(/\),?\s*$/, '').replace(/&\[/g, '[').replace(/,(\s*)$/, '$1') + ']');
    if (args.length !== keys.length) throw new Error('字段数对不上：' + args[0]);
    return Object.fromEntries(keys.map((key, i) => [key, args[i]]));
  });

const json = JSON.stringify(ideas, null, 2) + '\n';
if (process.argv.includes('--check')) {
  if (readFileSync(target, 'utf8') !== json) {
    console.error('ideas.json 和桌面版的主意库不一致，请运行 node scripts/sync-ideas.mjs');
    process.exit(1);
  }
} else {
  writeFileSync(target, json);
}
console.log(ideas.length + ' 条主意');
