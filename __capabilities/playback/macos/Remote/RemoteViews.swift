import DesktopShell
import SwiftUI

/// Home's search field, and the screens that are playing something. A press on one opens its remote.
struct MediaHome: View {
    @ObservedObject var house: HouseholdScreens
    @ObservedObject var search: MediaSearch

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            MediaSearchView(search: search, house: house, isWide: false)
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

/// A row for each screen that is playing. A press on it opens the full remote. Screens with nothing on are left out.
struct ActiveScreens: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        ForEach(house.playing) { playing in
            HStack(spacing: 10) {
                Button { house.picked = playing.id; Panel.open("media") } label: {
                    HStack(spacing: 10) {
                        Cover(house: house, session: playing.session, height: 40).frame(width: 40, height: 40).clipShape(RoundedRectangle(cornerRadius: 6))
                        VStack(alignment: .leading, spacing: 1) {
                            Text(playing.session.title).font(.body.weight(.medium)).lineLimit(1)
                            Text(playing.screen.title).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help("Open the remote for \(playing.screen.title)")
                .accessibilityLabel("\(playing.session.title) on \(playing.screen.title)")
                .accessibilityHint("Opens the remote")
                HStack(spacing: 0) {
                    TransportButton(house: house, playing: playing, action: .previous, symbol: "backward.end.fill", label: "Previous")
                    PlayButton(house: house, playing: playing, size: 30)
                    TransportButton(house: house, playing: playing, action: .next, symbol: "forward.end.fill", label: "Next")
                }
            }
        }
    }
}

struct MediaPage: View {
    @ObservedObject var house: HouseholdScreens
    @ObservedObject var search: MediaSearch

    var body: some View {
        VStack(alignment: .leading, spacing: 16) {
            MediaSearchView(search: search, house: house, isWide: true)
            if let shelf = search.shelves.last {
                ShelfView(search: search, house: house, shelf: shelf).id(shelf.id)
            } else if search.text.isEmpty {
                if house.playing.isEmpty { BeforeSearch(search: search, house: house) }
                // The document row is the reader's own, and draws nothing when no document is open.
                ForEach(HomeSection.items.filter { $0.id == "reading" }) { $0.view(false) }
                if let screen = house.remote {
                    RemotePanel(house: house, screen: screen)
                } else {
                    Text(house.loaded ? "No screen or speaker is connected." : house.problem ?? "Checking the house…").foregroundStyle(.secondary)
                }
                if !house.playing.isEmpty { BeforeSearch(search: search, house: house) }
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// Everything set up in the house, three to a row. A press opens its remote.
struct DevicesPage: View {
    @ObservedObject var house: HouseholdScreens

    var body: some View {
        // What plays comes first, then the rest that can be reached.
        let on = house.screens.filter { $0.online == true }, playing = Set(house.playing.map(\.id))
        let away = house.screens.filter { $0.online != true }
        VStack(alignment: .leading, spacing: 14) {
            grid(on.filter { playing.contains($0.id) } + on.filter { !playing.contains($0.id) })
            if !away.isEmpty {
                Text("Not Connected").font(.headline).padding(.top, 4)
                grid(away)
            }
            if house.screens.isEmpty {
                Text(house.loaded ? "No devices are set up." : house.problem ?? "Checking the house…").foregroundStyle(.secondary)
            }
        }
    }

    private func grid(_ screens: [HouseholdScreen]) -> some View {
        LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 12, alignment: .leading), count: 3), alignment: .leading, spacing: 10) {
            ForEach(screens) { tile($0) }
        }
    }

    private func tile(_ screen: HouseholdScreen) -> some View {
        let isOn = screen.online == true, playing = house.playing.first { $0.id == screen.id }
        return Button { house.picked = screen.id; Panel.open("media") } label: {
            HStack(spacing: 10) {
                RoundedRectangle(cornerRadius: 8).fill(.quaternary.opacity(isOn ? 1 : 0.5)).frame(width: 40, height: 40)
                    .overlay { Image(systemName: screen.symbol).font(.title3).foregroundStyle(isOn ? .primary : .tertiary) }
                    .overlay(alignment: .bottomTrailing) {
                        if isOn { Circle().fill(.green).frame(width: 9, height: 9).offset(x: 2, y: 2) }
                    }
                VStack(alignment: .leading, spacing: 1) {
                    ViewThatFits(in: .horizontal) {
                        Text(screen.title).lineLimit(1)
                        Text(screen.shortName ?? screen.title).lineLimit(1)
                    }
                    .font(.body.weight(.medium)).foregroundStyle(isOn ? .primary : .secondary)
                    if let playing {
                        HStack(spacing: 4) {
                            Image(systemName: playing.session.isPlaying ? "play.fill" : "pause.fill").imageScale(.small).foregroundStyle(.tint)
                            Text(playing.session.title).lineLimit(1)
                        }
                        .font(.caption)
                    } else if let room = screen.room {
                        Text(room).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain).disabled(!isOn).help(isOn ? "Open the remote for \(screen.title)" : "\(screen.title) is not connected")
        .accessibilityLabel([screen.title, screen.room, playing?.session.title, isOn ? "Connected" : "Not connected"].compactMap { $0 }.joined(separator: ", "))
    }
}
