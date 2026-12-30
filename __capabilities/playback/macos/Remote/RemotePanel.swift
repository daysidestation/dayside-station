import DesktopShell
import SwiftUI

/// The whole remote for one screen or speaker, as on the phone: what is on, every control it takes, and its queue.
struct RemotePanel: View {
    @ObservedObject var house: HouseholdScreens
    let screen: HouseholdScreen
    @State private var showsKeys = false

    private var playing: Playing? { house.playing.first { $0.id == screen.id } }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            header
            Trouble(house: house)
            HStack(alignment: .top, spacing: 24) {
                if let playing {
                    PlayingDeck(house: house, playing: playing).frame(width: 290).id(playing.id)
                } else {
                    Text(screen.online == true ? "Nothing is playing. Search above to start something." : "\(screen.title) is not connected.")
                        .foregroundStyle(.secondary).frame(width: 290, alignment: .leading)
                }
                side.frame(maxWidth: .infinity, alignment: .leading)
            }
        }
    }

    private var hasQueue: Bool { (playing?.session.queue?.items.count ?? 0) > 1 }

    @ViewBuilder private var side: some View {
        VStack(alignment: .leading, spacing: 10) {
            if hasQueue, screen.takesKeys {
                Picker("Show", selection: $showsKeys) { Text("Queue").tag(false); Text("Arrows").tag(true) }
                    .pickerStyle(.segmented).labelsHidden().fixedSize()
            }
            if let playing, hasQueue, !(showsKeys && screen.takesKeys) { QueueList(house: house, playing: playing, isNamed: !screen.takesKeys) }
            else if screen.takesKeys { ArrowKeys(house: house, screen: screen) }
        }
    }

    /// The screen's name, which is also how to go to another one.
    private var header: some View {
        let others = house.screens.filter { one in one.online == true && one.id != ThisScreen.id && one.device != ThisScreen.id && !house.playing.contains { $0.id == one.id } }
        return Menu {
            if !house.playing.isEmpty {
                Section("Playing") {
                    ForEach(house.playing) { one in Button("\(one.screen.title): \(one.session.title)") { house.picked = one.id } }
                }
            }
            if !others.isEmpty {
                Section("Connected") { ForEach(others) { one in Button(one.title) { house.picked = one.id } } }
            }
        } label: {
            HStack(spacing: 6) {
                Image(systemName: screen.symbol).foregroundStyle(.secondary)
                Text(screen.title).font(.headline)
                Image(systemName: "chevron.up.chevron.down").font(.caption).foregroundStyle(.secondary)
            }
            .contentShape(Rectangle())
        }
        .menuStyle(.button).buttonStyle(.plain).menuIndicator(.hidden).fixedSize()
        .help("Control another screen or speaker").accessibilityLabel("\(screen.title). Choose another screen or speaker")
    }
}

