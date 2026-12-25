# 源码安装与配置指南

[返回首页](../README.md) · [English](../README.en.md) · [本机面板说明](mac.txt)

以下命令在源码目录运行。已安装发布包的用户可直接使用面板或内置 `wxd`，无须重复安装。服务只允许一个实例。示例中的会话、称呼和测试内容均为虚构。

## 数据路径

```mermaid
flowchart LR
  A[Mac 微信会话栏] -->|只读| B[本机过滤与去重]
  B --> C[(本机加密收件箱)]
  C -->|事件编号| D[个人 ChatGPT Dot]
  D -->|通过私有隧道读取和提交决定| E[本机 MCP 服务]
  E --> C
  E --> F[(待办与提醒队列)]
  F -->|仅发给本人| G[微信 ClawBot 私聊]
  G -->|本人提问| C
```

## 先做只读测试

需要一台安装了 macOS 微信的 Mac、Apple Command Line Tools 和 Node.js 24.15 或更高版本。使用 Node.js 内置 SQLite 和 Swift 系统框架，没有 npm 运行时依赖。初次使用建议先跑测试，不需要输入微信密码或云端密钥。

```sh
git clone https://github.com/Lv-JY/wechat-dot-assistant.git
cd wechat-dot-assistant
npm test
npm run build
npm run check
npm run soak -- 900
```

1. 登录 Mac 微信，显示聊天列表。若 `check` 返回 `permission_required`，在“系统设置 → 隐私与安全性 → 辅助功能”中核对启动服务的应用。独立应用与终端的权限可能不同。无需关闭系统安全保护。
2. 等第一帧建立基准。用手机向文件传输助手依次发送 `WXD-TEST-A`、`WXD-TEST-B`、`WXD-TEST-C`，每条间隔约 5 秒。这类标记只用于计数。
3. 查看 `markers` 是否为 3，再尝试切换应用、锁屏和解锁。详细指标与边界见 [验证清单](verification.md)。测试进程只统计，不会把消息交给 Dot。

## 配置私人连接

### 一、开启本机服务

```sh
npm run install-app
npm run up
npm run status
```

安装命令在 `~/Applications/微信待办助手.app` 创建本地签名的控制面板及独立代码副本，不创建登录项。也可以跳过安装，在项目中用 `npm start` 前台运行。一次只允许一个服务。面板显示状态、测试标记和待办数量，不展示聊天内容。

### 二、配对自己的微信机器人

```sh
npm run pair
```

打开终端返回的本机临时网址，点“显示配对二维码”，使用**自己的微信**扫码确认。若微信提示会替换正在使用的机器人，请取消。不要让两个程序同时接收同一账号的消息。独立面板首次配置也可以点“配对微信”。

先在 ClawBot 私聊发送 `/ping`，确认收到“私聊连接正常”。普通聊天和机器人私聊是两条独立通道。微信可能拒绝没有有效会话上下文的主动推送，因此程序在有最近的本人私聊后才发送。若超过 24 小时，请重新发一次 `/ping`。成功受理也不代表手机一定收到。

| 给本人机器人的消息 | 效果 |
| --- | --- |
| `/ping` | 刷新本人私聊，查看微信会话栏、云端连接和待办总数 |
| `/status` | 查看投递、待分析、无需提醒和主动通知统计 |
| `/help` | 查看本机命令 |
| `/new` | 切换本人私聊话题，不再附带先前微信问答。保留待办和 Dot 的已有记忆 |
| `/codex` | 启用项目查询后，由 Dot 回复本次可见的活跃 Codex 项目 |
| `/remind 10 取快递` | 10 分钟后提醒，分钟数可填 1 至 999 |
| `/list` | 按提醒或截止时间查看至多 8 项待办，显示尚在排队的提醒时间 |
| `/done 取快递` | 完整标题唯一匹配时标记完成，取消未来提醒 |
| 今天还有什么没完成？ | 已接入 Dot 时由它查询并回复 |

### 三、连接个人 ChatGPT

