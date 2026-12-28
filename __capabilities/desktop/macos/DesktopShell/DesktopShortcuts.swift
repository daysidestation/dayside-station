import AppKit
import Carbon
import SwiftUI

@MainActor package final class DesktopShortcuts: ObservableObject {
    package struct Action: Identifiable {
        package let id: String
        package let label: String
        package var path: String? = nil
        /// Run on a press, for an action whose feature handles it. Others go to `perform` on the menu.
        package var run: (@MainActor () -> Void)? = nil
    }

    struct BindingValue: Codable, Hashable {
        var key = 0
        var command = false
        var option = false
        var control = false
        var shift = false

        var modifiers: UInt32 {
            (command ? UInt32(cmdKey) : 0) | (option ? UInt32(optionKey) : 0) |
            (control ? UInt32(controlKey) : 0) | (shift ? UInt32(shiftKey) : 0)
        }

        var label: String {
            guard key > 0 else { return "None" }
            return (control ? "⌃" : "") + (option ? "⌥" : "") + (shift ? "⇧" : "") +
                (command ? "⌘" : "") + "F\(key)"
        }
    }

    static let keyCodes = [
        kVK_F1, kVK_F2, kVK_F3, kVK_F4, kVK_F5, kVK_F6, kVK_F7, kVK_F8, kVK_F9, kVK_F10,
        kVK_F11, kVK_F12, kVK_F13, kVK_F14, kVK_F15, kVK_F16, kVK_F17, kVK_F18, kVK_F19, kVK_F20,
    ]
    /// The function keys macOS uses itself, such as F14 and F15 for brightness. It lets an app register them all the
    /// same, and then the press may never arrive.
    static var keptByMacOS: () -> Set<BindingValue> = {
        var list: Unmanaged<CFArray>?
        guard CopySymbolicHotKeys(&list) == noErr, let all = list?.takeRetainedValue() as? [[String: Any]] else { return [] }
        return Set(all.compactMap { one in
            guard one[kHISymbolicHotKeyEnabled as String] as? Bool == true, let code = one[kHISymbolicHotKeyCode as String] as? Int,
                  let index = keyCodes.firstIndex(of: code), let modifiers = one[kHISymbolicHotKeyModifiers as String] as? Int else { return nil }
            func has(_ key: Int) -> Bool { modifiers & key != 0 }
            return BindingValue(key: index + 1, command: has(cmdKey), option: has(optionKey), control: has(controlKey), shift: has(shiftKey))
        })
    }

    /// The ones without a modifier, for the line that asks for a key: macOS may take the press before the app sees it.
    static var keptAlone: String? {
        let keys = keptByMacOS().filter { $0.modifiers == 0 }.map(\.key).sorted().map { "F\($0)" }
        return keys.isEmpty ? nil : "macOS uses \(keys.formatted(.list(type: .and))) itself."
    }

    private static let signature: OSType = 0x4441594C
    let actions: [Action]

    @Published private(set) var values: [String: BindingValue] = [:]
    @Published private(set) var conflicts: Set<String> = []
    package var perform: ((Action) -> Void)?
    package var release: ((Action) -> Void)?
    package var registrationRemoved: ((String) -> Void)?

    private var registrations: [String: (id: UInt32, reference: EventHotKeyRef)] = [:]
    private var handler: EventHandlerRef?
    private var nextID: UInt32 = 0
    private let defaults: UserDefaults
    package private(set) static var contributions: [Action] = []
    private static var suggestions: [String: BindingValue] = [:]
    package static func contribute(id: String, label: String, key: Int? = nil, run: (@MainActor () -> Void)? = nil) {
        contributions.append(Action(id: id, label: label, run: run))
        if let key { suggestions[id] = BindingValue(key: key) }
    }

    package init(profile: Profile, bundleID: String) {
        defaults = UserDefaults(suiteName: bundleID) ?? .standard
        var actions = [Action(id: "menu", label: "Open Dayside")]
        actions += Self.contributions
        if profile.capabilities.contains("links") {
            actions += profile.links.map { Action(id: "link:\($0.id)", label: $0.label, path: $0.path) }
        }
        self.actions = actions
        installHandler()
        var saved = defaults.data(forKey: "global-shortcuts")
            .flatMap { try? JSONDecoder().decode([String: BindingValue].self, from: $0) } ?? [:]
        for (id, value) in Self.suggestions where saved[id] == nil && !saved.values.contains(value) {
            saved[id] = value
        }
        for action in actions {
            if let value = saved[action.id], value.key != 0 {
                values[action.id] = value
                if !register(value, for: action.id) { conflicts.insert(action.id) }
            }
        }
    }

    func update(_ value: BindingValue, action: Action) -> String? {
        guard handler != nil || value.key == 0 else { return "Global shortcuts are unavailable in this session." }
        if let owner = values.first(where: { $0.key != action.id && $0.value == value && value.key != 0 }),
           let label = actions.first(where: { $0.id == owner.key })?.label {
            return "\(value.label) is already assigned to \(label)."
        }
        if value.key > 0, Self.keptByMacOS().contains(value) {
            return "macOS uses \(value.label) itself. Choose another key, or turn that off under Keyboard Shortcuts in System Settings."
        }
        if value.key > 0, (values[action.id] != value || registrations[action.id] == nil),
           !register(value, for: action.id) {
            return "macOS couldn’t register \(value.label). Try a different key or modifier."
        }
        if value.key == 0 {
            unregister(action.id)
            values.removeValue(forKey: action.id)
        } else {
            values[action.id] = value
        }
        conflicts.remove(action.id)
        var persisted = values
        for id in Self.suggestions.keys where persisted[id] == nil { persisted[id] = .init() }
        if let data = try? JSONEncoder().encode(persisted) { defaults.set(data, forKey: "global-shortcuts") }
        return nil
    }

    private func installHandler() {
        let events = [kEventHotKeyPressed, kEventHotKeyReleased].map {
            EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32($0))
        }
        InstallEventHandler(GetApplicationEventTarget(), { _, event, context in
            guard let event, let context else { return OSStatus(eventNotHandledErr) }
            var id = EventHotKeyID()
            let result = GetEventParameter(event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID),
                                           nil, MemoryLayout<EventHotKeyID>.size, nil, &id)
            guard result == noErr, id.signature == 0x4441594C else { return OSStatus(eventNotHandledErr) }
            let object = Unmanaged<DesktopShortcuts>.fromOpaque(context).takeUnretainedValue()
            let number = id.id
            let pressed = GetEventKind(event) == UInt32(kEventHotKeyPressed)
            Task { @MainActor in object.dispatch(number, pressed: pressed) }
            return noErr
        }, events.count, events, Unmanaged.passUnretained(self).toOpaque(), &handler)
    }

    private func dispatch(_ id: UInt32, pressed: Bool) {
        guard let registered = registrations.first(where: { $0.value.id == id }),
              let action = actions.first(where: { $0.id == registered.key }) else { return }
        if let run = action.run {
            if pressed { run() }
        } else if pressed { perform?(action) }
        else { release?(action) }
    }

    private func register(_ value: BindingValue, for action: String) -> Bool {
        guard handler != nil, Self.keyCodes.indices.contains(value.key - 1), !Self.keptByMacOS().contains(value) else { return false }
        nextID &+= 1
        let id = nextID
        var reference: EventHotKeyRef?
        let result = RegisterEventHotKey(UInt32(Self.keyCodes[value.key - 1]), value.modifiers,
                                         EventHotKeyID(signature: Self.signature, id: id),
                                         GetApplicationEventTarget(), 0, &reference)
        guard result == noErr, let reference else { return false }
        unregister(action)
        registrations[action] = (id, reference)
        return true
    }

    private func unregister(_ id: String) {
        guard let entry = registrations.removeValue(forKey: id) else { return }
        UnregisterEventHotKey(entry.reference)
        registrationRemoved?(id)
    }

    func suspendBindings() {
        for key in Array(registrations.keys) { unregister(key) }
    }

    func resumeBindings() {
        for (id, value) in values where registrations[id] == nil {
            if register(value, for: id) { conflicts.remove(id) }
            else { conflicts.insert(id) }
        }
    }

    package func close() {
        for key in Array(registrations.keys) { unregister(key) }
        if let handler { RemoveEventHandler(handler); self.handler = nil }
    }
}

