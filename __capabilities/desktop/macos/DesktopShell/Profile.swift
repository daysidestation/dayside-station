import Foundation

public struct Profile: Decodable {
    public struct Link: Decodable, Identifiable {
        public let label: String
        public let path: String
        public var id: String { label + path }
    }

    public struct ReminderTimes: Codable {
        public var lunch: String
        public var evening: String
        public init(lunch: String, evening: String) {
            self.lunch = lunch
            self.evening = evening
        }
    }

    public let id: String
    public let label: String
    public let capabilities: Set<String>
    public let serverURL: URL?
    public let username: String?
    public let links: [Link]
    public let reminders: ReminderTimes

    public var requiresAccount: Bool {
        !capabilities.subtracting(["links"]).isEmpty
    }

    public static func load(bundle: Bundle = .main) throws -> Profile {
        guard let resource = bundle.url(forResource: "profile", withExtension: "json") else {
            throw CocoaError(.fileNoSuchFile)
        }
        return try JSONDecoder().decode(Profile.self, from: Data(contentsOf: resource))
    }
}
