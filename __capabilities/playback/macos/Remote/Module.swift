import DesktopCore
import DesktopShell
import SwiftUI

/// Remote control of what plays on the household's screens and speakers. Nothing plays on this Mac.
public enum Registration {
    @MainActor public static func install() {
        let house = HouseholdScreens(client: SessionClient())
        HomeSection.contribute(id: "playing") { AnyView(PlayingRow(house: house)) }
        AppSection.contribute(.init(id: "now", title: "Now Playing", symbol: "play.fill", order: 10) {
            AnyView(NowPlayingPage(house: house))
        })
        AppSection.contribute(.init(id: "devices", title: "Devices", symbol: "macbook.and.iphone", order: 50) {
            AnyView(DevicesPage(house: house))
        })
        house.followPopover(.default)
        SessionWatch.watch { house.sessionChanged($0) }
    }
}