/// Cover, names, place and buttons.
struct PlayingDeck: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    @State private var volume: Double?

    var body: some View {
        let session = playing.session
        VStack(alignment: .leading, spacing: 10) {
            Cover(house: house, session: session, height: 164).frame(maxWidth: .infinity)
            VStack(alignment: .leading, spacing: 2) {
                Text(session.title).font(.title3.weight(.semibold)).lineLimit(2).help(session.title)
                if let detail = session.detail { Text(detail).font(.callout).foregroundStyle(.secondary).lineLimit(1).help(detail) }
            }
            PlaceBar(house: house, playing: playing)
            HStack(spacing: 0) {
                toggle("shuffle", "Shuffle", isOn: session.config?.shuffle == true, isOffered: playing.takesShuffle) {
                    house.setShuffle(session.config?.shuffle != true, on: playing)
                }
                Spacer(minLength: 0)
                TransportButton(house: house, playing: playing, action: .previous, symbol: "backward.end.fill", label: "Previous")
                TransportButton(house: house, playing: playing, action: .skip(-10), symbol: "gobackward.10", label: "Back 10 seconds")
                PlayButton(house: house, playing: playing, size: 44)
                TransportButton(house: house, playing: playing, action: .skip(10), symbol: "goforward.10", label: "Forward 10 seconds")
                TransportButton(house: house, playing: playing, action: .next, symbol: "forward.end.fill", label: "Next")
                Spacer(minLength: 0)
                repeating
            }
            HStack(spacing: 8) {
                if playing.takesVolume, let level = session.config?.volume {
                    Image(systemName: "speaker.fill").foregroundStyle(.secondary).accessibilityHidden(true)
                    Slider(value: Binding(get: { volume ?? min(100, level) }, set: { volume = $0 }), in: 0...100) { editing in
                        if !editing, let to = volume { house.setVolume(Int(to.rounded()), on: playing); volume = nil }
                    }
                    .controlSize(.small).accessibilityLabel("Volume")
                    Text("\(Int((volume ?? min(100, level)).rounded()))").font(.caption.monospacedDigit()).foregroundStyle(.secondary).frame(width: 24, alignment: .trailing)
                } else if playing.isVolumeUnread {
                    Label("Volume not known", systemImage: "speaker.fill").font(.caption).foregroundStyle(.secondary)
                }
                Spacer(minLength: 0)
                if playing.takes(.rate(1)) { speed }
                TransportButton(house: house, playing: playing, action: .stop, symbol: "stop.fill", label: "Stop")
            }
        }
    }

    private var repeating: some View {
        let mode = playing.session.config?.repeat ?? "off"
        let next = mode == "off" ? "all" : mode == "all" ? "one" : "off"
        return toggle(mode == "one" ? "repeat.1" : "repeat", mode == "one" ? "Repeating this item" : mode == "all" ? "Repeating everything" : "Repeat",
                      isOn: mode != "off", isOffered: playing.takesRepeat) { house.setRepeat(next, on: playing) }
    }

    private var speed: some View {
        let now = playing.session.config?.playbackRate ?? 1
        func name(_ rate: Double) -> String { rate.formatted(.number.precision(.fractionLength(0...2))) + "×" }
        return Menu(name(now)) {
            ForEach([0.75, 1, 1.25, 1.5, 1.75, 2], id: \.self) { rate in Button(name(rate)) { house.press(.rate(rate), on: playing) } }
        }
        .menuStyle(.borderlessButton).fixedSize().help("Speed").accessibilityLabel("Speed, \(name(now))")
    }

    /// Keeps its place when it is not offered, so the buttons beside it never move.
    private func toggle(_ symbol: String, _ label: String, isOn: Bool, isOffered: Bool, _ press: @escaping () -> Void) -> some View {
        Button(action: press) {
            Image(systemName: symbol).foregroundStyle(isOn ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary)).frame(width: 30, height: 30).contentShape(Rectangle())
        }
        .buttonStyle(.plain).help(label).accessibilityLabel(label).accessibilityAddTraits(isOn ? .isSelected : [])
        .opacity(isOffered ? 1 : 0).disabled(!isOffered).accessibilityHidden(!isOffered)
    }
}

/// Where it is, running between two looks at the screen.
struct PlaceBar: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    @State private var dragged: Double?

    var body: some View {
        let length = playing.session.currentItem?.duration ?? 0
        if playing.session.currentItem?.isLive == true {
            Text("Live").font(.caption).foregroundStyle(.secondary)
        } else if length > 0 {
            TimelineView(.periodic(from: .now, by: 1)) { time in
                let place = dragged ?? playing.session.place(at: time.date)
                VStack(spacing: 2) {
                    Slider(value: Binding(get: { min(length, place ?? 0) }, set: { dragged = $0 }), in: 0...length) { editing in
                        if !editing, let to = dragged { house.press(.seek(to: to), on: playing); dragged = nil }
                    }
                    .controlSize(.small).disabled(!playing.isSeekable).accessibilityLabel("Position")
                    .accessibilityValue(place.map { "\(Self.clock($0)) of \(Self.clock(length))" } ?? "Not known yet")
                    HStack {
                        Text(place.map(Self.clock) ?? "Place not known")
                        Spacer()
                        Text(Self.clock(length))
                    }
                    .font(.caption.monospacedDigit()).foregroundStyle(.secondary).accessibilityHidden(true)
                }
            }
        }
    }

    static func clock(_ seconds: Double) -> String {
        let whole = Int(max(0, seconds)), minutes = whole / 60
        return minutes < 60 ? String(format: "%d:%02d", minutes, whole % 60)
            : String(format: "%d:%02d:%02d", minutes / 60, minutes % 60, whole % 60)
    }
}

