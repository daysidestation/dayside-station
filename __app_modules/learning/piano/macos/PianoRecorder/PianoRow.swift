import DesktopShell
import SwiftUI

/// Home's row for the piano: a light that blinks as it is played, and whether that is recorded and reaches the
/// station. Draws nothing while listening is off.
struct PianoRow: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var live: LiveNotes

    var body: some View {
        // The recorder writes how it is every few seconds, so this row asks. It is there before the first answer.
        Group {
            if piano.mode != nil {
                HStack(spacing: 10) {
                    PianoLight(isConnected: PianoSigns.isConnected(piano.status, now: .now), isLit: live.isLit)
                    VStack(alignment: .leading, spacing: 2) {
                        Text("Piano").font(.body.weight(.medium))
                        PianoSignsView(piano: piano, live: live)
                    }
                    Spacer(minLength: 0)
                    Button { Panel.open("piano") } label: {
                        Image(systemName: "ellipsis").frame(width: 30, height: 26).contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .help("Piano details")
                    .accessibilityLabel("Piano details")
                }
            }
        }
        .task {
            while !Task.isCancelled {
                piano.look()
                do { try await Task.sleep(for: .seconds(1)) } catch { return }
            }
        }
    }
}

/// Green while the piano is connected, bright with every note. An empty ring while it is not.
struct PianoLight: View {
    let isConnected: Bool
    let isLit: Bool

    var body: some View {
        Circle()
            .fill(isConnected ? Color.green.opacity(isLit ? 1 : 0.4) : .clear)
            .overlay { if !isConnected { Circle().strokeBorder(.secondary, lineWidth: 1.5) } }
            .shadow(color: .green.opacity(isLit ? 0.9 : 0), radius: 5)
            .frame(width: 10, height: 10)
            .accessibilityLabel(isConnected ? "Piano connected" : "Piano not connected")
    }
}

/// The words beside the light.
enum PianoSigns {
    static func isFresh(_ status: Recorder.Status?, now: Date) -> Bool { status.map { now.timeIntervalSince($0.written) < 20 } ?? false }
    static func isConnected(_ status: Recorder.Status?, now: Date) -> Bool { isFresh(status, now: now) && status?.input != nil }

    static func recording(_ mode: RecorderJob.Mode?, _ status: Recorder.Status?, isPlaying: Bool, now: Date) -> (text: String, isActive: Bool) {
        guard isFresh(status, now: now), let status else { return ("Listener stopped", false) }
        if status.input == nil { return ("Not connected", false) }
        if mode?.folder == nil { return ("Not recording", false) }
        if status.state == .degraded { return ("Recording problem", false) }
        return isPlaying || status.state == .recording ? ("Recording", true) : ("Ready to record", false)
    }

    static func sending(_ carrying: LiveNotes.Carrying) -> (text: String, isActive: Bool) {
        switch carrying {
        case .off: ("Screens off", false)
        case .unpaired: ("Mac not paired", false)
        case .connecting: ("Station offline", false)
        case .ready: ("Station ready", false)
        case .sending: ("Live on station", true)
        case .lost: ("Not getting through", false)
        }
    }
}

struct PianoSignsView: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var live: LiveNotes

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            HStack(spacing: 12) {
                let recording = PianoSigns.recording(piano.mode, piano.status, isPlaying: live.isPlaying, now: .now)
                sign(recording, "record.circle", .red)
                sign(PianoSigns.sending(live.carrying()), "dot.radiowaves.left.and.right", .green)
            }
        }
    }

    private func sign(_ sign: (text: String, isActive: Bool), _ symbol: String, _ color: Color) -> some View {
        HStack(spacing: 4) {
            Image(systemName: symbol).foregroundStyle(sign.isActive ? color : .secondary)
            Text(sign.text).foregroundStyle(sign.isActive ? .primary : .secondary)
        }
        .font(.caption)
        .lineLimit(1)
        .accessibilityElement(children: .combine)
    }
}
