import AppKit
import CoreImage
// Encode the one-time pairing value locally. Never write it to disk.
import Foundation

let payload = FileHandle.standardInput.readDataToEndOfFile()
guard !payload.isEmpty, payload.count < 4096, let qr = CIFilter(name: "CIQRCodeGenerator") else {
  exit(1)
}
qr.setValue(payload, forKey: "inputMessage")
qr.setValue("M", forKey: "inputCorrectionLevel")
guard let code = qr.outputImage else { exit(1) }
let scaled = code.transformed(by: CGAffineTransform(scaleX: 9, y: 9))
guard let color = CGColorSpace(name: CGColorSpace.sRGB),
  let data = CIContext().pngRepresentation(of: scaled, format: .RGBA8, colorSpace: color)
else { exit(1) }
FileHandle.standardOutput.write(data)
