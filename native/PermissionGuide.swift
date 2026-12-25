import AppKit
import ApplicationServices
import Combine
import SwiftUI

// The panel's system permission and the reader's live result are different
// signals. In particular, a service started in Terminal can have a different
// responsible process, and a closed window is not evidence of a denied grant.
enum PermissionRoute {
  case selectedApps, protection, accessibility

  static var current: PermissionRoute {
    if AppAccess.supportsAppSelection { return .selectedApps }
    if #available(macOS 27, *) { return .protection }
    return .accessibility
  }

  var page: String {
    self == .accessibility ? "辅助功能（无障碍）" : "系统与 App 保护覆盖"
  }

  var steps: [(String, String)] {
    switch self {
    case .selectedApps:
      return [
        ("找到微信待办助手", "打开「隐私与安全 → \(page)」。点列表下方的 ＋，在「最近请求」选「微信待办助手」。已有条目可直接点开。"),
        ("只选需要的 App", "点「选取 App」，在助手的列表下再点 ＋，添加微信或 ChatGPT。保留系统保护，无需控制整台 Mac。"),
        ("验证后回到这里", "按系统提示使用触控 ID 或 Mac 密码，点「完成」。这里会自动复查，也可以点「重新检查」。"),
      ]
    case .protection:
      return [
        ("打开系统设置", "在「隐私与安全」中找到「\(page)」。"),
        ("核对授权范围", "这个系统版本可能只提供整机控制。若只用 ClawBot 或不希望授予这么大的权限，请跳过。"),
        ("回到助手检查", "只在信任此版本时选择「微信待办助手」并在系统中验证。回到这里查看状态。"),
      ]
    case .accessibility:
      return [
        ("打开系统设置", "进入「隐私与安全性 → \(page)」。请从隐私列表进入。"),
        ("找到微信待办助手", "在右侧列表中找到「微信待办助手」。找不到时点 ＋，从个人「应用程序」文件夹添加。"),
        ("确认并复查", "此版本使用共用权限。仅在信任此应用时打开开关，在系统中验证，再回到这里检查状态。"),
      ]
    }
  }
}

enum PanelGrant: Equatable {
  case checking, missing, allowed, unknown

  var label: String {
    switch self {
    case .checking: return "检查中"
    case .missing: return "未授权"
    case .allowed: return "已允许"
    case .unknown: return "待核对"
    }
  }
}

struct PermissionChecks {
  var route: PermissionRoute = .current
  var wechat: PanelGrant = .checking
  var chatGPT: PanelGrant = .checking

  subscript(target: AccessTarget) -> PanelGrant { target == .wechat ? wechat : chatGPT }

  static func read(
    route: PermissionRoute, hasKey: Bool, check: (AccessTarget) -> Bool
  ) -> PermissionChecks {
    if route == .selectedApps && !hasKey {
      return PermissionChecks(route: route, wechat: .unknown, chatGPT: .unknown)
    }
    let wx: PanelGrant = check(.wechat) ? .allowed : .missing
    let chat: PanelGrant = route == .selectedApps ? (check(.chatGPT) ? .allowed : .missing) : wx
    return PermissionChecks(route: route, wechat: wx, chatGPT: chat)
  }

  func detail(_ app: AccessTarget, _ d: Snapshot) -> String {
    let liveState = (app == .wechat ? d.reader["lastState"] : d.activity["state"]) as? String
    if self[app] == .unknown { return "请在系统设置核对这个 App 的授权。" }
    if d.active && liveState == "screen_locked" { return "锁屏期间暂停读取，解锁后自动重试。" }
    if self[app] != .allowed {
      if d.active
        && ((app == .wechat && d.reading)
          || (app == .chatGPT
            && ["visible", "badge"].contains(d.activity["state"] as? String ?? "")))
      {
        return "当前后台可读。面板独立启动时需单独授权。"
      }
      return app == .wechat ? "读取会话列表，按现有设置计数或筛选待办。" : "按需读取指定 Dot 的新消息或 Codex 项目状态。"
    }
    if !d.active { return "启动服务后可检查窗口。" }
    if liveState == "permission_required" {
      return "后台暂未读到权限。稍等几秒，仍无变化请从面板重启服务。"
    }
    if app == .wechat {
      if d.reading { return "已读到会话列表 · 有效采样 \(d.count(d.reader, "ok")) 次" }
      return d.readerHint
    }
    if d.watching { return d.watchHint }
    return d.values["projectLookup"] as? Bool == true
      ? "本人询问项目时才检查 Codex 窗口。" : "未开启备用读取或项目查询，无需进一步操作。"
  }
}

