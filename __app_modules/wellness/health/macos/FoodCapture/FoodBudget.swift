import DesktopShell
import DesktopCore
import Foundation

/// The Health day budget on a food-calorie scale, including earned workout room.
public struct FoodBudget: Decodable {
    public struct Range: Decodable {
        public let floor: Double
        public let top: Double
    }

    public enum Position { case below, within, above, breakEven, surplus }

    public let food: Double
    public let exercise: Double
    public let maintenance: Double?
    public let range: Range

    public var goalStart: Double { max(0, range.floor) }
    public var breakEven: Double? {
        guard let maintenance, maintenance > 0 else { return nil }
        return maintenance + max(0, exercise)
    }
    public var baseEnd: Double { min(max(0, range.top), breakEven ?? .infinity) }
    public var goalEnd: Double { min(baseEnd + max(0, exercise), breakEven ?? .infinity) }

    public var position: Position {
        if let breakEven, food >= breakEven { return food == breakEven ? .breakEven : .surplus }
        if food > goalEnd { return .above }
        if food < goalStart { return .below }
        return .within
    }

    public var axisEnd: Double {
        (max(1, food, goalStart, goalEnd, breakEven ?? 0) * 1.12 / 500).rounded(.up) * 500
    }

    public func fraction(_ value: Double) -> Double { min(1, max(0, value / axisEnd)) }
}
