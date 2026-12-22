import Foundation
import OSLog

public enum Diagnostics {
    public static let subsystem = "dev.daysidestation.desktop"
    public static let app = DiagnosticChannel("app")
    public static let interaction = DiagnosticChannel("interaction")
    public static let auth = DiagnosticChannel("auth")
    public static let capture = DiagnosticChannel("capture")
    public static let reminder = DiagnosticChannel("reminder")
    public static let network = DiagnosticChannel("network")

    public static func failure(_ error: Error) -> String {
        if let error = error as? APIError { return "http_\(error.status)" }
        if let error = error as? URLError { return "url_\(error.code.rawValue)" }
        if error is DecodingError { return "invalid_response" }
        if error is CancellationError { return "cancelled" }
        return "unexpected_error"
    }
}

public struct DiagnosticChannel {
    private let component: String
    private let logger: Logger

    init(_ component: String) {
        self.component = component
        logger = Logger(subsystem: Diagnostics.subsystem, category: component)
    }

    public func notice(_ event: String, _ fields: [String: String] = [:]) {
        write(.default, level: "info", event, fields)
    }

    public func error(_ event: String, _ fields: [String: String] = [:]) {
        write(.error, level: "error", event, fields)
    }

    public func debug(_ event: String, _ fields: [String: String] = [:]) {
        write(.debug, level: "debug", event, fields)
    }

    private func write(_ type: OSLogType, level: String, _ event: String, _ fields: [String: String]) {
        let detail = fields.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " ")
        logger.log(level: type, "\(event, privacy: .public) \(detail, privacy: .public)")
        if type != .debug {
            ClientLogRelay.shared.record(event, level: level, component: component, fields: fields)
        }
    }
}
