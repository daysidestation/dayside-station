import DesktopApp
import DesktopShell
import DesktopCore
import SwiftUI

struct FoodBudgetView: View {
    @Environment(\.colorScheme) private var scheme
    @State private var showsDetails = false
    private var palette: PopoverPalette { PopoverPalette(scheme: scheme) }
    let food: DaySnapshot.Food
    var isHistorical = false

    var body: some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(alignment: .firstTextBaseline, spacing: 5) {
                Text(food.budget.map(headline) ?? "\(number(food.calories)) kcal logged")
                    .font(.title2.weight(.semibold)).monospacedDigit()
                    .fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 4)
                if food.budget != nil {
                    Button {
                        showsDetails.toggle()
                    } label: {
                        Image(systemName: showsDetails ? "info.circle.fill" : "info.circle")
                            .frame(width: 22, height: 22)
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.borderless)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel(showsDetails ? "Hide budget details" : "Show budget details")
                    .help("Budget details")
                }
                if let status = closure {
                    Text(status).font(.caption.weight(.medium))
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(.quaternary, in: Capsule())
                }
            }
            if let budget = food.budget {
                VStack(alignment: .leading, spacing: 4) {
                    ruler(budget).frame(height: 19)
                        .contentShape(Rectangle())
                        .help(rulerHelp(budget))
                    HStack(alignment: .top, spacing: 8) {
                        rulerLabel("Logged", number(food.calories), color: palette.link)
                        rulerLabel("Target", "\(number(budget.goalStart))–\(number(budget.goalEnd))", color: palette.goal)
                        if let even = budget.breakEven {
                            rulerLabel("Break-even", number(even), color: .primary)
                        }
                    }
                    .accessibilityElement(children: .contain)
                    .accessibilityLabel("Calorie budget in kilocalories")
                }
                if showsDetails {
                    Divider()
                    VStack(alignment: .leading, spacing: 4) {
                        if let even = budget.breakEven {
                            Text("\(number(even - budget.goalEnd))–\(number(even - budget.goalStart)) kcal estimated deficit at target")
                        }
                        Text("Base goal end  \(number(budget.baseEnd)) kcal")
                        if budget.exercise > 0 {
                            Text("Exercise  \(number(budget.exercise)) kcal")
                        }
                    }
                    .font(.caption).foregroundStyle(.secondary)
                }
            } else {
                Text("Goal range unavailable").font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(12)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(palette.card, in: RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10).strokeBorder(.secondary.opacity(0.22)))
    }

    private var closure: String? {
        switch food.status {
        case "done": "Done logging"
        case "fasting": "Fasted"
        case "unlogged": "Unlogged"
        default: nil
        }
    }

    private func number(_ value: Double) -> String {
        value.formatted(.number.precision(.fractionLength(0)))
    }

    private func headline(_ budget: FoodBudget) -> String {
        if isHistorical || closure != nil { return "\(number(food.calories)) kcal logged" }
        if budget.food < budget.goalStart {
            return "\(number(budget.goalStart - budget.food))–\(number(budget.goalEnd - budget.food)) kcal more to target"
        }
        if budget.food < budget.goalEnd {
            return "In range · Up to \(number(budget.goalEnd - budget.food)) kcal more"
        }
        if budget.food == budget.goalEnd { return "In range · At the upper limit" }
        return "\(number(budget.food - budget.goalEnd)) kcal above target"
    }

    private func rulerLabel(_ title: String, _ value: String, color: Color) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.caption2).foregroundStyle(.secondary)
            Text(value).font(.caption.weight(.semibold)).monospacedDigit().foregroundStyle(color)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .accessibilityElement(children: .combine)
    }

    private func rulerHelp(_ budget: FoodBudget) -> String {
        var labels = ["Current marker: \(number(food.calories)) kcal logged",
                      "Green band: \(number(budget.goalStart))–\(number(budget.goalEnd)) kcal target"]
        if budget.goalEnd > budget.baseEnd {
            labels.append("Striped band: +\(number(budget.goalEnd - budget.baseEnd)) kcal of exercise room after the \(number(budget.baseEnd)) kcal base goal")
        }
        if let even = budget.breakEven {
            labels.append("White tick: \(number(even)) kcal estimated break-even")
        }
        return labels.joined(separator: "\n")
    }

    private func ruler(_ budget: FoodBudget) -> some View {
        Canvas { context, size in
            func x(_ calories: Double) -> CGFloat { size.width * budget.fraction(calories) }
            let track = CGRect(x: 0, y: 6, width: size.width, height: 10)
            let shape = Path(roundedRect: track, cornerRadius: 4)
            context.fill(shape, with: .color(.secondary.opacity(0.20)))
            var inside = context
            inside.clip(to: shape)
            if budget.goalEnd > budget.goalStart {
                let range = CGRect(x: x(budget.goalStart), y: track.minY,
                                   width: x(budget.goalEnd) - x(budget.goalStart), height: track.height)
                inside.fill(Path(range), with: .color(palette.goal.opacity(0.28)))
            }
            let fill: Color = switch budget.position {
            case .below: palette.link
            case .within: palette.goal
            case .above, .breakEven: .orange
            case .surplus: .red
            }
            inside.fill(Path(CGRect(x: 0, y: track.minY, width: x(budget.food), height: track.height)), with: .color(fill))
            if budget.goalEnd > budget.baseEnd {
                let bonus = CGRect(x: x(budget.baseEnd), y: track.minY,
                                   width: x(budget.goalEnd) - x(budget.baseEnd), height: track.height)
                var hatch = inside
                hatch.clip(to: Path(bonus))
                for offset in stride(from: bonus.minX - track.height, to: bonus.maxX, by: 4) {
                    var slash = Path()
                    slash.move(to: CGPoint(x: offset, y: track.maxY))
                    slash.addLine(to: CGPoint(x: offset + track.height, y: track.minY))
                    hatch.stroke(slash, with: .color(.primary.opacity(0.32)), lineWidth: 1)
                }
            }
            func marker(_ value: Double, color: Color, dash: [CGFloat] = []) {
                var line = Path()
                line.move(to: CGPoint(x: x(value), y: track.minY - 1))
                line.addLine(to: CGPoint(x: x(value), y: track.maxY + 1))
                context.stroke(line, with: .color(color), style: StrokeStyle(lineWidth: 1.2, dash: dash))
            }
            marker(budget.goalStart, color: palette.goal)
            marker(budget.goalEnd, color: palette.goal)
            if budget.goalEnd > budget.baseEnd { marker(budget.baseEnd, color: .primary, dash: [2, 2]) }
            if let even = budget.breakEven { marker(even, color: .primary) }
            let cursor = x(budget.food)
            marker(budget.food, color: .primary)
            context.fill(Path(ellipseIn: CGRect(x: cursor - 2.5, y: 1, width: 5, height: 5)), with: .color(.primary))
        }
        .accessibilityHidden(true)
    }
}
