// All names, deadlines and chat lines below are fictional. No desktop access.
import AppKit
import SwiftUI

private func color(_ hex: Int) -> Color {
  Color(
    .sRGB, red: Double((hex >> 16) & 255) / 255, green: Double((hex >> 8) & 255) / 255,
    blue: Double(hex & 255) / 255)
}
private let forest = color(0x0c413c)
private let mint = color(0x9cf3bf)
private let paper = color(0xf1f6f2)
private let jade = color(0x0e7258)
private let ink = color(0x16362e)
private let secondary = color(0x536c64)

private struct Mark: View {
  let unit: CGFloat
  var body: some View {
    ZStack {
      RoundedRectangle(cornerRadius: unit * 0.30).fill(mint)
      Path { p in
        p.addRoundedRect(
          in: CGRect(x: unit * 0.18, y: unit * 0.20, width: unit * 0.64, height: unit * 0.49),
          cornerSize: CGSize(width: unit * 0.11, height: unit * 0.11))
        p.move(to: CGPoint(x: unit * 0.32, y: unit * 0.65))
        p.addLine(to: CGPoint(x: unit * 0.32, y: unit * 0.82))
        p.addLine(to: CGPoint(x: unit * 0.53, y: unit * 0.65))
      }.fill(forest)
      Path { p in
        p.move(to: CGPoint(x: unit * 0.36, y: unit * 0.44))
        p.addLine(to: CGPoint(x: unit * 0.46, y: unit * 0.54))
        p.addLine(to: CGPoint(x: unit * 0.64, y: unit * 0.35))
      }.stroke(mint, style: StrokeStyle(lineWidth: unit * 0.06, lineCap: .round, lineJoin: .round))
    }.frame(width: unit, height: unit)
  }
}

