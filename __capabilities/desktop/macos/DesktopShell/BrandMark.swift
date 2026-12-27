import AppKit

/// Dayside Station's one-colour mark. A template image: macOS draws it black or white to suit the menu bar.
/// The shape is `__docs/assets/branding/android/ic_stat_dayside.svg`, 50 units across with its rays, y pointing down.
package enum BrandMark {
    package static func image(size: CGFloat = 18, attention: Bool = false, label: String? = nil) -> NSImage {
        let image = NSImage(size: NSSize(width: size, height: size), flipped: true) { rect in
            guard let context = NSGraphicsContext.current?.cgContext else { return false }
            context.scaleBy(x: rect.width / 51, y: rect.height / 51)
            context.translateBy(x: 25.5, y: 28)
            context.setFillColor(.black)
            context.saveGState()
            context.clip(to: CGRect(x: -60, y: -60, width: 120, height: 60))
            for step in 0..<8 {
                context.saveGState()
                context.rotate(by: (36.87 + 45 * CGFloat(step)) * .pi / 180)
                let ray = CGMutablePath()
                ray.move(to: CGPoint(x: 5, y: 0))
                ray.addLine(to: CGPoint(x: 15, y: 0))
                ray.addLine(to: CGPoint(x: 15, y: 20))
                ray.addArc(tangent1End: CGPoint(x: 5, y: 20), tangent2End: CGPoint(x: 5, y: 0), radius: 5)
                ray.closeSubpath()
                context.addPath(ray)
                context.fillPath()
                context.restoreGState()
            }
            ring(5, 15, in: context)
            context.restoreGState()
            context.saveGState()
            context.clip(to: CGRect(x: -60, y: 2.5, width: 120, height: 60))
            ring(10, 20, in: context)
            context.restoreGState()
            if attention {
                context.setBlendMode(.clear)
                context.fillEllipse(in: CGRect(x: 5, y: -30, width: 22, height: 22))
                context.setBlendMode(.normal)
                context.fillEllipse(in: CGRect(x: 8.5, y: -27, width: 16, height: 16))
            }
            return true
        }
        image.isTemplate = true
        image.accessibilityDescription = label
        return image
    }

    private static func ring(_ inner: CGFloat, _ outer: CGFloat, in context: CGContext) {
        for radius in [inner, outer] {
            context.addEllipse(in: CGRect(x: -radius, y: -radius, width: radius * 2, height: radius * 2))
        }
        context.fillPath(using: .evenOdd)
    }
}
