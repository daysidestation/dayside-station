import DesktopShell
import SwiftUI

/// Home's search field, and the screens that are playing something. A press on one opens its remote.
struct MediaHome: View {
    @ObservedObject var house: HouseholdScreens
    @ObservedObject var search: MediaSearch

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            MediaSearchView(search: search, house: house, limit: 5)
            if !house.playing.isEmpty { Text("Now Playing").font(.headline).padding(.top, 4) }
            ActiveScreens(house: house)
            Trouble(house: house)
        }
    }
}

/// Why the last command did not work. Said once, since it names the screen.
struct Trouble: View {
    @ObservedObject var house: HouseholdScreens
    var body: some View {
        if let trouble = house.trouble { Text(trouble).font(.callout).foregroundStyle(.secondary) }
    }
}

/// One line for each screen that is playing. Screens with nothing on are left out.
struct ActiveScreens: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        ForEach(house.playing) { playing in
            let isOpen = house.picked == playing.id
            VStack(alignment: .leading, spacing: 6) {
                HStack(spacing: 8) {
                    Button { house.picked = isOpen ? nil : playing.id } label: {
                        HStack(spacing: 8) {
                            Image(systemName: isOpen ? "chevron.down" : "chevron.right").font(.caption).foregroundStyle(.secondary)
                                .frame(width: 10).accessibilityHidden(true)
                            VStack(alignment: .leading, spacing: 1) {
                                Text(playing.screen.title).font(.body.weight(.medium)).lineLimit(1)
                                if !isOpen { Text(playing.session.title).font(.caption).foregroundStyle(.secondary).lineLimit(1) }
                            }
                            Spacer(minLength: 0)
                        }
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(playing.screen.title), \(playing.session.title)")
                    .accessibilityHint(isOpen ? "Closes the remote" : "Opens the remote")
                    let action: TransportAction = playing.session.isPlaying ? .pause : .play
                    if !isOpen, playing.screen.takes(action.word) {
                        Button { house.press(action, on: playing.screen) } label: {
                            Image(systemName: playing.session.isPlaying ? "pause.fill" : "play.fill").frame(width: 30, height: 30)
                                .contentShape(Rectangle())
                        }
                        .buttonStyle(.borderless)
                        .accessibilityLabel("\(playing.session.isPlaying ? "Pause" : "Play") \(playing.screen.title)")
                    }
                }
                if isOpen { RemoteControls(house: house, playing: playing).padding(.leading, 18).padding(.bottom, 10) }
            }
        }
    }
}

