# 拾事 Shishi · 项目官网

访问[项目官网](https://lv-jy.github.io/wechat-dot-assistant/)，也可以直接在本机用浏览器打开 [index.html](index.html)。网页是独立的静态演示，不会连接本机助手、微信、Dot 或邮箱。示例对话与界面截图均使用虚构数据。仅在点击复制时请求写入剪贴板。

## 维护

- 编辑 [index.html](index.html) 更新文案、安装区、下载链接和常见问题。正式版本号与两个架构的 ZIP、校验文件应一起更新。
- 互动场景在 [main.js](main.js) 的 `scenarios` 中，页面样式在 [style.css](style.css)。内容由项目维护者写入，请勿将外部消息或用户输入交给场景模板渲染。
- [宣传片](https://lv-jy.github.io/wechat-dot-assistant/#video)默认显示[本地封面](../docs/media/shishi-video.jpg)，点击播放或章节才加载 B 站播放器，浏览器会连接 B 站。播放器从封面链接读取 BV 号，章节的 `data-start` 以秒为单位。若更换稿件，请同步修改封面、原片链接、章节、两份 README 和测试。无需上传视频文件。
- 图标和手绘壁纸位于 [assets](assets)。分享卡片、截图和动图复用项目的 [模拟演示素材](../docs/media)，请勿以真实聊天截图替换。运行 `bash scripts/media.sh` 可重新生成。`og:image` 指向官网的 `assets/share.jpg`，尺寸为 1200 × 630。
- 发布新版本时，同步更新演示、问答、配置指南与 [静态页测试](../test/website.test.mjs)。请等 GitHub Release 附件通过校验后，再更新在线版本。

在仓库根目录执行下面的命令，生成只包含网页、脚本和公开素材的独立目录。命令不会上传文件。

```sh
node --test test/website.test.mjs
node scripts/website.mjs
```

命令会打印一个新的 `.build/website-*` 目录。可在该目录运行 `python3 -m http.server 8080 --bind 127.0.0.1`，然后用浏览器打开 http://127.0.0.1:8080/ 。发布到静态托管平台时，只上传刚导出的目录内容。相对路径支持部署在子目录。

## 检查清单

- 确认手机端可以复制稳定版安装页，在 Mac 上可以选 Apple 芯片、Intel 或终端。发布前核对对应 GitHub Release 的文件名和 SHA-256。
- 用键盘左右切换场景，确认播放、暂停、放大、关闭、展开问答均可用。检查减少动态效果模式。
- 打开 `#video` 时不应自动加载播放器。核对首页播放、各章节起点、关闭后停止播放，以及禁用脚本时封面能跳转到 B 站原片。
- 在 `gh-pages` 分支根目录发布导出目录内的文件，保留 `.nojekyll`。核对官网、仓库 About 和两份 README 的链接一致。通过免登录访问检查静态资源、两个安装包和校验文件。
- 保留应用的签名说明和隐私边界。不要上传本机设置、令牌、数据库或用户截图。
