import AppKit
import DesktopShell
import SwiftUI

/// The search field and what it finds. Each result can be started on a screen in the house.
struct MediaSearchView: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    /// The whole page, or Home's few.
    let isWide: Bool
    @FocusState private var isTyping: Bool

    /// Home shows the first few. The page shows all.
    private var sections: [SearchSection] {
        guard !isWide else { return search.sections }
        var room = 5
        return search.sections.compactMap { section in
            defer { room -= section.items.count }
            return room > 0 ? SearchSection(title: section.title, items: Array(section.items.prefix(room))) : nil
        }
    }
    private var shown: [MediaResult] { sections.flatMap(\.items) + (isWide || sections.isEmpty ? search.elsewhere.map { Array($0.items.prefix(isWide ? 40 : 5)) } ?? [] : []) }

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            field
            if !search.scopes.isEmpty, isWide || !search.text.isEmpty { ScopeBar(search: search) }
            note
            if search.shelves.isEmpty || !isWide { found }
        }
        .task { await search.prepare() }
        .task(id: search.asking) {
            do { try await Task.sleep(for: .milliseconds(350)) } catch { return }
            await search.search()
        }
    }

    private var field: some View {
        HStack(spacing: 6) {
            Image(systemName: "magnifyingglass").foregroundStyle(.secondary).accessibilityHidden(true)
            TextField(search.scope.map { "Search \($0.label)" } ?? "Search the library", text: $search.text).textFieldStyle(.plain).focused($isTyping)
                // Opening the panel puts the cursor here, unless another field has it.
                .onReceive(NotificationCenter.default.publisher(for: NSPopover.didShowNotification)) { _ in
                    if !(NSApp.keyWindow?.firstResponder is NSTextView) { isTyping = true }
                }
                .onKeyPress(.downArrow) { move(1) }
                .onKeyPress(.upArrow) { move(-1) }
                .onSubmit(pick)
            if !search.text.isEmpty {
                Button { search.text = "" } label: { Image(systemName: "xmark.circle.fill") }
                    .buttonStyle(.plain).foregroundStyle(.secondary).accessibilityLabel("Clear search").help("Clear search")
            } else if !isWide, !search.memory.recents.isEmpty || !search.unfinished.isEmpty {
                before
            }
        }
        .padding(.horizontal, 9).frame(height: 30)
        .background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 7))
    }

    /// Home has no room for these in a list.
    private var before: some View {
        Menu {
            if !search.unfinished.isEmpty {
                Section("Continue") {
                    ForEach(search.unfinished) { item in Menu(item.title) { PlayOnItems(search: search, house: house, item: item) } }
                }
            }
            if !search.memory.recents.isEmpty {
                Section("Recent Searches") {
                    ForEach(search.memory.recents.prefix(5)) { recent in Button(recent.words) { search.search(recent); isTyping = true } }
                    Button("Clear Recent Searches") { search.forgetRecents() }
                }
            }
        } label: { Image(systemName: "clock.arrow.circlepath").contentShape(Rectangle()) }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().foregroundStyle(.secondary)
            .help("Continue, and recent searches").accessibilityLabel("Continue, and recent searches")
    }

    private func move(_ step: Int) -> KeyPress.Result {
        guard search.shelves.isEmpty || !isWide, !shown.isEmpty else { return .ignored }
        search.mark(step, within: shown)
        return .handled
    }

    /// Return opens the marked row, or the first: a list opens, something to read opens on this Mac, and anything else asks where to play.
    private func pick() {
        guard search.shelves.isEmpty || !isWide, let item = shown.first(where: { $0.id == search.marked }) ?? shown.first else { return }
        search.marked = item.id
        if item.isContainer { MediaGrid.open(item, search, isWide: isWide) } else if search.readsHere(item) { search.readHere(item) } else { search.asked = item.id }
    }

    @ViewBuilder private var found: some View {
        if let offer = search.offer { LinkRow(search: search, offer: offer) }
        ForEach(sections) { section in
            VStack(alignment: .leading, spacing: 8) {
                if !section.title.isEmpty, search.sections.count > 1 { heading(section.title) }
                MediaGrid(search: search, house: house, items: section.items, isWide: isWide)
            }
            .padding(.top, isWide ? 6 : 0)
        }
        if let elsewhere = search.elsewhere, isWide || sections.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                heading(elsewhere.title)
                MediaGrid(search: search, house: house, items: Array(elsewhere.items.prefix(isWide ? 40 : 5)), isWide: isWide)
            }
            .padding(.top, 6)
        }
        if !search.results.isEmpty, house.targets.isEmpty {
            Text(house.loaded ? "No screen can play this." : house.problem ?? "Checking the house…").font(.callout).foregroundStyle(.secondary)
        }
        if search.everything.count > shown.count, !isWide {
            Button("Show All \(search.everything.count)") { Panel.open("media") }.buttonStyle(.link)
        }
        if let problem = search.problem {
            HStack {
                Text(problem).font(.callout).foregroundStyle(.secondary)
                Spacer(minLength: 6)
                Button("Try Again") { Task { await search.search(again: true) } }
            }
        } else if search.isSearching, search.results.isEmpty {
            Text("Searching…").font(.callout).foregroundStyle(.secondary)
        } else if let words = search.answered, search.everything.isEmpty, search.offer == nil {
            Text(search.scope.map { "Nothing in \($0.label) for “\(words)”." } ?? "Nothing found for “\(words)”.").font(.callout).foregroundStyle(.secondary)
        }
    }

    private func heading(_ words: String) -> some View { Text(words).font(isWide ? .headline : .subheadline.weight(.semibold)).accessibilityAddTraits(.isHeader) }

    @ViewBuilder private var note: some View {
        switch search.sending {
        case .starting(let screen):
            HStack(spacing: 6) { ProgressView().controlSize(.small); Text("Starting on \(screen)…").font(.callout) }
        case .started(let screen):
            Text("Playing on \(screen)").font(.callout)
        case .done(let words):
            Text(words).font(.callout).lineLimit(2)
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

extension SearchMemory.Recent {
    /// "nephi in Scripture"
    var words: String { label.map { "\(text) in \($0)" } ?? text }
}

/// The parts of the library, and the parts inside the one that is picked.
struct ScopeBar: View {
    @ObservedObject var search: MediaSearch

    var body: some View {
        let owner = search.scopes.first { one in one == search.scope || one.children?.contains { $0 == search.scope } == true }
        VStack(alignment: .leading, spacing: 4) {
            row(search.scopes, owner)
            if let parts = owner?.parts, !parts.isEmpty { row(parts, search.scope) }
        }
    }

    private func row(_ scopes: [SearchScope], _ picked: SearchScope?) -> some View {
        ScrollView(.horizontal) {
            HStack(spacing: 2) {
                ForEach(scopes) { scope in
                    let isAll = scope == search.scopes.first, isOn = scope == picked || (isAll && search.scope == nil)
                    Button(scope.label) { search.scope = isAll ? nil : scope }
                        .buttonStyle(.plain).font(.callout.weight(isOn ? .semibold : .regular)).foregroundStyle(isOn ? .primary : .secondary)
                        .padding(.horizontal, 9).frame(height: 24).background(.quaternary.opacity(isOn ? 1 : 0), in: RoundedRectangle(cornerRadius: 6))
                        .contentShape(Rectangle()).accessibilityAddTraits(isOn ? .isSelected : [])
                }
            }
        }
        .scrollIndicators(.never)
    }
}

/// A pasted link: what it is, and the screens it opens on.
struct LinkRow: View {
    @ObservedObject var search: MediaSearch
    let offer: LinkOffer

    var body: some View {
        Menu {
            Section("Open On") { ForEach(offer.targets) { target in Button(target.name) { Task { await search.open(offer, on: target) } } } }
        } label: {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 5).fill(.quaternary).frame(width: 40, height: 40)
                    .overlay { Image(systemName: "link").foregroundStyle(.secondary) }
                VStack(alignment: .leading, spacing: 1) {
                    Text(offer.title).font(.body.weight(.medium)).lineLimit(2).multilineTextAlignment(.leading)
                    Text(offer.detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
                Spacer(minLength: 6)
                if !offer.targets.isEmpty { Image(systemName: "play.fill").font(.callout).foregroundStyle(.tint).frame(width: 16) }
            }
            .contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).disabled(offer.targets.isEmpty)
        .help("Open \(offer.title) on a screen").accessibilityLabel("Open \(offer.title) on")
    }
}

/// Before any words: what is unfinished in the house, and what this person searched for.
struct BeforeSearch: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        if !search.unfinished.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Text("Continue").font(.headline)
                MediaGrid(search: search, house: house, items: search.unfinished, isWide: true)
            }
        }
        if !search.memory.recents.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                HStack {
                    Text("Recent Searches").font(.headline)
                    Spacer()
                    Button("Clear") { search.forgetRecents() }.buttonStyle(.link).accessibilityLabel("Clear recent searches")
                }
                ForEach(search.memory.recents.prefix(5)) { recent in
                    HStack(spacing: 8) {
                        Button { search.search(recent) } label: {
                            HStack(spacing: 8) {
                                Image(systemName: "clock").foregroundStyle(.secondary).frame(width: 16)
                                Text(recent.words).lineLimit(1)
                                Spacer(minLength: 0)
                            }
                            .frame(height: 24).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        Button { search.forget(recent) } label: { Image(systemName: "xmark").font(.caption).frame(width: 24, height: 24).contentShape(Rectangle()) }
                            .buttonStyle(.plain).foregroundStyle(.secondary).help("Forget this search").accessibilityLabel("Forget \(recent.text)")
                    }
                }
            }
        }
    }
}

