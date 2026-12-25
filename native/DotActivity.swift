import AppKit
import ApplicationServices
import Foundation

// Default mode reads only structure and sender. The optional second pass
// needs an anchored new incoming ID. Never inspect the composer or history.
private typealias Element = AXUIElement

private func attr(_ element: Element, _ key: String) -> AnyObject? {
  var value: CFTypeRef?
  guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else {
    return nil
  }
  return value
}
private func string(_ e: Element, _ key: String) -> String { attr(e, key) as? String ?? "" }
private func role(_ e: Element) -> String { string(e, "AXRole") }
private func sub(_ e: Element) -> String { string(e, "AXSubrole") }
private func css(_ e: Element, _ name: String) -> Bool {
  (attr(e, "AXDOMClassList") as? [String])?.contains(name) == true
}
private func children(_ e: Element) -> [Element] { attr(e, "AXChildren") as? [Element] ?? [] }
private func marker(_ e: Element) -> Int? {
  guard let value = Int(string(e, "ChromeAXNodeId")), value > 0 else { return nil }
  return value
}
private func emit(_ state: String, _ fields: [String: Any] = [:]) -> Never {
  var data = fields
  data["state"] = state
  if let result = try? JSONSerialization.data(withJSONObject: data) {
    FileHandle.standardOutput.write(result)
  }
  exit(0)
}

private func find(_ root: Element, insideDot: Bool = false, _ matches: (Element) -> Bool)
  -> [Element]
{
  var queue = [root]
  var result = [Element]()
  var index = 0
  while index < queue.count && index < 145 {
    let node = queue[index]
    index += 1
    if matches(node) {
      result.append(node)
      continue
    }
    if index > 1 && (sub(node) == "AXLandmarkNavigation" || sub(node) == "AXLandmarkComplementary")
    {
      continue
    }
    let type = sub(node)
    if [
      "AXApplicationLog", "AXDocumentArticle",
      "AXApplicationDialog",
    ].contains(type) {
      continue
    }
    if !insideDot && type == "AXLandmarkMain" { continue }
    if ["AXWindow", "AXScrollArea", "AXWebArea", "AXGroup", "AXToolbar"].contains(role(node))
      && !css(node, "message-list") && !css(node, "conversation-footer")
    {
      queue += children(node).prefix(30)
    }
  }
  return index == queue.count ? result : []
}

private func rect(_ e: Element) -> CGRect? {
  guard let p = attr(e, "AXPosition"), let s = attr(e, "AXSize"),
    CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID()
  else { return nil }
  var pos = CGPoint.zero
  var size = CGSize.zero
  guard AXValueGetValue(p as! AXValue, .cgPoint, &pos),
    AXValueGetValue(s as! AXValue, .cgSize, &size),
    size.width > 0, size.height > 0
  else { return nil }
  return CGRect(origin: pos, size: size)
}

// Only the dedicated, single Dot button in the fixed navigation header can
// qualify. Never visit Recents, folders, search results or conversation titles.
private func dedicatedButton(_ window: Element, alias: String) -> (String, Int)? {
  guard sub(window) == "AXStandardWindow", attr(window, "AXMinimized") as? Bool != true else {
    return nil
  }
  let areas = find(window) { role($0) == "AXWebArea" }
  guard areas.count == 1 else { return nil }
  let panes = find(areas[0]) { sub($0) == "AXLandmarkComplementary" }
  guard panes.count == 1 else { return nil }
  let nav = find(panes[0]) { sub($0) == "AXLandmarkNavigation" }
  guard nav.count == 1, let group = children(nav[0]).first, role(group) == "AXGroup" else {
    return nil
  }
  let controls = children(group)
  guard let mode = controls.first, role(mode) == "AXPopUpButton",
    ["切换模式，当前模式：ChatGPT", "Switch mode, current mode: ChatGPT"].contains(string(mode, "AXTitle"))
  else { return nil }
  let lists = controls.filter { role($0) == "AXList" }
  guard lists.count == 1 else { return nil }
  let slots = children(lists[0])
  guard slots.count == 1, role(slots[0]) == "AXGroup" else { return nil }
  let buttons = children(slots[0])
  guard buttons.count == 1, role(buttons[0]) == "AXButton", css(buttons[0], "sidebar-item"),
    let key = marker(buttons[0])
  else { return nil }
  var range: CFTypeRef?
  var text: CFTypeRef?
  guard
    AXUIElementCopyParameterizedAttributeValue(
      areas[0], "AXTextMarkerRangeForUIElement" as CFString, buttons[0], &range) == .success,
    let range = range,
    AXUIElementCopyParameterizedAttributeValue(
      areas[0], "AXStringForTextMarkerRange" as CFString, range, &text) == .success,
    let label = text as? String
  else { return nil }
  let sid = "\(CFHash(window)).\(key)"
  if label == alias { return (sid, 0) }
  let prefix = alias + "未读消息："
  guard label.hasPrefix(prefix), label.hasSuffix(" 条"),
    let count = Int(label.dropFirst(prefix.count).dropLast(2)), (1...999).contains(count)
  else { return nil }
  return (sid, count)
}

