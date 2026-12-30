# 拾事 Shishi · 贡献指南 / Contributing

[中文](#中文) · [English](#english)

## 中文

欢迎提交问题、文档和代码。请使用[问题模板](https://github.com/Lv-JY/wechat-dot-assistant/issues/new/choose)。公开讨论只用模拟数据，安全问题按[报告指南](SECURITY.md)处理。

### 本地开发

使用 Node.js 24.15 或更高版本。软件测试能在 Linux 和 macOS 运行。构建应用需要 macOS 13.5 以上及 Apple Command Line Tools。没有 npm 运行依赖。

```sh
git clone https://github.com/Lv-JY/wechat-dot-assistant.git
cd wechat-dot-assistant
npm test
```

- 在 Mac 运行 `npm run verify` 测试并编译 Swift。构建不会触发辅助功能采样或登录微信。
- 源码安装使用 `npm run install-app`。需要在面板手动启动。若已经在使用发布包，请先停止服务、退出旧面板，避免覆盖正在使用的应用。
- 调试配置时用单独目录。`export WECHAT_DOT_HOME="$(mktemp -d)"` 只影响当前终端的源码命令。结束后运行 `unset WECHAT_DOT_HOME`。安装脚本要求此变量为空。
- `npm run package` 构建两种芯片的应用，需要下载并核对 Node.js 运行时。`npm run test:install` 在临时用户目录测试安装、升级、签名和拒绝路径。无需个人数据。
- `bash scripts/media.sh` 在 Mac 上用 SwiftUI 和 FFmpeg 重建两种语言的 GIF 和面板截图。数据在 [Story.swift](scripts/media/Story.swift) 与 [Capture.swift](scripts/media/Capture.swift) 中定义。请勿录制真实桌面。

### 提交前

1. 每次改动围绕一个可验证的问题。用临时目录和模拟输入复现，保持 `npm test` 离线可运行。
2. 涉及监听、隐私或发送时，覆盖关闭开关、重新配对、误识别和重试场景。请保持收件人仅限本人，严禁将凭据、原始聊天、个人路径、二维码或真实状态文件提交到仓库。
3. 同步修改中英文 README、受影响的协议说明和 [CHANGELOG](CHANGELOG.md)。在 PR 中说明测试环境、数据范围、失败行为及未验证的部分。检查 `git diff --cached --check`。
4. CI 在 Linux、Apple 芯片及 Intel Mac 验证代码和安装包。需要账号的真机检查单独执行，参阅[验证清单](docs/verification.md)。

## English

Use the [issue forms](https://github.com/Lv-JY/wechat-dot-assistant/issues/new/choose) for bugs and ideas. Follow [SECURITY.md](SECURITY.md) for security issues. Keep personal information out of public discussions.

### Build locally

Use Node.js 24.15 or later. Offline tests run on Linux and macOS. Building the app requires a Mac and Apple Command Line Tools. There are no npm runtime dependencies.

```sh
git clone https://github.com/Lv-JY/wechat-dot-assistant.git
cd wechat-dot-assistant
npm test
npm run verify
```

The last command is Mac-only. It runs tests and builds the Swift panel and helpers without opening WeChat. To install the source build, first stop your service and quit any existing panel, then run `npm run install-app`. Start the new panel manually.

- For isolated source experiments, use `export WECHAT_DOT_HOME="$(mktemp -d)"`. Run `unset WECHAT_DOT_HOME` before installation.
- `npm run package` downloads verified Node.js distributions and creates both CPU packages. Run `npm run test:install` to test installation, upgrades, signature checks and failure handling in a temporary home.
- `bash scripts/media.sh` recreates the GIFs and screenshots using SwiftUI and FFmpeg. Use only the fictional fixtures in [Story.swift](scripts/media/Story.swift) and [Capture.swift](scripts/media/Capture.swift). Never record a personal desktop.

### Before a pull request

1. Keep the change focused. Add a test with temporary storage and simulated inputs. Keep the test suite offline.
2. For reader, privacy or delivery changes, cover disabling features, re-pairing, false positives and retries. Preserve owner-only delivery. Exclude real messages, logs, local paths, credentials, QR codes and status files.
3. Update both READMEs, the relevant protocol documentation and the [changelog](CHANGELOG.md). Run `git diff --cached --check`. In the PR, document the environment, data scope, failure behavior and what remains unverified.
4. CI checks Linux, Apple silicon and Intel macOS. Live account tests are separate. See the [verification guide](docs/verification.md) for manual checks.
