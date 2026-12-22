import DesktopApp
import DesktopShell
import DesktopCore
import SwiftUI

struct IntakeHistoryView: View {
    @ObservedObject var model: CompanionModel
    let openCapture: (CaptureDraft.Kind, CaptureOrigin) -> Void

    @State private var totals: [String: Double] = [:]
    @State private var selectedDay: IntakeHistoryDay?
    @State private var dayFailed = false
    @State private var reload = 0

    private var dates: [String] {
        IntakeWeek.dates(ending: Date(), weeksBack: model.historyOffset, timezone: model.historyTimeZone)
    }

    var body: some View {
        let week = dates
        let date = model.historyDate
        let receipt = model.todayAcceptance?.context.intakeDate == date ? model.todayAcceptance : nil
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Button { stepDay(by: -1) } label: {
                    Image(systemName: "chevron.left").font(.caption.weight(.semibold))
                        .frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .accessibilityLabel("Previous day")
                .help("Previous day")
                Spacer()
                if date != nil {
                    Button("Today") { model.historyOffset = 0; model.historyDate = nil }
                }
                Spacer()
                Button { stepDay(by: 1) } label: {
                    Image(systemName: "chevron.right").font(.caption.weight(.semibold))
                        .frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .accessibilityLabel("Next day")
                .help("Next day")
                .disabled(date == nil)
            }
            .buttonStyle(.borderless)
            .foregroundStyle(.secondary)
            HStack(spacing: 3) {
                ForEach(week, id: \.self) { day in
                    let isToday = model.historyOffset == 0 && day == week.last
                    let isSelected = date == day || (date == nil && isToday)
                    let calories = isToday ? (model.food ?? model.cachedTodayFood)?.calories ?? totals[day] : totals[day]
                    Button { model.historyDate = isToday ? nil : day } label: {
                        VStack(spacing: 2) {
                            Text(formatted(day, pattern: "EEEEE")).font(.caption2)
                            Text(formatted(day, pattern: "d")).font(.callout.weight(.semibold))
                            Text(calories.map { $0.formatted(.number.precision(.fractionLength(0))) } ?? "–")
                                .font(.caption2).monospacedDigit().foregroundStyle(.secondary)
                        }
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, 4)
                        .background(isSelected ? Color.accentColor.opacity(0.2) : .clear, in: RoundedRectangle(cornerRadius: 6))
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(formatted(day, pattern: "EEEE, MMMM d"))
                    .accessibilityValue(calories.map { "\($0.formatted()) calories logged" } ?? "Calories unavailable")
                    .accessibilityAddTraits(isSelected ? .isSelected : [])
                }
            }
            if let date { history(date, saved: receipt?.context.intakeDate != nil) }
        }
        .task(id: WeekRequest(dates: week, receipt: model.todayAcceptance?.inputID, reload: reload)) {
            guard let first = week.first, let last = week.last else { return }
            totals = [:]
            let result = try? await model.intakeWeek(from: first, through: last)
            guard !Task.isCancelled else { return }
            for day in result ?? [] { totals[day.date] = day.food }
        }
        .task(id: DayRequest(date: date, receipt: receipt?.inputID, reload: reload)) {
            dayFailed = false
            selectedDay = nil
            guard let date else { return }
            do {
                let day = try await model.intakeDay(date)
                guard !Task.isCancelled else { return }
                selectedDay = day
            } catch {
                guard !Task.isCancelled else { return }
                dayFailed = true
            }
        }
    }

    private struct WeekRequest: Equatable {
        let dates: [String]
        let receipt: String?
        let reload: Int
    }

    private struct DayRequest: Equatable {
        let date: String?
        let receipt: String?
        let reload: Int
    }

    private func stepDay(by direction: Int) {
        let week = dates
        guard let current = model.historyDate ?? week.last,
              let index = week.firstIndex(of: current) else { return }
        let next = index + direction
        let day: String?
        if week.indices.contains(next) {
            day = week[next]
        } else if next < 0 {
            model.historyOffset += 1
            day = dates.last
        } else if model.historyOffset > 0 {
            model.historyOffset -= 1
            day = dates.first
        } else {
            return
        }
        model.historyDate = model.historyOffset == 0 && day == dates.last ? nil : day
    }

    private func formatted(_ day: String, pattern: String) -> String {
        let formatter = DateFormatter()
        formatter.timeZone = model.historyTimeZone
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd"
        guard let date = formatter.date(from: day) else { return day }
        formatter.locale = .current
        formatter.dateFormat = pattern
        return formatter.string(from: date)
    }

    private func history(_ date: String, saved: Bool) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                SectionTitle(formatted(date, pattern: "EEE, MMM d, yyyy"))
                Spacer()
                Button("Log Intake") { openCapture(.dated, .history(date)) }
                    .buttonStyle(.borderedProminent)
            }
            if saved {
                Label("Intake logged for \(formatted(date, pattern: "MMM d"))", systemImage: "checkmark.circle.fill")
                    .font(.callout).foregroundStyle(.green)
            }
            if let selectedDay, selectedDay.date == date {
                FoodBudgetView(food: selectedDay.food, isHistorical: true)
                DisclosureGroup("Logged entries (\(selectedDay.loggedEntries.count))") {
                    ForEach(Array(selectedDay.loggedEntries.enumerated()), id: \.offset) { _, entry in
                        HStack {
                            Text(entry.name ?? entry.item ?? entry.label ?? "Intake")
                            Spacer()
                            if let calories = entry.calories {
                                Text("\(calories.formatted(.number.precision(.fractionLength(0)))) kcal")
                                    .foregroundStyle(.secondary)
                            }
                        }
                        .font(.caption)
                    }
                }
                .font(.callout)
            } else if dayFailed {
                HStack {
                    Text("Food log unavailable").foregroundStyle(.secondary)
                    Button("Retry") { reload += 1 }
                }
            } else {
                ProgressView().controlSize(.small).accessibilityLabel("Loading food log")
            }
        }
    }
}
