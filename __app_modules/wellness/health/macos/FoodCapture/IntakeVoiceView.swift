import DesktopApp
import DesktopShell
import DesktopCore
import SwiftUI

struct IntakeStatusRow: View {
    @Environment(\.colorScheme) private var scheme
    let title: String
    var detail: String? = nil
    var symbol: String? = nil
    var tint: Color? = nil

    var body: some View {
        HStack(alignment: detail == nil ? .center : .top, spacing: 10) {
            Group {
                if let symbol {
                    Image(systemName: symbol).font(.system(size: 15, weight: .semibold))
                        .foregroundStyle(tint ?? PopoverPalette(scheme: scheme).link)
                } else {
                    ProgressView().controlSize(.small)
                }
            }
            .frame(width: 22, height: 24)
            .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 3) {
                Text(title).font(.callout.weight(.semibold))
                if let detail {
                    Text(detail).font(.caption).foregroundStyle(.secondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
            Spacer(minLength: 0)
        }
        .frame(minHeight: 32)
        .accessibilityElement(children: .combine)
    }
}

struct HeldIntakeRecovery: View {
    let title: String
    let detail: String?
    let symbol: String
    let action: String
    let perform: () -> Void

    var body: some View {
        VStack(alignment: .trailing, spacing: DesktopDesign.controlGap) {
            IntakeStatusRow(title: title, detail: detail, symbol: symbol, tint: .orange)
            Button(action, action: perform).buttonStyle(.borderedProminent)
        }
    }
}

struct HeldIntakePanel: View {
    let startedAt: Date

    var body: some View {
        TimelineView(.periodic(from: startedAt, by: 0.25)) { context in
            let elapsed = max(0, context.date.timeIntervalSince(startedAt))
            let seconds = min(IntakeRecorder.maximumSeconds, Int(elapsed))
            let ready = HeldIntakePolicy.canSend(duration: elapsed)
            VStack(alignment: .leading, spacing: 8) {
                HStack(alignment: .top, spacing: 8) {
                    IntakeStatusRow(title: "Recording intake",
                                    detail: ready ? "Release to log" : "Hold for at least \(HeldIntakePolicy.minimumSeconds) seconds",
                                    symbol: "record.circle.fill", tint: .red)
                    Text(String(format: "%d:%02d", seconds / 60, seconds % 60))
                        .font(.callout.weight(.semibold)).monospacedDigit()
                        .padding(.top, 3)
                        .accessibilityLabel("\(seconds) seconds recorded")
                }
                Text("Esc cancels").font(.caption2).foregroundStyle(.secondary)
            }
        }
    }
}

struct IntakeRecordingView: View {
    let startedAt: Date
    let releasingSends: Bool
    let stop: () -> Void

    var body: some View {
        TimelineView(.periodic(from: startedAt, by: 1)) { context in
            let seconds = min(IntakeRecorder.maximumSeconds,
                              max(0, Int(context.date.timeIntervalSince(startedAt))))
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    Circle().fill(.red).frame(width: 8, height: 8).accessibilityHidden(true)
                    Text("Recording").font(.callout.weight(.medium))
                    Spacer()
                    Text(String(format: "%d:%02d", seconds / 60, seconds % 60))
                        .font(.title2.weight(.semibold)).monospacedDigit()
                        .accessibilityLabel("\(seconds) seconds recorded")
                }
                ProgressView(value: Double(seconds), total: Double(IntakeRecorder.maximumSeconds))
                    .tint(.red)
                    .accessibilityLabel("Recording time limit")
            }
            .modifier(VoiceCard())
        }
        if releasingSends {
            Text("Release to log · Hold at least \(HeldIntakePolicy.minimumSeconds) seconds · Esc cancels")
                .font(.caption).foregroundStyle(.secondary)
        } else {
            HStack {
                Spacer()
                Button(action: stop) {
                    Label("Stop Recording", systemImage: "stop.fill")
                }
                .buttonStyle(.borderedProminent)
            }
        }
    }
}

struct IntakeRecordingReview: View {
    let duration: TimeInterval?
    let sending: Bool
    let requestingMicrophone: Bool
    let play: () -> Void
    let recordAgain: (() -> Void)?

    var body: some View {
        HStack(spacing: 10) {
            Button(action: play) {
                Image(systemName: "play.circle.fill").font(.title)
            }
            .buttonStyle(.borderless)
            .disabled(sending)
            .help("Play recording")
            .accessibilityLabel("Play recording")
            VStack(alignment: .leading, spacing: 3) {
                Text("Voice recording").font(.callout.weight(.medium))
                if let duration {
                    let seconds = max(1, Int(duration.rounded()))
                    Text(String(format: "%d:%02d", seconds / 60, seconds % 60))
                        .font(.caption).monospacedDigit().foregroundStyle(.secondary)
                        .accessibilityLabel("\(seconds) seconds")
                }
            }
            Spacer()
            if let recordAgain {
                Button("Record Again", systemImage: "mic", action: recordAgain)
                    .disabled(sending || requestingMicrophone)
            }
        }
        .modifier(VoiceCard())
    }
}

private struct VoiceCard: ViewModifier {
    @Environment(\.colorScheme) private var scheme

    func body(content: Content) -> some View {
        content
            .padding(12)
            .background(PopoverPalette(scheme: scheme).card, in: RoundedRectangle(cornerRadius: 9))
            .overlay(RoundedRectangle(cornerRadius: 9).strokeBorder(.secondary.opacity(0.22)))
    }
}