1. 在 [OpenAI 平台](https://platform.openai.com/) 建立只关联本人工作区的专用隧道。使用只授予隧道运行权限的受限项目密钥，设置适当的到期时间。操作见 [Secure MCP Tunnel 官方说明](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)。
2. 安装官方客户端，打开一次性本机设置页输入隧道 ID 和运行密钥。不要把密钥写进命令行、聊天或仓库。

```sh
brew install openai/tools/tunnel-client
npm run setup
npm run restart
npm run status
```

3. 等 `tunnel` 显示 `ready`。在 [ChatGPT 插件](https://chatgpt.com/plugins) 选择“添加 → 添加自定义 MCP 服务器”。名称填“微信待办助手”，连接方式选“隧道”，选中刚创建的私人隧道。身份验证选“无需身份验证”，创建后连接。这个选项只适用于本项目的私人隧道部署。本机仍强制检查随机认证头。切勿绑定共享隧道或公网端点。
4. 查看应用目录，应有 5 个工具和 `wechat.received` 事件。到自己的 Dot 会话，先让它调用 `wechat_status` 核对状态。复制 [订阅说明](dot-instructions.txt) 发给它，按界面完成确认。面板有“复制 Dot 订阅说明”按钮。插件连接和事件订阅要分别确认。
5. `npm run status -- --json` 中 `subscription.active` 为 true 后，用 `npm run sample` 插入一条**无待办**模拟事件。验证事件被标记为跳过且没有多发微信。该步骤需要账号支持 [MCP Events](https://developers.openai.com/plugins/build/mcp-events)。若没有订阅，可让自己的 Dot 按需调用 `wechat_pending` 补查 24 小时内的项目。不要用未授权的对话处理资料。

### 四、明确启用会话范围

请先用一个允许测试的会话。命令中的名称是示例，实际输入会出现在本机 shell 历史中。

```sh
npm run scope -- allow "示例小组"
npm run scope -- deny "示例机器人"
npm run restart
```

若确认所有可见会话都可交给已连接的私人插件，可使用 `npm run scope -- all-filtered` 并重启。精确排除名单仍生效。每次 `allow` 或 `deny` 覆盖同类名单，请一次写入全部名称。回到 `npm run scope -- counts-only` 并重启可停止采集新预览。已保存的记录和已配对的机器人独立存在。完全暂停请使用 `npm run down`。

### 五、按需同步 Dot 的主动消息

这条路径由自己的 Dot 在发送主动更新时调用工具。普通问答、本人发言、微信事件和历史内容不在同步范围内。使用前请确认插件和隧道只供本人使用。

1. 确认已经完成微信配对和 `/ping`。使用新版程序启动服务，运行 `npm run dot-sync -- on`。这会把本机开关绑定到当前微信配对。
2. 在 ChatGPT 的「微信待办助手」私人插件中刷新工具，查看是否列出第六个工具 `wechat_dot_notify`。保留已有微信事件订阅。
3. 在面板的「更多操作」中复制 Dot 主动同步说明，也可复制 [这段文字](dot-sync.txt)。发到自己的 Dot 私聊，让它保存为[长期偏好](https://learn.chatgpt.com/docs/dots/controls)，并只发送一条结果测试。收到微信并确认偏好已保存后再作为日常提醒使用。
4. 在 ClawBot 发 `/status` 查看近 24 小时调用量。若出现 `needsPing`，先发 `/ping`。要停用主动同步，在项目目录运行 `npm run dot-sync -- off`。微信预览与原有待办独立运行。

Dot 自行判断是否属于主动更新。客户端可能要求批准或省略某次调用。工具不订阅 ChatGPT 的所有发言，也无法核验每次调用来自哪个私人对话。摘要上限为 360 个 UTF-16 代码单元，去除链接和敏感数据后发送。相同通知标识在一天内去重，10 分钟内的相同内容也会被合并。详情见[协议说明](protocol.md)。

### 六、在微信中直接和自己的 Dot 聊天

1. 本机和 Dot 已经配对、订阅后，运行 `npm run chat -- on`。升级用户先安装新版并重启服务，在 ChatGPT 私人插件设置里刷新工具。
2. 打开面板「更多操作 → 复制 Dot 连续对话说明」，或复制[这段文字](dot-chat.txt)，发送给订阅事件的同一个 Dot，确认保存为长期指令。沿用现有的订阅。
3. 直接在 ClawBot 里说「给一家海边的书店取个名字」，等回复后说「用这个名字写一句开业邀请」。聊天使用 `[Dot]` 前缀。查看 `/status` 可核实请求是否已处理。使用 `npm run chat -- off` 关闭连续对话并恢复待办模式。

此功能和主动通知可分别开启。微信发起的普通问答会回到本人微信。ChatGPT 发起的普通问答要另外开启私聊同步。私聊只依赖运行中的本机服务、网络、配对、私人插件和事件订阅，不需要显示微信会话列表。回复速度受网络及 Dot 的排队和审批影响。

标准模式处理文本及微信已转写的语音。链接、验证码等可能被本机拦截。单次请求最多 6000 个 UTF-16 代码单元，回答最多 5600，按最多 1300 分段。上下文来自近 24 小时同一话题的最多 8 轮本人问答，总计不超过 12000 个代码单元。时间、筛选和失败状态可能减少可用轮数。没有读取 ChatGPT 全部历史或把微信注册成原生渠道。跨端接续取决于 Dot 当时能取用的[上下文和记忆](https://learn.chatgpt.com/docs/dots/tasks-and-memory)。图片、文件和需要授权的操作请回 ChatGPT。

主分支的「本人私聊扩展」独立于 ChatGPT 主动同步。打开后，本人直接发给 ClawBot 的单段文字可以含公开链接、年份、金额和实验数字。回复也可保留此类内容。仍会尽量遮盖凭据，引用、语音、群聊和普通预览不获得扩展入站权限。可用 `npm run chat -- personal-on` 和 `npm run chat -- personal-off` 切换。

### 七、从微信查询本机 Codex 活跃项目

此选项默认关闭。若你同意把活跃项目的显示名交给私人 Dot，先开启连续对话，再在 Mac 上运行 `npm run projects -- on`。若习惯先称呼 Dot，可在最后加一个只含中英文字母的称呼，例如 `npm run projects -- on 小助手`。

在已配对的 ClawBot 里直接发文字「我的 Mac 上有哪些 Codex 项目正在运行？」或 `/codex`。项目名取自 Codex 桌面应用的侧栏。只查当前展开的项目和其中显示为正在处理的会话。折叠、隐藏、锁屏、无辅助功能权限或界面变化都可能导致漏项或不可用。未列出的项目仍可能在工作。此功能不能判断终端作业、远程训练或系统进程是否在运行。

本机收到明确询问时才查询。引用、附件、已识别的转发和语音转写不触发。重复投递同一消息不会重新读取。基础查询只提供名称和运行标记。使用 `npm run projects -- off` 可单独关闭。重新配对或关闭连续对话后需要重新启用。

下列改动需要从主分支构建。已发布的 v1.1.0 不含这些功能。

1. **问列表**。比如「你能看到我现在 Codex 都有哪些项目在运行吗？」。确认收到列表，自首次查询起五分钟内可问「那第二个呢？」。后续查询会重新核实状态，按原列表定位项目。换话题、重新配对、撤销开关或过期后重新发 `/codex`。
2. **问进展**。按需在「功能设置」开启「Codex 进度与结果」，或运行 `npm run projects -- progress-on`。问「那第二个项目到哪一步了？」或「请查一下 Codex 的山海项目进展」。`/codex progress` 查当前项目，`/codex latest` 查最近项目的助手答复。无法确认对应关系或没有可用文字时，会说明限制。用 `npm run projects -- progress-off` 可关闭。
3. **锁屏时查询**。另行开启「Codex 锁屏查询」，或运行 `npm run projects -- background-on`。锁屏或窗口隐藏时，查列表只给近期项目名与记录时间，问进度才读答复。无法凭时间判断当前是否在运行。此功能不会打开、解锁或阻止 Mac 休眠。用 `npm run projects -- background-off` 可关闭。
4. **核实回复来源**。已有 Dot 优先回答，无需新订阅。`[Dot]` 表示原答。订阅离线或超时后，本机可用同一次查询补答，标为“本机查询”。已送到云端的提问通常等待约 105 秒再补答。迟到的重复决定不会再次发出。查看 `/status` 或面板了解查询和补答次数。

只会向当前配对本人回复。可在[安全说明](../SECURITY.md)核对本地记录的范围。目录显示名可能与实际名称不同，多任务共用目录时最新答复也不一定属于正在运行的那一项。不会从微信启动任务或替你批准操作。

### 八、同步 ChatGPT 私聊里的新回复

若希望收到普通回答和追问，请使用 `npm run dot-sync -- all` 替代第五节的 `on`。配对和订阅不变。刷新插件工具，将[本人私聊同步说明](dot-all.txt)发给同一个 Dot，核对新规则并按需确认。新工具应接受 `reply`、`question`、`attention`。回到仅主动通知时，请同步改回 Dot 的长期指令。若开启扩展同步，文字会保留在微信聊天记录中。

需要漏推提示时，再运行 `npm run dot-watch -- on 小助手`，把最后一个参数换成 Dot 的准确名称。也可从面板启用以避免将名称写入 shell 历史。每次服务重启后，在 Mac ChatGPT 里打开一次该私聊，显示最新一条消息。工具没有调用时，已授权的备用检测只尝试发送无正文提示。它不会导出聊天内容或补发以前的消息。用 `npm run dot-watch -- off` 停用。

### 九、保留草稿、金额和普通网址

只有希望这类内容也留在本人微信聊天记录时，才开启「完整私聊同步」。先启用「Dot 消息同步」和「同时同步普通私聊」，再开启「完整私聊同步」。源码用户可以直接运行 `npm run dot-sync -- full`。刷新 ChatGPT 中的私人插件工具，将[完整私聊说明](dot-full.txt)发给同一个 Dot 并确认保存。不要重建订阅。发送给工具的原文已经离开了 ChatGPT 对话，Dot 应先遮盖凭据。应用还会在分段前尝试遮盖验证码、密码、密钥和私密链接。自动规则可能漏判。

可以另外选择「更多操作 → 开启 Dot 备用提醒」，勾选「允许本机读取漏推的新回复并补发正文」，输入准确名称。已有仅提示的备用提醒时，先关掉后重新开启。源码命令为 `npm run dot-watch -- text 小助手`。服务或 ChatGPT 重启后，在 Mac 打开一次指定私聊并停在末尾。只有在同一窗口持续看到新增的 Dot 回复时，才会尝试补发过滤后的正文。只有未读数、内容不稳定或窗口已切换时，最多发不含正文的提示。锁屏和休眠可能漏掉更新。

运行 `npm run dot-watch -- off` 可单独关闭备用检查。`npm run dot-sync -- all` 恢复敏感内容只发提示，撤销尚未发出的旧同步消息并停用备用检查。请同步更新 Dot 指令。已在微信中的记录不会被删除。无论哪种模式，审批都要回 ChatGPT 完成，微信预览筛选、待办及微信发起的提问仍采用原来的规则。

### 十、启用本人双向私聊

适用于主分支源码构建。确认已在同一个私人 Dot 上配置连续对话及完整同步，保留原订阅。先在「功能设置」启用「本人私聊扩展」和「完整私聊同步」，再开启第一项「双向私聊」。源码用户可以用 `npm run chat -- relay-on`，安装版可用 `"$HOME/Applications/微信待办助手.app/Contents/Resources/service/wxd" chat relay-on`。如果插件仍显示原来的回答长度，请在 ChatGPT 刷新工具。

本人文字与微信语音转写直接进入已有对话，提问和答复各可达 24000 个 UTF-16 代码单元。附件和引用原文不会下载，Dot 会看到缺少的类型。朋友和群聊预览只筛待办。项目读数是可选资料，读取失败也会保留原问题。发送 `/status` 核实私聊收件、Dot 取件和微信提交。

如果希望恢复原来的私聊处理方式，关闭「双向私聊」或执行 `npm run chat -- relay-off`。此前的订阅、任务和完整同步设置仍保留。要暂停主动推送，另行关闭「Dot 消息同步」。详见[双向私聊设计](private-relay.md)。

## 运行与维护

| 操作 | 命令或入口 |
| --- | --- |
| 检查、测试、编译 | `npm run verify` |
| 运行、关闭、重启 | `npm run up` · `npm run down` · `npm run restart` |
| 统计与诊断 | `npm run status -- --json` |
| 轮换密钥 | `npm run setup -- --rotate` 后重启 |
| 更新已安装程序 | 关闭面板，运行 `npm run install-app`，从新面板重启服务 |
| 查看 MCP 契约及状态 | [接口与可靠性](protocol.md) |
| 主动通知开关 | `npm run dot-sync -- status` · `npm run dot-sync -- on` · `npm run dot-sync -- off` |
| 本人连续对话开关 | `npm run chat -- status` · `npm run chat -- on` · `npm run chat -- off` |
| 按需查询 Codex 项目 | `npm run projects -- status` · `npm run projects -- on` · `npm run projects -- off` |

提醒按北京时间显示。未指定提醒时间但有明确截止时，默认提前 30 分钟，即将到时则直接提示。请让 Mac 保持开机、登录并联网。面板关闭后服务仍会运行，注销或重启电脑后需要再次启动。旧版 Node 路径失效时重新安装面板。

若看不到通知，先在 ClawBot 发 `/status`。会话栏不可读时请打开 Mac 微信聊天列表。云端连接中断时确认本机网络。仅检测到订阅有效不能说明事件已送达。服务会使用系统已启用的本机 HTTPS 代理访问 OpenAI，详见[安全说明](../SECURITY.md)。

## 相关项目和资料

- [wechat-tail](https://github.com/DesolateYH/wechat-tail) 与 [wechat-mcp](https://github.com/dustin573/wechat-mcp) 展示了不同的 macOS 微信辅助功能方案。
- [OpenAI tunnel-client](https://github.com/openai/tunnel-client) 提供私有隧道客户端。[Dot 应用连接](https://learn.chatgpt.com/docs/dots/computers-and-apps) 介绍个人助手的应用访问方式。
- 微信机器人接口依据 [腾讯 openclaw-weixin 的协议说明](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) 独立实现。使用前请核对当前账号与客户端的实际可用能力。

本项目为独立实现，与腾讯和 OpenAI 没有隶属关系。代码使用 [MIT 许可证](../LICENSE)。