extension MediaSearch {
    func start(_ item: MediaResult, on screen: HouseholdScreen, replacing: Bool = false, shuffled: Bool = false, in house: HouseholdScreens) {
        Task {
            await play(item, on: screen, replacing: replacing, shuffled: shuffled)
            if case .started = sending { house.startedOn(screen, item) }
            await house.refresh()
        }
    }

    func add(_ item: MediaResult, next: Bool, on screen: HouseholdScreen, in house: HouseholdScreens) {
        Task { await enqueue(item, next: next, on: screen); await house.refresh() }
    }
}

/// The screens something can be started on.
struct PlayOn<Label: View>: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let item: MediaResult
    var shuffled = false
    @ViewBuilder let label: Label
    private var verb: String { shuffled ? "Shuffle" : item.medium == .document ? "Read" : "Play" }

    var body: some View {
        Menu { PlayOnItems(search: search, house: house, item: item, shuffled: shuffled) } label: { label }
            .menuStyle(.button).menuIndicator(.hidden)
            .disabled(house.targets(for: item).isEmpty && !search.readsHere(item)).help("\(verb) \(item.title) on a screen").accessibilityLabel("\(verb) \(item.title) on")
    }
}

struct PlayOnItems: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let item: MediaResult
    var shuffled = false
    var title: String?

    var body: some View {
        Section(title ?? (item.medium == .document ? "Read On" : "Play On")) {
            if search.readsHere(item) { Button("This Mac") { search.readHere(item) } }
            ForEach(house.targets(for: item)) { screen in
                Button(screen.online == true ? screen.title : "\(screen.title) (not connected)") { search.start(item, on: screen, shuffled: shuffled, in: house) }
            }
        }
    }
}

