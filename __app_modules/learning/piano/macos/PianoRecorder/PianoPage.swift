import AppKit
import DesktopCore
import DesktopShell
import SwiftUI

/// What the recorder last wrote about itself, and the switch that turns it on.
@MainActor final class PianoRecording: ObservableObject {
    /// Nil while it is off.
    @Published private(set) var mode: RecorderJob.Mode?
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
        mode = job.mode
        status = (try? Data(contentsOf: state.appending(path: "status.json"))).flatMap { try? JSONDecoder().decode(Recorder.Status.self, from: $0) }
    }

    /// Nil turns it off.
    func change(to mode: RecorderJob.Mode?) async {
        guard !isChanging else { return }
        isChanging = true
        problem = nil
        let job = job
        do {
            try await Task.detached { if let mode { try job.turnOn(mode) } else { try job.turnOff() } }.value
            Diagnostics.app.notice(mode == nil ? "piano.listening_off" : mode?.folder == nil ? "piano.recording_off" : "piano.recording_on")
        } catch {
            problem = error.localizedDescription
            Diagnostics.app.error("piano.recording_change_failed", ["reason": Diagnostics.failure(error)])
        }
        isChanging = false
        look()
    }

    /// One line on how it is going. A status that is no longer written means nothing is recording.
    static func line(_ status: Recorder.Status?, now: Date) -> String {
        guard let status, now.timeIntervalSince(status.written) < 20 else { return "The piano listener is not running." }
        switch status.state {
        case .waiting: return "Waiting for the piano to be connected"
        case .listening: return "Listening to \(status.input ?? "the piano")"
        case .recording: return "Someone is playing"
        case .degraded: return status.problem ?? "Something is wrong."
        }
    }
}

struct PianoPage: View {
    @ObservedObject var piano: PianoRecording
    @ObservedObject var played: PlayedSessions
    @ObservedObject var live: LiveNotes

    var body: some View {
        VStack(alignment: .leading, spacing: 18) {
            if piano.mode != nil {
                HStack(spacing: 10) {
                    PianoLight(isConnected: PianoSigns.isConnected(piano.status, now: .now), isPlaying: live.isPlaying, strikes: live.strikes)
                    PianoSignsView(piano: piano, live: live)
                }
            }
            setting("Listen to the piano", piano.mode == nil ? "Keeps track of when someone plays and for how long" : PianoRecording.line(piano.status, now: .now)) {
                if piano.isChanging { ProgressView().controlSize(.small) }
                Button(piano.mode == nil ? "Turn On" : "Turn Off") {
                    Task { await piano.change(to: piano.mode == nil ? .init(folder: nil) : nil) }
                }
            }
            if let mode = piano.mode {
                setting("Save recordings", mode.folder.map { "In " + $0.lastPathComponent } ?? "Off") {
                    if mode.folder == nil { Button("Choose Folder…") { pick() } }
                    else { Button("Stop Saving") { Task { await piano.change(to: .init(folder: nil)) } } }
                }
            }
            if piano.mode != nil {
                setting("Show on screens", live.problem ?? live.line) {
                    Button(live.isOn ? "Turn Off" : "Turn On") { live.turn(!live.isOn) }
                }
            }
            if let problem = piano.problem { Text(problem).font(.callout).foregroundStyle(.secondary) }
            if let folder = piano.mode?.folder {
                Divider()
                Grid(alignment: .leadingFirstTextBaseline, horizontalSpacing: 16, verticalSpacing: 8) {
                    row("Last played", date(piano.status?.lastPlayed))
                    row("Last saved", date(piano.status?.lastSaved))
                    if let count = piano.status?.pending, count > 0 { row("Waiting for the folder", "\(count)") }
                    if let count = piano.status?.unrendered, count > 0 { row("Without an MP3 yet", "\(count)") }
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

    private func setting(_ title: String, _ line: String, @ViewBuilder control: () -> some View) -> some View {
        HStack(spacing: 12) {
            VStack(alignment: .leading, spacing: 1) {
                Text(title).font(.headline)
                Text(line).font(.callout).foregroundStyle(.secondary)
            }
            Spacer()
            control().disabled(piano.isChanging)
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
        Task { await piano.change(to: .init(folder: folder)) }
    }
}
