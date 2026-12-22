import DesktopShell
import Foundation
import OSLog

public final class ClientLogRelay: @unchecked Sendable {
    public static let shared = ClientLogRelay()

    private struct Event: Encodable {
        struct Context: Encodable {
            let app = "dayside-desktop"
            let sessionLog = true
            let component: String
        }

        let event: String
        let level: String
        let ts: String
        let data: [String: String]
        let context: Context
    }

    private struct Batch: Encodable {
        let source = "macos"
        let events: [Event]
    }

    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSession,
                        willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                        completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    private let queue = DispatchQueue(label: "dev.daysidestation.desktop.client-log")
    private let transport: URLSession
    private let clock = ISO8601DateFormatter()
    private let localLog = Logger(subsystem: Diagnostics.subsystem, category: "client-log")
    private var endpoint: URL?
    private var pending: [Event] = []
    private var scheduled: DispatchWorkItem?
    private var upload: URLSessionDataTask?
    private var generation = 0
    private var retryDelay = 5.0

    private init() {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.httpShouldSetCookies = false
        configuration.urlCredentialStorage = nil
        configuration.timeoutIntervalForRequest = 10
        transport = URLSession(configuration: configuration, delegate: NoRedirects(), delegateQueue: nil)
        clock.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    }

    public func configure(server: URL?) {
        queue.async {
            let endpoint = server.flatMap { ServerOrigin.link("/api/v1/client-log", at: $0) }
            guard endpoint != self.endpoint else { return }
            self.generation += 1
            self.upload?.cancel()
            self.upload = nil
            self.scheduled?.cancel()
            self.scheduled = nil
            self.pending.removeAll()
            self.retryDelay = 5
            self.endpoint = endpoint
            if endpoint != nil {
                self.append("session-log.start", level: "info", component: "app", fields: [:])
            }
        }
    }

    func record(_ event: String, level: String, component: String, fields: [String: String]) {
        queue.async {
            guard self.endpoint != nil else { return }
            self.append(event, level: level, component: component, fields: fields)
        }
    }

    private func append(_ event: String, level: String, component: String, fields: [String: String]) {
        let bounded = fields.mapValues { String($0.prefix(160)) }
        pending.append(Event(event: event, level: level, ts: clock.string(from: Date()),
                             data: bounded, context: .init(component: component)))
        trimBacklog()
        schedule(after: retryDelay)
    }

    private func trimBacklog() {
        if pending.count > 500 { pending.removeFirst(pending.count - 500) }
    }

    private func schedule(after delay: Double) {
        guard scheduled == nil, upload == nil, !pending.isEmpty else { return }
        let generation = generation
        let work = DispatchWorkItem { [weak self] in
            guard let self, self.generation == generation else { return }
            self.scheduled = nil
            self.send()
        }
        scheduled = work
        queue.asyncAfter(deadline: .now() + delay, execute: work)
    }

    private func send() {
        guard let endpoint, !pending.isEmpty else { return }
        let events = Array(pending.prefix(50))
        guard let body = try? JSONEncoder().encode(Batch(events: events)) else { return }
        pending.removeFirst(events.count)
        let generation = generation
        var request = URLRequest(url: endpoint)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        let task = transport.dataTask(with: request) { [weak self] _, response, _ in
            let status = (response as? HTTPURLResponse)?.statusCode
            guard let self else { return }
            self.queue.async {
                guard self.generation == generation else { return }
                self.upload = nil
                if let status, (200..<300).contains(status) {
                    self.retryDelay = 5
                    self.localLog.debug("client-log.sent count=\(events.count)")
                } else if status == nil || status == 429 || (status ?? 0) >= 500 {
                    self.pending.insert(contentsOf: events, at: 0)
                    self.trimBacklog()
                    self.retryDelay = min(60, self.retryDelay * 2)
                    self.localLog.debug("client-log.retry status=\(status ?? 0)")
                } else {
                    self.localLog.error("client-log.rejected status=\(status ?? 0)")
                    self.retryDelay = 5
                }
                self.schedule(after: self.retryDelay)
            }
        }
        upload = task
        task.resume()
    }
}
