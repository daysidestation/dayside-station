import DesktopShell
import DesktopCore
import Foundation

public struct DaySnapshot: Decodable {
    public struct Food: Decodable {
        public let loggedEntries: Int
        public let calories: Double
        public let status: String?
        public let minCalories: Double?
        public let budget: FoodBudget?
        public init(loggedEntries: Int, calories: Double, status: String?, minCalories: Double?, budget: FoodBudget? = nil) {
            self.loggedEntries = loggedEntries
            self.calories = calories
            self.status = status
            self.minCalories = minCalories
            self.budget = budget
        }
    }

    public struct Tracker: Decodable, Identifiable {
        public let id: String
        public let label: String
        public let status: String
        public let path: String?

        private enum CodingKeys: String, CodingKey { case id, name, label, status, path, url }

        public init(from decoder: Decoder) throws {
            let values = try decoder.container(keyedBy: CodingKeys.self)
            id = try values.decode(String.self, forKey: .id)
            label = try values.decodeIfPresent(String.self, forKey: .name) ?? values.decode(String.self, forKey: .label)
            status = try values.decode(String.self, forKey: .status)
            path = try values.decodeIfPresent(String.self, forKey: .url) ?? values.decodeIfPresent(String.self, forKey: .path)
        }
    }

    public let date: String
    public let timezone: String
    public let food: Food?
    public let trackers: [Tracker]?
    public init(date: String, timezone: String, food: Food?, trackers: [Tracker]?) {
        self.date = date
        self.timezone = timezone
        self.food = food
        self.trackers = trackers
    }
}

public enum FoodRule: String, Codable { case lunch, evening }

public struct ReminderHistory: Codable, Equatable {
    public var notified: Bool
    public var snoozedUntil: Date?
    private var deliveryID: UUID?

    public init(notified: Bool = false, snoozedUntil: Date? = nil) {
        self.notified = notified
        self.snoozedUntil = snoozedUntil
    }

    @discardableResult
    public mutating func markNotified() -> UUID {
        let id = UUID()
        notified = true
        snoozedUntil = nil
        deliveryID = id
        return id
    }

    @discardableResult
    public mutating func releaseNotification(_ id: UUID, restoring previous: Self) -> Bool {
        guard deliveryID == id, snoozedUntil == nil else { return false }
        self = previous
        return true
    }
}

public struct DailyReminderHistory: Codable {
    public let day: String
    private var rules: [String: ReminderHistory] = [:]
    private var snoozedUntil: Date?
    private var snoozeDeliveryID: UUID?

    public init(day: String) {
        self.day = day
    }

    public var snoozeDeadline: Date? {
        // Earlier versions stored snoozes with the rule that prompted them.
        snoozedUntil ?? rules.values.compactMap(\.snoozedUntil).max()
    }

    public func history(for rule: FoodRule) -> ReminderHistory {
        var history = rules[rule.rawValue] ?? .init()
        history.snoozedUntil = snoozeDeadline
        return history
    }

    public mutating func snooze(until date: Date) {
        clearLegacySnoozes()
        snoozedUntil = date
        snoozeDeliveryID = nil
    }

    public mutating func endSnooze() {
        clearLegacySnoozes()
        snoozedUntil = nil
        snoozeDeliveryID = nil
    }

    public mutating func markNotified(for rule: FoodRule) -> UUID {
        let consumesSnooze = snoozeDeadline != nil
        var history = rules[rule.rawValue] ?? .init()
        let id = history.markNotified()
        rules[rule.rawValue] = history
        if consumesSnooze {
            clearLegacySnoozes()
            snoozedUntil = nil
            snoozeDeliveryID = id
        }
        return id
    }

    public mutating func releaseNotification(_ id: UUID, restoring previous: Self, for rule: FoodRule) -> Bool {
        guard var history = rules[rule.rawValue] else { return false }
        var previousRule = previous.rules[rule.rawValue] ?? .init()
        previousRule.snoozedUntil = nil
        guard history.releaseNotification(id, restoring: previousRule) else { return false }
        rules[rule.rawValue] = history
        if snoozeDeliveryID == id {
            snoozedUntil = previous.snoozeDeadline
            snoozeDeliveryID = nil
        }
        return true
    }

    private mutating func clearLegacySnoozes() {
        rules = rules.mapValues { history in
            var history = history
            history.snoozedUntil = nil
            return history
        }
    }
}

public enum FoodNotificationAction {
    case openMeal, snooze

    public func isEligible(notificationAccount: String?, currentAccount: String?, date: String?,
                           timezone: String?, now: Date, rule: FoodRule?,
                           notificationID: String, activeID: String?, dueRule: FoodRule?) -> Bool {
        guard let currentAccount, notificationAccount == currentAccount,
              let date, let timezone, let rule,
              ReminderPolicy.isHouseholdDay(date, timezone: timezone, now: now) else { return false }
        switch self {
        case .openMeal: return true
        case .snooze: return dueRule == rule && notificationID == activeID
        }
    }
}

