import AppKit
import SwiftUI

/// The owner's choice of reading monitor, saved per build profile.
@MainActor final class ReaderSettings: ObservableObject {
    static let key = "reader.display"
    private let defaults: UserDefaults
    var changed: () -> Void = {}
    @Published private(set) var displays: [Display] = []
    @Published private(set) var saved: String?
    @Published var gameDisplay: String? {
        didSet {
            defaults.set(gameDisplay, forKey: "games.display")
            changed()
        }
    }

    init(defaults: UserDefaults) {
        self.defaults = defaults
        gameDisplay = defaults.string(forKey: "games.display")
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
    @ObservedObject var pairing: ReaderPairing

    @MainActor static func controller(_ settings: ReaderSettings, _ pairing: ReaderPairing) -> NSViewController {
        NSHostingController(rootView: ReaderSettingsView(settings: settings, pairing: pairing))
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
            Divider().padding(.vertical, 8)
            Picker("Games", selection: $settings.gameDisplay) {
                Text("Main display").tag(nil as String?)
                ForEach(settings.displays, id: \.id) { display in
                    Text(display.summary).tag(Optional(display.id))
                }
                if let id = settings.gameDisplay, !settings.displays.contains(where: { $0.id == id }) {
                    Text("Disconnected (using main)").tag(Optional(id))
                }
            }
            Divider().padding(.vertical, 8)
            household
        }
        // Every line in full: the window grows, the text is not cut.
        .fixedSize(horizontal: false, vertical: true)
        .padding(16)
        .onDisappear { pairing.stopAsking() }
        .frame(width: 340, alignment: .leading)
    }

    @ViewBuilder private var household: some View {
        switch pairing.state {
        case .paired(let id):
            Text("This Mac is the household screen \(id).").font(.callout)
        case .asking(let code):
            Text(code).font(.system(.title, design: .monospaced)).textSelection(.enabled)
            if let page = pairing.approval(of: code, name: Host.current().localizedName ?? "") {
                Button("Approve in Browser") { NSWorkspace.shared.open(page) }
                    .buttonStyle(.borderedProminent).keyboardShortcut(.defaultAction).padding(.vertical, 4)
            }
            Text("Opens Admin with this Mac and the code filled in. Check that the code is the same, then press Pair screen.")
                .font(.caption).foregroundStyle(.secondary)
        case .unpaired:
            Button("Pair This Mac") { pairing.startAsking() }
            Text("Makes it a household screen, so other devices see what is open on it.")
                .font(.caption).foregroundStyle(.secondary)
        case .refused(let id):
            Button("Pair This Mac Again") { pairing.startAsking() }
            Text("The station no longer accepts it as \(id).").font(.caption).foregroundStyle(.secondary)
        }
        if let problem = pairing.problem { Text(problem).font(.caption).foregroundStyle(.secondary) }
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
