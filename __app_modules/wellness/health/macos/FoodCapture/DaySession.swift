import Foundation
import DesktopCore
extension SessionClient {
    public enum DayClosure: String {
        case done, fasting, reopen
    }

    public func setDayClosure(_ closure: DayClosure, date: String, session: Session) async throws {
        struct Update: Encodable {
            let date: String
            let closure: DayClosure
            private enum CodingKeys: String, CodingKey { case date, status }
            func encode(to encoder: Encoder) throws {
                var data = encoder.container(keyedBy: CodingKeys.self)
                try data.encode(date, forKey: .date)
                if closure == .reopen { try data.encodeNil(forKey: .status) }
                else { try data.encode(closure.rawValue, forKey: .status) }
            }
        }
        struct Reply: Decodable {}
        try await checkAccount(session)
        let body = try JSONEncoder().encode(Update(date: date, closure: closure))
        let _: Reply = try await request(session.server, "/api/v1/health/nutrition/day-status",
            method: "POST", token: session.token, body: body, contentType: "application/json")
    }

    public func today(_ session: Session, knownTimezone: String? = nil) async throws -> DaySnapshot {
        struct Day: Decodable {
            struct Status: Decodable { let today: String; let status: String?; let minCalories: Double? }
            struct Item: Decodable { let kind: String?; let status: String?; let calories: Double? }
            let date: String
            let dayStatus: Status?
            let items: [Item]
            let budget: FoodBudget?

            private enum CodingKeys: CodingKey { case date, items, dayStatus, budget }

            init(from decoder: Decoder) throws {
                let data = try decoder.container(keyedBy: CodingKeys.self)
                date = try data.decode(String.self, forKey: .date)
                items = try data.decode([Item].self, forKey: .items)
                dayStatus = try data.decodeIfPresent(Status.self, forKey: .dayStatus)
                budget = try? data.decode(FoodBudget.self, forKey: .budget)
            }
        }
        struct TrackerReport: Decodable { let items: [DaySnapshot.Tracker] }
        struct ServerStatus: Decodable {
            struct Config: Decodable {
                struct Settings: Decodable { let timezone: String? }
                let system: Settings?
                let households: [String: Settings]?
            }
            let config: Config
        }

        try await checkAccount(session)
        async let healthRead: Day? = readTodayPart("/api/v1/health/day", session: session)
        async let serverRead: ServerStatus? = readTodayPart("/api/v1/status", session: session)
        async let trackerRead: TrackerReport? = readTodayPart("/api/v1/home/entropy", session: session)
        let (day, serverStatus, report) = await (healthRead, serverRead, trackerRead)
        let timezone = serverStatus?.config.households?[session.account.householdId]?.timezone
            ?? serverStatus?.config.system?.timezone ?? knownTimezone ?? TimeZone.current.identifier
        let trackers = report?.items
        let food = day.flatMap { day -> DaySnapshot.Food? in
            guard let status = day.dayStatus, status.today == day.date else { return nil }
            let counted = day.items.filter {
                $0.kind != "group" && !["pending", "rejected", "deleted"].contains($0.status ?? "")
            }
            return .init(loggedEntries: counted.count, calories: counted.reduce(0) { $0 + ($1.calories ?? 0) }.rounded(),
                         status: status.status, minCalories: status.minCalories, budget: day.budget)
        }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = TimeZone(identifier: timezone)
        formatter.dateFormat = "yyyy-MM-dd"
        return DaySnapshot(date: day?.date ?? formatter.string(from: Date()), timezone: timezone, food: food, trackers: trackers)
    }

    private func readTodayPart<T: Decodable>(_ path: String, session: Session) async -> T? {
        try? await request(session.server, path, token: session.token)
    }

}