private struct Story: View {
  let en: Bool
  let frame: Int
  var scene: Int { frame / 54 }
  var time: Int { frame % 54 }
  func tx(_ cn: String, _ eg: String) -> String { en ? eg : cn }
  var heading: String {
    [
      tx("把预览变成\n一条待办", "From preview\nto task"),
      tx("在微信里\n接着聊", "Keep chatting\nin WeChat"),
      tx("让 Dot 的回复\n也来微信", "Get Dot replies\non your phone"),
      tx("到点提醒\n做完就勾掉", "A nudge before\nthe deadline"),
    ][scene]
  }
  var note: String {
    [
      tx(
        "只读指定会话的新预览。\nDot 提取事项、截止时间和来源。",
        "Read a new preview from a chosen chat. Dot picks out the task, deadline and source."),
      tx(
        "在本人 ClawBot 私聊里追问。\n同一话题可沿用最近 8 轮问答。",
        "Ask a follow-up in your private ClawBot chat. Dot can use up to eight recent turns."),
      tx(
        "单独开启私聊同步。\n敏感内容只提示回 ChatGPT 查看。",
        "Opt in to private reply sync. For sensitive updates, get a cue to check ChatGPT."),
      tx(
        "有明确截止时间时，默认提前\n30 分钟提醒。用完整标题标记完成。",
        "By default, get a reminder 30 minutes before a clear deadline. Use the exact title to close the task."
      ),
    ][scene]
  }
  func show(_ at: Int) -> Double {
    let p = max(0, min(1, Double(time - at) / 4.0))
    return 1 - pow(1 - p, 3)
  }
  func step<V: View>(_ at: Int, @ViewBuilder view: () -> V) -> some View {
    let p = show(at)
    return view().opacity(p).offset(y: 13 * (1 - p))
  }
  func bubble(_ content: String, owner: Bool = false, mono: Bool = false) -> some View {
    HStack(spacing: 0) {
      if owner { Spacer(minLength: 0) }
      Text(content)
        .font(.system(size: mono ? 19 : 21, weight: .medium, design: mono ? .monospaced : .default))
        .foregroundStyle(ink).lineSpacing(4)
        .padding(.horizontal, 20).padding(.vertical, 15)
        .background(owner ? mint : Color.white, in: RoundedRectangle(cornerRadius: 19))
        .fixedSize(horizontal: false, vertical: true)
      if !owner { Spacer(minLength: 0) }
    }
  }
  func channel(_ title: String, _ stamp: String) -> some View {
    HStack(spacing: 10) {
      Circle().fill(jade).frame(width: 9, height: 9)
      Text(title).font(.system(size: 18, weight: .bold))
      Spacer()
      Text(stamp).font(.system(size: 17, weight: .medium, design: .monospaced))
    }.foregroundStyle(secondary)
  }
  func ticket(_ label: String, _ title: String, _ foot: String, done: Bool = false) -> some View {
    HStack(alignment: .top, spacing: 16) {
      ZStack {
        Circle().fill(done ? jade : color(0xe2f6eb)).frame(width: 40, height: 40)
        if done {
          Path { p in
            p.move(to: CGPoint(x: 11, y: 20))
            p.addLine(to: CGPoint(x: 17, y: 26))
            p.addLine(to: CGPoint(x: 29, y: 13))
          }
          .stroke(
            Color.white, style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round)
          ).frame(width: 40, height: 40)
        } else {
          Circle().stroke(jade, lineWidth: 2.6).frame(width: 22, height: 22)
          Path { p in
            p.move(to: CGPoint(x: 20, y: 13))
            p.addLine(to: CGPoint(x: 20, y: 20))
            p.addLine(to: CGPoint(x: 25, y: 23))
          }
          .stroke(jade, style: StrokeStyle(lineWidth: 2.6, lineCap: .round, lineJoin: .round))
          .frame(width: 40, height: 40)
        }
      }
      VStack(alignment: .leading, spacing: 7) {
        Text(label).font(.system(size: 17, weight: .semibold)).foregroundStyle(jade)
        Text(title).font(.system(size: 24, weight: .semibold)).foregroundStyle(ink).strikethrough(
          done)
        if !foot.isEmpty {
          Text(foot).font(.system(size: 18, weight: .medium)).foregroundStyle(secondary)
            .lineSpacing(4)
        }
      }
      Spacer(minLength: 0)
    }.padding(22).background(.white, in: RoundedRectangle(cornerRadius: 20))
  }
  var card: some View {
    VStack(alignment: .leading, spacing: 18) {
      HStack(spacing: 12) {
        HStack(spacing: 6) {
          ForEach(0..<3) { _ in Circle().fill(color(0xb8cfc4)).frame(width: 10, height: 10) }
        }
        Spacer()
        Text(tx("周末读书会", "Weekend book club")).font(.system(size: 20, weight: .semibold))
          .foregroundStyle(ink)
        Spacer()
        Text(["14:00", "14:05", "14:10", "15:30"][scene]).monospacedDigit().font(
          .system(size: 16, weight: .medium)
        ).foregroundStyle(secondary)
      }
      Rectangle().fill(color(0xd9e6de)).frame(height: 1)
      let task = tx("发送读书会海报", "Send the book club poster")
      let bot = tx("ClawBot  ·  本人私聊", "ClawBot  ·  Private chat")
      switch scene {
      case 0:
        channel(tx("微信会话预览", "WeChat preview"), "14:00")
        bubble(tx("今天 16:00 前，请把读书会海报发来。", "Please send the book club poster by 16:00 today."))
        step(9) {
          HStack(spacing: 10) {
            Capsule().fill(color(0xc9dfd2)).frame(height: 2)
            Text(tx("Dot 提取待办", "Dot identifies a task")).font(.system(size: 17, weight: .semibold))
              .foregroundStyle(jade)
            Capsule().fill(color(0xc9dfd2)).frame(height: 2)
          }.padding(.vertical, 4)
        }
        step(17) { channel(bot, "14:01") }
        step(20) {
          ticket(
            tx("待办建议", "Suggested task"), task,
            tx(
              "15:30 提醒     ·     16:00 截止\n来源   周末读书会",
              "Remind at 15:30     ·     Due at 16:00\nFrom   Weekend book club"))
        }
      case 1:
        channel(bot, "14:05")
        bubble(tx("帮我给读书会海报想个标题。", "Can you write a title for the book club poster?"), owner: true)
        step(10) { bubble(tx("把星期六，翻到下一页。", "Turn the page on Saturday.")) }
        step(20) { bubble(tx("再短一点。", "Shorter, please."), owner: true) }
        step(29) { bubble(tx("周六，开卷。", "Saturday Reads.")) }
      case 2:
        channel(tx("ChatGPT  ·  Dot 私聊", "ChatGPT  ·  Private Dot chat"), "14:10")
        bubble(tx("海报文案已整理好，记得加上活动地点。", "The poster copy is ready. Remember to add the venue."))
        step(9) {
          HStack(spacing: 10) {
            Capsule().fill(color(0xc9dfd2)).frame(height: 2)
            Text(tx("同步至本人微信", "Sync to WeChat")).font(
              .system(size: 17, weight: .semibold)
            ).foregroundStyle(jade)
            Capsule().fill(color(0xc9dfd2)).frame(height: 2)
          }.padding(.vertical, 4)
        }
        step(16) { channel(bot, "14:10") }
        step(20) {
          bubble(
            tx(
              "Dot 回复 · 海报文案已整理好，记得加上活动地点。",
              "Dot reply · The poster copy is ready. Remember to add the venue."))
        }
      default:
        channel(bot, "15:30")
        ticket(tx("到时提醒", "Reminder"), task, tx("今天 16:00 截止", "Due today at 16:00"))
        step(14) { bubble("/done " + task, owner: true, mono: true) }
        step(24) { ticket(tx("已完成", "Completed"), task, "", done: true) }
      }
      Spacer(minLength: 0)
    }.padding(.horizontal, 32).padding(.vertical, 27)
      .frame(width: 620, height: 530, alignment: .topLeading)
      .background(paper, in: RoundedRectangle(cornerRadius: 31, style: .continuous))
  }
  var body: some View {
    HStack(spacing: 36) {
      VStack(alignment: .leading, spacing: 0) {
        HStack(spacing: 13) {
          Mark(unit: 45)
          Text(tx("拾事 Shishi", "Shishi 拾事")).font(
            .system(size: en ? 23 : 26, weight: .semibold)
          ).foregroundStyle(Color.white)
        }
        Spacer()
        Text(String(format: "0%d   /   04", scene + 1))
          .font(.system(size: 18, weight: .semibold, design: .monospaced)).foregroundStyle(mint)
        Text(heading).font(.system(size: en ? 49 : 53, weight: .bold)).lineSpacing(5)
          .foregroundStyle(Color.white)
          .fixedSize(horizontal: false, vertical: true).padding(.top, 16)
        Text(note).font(.system(size: en ? 21 : 22, weight: .regular))
          .foregroundStyle(color(0xcce3da)).lineSpacing(7).frame(
            width: 394, height: 120, alignment: .topLeading
          ).padding(.top, 22)
        Spacer()
        HStack(spacing: 8) {
          ForEach(0..<4) { i in
            ZStack(alignment: .leading) {
              Capsule().fill(color(0x39655e)).frame(width: 78, height: 5)
              Capsule().fill(mint).frame(
                width: i < scene ? 78 : i == scene ? (78 * CGFloat(time + 1) / 54) : 0, height: 5)
            }
          }
        }
        Text(tx("模拟对话   ·   时间已快进", "SIMULATED CHAT   /   TIME COMPRESSED"))
          .font(.system(size: en ? 14 : 16, weight: .medium)).tracking(1).foregroundStyle(
            color(0xb4d8cc)
          ).padding(.top, 18)
      }.frame(width: 394, height: 520, alignment: .leading)
      card
    }.frame(width: 1152, height: 648).background(forest)
  }
}

