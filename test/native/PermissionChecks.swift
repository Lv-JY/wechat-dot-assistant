import Foundation

// Compile with DOCS_CAPTURE. No running service, permission prompt or live
// desktop is needed to evaluate any scenario below.
@main
enum PermissionChecksTest {
  static func main() {
    let key = AppAccess.targetKey
    if AppAccess.supportsAppSelection {
      precondition(key?.isEmpty == false, "The scoped AX constant must be resolvable")
    }
    precondition(
      Set(AccessTarget.allCases.map(\.rawValue)) == ["com.tencent.xinWeChat", "com.openai.codex"])
    let clock = ISO8601DateFormatter()
    clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    func sample(_ wx: String, _ dot: String, watch: Bool = true) -> Snapshot {
      Snapshot(values: [
        "updated": clock.string(from: Date()), "mode": "all_filtered",
        "reader": ["lastState": wx, "ok": 12] as Fields,
        "activity": ["enabled": watch, "state": dot] as Fields,
      ])
    }

    let blocked = "permission_required"
    precondition(Snapshot().accessWarning == nil)
    precondition(sample(blocked, blocked).accessWarning?.contains("备用") == true)
    precondition(sample("ok", blocked).accessWarning?.contains("ChatGPT") == true)
    precondition(sample(blocked, "visible").accessWarning?.contains("微信") == true)
    precondition(sample("ok", blocked, watch: false).accessWarning == nil)
    precondition(sample("screen_locked", "screen_locked").accessWarning == nil)
    precondition(sample("no_window", "no_private_window").accessWarning == nil)

    var calls: [AccessTarget] = []
    let wxOnly = PermissionChecks.read(route: .selectedApps, hasKey: true) { target in
      calls.append(target)
      return target == .wechat
    }
    precondition(calls == [.wechat, .chatGPT])
    precondition(wxOnly.wechat == .allowed && wxOnly.chatGPT == .missing)
    let partial = sample("ok", blocked)
    precondition(wxOnly.detail(.wechat, partial).contains("12"))
    precondition(wxOnly.detail(.chatGPT, partial).contains("Codex"))
    precondition(wxOnly.detail(.wechat, sample("no_window", blocked)).contains("微信主窗口"))
    precondition(wxOnly.detail(.wechat, sample(blocked, blocked)).contains("后台"))
    let dotOnly = PermissionChecks.read(route: .selectedApps, hasKey: true) { $0 == .chatGPT }
    precondition(dotOnly.wechat == .missing && dotOnly.chatGPT == .allowed)
    precondition(dotOnly.detail(.wechat, partial).contains("后台可读"))
    precondition(dotOnly.detail(.chatGPT, sample(blocked, "no_private_window")).contains("私聊"))
    precondition(dotOnly.detail(.chatGPT, sample(blocked, "screen_locked")).contains("锁屏"))
    precondition(dotOnly.detail(.chatGPT, Snapshot()).contains("启动服务"))
    let both = PermissionChecks.read(route: .selectedApps, hasKey: true) { _ in true }
    precondition(both.detail(.chatGPT, sample("ok", "visible")).contains("已识别"))
    precondition(both.detail(.chatGPT, sample("ok", "badge")).contains("未读标记"))
    let unsupported = PermissionChecks.read(route: .selectedApps, hasKey: false) { _ in
      preconditionFailure("Never broaden a missing per-app check")
    }
    precondition(unsupported.wechat == .unknown && unsupported.chatGPT == .unknown)
    for route: PermissionRoute in [.protection, .accessibility] {
      calls = []
      let old = PermissionChecks.read(route: route, hasKey: false) {
        calls.append($0)
        return true
      }
      precondition(calls.count == 1 && old.wechat == .allowed && old.chatGPT == .allowed)
      precondition(!route.steps.contains { $0.1.contains("最近请求") })
    }
    let guide = PermissionRoute.selectedApps.steps.map { $0.1 }.joined()
    for word in ["系统与 App 保护覆盖", "最近请求", "选取 App", "重新检查", "保留系统保护"] {
      precondition(guide.contains(word))
    }
    print("Permission guide scenarios passed")
  }
}
