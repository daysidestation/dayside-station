import DesktopShell
import SwiftUI

/// The search field and what it finds. Each result can be started on a screen in the house.
struct MediaSearchView: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    /// How many results fit where this is shown.
    let limit: Int
    @FocusState private var isTyping: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                TextField("Search movies, shows and music", text: $search.text).textFieldStyle(.plain).focused($isTyping)
                    // Opening the panel puts the cursor here, unless another field has it.
                    .onReceive(NotificationCenter.default.publisher(for: NSPopover.didShowNotification)) { _ in
                        if !(NSApp.keyWindow?.firstResponder is NSTextView) { isTyping = true }
                    }
                if !search.text.isEmpty {
                    Button { search.text = "" } label: { Image(systemName: "xmark.circle.fill") }
                        .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Clear search").help("Clear search")
                }
            }
            .padding(.horizontal, 9).frame(height: 30)
            .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 7))
            .task(id: search.text) {
                do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
                await search.search()
            }
            note
            ForEach(search.results.prefix(limit)) { row($0) }
            if !search.results.isEmpty, house.targets.isEmpty {
                Text(house.loaded ? "No screen can play this." : house.problem ?? "Checking the house…").font(.callout).foregroundStyle(.secondary)
            }
            if search.results.count > limit {
                Button("Show All \(search.results.count)") { Panel.open("media") }.buttonStyle(.link)
            }
            if let problem = search.problem {
                HStack {
                    Text(problem).font(.callout).foregroundStyle(.secondary)
                    Spacer(minLength: 6)
                    Button("Try Again") { Task { await search.search(again: true) } }
                }
            } else if search.isSearching, search.results.isEmpty {
                Text("Searching…").font(.callout).foregroundStyle(.secondary)
            } else if let words = search.answered, search.results.isEmpty {
                Text("Nothing found for “\(words)”.").font(.callout).foregroundStyle(.secondary)
            }
        }
    }

    private func start(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false) {
        Task {
            await search.play(item, on: screen, replacing: replacing)
            if case .started = search.sending { house.startedOn(screen) }
            await house.refresh()
        }
    }

    /// The whole row opens the list of screens.
    private func row(_ item: MediaResult) -> some View {
        Menu {
            Section("Play On") {
                ForEach(house.targets) { screen in
                    Button(screen.online == true ? screen.title : "\(screen.title) (not connected)") { start(item, on: screen) }
                }
            }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: item.symbol).foregroundStyle(.secondary).frame(width: 20)
                VStack(alignment: .leading, spacing: 1) {
                    Text(item.title).font(.body.weight(.medium)).lineLimit(1)
                    if !item.detail.isEmpty { Text(item.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                }
                Spacer(minLength: 6)
                HStack(spacing: 4) {
                    Image(systemName: "play.fill").font(.callout).foregroundStyle(.tint)
                    // A list opens, where the same mark on a remote plays at once.
                    Image(systemName: "chevron.down").font(.caption2.weight(.semibold)).foregroundStyle(.secondary)
                }
                .frame(height: 30)
            }
            .frame(minHeight: 36).contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden)
        .disabled(house.targets.isEmpty).help("Play \(item.title) on a screen")
        .accessibilityLabel("Play \(item.title) on")
    }

    @ViewBuilder private var note: some View {
        switch search.sending {
        case .starting(let screen):
            HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Starting on \(screen)…").font(.callout) }
        case .started(let screen):
            Text("Playing on \(screen)").font(.callout)
        case .busy(let item, let screen):
            HStack {
                Text("\(screen.title) is in use. Replace what it is showing?").font(.callout)
                Spacer(minLength: 6)
                Button("Cancel") { search.dismiss() }
                Button("Replace") { start(item, on: screen, replacing: true) }
            }
        case .failed(let reason):
            Text(reason).font(.callout).foregroundStyle(.secondary)
        case nil:
            EmptyView()
        }
    }
}
