# 代码整理与去冗余

> 状态：已完成（verify-all OK，118 rust tests + tsc/vite + check-*.mjs）  
> 完成等级：**功能可用保持**（不改产品行为，只整理实现）  
> 日期：2026-09-04

## 背景与目标

仓库在 7 月底冲刺后留下几处结构债：服务层单文件过大、前后端对同一 IPC 字段同时读 camelCase/snake_case、有未使用命令、工作台页面过长。目标是去掉重复实现、把模块边界理清，**用户可见行为不变**。

## 当前问题（证据）

1. `app/src-tauri/src/services/_impl.rs` 约 4176 行：存储辅助、prompt 拼装、业务命令、测试混在一个文件。
2. 后端 domain/calendar/im 已 `serde(rename_all = "camelCase")`，前端类型与读取仍双写 `sourceId`/`source_id` 等。
3. IPC `calendar_connect_guide`（单数）已无前端调用，只留 `calendar_connect_guides`。
4. `ipc.ts` 里创建/更新日历事件的 payload 映射重复。
5. `CaseWorkbench.tsx` 约 1565 行，确认面板与底栏可按已有 `pages/case/` 方式拆出。
6. `App.tsx` 设置路由判断重复罗列。

## 范围

做：

- 拆 `services/_impl.rs` 为 `common` / `prompts` / `ops` / `tests`，`mod.rs` 继续对外 `pub use`，调用方路径不变。
- 前端 IPC 响应统一按 camelCase 读；保留一个小 helper 兼容偶发 snake_case。
- 删除未使用的 `calendar_connect_guide` 命令。
- 去重日历事件 payload；设置路由判断收到 `routeKeys`。
- 工作台拆出确认面板与底栏组件。
- 删除仓库根目录已 gitignore 的源始头像文件（成品在 `app/public/avatars/`）。

不做：

- 不改 Case 状态机、LLM prompt 语义、Skill 目录。
- 不改 JSON+SQLite 双写（迁移/回滚路径）。
- 不删飞书/Slack/Telegram 适配器、不改日历源。
- 不重写 `App.css`、不做视觉改版。
- 不把 FE/BE 镜像纯函数（waitingAge / speaker / capture / busyStage）合成一份：它们是有意的契约双端，有 `check-pure-libs` 与 Rust 单测。
- 不改删除命令的 camel/snake 双参数（已知 Tauri 参数解析坑）。

## 方案

### 服务层

| 模块 | 职责 |
|------|------|
| `common.rs` | `with_store`、id/时间、world/case 读写、语气、`clip_chars`/`shorten_err` |
| `prompts.rs` | LLM 上下文拼装、关联历史、关系视图 helper、会前本地上下文 |
| `ops.rs` | 事情/人物/项目/主意/分享/追问/分析等命令 |
| `tests.rs` | 原 `_impl` 测试原样搬迁 |

`crate::services::foo` 对外符号不变。

### 前端线格式

新增 `lib/wire.ts`：`wireStr` / `wireBool`，优先 camelCase。日历/IM/桌宠状态类型去掉 snake 并列字段。`normalizeGuide` 仍接受 snake 输入（纯函数测试覆盖）。

### 工作台

- `pages/case/CaseConfirmPanel.tsx`
- `pages/case/CaseDock.tsx`  
主文件只保留状态与编排。

## 验收

1. `cd app && npm run verify` 通过（cargo test --lib、tsc+vite、check-*.mjs）。
2. 前端不再为同一 IPC 字段维护两套类型声明。
3. `calendar_connect_guide` 不再注册。
4. `services/_impl.rs` 删除；原测试全部仍在 `services` 模块下可跑。
5. 导航、救个急、工作台确认/底栏的 DOM testid 仍在（`confirmation-workbench`、`matters-page`、`followup-stream-dock`）。
6. 无产品行为变更：不改 prompt 文本、不改状态枚举、不改默认导航。

## 验证命令

```bash
cd app && npm run verify
```

## 假设与开放问题

- Tauri 2 对 **返回值** 走 serde camelCase；对 **命令参数** 删除类命令仍双键，本次不收敛。
- `ProviderInfo` 本身没有 `rename_all`，前端继续用 `has_key` / `base_url`，不纳入本次字段统一。