struct RemoteControls: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    /// There is room for the volume beside the buttons.
    var wide = false
    @State private var position: Double?
    @State private var volume: Double?
    @State private var drags = 0

    private var length: Double { playing.session.currentItem?.duration ?? 0 }

    var body: some View {
        let session = playing.session, screen = playing.screen
        VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
                Text(session.title).font(wide ? .title3.weight(.semibold) : .body.weight(.medium)).lineLimit(1).help(session.title)
                if let detail = session.detail, detail != session.title {
                    Text(detail).font(wide ? .callout : .caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            HStack(spacing: 2) {
                button(.previous, "backward.end.fill", "Previous")
                button(.skip(-15), "gobackward.15", "Back 15 seconds")
                button(session.isPlaying ? .pause : .play, session.isPlaying ? "pause.fill" : "play.fill",
                       session.isPlaying ? "Pause" : "Play", large: true)
                button(.skip(15), "goforward.15", "Forward 15 seconds")
                button(.next, "forward.end.fill", "Next")
                if screen.capabilities != nil { button(.stop, "stop.fill", "Stop") }
                if wide { volumeSlider.frame(width: 150).padding(.leading, 14) }
                Spacer(minLength: 6)
                if length > 0 {
                    Text("\(Self.clock(position ?? session.position ?? 0)) of \(Self.clock(length))")
                        .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            if length > 0, screen.takes("seekAbs") {
                Slider(value: Binding(get: { min(length, position ?? session.position ?? 0) }, set: { position = $0 }), in: 0...length) { editing in
                    drags += 1
                    if !editing, let to = position { finish(house.press(.seek(to: to), on: screen)) { position = nil } }
                }
                .controlSize(.small).accessibilityLabel("Position")
            }
            if !wide { volumeSlider }
        }
        // A slider half moved on one screen says nothing about another.
        .id(playing.id)
    }

    @ViewBuilder private var volumeSlider: some View {
        let screen = playing.screen
        if screen.takesVolume, let level = playing.session.config?.volume {
            HStack(spacing: 6) {
                Image(systemName: "speaker.wave.2").foregroundStyle(.secondary).accessibilityHidden(true)
                Slider(value: Binding(get: { volume ?? level }, set: { volume = $0 }), in: 0...100) { editing in
                    drags += 1
                    if !editing, let to = volume { finish(house.setVolume(Int(to.rounded()), on: screen)) { volume = nil } }
                }
                .controlSize(.small).accessibilityLabel("Volume")
            }
        }
    }

    /// Holds the slider where it was let go until the screen has answered, or until it is moved again.
    private func finish(_ sent: Task<Void, Never>?, then release: @escaping @MainActor () -> Void) {
        let mine = drags
        Task { await sent?.value; if drags == mine { release() } }
    }

    @ViewBuilder private func button(_ action: TransportAction, _ symbol: String, _ label: String, large: Bool = false) -> some View {
        if playing.screen.takes(action.word) {
            Button { house.press(action, on: playing.screen) } label: {
                Image(systemName: symbol).font(large ? .title2 : .body)
                    .frame(width: large ? 38 : 30, height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.plain).foregroundStyle(large ? AnyShapeStyle(.tint) : AnyShapeStyle(.secondary)).help(label).accessibilityLabel(label)
        }
    }

    static func clock(_ seconds: Double) -> String {
        let whole = Int(max(0, seconds)), minutes = whole / 60
        return minutes < 60 ? String(format: "%d:%02d", minutes, whole % 60)
            : String(format: "%d:%02d:%02d", minutes / 60, minutes % 60, whole % 60)
    }
}

struct MediaPage: View {
    @ObservedObject var house: HouseholdScreens
    @ObservedObject var search: MediaSearch

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            MediaSearchView(search: search, house: house, limit: 40)
            if search.results.isEmpty {
                // The document row is the reader's own, and draws nothing when no document is open.
                ForEach(HomeSection.items.filter { $0.id != "media" }) { $0.view() }
                Trouble(house: house)
                ForEach(house.playing) { playing in
                    VStack(alignment: .leading, spacing: 6) {
                        Text(playing.screen.title).font(.callout).foregroundStyle(.secondary)
                        RemoteControls(house: house, playing: playing, wide: true)
                    }
                    Divider()
                }
                if house.playing.isEmpty {
                    Text(house.loaded ? "Nothing is playing in the house." : house.problem ?? "Checking the house…").foregroundStyle(.secondary)
                }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct DevicesPage: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(house.screens) { screen in
                HStack(spacing: 10) {
                    Circle().strokeBorder(screen.online == true ? .green : .secondary, lineWidth: screen.online == true ? 4 : 1.5)
                        .frame(width: 8, height: 8).accessibilityHidden(true)
                    VStack(alignment: .leading, spacing: 1) {
                        Text(screen.title).font(.body.weight(.medium))
                        Text(detail(screen)).font(.caption).foregroundStyle(.secondary)
                    }
                    Spacer()
                    if let playing = house.playing.first(where: { $0.id == screen.id }) {
                        Text(playing.session.title).font(.callout).lineLimit(1)
                    }
                }
                .padding(.vertical, 7)
                .accessibilityElement(children: .combine)
                Divider()
            }
            if house.screens.isEmpty {
                Text(house.loaded ? "No devices are set up." : house.problem ?? "Checking the house…").foregroundStyle(.secondary)
            }
        }
    }

    private func detail(_ screen: HouseholdScreen) -> String {
        let state = switch screen.online { case true?: "Connected"; case false?: "Not connected"; case nil: "Not heard from" }
        return [screen.room, state].compactMap { $0 }.joined(separator: ". ")
    }
}
