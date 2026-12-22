# 接口与可靠性

## 信任边界

MCP 服务只绑定 `127.0.0.1` 随机端口。专用 `tunnel-client` 进程通过环境变量获取仅本次运行有效的本机认证头。该进程向 OpenAI 建立出站连接，服务器拒绝错误的认证头、跨源浏览器请求、错误 Host 以及超过 96 KiB 的请求。服务采用单一本人身份。请勿给其他工作区、其他账号或多人共用的插件配置同一条隧道。

## MCP

同时支持传统初始化与 2026-07-28 版 `server/discover`。静态工具和事件采用无状态 HTTP JSON-RPC。无凭据字段、会话搜索或任意网络请求工具。

| 工具 | 输入与权限 |
| --- | --- |
| `wechat_status` | 连接、读数、事件与发送统计。 |
| `wechat_pending` | 最近 24 小时最多 25 个未处理编号、种类和时间。 |
| `wechat_event` | 给出编号读取未处理项目。预览方向固定为 unknown。已处理项目只返回编号与状态。 |
| `wechat_tasks` | 仅可用一个待处理的 owner 事件编号查询最多 40 条本人待办。dueAt 为截止时间，remindAt 仅表示仍在队列内的提醒。按待提醒时间或截止时间排序。 |
| `wechat_decide` | preview 可 skip 或 task，owner 可 task、reply 或 done。相同事件只提交一次，不能指定收件人。 |

`task` 标题至多 120 个代码单元。预览必须提供 `confidence`。不确定时用 `confirm`，不允许设置具体日期。时间字段使用带偏移量或 Z 的 ISO 8601 字符串。未完成、同来源、同标题、同截止和提醒时间的任务在一天内去重。

## 事件

- `events/list` 发布 `wechat.received`，无参数。事件中的 data 只有 `id` 与 `kind`。订阅支持 webhook，服务不会主动上传任何预览正文。
- `events/subscribe` 检查目标域名、密钥长度和请求参数。先带标准签名发送一次性 challenge。响应 2xx 并原样回显后保存。订阅有效期默认为一天，最长七天。到期前由客户端刷新。
- 同一订阅可重复刷新。更新签名密钥时保留五分钟双签名窗口。过期停止投递，`events/unsubscribe` 使相应订阅失效。没有协议游标重放，未处理项目可在本机保留窗口内由授权客户端补查。
- 首次失败退避三秒，后续翻倍，单项有上限。重试使用相同事件 ID 和重新计算的签名。410 关闭订阅，413 不重试。2xx 只记录收到事件，等待 Dot 实际提交决定。
- 集成参考 [OpenAI MCP Events](https://developers.openai.com/plugins/build/mcp-events) 和 [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels)。

## 本机微信

iLink 绑定按 [腾讯协议](https://github.com/Tencent/openclaw-weixin/blob/main/docs/protocol_zh_CN.md) 实现。扫码后固定接收者。只处理扫码者的单聊。入站记录、本机命令及收取进度同一事务提交。未建立近期本人会话时，普通提醒先进入队列。

待发送项目从 queued 原子切换到 sending，随后是 accepted、submitted、rejected 或 uncertain。accepted 对应显式成功状态，submitted 表示无报错的非空对象缺少成功状态码。仅在已开启预览采集时，本机比对两分钟内发送的消息和 ClawBot 新预览。剔除格式符号后全文唯一匹配才计入 macVisible。该计数独立于服务端状态，也无法证明手机显示或用户已读。进程中断时不确定的发送不会自动重试，以免重复发送。标记 done 取消关联的未来提醒。面板和状态接口没有原始正文，未处理的本机数据按 [安全与隐私](../SECURITY.md) 清理。
