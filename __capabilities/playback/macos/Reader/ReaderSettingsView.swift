import AppKit
import SwiftUI

/// The owner's choice of reading monitor, saved per build profile.
@MainActor final class ReaderSettings: ObservableObject {
    static let key = "reader.display"
    private let defaults: UserDefaults
    var changed: () -> Void = {}
    @Published private(set) var displays: [Display] = []
    @Published private(set) var saved: String?

    init(defaults: UserDefaults) {
        self.defaults = defaults
        saved = defaults.string(forKey: Self.key)
    }

    func refresh() { displays = ReaderScreens.connected() }

    /// Nil means automatic: the tallest portrait display, else the main one.
    func choose(_ id: String?) {
        saved = id
        if let id { defaults.set(id, forKey: Self.key) } else { defaults.removeObject(forKey: Self.key) }
        changed()
    }
}

struct ReaderSettingsView: View {
    @ObservedObject var settings: ReaderSettings

    @MainActor static func controller(_ settings: ReaderSettings) -> NSViewController {
        NSHostingController(rootView: ReaderSettingsView(settings: settings))
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text("Documents sent to this Mac open full screen on this monitor.")
                .font(.callout).foregroundStyle(.secondary).padding(.bottom, 6)
            row("Automatic (tallest)", id: nil)
            ForEach(settings.displays, id: \.id) { display in row(display.summary, id: display.id) }
            if let saved = settings.saved, !settings.displays.contains(where: { $0.id == saved }) {
                Text("The chosen monitor is not connected. Documents open on the automatic choice until it returns.")
                    .font(.caption).foregroundStyle(.secondary).padding(.top, 6)
            }
        }
        .padding(16)
        .frame(width: 340, alignment: .leading)
    }

    private func row(_ title: String, id: String?) -> some View {
        Button { settings.choose(id) } label: {
            HStack {
                Image(systemName: "checkmark").opacity(settings.saved == id ? 1 : 0)
                Text(title)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.vertical, 3)
        .accessibilityAddTraits(settings.saved == id ? .isSelected : [])
    }
}
