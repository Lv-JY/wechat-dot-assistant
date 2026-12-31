# Shishi 拾事 · AI task reminders for Mac

[Website](https://lv-jy.github.io/wechat-dot-assistant/) · [简体中文](README.md) · [Download v1.2.1](https://github.com/Lv-JY/wechat-dot-assistant/releases/tag/v1.2.1) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md) · [Changelog](CHANGELOG.md)

[![CI](https://github.com/Lv-JY/wechat-dot-assistant/actions/workflows/ci.yml/badge.svg)](https://github.com/Lv-JY/wechat-dot-assistant/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/license-MIT-13775c)](LICENSE)

**Keep track of what matters in a busy inbox.**

A friend asks for a poster by 4 pm. Shishi reads the new preview in a WeChat conversation you selected on your Mac. Your ChatGPT Dot picks out the deadline, and at 3:30 pm you get a reminder in **your private WeChat ClawBot chat**.

Ask Dot follow-up questions in WeChat or enable read-only QQ Mail checks. Only your paired account receives reminders. Shishi cannot post to friends or groups.

**[▶ Watch Shishi on Bilibili (03:21, Mandarin)](https://www.bilibili.com/video/BV1Lh2yzXEYP/)** · [Watch by chapter on the website](https://lv-jy.github.io/wechat-dot-assistant/#video)

[![Watch Shishi turn a WeChat group message into a private reminder on Bilibili](docs/media/shishi-video.jpg)](https://www.bilibili.com/video/BV1Lh2yzXEYP/)

<details>
<summary>See the same workflow in English (animated GIF)</summary>

![A simulated book club chat shows task extraction, a follow-up, a synced Dot reply and a completed reminder](docs/media/demo-en.gif)

*The demo uses fictional messages and compresses time. A poster due at 16:00 gets a reminder at 15:30.*

</details>

Try [four interactive demos](https://lv-jy.github.io/wechat-dot-assistant/#demo) in Chinese with fictional messages, or follow the [website guide](website/README.md) to run them locally. No sign-in or WeChat connection is required for the demos.

## Choose what to enable

| Goal | Minimum setup |
| --- | --- |
| Test read-only monitoring | Show the WeChat sidebar and start the Mac service. The first run only counts changes locally. |
| Set local reminders | Pair your own ClawBot and send `/ping`. Local commands work without Dot. |
| Extract tasks from previews | Connect a private plugin, confirm the event subscription and choose which chats are eligible. |
| Talk to Dot in WeChat | Enable 本人连续对话 and send the [conversation instructions](docs/dot-chat.txt) to that same Dot. |
| Get ChatGPT updates in WeChat | Enable Dot 消息同步. To include answers and follow-ups, also enable 同时同步普通私聊. |

[QQ Mail screening](docs/qqmail.md#english-quick-start) checks new inbox messages every 15 minutes after you grant read-only access through the Codex CLI and enable it in the panel. Catch-up covers up to seven days. Dot receives only fixed labels and times. If Dot has not decided after five minutes, the Mac queues one alert to your paired account. This feature is off by default.

## Install

**Upgrading from WeChat Dot Assistant?** Since v1.2.1 the app is called Shishi (`拾事.app` in Finder). Stop the service and quit the old panel. Use the installer below or `Install.command` to replace the default installation. Keep your existing pairing, tasks, plugin name and Dot subscription. Update any custom scripts that refer to the old app path.

Requires **macOS 13.5 or later**. Both Apple silicon and Intel packages include Node.js. No compiler is required for these packages. The app and bundled prompts use Simplified Chinese. The steps below identify the controls by their on-screen labels.

Run this command in Terminal on your Mac. The installer selects your processor, checks the ZIP against its embedded SHA-256 checksum, verifies the app signature and installs to `~/Applications/拾事.app`. It requires no administrator privileges and creates no login item.

```sh
curl -fsSL --retry 3 https://raw.githubusercontent.com/Lv-JY/wechat-dot-assistant/main/install.sh | /bin/bash
```

The [main branch installer](install.sh) can resume an interrupted ZIP download within the same run. It stops after five consecutive attempts without progress or 12 attempts in total. The [versioned v1.2.1 installer](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/install.sh) includes both archive checksums.

For manual installation, download the [Apple silicon ZIP](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/wechat-dot-assistant-1.2.1-macos-arm64.zip) or [Intel ZIP](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/wechat-dot-assistant-1.2.1-macos-x64.zip), check it against [SHA256SUMS](https://github.com/Lv-JY/wechat-dot-assistant/releases/download/v1.2.1/SHA256SUMS), extract it and double-click `Install.command`.

> The app uses an ad hoc signature. Apple has not notarized it. If macOS blocks it, verify the source or follow the [source build instructions](CONTRIBUTING.md). Start the service again after installation. macOS may ask you to review app access again.

## Connect your account

### Try a one-minute reminder

Local commands work without Dot or permission to read windows. Keep your Mac awake and online throughout the test.

1. Open 拾事 and select 启动服务 (Start service), then 配对微信 (Pair WeChat). Scan the QR code with your own WeChat account to pair ClawBot. Cancel if WeChat warns that this would replace an existing pairing.
2. Send `/ping` in your private chat with ClawBot. Once it confirms the connection, send this command as a separate message.

   ```text
   /remind 1 整理读书会资料
   ```

3. 已记录 means the task was saved. A minute later, check your phone for 到时提醒, the reminder itself.
4. Make sure no real task has the same title, then send this command to complete the test task.

   ```text
   /done 整理读书会资料
   ```

### Optional setup

You can stop here if you only want manual reminders. To extract tasks from group chats automatically, follow the steps below. Skip the pairing step if you already paired WeChat.

**ClawBot chat and tool-based Dot notifications work without window access.** For preview access, open 权限引导 (Permission guide) in the panel. On [macOS 27.3 or later](https://support.apple.com/149699), open System Settings → Privacy & Security → System & App Protection Override, then use + → Recent Requests → 拾事 → Choose Apps. Select WeChat for conversation previews. Add ChatGPT only for the optional Dot window fallback or Codex sidebar checks. Keep system protection enabled. [See the guide screenshot](docs/media/permissions.png).

1. **Test the local reader.** Sign in to WeChat for Mac and show the chat list. Launch 拾事 and select 启动服务 (Start service). Use 权限引导 → 打开系统设置 to review access. Earlier systems may show a single Accessibility control for the launching app. If you are uncomfortable with that scope, skip it. The first sample establishes a baseline. Send `WXD-TEST-A` from your phone to your own File Transfer chat and check whether 测试标记 (test markers) increases.
2. **Pair WeChat.** Select 配对微信 (Pair WeChat). Scan the QR code on the local page with your own account, then send `/ping` in your ClawBot chat. Cancel if WeChat warns that pairing would replace another integration. Two clients should never compete for the same inbox.
3. **Connect your Dot.** Check that your account supports custom MCP servers, private tunnels and [MCP Events](https://developers.openai.com/plugins/build/mcp-events). Install the official client with `brew install openai/tools/tunnel-client`. Follow the [official tunnel guide](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels) to create a dedicated personal tunnel and a key limited to Tunnels Use. Enter these under 更多操作 → 配置或更换隧道密钥 (More → Configure tunnel) on your Mac. Restart the service.
4. **Subscribe.** In [ChatGPT Plugins](https://chatgpt.com/plugins), add a custom MCP server named 拾事 and select your dedicated tunnel. The local service requires a per-run authorization header from the tunnel client. Only for this private setup, choose no additional user authentication. Connect the plugin. Select 复制 Dot 订阅说明 to copy the [subscription prompt](docs/dot-instructions.txt), send it to your Dot and review any confirmation. When the panel shows 订阅有效 (active subscription), try 更多操作 → 插入一条模拟事件. Dot should skip the sample without creating a task.
5. **Choose eligible previews.** Start with one chat you control. The command below replaces the allowlist and restarts the service. Include all desired names together. Chat names may remain in shell history. The 微信会话预览 switch in 功能设置 (Feature settings) enables all visible chats that pass local filtering.

```sh
wxd="$HOME/Applications/拾事.app/Contents/Resources/service/wxd"
"$wxd" scope allow "Example book club"
"$wxd" restart
"$wxd" status
```

If you only want private chat, leave previews in counts-only mode. Restore that mode with `"$wxd" scope counts-only` and restart. You can set an additional exclusion list with `"$wxd" scope deny "Example bot"` and restart. This replaces the previous exclusion list.

## Sync new messages from ChatGPT

Select the desired scope in 功能设置, **refresh the plugin tools in ChatGPT**, then copy the matching instructions from 更多操作 (More) to your Dot. Verify the saved preference and keep the existing subscription.

| Option | What you receive | Instructions |
| --- | --- | --- |
| Dot 消息同步 | Proactive reminders, progress and results with summaries of up to 360 UTF-16 units | [Updates only](docs/dot-sync.txt) |
| 同时同步普通私聊 | Adds ordinary answers, follow-ups and outcomes after confirmation. Long answers are split. Sensitive updates get a placeholder. | [Private replies](docs/dot-all.txt) |
| 完整私聊同步 | Preserves email drafts, amounts, ordinary links, approval requests and outcomes. Attempts to mask credentials before splitting text. | [Full text](docs/dot-full.txt) |

The main route depends on Dot calling `wechat_dot_notify`. Your messages and old conversations are excluded. **Full text can put drafts, addresses, amounts and other personal information into your WeChat history.** Enable it only if you trust both accounts and devices. Approve actions in ChatGPT. Filters can miss credentials, so never submit passwords, one-time codes or keys to the tool.

For optional backup delivery, open 更多操作 → 开启 Dot 备用提醒 and enter the exact Dot name. After restarting the service or ChatGPT, open that private conversation on the Mac and leave it at the latest message. If a new reply has no matching tool call after about half a minute, the reader uses the option you selected.

- **Alert only** is the default. It checks interface markers and sends a content-free alert. An unread badge alone can only produce an alert.
- **Copy a missed reply** requires full mode and a separate checkbox. The Mac briefly reads a verified new reply from that Dot. It tries to mask credentials before adding stable text to the encrypted delivery queue. To change an existing alert-only configuration, disable the watcher and enable it again.

Locks, closed windows, layout changes and delays can cause missed, partial or duplicate updates. Upgrading never enables full text or backup reading automatically.

## ClawBot commands

| Private message | Action |
| --- | --- |
| `/ping` · `/status` · `/help` | Renew the private context, inspect delivery and sync counters, or list available commands |
| `/remind 10 Pick up parcel` | Remind me in 10 minutes. The allowed range is 1 to 999 minutes. |
| `/list` · `/done Pick up parcel` | List up to eight open tasks, or close a task by its exact unique title |
| `/new` | Start a new WeChat topic. Existing tasks and Dot memory remain intact. |
| `/codex` | Requires separate consent under Codex 项目查询. An explicit text request reads visible active project names and status from the Codex sidebar. |

Private conversation mode can include up to eight completed turns from the last 24 hours of the same WeChat topic. Cross-channel continuity depends on [Dot’s available context and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory). Text and voice transcripts supplied by WeChat are supported. Files and images are never downloaded. Reminders display Beijing time (UTC+8).

### Two-way chat and Codex project updates

Enable each option in 功能设置 (Feature settings) on your Mac. These options are off by default.

- **[Two-way private chat](docs/private-relay.md)** forwards owner text and WeChat voice transcripts to your existing Dot. Replies and new Dot notifications return to your paired ClawBot in ordered segments. Attachments are described by type only. Enable 本人私聊扩展 and 完整私聊同步 first, then 双向私聊. Turn off the last switch to return to the original behavior without losing your tasks or subscription.
- **Extended owner chat** accepts ordinary URLs, amounts, years and experiment metrics in direct text questions and replies. The Mac attempts to mask credentials. Preview and task filters remain unchanged.
- **Project lookup** understands natural questions such as “Which are the running Codex projects?” After the answer, ask “第二个呢？” within five minutes of the first query. The ordinal follows the original list even if the sidebar moves.
- **Progress and results** adds `/codex progress` for current progress and `/codex latest` for the most recent project. Your existing Dot receives filtered excerpts from relevant local Codex assistant updates within the past seven days. If several tasks share a directory, its latest answer may belong to a different task.
- **Locked-screen lookup** is a separate opt-in. If the Mac is awake but the desktop is locked or the sidebar hidden, the bridge can report timestamped records. It cannot verify live status until the sidebar is available. Sleep and shutdown suspend processing.

Your existing Dot gets the first chance to reply. `[Dot]` marks a Dot reply. If the subscription is offline or times out, the Mac can send one answer using the same observation, labeled 本机查询. In two-way mode, the Dot can still answer after a local reading. The bridge never accepts desktop commands. See [setup](docs/setup.md) and [data boundaries](SECURITY.md).

Sidebar checks and bot messages are counted separately. A lock pauses preview reads. The reader establishes a new baseline on unlock and does not backfill history.

## Control panel

These v1.2.1 screenshots show simulated service activity and a selection of settings. See also the [permission guide](docs/media/permissions.png).

| Service status | Feature settings |
| --- | --- |
| ![Control panel with synthetic service metrics](docs/media/panel.png) | ![Separate controls for chat, notifications, projects and previews](docs/media/settings.png) |

## If a message is missing

- Send `/status`. If the tool call count did not increase, check the saved Dot instructions, tool refresh and approval settings. When messages are queued without a recent private context, send `/ping`. The service uses the last 24 hours of private context.
- A submission or a matching preview on the Mac cannot prove delivery to your phone. Check the phone itself. Keep your Mac awake and online. Closing the panel leaves the service running. After a restart or logout, start the service again.
- Only the last visible WeChat preview is available. Truncated previews, rapid bursts, your own outgoing text and a locked Mac can affect detection. Keep an independent reminder for important deadlines.

## Privacy and development

The Mac reader uses Accessibility to sample visible sidebar rows. It never opens conversations, takes screenshots or accesses the WeChat database. After you enable previews, the connected plugin can fetch eligible text and chat names by event ID. Only share content you have permission to process. The server listens on loopback and uses a dedicated tunnel. It makes no direct model API calls. Keep tunnel credentials, pairing codes and `~/Library/Application Support/WeChatDot` private.

[Build and contribute](CONTRIBUTING.md) · [Report an issue](https://github.com/Lv-JY/wechat-dot-assistant/issues/new/choose) · [Security reports](SECURITY.md) · [Protocol in Chinese](docs/protocol.md) · [MIT license](LICENSE)

This independent project is unaffiliated with Tencent and OpenAI. WeChat delivery uses [Tencent’s iLink protocol](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md).
