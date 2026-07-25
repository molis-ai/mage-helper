# 马哥状态 Icon · 第三轮

本轮基于 2026-07-25 最新主线里的 5 张正式头像继续补状态，不再分叉新的画风。共同标准是：

- 保留当前标准脸：略圆、黑色短发、黑框眼镜、黑色圆领上衣。
- 延续暖奶油底、黄色主色、少量珊瑚红与薄荷绿。
- 手绘墨线、干刷、轻微孔版印刷颗粒；在 28–88 px 圆形裁切中仍能读出神态。
- 人设是“嘴毒心软的年轻损友”：敏锐、第一性原理、真诚、乐于帮忙，不刻薄、不油腻。

## 候选与产品位置

| 状态 | 文件 | 首要使用位置 |
|---|---|---|
| 眨眼邀你开口 | `mage-wink-invite-v1` | Onboarding、主意库、Today 空态；替换当前与 `smirk` 共图的 `wink` |
| 严肃追问关键信息 | `mage-serious-question-v1` | 救个急 `need_intent`、工作台目标确认、材料不足 |
| 等回应观察中 | `mage-waiting-observe-v1` | Today「等回应」、事项等待态、桌宠 compact/等待态 |
| 翻车后扶你重来 | `mage-supportive-retry-v1` | 桌宠/工作台错误、模型不可用、复制失败、离线兜底 |

每张同时保留：

- 原始 PNG：1254 × 1254，用于继续迭代。
- `-512.jpg`：与当前 `app/public/avatars/mage-N.jpg` 一致。
- `-128.jpg`：与当前小头像一致。

本轮只是候选资产，没有改动 `MageAvatar` 的 mood 类型和页面映射。

## 生成提示词

四张共用以下提示词基底：

> Square in-app character mood icon for a desktop work companion, readable in a circular crop at 28–88 px. Preserve the canonical fuller round friendly face, short tousled black hair, rectangular black glasses and black crew-neck top. The character is a deeply helpful work friend: sharp-eyed, first-principles, dryly funny, a little wicked but fundamentally kind. Use bold Chinese editorial comic portrait, hand-inked expressive linework, dry-brush and subtle risograph grain, slightly exaggerated facial acting, and a sticker-like silhouette. Match the current five Mage avatars as one coherent family. Centered close-up head and upper shoulders, face about 65% of frame, clean silhouette and generous safe padding. Warm cream, near-black, sunflower yellow, restrained coral and tiny mint accents. No text, watermark, logo, photorealism, generic AI mascot, cruelty, or corporate stock-art polish.

各状态追加：

1. **Wink / Invite**：清晰地眨一只眼，另一只眼温暖专注，嘴角带一点坏笑，头微微向用户倾斜；只保留一个很小的黄色气泡闪光。
2. **Serious Question**：目光专注而有同理心，眉头轻蹙、嘴型中性，一根食指靠近下巴，像是在隔离唯一缺失的前提；不是训斥或迷惑。
3. **Waiting / Observing**：脸颊轻靠手掌，目光略向侧方，眉毛微挑，耐心而敏锐；只保留一个没有数字的小钟形色块。
4. **Supportive Retry**：带同理心的歪嘴笑和鼓励式直视，身体略前倾，用摊开的手递出一张空白便签；表达“翻车也没事，我陪你重来”，不是庆祝、怜悯或慌张。
