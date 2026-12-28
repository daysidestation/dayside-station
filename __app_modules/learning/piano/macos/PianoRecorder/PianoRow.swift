import DesktopShell
import SwiftUI

/// Home's bottom rail for the piano: keys that light up as it is played, and whether that is recorded and reaches
/// the station. Draws nothing while listening is off.
struct PianoRow: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var live: LiveNotes

    var body: some View {
        // The recorder writes how it is every few seconds, so this row asks. It is there before the first answer.
        VStack(spacing: 10) {
            if piano.mode != nil {
                Divider()
                HStack(spacing: 10) {
                    PianoLight(isConnected: PianoSigns.isConnected(piano.status, now: .now), strikes: live.strikes)
                    PianoSignsView(piano: piano, live: live)
                    Spacer(minLength: 0)
                    Button { Panel.open("piano") } label: {
                        Image(systemName: "ellipsis").frame(width: 24, height: 24).contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless).foregroundStyle(.secondary)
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

/// Piano keys: grey with no piano, white while it is connected, and glowing green with every key struck.
struct PianoLight: View {
    let isConnected: Bool
    let strikes: Int

    var body: some View {
        Image(systemName: "pianokeys").font(.title3)
            .foregroundStyle(isConnected ? AnyShapeStyle(.white) : AnyShapeStyle(.secondary)).opacity(isConnected ? 1 : 0.5)
            // Each key starts it again from full, so a fast run flickers and none is skipped.
            .keyframeAnimator(initialValue: 0.0, trigger: strikes) { keys, glow in Self.lit(keys, glow) } keyframes: { _ in
                MoveKeyframe(1)
                LinearKeyframe(1, duration: 0.04)
                // Long enough that steady playing stays green, and each key still shows.
                CubicKeyframe(0, duration: 0.6)
            }
            .frame(width: 26, height: 24)
            .accessibilityElement()
            .accessibilityLabel(isConnected ? "Piano connected" : "Piano not connected")
    }

    static func lit(_ keys: some View, _ glow: Double) -> some View {
        keys
            .overlay { Image(systemName: "pianokeys").font(.title3).foregroundStyle(Color(red: 0.45, green: 1, blue: 0.6)).opacity(glow) }
            .shadow(color: .green.opacity(glow), radius: 5 * glow)
            .shadow(color: .green.opacity(glow * 0.8), radius: 11 * glow)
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
        return isPlaying || status.state == .recording ? ("Recording", true) : ("Ready", false)
    }

    static func sending(_ carrying: LiveNotes.Carrying) -> (text: String, isActive: Bool) {
        switch carrying {
        case .off: ("not sent to screens", false)
        case .unpaired: ("Mac not paired", false)
        case .connecting: ("station offline", false)
        case .ready: ("station connected", false)
        case .sending: ("live on station", true)
        case .lost: ("not reaching the station", false)
        }
    }
}

/// One line in plain words: recorded or not, then carried or not.
struct PianoSignsView: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var live: LiveNotes

    var body: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            let recording = PianoSigns.recording(piano.mode, piano.status, isPlaying: live.isPlaying, now: .now)
            let sending = PianoSigns.sending(live.carrying())
            HStack(spacing: 5) {
                if recording.isActive { Circle().fill(.red).frame(width: 7, height: 7).accessibilityHidden(true) }
                (Text(recording.text).foregroundStyle(recording.isActive ? .primary : .secondary)
                    + Text(", " + sending.text).foregroundStyle(sending.isActive ? .primary : .secondary))
            }
            .font(.caption)
            .lineLimit(1)
            .accessibilityElement(children: .combine)
        }
    }
}
