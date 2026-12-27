import DesktopShell
import SwiftUI

public enum Registration {
    @MainActor public static func install() {
        AppSection.contribute(.init(id: "this-mac", title: "This Mac", symbol: "laptopcomputer", order: 40) {
            AnyView(ThisMacPage())
        })
    }
}
