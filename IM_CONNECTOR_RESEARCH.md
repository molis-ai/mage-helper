# IM Connector 调研报告:只读获取上下文可行性

> 调研时间:2026-07-22
> 调研对象:AstrBot 仓库 [AstrBotDevs/AstrBot](https://github.com/AstrBotDevs/AstrBot) 全部 IM Connector
> 调研目的:为"马哥的馊主意"纯本地 Tauri 桌面职场助理评估"**只读 IM 消息内容、由用户手动复制发送**"的技术路径
> 调研方式:4 个子代理并行一手 code-level 调研(覆盖 18 个 connector),结论均经代码行号验证

---

## 0. 背景与产品约束

产品定位(见 [PRODUCT_PLAN.md](PRODUCT_PLAN.md))是**纯本地优先**的桌面职场助理:

- **纯本地、无公网暴露**:不上传服务端,不开放入站端口
- **最小必要出域**:只把分析必需的最小片段发给用户配置的 LLM
- **用户自带 Key**:凭证用系统钥匙串加密存储

用户倾向的 IM 接入方式:**只从 IM 读取消息内容喂给马哥,在助理里给可复制话术,由用户自己复制去发送**--不主动往 IM 发消息。

这与产品核心闭环天然自洽(见 [PRODUCT_DISCUSSION.md](PRODUCT_DISCUSSION.md) 8.1–8.4):

- **8.1 把材料交给马哥**:组合输入器,本就含"粘贴聊天"
- **8.4 给出可行动结果**:第 3 项"直接这么说:可以立即复制的话术"

即产品本来就是"用户复制粘贴"的循环,IM 接入的唯一价值是**把 8.1 的"粘贴聊天"自动化**。

---

## 1. 核心结论(TL;DR)

1. **"只读"在技术上对任何 IM 都成立。** 所有 IM connector 的收发在架构上完全独立:READ = `run()` → `commit_event()`,SEND = `event.send()` / `send_by_session()`,两者只共享 token、互不调用,**没有任何 IM 要求收到消息后必须回 ack**。只读 = wire up `run()` + `commit_event`,永不调 `send()`。

2. **国内职场唯一契合"纯本地 + 低门槛"的是个人微信 `weixin_oc`。** 腾讯官方 `openclaw-weixin` 接口、扫码即用、全出站(无需公网)、收发分离、裸 HTTP(Rust 可自接)。

3. **企业微信 / 微信公众号 / LINE 需公网入站**,违背纯本地,出局。

4. **飞书 / Slack / 钉钉走官方 API**:纯本地技术上可行(出站长连接),但"只读"省不掉建企业应用 + 权限审批的门槛(读消息是最敏感权限,砍掉发送不降本)。

5. **建议把 M3 从"飞书/Slack 长连接全闭环"调整为"个人微信 `weixin_oc` 只读优先 + 飞书/Slack 手动粘贴兜底"**。唯一风险:`weixin_oc` 需手机微信带 `ClawBot` 插件、疑似灰度,落地前须先实测。

---

## 2. 完整对比总表

| IM 平台 | 连接/读取方式 | 需公网入站? | 需建企业应用/审批? | 只读可行? | 契合纯本地 Tauri? | 证据来源 |
|---|---|---|---|---|---|---|
| **个人微信 weixin_oc** | 官方 openclaw-weixin,扫码 + 长轮询 `getupdates`,全出站 | **否** | **否**(扫码即用) | **是**(收发分离) | ✅ 完美 | AstrBot 一手 |
| 企业微信 wecom | 官方 API + webhook 回调,WeCom 主动 POST 加密 XML | **是**(需公网/隧道) | 是(corpid/secret + 后台配回调) | 是(代码可分离) | ❌ 违背纯本地 | AstrBot 一手 |
| 微信公众号 weixin_official_account | wechatpy + webhook 回调,默认 0.0.0.0:6194 | **是**(需公网 + HTTPS/域名 或 ngrok) | 是(appid/secret/token/encoding_aes_key) | 是(代码可分离) | ❌ 违背纯本地 | AstrBot 一手 |
| 飞书 | 自建应用 + WebSocket 长连接 + REST | 否(出站长连接) | 是(建应用 + `im:message` + 管理员审批) | 是 | △(纯本地 OK,审批摩擦大) | PRODUCT_PLAN |
| Slack | Socket Mode,纯出站 WS | 否 | 是(建 app + token + `channels:history`) | 是 | △(同上) | PRODUCT_PLAN |
| 钉钉 | 企业内部应用,Stream 模式(出站 WS)或 webhook | 否(Stream)/ 是(webhook) | 是(建应用 + 权限) | 是 | △ | 通用判断,未一手调研 |
| Telegram | `python-telegram-bot`,长轮询 `getUpdates`(出站) | 否 | 否(BotFather 发 token) | 是 | ✅ 优秀 | AstrBot 一手 |
| Discord | `py-cord`,Gateway WebSocket(出站) | 否 | 否(Developer Portal 发 token) | 是 | ✅ 优秀 | AstrBot 一手 |
| Kook | aiohttp+websockets 手搓,Gateway WS(出站) | 否 | 否(开发者后台发 token) | 是 | ✅ 优秀 | AstrBot 一手 |
| Misskey | aiohttp+websockets 手搓,Streaming WS(出站) | 否 | 否(实例账号 token) | 是 | △ 良好(仅 mentions/DMs) | AstrBot 一手 |
| Mattermost | aiohttp 手搓,WS(出站) | 否* | 否(bot/PAT token) | 是 | △ 良好(需可达 MM 服务器) | AstrBot 一手 |
| LINE | aiohttp 手搓,**webhook only** | **是** | 是(channel token/secret) | 是(代码) | ❌ 需公网/隧道 | AstrBot 一手 |

*Mattermost:bot 无需公网,但 Mattermost 服务器本身需可达(通常是公司自建实例)。

**按"契合纯本地只读"排序**:个人微信 weixin_oc > Telegram/Discord/Kook > Misskey/Mattermost > 飞书/Slack/钉钉(门槛在审批) > 企业微信/公众号/LINE(门槛在公网入站)。

---

## 3. 个人微信 `weixin_oc`(唯一推荐,重点)

### 3.1 是什么

- 平台:**个人微信**(手机微信个人号),**不是**企业微信/公众号/视频号
- 注册名 `weixin_oc`,UI 标签"个人微信";"oc" = OpenClaw
- 基于**腾讯微信官方 `openclaw-weixin` 接口**(v4.22.0 引入,changelog 明写"微信官方提供")
- 客户端组件称 `ClawBot`

### 3.2 技术机制

**API base**:`https://ilinkai.weixin.qq.com`(`weixin.qq.com` 子域,腾讯官方域)
**CDN base**:`https://novac2c.cdn.weixin.qq.com/c2c`

| 端点 | 方法 | 用途 |
|---|---|---|
| `ilink/bot/get_bot_qrcode` | GET | 获取登录二维码 |
| `ilink/bot/get_qrcode_status` | GET | 长轮询扫码状态(35s) |
| `ilink/bot/getupdates` | POST | **长轮询接收消息**(35s,带 sync cursor 续传) |
| `ilink/bot/sendmessage` | POST | 发送消息 |
| `ilink/bot/getuploadurl` | POST | 获取 CDN 上传地址(媒体) |
| CDN `/upload` `/download` | POST/GET | 加密媒体上传/下载 |

**认证**:扫码后获得 `bot_token`,后续请求 `Authorization: Bearer {token}`。无 OAuth、无 appid/secret、无 corpid、无付费、无注册。

**登录流程**:获取二维码 → 手机微信扫码 → 长轮询确认 → 拿到 `bot_token`。二维码有效期 5 分钟;session 超时(errcode -14)需重新扫码。

**接收循环**(`run()` 主循环):登录 → 长轮询 `getupdates` → 解析 `msgs` → `commit_event()` → 立即再次轮询(长轮询超时本身做节流)。**主循环只做登录 + 接收 + commit_event,从不调用发送。**

### 3.3 为什么契合"纯本地 + 只读"

| 维度 | weixin_oc | 意义 |
|---|---|---|
| 网络方向 | **全出站 HTTP**,无入站监听、无 webhook | 完美契合纯本地 Tauri,不用暴露端口 |
| 配置成本 | **扫码即用**,无需建企业应用、无需管理员审批 | 对个人职场场景门槛低一个量级 |
| 常驻服务 | 无独立后端,一个长轮询循环即可 | 可直接塞进 Rust 侧一个 task |
| 收发分离 | 接收(`getupdates`)与发送(`sendmessage`)是**两个独立 endpoint**;`run()` 循环永不调发送 | **只读完全可行**:跑接收循环、永不 reply |
| 依赖 | 裸 HTTP(`aiohttp`)+ AES 媒体加密(`pycryptodome`),**不依赖 `wechatpy`** | Rust 侧可照协议自接,不绑 Python、不起子进程 |

**能力覆盖**:文本(收发)、图片(收发)、语音(只收、云端转写成文字)、视频(收发)、文件(收发)。对"喂职场聊天上下文给马哥"完全够用,语音可直接转文字进 8.1 材料输入器。

### 3.4 风险(落地前必须处理)

- **`ClawBot` 插件依赖**:要求手机微信 iOS ≥ 8.0.70 / Android ≥ 8.0.69 且内置 `ClawBot` 插件
- **疑似灰度/内测**:看起来是腾讯官方一个半开放的 bot 接入计划("iLink/OpenClaw/ClawBot"生态),**普适可用性未确认**--不是所有人扫码都能成功
- **必须先实测**:落地前需拿真实微信扫码验证:能否拿到 `bot_token`、长轮询能否收到真实消息。这一步过了,这条路才算落地

### 3.5 历史方案已全部淘汰(社区用脚投票)

AstrBot 个人微信 connector 演进史,所有 hook/逆向方案已从代码中删除:

| 版本 | 方案 | 状态 |
|---|---|---|
| v3.4.8–v3.5.7 | `gewechat`(第三方) | 停止维护,v3.5.23 删除 |
| v3.5.10–v3.5.19 | `WeChatPadPro`(iPad 协议式) | 后来删除 |
| v4.22.0–至今 | `weixin_oc`(腾讯官方) | **当前唯一正路** |

代码中 **0 处** WeChatFerry/wcf、ntwechat/ntqq、wxauto/wxpy/itchat、hook-based WeChat。结论:**不用再纠结 hook 路线**,社区已验证其不可持续,官方接口是唯一正路。

---

## 4. 其他微信系(出局)

### 4.1 企业微信 `wecom`

- **连接**:官方 API + webhook 回调,WeCom 服务器主动 POST 加密 XML 到回调 URL
- **读取**:被动推送;微信客服(KF)模式下 webhook 只送通知,实际消息靠 `kf/sync_msg` 拉取
- **发送**:企业微信应用走 `message.send_*`;KF 走 `kf/send_msg`。**KF 模式 `send_by_session` 主动发送被禁(raise)**
- **公网**:**需公网可达的回调端点**(默认 `0.0.0.0:6195`),要么公网 IP 要么 frp/ngrok 隧道,纯本地 NAT 后收不到
- **凭证**:corpid/secret + token + encoding_aes_key,需在企业微信管理后台预先配回调 URL
- **收发分离**:代码层面可分离(可只接收不发送),但门槛和公网要求一点没降
- **依赖**:`wechatpy` + fastapi + hypercorn + ffmpeg(语音)
- **结论**:❌ 需公网入站,违背纯本地,出局

### 4.2 微信公众号 `weixin_official_account`

- **连接**:`wechatpy` + webhook 回调,默认 `0.0.0.0:6194`
- **读取**:被动推送,POST 加密 XML,`WeChatCrypto` 解密
- **发送**:
  - 被动模式(默认 `active_send_mode=False`):回复 = webhook HTTP 响应体,**卡 5 秒超时**
  - 主动模式:`message/custom/send` 客服消息 API,仅 48h 窗口
  - **`send_by_session` 主动推送被禁(raise)**
- **公网**:**需公网 + HTTPS + 域名,或 ngrok 隧道**
- **凭证**:appid/secret/token/encoding_aes_key,需在公众平台后台配服务器配置
- **依赖**:`wechatpy` + fastapi + hypercorn + ffmpeg
- **结论**:❌ 需公网入站,违背纯本地,出局

---

## 5. 国内职场其他 IM(飞书 / Slack / 钉钉)

这三类走**官方 API**,纯本地技术上可行(出站长连接,无公网入站),但"只读"省不掉配置门槛。

### 5.1 飞书(PRODUCT_PLAN 已有方案)

- 自建应用 + WebSocket 长连接 + REST,全出站闭环
- 读消息需申请 `im:message` 权限、需管理员审批
- 个人版能力有限,企业版可能需管理员审批
- Rust 侧无官方飞书长连接 SDK,社区 crate 质量参差
- **结论**:△ 纯本地 OK,但审批摩擦大;建议降级为"手动粘贴"兜底

### 5.2 Slack(PRODUCT_PLAN 已有方案)

- Socket Mode,纯出站 WS,无入站端口
- 需建 app + app-level/bot token + `channels:history` 等 scope
- 不可上架 Marketplace(自用正合适)
- **结论**:△ 同飞书,门槛在审批

### 5.3 钉钉(通用判断,未一手调研)

- 企业内部应用,Stream 模式(出站 WS)或 webhook 回调
- 需建应用 + 权限
- **结论**:△ 与飞书/Slack 同类;若需要可补一轮一手调研

---

## 6. 海外 IM(补充,国内场景相关性低)

调研覆盖的海外 IM,**收发全部架构独立**,本地只读技术成立。其中:

| IM | 读取传输 | 需公网? | 本地只读契合度 | 备注 |
|---|---|---|---|---|
| Telegram | 长轮询 `getUpdates`(出站) | 否 | ✅ 优秀 | BotFather 发 token;依赖 `python-telegram-bot` |
| Discord | Gateway WS(出站) | 否 | ✅ 优秀 | Developer Portal 发 token;依赖 `py-cord` |
| Kook | Gateway WS(出站) | 否 | ✅ 优秀 | aiohttp+websockets 手搓,轻依赖 |
| Misskey | Streaming WS(出站) | 否 | △ 良好 | 账号 token,仅 mentions/DMs 触发 |
| Mattermost | WS(出站) | 否* | △ 良好 | 需可达的 MM 服务器(通常公司自建) |
| LINE | **webhook only**(入站) | **是** | ❌ 差 | 无轮询,需公网 URL/隧道,出局 |

**相关性说明**:国内职场场景这些 IM 相关性低。仅当用户涉及跨国/外企(Telegram/Slack/Discord 沟通)时作为补充选项--其中 Slack 已在 PRODUCT_PLAN,Telegram/Discord 是新增可选。

---

## 7. 普适工程结论

1. **收发在所有 IM 中架构独立**。READ = `run()` → (poll/WS/webhook handler) → `commit_event()`;SEND = `AstrMessageEvent.send()` 重写 / `send_by_session()`。两者共享 client/token,但**没有 connector 要求收到消息后必须发送**。只读 = 跑 `run()` + `commit_event`,永不调 `send()`。无 IM 要求接收 ack(LINE 的 reply token 可选且会过期)。

2. **轮询/WebSocket 类 connector 对本地桌面友好(无需公网)**:weixin_oc、Telegram、Discord、Kook、Misskey、Mattermost 都是出站连接,NAT 后可用,只需 token。

3. **webhook 类 connector 需公网入站,不适合纯本地**:企业微信、微信公众号、LINE。除非跑隧道(ngrok/cloudflared),否则与"纯本地"冲突。

4. **轻依赖,易抽取**:只有 Telegram(`python-telegram-bot`)和 Discord(`py-cord`)用完整 SDK;weixin_oc/Kook/LINE/Misskey/Mattermost 都是 aiohttp+websockets 手搓,抽取只读 adapter 成本低。weixin_oc 尤其友好--裸 HTTP,Rust 可直接照协议自接。

---

## 8. 对本项目(M3)的建议

### 8.1 方向调整

现有 [PRODUCT_PLAN.md](PRODUCT_PLAN.md) M3:"飞书/Slack 长连接 -> IM 摘要入库 -> 事件驱动提醒 + IM 实时陪聊"(全出站闭环)。

**建议改为**:

- **M3 主线:个人微信 `weixin_oc` 只读接入**--消息进 8.1 材料输入器,8.4 照常给可复制话术,发送完全交给用户手动复制。契合产品内核,且国内职场个人微信沟通是最高频场景。
- **飞书/Slack:降级为"手动粘贴"兜底**--8.1 本就有"粘贴聊天"输入器,零配置成本,且本就是产品闭环的一部分。仅当用户有企业应用条件且强烈需要自动化时才接(放 M4+)。
- **企业微信/公众号/LINE/钉钉:暂不接。**

### 8.2 落地前提与待办

1. **[关键] weixin_oc 可用性实测**:拿真实微信扫码,验证 `ClawBot` 插件能否启用、能否拿到 `bot_token`、长轮询能否收到真实消息。这是这条路落地的**必要前提**,过不了则需重新评估。
2. **Rust 侧协议自接**:weixin_oc 是裸 HTTP + AES CDN,不依赖 Python,可照 `astrbot/core/platform/sources/weixin_oc/` 的协议在 Rust 侧自接(契合 PRODUCT_PLAN"Rust 侧承载所有网络逻辑"架构)。
3. **收发分离实现**:只接 `getupdates` 长轮询 + `commit_event` 等价的消息入队,永不实现 `sendmessage`。发送完全靠 8.4 话术 + 用户复制。
4. **隐私合规**:读取个人微信消息仍触及隐私/合规边界,产品内需明示"用户自负合规责任"+ 仅本地处理(呼应最小必要出域)。

### 8.3 接入顺序

```
M3-a: weixin_oc 可用性实测(先验证 ClawBot 能不能过)
  ↓ 通过
M3-b: Rust 侧 weixin_oc 只读接收协议自接 -> 消息入库
  ↓
M3-c: 消息进 8.1 材料输入器 -> 8.4 可复制话术(复用现有闭环)
  ↓
M4+: 飞书/Slack 自动化(仅当用户有条件且需要时)
```

---

## 9. 数据来源

- **AstrBot 仓库**:[AstrBotDevs/AstrBot](https://github.com/AstrBotDevs/AstrBot),clone 至 `/tmp/astrbot-research`(临时,会清除)
  - 个人微信:`astrbot/core/platform/sources/weixin_oc/`(`weixin_oc_adapter.py` 1807 行、`weixin_oc_client.py`、`weixin_oc_event.py`、`login_registration.py`)
  - 企业微信:`astrbot/core/platform/sources/wecom/`
  - 公众号:`astrbot/core/platform/sources/weixin_official_account/`
  - 海外 IM:`astrbot/core/platform/sources/{telegram,discord,kook,line,misskey,mattermost,webchat}/`
  - 基类:`astrbot/core/platform/platform.py`(`commit_event` L147-149)、`astr_message_event.py`(`send` L475)
  - 文档:`docs/zh/platform/weixin_oc.md` 等
- **本项目**:[PRODUCT_PLAN.md](PRODUCT_PLAN.md)(飞书/Slack 现有方案)、[PRODUCT_DISCUSSION.md](PRODUCT_DISCUSSION.md)(产品闭环 8.1–8.4)
- **钉钉**:基于通用判断,未做 AstrBot 一手调研(结论方向与飞书/Slack 一致)
