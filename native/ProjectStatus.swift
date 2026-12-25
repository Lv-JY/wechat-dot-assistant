import AppKit
import ApplicationServices
import Foundation

// One read of the Codex desktop Projects section. Only read a name for a project
// with a working indicator. Never read a thread title, body or input field.
private typealias Element = AXUIElement

private func attr(_ node: Element, _ key: String) -> AnyObject? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(node, key as CFString, &value) == .success else { return nil }
  return value
}

private func string(_ node: Element, _ key: String) -> String {
  attr(node, key) as? String ?? ""
}

private func role(_ node: Element) -> String { string(node, "AXRole") }
private func subrole(_ node: Element) -> String { string(node, "AXSubrole") }
private func children(_ node: Element) -> [Element] { attr(node, "AXChildren") as? [Element] ?? [] }

private func emit(_ state: String, _ names: [String] = [], partial: Bool = true) -> Never {
  let result: [String: Any] = ["state": state, "names": names, "partial": partial]
  if let data = try? JSONSerialization.data(withJSONObject: result) {
    FileHandle.standardOutput.write(data)
  }
  exit(0)
}

private func find(
  _ root: Element, depth: Int, through: Set<String> = ["AXGroup"], matching: (Element) -> Bool
) -> [Element] {
  var queue = [(root, 0)]
  var result = [Element]()
  var i = 0
  while i < queue.count && i < 650 {
    let (node, level) = queue[i]
    i += 1
    if level > 0 && matching(node) {
      result.append(node)
      continue
    }
    guard level < depth, level == 0 || through.contains(role(node)) else { continue }
    if ["AXLandmarkMain", "AXDocumentArticle", "AXApplicationLog", "AXApplicationDialog"].contains(
      subrole(node))
    {
      continue
    }
    for child in children(node).prefix(180) { queue.append((child, level + 1)) }
  }
  return result
}

private func working(_ list: Element) -> Bool {
  let labels: Set<String> = ["正在处理", "正在运行", "Working", "Working…", "In progress", "Running"]
  return !find(list, depth: 5, through: ["AXGroup", "AXButton"]) { node in
    subrole(node) == "AXApplicationStatus" && labels.contains(string(node, "AXTitle"))
  }.isEmpty
}

private func inspect() {
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
    session["CGSSessionScreenIsLocked"] as? Bool != true,
    session["kCGSessionOnConsoleKey"] as? Bool != false
  else { emit("screen_locked") }
  guard AppAccess.allowed(.chatGPT) else { emit("permission_required") }
  let apps = NSRunningApplication.runningApplications(withBundleIdentifier: AccessTarget.chatGPT.rawValue)
  guard !apps.isEmpty else { emit("no_app") }
  guard apps.count == 1, let app = apps.first else { emit("unavailable") }
  let ax = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(ax, 0.35)
  // A separate ChatGPT private window may be in front of the Codex window.
  // Select only a sidebar whose mode switch explicitly identifies Codex.
  guard let windows = attr(ax, "AXWindows") as? [Element], !windows.isEmpty else {
    emit("no_window")
  }
  let modes: Set<String> = ["切换模式，当前模式：Codex", "Switch mode, current mode: Codex"]
  var nav = [Element]()
  for window in windows.prefix(12) where attr(window, "AXMinimized") as? Bool != true {
    let panes = find(window, depth: 18, through: ["AXGroup", "AXWebArea", "AXScrollArea"]) {
      subrole($0) == "AXLandmarkComplementary"
    }
    let sidebars = panes.flatMap { find($0, depth: 8) { subrole($0) == "AXLandmarkNavigation" } }
    nav = sidebars.filter { sidebar in
      find(sidebar, depth: 2) {
        role($0) == "AXPopUpButton"
          && (modes.contains(string($0, "AXTitle")) || modes.contains(string($0, "AXDescription")))
      }.count == 1
    }
    if !nav.isEmpty { break }
  }
  let sections = nav.flatMap {
    find($0, depth: 5) { node in
      role(node) == "AXHeading" && ["项目", "Projects"].contains(string(node, "AXTitle"))
    }
  }
  guard sections.count == 1, let heading = sections.first,
    let section = attr(heading, "AXParent") as! Element?
  else { emit("no_sidebar") }
  let lists = find(section, depth: 4) { role($0) == "AXList" }
  guard lists.count == 1, let list = lists.first else { emit("no_projects") }
  let rows = children(list)
  guard !rows.isEmpty else { emit("no_projects") }
  var partial = windows.count > 1 || rows.count > 80
  var names = [String]()
  var inspected = 0
  for row in rows.prefix(80) {
    let groups = find(row, depth: 4) { role($0) == "AXList" }
    guard groups.count == 1, let threads = groups.first else {
      partial = true
      continue
    }
    inspected += 1
    guard working(threads) else { continue }
    let buttons = find(row, depth: 2) {
      role($0) == "AXButton" && attr($0, "AXExpanded") as? Bool == true
    }
    guard buttons.count == 1, let button = buttons.first else {
      partial = true
      continue
    }
    let name = string(button, "AXTitle").trimmingCharacters(in: .whitespacesAndNewlines)
    let title = string(threads, "AXTitle")
    guard !name.isEmpty, name.utf16.count <= 64, !name.contains("/"), !name.contains("\\"),
      ["\(name) 中的聊天", "Chats in \(name)", "Threads in \(name)", name].contains(title)
    else {
      partial = true
      continue
    }
    names.append(name)
  }
  guard inspected > 0 else { emit("projects_collapsed") }
  emit("visible", names, partial: partial)
}

@main
enum ProjectStatusMain {
  static func main() { inspect() }
}
