# 拾事 Shishi · AI 待办助手

[项目官网](https://lv-jy.github.io/wechat-dot-assistant/) · [English](README.en.md) · [下载 v1.2.1](https://github.com/Lv-JY/wechat-dot-assistant/releases/tag/v1.2.1) · [配置指南](docs/setup.md) · [安全与隐私](SECURITY.md) · [更新日志](CHANGELOG.md)

[![CI](https://github.com/Lv-JY/wechat-dot-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/Lv-JY/wechat-dot-assistant/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-13775c)](LICENSE)

**消息再多，重要的事别忘了。**

群里有人说「今天四点前把海报发来」。拾事在 Mac 上读取你选定的微信会话预览，交给你的 ChatGPT Dot 找出待办。到下午三点半，你就能在**自己的微信 ClawBot 私聊**里收到提醒。

你也可以在微信里继续追问 Dot，或开启 QQ 邮箱只读筛选。提醒只发给你本人，不会发到好友或群聊。

**[▶ 在 B 站看拾事宣传片（03:21）](https://www.bilibili.com/video/BV1Lh2yzXEYP/)** · [在官网按章节观看](https://lv-jy.github.io/wechat-dot-assistant/#video)

[![点击在 B 站观看拾事宣传片，看看一句微信群聊消息怎么变成私聊提醒](docs/media/shishi-video.jpg)](https://www.bilibili.com/video/BV1Lh2yzXEYP/)

<details>
<summary>展开动图，看看拾事怎样提醒你发海报</summary>

![模拟周末读书会的四步演示，依次展示待办提取、连续追问、私聊同步和完成提醒](docs/media/demo-zh.gif)

*演示使用虚构对话，时间已快进。示例中海报要在 16:00 前发出，15:30 会收到提醒。*

</details>

[在官网体验四个互动演示](https://lv-jy.github.io/wechat-dot-assistant/#demo)，或按[网页维护说明](website/README.md)在本机打开。演示使用模拟数据，无需登录或连接微信。

## 先选你需要的功能

| 想做什么 | 需要开启什么 |
| --- | --- |
| 先看能否稳定读取预览 | 在 Mac 上显示微信会话列表，启动服务。首次仅在本机计数 |
| 在微信里设置提醒 | 配对本人的 ClawBot，发 `/ping`。本机命令可独立使用 |
| 让 Dot 找出要处理的事 | 连接私人插件、确认事件订阅、选择可分析的会话 |
| 直接在微信与 Dot 聊天 | 打开「本人连续对话」，向同一个 Dot 发[连续对话说明](docs/dot-chat.txt) |
| 在微信收到 ChatGPT 里的消息 | 打开「Dot 消息同步」。需要普通回答和追问时，再打开「同时同步普通私聊」 |

**[QQ 邮箱定时查信](docs/qqmail.md)** 自 v1.2.0 起可用。先通过 Codex CLI 授予读信权限，再在「功能设置」中开启。Mac 每 15 分钟检查新邮件，断线后最多补查 7 天。只有匹配的事项类别和时间会交给 Dot。入队 5 分钟仍无决定时，本机会向本人微信补发一条提醒。默认关闭。

## 安装

**从「微信待办助手」升级？** v1.2.1 起应用名改为「拾事」。先停止服务并退出旧面板，再运行安装脚本或 `Install.command`。安装器会识别默认位置的旧版。配对、待办和 Dot 订阅可沿用，原插件无需改名或重建。[查看升级说明](docs/setup.md#从微信待办助手升级)

支持 **macOS 13.5 及以上**，提供 Apple 芯片和 Intel 两种安装包。包内已有 Node.js，无需另装编译器。应用界面为中文。

在 Mac 的终端运行下方命令。脚本会识别芯片，下载对应的 ZIP，核对 SHA-256 和应用签名，再安装到 `~/Applications/拾事.app`。它不会请求管理员权限或添加登录项。

```sh
curl -fsSL --retry 3 https://raw.githubusercontent.com/Lv-JY/wechat-dot-assistant/main/install.sh | /bin/bash
```

[主分支安装脚本](install.sh)会在同一次运行中尝试续传中断的 ZIP。连续 5 次没有新进展或累计尝试 12 次后停止。需要固定版本时，可下载[内置安装包校验值的 v1.2.1 脚本](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/install.sh)。

也可以手动下载 [Apple 芯片版](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/wechat-dot-assistant-1.2.1-macos-arm64.zip) / [Intel 版](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/wechat-dot-assistant-1.2.1-macos-x64.zip)，对照 [SHA256SUMS](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/SHA256SUMS) 验证后解压，双击 `Install.command`。

> 应用使用本地签名，未经 Apple 公证。若系统拦截，请先核对下载来源，或按[源码指南](docs/setup.md)自行构建。安装后请在新面板启动服务。升级不会自动开启新权限。

## 第一次使用

### 用一分钟测试微信提醒

本机指令无需连接 Dot，也不用授权读取窗口。测试期间请让 Mac 保持唤醒并联网。

1. 打开「拾事」，点「启动服务」，再点「配对微信」。用本人的微信扫码配对 ClawBot。若提示会替换已有绑定，请先取消。
2. 在 ClawBot 私聊中发送 `/ping`。收到连接正常的回复后，单独发送下面这条指令。

   ```text
   /remind 1 整理读书会资料
   ```

3. 「已记录」表示待办已保存。一分钟后，在手机上确认收到「到时提醒」。
4. 确认没有同名的真实待办后，发送下面这条指令，完成测试待办。

   ```text
   /done 整理读书会资料
   ```

### 进阶配置

如果只想手动设置提醒，到这里就可以了。需要自动提取群聊待办时，再按下面的步骤配置。已配对的微信无需重新配对。

**只在 ClawBot 聊天和接收 Dot 主动推送，可跳过窗口授权。** 需要读取预览时，点首页的[权限引导](docs/setup.md#系统权限引导)，按需授权微信和 ChatGPT。升级后若 macOS 再次询问，请核对当前安装的应用。

1. **本机试读**。登录 Mac 微信并显示会话列表，打开「拾事」，点「启动服务」。需要权限时，点「权限引导 → 打开系统设置」。macOS 27.3 起可只选微信。使用指定 Dot 备用读取或 Codex 窗口查询时，再按需选 ChatGPT。首帧只建立基准。给自己的文件传输助手发一条 `WXD-TEST-A`，观察「测试标记」是否增加。
2. **配对微信**。点「配对微信」，在本机网页显示二维码，用自己的微信扫码。在 ClawBot 私聊发 `/ping`。如果微信提示会替换已有绑定，请先取消，避免两个程序同时收取同一个账号的消息。
3. **连接已有的 Dot**。先确认账号可用自定义 MCP、私人隧道和 [MCP Events](https://developers.openai.com/plugins/build/mcp-events)。用 `brew install openai/tools/tunnel-client` 安装官方客户端。按[隧道说明](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)创建私人专用隧道和仅有 Tunnels Use 权限的运行密钥。在「更多操作 → 配置或更换隧道密钥」保存，重启服务。
4. **确认订阅**。在 [ChatGPT 插件](https://chatgpt.com/plugins) 添加自定义 MCP 服务器，命名为「拾事」，选择本人专用隧道并连接。用面板复制[订阅说明](docs/dot-instructions.txt)，发给自己的 Dot，核对并确认。等面板显示「订阅有效」，再用「插入一条模拟事件」验证。该样本应被跳过。
5. **选择范围**。要分析普通会话，建议先只允许一个测试会话。下面的命令会覆盖现有允许名单再重启服务。每次请列出全部需要允许的名称，名称可能留在终端历史中。面板的「微信会话预览」开关可放开至所有通过过滤的可见会话。

```sh
wxd="$HOME/Applications/拾事.app/Contents/Resources/service/wxd"
"$wxd" scope allow "示例读书会"
"$wxd" restart
"$wxd" status
```

仅与 Dot 聊天时，可让会话预览一直保持「仅计数」。`"$wxd" scope counts-only` 后重启即可恢复这个范围。更多步骤见[配置指南](docs/setup.md)。

## 从 ChatGPT 同步到微信

在「功能设置」中选择一种范围，然后在私人插件中**刷新工具**。从「更多操作」复制对应说明，发给同一个 Dot，并按提示确认长期指令。已有订阅无需重建。

| 范围 | 会收到什么 | 发给 Dot 的说明 |
| --- | --- | --- |
| Dot 消息同步 | 主动提醒、进展、结果，最多 360 个 UTF-16 代码单元 | [主动同步](docs/dot-sync.txt) |
| 同时同步普通私聊 | 再加普通答复、追问和确认后的执行结果。长文分段，敏感事项只提示回 ChatGPT | [本人私聊同步](docs/dot-all.txt) |
| 完整私聊同步 | 另行开启后，尽量保留邮件草稿、金额、普通链接、确认请求和结果。先遮盖凭据再分段 | [完整私聊说明](docs/dot-full.txt) |

主通道依赖 Dot 调用 `wechat_dot_notify`。不会补发历史或转发你的发言。**完整模式会让草稿、地址、金额等个人信息留在微信聊天记录中。** 仅在信任两端账号和设备时开启。审批仍回 ChatGPT 处理。过滤可能漏判，请勿向工具提交密码、验证码或密钥。

可另选「更多操作 → 开启 Dot 备用提醒」，输入 Dot 的准确名称。每次重启服务或 ChatGPT 后，在 Mac 打开一次该私聊并停在末尾。检测到新回复且约半分钟内没有匹配到同步调用时，有两种处理方式。

- **默认仅提示**。只核对界面标记，发一条不含正文的提示。只有未读数时也只发提示。
- **补发正文**。仅在完整模式另行勾选后，才会临时读取已核实的该 Dot 私聊新回复。正文稳定后经过本机遮盖，进入加密发送队列。如果已开仅提示，可先关闭再重新选择。

窗口关闭、锁屏、界面变化和网络延迟可能导致漏推、内容不全或重复。升级不会自动打开完整模式或正文补发。详见[配置指南](docs/setup.md)。

## 在 ClawBot 里使用

| 私聊消息 | 作用 |
| --- | --- |
| `/ping` · `/status` · `/help` | 恢复本人会话、检查连接和推送记录、查看用法 |
| `/remind 10 取快递` | 10 分钟后提醒，可填 1 至 999 分钟 |
| `/list` · `/done 取快递` | 查看最多 8 项待办，用完整且唯一的标题标记完成 |
| `/new` | 开始新的微信话题，保留待办和 Dot 已有记忆 |
| `/codex` | 需另开「Codex 项目查询」。只在本人用文字明确询问时读取侧栏可见的活跃项目名和状态 |

开启连续对话后，同一话题可附上最近 24 小时内最多 8 轮微信问答。跨端接续取决于 Dot 可用的[上下文和记忆](https://learn.chatgpt.com/docs/dots/tasks-and-memory)。不下载图片和附件。提醒按北京时间显示。

### 双向私聊和 Codex 项目查询

以下功能默认关闭，可在 Mac 的「功能设置」中逐项开启。

- **[双向私聊](docs/private-relay.md)**把你发给 ClawBot 的文字和微信语音转写交给同一个 Dot。Dot 的回复与主动同步都发回本人微信，长文按顺序分段。附件仅提示类型。关闭开关可回到原来的问答方式，保留待办和订阅。
- **本人私聊扩展**允许本人直接发送普通链接、金额、年份和实验数据。助手尝试隐藏凭据。会话预览和待办沿用原筛选规则。
- **Codex 项目查询**支持问「你能看到我的 Codex 有哪些项目在跑吗？」。收到列表后，自首次查询起五分钟内可问「那第二个呢？」。项目按第一次显示的顺序定位。
- **Codex 进度与结果**支持「第二个现在做到哪一步了？」、`/codex progress` 和 `/codex latest`。Mac 只读查询最近七天相关任务中最新的助手答复，过滤后把要点交给原来的 Dot。多个任务共用目录时，最新答复不一定来自正在运行的任务。
- **Codex 锁屏查询**另行开启。Mac 醒着但锁屏或窗口隐藏时，仅能核对带时间的近期记录，无法确认当前运行状态。休眠或关机时需等待恢复。

项目问答优先由已有的 Dot 回复。`[Dot]` 表示原答。订阅离线或超时后，本机可按本次读数补答一次，标为「本机查询」。开启双向私聊后，本机补答会为 Dot 保留回答机会。不会从微信操作电脑。详见[配置与限制](docs/setup.md)和[数据范围](SECURITY.md)。

面板的微信列表检查次数与机器人私聊收信量分开统计。「锁屏暂停」只表示这次没有读取列表。恢复后只看新变化，不补读历史。

## 面板预览

下图展示 v1.2.1 的运行状态和部分设置，所有数据均为模拟。另可查看[系统权限引导截图](docs/media/permissions.png)。

| 运行状态 | 功能设置 |
| --- | --- |
| ![显示服务状态和模拟待办数量的控制面板](docs/media/panel.png) | ![可独立开启对话、通知、项目查询和会话预览的设置](docs/media/settings.png) |

## 没收到消息时

- 在 ClawBot 发 `/status`。同步调用量没有增加时，先核对工具是否刷新、Dot 指令及调用权限。已排队且提示私聊过期时，发 `/ping`。本机只使用近 24 小时的本人会话上下文。
- 「已提交」与「Mac 可见」都无法证明手机已收到。请核对手机聊天记录。Mac 需开机联网，注销或重启后需再次启动服务。关闭面板不会停止服务。
- 普通微信会话只读可见的最后一条预览。快速连发、预览截断、自己的发言和锁屏都可能影响判断。重要截止事项请保留独立提醒。查看[验证清单](docs/verification.md)和[接口说明](docs/protocol.md)。

## 隐私与开发

会话栏通过 macOS 辅助功能只读采样，不打开会话、不截屏、不读微信数据库。开启预览后，通过筛选的会话名和内容可由已连接的私人插件按事件编号读取。请只分享你有权处理的信息。服务只监听本机回环地址，通过专用隧道连接，不直接调用模型 API。切勿向其他人共享隧道、配对码或 `~/Library/Application Support/WeChatDot`。

[贡献指南](CONTRIBUTING.md) · [问题反馈](https://github.com/Lv-JY/wechat-dot-assistant/issues/new/choose) · [安全报告](SECURITY.md) · [MIT 许可证](LICENSE)

独立开源项目，与腾讯和 OpenAI 无隶属关系。微信收发基于[腾讯 iLink 协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md)。
