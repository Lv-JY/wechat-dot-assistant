import ApplicationServices
import Darwin
import Foundation

// Bundle identifiers verified by the readers. The permission UI has no arbitrary target input.
enum AccessTarget: String, CaseIterable, Identifiable {
  case wechat = "com.tencent.xinWeChat"
  case chatGPT = "com.openai.codex"

  var id: String { rawValue }
  var name: String { self == .wechat ? "微信" : "ChatGPT" }
}

enum AppAccess {
  static var supportsAppSelection: Bool {
    if #available(macOS 27.3, *) { return true }
    return false
  }

  // The release runner also builds with older SDKs. Resolve the public HIServices
  // constant at runtime, never hard-code its value. Cache only the constant.
  static let targetKey: String? = {
    guard supportsAppSelection, let image = dlopen(nil, RTLD_LAZY) else { return nil }
    defer { dlclose(image) }
    guard let address = dlsym(image, "kAXTrustedCheckOptionTargetBundleIdentifier") else {
      return nil
    }
    return address.assumingMemoryBound(to: Unmanaged<CFString>.self)
      .pointee.takeUnretainedValue() as String
  }()

  // A generic positive check may cover a different app on macOS 27.3+.
  // Readers never ask for access, modify permissions or cache a trust result.
  static func allowed(_ target: AccessTarget) -> Bool {
    if !supportsAppSelection { return AXIsProcessTrusted() }
    guard let key = targetKey else { return false }
    return AXIsProcessTrustedWithOptions([key: target.rawValue] as CFDictionary)
  }
}