struct PlayButton: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    let size: CGFloat

    var body: some View {
        let isPlaying = playing.session.isPlaying, label = isPlaying ? "Pause" : "Play"
        if playing.takes(.play) {
            Button { house.press(isPlaying ? .pause : .play, on: playing) } label: {
                Image(systemName: isPlaying ? "pause.fill" : "play.fill").font(size > 40 ? .title : .title3).foregroundStyle(.tint)
                    .frame(width: size, height: size).contentShape(Rectangle())
            }
            .buttonStyle(.plain).help(label).accessibilityLabel("\(label) \(playing.screen.title)")
        }
    }
}

/// Faded where there is nothing to go to, and in its place all the same. Gone when the screen never takes it.
struct TransportButton: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    let action: TransportAction
    let symbol: String
    let label: String

    var body: some View {
        let isOffered = playing.takes(action)
        Button { house.press(action, on: playing) } label: {
            Image(systemName: symbol).foregroundStyle(isOffered ? .primary : .tertiary).frame(width: 30, height: 30).contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(!isOffered).help(label).accessibilityLabel(label)
    }
}

/// Everything in the queue, with the one that plays marked. A press plays another.
struct QueueList: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    /// False where the switch above it already says "Queue".
    let isNamed: Bool
    @State private var pointed: String?

    var body: some View {
        let items = playing.session.queue?.items ?? [], now = playing.session.queue?.currentIndex ?? -1
        VStack(alignment: .leading, spacing: 4) {
            HStack {
                if isNamed { Text("Queue").font(.callout.weight(.medium)) }
                Text(now >= 0 ? "\(now + 1) of \(items.count)" : "\(items.count)").font(.callout.monospacedDigit()).foregroundStyle(.secondary)
                Spacer()
                if playing.takesEdit("clear") { Button("Clear") { house.queue(.clear, on: playing) }.buttonStyle(.link) }
            }
            ScrollViewReader { list in
                ScrollView {
                    LazyVStack(spacing: 0) {
                        ForEach(Array(items.enumerated()), id: \.element.id) { index, entry in row(entry, index, isNow: index == now) }
                    }
                }
                .frame(height: 330)
                .onAppear { if items.indices.contains(now) { list.scrollTo(items[now].id, anchor: .center) } }
                .onChange(of: now) { _, now in if items.indices.contains(now) { withAnimation { list.scrollTo(items[now].id, anchor: .center) } } }
            }
        }
    }

    private func row(_ entry: PlayingSession.Entry, _ index: Int, isNow: Bool) -> some View {
        HStack(spacing: 8) {
            Button { house.queue(.jump, entry, on: playing) } label: {
                HStack(spacing: 8) {
                    Group {
                        if isNow { Image(systemName: "speaker.wave.2.fill").font(.caption).foregroundStyle(.tint) }
                        else { Text("\(index + 1)").font(.caption.monospacedDigit()).foregroundStyle(.secondary) }
                    }
                    .frame(width: 24)
                    Text(entry.title ?? "Untitled").fontWeight(isNow ? .semibold : .regular).lineLimit(1)
                    Spacer(minLength: 4)
                    if let length = entry.duration, length > 0, pointed != entry.id || !playing.takesEdit("remove") {
                        Text(PlaceBar.clock(length)).font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                    }
                }
                .frame(height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).allowsHitTesting(playing.takesJump && !isNow).help(entry.title ?? "")
            .accessibilityLabel("\(entry.title ?? "Untitled")\(isNow ? ", playing" : "")")
            if playing.takesEdit("remove"), !isNow, pointed == entry.id {
                Button { house.queue(.remove, entry, on: playing) } label: { Image(systemName: "xmark").font(.caption).frame(width: 24, height: 24).contentShape(Rectangle()) }
                    .buttonStyle(.plain).foregroundStyle(.secondary).help("Remove").accessibilityLabel("Remove \(entry.title ?? "Untitled")")
            }
        }
        .padding(.trailing, 6)
        .background(isNow ? AnyShapeStyle(.quaternary) : AnyShapeStyle(.clear), in: RoundedRectangle(cornerRadius: 5))
        .onHover { pointed = $0 ? entry.id : pointed == entry.id ? nil : pointed }
        .modifier(Movable(entry: entry, isOn: playing.takesEdit("reorder")) { id in
            guard let moved = playing.session.queue?.items.first(where: { $0.id == id }) else { return }
            house.queue(.move(before: entry), moved, on: playing)
        })
        .contextMenu {
            if playing.takesEdit("reorder"), !isNow, let after = playing.neighbour(1), after != entry {
                Button("Play Next") { house.queue(.move(before: after), entry, on: playing) }
            }
            if playing.takesEdit("remove"), !isNow { Button("Remove") { house.queue(.remove, entry, on: playing) } }
        }
    }

    /// Dragged onto another row, it goes before that one.
    private struct Movable: ViewModifier {
        let entry: PlayingSession.Entry
        let isOn: Bool
        let drop: (String) -> Void
        func body(content: Content) -> some View {
            if isOn {
                content.draggable(entry.id).dropDestination(for: String.self) { ids, _ in ids.first.map(drop); return !ids.isEmpty }
            } else { content }
        }
    }
}

