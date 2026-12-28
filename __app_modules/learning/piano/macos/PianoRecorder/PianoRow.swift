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
                    // As wide as the covers above, so the names line up.
                    PianoLight(isConnected: PianoSigns.isConnected(piano.status, now: .now), strikes: live.strikes, size: 18).frame(width: 40, height: 40)
                    VStack(alignment: .leading, spacing: 1) {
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

/// A lamp that every key lights, and that fades after it. Dark green while nobody plays, an empty ring with no piano.
struct PianoLight: View {
    let isConnected: Bool
    let strikes: Int
    var size: CGFloat = 12

    var body: some View {
        Group {
            if isConnected {
                Circle().fill(Color(red: 0.09, green: 0.33, blue: 0.18))
                    // Each key starts it again from full, so a fast run flickers and none is skipped.
                    .keyframeAnimator(initialValue: 0.0, trigger: strikes) { lamp, glow in Self.lit(lamp, glow, size) } keyframes: { _ in
                        MoveKeyframe(1)
                        LinearKeyframe(1, duration: 0.04)
                        CubicKeyframe(0, duration: 0.32)
                    }
            } else {
                Circle().strokeBorder(.secondary, lineWidth: 1.5)
            }
        }
        .frame(width: size, height: size)
        .accessibilityElement()
        .accessibilityLabel(isConnected ? "Piano connected" : "Piano not connected")
    }

    static func lit(_ lamp: some View, _ glow: Double, _ size: CGFloat) -> some View {
        lamp
            .overlay { Circle().fill(Color(red: 0.36, green: 1, blue: 0.52)).opacity(glow) }
            .shadow(color: .green.opacity(glow), radius: size * 0.45 * glow)
            .scaleEffect(1 + 0.12 * glow)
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
