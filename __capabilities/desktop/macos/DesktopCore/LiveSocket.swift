import Foundation

/// One live socket to the station.
@MainActor package protocol LiveConnection: AnyObject {
    var unsent: Int { get }
    func send(_ text: String)
    func close()
}

/// Is told when a socket opens, what it hears and when it is lost.
@MainActor package protocol LiveListener: AnyObject {
    func connectionOpened(_ source: LiveConnection)
    func connectionReceived(_ source: LiveConnection, text: String)
    func connectionLost(_ source: LiveConnection)
}

/// The real one. The station pings every 30 s; a socket that hears nothing for 45 s is treated as lost.
@MainActor package final class LiveSocket: NSObject, LiveConnection, URLSessionWebSocketDelegate {
    private weak var listener: LiveListener?
    private var transport: URLSession?
    private var task: URLSessionWebSocketTask?
    private var watchdog: Timer?
    private var lastHeard = Date()
    private var finished = false
    /// Messages that have not left this Mac yet.
    package private(set) var unsent = 0

    package init(server: URL, credential: String, listener: LiveListener) {
        self.listener = listener
        super.init()
        guard let request = Self.request(server, credential) else {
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

    package func send(_ text: String) {
        unsent += 1
        task?.send(.string(text)) { [weak self] error in
            Task { @MainActor in
                self?.unsent -= 1
                if error != nil { self?.lost() }
            }
        }
    }

    package func close() {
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
                    if case .string(let text) = message { self.listener?.connectionReceived(self, text: text) }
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
        listener?.connectionLost(self)
    }

    private func shutDown() {
        watchdog?.invalidate()
        watchdog = nil
        task?.cancel(with: .goingAway, reason: nil)
        task = nil
        transport?.invalidateAndCancel()
        transport = nil
    }

    nonisolated package func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didOpenWithProtocol protocol: String?) {
        Task { @MainActor in
            guard !self.finished else { return }
            self.lastHeard = Date()
            self.listener?.connectionOpened(self)
        }
    }

    nonisolated package func urlSession(_ session: URLSession, webSocketTask: URLSessionWebSocketTask,
                                didCloseWith closeCode: URLSessionWebSocketTask.CloseCode, reason: Data?) {
        Task { @MainActor in self.lost() }
    }

    nonisolated package func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        Task { @MainActor in self.lost() }
    }

    /// The upgrade. The credential travels in a header, never in the address.
    nonisolated package static func request(_ server: URL, _ credential: String) -> URLRequest? {
        guard var parts = URLComponents(url: server, resolvingAgainstBaseURL: false) else { return nil }
        parts.scheme = "wss"
        parts.path = "/ws"
        guard let url = parts.url else { return nil }
        var request = URLRequest(url: url)
        request.setValue("Bearer \(credential)", forHTTPHeaderField: "Authorization")
        request.setValue(server.absoluteString, forHTTPHeaderField: "Origin")
        request.setValue("DaysideDesktop/0.1", forHTTPHeaderField: "User-Agent")
        return request
    }
}

/// How long to wait before each new attempt to reach the station: 1 s, 2 s, 5 s, then every 15 s.
package struct ReconnectSchedule {
    private static let delays: [TimeInterval] = [1, 2, 5, 15]
    private var attempt = 0
    package init() {}

    package mutating func next() -> TimeInterval {
        defer { attempt += 1 }
        return Self.delays[min(attempt, Self.delays.count - 1)]
    }

    /// Called after a connection that worked, so the next loss starts again at one second.
    package mutating func reset() { attempt = 0 }
}
