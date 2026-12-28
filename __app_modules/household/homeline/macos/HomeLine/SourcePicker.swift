import AppKit
import ScreenCaptureKit
import SwiftUI

/// A display or a window that can be shared.
struct ShareSource: Identifiable {
    let id: String
    let title: String
    let detail: String?
    let filter: SCContentFilter
    /// A small picture of it as it is now.
    let picture: () async -> CGImage?

    init(id: String, title: String, detail: String?, filter: SCContentFilter, picture: (() async -> CGImage?)? = nil) {
        self.id = id
        self.title = title
        self.detail = detail
        self.filter = filter
        self.picture = picture ?? { await Self.thumbnail(filter) }
    }

    /// Stand-ins for a check that must not look at the real screen.
    @MainActor static var isAllowed: () -> Bool = { CGPreflightScreenCaptureAccess() }
    @MainActor static var list: () async throws -> (displays: [ShareSource], windows: [ShareSource]) = all

    @MainActor private static func all() async throws -> (displays: [ShareSource], windows: [ShareSource]) {
        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
        let names = Dictionary(NSScreen.screens.compactMap { screen in
            (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber).map { ($0.uint32Value, screen.localizedName) }
        }, uniquingKeysWith: { first, _ in first })
        let displays = content.displays.map {
            ShareSource(id: "display-\($0.displayID)", title: names[$0.displayID] ?? "Display", detail: nil,
                        filter: SCContentFilter(display: $0, excludingWindows: []))
        }
        let own = ProcessInfo.processInfo.processIdentifier
        let windows = content.windows.filter { window in
            guard let app = window.owningApplication, let title = window.title else { return false }
            return app.processID != own && !title.isEmpty && window.windowLayer == 0
                && window.frame.width >= 200 && window.frame.height >= 150
        }.map {
            ShareSource(id: "window-\($0.windowID)", title: $0.title ?? "", detail: $0.owningApplication?.applicationName,
                        filter: SCContentFilter(desktopIndependentWindow: $0))
        }
        return (displays, windows)
    }

    private static func thumbnail(_ filter: SCContentFilter) async -> CGImage? {
        let settings = SCStreamConfiguration()
        let size = ScreenCapture.fitted(filter.contentRect.size, scale: min(1, 340 / max(1, filter.contentRect.width)))
        settings.width = Int(size.width)
        settings.height = Int(size.height)
        settings.showsCursor = false
        return try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings)
    }
}

/// The displays and windows that can be shared, as pictures. One click picks.
@MainActor struct SourceGrid: View {
    var columns = 3
    let picked: (SCContentFilter) -> Void
    @State private var displays: [ShareSource] = []
    @State private var windows: [ShareSource] = []
    @State private var pictures: [String: CGImage] = [:]
    @State private var problem: String?
    @State private var loaded = false

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            group("Whole Screen", displays)
            group("One Window", windows)
            if let problem {
                Text(problem).foregroundStyle(.secondary)
                Button("Try Again") { Task { await load() } }
            }
            else if !loaded { ProgressView().controlSize(.small) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task { await load() }
    }

    @ViewBuilder private func group(_ title: String, _ sources: [ShareSource]) -> some View {
        if !sources.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text(title).font(.callout).foregroundStyle(.secondary)
                LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: columns), alignment: .leading, spacing: 12) {
                    ForEach(sources) { tile($0) }
                }
            }
        }
    }

    private func tile(_ source: ShareSource) -> some View {
        Button { picked(source.filter) } label: {
            VStack(alignment: .leading, spacing: 3) {
                ZStack(alignment: .bottomLeading) {
                    Color.clear
                    if let picture = pictures[source.id] {
                        Image(decorative: picture, scale: 1).resizable().scaledToFit().clipShape(RoundedRectangle(cornerRadius: 4))
                            .overlay(RoundedRectangle(cornerRadius: 4).strokeBorder(.separator))
                    } else {
                        RoundedRectangle(cornerRadius: 4).fill(.quaternary.opacity(0.4))
                    }
                }
                .frame(height: 92)
                Text(source.title).font(.callout).lineLimit(1)
                if let detail = source.detail { Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).help("Share \(source.title)")
        .accessibilityLabel("Share \(source.title)")
    }

    private func load() async {
        problem = nil
        do {
            (displays, windows) = try await ShareSource.list()
            loaded = true
            for source in displays + windows {
                guard !Task.isCancelled else { return }
                if let picture = await source.picture() { pictures[source.id] = picture }
            }
        } catch {
            guard !Task.isCancelled else { return }
            problem = "macOS did not list the screens and windows. "
        }
    }
}

/// Asks what to share, in a sheet over the sharing window.
@MainActor struct SourcePicker: View {
    let picked: (SCContentFilter?) -> Void

    static func choose(over window: NSWindow) async -> SCContentFilter? {
        await withCheckedContinuation { done in
            let sheet = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 560, height: 460), styleMask: [.titled], backing: .buffered, defer: false)
            var answer: SCContentFilter?
            sheet.contentView = NSHostingView(rootView: SourcePicker { filter in
                answer = filter
                window.endSheet(sheet)
            })
            // Also runs when the window it hangs from closes.
            window.beginSheet(sheet) { _ in done.resume(returning: answer) }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            Text("What do you want to share?").font(.headline)
            ScrollView { SourceGrid(picked: picked) }
            HStack {
                Spacer()
                Button("Cancel") { picked(nil) }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(18).frame(width: 560, height: 460)
    }
}
