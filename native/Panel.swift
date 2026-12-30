import AppKit
import Combine
import SwiftUI

typealias Fields = [String: Any]
private let green = Color(red: 0.08, green: 0.48, blue: 0.36)
private let amber = Color(red: 0.75, green: 0.41, blue: 0.05)
private let root = FileManager.default.homeDirectoryForCurrentUser
  .appendingPathComponent("Library/Application Support/WeChatDot")
private let resources = Bundle.main.resourceURL!
private let serviceDir = resources.appendingPathComponent("service")

struct Snapshot {
  var values: Fields = [:]
  var reader: Fields { values["reader"] as? Fields ?? [:] }
  var bot: Fields { values["bot"] as? Fields ?? [:] }
  var out: Fields { values["out"] as? Fields ?? [:] }
  var notices: Fields { values["dotSync"] as? Fields ?? [:] }
  var activity: Fields { values["activity"] as? Fields ?? [:] }
  var mail: Fields { values["mail"] as? Fields ?? [:] }
  var checkingMail: Bool { mail["enabled"] as? Bool == true }
  func mailTime(_ key: String) -> String {
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    guard let raw = mail[key] as? String, let time = parser.date(from: raw) else { return "暂无" }
    let display = DateFormatter()
    display.dateFormat = Calendar.current.isDateInToday(time) ? "HH:mm" : "MM/dd HH:mm"
    return display.string(from: time)
  }
  var mailHint: String {
    if !active { return "服务已停止，恢复后补查最近 7 天内的新邮件" }
    switch mail["state"] as? String {
    case "checking": return "只读检查中…"
    case "starting": return "正在准备首次查信"
    case "pairing_changed": return "本人配对已变更，查信暂停。请关闭后重新开启。"
    case "local_only": return "请核对原 Dot 订阅，当前仅由本机提醒"
    case "retrying":
      let cause: String
      switch mail["error"] as? String {
      case "check_login", "check_config": cause = "请核对 Codex 的 QQ 邮箱只读授权"
      case "codex_missing": cause = "请安装 Codex CLI"
      case "mailbox_changed": cause = "收件箱发生变化"
      case "codex_timeout": cause = "本轮查信超时"
      default: cause = "查信未完成，请核对网络与邮箱授权"
      }
      return cause + " · " + mailTime("next") + " 重试"
    default: return "上次成功 " + mailTime("lastSuccess") + " · 下次 " + mailTime("next")
    }
  }
  var watching: Bool { activity["enabled"] as? Bool == true }
  var fullSync: Bool { notices["mode"] as? String == "full" }
  var privateSync: Bool { fullSync || notices["mode"] as? String == "all" }
  var watchHint: String {
    switch activity["state"] as? String {
    case "visible": return "已识别私聊窗口"
    case "badge": return "已识别未读标记"
    case "screen_locked": return "锁屏暂停"
    case "ambiguous": return "请只保留一个指定私聊窗口"
    case "permission_required": return "需授权访问 ChatGPT"
    default: return "请打开指定的 Dot 私聊并停在末尾"
    }
  }
  var chat: Fields { values["chat"] as? Fields ?? [:] }
  var relay: Fields { values["relay"] as? Fields ?? [:] }
  var relaying: Bool { relay["enabled"] as? Bool == true }
  var relayHint: String {
    if count(relay, "stopped") > 0 { return "部分私聊未送到订阅，请在 Dot 中补查" }
    if count(relay, "waiting") > 0 { return "有私聊待投递" }
    if count(relay, "awaitingRead") > 0 { return "订阅已接收，等 Dot 读取" }
    if count(relay, "awaitingReply") > 0 { return "Dot 已读取，等待答复" }
    if count(relay, "sending") > 0 { return "正在向微信提交" }
    return "没有待处理的私聊"
  }
  var previews: Fields { values["previews"] as? Fields ?? [:] }
  var waiting: Int { count(previews, "waiting") }
  var blocked: Int { count(previews, "stopped") }
  var tunnelHint: String {
    guard active else { return "未运行" }
    switch values["tunnel"] as? String {
    case "ready": return "云端已连接"
    case "connecting": return "正在连接"
    case "stale": return "云端长时间无响应"
    case "access_error": return "云端拒绝连接"
    case "auth_error": return "运行凭据需检查"
    case "degraded", "disconnected": return "连接中断，正在重试"
    case "unverified": return "无法核实云端状态"
    default: return "未连接"
    }
  }
  var subscription: Fields { values["subscription"] as? Fields ?? [:] }
  var mode: String { values["mode"] as? String ?? "stopped" }
  var active: Bool {
    guard mode != "stopped", let stamp = values["updated"] as? String else { return false }
    let parser = ISO8601DateFormatter()
    parser.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return abs(parser.date(from: stamp)?.timeIntervalSinceNow ?? 1000) < 20
  }
  var reading: Bool { active && reader["lastState"] as? String == "ok" }
  var listening: Bool { reading && mode != "counts_only" }
  var connected: Bool { active && values["tunnel"] as? String == "ready" }
  var subscribed: Bool { connected && subscription["active"] as? Bool == true }
  var online: Bool { active && bot["state"] as? String == "online" }
  var canReply: Bool { online && bot["hasContext"] as? Bool == true }
  var ready: Bool { listening && subscribed && canReply }
  var locked: Bool { reader["lastState"] as? String == "screen_locked" }
  var readerHint: String {
    guard active else { return "服务尚未运行" }
    switch reader["lastState"] as? String {
    case "ok": return mode == "counts_only" ? "仅测试计数" : mode == "allowlist" ? "仅指定会话" : "已过滤可见会话"
    case "wechat_offline": return "先登录 Mac 微信"
    case "no_window": return "请打开微信主窗口"
    case "screen_locked": return "解锁后自动恢复"
    case "permission_required": return "需授权访问微信"
    case "multiple_instances": return "检测到多个微信"
    case "starting": return "正在检查会话栏"
    default: return "请显示微信会话栏"
    }
  }
  var checksHint: String {
    guard let counts = reader["unavailableByReason"] as? Fields else {
      return "未读到列表 \(count(reader, "unavailable")) 次。旧版未记录具体原因。"
    }
    let groups = [
      ("锁屏暂停", ["screen_locked", "no_session"]),
      ("窗口或列表不可见", ["no_window", "no_sidebar", "empty_sidebar", "ambiguous_sidebar"]),
      ("微信未运行", ["wechat_offline"]),
      ("权限不足", ["permission_required"]),
      ("多个微信", ["multiple_instances"]),
      ("其他", ["other"]),
    ]
    let parts = groups.compactMap { name, keys -> String? in
      let number = keys.reduce(0) { $0 + count(counts, $1) }
      return number == 0 ? nil : "\(name) \(number) 次"
    }
    return parts.isEmpty ? "本次启动后每次检查都读到了列表。" : parts.joined(separator: " · ")
  }
  var botHint: String {
    guard active else { return "服务尚未运行" }
    switch bot["state"] as? String {
    case "online": return canReply ? "本人私聊已就绪" : "请先发送 /ping"
    case "starting": return "等待微信响应"
    case "unpaired": return "尚未配对"
    case "session_expired": return "微信登录已过期"
    default: return "暂时离线"
    }
  }
  var title: String {
    if !active { return "服务已停止" }
    if relaying && canReply && subscribed {
      if count(relay, "stopped") > 0 { return "有私聊未能投递" }
      return "双向私聊已连接"
    }
    if locked { return "锁屏期间暂停采集" }
    if !reading { return "暂时读不到会话栏" }
    if mode == "counts_only" { return "正在做本机计数测试" }
    if !connected { return "云端暂时不可用" }
    if !canReply && online { return "需要刷新微信私聊" }
    if blocked > 0 { return "有预览未能送达" }
    if ready { return "正在查看微信会话预览" }
    return "等待完成连接"
  }
  var text: String {
    if !active { return "启动后以当前会话列表为基准，不补读聊天历史。" }
    if relaying && canReply && subscribed {
      let sidebar =
        !reading
        ? readerHint + "，普通预览可能遗漏。" : mode == "counts_only" ? "普通预览仅在本机计数。" : "好友和群聊预览仅筛待办。"
      return relayHint + "。" + sidebar
    }
    if locked {
      return (canReply && subscribed ? "ClawBot 私聊仍已连接。" : "") + "解锁后恢复读取，锁屏期间的会话预览可能遗漏。"
    }
    if !reading {
      return readerHint + "。" + (canReply && subscribed ? "ClawBot 私聊仍已连接。" : "恢复后可检查采样计数。")
    }
    if !connected { return tunnelHint + "。已筛选的预览在本机保留最多 24 小时。请检查 Mac 网络和隧道状态。" }
    if !canReply {
      if online { return "微信已配对。最近 24 小时没有可用的私聊，请给 ClawBot 发 /ping 恢复推送。" }
      return "确认本人微信机器人已配对，再在 ClawBot 私聊发送 /ping。"
    }
    if !subscribed { return "将下方的订阅说明粘贴到你自己的 Dot 聊天，再确认订阅。" }
    if blocked > 0 { return "请在 Dot 中要求补查未处理的微信事件。过期的内容不会补读。" }
    if waiting > 0 { return "有 \(waiting) 条预览正在等待投递。发 /status 可从本人微信查询。" }
    if mode == "counts_only" { return "仅统计变化，微信预览不会写入待办或交给 Dot。" }
    return "只提醒你本人。快速连发可能合并，预览也可能包含自己发的消息。"
  }
  #if !DOCS_CAPTURE
    static func read() -> Snapshot {
      guard let bytes = try? Data(contentsOf: root.appendingPathComponent("run/status.json")),
        let object = try? JSONSerialization.jsonObject(with: bytes) as? Fields
      else { return Snapshot() }
      return Snapshot(values: object)
    }
  #endif
  func count(_ fields: Fields, _ key: String) -> Int { fields[key] as? Int ?? 0 }
}

