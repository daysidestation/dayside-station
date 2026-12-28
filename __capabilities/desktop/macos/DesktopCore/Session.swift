import DesktopShell
import Foundation
public struct HouseholdContext: Decodable {
    public let householdName: String?
    public let householdId: String?
    public let needsSetup: Bool
}

public struct Account: Codable, Equatable {
    public let username: String
    public let householdId: String
    public let householdName: String
}

public struct Session: Codable, Equatable {
    public let server: URL
    public let token: String
    public let account: Account
}

public struct APIError: LocalizedError {
    public let status: Int
    public let code: String?
    let confirmsCaptureRejection: Bool

    public init(status: Int, code: String?, confirmsCaptureRejection: Bool = false) {
        self.status = status
        self.code = code
        self.confirmsCaptureRejection = confirmsCaptureRejection
    }

    public static var messages: [String:String] = [:]
    public var errorDescription: String? {
        if let code, let message = Self.messages[code] { return message }
        switch code {
        case "unknown_user": return "Set up this bot for your Dayside Station account first."
        case "daily_limit": return "Daily capture limit reached."
        default:
            switch status {
            case 401: return "Your Dayside Station sign-in was rejected or expired."
            case 403: return "This account doesn’t have access to that action."
            case 429: return "Dayside Station is receiving too many requests. Wait a moment and retry."
            case 500...599: return "Dayside Station is temporarily unavailable. Try again in a moment."
            default: return "Dayside Station returned HTTP \(status)."
            }
        }
    }
}


public enum ConnectionFailure {
    public static func canRetry(_ error: Error) -> Bool {
        if let api = error as? APIError { return api.status == 429 || (500...599).contains(api.status) }
        if let url = error as? URLError {
            return [.timedOut, .notConnectedToInternet, .networkConnectionLost, .cannotConnectToHost,
                    .cannotFindHost, .dnsLookupFailed].contains(url.code)
        }
        return false
    }

    public static func message(_ error: Error) -> String {
        guard let url = error as? URLError else { return error.localizedDescription }
        switch url.code {
        case .notConnectedToInternet, .networkConnectionLost:
            return "The network connection dropped. Check your connection and retry."
        case .timedOut:
            return "Dayside Station took too long to respond. Try again."
        case .cannotConnectToHost, .cannotFindHost, .dnsLookupFailed:
            return "Couldn’t reach your Dayside Station server. Check the address and network."
        case .serverCertificateUntrusted, .secureConnectionFailed, .serverCertificateHasBadDate:
            return "Couldn’t establish a trusted HTTPS connection to Dayside Station."
        default: return error.localizedDescription
        }
    }
}

private final class NoRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

public final class SessionClient {
    private let transport: URLSession

    public init(configuration config: URLSessionConfiguration = .ephemeral) {
        config.httpShouldSetCookies = false
        config.urlCache = nil
        config.timeoutIntervalForRequest = 120
        transport = URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }

    deinit { transport.invalidateAndCancel() }

    public func context(server: URL) async throws -> HouseholdContext {
        try await request(server, "/api/v1/auth/context")
    }

    public func login(server: URL, username: String, password: String) async throws -> Session {
        struct Token: Decodable { let token: String }
        let body = try JSONEncoder().encode(["username": username, "password": password])
        let response: Token = try await request(server, "/api/v1/auth/token", method: "POST",
                                                body: body, contentType: "application/json")
        return try await provision(server: server, token: response.token, expectedUsername: nil)
    }

