import DesktopApp
import DesktopShell
import DesktopCore
import SwiftUI

enum DesktopDesign {
    static let inset: CGFloat = 16
    static let voiceInset: CGFloat = 14
    static let voiceWidth: CGFloat = 280
    static let sectionGap: CGFloat = 14
    static let controlGap: CGFloat = 8
    static let fullSize = CGSize(width: 880, height: 560)
}

struct PopoverPalette {
    let scheme: ColorScheme

    var surface: Color {
        scheme == .dark ? Color(red: 0.09, green: 0.11, blue: 0.14)
            : Color(red: 0.97, green: 0.98, blue: 0.99)
    }

    var card: Color {
        scheme == .dark ? Color(red: 0.14, green: 0.17, blue: 0.21) : .white
    }

    var link: Color {
        scheme == .dark ? Color(red: 0.58, green: 0.79, blue: 1)
            : Color(red: 0.10, green: 0.32, blue: 0.67)
    }

    var goal: Color {
        scheme == .dark ? Color(red: 0.43, green: 0.84, blue: 0.56)
            : Color(red: 0.11, green: 0.50, blue: 0.28)
    }
}

struct SectionTitle: View {
    let text: String

    init(_ text: String) { self.text = text }

    var body: some View {
        Text(text).font(.subheadline.weight(.semibold))
            .accessibilityAddTraits(.isHeader)
    }
}

struct ActionRow: View {
    let title: String
    let symbol: String
    var symbolColor: Color = .secondary
    var trailingSymbol: String? = nil
    var compact = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: compact ? 4 : DesktopDesign.controlGap) {
                Image(systemName: symbol)
                    .font(symbol == "circle.fill" ? .system(size: compact ? 7 : 8) : .body)
                    .frame(width: compact ? 12 : 16).foregroundStyle(symbolColor)
                    .accessibilityHidden(true)
                Text(title).font(compact ? .callout : .body).lineLimit(1)
                Spacer(minLength: 0)
                if let trailingSymbol {
                    Image(systemName: trailingSymbol).font(.caption).foregroundStyle(.secondary).accessibilityHidden(true)
                }
            }
            .padding(.horizontal, compact ? 4 : 8)
            .frame(minHeight: compact ? 24 : 30)
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
    }
}

private struct RowButtonStyle: ButtonStyle {
    @State private var hovered = false

    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .background {
                RoundedRectangle(cornerRadius: 6)
                    .fill(.quaternary.opacity(configuration.isPressed ? 1 : hovered ? 0.65 : 0))
            }
            .onHover { hovered = $0 }
    }
}

struct CaptureTile: View {
    @Environment(\.colorScheme) private var scheme
    let title: String
    let symbol: String
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: DesktopDesign.controlGap) {
                Image(systemName: symbol).frame(width: 17)
                    .foregroundStyle(PopoverPalette(scheme: scheme).link)
                    .accessibilityHidden(true)
                Text(title).font(.callout.weight(.medium))
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 9)
            .frame(maxWidth: .infinity, minHeight: 38)
            .background(PopoverPalette(scheme: scheme).card, in: RoundedRectangle(cornerRadius: 7))
            .overlay(RoundedRectangle(cornerRadius: 7).strokeBorder(.secondary.opacity(0.22)))
            .contentShape(Rectangle())
        }
        .buttonStyle(RowButtonStyle())
    }
}