extension Snapshot {
  var accessWarning: String? {
    guard active else { return nil }
    let wx = reader["lastState"] as? String == "permission_required"
    let chat = watching && activity["state"] as? String == "permission_required"
    switch (wx, chat) {
    case (true, true): return "微信会话预览和 Dot 备用读取需要授权"
    case (true, false): return "读取微信会话列表需要授权"
    case (false, true): return "读取 ChatGPT 中的 Dot 新消息需要授权"
    case (false, false): return nil
    }
  }
}

private final class PermissionModel: ObservableObject {
  @Published var checks: PermissionChecks
  @Published var note = ""
  init(_ checks: PermissionChecks) { self.checks = checks }
}

struct PermissionGuide: View {
  @ObservedObject var control: LocalControl
  @Environment(\.dismiss) private var dismiss
  @StateObject private var model: PermissionModel
  private var checks: PermissionChecks { model.checks }
  private let accent = Color(red: 0.06, green: 0.46, blue: 0.35)
  private let warning = Color(red: 0.72, green: 0.38, blue: 0.04)

  init(control: LocalControl, checks: PermissionChecks = PermissionChecks()) {
    self.control = control
    _model = StateObject(wrappedValue: PermissionModel(checks))
  }

  private func refresh(_ manual: Bool = false) {
    #if !DOCS_CAPTURE
      control.refresh()
      let prior = checks
      model.checks = PermissionChecks.read(
        route: .current, hasKey: AppAccess.targetKey != nil, check: AppAccess.allowed)
      let changed = AccessTarget.allCases.filter {
        prior[$0] == .missing && checks[$0] == .allowed
      }
      if !changed.isEmpty {
        let names = changed.map(\.name).joined(separator: "、")
        model.note =
          checks.route == .selectedApps
          ? "系统已允许访问\(names)。后台会自动重试。"
          : "系统已允许访问。后台会自动重试。"
      } else if manual {
        model.note = "已重新检查。后台每隔几秒更新一次。"
      }
    #endif
  }

  private func request(_ app: AccessTarget) {
    #if !DOCS_CAPTURE
      // A prompt is tied to a single deliberate click and a fixed target. Never
      // send a prompt without the scoped key, even if the framework is older.
      guard checks.route == .selectedApps, let key = AppAccess.targetKey else { return }
      if AppAccess.allowed(app) {
        refresh(true)
        return
      }
      let prompt = kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String
      let options: [String: Any] = [key: app.rawValue, prompt: true]
      _ = AXIsProcessTrustedWithOptions(options as CFDictionary)
      model.note = "已请求访问\(app.name)。没有弹窗时，请按下面的步骤手动设置。"
      refresh()
    #endif
  }

  private func openSettings() {
    #if !DOCS_CAPTURE
      let pages = [
        "x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility",
        "x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension",
      ]
      for page in pages {
        if let url = URL(string: page), NSWorkspace.shared.open(url) {
          model.note = "返回后会自动刷新权限。"
          return
        }
      }
      model.note = "请从苹果菜单打开「系统设置 → 隐私与安全 → \(checks.route.page)」。"
    #endif
  }

  private func revealHelper() {
    #if !DOCS_CAPTURE
      NSWorkspace.shared.activateFileViewerSelecting([Bundle.main.bundleURL])
    #endif
  }