private func candidate(_ window: Element, alias: String) -> (Element, Element, Element)? {
  guard sub(window) == "AXStandardWindow", attr(window, "AXMinimized") as? Bool != true else {
    return nil
  }
  let banners = find(window) { sub($0) == "AXLandmarkBanner" }
  guard banners.count == 1 else { return nil }
  // Never examine the contents of a normal chat, a group or an unrelated thread.
  let controls = find(banners[0]) {
    sub($0) == "AXApplicationGroup"
      && ["dot 控件", "dot controls"].contains(string($0, "AXTitle").lowercased())
  }
  guard controls.count == 1 else { return nil }
  let mains = find(window) { sub($0) == "AXLandmarkMain" }
  guard mains.count == 1 else { return nil }
  let profile = find(mains[0], insideDot: true) {
    role($0) == "AXButton"
      && [
        "打开 \(alias) 的个人资料", "Open \(alias)’s profile", "Open \(alias)'s profile",
        "Open profile for \(alias)",
      ].contains(string($0, "AXTitle"))
  }
  guard profile.count == 1 else { return nil }
  let lists = find(mains[0], insideDot: true) { css($0, "message-list") }
  guard lists.count == 1 else { return nil }
  return (controls[0], profile[0], lists[0])
}

private struct RequestedReply: Decodable {
  let session: String
  let anchor: Int
  let id: Int
}

// Never ask for a text range on an article, conversation or window. Only
// the verified Dot's individual message body is eligible. Ignore controls,
// quoted user replies and embedded tools rather than traversing their text.
private func replyBody(_ row: Element, window: Element) -> String? {
  let areas = find(window) { role($0) == "AXWebArea" }
  guard areas.count == 1 else { return nil }
  var queue = children(row)
  var i = 0
  var bodies = [Element]()
  while i < queue.count && i < 96 {
    let e = queue[i]
    i += 1
    if css(e, "self") || css(e, "quoted-message") || css(e, "message-quote")
      || css(e, "tool-call") || css(e, "reply-preview") || css(e, "message-reply")
      || ["AXDocumentArticle", "AXApplicationDialog", "AXApplicationLog"].contains(sub(e))
    {
      continue
    }
    if !["AXGroup", "AXScrollArea"].contains(role(e)) { continue }
    if css(e, "message-bubble") || css(e, "message-markdown") || css(e, "markdown") {
      bodies.append(e)
      continue
    }
    queue += children(e).prefix(24)
  }
  guard i == queue.count, bodies.count == 1, let body = bodies.first,
    attr(body, "AXBusy") as? Bool != true
  else { return nil }
  func textOf(_ element: Element) -> String? {
    var range: CFTypeRef?
    var text: CFTypeRef?
    guard
      AXUIElementCopyParameterizedAttributeValue(
        areas[0], "AXTextMarkerRangeForUIElement" as CFString, element, &range) == .success,
      let range,
      AXUIElementCopyParameterizedAttributeValue(
        areas[0], "AXStringForTextMarkerRange" as CFString, range, &text) == .success,
      let raw = text as? String
    else { return nil }
    return raw.trimmingCharacters(in: .whitespacesAndNewlines)
  }
  guard var result = textOf(body) else { return nil }
  guard !result.isEmpty, result.utf16.count <= 24000 else { return nil }
  // Chromium can flatten paragraphs when the range spans several blocks.
  // Restore boundaries only when doing so preserves all non-whitespace text.
  let blocks = children(body)
  if (2...48).contains(blocks.count), blocks.allSatisfy({ css($0, "markdown-prose-text") }) {
    let parts = blocks.compactMap(textOf)
    let joined = parts.joined(separator: "\n")
    if parts.count == blocks.count,
      joined.filter({ !$0.isWhitespace }) == result.filter({ !$0.isWhitespace })
    {
      result = joined
    }
  }
  // Text ranges can omit the target of a named hyperlink. Do not open it.
  var links = [body]
  var j = 0
  while j < links.count && j < 360 {
    let node = links[j]
    j += 1
    if role(node) == "AXLink" {
      if let url = attr(node, "AXURL") as? URL, ["https", "http"].contains(url.scheme),
        !result.contains(url.absoluteString)
      {
        result += "\n" + url.absoluteString
      }
    } else if ["AXGroup", "AXHeading", "AXList", "AXRow", "AXCell"].contains(role(node)) {
      links += children(node).prefix(32)
    }
  }
  return result.utf16.count <= 24000 ? result : nil
}