// An evergreen link preview with the same fictional example as the public demo.
private struct ShareCard: View {
  var body: some View {
    ZStack {
      RadialGradient(
        colors: [color(0x164f44), color(0x09211e), color(0x050b0b)],
        center: UnitPoint(x: 0.85, y: 0.64), startRadius: 30, endRadius: 930)
      Canvas { ctx, _ in
        for i in 0..<32 {
          let d = CGFloat(i)
          var wave = Path()
          wave.move(to: CGPoint(x: 0, y: 750 + d))
          wave.addCurve(
            to: CGPoint(x: 1210, y: 62 + 13 * d),
            control1: CGPoint(x: 720, y: 210 + d * 20),
            control2: CGPoint(x: 900, y: 895 - d * 7))
          ctx.stroke(wave, with: .color(mint.opacity(0.14)), lineWidth: 1)
        }
      }
      HStack {
        VStack(alignment: .leading, spacing: 0) {
          HStack(spacing: 14) {
            Mark(unit: 58)
            Text("拾事").font(.system(size: 36, weight: .bold))
            Text("Shishi").font(.system(size: 32, weight: .semibold)).foregroundStyle(mint)
          }
          Spacer()
          VStack(alignment: .leading, spacing: 6) {
            Text("消息再多，")
            Text("重要的事别忘了。").foregroundStyle(mint)
          }.font(.system(size: 67, weight: .bold)).fixedSize()
          Spacer()
          Text("微信和 QQ 邮箱里的待办，私聊提醒你。")
            .font(.system(size: 25, weight: .medium)).foregroundStyle(color(0xc3d9d1))
        }.frame(height: 446)
        Spacer()
        VStack(alignment: .leading, spacing: 0) {
          VStack(alignment: .leading, spacing: 15) {
            HStack {
              Text("周末读书会").fontWeight(.semibold)
              Spacer()
              Text("14:18").monospacedDigit()
            }.font(.system(size: 19)).foregroundStyle(secondary)
            Text("今天四点前发一下海报吧。").font(.system(size: 27, weight: .medium))
          }
          .foregroundStyle(ink).padding(28).frame(width: 387)
          .background(paper, in: RoundedRectangle(cornerRadius: 28))
          HStack(spacing: 14) {
            VStack(spacing: 7) {
              ForEach(0..<3) { _ in Circle().fill(mint).frame(width: 5, height: 5) }
            }
            Text("Dot 提取待办").font(.system(size: 18, weight: .medium)).foregroundStyle(mint)
          }.padding(.leading, 56).frame(height: 79)
          VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 10) {
              Mark(unit: 30)
              Text("拾事 · 到时提醒").fontWeight(.semibold)
              Spacer()
              Text("15:30").monospacedDigit()
            }.font(.system(size: 20)).foregroundStyle(color(0x255649))
            Text("发送读书会海报").font(.system(size: 32, weight: .bold))
            Text("今天 16:00 截止").font(.system(size: 21, weight: .medium)).foregroundStyle(jade)
          }
          .foregroundStyle(ink).padding(28).frame(width: 386)
          .background(color(0xbcf7da), in: RoundedRectangle(cornerRadius: 28))
          .padding(.leading, 50)
        }
      }.padding(.horizontal, 80).foregroundStyle(.white)
    }.frame(width: 1200, height: 630)
  }
}

@main enum Render {
  @MainActor static func main() throws {
    let dir = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
    let en = CommandLine.arguments[2] == "en"
    let app = NSApplication.shared
    app.setActivationPolicy(.prohibited)
    try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    if CommandLine.arguments[2] == "share" {
      let renderer = ImageRenderer(content: ShareCard().environment(\.colorScheme, .light))
      renderer.scale = 1
      guard let image = renderer.cgImage,
        let data = NSBitmapImageRep(cgImage: image).representation(
          using: .jpeg, properties: [.compressionFactor: 0.95])
      else { throw CocoaError(.fileWriteUnknown) }
      try data.write(to: dir.appendingPathComponent("share.jpg"))
      return
    }
    for i in 0..<216 {
      try autoreleasepool {
        let renderer = ImageRenderer(
          content: Story(en: en, frame: i).environment(\.colorScheme, .light))
        renderer.scale = 1
        guard let image = renderer.cgImage,
          let data = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
        else { throw CocoaError(.fileWriteUnknown) }
        try data.write(to: dir.appendingPathComponent(String(format: "%03d.png", i)))
      }
    }
  }
}
