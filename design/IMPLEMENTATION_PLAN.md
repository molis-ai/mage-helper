# 《马哥的馊主意》实现计划与 PR 拆分

> 状态：v1 · 可开工  
> 上游：[PRODUCT_VISION.md](./PRODUCT_VISION.md) · [PRODUCT_UX.md](./PRODUCT_UX.md)  
> 策略：**路径 D 竖切打穿**；其它模块入口齐、先薄后深  
> 基线代码：`app/`（Tauri 2 + React + 日历 + BYOK + 流式 LLM）

---

## 0. 目标与非目标

### 0.1 v1 竖切成功标准（路径 D 可演示）

小圈子用户能在桌面完成：

1. 欢迎 → 生存环境三问（可跳过）  
2. 救个急（芯片 + 粘贴聊天）→ 拆局可见 → 意图（可免）→ 工作台  
3. 复制话术 → 我发出去了 → 贴回复 → 同一 Case 更新  
4. 结束沉淀（≤3 问）→ 人物候选（不偷偷写）  
5. 生成分享卡（情景·思路·方案 + 两档脱敏）  
6. H5：看卡 → 设置引导（可跳）→ 试水入口（可先链回桌面/说明）

### 0.2 本阶段非目标

- 官方 IM OAuth（飞书/企微等）  
- 内容广场 / 发现页 / 社区  
- 人物·项目·主意库的「深」信息架构（有壳即可）  
- 马哥正脸 IP 终稿（占位 SVG/图即可）  
- 多设备同步、云账号体系  

---

## 1. 现状可复用资产

| 已有 | 路径 | 复用方式 |
|------|------|----------|
| Tauri 壳 + 窗口配置 | `app/src-tauri/` | 保留；改 productName/标题为产品名 |
| BYOK + 钥匙串 | `secrets.rs` + Settings | 迁入设置路由，**移出顶栏** |
| Provider 列表 / 测 Key | `commands.rs` | 保留 |
| 流式 LLM | `llm/openai_compat.rs` + `chat_stream` | 扩成「拆局/建议/贴回复重算」多种 prompt |
| Skill 骨架 | `llm/skills.rs` | 扩展 case 分析 / 分享卡 / 脱敏 prompt |
| 本地日历 | `calendar.rs` | 会前 PR 再接；竖切 D 可不阻塞 |
| 前端 IPC | `lib/ipc.ts` | 按命令表扩展 |

### 1.1 需要结构性重做

| 现状 | 目标 |
|------|------|
| 日程侧栏 + 会前卡 + Chat | 导航：今天 / 救个急 / 事情 / 人物 / 项目 / 主意库 |
| 无 Case 实体 | Case 状态机 + 本地持久化 |
| 无分享 / 无 onboarding | 环境三问 + 分享卡 + H5 |
| 冷灰工具 UI | 暖亮热闹壳（可先 CSS token，后补插画） |

---

## 2. 目标架构（竖切够用）

```text
app/src/
  main.tsx
  app/
    shell/           # 窗口壳、导航、路由
    routes/          # today, rescue, case, cases, person, project, ideas, settings, onboarding
    components/      # SpeechBlock, MageAvatar, FactList, ShareModal, ...
    state/           # zustand/context：cases, world, ui
    lib/ipc.ts
    styles/tokens.css

app/src-tauri/src/
  domain/            # case, person, project, material, world（纯数据 + 序列化）
  store/             # 本地 JSON/SQLite 读写
  llm/               # 已有 + case_analyze, case_revise, share_card, redact
  calendar.rs        # 已有
  secrets.rs         # 已有
  commands.rs        # 薄 IPC 层

share-h5/            # 可选独立 Vite 小站，或 monorepo 子包
  读分享 payload（链接 query / 静态 JSON）+ 引导 CTA
```

**存储建议（v1）**：应用数据目录下 JSON（或 SQLite 单文件）。  
实体：`WorldProfile` · `Case` · `Person` · `Project` · `Material` · `ShareSnapshot`。  
先 JSON 可加快竖切；Case 量起来再迁 SQLite（单独 PR）。

### 2.1 Case 状态（与 UX 一致）

`draft → analyzing → need_input ⇄ analyzing → need_action → waiting ⇄ need_action → resolved | abandoned`