  private func targetRow(_ app: AccessTarget) -> some View {
    let state = checks[app]
    let ready = state == .allowed
    return HStack(spacing: 12) {
      Image(systemName: app == .wechat ? "bubble.left.and.bubble.right" : "message.badge")
        .font(.system(size: 17, weight: .medium)).frame(width: 34, height: 34)
        .foregroundStyle(accent)
        .background(accent.opacity(0.09), in: RoundedRectangle(cornerRadius: 9))
        .accessibilityHidden(true)
      VStack(alignment: .leading, spacing: 4) {
        HStack(spacing: 8) {
          Text(app.name).font(.body.weight(.semibold))
          Label(state.label, systemImage: ready ? "checkmark.circle.fill" : "circle.dashed")
            .font(.caption.weight(.medium)).foregroundStyle(ready ? accent : warning)
        }
        Text(checks.detail(app, control.data)).foregroundStyle(.secondary)
          .font(.callout).fixedSize(horizontal: false, vertical: true)
      }
      Spacer(minLength: 0)
      if state == .missing && checks.route == .selectedApps {
        Button("请求访问") { request(app) }
          .accessibilityLabel("只请求访问\(app.name)")
          .help("仅为\(app.name)发起系统权限请求，由你确认。")
      }
    }.padding(.vertical, 11)
  }

  private var steps: some View {
    VStack(alignment: .leading, spacing: 13) {
      ForEach(Array(checks.route.steps.enumerated()), id: \.offset) { index, line in
        HStack(alignment: .top, spacing: 12) {
          Text("\(index + 1)").font(.system(size: 12, weight: .semibold, design: .rounded))
            .foregroundStyle(accent).frame(width: 23, height: 23)
            .background(accent.opacity(0.1), in: Circle())
          VStack(alignment: .leading, spacing: 4) {
            Text(line.0).font(.body.weight(.semibold))
            Text(line.1).font(.callout).foregroundStyle(.secondary).lineSpacing(2)
              .fixedSize(horizontal: false, vertical: true)
          }
        }.accessibilityElement(children: .combine)
      }
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 14) {
      HStack {
        Label("系统权限引导", systemImage: "checkmark.shield")
          .font(.system(size: 21, weight: .semibold))
        Spacer()
        Button("重新检查") { refresh(true) }
      }
      Text("只用 ClawBot 私聊或接收 Dot 主动推送，可以跳过这些设置。")
        .foregroundStyle(.secondary).font(.callout)
      ScrollView {
        VStack(alignment: .leading, spacing: 16) {
          VStack(spacing: 0) {
            targetRow(.wechat)
            Divider()
            targetRow(.chatGPT)
          }
          .padding(.horizontal, 14)
          .background(
            Color(nsColor: .controlBackgroundColor), in: RoundedRectangle(cornerRadius: 12))
          if checks.route != .selectedApps {
            Text("这个系统版本共用一项权限。授权范围可能覆盖其他 App。")
              .font(.callout).foregroundStyle(warning)
          }
          steps
          HStack(spacing: 8) {
            Text("找不到助手？").foregroundStyle(.secondary)
            Button("在访达中显示") { revealHelper() }.buttonStyle(.link)
              .help("定位当前正在运行的微信待办助手")
            Text("再点 ＋ 添加选中的助手。").foregroundStyle(.secondary)
          }.font(.callout)
          DisclosureGroup("已授权但读不到窗口？") {
            Text(
              "让微信显示会话列表。备用读取需要在 ChatGPT 中打开指定 Dot 私聊并滚到末尾。锁屏会暂停读取。升级后可核对当前应用，若服务从终端启动，请改为从面板重启。"
            )
            .fixedSize(horizontal: false, vertical: true).padding(.top, 5)
          }.font(.callout).foregroundStyle(.secondary)
        }.padding(.horizontal, 2).frame(maxWidth: .infinity, alignment: .leading)
      }
      Divider()
      Text(model.note.isEmpty ? "系统可授予操作权限。助手只读界面，授权不会自动开启新功能。" : model.note)
        .font(.callout).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true)
      HStack {
        Button("完成") { dismiss() }.keyboardShortcut(.cancelAction)
        Spacer()
        Button("打开系统设置") { openSettings() }.buttonStyle(.borderedProminent).tint(accent)
      }.controlSize(.large)
    }.padding(22).frame(
      width: 554, height: min(594, max(412, (NSScreen.main?.visibleFrame.height ?? 800) - 100))
    )
    .onAppear { refresh() }
    .onReceive(NotificationCenter.default.publisher(for: NSApplication.didBecomeActiveNotification))
    {
      _ in refresh()
    }
    .onReceive(Timer.publish(every: 4, on: .main, in: .common).autoconnect()) { _ in refresh() }
  }
}
