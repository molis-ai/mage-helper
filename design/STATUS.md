# 实现状态（相对 IMPLEMENTATION_PLAN / PRODUCT_UX）

更新：2026-07-25（多源日历 + 事件 CRUD + 日历页动线）

## 本轮补齐

- **端到端复查 + 卫生清理 + 推送**：IPC/路由/CaseStatus 审计无悬空 invoke；日历/路径 D 单测全绿；死代码与重复 CSS 清理后 `cargo test --lib` / `npm run build` 通过并 push origin

- **多源日历**
  - 统一 `CalendarEvent`（`sourceId` / 标签 / 描述）
  - 源：`local`（macOS 只读）· `fixture`（应用内可写演示 CRUD）· `google` · `outlook` · `feishu`
  - 无云凭证：不崩，状态诚实「未配」；探测脚本/命令可 SKIP
  - 表单时间用**本地墙钟** datetime-local（修 UTC slice 偏移）
  - 飞书：list 用 Unix 秒；事件时间归一 RFC3339；**必填真实 calendar_id**（拒 primary）
- **事件 CRUD**：IPC `calendar_create/update/delete` + 按范围 `calendar_list_range`；fixture 全绿单测
- **日历 UI**：主导航「日历」· 日/周列表 · 新建/编辑弹层 · 删除确认 · 空态 · 未连接云源提示 · **会前准备** 进 Case
- **设置**：更多设置 → 日历连接（token 钥匙串 + 探测）
- **今天**：下一场会旁「打开日历」

## 此前能力（保留）

路径 D · LLM 上下文加深 · 手输模型 · 关系图 · IM · OCR · 分享 · 托盘

## 仍后置

钉钉/企微日历 · 完整 OAuth 浏览器流 · 本机 EventKit 写入（TCC）· CalDAV 通用 · 冲突合并