private func run() {
  guard let alias = readLine(), !alias.isEmpty, alias.count <= 18,
    alias.unicodeScalars.allSatisfy({ CharacterSet.letters.contains($0) })
  else { emit("unavailable") }
  guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
    session["CGSSessionScreenIsLocked"] as? Bool != true,
    session["kCGSessionOnConsoleKey"] as? Bool != false
  else { emit("screen_locked") }
  guard AppAccess.allowed(.chatGPT) else { emit("permission_required") }
  let apps = NSRunningApplication.runningApplications(withBundleIdentifier: AccessTarget.chatGPT.rawValue)
  guard apps.count == 1, let app = apps.first else { emit("unavailable") }
  let root = AXUIElementCreateApplication(app.processIdentifier)
  AXUIElementSetMessagingTimeout(root, 0.25)
  let windows = attr(root, "AXWindows") as? [Element] ?? []
  guard windows.count <= 12 else { emit("ambiguous") }
  let candidates = windows.compactMap { w in candidate(w, alias: alias).map { (w, $0) } }
  let pins = windows.compactMap { w in dedicatedButton(w, alias: alias).map { (w, $0) } }
  var meta = [String: Any]()
  if pins.count == 1, let pin = pins.first, candidates.isEmpty || CFEqual(pin.0, candidates[0].0) {
    meta["pin"] = "\(app.processIdentifier).\(pin.1.0)"
    meta["unread"] = pin.1.1
  }
  guard candidates.count == 1 else {
    if candidates.isEmpty && !meta.isEmpty { emit("badge", meta) }
    emit(candidates.isEmpty ? "no_private_window" : "ambiguous")
  }
  let (control, header, list) = candidates[0].1
  guard let stream = marker(list), let parent = attr(list, "AXParent") as! Element?,
    css(parent, "messages-scroll"), let viewport = rect(parent), let listRect = rect(list),
    listRect.maxY <= viewport.maxY + 4
  else { emit("not_at_end") }
  let nodes = children(list).filter { sub($0) == "AXDocumentArticle" }
  guard let tail = nodes.last, let box = rect(tail), viewport.intersects(box),
    box.maxY <= viewport.maxY + 4
  else { emit("not_at_end") }
  var ids = [Int]()
  var incoming = [Int]()
  for node in nodes.suffix(16) {
    guard css(node, "message-row"), let key = marker(node) else { emit("unrecognized") }
    ids.append(key)
    if css(node, "self") { continue }
    guard string(node, "AXTitle") == alias else { emit("unrecognized") }
    incoming.append(key)
  }
  guard marker(list) == stream, role(header) == "AXButton", sub(control) == "AXApplicationGroup",
    Set(ids).count == ids.count
  else { emit("unrecognized") }
  let sessionID = "\(app.processIdentifier).\(CFHash(candidates[0].0)).\(stream)"
  meta["session"] = sessionID
  meta["ids"] = ids
  meta["incoming"] = incoming
  if Array(CommandLine.arguments.dropFirst()) == ["--new-reply"],
    let input = readLine(), input.utf8.count <= 240,
    let request = try? JSONDecoder().decode(RequestedReply.self, from: Data(input.utf8)),
    request.session == sessionID, request.id > request.anchor, incoming.contains(request.id),
    let anchor = ids.firstIndex(of: request.anchor),
    let index = ids.firstIndex(of: request.id), index > anchor
  {
    let row = Array(nodes.suffix(16))[index]
    let window = candidates[0].0
    if marker(row) == request.id, !css(row, "self"), string(row, "AXTitle") == alias,
      let body = replyBody(row, window: window),
      marker(row) == request.id, marker(list) == stream, !css(row, "self"),
      string(row, "AXTitle") == alias,
      let (_, _, verifiedList) = candidate(window, alias: alias), CFEqual(verifiedList, list),
      let last = CGSessionCopyCurrentDictionary() as? [String: Any],
      last["CGSSessionScreenIsLocked"] as? Bool != true,
      last["kCGSessionOnConsoleKey"] as? Bool != false
    {
      meta["reply"] = ["id": request.id, "body": body]
    }
  }
  emit("visible", meta)
}
@main
enum DotActivityMain {
  static func main() { run() }
}