private struct Tile: View {
  let icon: String
  let name: String
  let hint: String
  let good: Bool
  var body: some View {
    HStack(spacing: 11) {
      Image(systemName: icon).font(.system(size: 17, weight: .medium)).frame(width: 32, height: 32)
        .foregroundStyle(good ? green : amber)
        .background((good ? green : amber).opacity(0.1), in: RoundedRectangle(cornerRadius: 9))
      VStack(alignment: .leading, spacing: 4) {
        Text(name).font(.system(size: 13, weight: .semibold))
        Text(hint).foregroundStyle(.secondary).font(.system(size: 12))
      }
      Spacer()
      Circle().fill(good ? green : amber).frame(width: 6, height: 6)
    }.padding(14).background(Color.primary.opacity(0.032), in: RoundedRectangle(cornerRadius: 12))
  }
}

@MainActor final class LocalControl: ObservableObject {
  #if DOCS_CAPTURE
    @Published var data = Snapshot()
    func refresh() {}
  #else
    @Published var data = Snapshot.read()
    func refresh() { data = Snapshot.read() }
  #endif
  @Published var busy = false
  @Published var formOpen = false
  @Published var note = ""
  @Published var permissions = false
  @Published var options = false
  @Published var watchSheet = false
  @Published var watchName = ""
  @Published var watchText = false
  @Published fileprivate var selected: Feature?
  func copyPrompt(sync: Bool = false, chat: Bool = false, all: Bool = false, full: Bool = false) {
    do {
      let text = try String(
        contentsOf: serviceDir.appendingPathComponent(
          full
            ? "docs/dot-full.txt"
            : all
              ? "docs/dot-all.txt"
              : chat
                ? "docs/dot-chat.txt" : sync ? "docs/dot-sync.txt" : "docs/dot-instructions.txt"),
        encoding: .utf8)
      let board = NSPasteboard.general
      board.clearContents()
      if board.setString(text, forType: .string) {
        note =
          (full ? "完整私聊同步说明" : all ? "本人私聊同步说明" : chat ? "连续对话说明" : sync ? "主动同步说明" : "订阅说明")
          + "已复制，请粘贴到你自己的 Dot 聊天。"
      }
    } catch { note = "读取说明失败，请检查本机安装。" }
  }
  func run(_ action: String, setting: String? = nil) {
    guard !busy else { return }
    if let value = setting {
      guard data.active,
        (action == "scope" && ["counts-only", "all-filtered"].contains(value))
          || (action == "dot-sync" && ["all", "full"].contains(value))
          || (action == "qqmail" && ["--enable", "--disable"].contains(value))
          || (action == "chat"
            && ["personal-on", "personal-off", "relay-on", "relay-off"].contains(value))
          || (action == "projects"
            && ["progress-on", "progress-off", "background-on", "background-off"].contains(value))
          || (action == "dot-watch" && ["on", "off"].contains(value) && data.privateSync)
          || (action == "dot-watch" && value == "text" && data.fullSync)
          || (["chat", "projects", "dot-sync"].contains(action) && ["on", "off"].contains(value))
      else { return }
    } else if !["start", "stop", "restart", "sample", "pair", "setup"].contains(action) {
      return
    }
    let bundled = Bundle.main.object(forInfoDictionaryKey: "BundledNode") as? Bool == true
    let info =
      bundled
      ? Bundle.main.bundleURL.appendingPathComponent("Contents/Helpers/node").path
      : Bundle.main.object(forInfoDictionaryKey: "LocalNodePath") as? String
    guard let info, FileManager.default.isExecutableFile(atPath: info)
    else {
      note = "找不到 Node.js，请重新运行本机安装命令。"
      return
    }
    if formOpen && (action == "pair" || action == "setup") {
      note = "本机设置页面已打开，请先完成设置。"
      return
    }
    let p = Process()
    p.executableURL = URL(fileURLWithPath: info)
    p.currentDirectoryURL = serviceDir
    p.environment = [
      "HOME": FileManager.default.homeDirectoryForCurrentUser.path,
      "PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin", "LANG": "zh_CN.UTF-8",
    ]
    p.standardInput = FileHandle.nullDevice
    p.standardError = FileHandle.nullDevice
    let form = action == "pair" || action == "setup"
    let pipe = Pipe()
    p.standardOutput = pipe
    if let setting {
      p.arguments = ["scripts/" + action + ".mjs", setting]
      if action == "dot-watch" && ["on", "text"].contains(setting) {
        guard watchName.range(of: #"^\p{L}{1,18}$"#, options: .regularExpression) != nil else {
          return
        }
        let input = Pipe()
        input.fileHandleForWriting.write(Data(watchName.utf8))
        input.fileHandleForWriting.closeFile()
        p.standardInput = input.fileHandleForReading
        p.arguments?.append("--stdin")
      }
      p.standardOutput = FileHandle.nullDevice
    } else if form {
      p.arguments = action == "pair" ? ["scripts/pair.mjs"] : ["scripts/configure.mjs", "--rotate"]
      pipe.fileHandleForReading.readabilityHandler = { handle in
        let bytes = handle.availableData
        if bytes.isEmpty {
          handle.readabilityHandler = nil
          return
        }
        let value =
          String(decoding: bytes, as: UTF8.self).split(separator: "\n").first.map(String.init) ?? ""
        guard value.hasPrefix("http://127.0.0.1:"), let url = URL(string: value),
          url.host == "127.0.0.1",
          url.user == nil, url.password == nil, url.port != nil, url.path == "/"
        else { return }
        handle.readabilityHandler = nil
        DispatchQueue.main.async { NSWorkspace.shared.open(url) }
      }
    } else {
      p.arguments = ["scripts/control.mjs", action]
    }
    p.terminationHandler = { [weak self] process in
      let code = process.terminationStatus
      DispatchQueue.main.async { [weak self] in
        if form { self?.formOpen = false } else { self?.busy = false }
        self?.refresh()
        if code == 0 && setting != nil {
          if action == "scope" {
            self?.run("restart")
          } else {
            self?.note = action == "dot-sync" ? "已保存，请在 ChatGPT 刷新插件工具。" : "已保存，状态将在几秒后更新。"
          }
          return
        }
        self?.note =
          code != 0
          ? "操作未完成，请查看本机运行说明。"
          : action == "sample"
            ? "已插入联调样本。请核对 Dot 是否处理。" : action == "setup" ? "如已更换运行密钥，请重启服务。" : ""
      }
    }
    do {
      busy = true
      note = form ? "请在本机浏览器完成设置。" : "正在操作本机服务…"
      try p.run()
      if form {
        busy = false
        formOpen = true
      }
    } catch {
      busy = false
      note = "服务无法启动，请检查安装。"
    }
  }
}

