import DesktopApp
import DesktopShell
import DesktopCore
import AVFoundation
import Foundation

@MainActor final class IntakeRecorder {
    static let maximumSeconds = 60
    private var recorder: AVAudioRecorder?
    private var directory: URL?
    private var player: AVAudioPlayer?

    func start() throws {
        cancel()
        let directory = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false,
                                                attributes: [.posixPermissions: 0o700])
        self.directory = directory
        do {
            let recorder = try AVAudioRecorder(url: directory.appendingPathComponent("intake.m4a"), settings: [
                AVFormatIDKey: kAudioFormatMPEG4AAC,
                AVSampleRateKey: 24_000,
                AVNumberOfChannelsKey: 1,
                AVEncoderBitRateKey: 48_000
            ])
            guard recorder.record() else { throw CocoaError(.fileWriteUnknown) }
            self.recorder = recorder
        } catch {
            cancel()
            throw error
        }
    }

    func stop() throws -> Data {
        guard let recorder else { throw CocoaError(.fileNoSuchFile) }
        let duration = recorder.currentTime
        recorder.stop()
        defer { cancel() }
        guard duration.isFinite, duration >= 0 else { throw RecordingError.unreadable }
        guard duration >= 0.25 else { throw RecordingError.tooShort }
        let data = try Data(contentsOf: recorder.url)
        guard !data.isEmpty else { throw RecordingError.unreadable }
        return data
    }

    func play(_ recording: Data) throws {
        player?.stop()
        let player = try AVAudioPlayer(data: recording)
        guard player.play() else { throw RecordingError.playback }
        self.player = player
    }

    func cancel() {
        player?.stop()
        player = nil
        recorder?.stop()
        recorder = nil
        if let directory { try? FileManager.default.removeItem(at: directory) }
        directory = nil
    }

    enum RecordingError: LocalizedError {
        case tooShort, unreadable, playback
        var errorDescription: String? {
            switch self {
            case .tooShort: "That recording was too short. Try again."
            case .unreadable: "Couldn’t read the recording."
            case .playback: "Couldn’t play the recording."
            }
        }
    }
}
