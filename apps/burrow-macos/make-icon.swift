// Renders AppIcon.iconset: Burrow 09C mark (#4f9fe8) on a #0a0a0a rounded square (macOS icon grid).
import AppKit

func burrowMarkPath(center: CGPoint, scale s: CGFloat) -> CGMutablePath {
    func pt(_ x: CGFloat, _ y: CGFloat) -> CGPoint {
        CGPoint(x: center.x + (x - 256.0) * s, y: center.y + (261.0 - y) * s)
    }
    let p = CGMutablePath()
    p.move(to: pt(70, 100.4))
    p.addLine(to: pt(348.4, 28.1))
    p.addCurve(to: pt(416, 80.3), control1: pt(382.6, 19.2), control2: pt(416, 45))
    p.addLine(to: pt(416, 161.3))
    p.addCurve(to: pt(396.7, 202.7), control1: pt(416, 177.3), control2: pt(408.9, 192.4))
    p.addLine(to: pt(389.3, 208.9))
    p.addCurve(to: pt(392.8, 219.2), control1: pt(385.3, 212.3), control2: pt(387.5, 218.9))
    p.addCurve(to: pt(448, 277.5), control1: pt(423.7, 220.8), control2: pt(448, 246.5))
    p.addLine(to: pt(448, 351.8))
    p.addCurve(to: pt(403.1, 409.8), control1: pt(448, 379.1), control2: pt(429.5, 403))
    p.addLine(to: pt(74, 495.4))
    p.addCurve(to: pt(64, 487.7), control1: pt(68.9, 496.7), control2: pt(64, 492.9))
    p.addLine(to: pt(64, 108.2))
    p.addCurve(to: pt(70, 100.4), control1: pt(64, 104.5), control2: pt(66.5, 101.4))
    p.closeSubpath()

    p.move(to: pt(163, 160.3))
    p.addLine(to: pt(295, 125.9))
    p.addCurve(to: pt(320, 145.3), control1: pt(307.6, 122.7), control2: pt(320, 132.2))
    p.addLine(to: pt(320, 170))
    p.addCurve(to: pt(305, 189.3), control1: pt(320, 179.1), control2: pt(313.8, 187))
    p.addLine(to: pt(165, 225.7))
    p.addCurve(to: pt(160, 221.9), control1: pt(162.5, 226.4), control2: pt(160, 224.5))
    p.addLine(to: pt(160, 164.1))
    p.addCurve(to: pt(163, 160.3), control1: pt(160, 162.3), control2: pt(161.2, 160.7))
    p.closeSubpath()

    p.move(to: pt(163, 322.3))
    p.addLine(to: pt(327, 279.6))
    p.addCurve(to: pt(352, 299), control1: pt(339.6, 276.3), control2: pt(352, 285.9))
    p.addLine(to: pt(352, 323.7))
    p.addCurve(to: pt(337, 343), control1: pt(352, 332.8), control2: pt(345.8, 340.7))
    p.addLine(to: pt(165, 387.7))
    p.addCurve(to: pt(160, 383.9), control1: pt(162.5, 388.4), control2: pt(160, 386.5))
    p.addLine(to: pt(160, 326.1))
    p.addCurve(to: pt(163, 322.3), control1: pt(160, 324.3), control2: pt(161.2, 322.7))
    p.closeSubpath()
    return p
}

let out = CommandLine.arguments[1]
try? FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
for (pt, scale) in [(16, 1), (16, 2), (32, 1), (32, 2), (128, 1), (128, 2), (256, 1), (256, 2), (512, 1), (512, 2)] {
    let px = CGFloat(pt * scale)
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: Int(px), pixelsHigh: Int(px), bitsPerSample: 8,
                               samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let gc = NSGraphicsContext(bitmapImageRep: rep)!
    NSGraphicsContext.current = gc
    let ctx = gc.cgContext
    ctx.setAllowsAntialiasing(true)
    ctx.setShouldAntialias(true)
    let inset = px * 100 / 1024, side = px - 2 * inset, radius = side * 0.225
    let tileRect = CGRect(x: inset, y: inset, width: side, height: side)
    let tile = CGPath(roundedRect: tileRect, cornerWidth: radius, cornerHeight: radius, transform: nil)
    ctx.addPath(tile)
    ctx.setFillColor(NSColor(srgbRed: 10 / 255, green: 10 / 255, blue: 10 / 255, alpha: 1).cgColor)
    ctx.fillPath()
    if px >= 32 {
        let rim = max(1, px * 2 / 1024)
        let rimRect = tileRect.insetBy(dx: rim / 2, dy: rim / 2)
        let rimPath = CGPath(roundedRect: rimRect, cornerWidth: max(0, radius - rim / 2), cornerHeight: max(0, radius - rim / 2), transform: nil)
        ctx.addPath(rimPath)
        ctx.setStrokeColor(NSColor(srgbRed: 36 / 255, green: 38 / 255, blue: 43 / 255, alpha: 1).cgColor)
        ctx.setLineWidth(rim)
        ctx.strokePath()
    }
    ctx.addPath(burrowMarkPath(center: CGPoint(x: px / 2, y: px / 2), scale: (side * 0.70) / 512.0))
    ctx.setFillColor(NSColor(srgbRed: 79 / 255, green: 159 / 255, blue: 232 / 255, alpha: 1).cgColor)
    ctx.fillPath(using: .evenOdd)
    NSGraphicsContext.current = nil
    let name = scale == 1 ? "icon_\(pt)x\(pt).png" : "icon_\(pt)x\(pt)@2x.png"
    try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: "\(out)/\(name)"))
}
