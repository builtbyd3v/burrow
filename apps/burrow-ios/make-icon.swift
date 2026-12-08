// Renders a 1024x1024 full-bleed iOS AppIcon PNG matching apps/burrow-macos/make-icon.swift.
import AppKit

let out = CommandLine.arguments[1]
let px: CGFloat = 1024
let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: Int(px),
    pixelsHigh: Int(px),
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
)!

NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
let rect = NSRect(x: 0, y: 0, width: px, height: px)
NSGradient(
    starting: NSColor(srgbRed: 0.16, green: 0.42, blue: 0.86, alpha: 1),
    ending: NSColor(srgbRed: 0.05, green: 0.10, blue: 0.24, alpha: 1)
)!.draw(in: rect, angle: -90)

let cfg = NSImage.SymbolConfiguration(pointSize: px * 0.48, weight: .semibold)
    .applying(.init(paletteColors: [.white]))
if let sym = NSImage(systemSymbolName: "server.rack", accessibilityDescription: nil)?
    .withSymbolConfiguration(cfg) {
    let s = sym.size
    sym.draw(in: NSRect(x: (px - s.width) / 2, y: (px - s.height) / 2, width: s.width, height: s.height))
}
NSGraphicsContext.current = nil

try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
