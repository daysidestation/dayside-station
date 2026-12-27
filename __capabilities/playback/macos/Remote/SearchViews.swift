import DesktopShell
import SwiftUI

/// The search field and what it finds. Each result can be started on a screen in the house.
struct MediaSearchView: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    /// How many results fit where this is shown.
    let limit: Int

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 6) {
                Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
                TextField("Search movies, shows and music", text: $search.text).textFieldStyle(.plain)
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
            if let problem = search.problem {
                Text(problem).font(.callout).foregroundStyle(.secondary)
            } else if let words = search.answered, search.results.isEmpty {
                Text("Nothing found for “\(words)”.").font(.callout).foregroundStyle(.secondary)
            }
        }
    }

    private func row(_ item: MediaResult) -> some View {
        HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).lineLimit(1).help(item.title)
                if !item.detail.isEmpty { Text(item.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
            }
            Spacer(minLength: 6)
            Menu("Play On") {
                ForEach(house.targets) { screen in
                    Button(screen.title) { Task { await search.play(item, on: screen); await house.refresh() } }
                }
            }
            .fixedSize().disabled(house.targets.isEmpty).accessibilityLabel("Play \(item.title) on")
        }
        .frame(minHeight: 34)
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
                Button("Replace") { Task { await search.play(item, on: screen, replacing: true); await house.refresh() } }
            }
        case .failed(let reason):
            Text(reason).font(.callout).foregroundStyle(.secondary)
        case nil:
            EmptyView()
        }
    }
}
