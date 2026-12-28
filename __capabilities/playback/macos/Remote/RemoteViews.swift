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
            MediaSearchView(search: search, house: house, limit: 40)
            if search.results.isEmpty {
                // The document row is the reader's own, and draws nothing when no document is open.
                ForEach(HomeSection.items.filter { $0.id == "reading" }) { $0.view() }
                if let screen = house.remote {
                    RemotePanel(house: house, screen: screen)
                } else {
                    Text(house.loaded ? "No screen or speaker is connected." : house.problem ?? "Checking the house…").foregroundStyle(.secondary)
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