private struct Metric: View {
  let name: String
  let value: String
  var body: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(value).font(.system(size: 22, weight: .semibold, design: .rounded)).monospacedDigit()
      Text(name).font(.system(size: 12)).foregroundStyle(.secondary)
    }.frame(maxWidth: .infinity, alignment: .leading)
  }
}

private struct Feature: Identifiable {
  let id: String
  let icon: String
  let title: String
  let detail: String
  let enabled: Bool
  let available: Bool
  var action: String { enabled ? "关闭" : "开启" }
  var value: String {
    if id == "qqmail" { return enabled ? "--disable" : "--enable" }
    if id == "relay" { return enabled ? "relay-off" : "relay-on" }
    if id == "personal" { return enabled ? "personal-off" : "personal-on" }
    if id == "background" { return enabled ? "background-off" : "background-on" }
    if id == "progress" { return enabled ? "progress-off" : "progress-on" }
    if id == "full" { return enabled ? "all" : "full" }
    if id == "all" { return enabled ? "on" : "all" }
    if id == "scope" { return enabled ? "counts-only" : "all-filtered" }
    return enabled ? "off" : "on"
  }
  var confirmation: String {
    if id == "qqmail" {
      return enabled
        ? "停止定时检查并取消未处理的自动邮件提醒。已建立的待办和原 Dot 订阅保留。"
        : "需先在 Codex 配好 QQ 邮箱只读授权。服务运行时每 15 分钟查收开启后的收件箱邮件，断线最多补查 7 天。未读仅看标题与摘要，已读可能在本机读取正文。只把模板化的事项和时间交给现有 Dot。5 分钟未决定由本机提醒本人微信。筛选可能误判或遗漏。"
    }
    if id == "relay" {
      return enabled
        ? "恢复原来的私聊处理方式。尚未处理的新通道问答将停止转发。原订阅、同步设置和待办保留。"
        : "你发给本人的 ClawBot 的文字和微信语音转写会交给原来的 Dot。普通私聊不筛选话题，尽量遮盖凭据。原文可能留在云端和微信中。附件只说明类型。好友和群聊继续按原规则筛待办，不代替你批准操作。"
    }
    if id == "personal" && !enabled {
      return
        "你给 ClawBot 直接发送的个人文字和 Dot 答复可包含金额、公开链接、邮件与实验数据。相关内容会交给私人 Dot，可能留在微信及对话上下文中。程序尽量隐藏凭据，仍可能漏判。只对本人私聊有效。"
    }
    if id == "background" && !enabled {
      return
        "即使 Mac 锁屏或 Codex 窗口隐藏，配对本人也能查询本机最近项目记录。只查列表时提供名称和记录时间，追问进度时提供助手更新要点。不会读取锁屏画面。电脑休眠或离线时需等待恢复。"
    }
    if id == "progress" && !enabled {
      return
        "只在本人用文字问进展或结果时，读取这台 Mac 近七天相关项目中最新的 Codex 助手答复，过滤后发给私人 Dot 和本人微信。项目正文可能包含工作资料，自动过滤可能漏判。关闭后将清除追问关联，已经发出的内容无法撤回。"
    }
    if id == "full" {
      return enabled
        ? "恢复普通私聊同步，停用备用提醒并取消尚未发送的旧同步消息。请刷新插件并更新 Dot 指令。"
        : "邮件草稿、金额、地址、普通网址和审批说明会留在微信中。程序尽量遮盖凭据，可能漏判。请仅在可信的个人连接上开启。审批仍在 ChatGPT 完成。此开关不会读取 Mac 私聊正文。"
    }
    if id == "all" && enabled { return "恢复为只同步主动提醒、进展和结果，同时停用备用提醒。请更新 Dot 指令，已发送的信息无法撤回。" }
    if id == "scope" {
      let choice =
        enabled
        ? "改为只在本机计数。已采集的记录不受影响。"
        : "所有可见会话中通过筛选的新预览及会话名将可供私人插件读取。筛选可能漏判。此操作替换原先的允许名单，保留额外排除名单。仅在你有权分享这些信息时开启。"
      return choice + "保存后将重启服务，期间可能漏掉新预览。"
    }
    if enabled {
      return (id == "chat" ? "同时停用项目查询。未答的连续对话将失效。" : "") + "已发送的内容无法撤回。"
    }
    return detail
  }
}

