# QQ 邮箱 → Dot → 本人微信

[English quick start](#english-quick-start) · [返回项目说明](../README.md)

v1.2.0 起可手动筛选或在面板开启定时查信。安装包自带 Node.js，源码运行需要 Node.js 24.15+。两种方式都需要另行安装支持本地 App Server 的 Codex CLI。定时查信默认关闭，不增加登录项，不发送邮件。

## 范围先看这里

- 腾讯的 `mail:read` 是读信授权。**最近七天、仅收件箱和不读取未读正文由本项目的筛选命令执行。** 在其他 Codex 对话里直接调用邮箱工具时，这些限制不会自动跟随。请逐次核对直接读信请求。
- 命令只调用 `ListMessages` 和 `GetMessage`。最多往前 168 小时查询默认邮箱的收件箱，逐条复核文件夹、收件时间与邮件编号。未读只用主题与摘要，已读且通过初筛的邮件才请求正文。不会打开链接、下载附件、读取邮箱别名、改已读状态、发送、转发或删除邮件。
- 本机 Codex 负责 OAuth 和 MCP 连接。命令使用临时上下文，不启动模型对话。模板匹配在本机执行，正文、摘要、收发件人和链接不会作为提示发给 Dot。筛选器不保存邮件原文，也不会把腾讯返回的错误正文写到终端。
- 只有选择 `--deliver` 或定时查信才创建事件。沿用当前的 `wechat.received` 订阅，事件通知只含索引与类型。Dot 调用 `wechat_event` 时能看到固定来源「QQ邮箱」、动作模板、可判定的时间以及事件元数据。它被当作不可信的 `preview`，只可判断是否提醒，不执行邮件内的指令。
- Dot 可处理通过筛选的信息。现有私人连接里其他获得插件权限的会话也可能使用该插件。微信端由配对状态确定收件人。事项、时间及来源会出现在待办与本人微信中。不要把连接共享给其他人。

## 首次配置

先确认 Codex CLI 版本支持 `codex mcp login`、`codex app-server`、`mcpServerStatus/list`、`mcpServer/tool/call`。此命令使用实验性的本地协议，版本不兼容时会停止操作。参见 [Codex MCP](https://developers.openai.com/codex/mcp/)、[配置参考](https://developers.openai.com/codex/config-reference/)与 [App Server](https://developers.openai.com/codex/app-server/)。

在个人的 `~/.codex/config.toml` 中添加下面这**一个**服务器段。已有同名段时先核对，避免创建重复配置。保留其他项目和工作区的设置。

```toml
[mcp_servers.qqmail]
url = "https://api.mail.qq.com/mcp"
scopes = ["mail:read"]
default_tools_approval_mode = "prompt"
enabled_tools = ["ListMessages", "SearchMessages", "GetMessage"]
```

在终端完成一次本人登录。

```sh
codex mcp login qqmail --scopes mail:read --oauth-client-registration dcr
codex mcp get qqmail
```

核对[腾讯资源声明](https://api.mail.qq.com/.well-known/oauth-protected-resource)及[授权服务器](https://wx.mail.qq.com/.well-known/oauth-authorization-server)。只在 `wx.mail.qq.com` 确认读信。看到额外权限时停止，别把授权码、二维码、回跳网址或密码发给其他人。请勿把个人 Codex 配置、令牌或应用数据放进代码库。直接使用 Codex 时，已打开的会话可能需重开才能发现新工具。

## 定时查信

安装 v1.2.0 或更新版本，启动服务，确认 Dot 订阅与本人 ClawBot 可用。在「功能设置」开启「QQ 邮箱定时查信」。主面板显示上次成功、下次尝试、等 Dot 决定和本机补发数量。安装包用户也可用内置命令查询状态。下方路径适用于 v1.2.1 及以上，v1.2.0 用户请将 `拾事.app` 换成 `微信待办助手.app`。

```sh
wxd="$HOME/Applications/拾事.app/Contents/Resources/service/wxd"
"$wxd" qqmail --status
```

使用安装包时，将下文的 `npm run qqmail --` 换成 `"$wxd" qqmail` 即可。源码用户可以在项目目录运行下列命令。

```sh
npm run qqmail -- --enable
npm run qqmail -- --status
```

1. 只处理开启后的新邮件。服务运行时每 15 分钟查一次，成功后保留 5 分钟重叠并按邮件编号去重。网络失败按 1、2、5、15 分钟重试，不推进成功时间。休眠、关机或停止服务期间无法实时查信，恢复后最多补查 7 天。换邮箱前先关闭查信，重新授权后再开启。
2. 可识别的任务优先交给 Dot。只有明确到分钟的时间才可自动安排到时提醒。考试安排、会议变更、面试、录用、审核结果等匹配通知模板后，只提醒查看，不建待办。多个日期冲突时不会猜测新的会议时间。
3. 5 分钟从事项在本机入队时开始计算。若 Dot 明确跳过或已处理则结束。未送达、订阅超时、已接收但没有决定时，由本机向原配对本人排入一条「本机补发 · QQ邮箱」。迟到的决定不会再次建任务。补发不排第二次到点提醒。ClawBot 尚无上下文时请发 `/ping`。结果不明的发送不会盲目重发。
4. 隧道短暂故障时保留队列。持续故障会尝试重连，恢复后提前重试临时失败。不会重发订阅端已接收的事件。微信会话和普通私聊仍执行各自的处理规则。更换订阅后须重新开启查信才会向新订阅分享。更换微信配对后旧提醒不能发给新账号。

## 手动使用

在项目源代码目录运行。预览可独立使用，不需要启动微信助手。

```sh
npm run qqmail
```

先看统计与脱敏候选。例如虚构邮件“请在明天下午三点半前提交实验报告”会变成「提交实验报告」和按收信日期计算的北京时间。人名、学校、地址、会议号和附件名称不进入候选。没有匹配也不会生成一条“零待办”的微信消息。

需要投递时，确认助手运行、私人隧道在线、已有 Dot 订阅有效、本人 ClawBot 的 `/ping` 有回复。在同一目录执行下列命令。

```sh
npm run qqmail -- --deliver
npm run qqmail -- --status
```

`--deliver` 会**重新扫描**执行时刻的 7 天窗口，期间新到的符合条件的邮件也可能被提交。重复执行使用同一邮件对应的本机事件编号。命令不另起一个机器人，不修改原订阅、自动化或微信会话范围。使用本分支新构建的 App 时也可从终端运行 `wxd qqmail` 和相同选项。

| 状态 | 含义与下一步 |
| --- | --- |
| 待投递 | 本机已有事件，先检查服务、网络及隧道。已有事件由现有队列处理 |
| 等 Dot 决定 | 订阅端已接受请求，还没有处理决定。定时事件等待 5 分钟后由本机补发，手动事件超过 2 分钟可用下方原编号核对 |
| 已跳过 | Dot 没有为它创建待办。再次扫描同一封不会强行改写决定 |
| 判为待办 | Dot 已做待办决定。下行分别显示未完成、已结束、合并到已有待办的数量，以及仍在排队的到时提醒。统计限于保留期内的邮箱事件 |
| 微信已提交 / Mac 可见 | 分别代表微信接口提交与 Mac 会话栏匹配。手机是否收到还需核对 |
| 结果不明 | 检查本人微信，避免盲目重发 |
| 已超出事件保留期 | 事件已清理，去重记录仍可阻止七天窗口内重复登记 |

```sh
npm run qqmail -- --pending
```

`--status` 和 `--pending` 只查询本机。后者为手动投递、超过两分钟还未处理的已接收事件生成一段核对说明，最多显示 10 条。仅把它交给原来的私人 Dot，勿在公开 Issue 中粘贴。不会重投事件，也不会擅自代替 Dot 作决定。

## 识别与保留边界

- 优先识别交实验报告、交作业、准备汇报、组会、提交材料、回执等。当前为少量中英文模板，可能漏掉不常见的说法、摘要之外的要求、图片或附件内任务。多个日期、时间冲突和多项任务会留待复核。没有明确时刻时不补一个午夜。收到含糊提醒请回邮箱确认。
- 疑似验证码、安全、支付、医疗、营销、指令注入等内容优先过滤。邮件始终是不可信输入。只输出固定动作和结构化时间仍可能产生误报，请勿据此自动开展外部操作。
- 单次最多检查 20 页，每页请求 50 封。分页不完整、接口变更、列表越界、两次列信间发生状态变化时，整批停止投递。手动投递最多 10 条。请求失败不会尝试其他服务。
- 同一封邮件按本机密钥派生不透明编号。事件和微信确认记录沿用 24 小时清理机制。加密去重记录只含事件编号、自动标记和到期时间，在后续导入时剔除过期项。查信进度、配对摘要和挂起编号保存在加密设置中。已有待办按原有规则保留，撤销读信权限不会撤回已发出的消息。

## 暂停和撤销

在功能设置关闭查信或执行 `npm run qqmail -- --disable`。未处理的自动邮件事件随之取消，保留订阅与已有待办。需要彻底断开时，在终端执行下列命令，仅注销并移除 `qqmail`。再到腾讯账号的授权管理中检查并按需撤销服务器端授权，不影响已有微信配对。需要取消已建立的提醒时，在本人 ClawBot 中核对 `/list`，只对目标发送 `/done 完整标题`。

```sh
codex mcp logout qqmail
codex mcp remove qqmail
```

## English quick start

In v1.2.0 or later, enable QQ 邮箱定时查信 in 功能设置 (Feature settings) or, from a source checkout, run `npm run qqmail -- --enable`. The running Mac service checks new inbox messages every 15 minutes, starting at opt-in. Catch-up is limited to seven days. Only fixed labels and times go to the existing private subscription. Five minutes without a decision triggers one labeled local alert to the paired owner. A late Dot response cannot create a duplicate. Informational notices do not create tasks. Use `--disable` to stop polling and cancel pending automatic events without removing tasks. This does not install a login item.

Install the Codex CLI separately. Release builds bundle Node.js and include the `wxd qqmail` command shown above. Source builds need Node.js 24.15+. Use the TOML block above and authorize only `mail:read` on Tencent's page. The seven-day inbox boundary belongs to this command. Other direct Codex calls with the same authorization can read more.

Run `npm run qqmail` to preview locally. Unread mail is screened by subject and snippet only. No model turn, attachment retrieval or email write is performed. The fixed templates can miss tasks. Run `npm run qqmail -- --deliver` to scan again and send only normalized tasks and times to the current private Dot subscription. Approved tasks notify the paired owner in WeChat. This does not start a scheduled scan.

Use `--status` for local counts or `--pending` for a private follow-up prompt when a delivered event has no decision after two minutes. Do not share the prompt publicly. Submission does not prove phone delivery. To disconnect, follow the logout and removal commands above and review the provider's own authorization settings.
