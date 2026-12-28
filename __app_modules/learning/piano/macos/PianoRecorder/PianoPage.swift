import AppKit
import DesktopCore
import DesktopShell
import SwiftUI

/// What the recorder last wrote about itself, and the switch that turns it on.
@MainActor final class PianoRecording: ObservableObject {
    @Published private(set) var folder: URL?
    @Published private(set) var status: Recorder.Status?
    @Published private(set) var isChanging = false
    @Published private(set) var problem: String?
    private let job: RecorderJob
    private let state: URL

    init(job: RecorderJob, state: URL) {
        self.job = job
        self.state = state
        look()
    }

    func look() {
        folder = job.folder
        status = (try? Data(contentsOf: state.appending(path: "status.json"))).flatMap { try? JSONDecoder().decode(Recorder.Status.self, from: $0) }
    }

    /// Nil turns recording off.
    func record(to folder: URL?) async {
        guard !isChanging else { return }
        isChanging = true
        problem = nil
        let job = job
        do {
            try await Task.detached { if let folder { try job.turnOn(folder) } else { try job.turnOff() } }.value
            Diagnostics.app.notice(folder == nil ? "piano.recording_off" : "piano.recording_on")
        } catch {
            problem = error.localizedDescription
            Diagnostics.app.error("piano.recording_change_failed", ["reason": Diagnostics.failure(error)])
        }
        isChanging = false
        look()
    }

    /// One line on how it is going. A status that is no longer written means nothing is recording.
    static func line(_ status: Recorder.Status?, now: Date) -> String {
        guard let status, now.timeIntervalSince(status.written) < 20 else { return "The recorder is not running." }
        switch status.state {
        case .waiting: return "Waiting for the piano to be connected"
        case .listening: return "Listening to \(status.input ?? "the piano")"
        case .recording: return "Recording"
        case .degraded: return status.problem ?? "Something is wrong."
        }
    }
}

struct PianoPage: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var played: PlayedSessions

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Record what is played").font(.headline)
                    Text(piano.folder == nil ? "Off" : PianoRecording.line(piano.status, now: .now)).font(.callout).foregroundStyle(.secondary)
                }
                Spacer()
                if piano.isChanging { ProgressView().controlSize(.small) }
                Button(piano.folder == nil ? "Turn On…" : "Turn Off") {
                    if piano.folder == nil { pick() } else { Task { await piano.record(to: nil) } }
                }
                .disabled(piano.isChanging)
            }
            if let problem = piano.problem { Text(problem).font(.callout).foregroundStyle(.secondary) }
            if let folder = piano.folder {
                Divider()
                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 8) {
                    row("Last played", date(piano.status?.lastPlayed))
                    row("Last saved", date(piano.status?.lastSaved))
                    if let count = piano.status?.pending, count > 0 { row("Waiting for the folder", "\(count)") }
                    if let count = piano.status?.unrendered, count > 0 { row("Without an MP3 yet", "\(count)") }
                    row("Folder", folder.lastPathComponent)
                }
                Button("Show in Finder") { Panel.close(); NSWorkspace.shared.open(folder) }
            }
            if !played.recent.isEmpty { sessions }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .task {
            while !Task.isCancelled {
                piano.look()
                played.look()
                do { try await Task.sleep(for: .seconds(2)) } catch { return }
            }
        }
    }

    @ViewBuilder private var sessions: some View {
        Divider()
        VStack(alignment: .leading, spacing: 2) {
            Text("Recent playing").font(.headline)
            Text("What you mark as yours goes into your Lifelog.").font(.callout).foregroundStyle(.secondary)
        }
        if let problem = played.problem { Text(problem).font(.callout).foregroundStyle(.secondary) }
        Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 8) {
            ForEach(played.recent.prefix(8)) { session in
                GridRow {
                    Text(session.started.formatted(.dateTime.weekday(.abbreviated).month().day().hour().minute()))
                    Text(Duration.seconds(session.lastPlayed.timeIntervalSince(session.started)).formatted(.units(allowed: [.hours, .minutes, .seconds], width: .narrow, maximumUnitCount: 2)))
                        .foregroundStyle(.secondary)
                    if let username = played.username { claim(session, username) }
                }
            }
        }
    }

    @ViewBuilder private func claim(_ session: PlayedSession, _ username: String) -> some View {
        if !session.isMine(username), session.player != nil {
            Text("Someone else’s").foregroundStyle(.secondary)
        } else {
            Toggle("I played this", isOn: Binding(get: { session.isMine(username) }, set: { mine in Task { await played.say(mine, session.id) } }))
                .toggleStyle(.checkbox)
        }
    }

    private func row(_ name: String, _ value: String) -> some View {
        GridRow { Text(name).foregroundStyle(.secondary); Text(value) }
    }

    private func date(_ date: Date?) -> String { date?.formatted(.relative(presentation: .named)) ?? "Not yet" }

    private func pick() {
        Panel.close()
        let panel = NSOpenPanel()
        panel.canChooseFiles = false
        panel.canChooseDirectories = true
        panel.canCreateDirectories = true
        panel.message = "Choose the folder for piano recordings"
        panel.prompt = "Record Here"
        NSApp.activate(ignoringOtherApps: true)
        guard panel.runModal() == .OK, let folder = panel.url else { return }
        Task { await piano.record(to: folder) }
    }
}
