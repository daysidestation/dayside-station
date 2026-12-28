import AppKit
import CoreAudio
import CoreBluetooth
import IOBluetooth

struct Monitor: Identifiable, Equatable {
    let id: CGDirectDisplayID
    let name: String
    /// Where macOS has it, with y pointing up.
    let frame: CGRect
    let detail: String

    @MainActor static func connected() -> [Monitor] {
        var ids = [CGDirectDisplayID](repeating: 0, count: 16), count: UInt32 = 0
        CGGetOnlineDisplayList(16, &ids, &count)
        return NSScreen.screens.compactMap { screen in
            guard let id = (screen.deviceDescription[NSDeviceDescriptionKey("NSScreenNumber")] as? NSNumber)?.uint32Value else { return nil }
            let mode = CGDisplayCopyDisplayMode(id)
            let mirrored = ids.prefix(Int(count)).filter { CGDisplayMirrorsDisplay($0) == id }.count
            var parts = ["\(mode?.pixelWidth ?? 0) × \(mode?.pixelHeight ?? 0)"]
            if let rate = mode?.refreshRate, rate > 0 { parts.append("\(Int(rate.rounded())) Hz") }
            if mirrored > 0 { parts.append(mirrored == 1 ? "shown on one more monitor" : "shown on \(mirrored) more monitors") }
            return Monitor(id: id, name: screen.localizedName, frame: screen.frame, detail: parts.joined(separator: ", "))
        }
    }
}

struct SoundDevice: Identifiable, Hashable {
    let id: AudioDeviceID
    let name: String

    enum Side {
        case output, input
        var scope: AudioObjectPropertyScope { self == .output ? kAudioDevicePropertyScopeOutput : kAudioDevicePropertyScopeInput }
        var standard: AudioObjectPropertySelector {
            self == .output ? kAudioHardwarePropertyDefaultOutputDevice : kAudioHardwarePropertyDefaultInputDevice
        }
    }

    private static func address(_ selector: AudioObjectPropertySelector,
                                _ scope: AudioObjectPropertyScope = kAudioObjectPropertyScopeGlobal) -> AudioObjectPropertyAddress {
        AudioObjectPropertyAddress(mSelector: selector, mScope: scope, mElement: kAudioObjectPropertyElementMain)
    }

    static func all(_ side: Side) -> [SoundDevice] {
        var list = address(kAudioHardwarePropertyDevices), size: UInt32 = 0
        let system = AudioObjectID(kAudioObjectSystemObject)
        guard AudioObjectGetPropertyDataSize(system, &list, 0, nil, &size) == noErr, size > 0 else { return [] }
        var ids = [AudioDeviceID](repeating: 0, count: Int(size) / MemoryLayout<AudioDeviceID>.size)
        guard AudioObjectGetPropertyData(system, &list, 0, nil, &size, &ids) == noErr else { return [] }
        return ids.compactMap { id in
            var streams = address(kAudioDevicePropertyStreams, side.scope), bytes: UInt32 = 0
            guard AudioObjectGetPropertyDataSize(id, &streams, 0, nil, &bytes) == noErr, bytes > 0 else { return nil }
            var name = address(kAudioObjectPropertyName), text: Unmanaged<CFString>?
            var length = UInt32(MemoryLayout<Unmanaged<CFString>?>.size)
            guard AudioObjectGetPropertyData(id, &name, 0, nil, &length, &text) == noErr, let text else { return nil }
            return SoundDevice(id: id, name: text.takeRetainedValue() as String)
        }
    }

    static func chosen(_ side: Side) -> AudioDeviceID {
        var which = address(side.standard), id = AudioDeviceID(0), size = UInt32(MemoryLayout<AudioDeviceID>.size)
        AudioObjectGetPropertyData(AudioObjectID(kAudioObjectSystemObject), &which, 0, nil, &size, &id)
        return id
    }

    static func choose(_ device: AudioDeviceID, _ side: Side) -> Bool {
        var which = address(side.standard), id = device
        return AudioObjectSetPropertyData(AudioObjectID(kAudioObjectSystemObject), &which, 0, nil,
                                          UInt32(MemoryLayout<AudioDeviceID>.size), &id) == noErr
    }
}

/// Whether macOS lets this app see Bluetooth. Reading the devices before macOS has asked holds up the whole app until
/// the question is answered, so they are read only after a yes.
@MainActor final class BluetoothAccess: NSObject, ObservableObject, CBCentralManagerDelegate {
    @Published private(set) var state = CBManager.authorization
    private var manager: CBCentralManager?

    func ask() {
        manager = CBCentralManager(delegate: self, queue: .main, options: [CBCentralManagerOptionShowPowerAlertKey: false])
    }

    nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
        MainActor.assumeIsolated { state = CBManager.authorization }
    }
}

struct BluetoothItem: Identifiable, Equatable {
    let id: String
    let name: String
    let connected: Bool

    static func paired() -> [BluetoothItem] {
        (IOBluetoothDevice.pairedDevices() as? [IOBluetoothDevice] ?? []).compactMap { device in
            guard let id = device.addressString else { return nil }
            return BluetoothItem(id: id, name: device.name ?? id, connected: device.isConnected())
        }
        .sorted { ($0.connected ? 0 : 1, $0.name) < ($1.connected ? 0 : 1, $1.name) }
    }

    /// Takes seconds when the device is off, so never on the main thread.
    static func set(_ id: String, connected: Bool) async -> Bool {
        await withCheckedContinuation { done in
            DispatchQueue.global(qos: .userInitiated).async {
                let device = IOBluetoothDevice(addressString: id)
                done.resume(returning: (connected ? device?.openConnection() : device?.closeConnection()) == kIOReturnSuccess)
            }
        }
    }
}