---

## 3. 里程碑总览

| 里程碑 | 名称 | 用户可感知结果 | 预估 |
|--------|------|----------------|------|
| **M0** | 壳与数据底座 | 新导航可点；数据能读写；旧 Chat 顶栏逻辑下线 | 2–4 人日 |
| **M1** | 环境 + 救急到工作台 | 走完到「可复制话术」 | 4–6 人日 |
| **M2** | 跟进 + 沉淀 | 发出去 / 贴回复 / 结束三问 / 人物候选 | 3–5 人日 |
| **M3** | 分享卡 | 桌面生成三件套 + 两档脱敏 + 复制 | 2–3 人日 |
| **M4** | H5 落地最小 | 看卡 + CTA + 引导回桌面/试水说明 | 2–3 人日 |
| **M5** | 薄模块补齐 | 今天队列、会前接日历、人物/项目/主意库壳 | 3–5 人日 |
| **M6** | 打磨 | 文案、空态、错误、暖亮视觉、马哥占位统一 | 2–3 人日 |

**路径 D = M0→M4 串起来可演示。** M5/M6 可与小圈子试用并行。

---

## 4. PR 拆分（依赖顺序）

```text
PR1 壳与路由
  └─ PR2 领域模型 + 本地存储
       ├─ PR3 生存环境 onboarding
       ├─ PR4 救个急 + 分析管线 + 意图
       │    └─ PR5 事情工作台 UI（双栏 + 话术）
       │         └─ PR6 跟进（发出去 / 贴回复重算）
       │              └─ PR7 结束沉淀 + 人物候选
       └─ PR8 分享卡生成与脱敏
            └─ PR9 H5 落地最小
PR10 今天注意力（可与 PR6 后并行）
PR11 日历会前接入（依赖日历已有）
PR12 人物/项目/主意库薄页
PR13 视觉与马哥占位统一
PR14（可选）JSON→SQLite
```

---

### PR1 — 应用壳与路由骨架

**目标**：去掉「职场助理顶栏换模型」主路径；换成宪法导航。

| 项 | 内容 |
|----|------|
| 前端 | React Router（或简易 view state）；Shell + Nav：今天/救个急/事情/人物/项目/主意库/设置 |
| 后端 | `productName` / 窗口标题改为「马哥的馊主意」 |
| 设置 | 迁入 `/settings`：provider、Key、测连（复用现命令） |
| 验收 | 各导航可进占位页；设置能存 Key、测通 |

**不包含**：Case 业务、LLM 分析。

---

### PR2 — 领域模型与本地持久化

**目标**：Case/World/Person 可序列化读写。

| 实体 | 关键字段（最小） |
|------|------------------|
| WorldProfile | who, where, with[], skipped?, updatedAt |
| Case | id, title, status, goal, goalKey, input, materials[], advice{judge,speech,steps,branches,caution}, version, personIds, projectIds, createdAt, updatedAt |
| Material | id, kind(chat/text/image…), raw, parsed?, localOnly |
| Person | id, name, roleHint, notes, candidateUpdates[] |
| Project | id, name, goalOneLiner, risks[] |
| ShareSnapshot | caseId, tier, sit, think, sol, createdAt |

| 项 | 内容 |
|----|------|
| 后端 | `store` 模块：load/save；commands：`get_world` `save_world` `list_cases` `get_case` `upsert_case` … |
| 前端 | thin API + 内存缓存 |
| 验收 | 重启 App，Case 与 World 仍在 |

---

### PR3 — 生存环境 Onboarding

**依赖**：PR1、PR2  

| 项 | 内容 |
|----|------|
| UI | 三步：我是谁 / 我在哪 / 常跟谁；进度条；跳过 |
| 逻辑 | 首次启动无 world → 进 onboarding；跳过也记 `skipped` |
| 验收 | 跳过与完成都能进救个急；设置可重设三问 |

---

### PR4 — 救个急 + 拆局管线 + 意图

**依赖**：PR2；LLM 复用  