package struct ShortcutSettings: View {
    package init(shortcuts: DesktopShortcuts) { self.shortcuts = shortcuts }
    @ObservedObject var shortcuts: DesktopShortcuts
    @State private var recording: DesktopShortcuts.Action?
    @State private var monitor: Any?
    @State private var message: String?
    @State private var kept: String?

    package var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Text(message ?? (recording == nil ? "Select a binding and press a function key." : ["Press F1–F20 with any modifiers. Esc cancels.", kept].compactMap { $0 }.joined(separator: " ")))
                .font(.callout)
                .foregroundStyle(.secondary)
                .accessibilityAddTraits(.updatesFrequently)
            VStack(spacing: 0) {
                ForEach(Array(shortcuts.actions.enumerated()), id: \.element.id) { index, action in
                    if index > 0 { Divider().padding(.leading, 12) }
                    row(action)
                }
            }
            .background(.quaternary.opacity(0.45), in: RoundedRectangle(cornerRadius: 10))
            .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.quaternary))
        }
        .onDisappear { stopRecording() }
        .onReceive(NotificationCenter.default.publisher(for: NSPopover.willCloseNotification)) { _ in
            stopRecording()
        }
    }

    private func row(_ action: DesktopShortcuts.Action) -> some View {
        let active = recording?.id == action.id
        let value = shortcuts.values[action.id]
        return HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
                Text(action.label).font(.body)
                if shortcuts.conflicts.contains(action.id) {
                    Text("Unavailable").font(.caption).foregroundStyle(.secondary)
                }
            }
            Spacer(minLength: 4)
            Button {
                if active { stopRecording() }
                else { startRecording(action) }
            } label: {
                Text(active ? "Press key" : value?.label ?? "Assign")
                    .font(.system(.callout, design: .monospaced, weight: .medium))
                    .foregroundStyle(active ? Color.accentColor : value == nil ? Color.secondary : Color.primary)
                    .padding(.horizontal, 9)
                    .padding(.vertical, 4)
                    .background(.quaternary, in: RoundedRectangle(cornerRadius: 5))
            }
            .buttonStyle(.borderless)
            .accessibilityLabel("Shortcut for \(action.label)")
            .accessibilityValue(active ? "Recording" : value?.label ?? "Unassigned")
            if value != nil {
                Button {
                    stopRecording()
                    message = shortcuts.update(.init(), action: action)
                } label: {
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }
                .buttonStyle(.borderless)
                .help("Remove shortcut")
                .accessibilityLabel("Remove shortcut for \(action.label)")
            }
        }
        .padding(.horizontal, 12)
        .frame(minHeight: 36)
    }

    private func startRecording(_ action: DesktopShortcuts.Action) {
        stopRecording()
        message = nil
        recording = action
        kept = DesktopShortcuts.keptAlone
        shortcuts.suspendBindings()
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { event in
            if event.keyCode == kVK_Escape {
                stopRecording()
                return nil
            }
            guard let index = DesktopShortcuts.keyCodes.firstIndex(of: Int(event.keyCode)) else {
                message = "Choose a function key from F1 through F20."
                return nil
            }
            let flags = event.modifierFlags
            let value = DesktopShortcuts.BindingValue(key: index + 1, command: flags.contains(.command),
                option: flags.contains(.option), control: flags.contains(.control), shift: flags.contains(.shift))
            stopRecording()
            message = shortcuts.update(value, action: action)
            return nil
        }
        if monitor == nil {
            stopRecording()
            message = "Key recording is unavailable."
        }
    }

    private func stopRecording() {
        guard recording != nil else { return }
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        recording = nil
        message = nil
        shortcuts.resumeBindings()
    }
}
