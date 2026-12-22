import AppKit
import Foundation

// Render the original two-bubble/check icon at every macOS icon size.
let directory = URL(fileURLWithPath: CommandLine.arguments[1])
for points in [16, 32, 128, 256, 512] {
  for scale in [1, 2] {
    let size = points * scale
    let bitmap = NSBitmapImageRep(
      bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8,
      samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB,
      bytesPerRow: 0, bitsPerPixel: 0)!
    let ctx = NSGraphicsContext(bitmapImageRep: bitmap)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = ctx
    ctx.cgContext.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
    let tile = NSBezierPath(
      roundedRect: NSRect(x: 89, y: 89, width: 846, height: 846), xRadius: 196, yRadius: 196)
    NSGradient(
      starting: NSColor(srgbRed: 0.03, green: 0.33, blue: 0.29, alpha: 1),
      ending: NSColor(srgbRed: 0.15, green: 0.69, blue: 0.49, alpha: 1))!.draw(in: tile, angle: 65)
    let bubble = NSBezierPath(
      roundedRect: NSRect(x: 198, y: 376, width: 520, height: 381), xRadius: 138, yRadius: 138)
    let tail = NSBezierPath()
    tail.move(to: NSPoint(x: 290, y: 417))
    tail.line(to: NSPoint(x: 260, y: 291))
    tail.line(to: NSPoint(x: 433, y: 391))
    tail.close()
    NSColor.white.withAlphaComponent(0.50).setFill()
    bubble.fill()
    tail.fill()
    let front = NSBezierPath(
      roundedRect: NSRect(x: 316, y: 288, width: 510, height: 390), xRadius: 142, yRadius: 142)
    let second = NSBezierPath()
    second.move(to: NSPoint(x: 618, y: 305))
    second.line(to: NSPoint(x: 760, y: 204))
    second.line(to: NSPoint(x: 741, y: 380))
    second.close()
    NSColor.white.setFill()
    front.fill()
    second.fill()
    let tick = NSBezierPath()
    tick.move(to: NSPoint(x: 449, y: 481))
    tick.line(to: NSPoint(x: 533, y: 400))
    tick.line(to: NSPoint(x: 689, y: 557))
    tick.lineWidth = 55
    tick.lineCapStyle = .round
    tick.lineJoinStyle = .round
    NSColor(srgbRed: 0.03, green: 0.44, blue: 0.34, alpha: 1).setStroke()
    tick.stroke()
    NSGraphicsContext.restoreGraphicsState()
    let name = "icon_\(points)x\(points)" + (scale == 2 ? "@2x" : "") + ".png"
    try bitmap.representation(using: .png, properties: [:])!.write(
      to: directory.appendingPathComponent(name))
  }
}