| 项 | 内容 |
|----|------|
| UI | 大输入、场景芯片、粘贴聊天材料条（说话人确认可先简） |
| 命令 | `analyze_case`（非流式结构化 JSON 或流式+最终 JSON） |
| Prompt | 输出：title, facts[{status,text}], needs_intent, intent_options?, draft_goal |
| 状态 | draft → analyzing → need_input \| need_intent \|（可直接 need_action 若跳过意图） |
| 验收 | 一句话提交后见阶段进度，得到事实条与意图选项 |

**粘贴聊天 v1**：大文本识别为 material；可选简单「我/对方」标注；不做 OCR 也可先只做文本。

---

### PR5 — 事情工作台（建议 UI）

**依赖**：PR4  

| 项 | 内容 |
|----|------|
| UI | 双栏：目标/判断/话术纸/步骤/分支/底栏；右栏人项目材料出域占位 |
| 命令 | `generate_advice`：在 goal 确定后生成 judge/speech/steps/branches/caution |
| 交互 | 复制、改写芯片（可先 4 个预设调 temperature/二次 prompt 只改 speech） |
| 验收 | 意图确认后首屏可复制；主按钮=复制 |

**可与 PR4 合并**若人力少，但评审更难；优先拆开。

---

### PR6 — 跟进：发出去了 / 贴回复

**依赖**：PR5  

| 项 | 内容 |
|----|------|
| 状态 | need_action → waiting；贴回复 → need_action + version++ |
| 命令 | `revise_case_with_reply`：输入对方文本，更新 advice，保留 goal |
| UI | 横幅「已根据新回复更新」；底栏模式切换 |
| 验收 | 不新建 Case；旧 speech 进 history 可选 |

---

### PR7 — 结束沉淀 + 人物候选

**依赖**：PR6  

| 项 | 内容 |
|----|------|
| UI | 结束三问模态 |
| 逻辑 | status=resolved；从 Case 抽 Person 候选（规则或 LLM 一小段 JSON） |
| 写入 | 仅用户点「加入画像」才 upsert Person |
| 验收 | 结束后今天不再主推该 Case；人物页可见候选 |

---

### PR8 — 分享卡（桌面）

**依赖**：PR5（有 advice 即可；最好 PR7 后主推）  

| 项 | 内容 |
|----|------|
| 命令 | `build_share_card(case_id, tier)` → sit/think/sol 文本；`pub` 强制脱敏 prompt |
| UI | 预览模态、两档、复制文案；（可选）html2canvas 出图后置 |
| 验收 | 默认可公开无真人名/项目暗号；仅好友档更具体 |

---

### PR9 — H5 落地最小

**依赖**：PR8  

| 项 | 内容 |
|----|------|
| 形态 | `share-h5/` 静态页或 GitHub Pages；URL 带 `s=` 编码/短 id |
| v1 简化 | 无后端短链时：query 传压缩 payload 或示例静态卡 |
| CTA | 按我的情况试 → 深链桌面（`mage-helper://` 可选）或「打开桌面 App 试水」说明 |
| 验收 | 手机微信能打开卡面；能理解三件套；有转化路径（即使先是下载/打开说明） |

**说明**：真·H5 内完成 LLM 试水可作为 M4.1，不阻塞桌面路径 D 演示。

---

### PR10 — 今天注意力页

**依赖**：PR2、PR6  

| 项 | 内容 |
|----|------|
| 逻辑 | 按 UX 排序硬规则聚合 Case +（可选）下一场会 |
| UI | 捕获入口跳转救个急；最多 3 条主队列 |
| 验收 | 有 need_action 时 10 秒内可点进工作台 |

---

### PR11 — 会前 + 日历

**依赖**：PR1、已有 calendar、PR5 更佳  

| 项 | 内容 |
|----|------|
| 复用 | `get_upcoming_events`、`prepare_meeting` |
| 改造 | 会前结果写入/挂接 Case，而非孤立卡片 |
| 验收 | 今天显示下一场会；一点进准备态 |

---

### PR12 — 人物 / 项目 / 主意库薄页

**依赖**：PR2、PR7  

| 项 | 内容 |
|----|------|
| 人物 | 列表 + 详情三块（怎么合作/状态/候选） |
| 项目 | 列表 + 详情（目标/风险/关联 Case 链接） |
| 主意库 | 静态 3～5 条 markdown/JSON +「按我的情况改」→ 预填救个急 |
| 验收 | 导航不空；从工作台返回条可用 |

