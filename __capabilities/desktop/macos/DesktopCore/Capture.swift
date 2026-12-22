import Foundation

public struct CaptureDraft {
    public enum Kind: String { case entry, dated }
    public let kind: Kind
    public let text: String
    public let inputID: String
    public let date: String?
    public let audio: Data?
    public var requestBody: Data { Data(text.utf8) }

    public init(kind: Kind, text: String, date: String? = nil, audio: Data? = nil) {
        self.kind = kind
        self.text = text
        self.date = kind == .dated ? date : nil
        self.audio = audio
        self.inputID = UUID().uuidString
    }


}

public struct CaptureReceipt: Decodable {
    public let ok: Bool
    public let inputId: String
    public let duplicate: Bool
    public init(ok: Bool, inputId: String, duplicate: Bool) {
        self.ok = ok
        self.inputId = inputId
        self.duplicate = duplicate
    }
}

public enum CaptureFailure: String {
    case unconfirmed, rejected, operationRejected, sessionExpired

    public init(_ error: Error) {
        let apiError = error as? APIError
        if apiError?.confirmsCaptureRejection == true {
            self = .operationRejected
            return
        }
        switch apiError?.status {
        case 401: self = .sessionExpired
        case 400, 403, 404, 413, 415, 422: self = .rejected
        default: self = .unconfirmed
        }
    }
}

public struct CaptureClient {
    private let client: SessionClient
    public init(client: SessionClient) { self.client = client }

    public func submit(_ draft: CaptureDraft, session: Session) async throws -> CaptureReceipt {
        try await client.checkAccount(session)
        guard let handler = Self.handlers[draft.kind] else { throw URLError(.unsupportedURL) }
        return try await handler(client, draft, session)
    }
    public typealias Submit = (SessionClient, CaptureDraft, Session) async throws -> CaptureReceipt
    private static var handlers: [CaptureDraft.Kind: Submit] = [:]
    public static func register(_ kind: CaptureDraft.Kind, _ submit: @escaping Submit) {
        precondition(handlers[kind] == nil)
        handlers[kind] = submit
    }
}

public struct TextEntry {
    public static var feature = ""
    public static var title = ""
    public static var prompt = ""
    public static var receipt = ""
    public static var resume = ""
    public static var inProgress = ""
}
