import CoreAudio
import DesktopShell
import SwiftUI

/// Where each monitor goes in a drawing of the given size, as they stand on the desk.
func monitorLayout(_ frames: [CGRect], in size: CGSize) -> [CGRect] {
    guard let first = frames.first else { return [] }
    let all = frames.dropFirst().reduce(first) { $0.union($1) }
    let scale = min(size.width / max(1, all.width), size.height / max(1, all.height))
    return frames.map {
        CGRect(x: ($0.minX - all.minX) * scale, y: (all.maxY - $0.maxY) * scale, width: $0.width * scale, height: $0.height * scale)
    }
}

@MainActor struct ThisMacPage: View {
    @State private var monitors: [Monitor] = []
    @State private var picked: CGDirectDisplayID?
    @StateObject private var access = BluetoothAccess()
    @State private var bluetooth: [BluetoothItem] = []
    @State private var changing: String?
    @State private var problem: String?
    @State private var outputs: [SoundDevice] = []
    @State private var inputs: [SoundDevice] = []
    @State private var output: AudioDeviceID = 0
    @State private var input: AudioDeviceID = 0

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            map
            HStack(alignment: .top, spacing: 28) {
                VStack(alignment: .leading, spacing: 6) {
                    Text("Bluetooth").font(.headline)
                    ForEach(bluetooth) { row($0) }
                    bluetoothNote
                    if let problem { Text(problem).font(.caption).foregroundStyle(.secondary) }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                VStack(alignment: .leading, spacing: 8) {
                    Text("Sound").font(.headline)
                    sound("Output", outputs, $output, .output)
                    sound("Input", inputs, $input, .input)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
        }
        .task {
            // Devices come and go while the page is open.
            while !Task.isCancelled {
                read()
                do { try await Task.sleep(for: .seconds(3)) } catch { return }
            }
        }
    }

    private var map: some View {
        VStack(alignment: .leading, spacing: 8) {
            let places = monitorLayout(monitors.map(\.frame), in: CGSize(width: 460, height: 170))
            ZStack(alignment: .topLeading) {
                ForEach(Array(zip(monitors, places)), id: \.0.id) { monitor, place in
                    let isPicked = monitor.id == shown?.id
                    Button { picked = monitor.id } label: {
                        Text(monitor.name).font(.caption).multilineTextAlignment(.center).padding(3)
                            .frame(width: max(1, place.width - 4), height: max(1, place.height - 4))
                            .overlay(RoundedRectangle(cornerRadius: 5).strokeBorder(isPicked ? .primary : .secondary, lineWidth: isPicked ? 2.5 : 1))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isPicked ? .isSelected : [])
                    .offset(x: place.minX, y: place.minY)
                }
            }
            .frame(width: 460, height: 170, alignment: .topLeading)
            HStack {
                if let shown {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(shown.name).font(.body.weight(.medium))
                        Text(shown.detail).font(.caption).foregroundStyle(.secondary)
                    }
                }
                Spacer()
                ForEach(HeaderMenu.items.filter { $0.id == "reading-monitor" }) { item in Button(item.title, action: item.action) }
            }
        }
    }

    private var shown: Monitor? { monitors.first { $0.id == picked } ?? monitors.first }

    private func row(_ item: BluetoothItem) -> some View {
        HStack {
            VStack(alignment: .leading, spacing: 1) {
                Text(item.name).font(.body.weight(.medium)).lineLimit(1)
                Text(item.connected ? "Connected" : "Not connected").font(.caption).foregroundStyle(.secondary)
            }
            Spacer()
            if changing == item.id { ProgressView().controlSize(.small) }
            else {
                Button(item.connected ? "Disconnect" : "Connect") { change(item) }.disabled(changing != nil)
                    .accessibilityLabel("\(item.connected ? "Disconnect" : "Connect") \(item.name)")
            }
        }
        .frame(minHeight: 34)
    }

    private func sound(_ title: String, _ devices: [SoundDevice], _ chosen: Binding<AudioDeviceID>, _ side: SoundDevice.Side) -> some View {
        HStack {
            Text(title).frame(width: 52, alignment: .leading)
            Picker(title, selection: Binding(get: { chosen.wrappedValue }, set: { id in
                if SoundDevice.choose(id, side) { chosen.wrappedValue = id }
            })) {
                ForEach(devices) { Text($0.name).tag($0.id) }
            }
            .labelsHidden().frame(maxWidth: 200)
        }
    }

    @ViewBuilder private var bluetoothNote: some View {
        switch access.state {
        case .allowedAlways:
            if bluetooth.isEmpty { Text("Nothing is paired with this Mac.").foregroundStyle(.secondary) }
        case .notDetermined:
            Text("macOS asks you before Dayside can see them.").foregroundStyle(.secondary)
            Button("Show Devices…") { Panel.close(); access.ask() }
        default:
            Text("macOS does not let Dayside see them.").foregroundStyle(.secondary)
            Button("Open System Settings") {
                Panel.close()
                if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Bluetooth") { NSWorkspace.shared.open(url) }
            }
        }
    }

    private func change(_ item: BluetoothItem) {
        changing = item.id
        problem = nil
        Task {
            let done = await BluetoothItem.set(item.id, connected: !item.connected)
            changing = nil
            if !done { problem = "\(item.name) did not answer. Check that it is on and near this Mac." }
            read()
        }
    }

    private func read() {
        monitors = Monitor.connected()
        outputs = SoundDevice.all(.output)
        inputs = SoundDevice.all(.input)
        output = SoundDevice.chosen(.output)
        input = SoundDevice.chosen(.input)
        if access.state == .allowedAlways { bluetooth = BluetoothItem.paired() }
    }
}
