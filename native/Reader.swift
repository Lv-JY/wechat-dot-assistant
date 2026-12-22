// Read the WeChat sidebar on macOS. No clicks, Apple Events, AX actions, or input.
import AppKit
import ApplicationServices
import Foundation

struct SidebarItem: Encodable {
  let title: String
  let identifier: String?
}

struct Frame: Encodable {
  var state: String
  var sampledAt = Int64(Date().timeIntervalSince1970 * 1000)
  var rows: [SidebarItem] = []
  var visiblePreviews = 0
  var messageList = false
  var nonemptyBubbles = 0
}

private func attribute(_ target: AXUIElement, _ name: String) -> CFTypeRef? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(target, name as CFString, &value) == .success else {
    return nil
  }
  return value
}

private func string(_ element: AXUIElement, _ name: String) -> String {
  return (attribute(element, name) as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
}

private func children(_ element: AXUIElement, _ key: String = "AXChildren") -> [AXUIElement] {
  return attribute(element, key) as? [AXUIElement] ?? []
}

private func scan(_ stream: Bool) -> Frame {
  // A locked desktop may return a stale or self-referencing AX window.
  // Do not read its contents. Resume after the user unlocks the session.
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any] else {
    return Frame(state: "no_session")
  }
  if session["CGSSessionScreenIsLocked"] as? Bool == true
    || session["kCGSessionOnConsoleKey"] as? Bool == false
  {
    return Frame(state: "screen_locked")
  }
  guard AXIsProcessTrusted() else { return Frame(state: "permission_required") }
  let running = NSRunningApplication.runningApplications(
    withBundleIdentifier: "com.tencent.xinWeChat")
  guard let wechat = running.first else { return Frame(state: "wechat_offline") }
  guard running.count == 1 else { return Frame(state: "multiple_instances") }
  let app = AXUIElementCreateApplication(wechat.processIdentifier)
  AXUIElementSetMessagingTimeout(app, 0.65)
  let windows = children(app, "AXWindows").filter { !CFEqual($0, app) }
  guard !windows.isEmpty else { return Frame(state: "no_window") }
  var queue: [(AXUIElement, Int)] = windows.prefix(12).map { ($0, 0) }
  var index = 0
  var sidebar: AXUIElement?
  var frame = Frame(state: "no_sidebar")
  while index < queue.count && index < 480 {
    let (node, depth) = queue[index]
    index += 1
    let role = string(node, "AXRole")
    if role == "AXList" {
      let title = string(node, "AXTitle")
      let id = string(node, "AXIdentifier")
      if ["会话", "聊天", "Chats", "Conversations"].contains(title)
        || ["chat_session_list", "session_list"].contains(id)
      {
        if sidebar != nil { return Frame(state: "ambiguous_sidebar") }
        sidebar = node
      } else if !stream && (["消息", "Messages"].contains(title) || id == "chat_message_list") {
        frame.messageList = true
        for bubble in children(node).prefix(120) {
          if !string(bubble, "AXTitle").isEmpty { frame.nonemptyBubbles += 1 }
        }
      }
    } else if depth < 24
      && [
        "AXWindow", "AXGroup", "AXSplitGroup", "AXScrollArea",
        "AXTabGroup", "AXUnknown", "AXLayoutArea", "AXSheet",
      ].contains(role)
    {
      for child in children(node).prefix(80) { queue.append((child, depth + 1)) }
    }
  }
  guard let sidebar else { return frame }
  for row in children(sidebar).prefix(180) {
    let title = string(row, "AXTitle")
    guard !title.isEmpty, title.count <= 8192, title.contains("\n") else { continue }
    let id = string(row, "AXIdentifier")
    guard id.hasPrefix("session_item_") || string(row, "AXRole") == "AXStaticText" else { continue }
    frame.visiblePreviews += 1
    if stream {
      let item = SidebarItem(title: title, identifier: id.hasPrefix("session_item_") ? id : nil)
      frame.rows.append(item)
    }
  }
  frame.state = frame.visiblePreviews > 0 ? "ok" : "empty_sidebar"
  return frame
}

let encoder = JSONEncoder()
let args = Array(CommandLine.arguments.dropFirst())
let stream = args.first == "--pipe"
if stream {
  var st = stat()
  // Message text must never go to an interactive terminal or a redirected log file.
  guard fstat(STDOUT_FILENO, &st) == 0,
    (st.st_mode & S_IFMT) == S_IFIFO || (st.st_mode & S_IFMT) == S_IFSOCK
  else {
    FileHandle.standardError.write(Data("A private pipe is required.\n".utf8))
    exit(64)
  }
} else if !args.isEmpty && args.first != "--check" {
  FileHandle.standardError.write(Data("Usage: wechat-ax [--check]\n".utf8))
  exit(64)
}
let delay = max(0.5, min(30, Double(args.dropFirst().first ?? "1.0") ?? 1.0))
repeat {
  let state: String = autoreleasepool {
    let frame = scan(stream)
    guard var data = try? encoder.encode(frame) else { exit(70) }
    data.append(10)
    do { try FileHandle.standardOutput.write(contentsOf: data) } catch { exit(0) }
    return frame.state
  }
  if !stream { break }
  Thread.sleep(forTimeInterval: state == "ok" ? delay : max(3.0, delay))
} while true
