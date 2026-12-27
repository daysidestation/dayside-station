import DesktopApp
import DesktopShell
import DesktopCore
import SwiftUI

private let homeColumns = [GridItem(.flexible()), GridItem(.flexible())]

struct CompanionHome: View {
    @Environment(\.colorScheme) private var scheme
    @State private var attentionDismissed = false
    @ObservedObject var model: CompanionModel
    let openCapture: (CaptureDraft.Kind, CaptureOrigin) -> Void
    /// The compact panel, one page of the full view, or everything for a panel with no full view.
    enum Part { case everything, compact, health, links }
    var part = Part.everything
    private func shows(_ parts: Part...) -> Bool { part == .everything || parts.contains(part) }

    var body: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.sectionGap) {
            if shows(.compact, .health), !attentionDismissed, case let .due(food, redTrackerCount) = model.attention {
                attention(food: food, redTrackerCount: redTrackerCount)
            }
            if shows(.compact) { captureTiles }
            if model.has("food-reminders") {
                if shows(.health) { IntakeHistoryView(model: model, openCapture: openCapture) }
                if shows(.compact, .health), part == .compact || model.historyDate == nil { today }
            }
            if shows(.health), model.has("tracker-status") { trackerSection }

            if shows(.links) { BrowserLinks(model: model, excludesHealth: part == .everything && model.has("food-reminders")) }
        }
        .onChange(of: attentionItems) { _, _ in attentionDismissed = false }
    }

    private var attentionItems: [String] {
        guard case let .due(food, redTrackerCount) = model.attention else { return [] }
        let trackerIDs = model.trackers?.filter { $0.status == "red" }.map(\.id).sorted() ?? []
        return [food?.rawValue ?? "", String(redTrackerCount)] + trackerIDs
    }

    private func attention(food: FoodRule?, redTrackerCount: Int) -> some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            HStack {
                Label {
                    SectionTitle("Needs Attention")
                } icon: {
                    Image(systemName: "circle.fill")
                        .font(.system(size: 8))
                        .foregroundStyle(.red)
                        .accessibilityHidden(true)
                }
                Spacer()
                Button {
                    attentionDismissed = true
                } label: {
                    Image(systemName: "xmark")
                        .font(.caption.weight(.semibold))
                        .frame(width: 24, height: 24)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.borderless)
                .foregroundStyle(.secondary)
                .accessibilityLabel("Dismiss Needs Attention")
                .help("Dismiss Needs Attention")
            }

            if let food {
                Text(food == .lunch ? "No food logged today" : "Food log may be incomplete")
                    .font(.callout.weight(.medium))
                if food == .evening, let snapshot = model.food ?? model.cachedTodayFood, let floor = snapshot.minCalories {
                    Text("\(calories(snapshot.calories)) logged · \(calories(floor)) kcal logging floor")
                        .font(.caption).foregroundStyle(.secondary)
                }
                ViewThatFits(in: .horizontal) {
                    HStack { foodActions }
                    VStack(alignment: .leading, spacing: 6) { foodActions }
                }
                if !model.notificationsEnabled {
                    if model.notificationPermissionDenied {
                        Text("Allow Dayside notifications in System Settings to get banners.")
                            .font(.caption).foregroundStyle(.secondary)
                    } else {
                        Button("Enable Notification Banners") { Task { await model.enableNotifications() } }
                            .buttonStyle(.link)
                            .disabled(model.requestingNotificationPermission)
                    }
                }
            }

            if redTrackerCount > 0 {
                let names = model.trackers?.filter { $0.status == "red" }.map(\.label) ?? []
                Text((names.isEmpty ? "Trackers need attention" : names.joined(separator: ", ")))
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(DesktopDesign.controlGap)
        .background(PopoverPalette(scheme: scheme).card, in: RoundedRectangle(cornerRadius: 8))
        .overlay(RoundedRectangle(cornerRadius: 8).strokeBorder(.secondary.opacity(0.22)))
    }

    @ViewBuilder private var foodActions: some View {
        if model.has("meal-capture") {
            Button(model.activeDraftKind == .dated ? "Resume Intake" : "Log Intake") { openCapture(.dated, .foodReminder) }
                .buttonStyle(.borderedProminent)
        }
        Button("Snooze for 1 Hour") { model.snooze() }
    }

    private func calories(_ amount: Double) -> String {
        amount.formatted(.number.precision(.fractionLength(0)))
    }

    @ViewBuilder private var captureTiles: some View {
        if model.has("meal-capture") || model.has(TextEntry.feature) {
            VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
                SectionTitle("Quick Capture")
                if let acceptance = model.todayAcceptance,
                   acceptance.context.kind == .entry || !model.has("food-reminders") {
                    captureReceipt(acceptance)
                }
                if let draft = model.activeDraftKind {
                    VStack(alignment: .leading, spacing: 5) {
                        ActionRow(title: draft == .dated ? "Resume Intake Draft" : TextEntry.resume,
                                  symbol: "doc.text", trailingSymbol: "chevron.right") { openCapture(draft, .today) }
                        if model.sending {
                            Label("Sending…", systemImage: "arrow.up.circle")
                                .font(.caption).foregroundStyle(.secondary)
                        } else if model.hasPendingCapture {
                            Text("Delivery unconfirmed. Open the draft to retry.")
                                .font(.caption).foregroundStyle(.secondary)
                        } else if model.restoredDraft {
                            Text("Draft recovered after sign-in.")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                    }
                } else {
                    HStack(spacing: DesktopDesign.controlGap) {
                        if model.has("meal-capture") {
                            CaptureTile(title: "Log Intake", symbol: "fork.knife") { openCapture(.dated, .today) }
                        }
                        if model.has(TextEntry.feature) {
                            CaptureTile(title: TextEntry.title, symbol: "square.and.pencil") { openCapture(.entry, .today) }
                        }
                    }
                }
            }
        }
    }

    private func captureReceipt(_ acceptance: CaptureAcceptance, detail: String? = nil) -> some View {
        VStack(alignment: .leading, spacing: 3) {
            Label(acceptance.title, systemImage: "checkmark.circle.fill")
                .font(.callout.weight(.medium)).foregroundStyle(.primary)
            if let detail {
                Text(detail).font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(8)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.green.opacity(0.12), in: RoundedRectangle(cornerRadius: 8))
    }

    private var today: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            HStack {
                SectionTitle("Today")
                Spacer()
                if model.refreshingToday {
                    ProgressView().controlSize(.small).accessibilityLabel("Refreshing Today")
                } else {
                    Button { Task { await model.refresh() } } label: {
                        Image(systemName: "arrow.clockwise")
                    }
                    .buttonStyle(.borderless)
                    .help("Refresh Today")
                    .accessibilityLabel("Refresh Today")
                }
            }
            if model.has("food-reminders") {
                let receiptDetail = model.mealReceiptDetail
                if let acceptance = model.todayAcceptance, acceptance.refreshesToday {
                    captureReceipt(acceptance, detail: receiptDetail)
                }
                if let cached = model.cachedTodayFood, model.food == nil || receiptDetail != nil {
                    VStack(alignment: .leading, spacing: 6) {
                        if let at = model.lastConfirmedAt {
                            Text("Last checked at \(at.formatted(date: .omitted, time: .shortened))")
                                .font(.caption).foregroundStyle(.secondary)
                        }
                        FoodBudgetView(food: cached)
                    }
                } else if let food = model.food {
                    FoodBudgetView(food: food)
                } else {
                    Label(model.refreshingToday ? "Checking food log…" : "Food log unavailable",
                          systemImage: model.refreshingToday ? "clock" : "wifi.slash")
                        .font(.callout).foregroundStyle(.secondary)
                }
                HStack {
                    if let food = model.food {
                        Menu {
                            if food.status == "done" || food.status == "fasting" {
                                Button("Reopen Day") { Task { await model.setDayClosure(.reopen) } }
                            } else {
                                Button("Done Logging") { Task { await model.setDayClosure(.done) } }
                                Button("Mark as Fasted") { Task { await model.setDayClosure(.fasting) } }
                            }
                        } label: {
                            Label(model.updatingDay ? "Updating…" : food.status == nil ? "Close Day" : "Day Status",
                                  systemImage: "checkmark.circle")
                                .font(.callout)
                        }
                        .menuStyle(.borderlessButton)
                        .fixedSize()
                        .disabled(model.updatingDay)
                    }
                    Spacer()
                    Button("Open Health") { model.open("/health") }.buttonStyle(.link)
                }
                if let error = model.dayUpdateError {
                    Text(error).font(.caption).foregroundStyle(.secondary)
                }
                if let until = model.snoozeUntil {
                    HStack {
                        Label("Snoozed until \(until.formatted(date: .omitted, time: .shortened))", systemImage: "clock")
                            .font(.callout).foregroundStyle(.secondary)
                        Spacer()
                        Button("End Snooze") { model.endSnooze() }.buttonStyle(.link)
                    }
                }
            }

        }
    }

    private var trackerSection: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            SectionTitle("Trackers")
            if let trackers = model.trackers {
                LazyVGrid(columns: [GridItem(.adaptive(minimum: 86), spacing: 4)], spacing: 2) {
                    ForEach(prioritizedTrackers(trackers)) { tracker in trackerRow(tracker) }
                }
                if trackers.isEmpty { Text("No trackers configured").foregroundStyle(.secondary) }
            } else {
                Text(model.refreshingToday ? "Checking trackers…" : "Tracker status unavailable")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
    }

    private func prioritizedTrackers(_ trackers: [DaySnapshot.Tracker]) -> [DaySnapshot.Tracker] {
        let priority = ["red": 0, "yellow": 1, "green": 2]
        return trackers.sorted { (priority[$0.status] ?? 3) < (priority[$1.status] ?? 3) }
    }

    @ViewBuilder private func trackerRow(_ tracker: DaySnapshot.Tracker) -> some View {
        let status = tracker.status.capitalized
        if let path = tracker.path, let server = model.session?.server,
           let url = TrackerLink.resolve(path, at: server) {
            ActionRow(title: tracker.label, symbol: "circle.fill",
                      symbolColor: trackerColor(tracker.status),
                      compact: true) {
                NSWorkspace.shared.open(url)
            }
            .accessibilityLabel(tracker.label)
            .accessibilityValue(status)
            .help("\(tracker.label) · \(status)")
        } else {
            Label {
                Text(tracker.label).font(.callout).lineLimit(1)
            } icon: {
                Image(systemName: "circle.fill")
                    .font(.system(size: 7)).foregroundStyle(trackerColor(tracker.status))
                    .frame(width: 12)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, 4)
            .frame(maxWidth: .infinity, minHeight: 24, alignment: .leading)
            .accessibilityValue(status)
        }
    }

    private func trackerColor(_ status: String) -> Color {
        switch status {
        case "red": .red
        case "yellow": .yellow
        case "green": .green
        default: .gray
        }
    }
}


struct BrowserLinks: View {
    @ObservedObject var model: CompanionModel

    var excludesHealth = false

    var body: some View {
        let links = model.profile.links.filter { !excludesHealth || $0.path != "/health" }
        if model.has("links"), !links.isEmpty, model.browserServer != nil {
            VStack(alignment: .leading, spacing: 2) {
                SectionTitle("Open in Browser").padding(.bottom, 4)
                LazyVGrid(columns: homeColumns, spacing: 2) {
                    ForEach(links) { link in
                        ActionRow(title: link.label, symbol: "globe", trailingSymbol: "arrow.up.right") {
                            model.open(link.path)
                        }
                    }
                }
            }
        }
    }
}