/// Everything that can be done with a result.
struct ResultActions: View {
    @ObservedObject var search: MediaSearch
    @ObservedObject var house: HouseholdScreens
    let item: MediaResult

    var body: some View {
        if let on = house.playing(item) {
            Button("Open the Remote for \(on.screen.title)") { house.picked = on.id; search.text = ""; Panel.open("media") }
        }
        if let next = search.next[item.id] { Menu("\(next.label) On") { PlayOnItems(search: search, house: house, item: next.item, title: next.item.title) } }
        if let file = item.closedFile {
            Text("\(file) books can’t be opened yet")
        } else if !(item.isContainer && item.medium == .document) {
            Menu(item.medium == .document ? "Read On" : "Play On") { PlayOnItems(search: search, house: house, item: item, title: item.title) }
        }
        if item.isContainer, item.medium != .document { Menu("Shuffle On") { PlayOnItems(search: search, house: house, item: item, shuffled: true, title: item.title) } }
        let queues = house.playing.filter(\.takesAdd).filter { playing in house.targets(for: item).contains { $0.id == playing.id } }
        if !queues.isEmpty, item.medium != .document {
            Menu("Play Next On") { ForEach(queues) { on in Button(on.screen.title) { search.add(item, next: true, on: on.screen, in: house) } } }
            Menu("Add to Queue On") { ForEach(queues) { on in Button(on.screen.title) { search.add(item, next: false, on: on.screen, in: house) } } }
        }
        Divider()
        let isOne = search.favourites.contains(item.id)
        Button(isOne ? "Remove from Favourites" : "Add to Favourites") { Task { await search.setFavourite(item, !isOne) } }
        if !item.isContainer, item.kind != "query", item.medium != .document {
            Button("Mark Watched") { Task { await search.setWatched(item, true) } }
            Button("Mark Unwatched") { Task { await search.setWatched(item, false) } }
        }
    }
}

