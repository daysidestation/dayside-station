import AppKit
import ScreenCaptureKit
import SwiftUI

/// A display or a window that can be shared.
struct ShareSource: Identifiable {
    let id: String
    let title: String
    let detail: String?
    let filter: SCContentFilter

    @MainActor static func all() async throws -> (displays: [ShareSource], windows: [ShareSource]) {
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

    func thumbnail() async -> CGImage? {
        let settings = SCStreamConfiguration()
        let size = ScreenCapture.fitted(filter.contentRect.size, scale: min(1, 340 / max(1, filter.contentRect.width)))
        settings.width = Int(size.width)
        settings.height = Int(size.height)
        settings.showsCursor = false
        return try? await SCScreenshotManager.captureImage(contentFilter: filter, configuration: settings)
    }
}

/// Asks what to share, in a sheet over the sharing window. One click picks.
@MainActor struct SourcePicker: View {
    let picked: (SCContentFilter?) -> Void
    @State private var displays: [ShareSource] = []
    @State private var windows: [ShareSource] = []
    @State private var pictures: [String: CGImage] = [:]
    @State private var problem: String?
    @State private var loaded = false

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
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    group("Whole Screen", displays)
                    group("One Window", windows)
                    if let problem { Text(problem).foregroundStyle(.secondary) }
                    else if !loaded { ProgressView().controlSize(.small) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            HStack {
                Spacer()
                Button("Cancel") { picked(nil) }.keyboardShortcut(.cancelAction)
            }
        }
        .padding(18).frame(width: 560, height: 460)
        .task { await load() }
    }

    @ViewBuilder private func group(_ title: String, _ sources: [ShareSource]) -> some View {
        if !sources.isEmpty {
            Text(title).font(.subheadline).foregroundStyle(.secondary)
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .top), count: 3), alignment: .leading, spacing: 12) {
                ForEach(sources) { tile($0) }
            }
        }
    }

    private func tile(_ source: ShareSource) -> some View {
        Button { picked(source.filter) } label: {
            VStack(alignment: .leading, spacing: 3) {
                ZStack {
                    Rectangle().fill(.quaternary.opacity(0.4))
                    if let picture = pictures[source.id] { Image(decorative: picture, scale: 1).resizable().scaledToFit() }
                }
                .frame(height: 92).clipShape(RoundedRectangle(cornerRadius: 5))
                Text(source.title).font(.callout).lineLimit(1)
                if let detail = source.detail { Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(source.title)
    }

    private func load() async {
        do {
            (displays, windows) = try await ShareSource.all()
            loaded = true
            for source in displays + windows {
                guard !Task.isCancelled else { return }
                if let picture = await source.thumbnail() { pictures[source.id] = picture }
            }
        } catch {
            problem = "macOS did not list the screens and windows. Cancel, then try again."
        }
    }
}