/// The arrows, OK, Back and Home of the screen's own remote.
struct ArrowKeys: View {
    @ObservedObject var house: HouseholdScreens
    let screen: HouseholdScreen

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            Grid(horizontalSpacing: 6, verticalSpacing: 6) {
                GridRow { blank; key(.up, "chevron.up", "Up"); blank }
                GridRow {
                    key(.left, "chevron.left", "Left")
                    Button { house.key(.select, on: screen) } label: { Text("OK").font(.body.weight(.semibold)).frame(width: 52, height: 44).contentShape(Rectangle()) }
                        .buttonStyle(.plain).background(.quaternary, in: RoundedRectangle(cornerRadius: 8))
                    key(.right, "chevron.right", "Right")
                }
                GridRow { blank; key(.down, "chevron.down", "Down"); blank }
            }
            HStack(spacing: 8) {
                Button("Back") { house.key(.escape, on: screen) }
                Button("Home") { house.key(.home, on: screen) }
            }
        }
    }

    private var blank: some View { Color.clear.frame(width: 52, height: 44) }

    private func key(_ key: HouseholdScreens.Key, _ symbol: String, _ label: String) -> some View {
        Button { house.key(key, on: screen) } label: { Image(systemName: symbol).frame(width: 52, height: 44).contentShape(Rectangle()) }
            .buttonStyle(.plain).background(.quaternary.opacity(0.5), in: RoundedRectangle(cornerRadius: 8)).help(label).accessibilityLabel(label)
    }
}

/// What plays, in its own shape. The place for it is held while it loads.
struct Cover: View {
    @ObservedObject var house: HouseholdScreens
    let session: PlayingSession
    let height: CGFloat

    var body: some View {
        Picture(house: house, path: session.cover, symbol: session.currentItem?.format == "audio" ? "music.note" : "film", height: height, isFilled: height <= 60)
    }
}

/// A picture of the station's. Filled, it is cut to the place it has.
struct Picture: View {
    @ObservedObject var house: HouseholdScreens
    let path: String?
    let symbol: String
    var width: CGFloat?
    let height: CGFloat
    var isFilled = true
    @State private var image: NSImage?

    var body: some View {
        Group {
            if let image {
                if isFilled {
                    Color.clear.overlay { Image(nsImage: image).resizable().aspectRatio(contentMode: .fill) }.clipShape(RoundedRectangle(cornerRadius: 5))
                } else {
                    Image(nsImage: image).resizable().aspectRatio(contentMode: .fit).clipShape(RoundedRectangle(cornerRadius: 6))
                }
            } else {
                RoundedRectangle(cornerRadius: 5).fill(.quaternary).aspectRatio(isFilled ? nil : 1, contentMode: .fit)
                    .overlay { Image(systemName: symbol).foregroundStyle(.secondary) }
            }
        }
        .frame(width: width, height: height)
        .accessibilityHidden(true)
        .task(id: path) {
            guard let path else { image = nil; return }
            let found = await house.picture(path, points: max(width ?? height, height))
            if !Task.isCancelled { image = found }
        }
    }
}