/// Opens the list of screens for a row when Return is pressed on it. A SwiftUI menu opens only by a click.
struct ScreenMenu: NSViewRepresentable {
    let isAsked: Bool
    let screens: [HouseholdScreen]
    let done: () -> Void
    let pick: (HouseholdScreen) -> Void

    final class Choice: NSMenuItem {
        var act: () -> Void = {}
        @objc func go() { act() }
    }

    func makeNSView(context: Context) -> NSView { NSView() }
    func updateNSView(_ view: NSView, context: Context) {
        guard isAsked else { return }
        // After this update, since the menu holds the app until it closes.
        DispatchQueue.main.async {
            done()
            guard view.window != nil, !screens.isEmpty else { return }
            let menu = NSMenu()
            menu.autoenablesItems = false
            menu.addItem(.sectionHeader(title: "Play On"))
            for screen in screens {
                let choice = Choice(title: screen.online == true ? screen.title : "\(screen.title) (not connected)", action: #selector(Choice.go), keyEquivalent: "")
                choice.target = choice
                choice.act = { pick(screen) }
                menu.addItem(choice)
            }
            menu.popUp(positioning: menu.items[1], at: NSPoint(x: 50, y: view.isFlipped ? view.bounds.maxY : 0), in: view)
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

    static func open(_ item: MediaResult, _ search: MediaSearch, from shelf: Shelf? = nil, isWide: Bool) {
        Task { await search.open(item, from: shelf) }
        if !isWide { Panel.open("media") }
    }

    /// What holds other things opens. Something to read opens on this Mac. Anything else lists the screens it can play on. The rest is under the dots.
    private func row(_ item: MediaResult) -> some View {
        HStack(spacing: 2) {
            if item.isContainer {
                Button { Self.open(item, search, from: shelf, isWide: isWide) } label: { content(item, "chevron.right") }
                    .buttonStyle(.plain).help("Open \(item.title)").accessibilityLabel("Open \(item.title)")
            } else if search.readsHere(item) {
                Button { search.readHere(item) } label: { content(item, "book.fill") }
                    .buttonStyle(.plain).help("Read \(item.title) on this Mac").accessibilityLabel("Read \(item.title) on this Mac")
            } else {
                PlayOn(search: search, house: house, item: item) { content(item, item.closedFile != nil ? "" : item.medium == .document ? "book.fill" : "play.fill") }.buttonStyle(.plain)
            }
            Menu { ResultActions(search: search, house: house, item: item) } label: {
                Image(systemName: "ellipsis").foregroundStyle(.secondary).frame(width: 22, height: 28).contentShape(Rectangle())
            }
            .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize().help("More for \(item.title)").accessibilityLabel("More for \(item.title)")
        }
        .contextMenu { ResultActions(search: search, house: house, item: item) }
        .background {
            if shelf == nil {
                ScreenMenu(isAsked: search.asked == item.id, screens: house.targets(for: item), done: { search.asked = nil }) { search.start(item, on: $0, in: house) }
                if search.marked == item.id { RoundedRectangle(cornerRadius: 7).fill(.quaternary).padding(-4) }
            }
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
                if let on = house.playing(item) {
                    Text("On \(on.screen.title)").font(.caption).foregroundStyle(.tint).lineLimit(1)
                } else if let words = shelf == nil ? item.detail : item.fact, !words.isEmpty {
                    Text(words).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            if !mark.isEmpty {
                Image(systemName: mark).font(mark == "chevron.right" ? .caption.weight(.semibold) : .callout)
                    .foregroundStyle(mark == "chevron.right" ? AnyShapeStyle(.secondary) : AnyShapeStyle(.tint)).frame(width: 16)
            }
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
                        if let next = search.next[shelf.item.id] {
                            PlayOn(search: search, house: house, item: next.item) { Label(next.label, systemImage: "play.fill") }
                        }
                        if shelf.item.medium != .document { PlayOn(search: search, house: house, item: shelf.item) { Label("Play All", systemImage: "play.fill") } }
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
        // The station's line may count the same things already.
        let says = shelf.item.detail.components(separatedBy: ". ").filter { $0.first?.isNumber != true }.joined(separator: ". ")
        return says + ". " + MediaResult.count(total, of: first.kind.flatMap { kind in units.contains(kind) && shelf.items.allSatisfy { $0.kind == kind } ? kind : nil } ?? "item")
    }
}
