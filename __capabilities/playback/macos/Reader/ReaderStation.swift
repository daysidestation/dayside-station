import DesktopCore
import DesktopShell
import Foundation

/// The reader's calls to the station: the screen list over HTTP and the command socket.
enum ReaderStation {
    /// Puts this Mac in the household's screen list, or refreshes when it was last seen.
    static func announce(client: SessionClient, session: Session, identity: ReaderIdentity) async throws {
        struct Reply: Decodable {}
        let body = try JSONEncoder().encode(["id": identity.id, "name": identity.name])
        let _: Reply = try await client.request(session.server, "/api/v1/media/screens/announce", method: "POST",
                                                token: session.token, body: body, contentType: "application/json")
    }

    /// The socket upgrade. The session travels in a header, never in the address.
    static func socketRequest(_ session: Session) -> URLRequest? {
        guard var parts = URLComponents(url: session.server, resolvingAgainstBaseURL: false) else { return nil }
        parts.scheme = "wss"
        parts.path = "/ws"
        guard let url = parts.url else { return nil }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(session.token)", forHTTPHeaderField: "Authorization")
        request.setValue(session.server.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue("DaysideDesktop/0.1", forHTTPHeaderField: "User-Agent")
        return request
    }
}

/// The real socket. The station pings every 30 s; a socket that hears nothing for 45 s is treated as lost.
@MainActor final class StationSocket: NSObject, ReaderConnection, URLSessionWebSocketDelegate {
    private weak var receiver: ReaderReceiver?
    private var transport: URLSession?
    private var task: URLSessionWebSocketTask?
    private var watchdog: Timer?
    private var lastHeard = Date()
    private var finished = false

    init(session: Session, receiver: ReaderReceiver) {
        self.receiver = receiver
        super.init()
        guard let request = ReaderStation.socketRequest(session) else {
            Task { @MainActor [weak self] in self?.lost() }
            return
        }
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCache = nil
        let transport = URLSession(configuration: configuration, delegate: self, delegateQueue: .main)
        self.transport = transport
        let task = transport.webSocketTask(with: request)
        self.task = task
        task.resume()
        listen(task)
        watchdog = Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in
            MainActor.assumeIsolated { self?.checkHeard() }
        }
    }

    private func checkHeard() {
        if Date().timeIntervalSince(lastHeard) > 45 { lost() }
    }

    func send(_ text: String) {
        task?.send(.string(text)) { [weak self] error in
            guard error != nil else { return }
            Task { @MainActor in self?.lost() }
        }
    }

    func close() {
        finished = true
        shutDown()
    }

    private func listen(_ task: URLSessionWebSocketTask) {
        task.receive { [weak self] result in
            Task { @MainActor in
                guard let self, !self.finished else { return }
                switch result {
                case .success(let message):
                    self.lastHeard = Date()
                    if case .string(let text) = message { self.receiver?.connectionReceived(self, text: text) }
                    self.listen(task)
                case .failure:
                    self.lost()
                }
            }
        }
    }

    private func lost() {
        guard !finished else { return }
        finished = true
        shutDown()
        receiver?.connectionLost(self)
    }

    private func shutDown() {
        watchdog?.invalidate()
        watchdog = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        transport?.invalidateAndCancel()
        transport = nil
    }

    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didOpenWithProtocol protocol: String?) {
        Task { @MainActor in
            guard !self.finished else { return }
            self.lastHeard = Date()
            self.receiver?.connectionOpened(self)
        }
    }

    nonisolated func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        Task { @MainActor in self.lost() }
    }

    nonisolated func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        Task { @MainActor in self.lost() }
    }
}
