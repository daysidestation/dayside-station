import DesktopShell
import SwiftUI

/// Home's row for what is playing in the house. Draws nothing when nothing is.
struct PlayingRow: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        if let shown = house.shown {
            VStack(alignment: .leading, spacing: 6) {
                if house.playing.count > 1 { ScreenPicker(house: house) }
                else { Text(shown.screen.title).font(.caption).foregroundStyle(.secondary) }
                RemoteControls(house: house, playing: shown)
            }
        }
    }
}

private struct ScreenPicker: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        Picker("Screen", selection: Binding(get: { house.shown?.id ?? "" }, set: { house.picked = $0 })) {
            ForEach(house.playing) { Text($0.screen.title).tag($0.id) }
        }
        .labelsHidden().fixedSize()
    }
}

struct RemoteControls: View {
    @ObservedObject var house: HouseholdScreens
    let playing: Playing
    @State private var position: Double?
    @State private var volume: Double?

    private var length: Double { playing.session.currentItem?.duration ?? 0 }

    var body: some View {
        let session = playing.session, screen = playing.screen
        VStack(alignment: .leading, spacing: 6) {
            VStack(alignment: .leading, spacing: 1) {
                Text(session.title).font(.body.weight(.medium)).lineLimit(1).help(session.title)
                if let detail = session.detail, detail != session.title {
                    Text(detail).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            HStack(spacing: 2) {
                button(.previous, "backward.end.fill", "Previous")
                button(.skip(-15), "gobackward.15", "Back 15 seconds")
                button(session.isPlaying ? .pause : .play, session.isPlaying ? "pause.fill" : "play.fill",
                       session.isPlaying ? "Pause" : "Play", large: true)
                button(.skip(15), "goforward.15", "Forward 15 seconds")
                button(.next, "forward.end.fill", "Next")
                Spacer(minLength: 6)
                if length > 0 {
                    Text("\(Self.clock(position ?? session.position ?? 0)) of \(Self.clock(length))")
                        .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
                }
            }
            if length > 0, screen.takes("seekAbs") {
                Slider(value: Binding(get: { min(length, position ?? session.position ?? 0) }, set: { position = $0 }), in: 0...length) { editing in
                    if !editing, let to = position { finish(house.press(.seek(to: to), on: screen)) { position = nil } }
                }
                .controlSize(.small).accessibilityLabel("Position")
            }
            if screen.takesVolume, let level = session.config?.volume {
                HStack(spacing: 6) {
                    Image(systemName: "speaker.wave.2").foregroundStyle(.secondary).accessibilityHidden(true)
                    Slider(value: Binding(get: { volume ?? level }, set: { volume = $0 }), in: 0...100) { editing in
                        if !editing, let to = volume { finish(house.setVolume(Int(to.rounded()), on: screen)) { volume = nil } }
                    }
                    .controlSize(.small).accessibilityLabel("Volume")
                }
            }
            if let problem = house.problem { Text(problem).font(.caption).foregroundStyle(.secondary) }
        }
        // A slider half moved on one screen says nothing about another.
        .id(playing.id)
    }

    /// Holds the slider where it was let go until the screen has answered.
    private func finish(_ sent: Task<Void, Never>?, then release: @escaping @MainActor () -> Void) {
        Task { await sent?.value; release() }
    }

    @ViewBuilder private func button(_ action: TransportAction, _ symbol: String, _ label: String, large: Bool = false) -> some View {
        if playing.screen.takes(action.word) {
            Button { house.press(action, on: playing.screen) } label: {
                Image(systemName: symbol).font(large ? .title2 : .body)
                    .frame(width: large ? 38 : 30, height: 30).contentShape(Rectangle())
            }
            .buttonStyle(.borderless).help(label).accessibilityLabel(label)
        }
    }

    static func clock(_ seconds: Double) -> String {
        let whole = Int(max(0, seconds)), minutes = whole / 60
        return minutes < 60 ? String(format: "%d:%02d", minutes, whole % 60)
            : String(format: "%d:%02d:%02d", minutes / 60, minutes % 60, whole % 60)
    }
}

struct NowPlayingPage: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            // The document row is the reader's own, and draws nothing when no document is open.
            ForEach(HomeSection.items.filter { $0.id != "playing" }) { $0.view() }
            ForEach(house.playing) { playing in
                VStack(alignment: .leading, spacing: 6) {
                    Text(playing.screen.title).font(.headline)
                    RemoteControls(house: house, playing: playing)
                }
                Divider()
            }
            if house.playing.isEmpty {
                Text(house.loaded ? "No video or music is playing in the house." : house.problem ?? "Checking the house…")
                    .foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: 520, alignment: .leading)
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