public struct ReminderDecision {
    public let rule: FoodRule?
    public let notify: Bool
}

public enum AttentionState: Equatable {
    case clear
    case unavailable
    case due(food: FoodRule?, redTrackerCount: Int)
}

public struct ReminderSchedule {
    public let deadline: Date
    private let refreshAt: Date?

    public init?(now: Date, refreshAt: Date?, expiresAt: Date?) {
        guard let deadline = [refreshAt, expiresAt].compactMap({ $0 }).filter({ $0 > now }).min() else { return nil }
        self.deadline = deadline
        self.refreshAt = refreshAt
    }

    public func shouldRefresh(at now: Date) -> Bool {
        refreshAt.map { $0 <= now } ?? false
    }
}

public enum ReminderPolicy {
    public static let snapshotLifetime: TimeInterval = 300

    private static func dayFormatter(timezone: String) -> DateFormatter? {
        guard let zone = TimeZone(identifier: timezone) else { return nil }
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.calendar = Calendar(identifier: .gregorian)
        formatter.timeZone = zone
        formatter.dateFormat = "yyyy-MM-dd"
        return formatter
    }

    public static func isHouseholdDay(_ day: String, timezone: String, now: Date) -> Bool {
        dayFormatter(timezone: timezone)?.string(from: now) == day
    }

    private static func freshDayFormatter(snapshot: DaySnapshot?, fetchedAt: Date?, now: Date) -> DateFormatter? {
        guard let snapshot, let fetchedAt, fetchedAt <= now,
              now < fetchedAt.addingTimeInterval(snapshotLifetime),
              let formatter = dayFormatter(timezone: snapshot.timezone),
              formatter.string(from: now) == snapshot.date else { return nil }
        return formatter
    }

    public static func isFresh(snapshot: DaySnapshot?, fetchedAt: Date?, now: Date) -> Bool {
        freshDayFormatter(snapshot: snapshot, fetchedAt: fetchedAt, now: now) != nil
    }

    public static func attention(snapshot: DaySnapshot?, fetchedAt: Date?, now: Date,
                                 foodRule: FoodRule?, includesTrackers: Bool = true) -> AttentionState {
        guard isFresh(snapshot: snapshot, fetchedAt: fetchedAt, now: now) else { return .unavailable }
        return attention(foodRule: foodRule, trackers: includesTrackers ? snapshot?.trackers : nil)
    }

    public static func attention(foodRule: FoodRule?, trackers: [DaySnapshot.Tracker]?) -> AttentionState {
        let redTrackerCount = trackers?.filter { $0.status == "red" }.count ?? 0
        guard foodRule != nil || redTrackerCount > 0 else { return .clear }
        return .due(food: foodRule, redTrackerCount: redTrackerCount)
    }

    public static func nextBoundary(after now: Date, timezone: String, times: Profile.ReminderTimes) -> Date? {
        guard let zone = TimeZone(identifier: timezone) else { return nil }
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = zone
        let thresholds = [times.lunch, times.evening].compactMap { time -> Date? in
            let components = time.split(separator: ":").compactMap { Int($0) }
            guard components.count == 2 else { return nil }
            return calendar.nextDate(after: now,
                matching: DateComponents(hour: components[0], minute: components[1], second: 0),
                matchingPolicy: .nextTime)
        }
        return (thresholds + [calendar.dateInterval(of: .day, for: now)?.end].compactMap { $0 }).min()
    }

    public static func evaluate(snapshot: DaySnapshot?, fetchedAt: Date?, now: Date,
                                times: Profile.ReminderTimes, history: ReminderHistory = .init()) -> ReminderDecision {
        let clear = ReminderDecision(rule: nil, notify: false)
        guard let food = snapshot?.food, food.status == nil,
              let formatter = freshDayFormatter(snapshot: snapshot, fetchedAt: fetchedAt, now: now) else { return clear }

        formatter.dateFormat = "HH:mm"
        let time = formatter.string(from: now)
        let rule: FoodRule
        if time >= times.evening, let floor = food.minCalories, food.calories < floor {
            rule = .evening
        } else if time >= times.lunch && time < times.evening && food.loggedEntries == 0 {
            rule = .lunch
        } else {
            return clear
        }

        if let until = history.snoozedUntil, now < until { return clear }
        return ReminderDecision(rule: rule, notify: !history.notified || history.snoozedUntil != nil)
    }
}

public enum TrackerLink {
    public static func resolve(_ value: String, at origin: URL) -> URL? {
        if let local = ServerOrigin.link(value, at: origin) { return local }
        guard let parts = URLComponents(string: value),
              let scheme = parts.scheme?.lowercased(), scheme == "https" || scheme == "http",
              let host = parts.host, !host.isEmpty, parts.user == nil, parts.password == nil else { return nil }
        return parts.url
    }
}
