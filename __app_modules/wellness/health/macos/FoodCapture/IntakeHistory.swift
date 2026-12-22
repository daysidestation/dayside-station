import DesktopShell
import DesktopCore
import Foundation

public struct IntakeWeekDay: Decodable {
    public let date: String
    public let food: Double
}

public struct IntakeHistoryDay: Decodable {
    public struct Entry: Decodable {
        public let name: String?
        public let item: String?
        public let label: String?
        public let calories: Double?
        public let kind: String?
        public let status: String?
    }

    private struct Status: Decodable {
        let status: String?
        let minCalories: Double?
    }

    public let date: String
    public let items: [Entry]
    private let dayStatus: Status?
    private let budget: FoodBudget?

    public var loggedEntries: [Entry] {
        items.filter { $0.kind != "group" && !["pending", "rejected", "deleted"].contains($0.status ?? "") }
    }

    public var food: DaySnapshot.Food {
        let entries = loggedEntries
        return .init(loggedEntries: entries.count,
                     calories: entries.reduce(0) { $0 + ($1.calories ?? 0) }.rounded(),
                     status: dayStatus?.status, minCalories: dayStatus?.minCalories, budget: budget)
    }
}

public enum IntakeWeek {
    public static func weeksBack(for day: String, now: Date, timezone: TimeZone) -> Int? {
        let (calendar, formatter) = calendarAndFormatter(timezone)
        guard let date = formatter.date(from: day), formatter.string(from: date) == day,
              let difference = calendar.dateComponents([.day], from: date, to: calendar.startOfDay(for: now)).day,
              difference >= 0 else { return nil }
        return difference / 7
    }

    public static func dates(ending now: Date, weeksBack: Int, timezone: TimeZone) -> [String] {
        let (calendar, formatter) = calendarAndFormatter(timezone)
        return (-6...0).compactMap { day in
            calendar.date(byAdding: .day, value: day - weeksBack * 7, to: now).map(formatter.string(from:))
        }
    }

    private static func calendarAndFormatter(_ timezone: TimeZone) -> (Calendar, DateFormatter) {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = timezone
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = calendar
        formatter.timeZone = timezone
        formatter.dateFormat = "yyyy-MM-dd"
        return (calendar, formatter)
    }
}

extension SessionClient {
    public func intakeWeek(_ session: Session, from: String, through: String) async throws -> [IntakeWeekDay] {
        struct Response: Decodable { let days: [IntakeWeekDay] }
        try await checkAccount(session)
        let response: Response = try await request(session.server, "/api/v1/health/budget/range?from=\(from)&to=\(through)", token: session.token)
        return response.days
    }

    public func intakeDay(_ session: Session, date: String) async throws -> IntakeHistoryDay {
        try await checkAccount(session)
        let day: IntakeHistoryDay = try await request(session.server, "/api/v1/health/day?date=\(date)", token: session.token)
        guard day.date == date else { throw URLError(.badServerResponse) }
        return day
    }
}
