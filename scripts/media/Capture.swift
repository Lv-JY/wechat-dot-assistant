import AppKit
import Foundation
import SwiftUI

final class Retina: NSWindow { override var backingScaleFactor: CGFloat { 2 } }

// The DOCS_CAPTURE build does not compile the production snapshot loader.
// Render the real SwiftUI views in an offscreen NSWindow without screen recording.
@MainActor
func capturePanel<V: View>(_ view: V, width: CGFloat, height: CGFloat, file: URL) throws {
  let content =
    view
    .environment(\.locale, Locale(identifier: "zh_CN"))
    .environment(\.colorScheme, .light)
    .frame(width: width, height: height)
    .background(Color(red: 0.958, green: 0.967, blue: 0.963))
    .environment(\.displayScale, 2)
  let host = NSHostingView(rootView: content)
  let bounds = NSRect(x: 0, y: 0, width: width, height: height)
  let window = Retina(
    contentRect: bounds, styleMask: .borderless,
    backing: .buffered, defer: false)
  window.isReleasedWhenClosed = false
  window.appearance = NSAppearance(named: .aqua)
  window.contentView = host
  host.frame = bounds
  host.layoutSubtreeIfNeeded()
  window.displayIfNeeded()
  RunLoop.main.run(until: Date().addingTimeInterval(0.12))
  host.layoutSubtreeIfNeeded()
  guard
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: Int(width) * 2, pixelsHigh: Int(height) * 2,
      bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
      colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)
  else { throw CocoaError(.fileWriteUnknown) }
  bitmap.size = bounds.size
  host.cacheDisplay(in: bounds, to: bitmap)
  guard let png = bitmap.representation(using: .png, properties: [:]) else {
    throw CocoaError(.fileWriteUnknown)
  }
  try png.write(to: file)
  window.contentView = nil
  window.close()
}

@main
enum Capture {
  @MainActor static func main() throws {
    let output = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    app.appearance = NSAppearance(named: .aqua)
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    let sampleCheck = Calendar.current.date(bySettingHour: 14, minute: 0, second: 0, of: Date())!
    let control = LocalControl()
    control.data = Snapshot(values: [
      "mode": "allowlist", "updated": formatter.string(from: Date()), "tunnel": "ready",
      "subscription": ["active": true], "bot": ["state": "online", "hasContext": true],
      "reader": [
        "lastState": "ok", "ok": 1836, "frames": 1836, "changed": 25, "fresh": 3,
        "sensitive": 3, "placeholder": 4, "robot": 5, "excluded": 7, "markers": 0,
      ] as Fields,
      "out": ["queued": 1], "activeTasks": 1, "pending": 0, "analyzed": 12, "macVisible": 4,
      "chat": ["enabled": true, "replies": 2, "pending": 0] as Fields,
      "dotSync": ["enabled": true, "mode": "full", "total": 1, "queued": 0] as Fields,
      "personalChat": true, "projectLookup": true, "projectProgress": true,
      "mail": [
        "enabled": true, "state": "ready", "pending": 0, "fallbacks": 1,
        "lastSuccess": formatter.string(from: sampleCheck),
        "next": formatter.string(from: sampleCheck.addingTimeInterval(15 * 60)),
      ] as Fields,
      "relay": [
        "enabled": true, "received": 2, "opened": 2, "answered": 2,
        "submitted": 3, "unconfirmed": 0, "matchedCopies": 1,
      ] as Fields,
    ])
    try capturePanel(
      ControlPanel(control: control), width: 612, height: 730,
      file: output.appendingPathComponent("panel.png"))
    try capturePanel(
      FeatureSettings(control: control), width: 552, height: 830,
      file: output.appendingPathComponent("settings.png"))
    control.data.values["mail"] = nil
    control.data.values["reader"] = ["lastState": "ok", "ok": 84] as Fields
    control.data.values["activity"] = ["enabled": true, "state": "permission_required"] as Fields
    let example = PermissionChecks(route: .selectedApps, wechat: .allowed, chatGPT: .missing)
    try capturePanel(
      PermissionGuide(control: control, checks: example), width: 554, height: 594,
      file: output.appendingPathComponent("permissions.png"))
    if CommandLine.arguments.contains("--check-layouts") {
      try capturePanel(
        ControlPanel(control: control), width: 570, height: 620,
        file: output.appendingPathComponent("missing.png"))
      control.data.values["reader"] = ["lastState": "permission_required"] as Fields
      let legacy = PermissionChecks(route: .accessibility, wechat: .missing, chatGPT: .missing)
      try capturePanel(
        PermissionGuide(control: control, checks: legacy), width: 554, height: 594,
        file: output.appendingPathComponent("classic.png"))
    }
  }
}
