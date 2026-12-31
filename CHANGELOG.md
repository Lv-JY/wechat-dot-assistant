# 更新日志 · Changelog

## 官网与文档 · Website and docs · 2026-12-31

- [官网](https://lv-jy.github.io/wechat-dot-assistant/#video)支持按章节播放[拾事宣传片](https://www.bilibili.com/video/BV1Lh2yzXEYP/)。中英文 README 新增视频封面和播放入口，保留原有动图。
- Watch the Shishi video by chapter on the website or open it on Bilibili from either README. The website loads the player only when you choose to play.

## 1.2.1 · 2026-12-30

[拾事 Shishi 下载](https://github.com/Lv-JY/wechat-dot-assistant/releases/tag/v1.2.1) · [项目官网](https://lv-jy.github.io/wechat-dot-assistant/) · [Release notes](docs/releases/v1.2.1.md)

- 「微信待办助手」更名为「拾事 Shishi」。更新 Mac 面板、权限引导、配对页面、双语文档、演示和官网。仓库与官网地址不变。
- 安装器识别默认位置的旧版并安装为 `拾事.app`。应用标识、数据目录、配对和订阅不变。自定义脚本若引用旧应用路径，请更新路径。
- 新提醒使用 `[拾事]` 前缀。新旧两种提醒都能被识别，避免再当作待办。Dot 私聊沿用 `[Dot]`。
- WeChat Dot Assistant is now **Shishi**. The app, setup guides, demos and website use the new name. Repository and website URLs are unchanged.
- The installer migrates the default app to `拾事.app`, keeping the bundle identifier, data directory, pairing and subscriptions. Update any custom app paths.
- Both reminder prefixes are recognized. Dot conversation replies keep the `[Dot]` label.

## 1.2.0 · 2026-12-30

[正式版下载](https://github.com/Lv-JY/wechat-dot-assistant/releases/tag/v1.2.0) · [项目官网](https://lv-jy.github.io/wechat-dot-assistant/) · [Release notes](docs/releases/v1.2.0.md)

- 新增独立的[项目网页](website/README.md)，提供四个互动演示、分架构下载和常见问题。
- 新增可选的 [QQ 邮箱只读检查](docs/qqmail.md)。支持手动预览与每 15 分钟检查新邮件。重要通知不增加待办。5 分钟仍无决定时，本机只补发一次。面板可开关和查看进度。
- 调整隧道长轮询和超时余量。持续故障时退避重连，恢复后提前重试尚未投递的临时失败事件。
- 面板新增[系统权限引导](docs/setup.md#系统权限引导)。可直接打开设置、定位当前助手并复查。macOS 27.3 起分别检查微信和 ChatGPT，支持只请求访问指定 App。
- 新增可回退的[双向私聊](docs/private-relay.md)。配对本人消息先入队，项目资料按需附加。支持长文分段、主动更新后的追问、逐条补发核对和双向投递统计。
- 本人私聊支持自然询问 Codex 项目和五分钟内的连续追问。可分别授权读取近期助手更新和锁屏时的带时间记录。已有 Dot 优先回复，超时按同一次查询补答。
- 新增可选的本人私聊扩展，保留普通链接、金额和实验数字。预览和待办筛选不变。
- 面板按原因显示列表未读取次数，分开统计机器人私聊、项目查询和本机补答。

- Added a [public website](https://lv-jy.github.io/wechat-dot-assistant/) with interactive demos, architecture-specific downloads and installation guidance.
- Added opt-in [QQ Mail checks](docs/qqmail.md#english-quick-start), a 15-minute polling interval, an owner-only fallback after five minutes and a dashboard. Important notices do not create tasks. Improved tunnel recovery and transient retry handling.
- Added in-app permission guidance, a System Settings shortcut, Finder reveal and automatic rechecks. On macOS 27.3 and later, WeChat and ChatGPT access can be checked and requested separately.
- Added a reversible owner relay for text and voice transcripts, recent Dot context, ordered long replies, one-to-one fallback matching and separate delivery counters.
- Added natural project questions, five-minute follow-ups and separate opt-ins for recent assistant updates and timestamped records while locked. The original Dot replies first, with one local timeout response when needed.
- Added an owner-only option for ordinary URLs, amounts and measurements. Preview and task filters are unchanged.
- Separated sidebar polling reasons from private chat, project query and local fallback counters.

### 下载与升级 · Installation

- 同一次下载安装包时，续传有进展就继续重试。连续 5 次无新进展或总计尝试 12 次时停止。保留原版 v1.0.0 与 v1.1.0 下载。
- Interrupted downloads can resume in the same run. The installer stops after 5 consecutive attempts without progress or 12 attempts overall. All v1.0.0 and v1.1.0 release files are unchanged.

## 1.1.0 · 2026-12-24

- 新增可单独开启的完整私聊同步。邮件草稿、金额和普通链接可以保留在本人微信，发送前尝试遮盖凭据。原有普通同步及微信预览筛选保持不变。
- 可另行允许在本机检查指定 Dot 的新回复正文。仅在新回复稳定且主通道未覆盖时尝试补发。仅有未读标记时只发提示。
- 安装脚本在一次运行内可续传中断的 ZIP 下载，并显示下载进度。已发布的 v1.0.0 文件保持原样。
- 延长 CI 测试和 Mac 构建的超时时间，增加安装脚本的离线故障测试。

- Added opt-in full text for private Dot messages with local credential masking. Existing sync settings and preview filters stay unchanged.
- Added separate permission to copy verified new replies after missed tool calls. Unread counts can only trigger content-free alerts.
- The installer can resume interrupted ZIP downloads in the same run and show progress. The published v1.0.0 assets are unchanged.
- Extended CI timeouts for tests and Mac builds and added offline tests for download failures.

## 1.0.0 · 2026-12-24

首个正式发布版本。此前的 0.x 编号来自源码中的版本记录。

- 新增适用于 Apple 芯片和 Intel Mac 的独立安装包、通用安装脚本和校验文件。面板可独立控制预览范围、连续对话、消息同步和按需项目查询。
- 可另行开启普通回答、追问和处理结果同步。支持长回答分段、敏感内容固定提示、重复调用去重及本机统计。旧用户的仅主动通知偏好保持不变。
- 可选择在本机核对指定 Dot 私聊的新回复标记或已核实的未读数。漏推时只发无正文提示。Codex 项目查询会避开其他模式的窗口。
- 加入中英文说明、模拟演示和截图、问题表单、贡献指南及 Linux 和双架构 macOS 自动化测试。

First formal release. Earlier 0.x entries refer to source milestones.

- Added self-contained Apple silicon and Intel packages, a single installer, checksums and per-feature controls in the Mac panel.
- Added opt-in syncing of answers, follow-ups and results, including long-message splitting, sensitive-content placeholders, deduplication and local counters. Existing updates-only preferences are preserved.
- Added optional content-free backup alerts for a verified private Dot window or its unread indicator. Project lookup now checks that a sidebar is in Codex mode.
- Added bilingual guides, simulated media, issue forms, contributor documentation and CI for Linux and both Mac architectures.

[Release notes](docs/releases/v1.0.0.md) · [Download](https://github.com/Lv-JY/wechat-dot-assistant/releases/tag/v1.0.0)

## 0.3.1 · 2026-12-24

- 本人明确发文字询问后，可只读查询 Codex 侧栏的活跃项目名。Added opt-in, owner-requested lookup of visible active Codex projects. [72d7573](https://github.com/Lv-JY/wechat-dot-assistant/commit/72d7573)

## 0.3.0 · 2026-12-24

- 增加本人微信连续对话、话题切换和长回答分段。Added private multi-turn chat, topic resets and long replies. [92e7f76](https://github.com/Lv-JY/wechat-dot-assistant/commit/92e7f76)

## 0.2.0 · 2026-12-24

- 增加可选的 Dot 主动通知，改善隧道健康检查和事件投递恢复。Added opt-in proactive notices and improved tunnel health checks and event recovery. [f4fdaee](https://github.com/Lv-JY/wechat-dot-assistant/commit/f4fdaee)

## 0.1.0 · 2026-12-22

- 建立 Mac 微信预览只读监听、个人 Dot 连接、本人提醒和本机发送状态核对。Introduced read-only WeChat previews, the private Dot bridge, owner reminders and local delivery checks. [af9b7f8](https://github.com/Lv-JY/wechat-dot-assistant/commit/af9b7f8)
