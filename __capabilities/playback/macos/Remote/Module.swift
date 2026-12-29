import DesktopCore
import DesktopShell
import SwiftUI

/// Remote control of what plays on the household's screens and speakers. Nothing plays on this Mac.
public enum Registration {
    @MainActor public static func install() {
        let house = HouseholdScreens(client: SessionClient())
        let search = MediaSearch(client: SessionClient())
        HomeSection.contribute(id: "media", title: "Library") { _ in AnyView(MediaHome(house: house, search: search)) }
        AppSection.contribute(.init(id: "media", title: "Library", symbol: "books.vertical.fill", order: 10) {
            AnyView(MediaPage(house: house, search: search))
        })
        AppSection.contribute(.init(id: "devices", title: "Devices", symbol: "macbook.and.iphone", order: 50) {
            AnyView(DevicesPage(house: house))
        })
        house.followPopover(.default)
        SessionWatch.watch { house.sessionChanged($0); search.sessionChanged($0) }
    }
}