struct FeatureSettings: View {
  @ObservedObject var control: LocalControl
  @Environment(\.dismiss) private var dismiss
  private var features: [Feature] {
    let d = control.data
    let chat = d.chat["enabled"] as? Bool == true
    let paired = d.online || chat || d.notices["enabled"] as? Bool == true
    return [
      Feature(
        id: "relay", icon: "arrow.left.arrow.right", title: "双向私聊",
        detail: d.relaying
          ? "本人发来的文字和语音转写优先交给 Dot，好友和群聊仅筛待办。管理命令在本机处理。"
          : "需先开启本人私聊扩展和完整私聊同步。关闭可恢复原来的私聊处理方式。",
        enabled: d.relaying,
        available: chat && d.values["personalChat"] as? Bool == true && d.fullSync),
      Feature(
        id: "qqmail", icon: "envelope", title: "QQ 邮箱定时查信",
        detail: d.checkingMail
          ? d.mailHint + "。每 15 分钟只读检查，Dot 5 分钟未处理由本机补发。"
          : "先在 Codex 授予 QQ 邮箱读信权限，配对 ClawBot 并连接 Dot 订阅。重要通知和待办只发本人。",
        enabled: d.checkingMail, available: d.subscribed && d.canReply),
      Feature(
        id: "chat", icon: "bubble.left.and.bubble.right", title: "本人连续对话",
        detail: "新提问可附带近一天同话题的 8 轮微信问答。开启后将连续对话说明发给 Dot。",
        enabled: chat, available: paired),
      Feature(
        id: "personal", icon: "person.text.rectangle", title: "本人私聊扩展",
        detail: "本人直接问答可保留普通数字、金额和链接，尽量遮盖凭据。会话预览仍按原规则筛选。",
        enabled: d.values["personalChat"] as? Bool == true, available: chat),
      Feature(
        id: "dot-sync", icon: "bell.badge", title: "Dot 消息同步",
        detail: "向本人微信同步提醒、进展和结果。请刷新插件工具并给 Dot 发送对应的同步说明。",
        enabled: d.notices["enabled"] as? Bool == true, available: paired),
      Feature(
        id: "all", icon: "text.bubble", title: "同时同步普通私聊",
        detail: "包含 Dot 在 ChatGPT 的新回答和追问。默认敏感内容仅作提示。需刷新工具并更新 Dot 指令。",
        enabled: d.privateSync,
        available: d.notices["enabled"] as? Bool == true),
      Feature(
        id: "full", icon: "doc.plaintext", title: "完整私聊同步",
        detail: "保留草稿、金额和普通链接，尽量遮盖凭据。文字会留在微信。正文补发需要另行开启。",
        enabled: d.fullSync, available: d.privateSync),
      Feature(
        id: "projects", icon: "folder", title: "Codex 项目查询",
        detail: "本人发文字询问时，只读活跃项目名和状态。五分钟内可按上次列表继续追问。",
        enabled: d.values["projectLookup"] as? Bool == true, available: chat),
      Feature(
        id: "progress", icon: "text.magnifyingglass", title: "Codex 进度与结果",
        detail: "问进度时，附上相关项目最近的助手答复要点。只读，不执行任务。",
        enabled: d.values["projectProgress"] as? Bool == true,
        available: d.values["projectLookup"] as? Bool == true),
      Feature(
        id: "background", icon: "moon", title: "Codex 锁屏查询",
        detail: "锁屏或窗口隐藏时，可查注明时间的本机记录。实时状态可能无法核实。",
        enabled: d.values["projectBackground"] as? Bool == true,
        available: d.values["projectProgress"] as? Bool == true),
      Feature(
        id: "scope", icon: "sidebar.left", title: "微信会话预览",
        detail: d.mode == "allowlist"
          ? "只采集指定会话。关闭后仅在本机计数。" : "默认仅在本机计数。开启后，Dot 可读取通过筛选的可见会话名和新预览。",
        enabled: d.mode == "allowlist" || d.mode == "all_filtered", available: true),
    ]
  }
  var body: some View {
    VStack(alignment: .leading, spacing: 16) {
      Text("功能设置").font(.system(size: 22, weight: .semibold))
      Text("聊天与提醒只发给配对本人。你可以随时关闭这些功能。")
        .font(.callout).foregroundStyle(.secondary)
      ScrollView {
        VStack(spacing: 0) {
          ForEach(features) { f in
            if f.id != "relay" { Divider() }
            HStack(alignment: .center, spacing: 14) {
              Image(systemName: f.icon).font(.system(size: 18))
                .foregroundStyle(f.enabled ? green : .secondary)
                .frame(width: 36, height: 36)
                .background(
                  green.opacity(f.enabled ? 0.11 : 0.04), in: RoundedRectangle(cornerRadius: 10))
              VStack(alignment: .leading, spacing: 5) {
                HStack(spacing: 8) {
                  Text(f.title).fontWeight(.semibold)
                  Text(f.enabled ? "已开启" : "未开启").font(.caption)
                    .foregroundStyle(f.enabled ? green : .secondary)
                }
                Text(f.detail).font(.system(size: 12)).lineSpacing(2).foregroundStyle(.secondary)
                  .fixedSize(horizontal: false, vertical: true)
              }
              Spacer(minLength: 0)
              Button(f.action) { control.selected = f }
                .accessibilityLabel(f.action + f.title)
                .disabled(control.busy || !control.data.active || (!f.available && !f.enabled))
            }.padding(.vertical, 14)
          }
        }.padding(.horizontal, 16)
          .background(
            Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 13))
      }.frame(height: min(590, max(340, (NSScreen.main?.visibleFrame.height ?? 800) - 242)))
      HStack(spacing: 12) {
        Text(
          control.note.isEmpty
            ? (control.data.online ? "在主面板的“更多操作”中复制对应的 Dot 说明。" : "先配对微信，再按需要开启功能。") : control.note
        )
        .foregroundStyle(.secondary).font(.callout).fixedSize(horizontal: false, vertical: true)
        Spacer()
        Button("完成") { dismiss() }.keyboardShortcut(.defaultAction).disabled(control.busy)
      }
    }.padding(24).frame(width: 552)
      .alert(item: $control.selected) { item in
        Alert(
          title: Text(item.action + item.title + "？"), message: Text(item.confirmation),
          primaryButton: .default(Text(item.id == "scope" ? "保存并重启" : item.action)) {
            let command =
              [
                "all": "dot-sync", "full": "dot-sync", "progress": "projects",
                "background": "projects", "personal": "chat", "relay": "chat",
              ][
                item.id] ?? item.id
            control.run(command, setting: item.value)
          }, secondaryButton: .cancel(Text("取消")))
      }
  }
}