---

### PR13 — 视觉与马哥占位

**依赖**：壳已在；可随时穿插  

| 项 | 内容 |
|----|------|
| tokens | 暖亮色、圆角描边、话术黄纸 |
| MageAvatar | 统一组件；欢迎/拆局/分享/空态 |
| 文案 | 黑话短句，功能标签直白 |
| 验收 | 主路径不再像旧「职场助理」灰工具 |

---

### PR14 —（可选）存储升级 SQLite

仅当 JSON 痛点出现：并发、查询、材料变大。

---

## 5. 后端命令表（竖切最小）

| Command | PR | 说明 |
|---------|-----|------|
| `get_world` / `save_world` | 2–3 | 战场三问 |
| `list_cases` / `get_case` / `upsert_case` | 2 | CRUD |
| `analyze_case` | 4 | 材料→事实/意图 |
| `generate_advice` | 5 | goal→建议结构 |
| `rewrite_speech` | 5 | 只改话术 |
| `mark_case_sent` | 6 | → waiting |
| `revise_case_with_reply` | 6 | 贴回复 |
| `resolve_case` | 7 | 三问结果 |
| `list_persons` / `apply_person_candidate` | 7–12 | 候选写入 |
| `build_share_card` | 8 | 脱敏三件套 |
| 已有 `list_providers` / `save_api_key` / `chat_stream` / `get_upcoming_events` | — | 保留 |

流式：拆局阶段可用前端假进度 + 后端单次 JSON；或 `chat_stream` 打阶段日志。竖切优先 **可靠结构化输出**，再优化流式体验。

---

## 6. 前端路由表

```text
/onboarding/welcome
/onboarding/world
/today
/rescue
/cases
/cases/:id          # 含 analyzing / intent 子态 UI
/people
/people/:id
/projects
/projects/:id
/ideas
/ideas/:id
/settings
/settings/models
```

分享 H5 不在 Tauri 路由内。

---

## 7. 风险与对策

| 风险 | 对策 |
|------|------|
| LLM JSON 不稳定 | schema 校验 + 重试 + 降级半结构化 |
| 竖切范围膨胀 | M0–M4 未演示完不做发现页/IM |
| 粘贴聊天体验烂 | PR4 单独立「材料条」验收，不埋进大 PR |
| H5 无后端 | 先静态卡 + 说明；短链后置 |
| 与旧 Chat UI 纠缠 | PR1 直接替换主壳，旧组件只复用 Settings 逻辑 |
| 脱敏不足导致不敢转 | PR8 默认可公开档单独 prompt 测例 |

---

## 8. 建议开工顺序（一人全栈时）

**Week 1**：PR1 → PR2 → PR3 → PR4  
**Week 2**：PR5 → PR6 → PR7  
**Week 3**：PR8 → PR9 → PR10  
**Week 4**：PR11–13 打磨 + 小圈子试用  

两人时：A 做 PR1–2–5–6 壳与工作台；B 做 PR4–8 LLM/分享；汇合 PR7/9。

---

## 9. 每 PR 的 Definition of Done

1. 符合对应 UX 验收句（见 PRODUCT_UX §11–12）  
2. 本地可 `npm run tauri dev` 走通该 PR 路径  
3. 无 Key 时有明确设置引导，不白屏  
4. 不引入官方 IM、不引入社区  
5. 中文 UI 文案符合黑话但不挡功能理解  

---

## 10. 文档回写

| 完成后 | 动作 |
|--------|------|
| 本计划确认 | 宪法 §10 勾选「技术拆分」 |
| PR1 合并 | 更新 app README：如何跑、导航说明 |
| 路径 D 演示通 | 在 PRODUCT_UX 顶注「已实现竖切 D」日期 |

---

## 11. 你现在可以拍板的两件事

1. **存储**：v1 用 JSON（推荐开快）还是直接 SQLite？  
2. **H5**：与桌面 monorepo 子包，还是先单 HTML 静态页？  

默认推荐：**JSON + monorepo 内 `share-h5/` 静态页**，减少决策阻塞。

---

*确认本计划后，下一步执行 **PR1（应用壳与路由）** 即可开工。*
