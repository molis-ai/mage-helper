# 马哥的馊主意 · 早期 Taro 版

当前微信版本请导入 [wechat/](../wechat/README.md)。这里保留 Taro 与 H5 参考、主意同步脚本及旧版测试。沿用同一 AppID 和本机数据时，可从原生版「今天 → 设置与数据」导入历史事情。

用 Taro 4 + React 18 写，和桌面版共用同一份话术库（`app/src/lib/rescuePlays.json`）。不联网、不登录，记录只存在手机本地。

## 在微信里打开

```bash
npm ci
npm run build
```

打开微信开发者工具，导入 `miniprogram/` 目录（不是 `dist/`）。默认是测试号，可以直接预览。发布前在 `project.config.json` 里换成自己的 AppID。改代码时用 `npm run dev` 持续编译。

## 在浏览器里看

```bash
npm run build:h5
python3 -m http.server 10186 --bind 127.0.0.1 --directory dist-h5
```

打开 http://127.0.0.1:10186 ，把窗口调成手机宽度。浏览器版只用来看界面和动线。分享菜单、键盘顶起、角标和剪贴板授权要在微信里试。

## 检查

```bash
npm run typecheck
npm test
npm run test:ui   # 先 build:h5，再用 CHROME 指向测试用的 Chromium
```

## 目录

| 路径 | 内容 |
|------|------|
| `src/lib/engine.ts` | 识别场景、挑回复，规则与 Rust 版 `local_replies.rs` 一致 |
| `src/lib/threads.ts` | 一件事的状态流转，纯函数 |
| `src/lib/ideas.json` | 从 Rust 主意库生成，改完原稿后跑 `node scripts/sync-ideas.mjs` |
| `src/lib/card.ts` | 用画布画分享卡 |
| `scripts/tab-icons.mjs` | 标签栏图标源稿 |

动线和取舍见 [specs/wechat-miniprogram/spec.md](../specs/wechat-miniprogram/spec.md)。
