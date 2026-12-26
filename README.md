# 马哥的馊主意 / Mage Helper

[中文](#中文) · [English](#english)

---

## 中文

### 这是什么

**《马哥的馊主意》** 是面向中国年轻职场人的 **桌面优先私人 AI 工作台**：调性是「办公批注式黑色幽默」，像一份被认真整理过的内部作战手册——不是在线课程，也不是通用 AI 聊天框。

核心不是闲聊，而是处理 **「一件事」**：用户把问题和材料交给马哥 → 还原事实、关联人物与项目 → 给出行动与话术 → 根据实际结果更新全景图。

当前仓库包含：产品/交互设计文档、参考材料，基于 **Tauri + React** 的桌面端（`app/`）、H5 分享页和[微信小程序](wechat/README.md)。

### 主要功能点（产品设计）

1. **救个急**  
   - 快速描述问题或导入材料，自动建立「一件事」  

2. **事情（Cases）**  
   - 管理进行中 / 等待回应 / 已结束的事项  
   - 事实、推测、未知信息在界面上明确区分  

3. **人物与项目全景**  
   - 动态协作画像；目标、承诺、决策、风险与关系  
   - 随使用逐步浮现，不要求首次填完档案  

4. **今天**  
   - 当前最值得注意的事、会议、风险与内容  
   - 会前准备从今天/日历/事情进入，不占一级导航  

5. **主意库**  
   - 通用方法 + 结合自身情况使用  

6. **本地与多模型**  
   - 本地日历、钥匙串、多模型与流式输出（设计/实现能力方向）  
   - 数据出域提示、隐私设置  

### 设计原则

1. 先让用户拿到能用的东西  
2. 判断必须能找到依据  
3. 不替用户决定他想要什么  
4. 复杂度随使用逐步浮现  

### 技术栈（App）

- `app/`：Vite + React 19 + TypeScript + Tauri 2  
- 设计文档：`PRODUCT_DESIGN.md`、`PRODUCT_DISCUSSION.md`、`PRODUCT_PLAN.md` 等  
- H5 分享：`share-h5/`  

### 开发与启动

微信小程序请进入 `wechat/` 运行 `node setup.cjs`，再用微信开发者工具导入该目录。详见[小程序开发指南](wechat/README.md)。以下命令用于桌面端。

```bash
cd app
npm install
npm run dev              # Vite 前端
npm run tauri -- dev     # 桌面客户端
npm run build
npm run tauri:build      # 或 npm run tauri:dmg
npm run verify           # scripts/verify-all.sh
```

打开产品设计：

```bash
open PRODUCT_DESIGN.md
open PRODUCT_DISCUSSION.md
```

### 目录

| 路径 | 说明 |
|------|------|
| `app/` | Tauri 桌面应用 |
| [wechat/](wechat/README.md) | 微信原生小程序，含本机模式、云函数和验收说明 |
| [miniprogram/](miniprogram/README.md) | 早期 Taro 版及 H5 参考 |
| `design/` | 设计资产 |
| `share-h5/` | 分享用 H5 |
| `PRODUCT_*.md` · `SKILLS.md` · `reference.md` | 产品与研究文档 |

---

## English

### What it is

**Mage Helper (“马哥的馊主意”)** is a desktop-first private AI workbench for young Chinese professionals: office-annotation black humor, not a course site or a generic chat box. The unit of work is a **Case**—import materials, reconstruct facts, link people/projects, propose actions and scripts, then update the panorama from real outcomes.

### Feature scope

1. **Rescue** — quick problem intake → auto Case.  
2. **Cases** — in progress / waiting / closed; facts vs guesses vs unknowns.  
3. **People & projects** — evolving maps of commitments, risks, relationships.  
4. **Today** — what matters now; meeting prep without a top-level nav item.  
5. **Idea library** — general plays + personalized application.  
6. **Local-first** — calendar, keychain, multi-model streaming, privacy controls.

### Develop & run

For the WeChat Mini Program, follow the [setup guide](wechat/README.md). The commands below run the desktop app.

```bash
cd app
npm install
npm run dev
npm run tauri -- dev
npm run verify
```

Design SSOT starts at `PRODUCT_DESIGN.md` and `PRODUCT_DISCUSSION.md`.