    /// Signs in the person the station says this device belongs to. Nil when it belongs to nobody, and somebody has to
    /// sign in.
    package func ownerSession(server: URL, screen: String, credential: String) async throws -> Session? {
        struct Answer: Decodable { let token: String }
        do {
            let answer: Answer = try await request(server, "/api/v1/auth/device-session", method: "POST", token: credential,
                body: Data(#"{"token":true}"#.utf8), contentType: "application/json", device: "fleet:" + screen)
            return try await provision(server: server, token: answer.token, expectedUsername: nil)
        } catch let error as APIError where error.status == 401 { return nil }
    }

    public func provision(server: URL, token: String, expectedUsername: String?) async throws -> Session {
        let account = try await verify(server: server, token: token)
        if let expectedUsername, account.username != expectedUsername {
            throw APIError(status: 401, code: nil)
        }
        return Session(server: server, token: token, account: account)
    }

    public func verify(server: URL, token: String) async throws -> Account {
        let username = try await currentUsername(server: server, token: token)
        let household: HouseholdContext = try await request(server, "/api/v1/auth/context", token: token)
        return Account(username: username, householdId: household.householdId ?? "default",
                       householdName: household.householdName ?? "Dayside Station")
    }

    private func currentUsername(server: URL, token: String) async throws -> String {
        struct Sessions: Decodable {
            struct Row: Decodable { let username: String; let current: Bool }
            let sessions: [Row]
        }
        let sessions: Sessions = try await request(server, "/api/v1/auth/sessions", token: token)
        guard let current = sessions.sessions.first(where: { $0.current }) else {
            throw APIError(status: 401, code: nil)
        }
        return current.username
    }

    public func checkAccount(_ session: Session) async throws {
        let username = try await currentUsername(server: session.server, token: session.token)
        guard username == session.account.username else { throw APIError(status: 401, code: nil) }
    }

    public func logout(_ session: Session) async throws {
        struct Reply: Decodable { let ok: Bool }
        let _: Reply = try await request(session.server, "/api/v1/auth/logout", method: "POST", token: session.token)
    }

    /// A file of the station's, such as a cover. It may point to another path there, and never to another place.
    package func file(_ server: URL, _ path: String, token: String) async throws -> Data {
        var path = path
        for _ in 0..<4 {
            guard path.hasPrefix("/"), let url = ServerOrigin.link(path, at: server) else { throw URLError(.badURL) }
            var request = URLRequest(url: url, timeoutInterval: 15)
            request.setValue("DaysideDesktop/0.1", forHTTPHeaderField: "User-Agent")
            request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
            let (data, response) = try await transport.data(for: request)
            guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            if (300..<400).contains(response.statusCode), let next = response.value(forHTTPHeaderField: "Location") {
                path = next
                continue
            }
            guard response.statusCode == 200 else { throw APIError(status: response.statusCode, code: nil) }
            return data
        }
        throw URLError(.httpTooManyRedirects)
    }

    /// An answer the station sends line by line, as it finds it. Leaving the loop, or cancelling, ends the request.
    package func lines(_ server: URL, _ path: String, token: String) -> AsyncThrowingStream<String, Error> {
        AsyncThrowingStream { [transport] out in
            let work = Task {
                do {
                    guard let url = ServerOrigin.link(path, at: server) else { throw URLError(.badURL) }
                    // The station ends a search by itself before this.
                    var request = URLRequest(url: url, timeoutInterval: 35)
                    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
                    request.setValue("DaysideDesktop/0.1", forHTTPHeaderField: "User-Agent")
                    request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization")
                    let (bytes, response) = try await transport.bytes(for: request)
                    guard let status = (response as? HTTPURLResponse)?.statusCode else { throw URLError(.badServerResponse) }
                    guard status == 200 else { throw APIError(status: status, code: nil) }
                    for try await line in bytes.lines { out.yield(line) }
                    out.finish()
                } catch { out.finish(throwing: error) }
            }
            out.onTermination = { _ in work.cancel() }
        }
    }

    public func request<T: Decodable>(_ server: URL, _ path: String, method: String = "GET",
                               token: String? = nil, body: Data? = nil, contentType: String? = nil,
                               inputID: String? = nil, timeout: TimeInterval? = nil, device: String? = nil) async throws -> T {
        guard let url = ServerOrigin.link(path, at: server) else { throw URLError(.badURL) }
        var request = URLRequest(url: url)
        request.httpMethod = method
        if let timeout { request.timeoutInterval = timeout } else if method == "GET" { request.timeoutInterval = 10 }
        request.httpBody = body
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue("DaysideDesktop/0.1", forHTTPHeaderField: "User-Agent")
        request.setValue(contentType, forHTTPHeaderField: "Content-Type")
        request.setValue(inputID, forHTTPHeaderField: "X-Dayside-Input-Id")
        request.setValue(device, forHTTPHeaderField: "X-Dayside-Device")
        if let token { request.setValue("Bearer \(token)", forHTTPHeaderField: "Authorization") }
        let requestID = UUID().uuidString
        request.setValue(requestID, forHTTPHeaderField: "X-Trace-Id")
        let clock = ContinuousClock()
        let started = clock.now
        Diagnostics.network.debug("request.started", ["id": String(describing: requestID), "method": String(describing: method), "route": String(describing: url.path)])
        let latency: () -> Int64 = {
            let elapsed = started.duration(to: clock.now).components
            return elapsed.seconds * 1000 + elapsed.attoseconds / 1_000_000_000_000_000
        }
        var serverTrace = "none"
        do {
            let (data, response) = try await transport.data(for: request)
            guard let response = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            serverTrace = response.value(forHTTPHeaderField: "X-Trace-Id")
                .flatMap { UUID(uuidString: $0)?.uuidString } ?? "none"
            let outcome = (200..<300).contains(response.statusCode)
            guard outcome else {
                throw APIError(status: response.statusCode, code: (try? JSONDecoder().decode(ErrorBody.self, from: data))?.error)
            }
            // 204 has no body. It decodes as nil for a caller that asked for an optional.
            let decoded = try JSONDecoder().decode(T.self, from: response.statusCode == 204 ? Data("null".utf8) : data)
            Diagnostics.network.notice("request.completed", ["id": String(describing: requestID), "server_trace": String(describing: serverTrace), "method": String(describing: method), "route": String(describing: url.path), "status": String(describing: response.statusCode), "ms": String(describing: latency())])
            return decoded
        } catch {
            let reason = Diagnostics.failure(error)
            Diagnostics.network.error("request.failed", ["id": String(describing: requestID), "server_trace": String(describing: serverTrace), "method": String(describing: method), "route": String(describing: url.path), "reason": String(describing: reason), "ms": String(describing: latency())])
            throw error
        }
    }
}

private struct ErrorBody: Decodable { let error: String }
