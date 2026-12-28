import DesktopShell
import SwiftUI

/// The search field and what it finds. Each result can be started on a screen in the house.
struct MediaSearchView: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    /// The whole page, or Home's few.
    let isWide: Bool
    private var limit: Int { isWide ? 40 : 5 }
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
            if search.shelves.isEmpty || !isWide {
                MediaGrid(search: search, house: house, items: Array(search.results.prefix(limit)), isWide: isWide)
            }
            if !search.results.isEmpty, house.targets.isEmpty {
                Text(house.loaded ? "No screen can play this." : house.problem ?? "Checking the house…").font(.callout).foregroundStyle(.secondary)
            }
            if search.results.count > limit, !isWide {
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

    @ViewBuilder private var note: some View {
        switch search.sending {
        case .starting(let screen):
            HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Starting on \(screen)…").font(.callout) }
        case .started(let screen):
            Text("Playing on \(screen)").font(.callout)
        case .busy(let item, let screen, let shuffled):
            HStack {
                Text("\(screen.title) is in use. Replace what it is showing?").font(.callout)
                Spacer(minLength: 6)
                Button("Cancel") { search.dismiss() }
                Button("Replace") { search.start(item, on: screen, replacing: true, shuffled: shuffled, in: house) }
            }
        case .failed(let reason):
            Text(reason).font(.callout).foregroundStyle(.secondary)
        case nil:
            EmptyView()
        }
    }
}

extension MediaSearch {
    func start(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false, shuffled: Bool = false, in house: HouseholdScreens) {
        Task {
            await play(item, on: screen, replacing: replacing, shuffled: shuffled)
            if case .started = sending { house.startedOn(screen) }
            await house.refresh()
        }
    }
}

/// The screens something can be started on.
struct PlayOn<Label: View>: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let item: MediaResult
    var shuffled = false
    @ViewBuilder let label: Label

    var body: some View {
        Menu { PlayOnItems(search: search, house: house, item: item, shuffled: shuffled) } label: { label }
            .menuStyle(.button).menuIndicator(.hidden)
            .disabled(house.targets.isEmpty).help("\(shuffled ? "Shuffle" : "Play") \(item.title) on a screen").accessibilityLabel("\(shuffled ? "Shuffle" : "Play") \(item.title) on")
    }
}

struct PlayOnItems: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let item: MediaResult
    var shuffled = false

    var body: some View {
        Section("Play On") {
            ForEach(house.targets) { screen in
                Button(screen.online == true ? screen.title : "\(screen.title) (not connected)") { search.start(item, on: screen, shuffled: shuffled, in: house) }
            }
        }
    }
}

/// Things to play or open, two to a row where there is room: the picture first, the words beside it.
struct MediaGrid: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let items: [MediaResult]
    let isWide: Bool
    var shelf: Shelf?

    var body: some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 20, alignment: .leading), count: isWide ? 2 : 1), alignment: .leading, spacing: 8) {
            ForEach(items) { row($0) }
        }
    }

    /// What holds other things opens. Anything else lists the screens it can play on.
    @ViewBuilder private func row(_ item: MediaResult) -> some View {
        if item.isContainer {
            Button {
                Task { await search.open(item, from: shelf) }
                if !isWide { Panel.open("media") }
            } label: { content(item, "chevron.right") }
                .buttonStyle(.plain).help("Open \(item.title)").accessibilityLabel("Open \(item.title)")
                .contextMenu { PlayOnItems(search: search, house: house, item: item) }
        } else {
            PlayOn(search: search, house: house, item: item) { content(item, "play.fill") }.buttonStyle(.plain)
        }
    }

    private func content(_ item: MediaResult, _ mark: String) -> some View {
        HStack(spacing: 10) {
            // An album's tracks all have its cover, which is above them already.
            if shelf?.item.kind == "album", item.kind == "track" {
                Text(item.itemIndex.map(String.init) ?? "").font(.callout.monospacedDigit()).foregroundStyle(.secondary).frame(width: 24, height: 30, alignment: .trailing)
            } else {
                picture(item)
            }
            VStack(alignment: .leading, spacing: 1) {
                Text(item.title).font(.body.weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                if let words = shelf == nil ? item.detail : item.fact, !words.isEmpty {
                    Text(words).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            Image(systemName: mark).font(mark == "play.fill" ? .callout : .caption.weight(.semibold))
                .foregroundStyle(mark == "play.fill" ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary)).frame(width: 16)
        }
        .contentShape(Rectangle())
    }

    /// Search mixes kinds, so there every picture has the same width and the words line up.
    @ViewBuilder private func picture(_ item: MediaResult) -> some View {
        let size: CGSize = switch item.shape {
        case .poster: isWide ? CGSize(width: 44, height: 66) : CGSize(width: 40, height: 58)
        case .square: isWide ? CGSize(width: 44, height: 44) : CGSize(width: 40, height: 40)
        case .wide: shelf != nil ? CGSize(width: 80, height: 45) : isWide ? CGSize(width: 44, height: 44) : CGSize(width: 40, height: 40)
        }
        Picture(house: house, path: item.thumbnail, symbol: item.symbol, width: size.width, height: size.height)
    }
}

/// Inside a collection, a show or an album: what it is, a way back, and everything in it.
struct ShelfView: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let shelf: Shelf

    var body: some View {
        let before = search.shelves.dropLast().last?.item.title ?? "Results"
        VStack(alignment: .leading, spacing: 14) {
            Button { search.back() } label: { Label(before, systemImage: "chevron.left").lineLimit(1) }
                .buttonStyle(.link).keyboardShortcut("[", modifiers: .command).accessibilityLabel("Back to \(before)")
            HStack(alignment: .center, spacing: 14) {
                let isPoster = shelf.item.shape == .poster
                Picture(house: house, path: shelf.item.thumbnail, symbol: shelf.item.symbol, width: isPoster ? 72 : 96, height: isPoster ? 108 : 96)
                VStack(alignment: .leading, spacing: 4) {
                    Text(shelf.item.title).font(.title3.weight(.semibold)).lineLimit(2)
                    Text(about).font(.callout).foregroundStyle(.secondary).lineLimit(1)
                    HStack(spacing: 8) {
                        PlayOn(search: search, house: house, item: shelf.item) { Label("Play All", systemImage: "play.fill") }
                        if shelf.item.isMusic {
                            PlayOn(search: search, house: house, item: shelf.item, shuffled: true) { Label("Shuffle", systemImage: "shuffle") }
                        }
                    }
                    .fixedSize().padding(.top, 4)
                }
            }
            MediaGrid(search: search, house: house, items: shelf.items, isWide: true, shelf: shelf)
            if let problem = shelf.problem {
                HStack {
                    Text(problem).font(.callout).foregroundStyle(.secondary)
                    Button("Try Again") { Task { await search.more(shelf.id) } }
                }
            } else if shelf.isLoading {
                ProgressView().controlSize(.small)
            } else if shelf.items.isEmpty {
                Text("Nothing in here.").foregroundStyle(.secondary)
            } else if shelf.hasMore {
                Button("Show More") { Task { await search.more(shelf.id) } }
            }
        }
    }

    private var about: String {
        guard let total = shelf.total, let first = shelf.items.first else { return shelf.item.detail }
        let units = ["episode", "track", "season", "album", "movie", "show"]
        return shelf.item.detail + ". " + MediaResult.count(total, of: first.kind.flatMap { kind in units.contains(kind) && shelf.items.allSatisfy { $0.kind == kind } ? kind : nil } ?? "item")
    }
}