struct ControlPanel: View {
  @StateObject var control: LocalControl
  @MainActor init(control: LocalControl? = nil) {
    _control = StateObject(wrappedValue: control ?? LocalControl())
  }
  let timer = Timer.publish(every: 4, on: .main, in: .common).autoconnect()
  var body: some View {
    let d = control.data
    let r = d.reader
    let changes = d.count(r, "fresh") + d.count(r, "changed")
    let unconfirmed = d.count(d.values, "unverified")
    ScrollView {
      VStack(alignment: .leading, spacing: 17) {
        HStack(spacing: 12) {
          Image(systemName: "checkmark.bubble.fill").font(.system(size: 23))
            .foregroundStyle(.white).frame(width: 43, height: 43)
            .background(
              LinearGradient(
                colors: [green, Color(red: 0.04, green: 0.34, blue: 0.29)], startPoint: .topLeading,
                endPoint: .bottomTrailing), in: RoundedRectangle(cornerRadius: 13))
          VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline, spacing: 6) {
              Text("拾事").font(.system(size: 19, weight: .bold))
              Text("Shishi").font(.system(size: 15, weight: .semibold)).foregroundStyle(green)
            }
            Text("本机服务  /  本人私聊").font(.caption).foregroundStyle(.secondary)
          }
          Spacer()
          Button("权限引导") { control.permissions = true }
            .controlSize(.large).help("打开微信与 ChatGPT 的系统权限设置说明")
          Button("功能设置") { control.options = true }
            .controlSize(.large).disabled(!d.active || control.busy)
          Button(d.active ? "停止服务" : "启动服务") { control.run(d.active ? "stop" : "start") }
            .controlSize(.large).disabled(control.busy)
        }
        Divider()
        VStack(alignment: .leading, spacing: 7) {
          Text(d.title).font(.system(size: 23, weight: .semibold))
          Text(d.text).font(.system(size: 13)).lineSpacing(3).foregroundStyle(.secondary).fixedSize(
            horizontal: false, vertical: true)
        }
        if let issue = d.accessWarning {
          HStack(spacing: 12) {
            Image(systemName: "lock.shield").font(.title2).foregroundStyle(amber)
              .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 4) {
              Text(issue).font(.callout.weight(.semibold))
              Text("只用 ClawBot 私聊时可以跳过。").font(.callout).foregroundStyle(.secondary)
            }.fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
            Button("查看步骤") { control.permissions = true }
          }.padding(12).background(amber.opacity(0.08), in: RoundedRectangle(cornerRadius: 10))
        }
        Grid(horizontalSpacing: 12, verticalSpacing: 10) {
          GridRow {
            Tile(icon: "sidebar.left", name: "微信会话栏", hint: d.readerHint, good: d.reading)
            Tile(
              icon: "lock.shield", name: "私有隧道", hint: d.tunnelHint,
              good: d.connected)
          }
          GridRow {
            Tile(
              icon: "waveform.path.ecg", name: "Dot 事件订阅",
              hint: !d.subscribed
                ? "未连接" : d.blocked > 0 ? "部分投递已暂停" : d.waiting > 0 ? "\(d.waiting) 条待投递" : "订阅有效",
              good: d.subscribed && d.blocked == 0)
            Tile(
              icon: "bubble.left.and.bubble.right", name: "微信 ClawBot", hint: d.botHint,
              good: d.canReply)
          }
        }
        if d.checkingMail {
          HStack(alignment: .center, spacing: 12) {
            Image(systemName: "envelope").font(.title2)
              .foregroundStyle(d.mail["state"] as? String == "ready" ? green : amber)
            VStack(alignment: .leading, spacing: 5) {
              Text("QQ 邮箱 · 每 15 分钟").font(.system(size: 13, weight: .semibold))
              Text(d.mailHint).font(.callout).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
            }
            Spacer()
            VStack(alignment: .trailing, spacing: 5) {
              Text("等 Dot 决定 \(d.count(d.mail,"pending"))")
              Text("本机补发 \(d.count(d.mail,"fallbacks"))")
            }.font(.callout).foregroundStyle(.secondary)
          }.padding(14).background(green.opacity(0.06), in: RoundedRectangle(cornerRadius: 12))
        }
        VStack(alignment: .leading, spacing: 11) {
          Text("采样与待办").font(.system(size: 13, weight: .semibold))
          HStack {
            Metric(name: "有效采样", value: "\(d.count(r,"ok"))")
            Metric(name: "预览变化", value: "\(changes)")
            Metric(name: "测试标记", value: "\(d.count(r,"markers"))")
            Metric(name: "未完成待办", value: "\(d.count(d.values,"activeTasks"))")
          }
          Divider()
          HStack(spacing: 9) {
            Text("近 24 小时").fontWeight(.medium)
            Text("待分析 \(d.count(d.values,"pending"))")
            Text("已处理 \(d.count(d.values,"analyzed"))")
            Text("Mac 可见 \(d.count(d.values,"macVisible"))")
            if d.count(d.out, "rejected") > 0 {
              Text("已拒绝 \(d.count(d.out,"rejected"))").foregroundStyle(amber)
            }
            if unconfirmed > 0 { Text("待核实 \(unconfirmed)").foregroundStyle(amber) }
          }.font(.system(size: 12)).foregroundStyle(.secondary)
          if d.relaying {
            VStack(alignment: .leading, spacing: 6) {
              HStack {
                Text("微信 → Dot").fontWeight(.medium)
                Spacer()
                Text(
                  "收到 \(d.count(d.relay,"received")) 条 · 已读取 \(d.count(d.relay,"opened")) 条 · 已处理 \(d.count(d.relay,"answered")) 条"
                )
              }
              HStack {
                Text("Dot → 微信").fontWeight(.medium)
                Spacer()
                Text(
                  "已提交 \(d.count(d.relay,"submitted")) 段 · 待核实 \(d.count(d.relay,"unconfirmed")) 段 · 去重 \(d.count(d.relay,"matchedCopies")) 条"
                )
              }
            }.font(.system(size: 12)).foregroundStyle(.secondary)
          } else if d.chat["enabled"] as? Bool == true {
            HStack {
              Text("本人连续对话").fontWeight(.medium)
              Spacer()
              Text("近一天已答 \(d.count(d.chat,"replies")) 条 · 待处理 \(d.count(d.chat,"pending")) 条")
            }.font(.system(size: 12)).foregroundStyle(.secondary)
          }
          if d.notices["enabled"] as? Bool == true && !d.relaying {
            HStack {
              Text(d.fullSync ? "Dot 完整私聊同步" : d.privateSync ? "Dot 本人私聊同步" : "Dot 主动通知")
                .fontWeight(
                  .medium)
              Spacer()
              if d.count(d.notices, "total") > 0 {
                Text("已收到 \(d.count(d.notices,"total")) 条 · 排队 \(d.count(d.notices,"queued")) 条")
              } else {
                Text("本机已开启，等待首次调用")
              }
            }.font(.system(size: 12)).foregroundStyle(.secondary)
          }
          if d.watching {
            HStack {
              Text(d.activity["text"] as? Bool == true ? "备用正文补发" : "Dot 备用提醒").fontWeight(
                .medium)
              Spacer()
              Text("\(d.watchHint) · 已补充 \(d.count(d.activity,"alerts")) 条")
            }.font(.system(size: 12)).foregroundStyle(.secondary)
          }
          if d.count(d.out, "queued") > 0 {
            Text("本机队列共有 \(d.count(d.out,"queued")) 条，包括尚未到时的提醒。").font(.caption).foregroundStyle(
              .secondary)
          }
        }.padding(16).background(
          Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
        HStack(spacing: 9) {
          if d.bot["state"] as? String == "unpaired" {
            Button("配对微信") { control.run("pair") }.disabled(control.busy)
          }
          Button("复制 Dot 订阅说明") { control.copyPrompt() }.buttonStyle(.borderedProminent).tint(green)
          Menu("更多操作") {
            Button("复制 Dot 连续对话说明") { control.copyPrompt(chat: true) }
            Button("复制 Dot 主动同步说明") { control.copyPrompt(sync: true) }
            Button("复制 Dot 本人私聊同步说明") { control.copyPrompt(all: true) }
            Button("复制 Dot 完整私聊说明") { control.copyPrompt(full: true) }.disabled(!d.fullSync)
            if d.privateSync {
              Button(d.watching ? "关闭 Dot 备用提醒" : "开启 Dot 备用提醒…") {
                if d.watching {
                  control.run("dot-watch", setting: "off")
                } else {
                  control.watchName = ""
                  control.watchText = false
                  control.watchSheet = true
                }
              }.disabled(!d.active)
            }
            Button("插入一条模拟事件") { control.run("sample") }.disabled(!d.active)
            Button("重启服务") { control.run("restart") }.disabled(!d.active)
            Button("配置或更换隧道密钥…") { control.run("setup") }
            Divider()
            Button("查看本机使用说明") {
              NSWorkspace.shared.open(serviceDir.appendingPathComponent("docs/mac.txt"))
            }
          }.fixedSize().disabled(control.busy)
          Spacer()
          Button {
            control.refresh()
          } label: {
            Image(systemName: "arrow.clockwise")
          }.help("刷新状态")
        }.controlSize(.large)
        if !control.note.isEmpty {
          Text(control.note).font(.callout).foregroundStyle(.secondary).textSelection(.enabled)
        }
        DisclosureGroup("采样与隐私") {
          VStack(alignment: .leading, spacing: 5) {
            Text(
              "微信列表检查 \(d.count(r, "frames")) 次 · 读到列表 \(d.count(r, "ok")) 次 · 长间隔后恢复 \(d.count(r, "gaps")) 次"
            )
            Text(d.checksHint)
            Text("这里统计后台检查次数，不代表漏收消息数。ClawBot 私聊单独连接。")
            if d.relaying {
              Text("双向私聊统计开启后最近 24 小时。Dot 已读取表示取过问题，微信已提交不代表手机已收到。长消息按段计算。")
              Text(
                "待投递 \(d.count(d.relay,"waiting")) 条 · 等待读取 \(d.count(d.relay,"awaitingRead")) 条 · 等待回复 \(d.count(d.relay,"awaitingReply")) 条 · 暂停投递 \(d.count(d.relay,"stopped")) 条"
              )
            }
            Text(
              "机器人 \(d.count(r,"robot")) · 敏感内容 \(d.count(r,"sensitive")) · 非文本 \(d.count(r,"placeholder")) · 额外排除 \(d.count(r,"excluded"))"
            )
            Text("列表显示最近一条预览，收发方向未知。只在本机筛选。订阅开启后，Dot 可按事件编号读取通过筛选的预览。")
            if d.chat["enabled"] as? Bool == true {
              Text("本人私聊最多附带最近 24 小时内的 8 轮问答。可在 ClawBot 发送 /new 更换话题。")
            }
            if d.values["projectLookup"] as? Bool == true {
              let queries = d.values["projectQueries"] as? Fields ?? [:]
              Text(
                "Codex 查询 \(d.count(queries, "queries")) 次 · 追问 \(d.count(queries, "followUps")) 次 · 本机补答 \(d.count(queries, "local")) 次。可发 /codex，五分钟内可追问“第二个呢”。"
              )
            }
            Text("“Mac 可见”只统计在机器人预览里完整匹配的提醒。“待核实”包含已提交但看不到完整预览的消息，实际送达以手机为准。关掉此窗口不会停止后台服务。")
          }.frame(maxWidth: .infinity, alignment: .leading).padding(.top, 8).font(.callout)
            .foregroundStyle(.secondary)
        }
      }.padding(.horizontal, 26).padding(.vertical, 20)
    }.frame(minWidth: 570, minHeight: 585)
      .onReceive(timer) { _ in control.refresh() }
      .sheet(isPresented: $control.permissions) { PermissionGuide(control: control) }
      .sheet(isPresented: $control.options) { FeatureSettings(control: control) }
      .sheet(isPresented: $control.watchSheet) {
        VStack(alignment: .leading, spacing: 16) {
          Text("开启 Dot 备用提醒").font(.title2.bold())
          Text("默认只检查指定 Dot 的私聊新消息标记和未读数。若约半分钟内没有对应的同步调用，向本人微信发送提示。识别和去重可能有误。")
          TextField("Dot 的准确名称，限 1–18 个汉字或字母", text: $control.watchName)
          if d.fullSync {
            Toggle("允许本机读取漏推的新回复并补发正文", isOn: $control.watchText)
            Text("只处理启用后确认来自指定 Dot 的新回复。过滤后的正文会进入本机加密队列和微信记录。只有未读标记时仍只发提示。").font(.callout)
          }
          Text("开启或重启后，请在 Mac 的 ChatGPT 中打开一次该私聊并停在末尾。").foregroundStyle(.secondary)
          HStack {
            Spacer()
            Button("取消") { control.watchSheet = false }.keyboardShortcut(.cancelAction)
            Button("开启") {
              control.run("dot-watch", setting: d.fullSync && control.watchText ? "text" : "on")
              control.watchSheet = false
            }.disabled(
              control.watchName.range(of: #"^\p{L}{1,18}$"#, options: .regularExpression) == nil)
          }
        }.padding(24).frame(width: 420)
      }
  }
}

#if !DOCS_CAPTURE
  @main
  struct PanelApp: App {
    @NSApplicationDelegateAdaptor(PanelDelegate.self) var delegate
    @StateObject private var control = LocalControl()
    var body: some Scene {
      Window("拾事 Shishi", id: "main") {
        ControlPanel(control: control).onAppear {
          // Explicit, one-time restoration after an upgrade. A normal launch
          // never starts monitoring or changes the user's privacy settings.
          guard !delegate.checkedLaunch else { return }
          delegate.checkedLaunch = true
          if CommandLine.arguments.dropFirst().contains("--start-service") && !control.data.active {
            control.run("start")
          }
        }
      }.windowStyle(.hiddenTitleBar).defaultSize(width: 600, height: 620).windowResizability(
        .contentMinSize)
    }
  }
  final class PanelDelegate: NSObject, NSApplicationDelegate {
    var checkedLaunch = false
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
  }
#endif
