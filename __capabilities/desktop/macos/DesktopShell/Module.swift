import AppKit
import SwiftUI
public enum Registration {
    @MainActor package static var content: ((Profile, String) -> AnyView)?
    @MainActor package static var companion: (() -> Void)?
    public static func install() {}
    @MainActor public static func run() {
        if let companion { companion(); return }
            let app = NSApplication.shared
            app.setActivationPolicy(.accessory)
            guard let profile = try? Profile.load(), let id = Bundle.main.bundleIdentifier else { return }
            let bar = LinksMenu(profile: profile, bundleID: id)
            withExtendedLifetime(bar) { app.run() }
    }
}

@MainActor final class LinksMenu: NSObject {
    let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    let popover = NSPopover()
    let shortcuts: DesktopShortcuts
    let defaults: UserDefaults
    let profile: Profile
    let id: String
    init(profile: Profile, bundleID: String) {
        self.profile = profile
        self.id = bundleID
        defaults = UserDefaults(suiteName: bundleID) ?? .standard
        shortcuts = DesktopShortcuts(profile: profile, bundleID: bundleID)
        super.init()
        item.button?.title = profile.label
        item.button?.target = self
        item.button?.action = #selector(toggle)
        popover.behavior = .transient
        popover.contentViewController = NSHostingController(rootView: LinksView(menu: self, server: defaults.string(forKey: "server") ?? profile.serverURL?.absoluteString ?? ""))
        shortcuts.perform = { [weak self] action in
            if let path = action.path { self?.open(path) } else if action.id == "menu" || self?.popover.isShown == false { self?.toggle() }
        }
    }
    @objc func toggle() {
        if popover.isShown { popover.performClose(nil) }
        else if let button = item.button { popover.show(relativeTo: button.bounds, of: button, preferredEdge: .minY) }
    }
    func open(_ path: String) {
        guard let server = ServerOrigin.parse(defaults.string(forKey: "server") ?? profile.serverURL?.absoluteString ?? ""),
              let url = ServerOrigin.link(path, at: server) else { toggle(); return }
        NSWorkspace.shared.open(url)
    }
}

struct LinksView: View {
    unowned let menu: LinksMenu
    @State var server: String
    var body: some View {
        VStack(alignment: .leading) {
            if let content = Registration.content { content(menu.profile, menu.id) }
            else {
            TextField("HTTPS server", text: $server)
            Button("Save") { menu.defaults.set(server, forKey: "server") }.disabled(ServerOrigin.parse(server) == nil)
            }
            ForEach(menu.profile.links) { link in Button(link.label) { menu.open(link.path) } }
            ShortcutSettings(shortcuts: menu.shortcuts)
            Button("Quit") { NSApplication.shared.terminate(nil) }
        }.padding().frame(width: 340)
    }
}
