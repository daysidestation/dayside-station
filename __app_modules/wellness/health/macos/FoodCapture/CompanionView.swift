import DesktopApp
import DesktopShell
import DesktopCore
import AppKit
import SwiftUI

private struct PopoverContentHeight: PreferenceKey {
    static let defaultValue: CGFloat? = nil

    static func reduce(value: inout CGFloat?, nextValue: () -> CGFloat?) {
        value = nextValue() ?? value
    }
}

struct CompanionView: View {
    @Environment(\.colorScheme) private var scheme
    @ObservedObject var model: CompanionModel
    @ObservedObject var shortcuts: DesktopShortcuts
    @ObservedObject var presentation: PopoverPresentation
    @ObservedObject var lead: HomeLead
    let openCapture: (CaptureDraft.Kind, CaptureOrigin) -> Void
    let close: () -> Void
    let retryHeldIntake: () -> Void
    let submitCapture: () -> Void
    let openHome: () -> Void

    @State private var naturalHeight: CGFloat?
    @State private var captureFocusRequestID: UInt64?
    @State private var route: PopoverRoute = .setup
    @AppStorage("panel.page") private var pageID = "now"
    @FocusState private var setupFocus: SetupField?

    private enum SetupField { case server, username, password }

    @State private var lunch = ""
    @State private var evening = ""
    @FocusState private var captureFocused: Bool

    @State private var confirmingDiscard = false

    var body: some View {
        let heightLimit = presentation.availableSize?.height ?? .infinity
        let availableWidth = presentation.availableSize?.width ?? .infinity
        let width = presentation.voiceOnly ? min(DesktopDesign.voiceWidth, availableWidth)
            : CGFloat(route.width(available: Double(availableWidth)))
        Group {
            if isExpanded { fullView } else { compactView }
        }
        .frame(width: isExpanded ? min(DesktopDesign.fullSize.width, availableWidth) : width,
               height: isExpanded ? min(DesktopDesign.fullSize.height, heightLimit) : naturalHeight.map { min($0, heightLimit) })
        .frame(maxHeight: heightLimit)
        .background(PopoverPalette(scheme: scheme).surface.ignoresSafeArea())
        .tint(PopoverPalette(scheme: scheme).link)
        .onPreferenceChange(PopoverContentHeight.self) { naturalHeight = $0 }
        .onExitCommand {
            if !presentation.voiceOnly, route == .capture(.dated) { model.cancelVoiceCaptureOnEscape() }
            close()
        }
        .onChange(of: model.session != nil, initial: true) { _, _ in
            if model.session == nil || route == .setup { returnToMain() }
        }
        .onChange(of: model.captureKind) { _, kind in
            if !presentation.voiceOnly, kind == nil, case .capture = route { returnToMain() }
        }
        .onChange(of: presentation.request, initial: true) { _, request in
            guard let request else { return }
            apply(request)
        }
        .task(id: model.todayAcceptance) {
            guard let receipt = model.todayAcceptance, receipt.context.kind == .entry else { return }
            do { try await Task.sleep(for: .seconds(4)) } catch { return }
            model.dismissEntryReceipt(receipt)
        }
        .onChange(of: model.household?.householdName) { _, _ in focusSetup() }
        .onAppear { focusSetup() }
    }

    private var isExpanded: Bool { presentation.expanded && !presentation.voiceOnly && model.session != nil }

    private var compactView: some View {
        ScrollView {
            content
                .padding(presentation.voiceOnly ? DesktopDesign.voiceInset : DesktopDesign.inset)
                .frame(maxWidth: .infinity, alignment: .leading)
                .fixedSize(horizontal: false, vertical: true)
                .background {
                    GeometryReader { geometry in
                        Color.clear.preference(key: PopoverContentHeight.self, value: geometry.size.height)
                    }
                }
        }
        .scrollBounceBehavior(.basedOnSize)
    }

    private var content: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.sectionGap) {
            if presentation.voiceOnly {
                voiceOnlyCapture
            } else {
                regularContent
            }
        }
    }

    @ViewBuilder private var regularContent: some View {
        if route != .home && route != .setup {
            taskHeader
        }

        switch route {
        case .setup:
            if model.canRetrySessionRestore {
                SectionTitle("Reconnect to Dayside Station")
                HStack {
                    Button("Change Server") { model.changeServer(); focusSetup() }
                        .disabled(model.busy)
                    Spacer()
                    Button("Try Again") { Task { await model.restore() } }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .disabled(model.busy)
                }
            } else {
                setup
            }
            if model.profile.requiresAccount { BrowserLinks(model: model) }
        case .home:
            if model.session != nil { ForEach(lead.ordered(HomeSection.items)) { $0.view($0.id == lead.first(of: HomeSection.items)) } }
            CompanionHome(model: model, openCapture: openCapture, part: model.session == nil ? .everything : .compact)
        case .capture(let kind):
            capture(kind)
        case .shortcuts:
            ShortcutSettings(shortcuts: shortcuts)
        case .reminders:
            reminderSettings
        }

        if route == .setup && model.recoveringDraft {
            Label("Sign in to the same account to recover your draft.", systemImage: "doc.text")
                .font(.callout).foregroundStyle(.secondary)
        }

        if let message = model.message {
            Label(message, systemImage: "info.circle")
                .font(.callout)
                .foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true)
        }
        if route == .home || route == .setup {
            Divider()
            footer
        }
        if route == .home, model.session != nil { ForEach(HomeSection.rails) { $0.view(false) } }
    }

    @ViewBuilder private var voiceOnlyCapture: some View {
        if let receipt = presentation.voiceReceipt {
            IntakeStatusRow(title: receipt.title, symbol: "checkmark.circle.fill", tint: .green)
        } else if model.sending {
            IntakeStatusRow(title: presentation.voiceBlocker == .sending ? "Finishing current draft…" : "Logging intake…")
        } else if model.session == nil {
            HeldIntakeRecovery(title: "Sign in to log intake",
                               detail: model.recoveringDraft ? "Sign in to the same account to recover your draft." : nil,
                               symbol: "person.crop.circle",
                               action: "Sign In", perform: openHome)
        } else if let kind = blockedVoiceDraftKind {
            HeldIntakeRecovery(title: kind == .dated ? "Intake draft in progress" : TextEntry.inProgress,
                               detail: "Finish or discard your draft to record a new intake.",
                               symbol: "doc.text", action: "Open Draft",
                               perform: { openCapture(kind, .today) })
        } else if let startedAt = model.recordingStartedAt {
            HeldIntakePanel(startedAt: startedAt)
        } else if model.intakeAudio != nil && model.holdingIntakeKey {
            IntakeStatusRow(title: "Release to log", detail: "Recording limit reached", symbol: "mic.fill")
        } else if let message = model.captureMessage, model.canSendCapture, model.intakeAudio != nil,
                  presentation.request?.destination == .capture(CaptureContext(kind: .dated, origin: .heldShortcut)) {
            if model.hasPendingCapture {
                HeldIntakeRecovery(title: "Delivery unconfirmed", detail: message, symbol: "arrow.clockwise.circle",
                                   action: "Retry", perform: retryHeldIntake)
            } else {
                HeldIntakeRecovery(title: "Intake not logged", detail: message, symbol: "xmark.circle",
                                   action: "Review Recording", perform: { openCapture(.dated, .today) })
            }
        } else if model.requestingMicrophone {
            IntakeStatusRow(title: "Waiting for microphone access…", detail: "Allow access to record intake.")
        } else if model.needsMicrophoneSettings {
            HeldIntakeRecovery(title: "Microphone access needed", detail: "Allow Dayside to use the microphone.",
                               symbol: "mic.slash", action: "Open Settings", perform: openMicrophoneSettings)
        } else if model.heldRecordingOutcome == .unreadable {
            HeldIntakeRecovery(title: "Couldn’t read the recording", detail: model.captureMessage,
                               symbol: "mic.slash", action: "Open Recorder",
                               perform: { openCapture(.dated, .today) })
        } else if let message = model.captureMessage {
            IntakeStatusRow(title: "Intake not logged", detail: message,
                            symbol: "xmark.circle", tint: .orange)
        } else {
            IntakeStatusRow(title: "Hold the intake shortcut to record", symbol: "mic")
        }
    }

    private var blockedVoiceDraftKind: CaptureDraft.Kind? {
        switch presentation.voiceBlocker {
        case .existingDraft(let kind): kind
        case .sending: model.activeDraftKind
        case nil: nil
        }
    }

    private func openMicrophoneSettings() {
        if let url = URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone") {
            NSWorkspace.shared.open(url)
        }
    }

    private func apply(_ request: PopoverRequest) {
        captureFocused = false
        switch request.destination {
        case .home:
            returnToMain()
            focusSetup()
        case .capture(let context):
            guard model.session != nil else { returnToMain(); return }
            setupFocus = nil
            route = PopoverRoute.captureDestination(requested: context.kind, activeDraft: model.activeDraftKind)
            captureFocusRequestID = request.id
        }
    }

    private var panelTitle: String {
        switch route {
        case .home, .setup: model.profile.label
        case .capture(.dated): model.captureContext?.intakeDate.map { "Log Intake · \($0)" } ?? "Log Intake"
        case .capture(.entry): TextEntry.title
        case .reminders: "Reminder Settings"
        case .shortcuts: "Keyboard Shortcuts"
        }
    }

    /// The feature pages and the panel's own, in menu order.
    private var pages: [AppSection.Item] {
        var own: [AppSection.Item] = []
        func add(_ id: String, _ title: String, _ symbol: String, _ order: Int, _ part: CompanionHome.Part) {
            own.append(.init(id: id, title: title, symbol: symbol, order: order) {
                AnyView(CompanionHome(model: model, openCapture: openCapture, part: part))
            })
        }
        if model.has("food-reminders") || model.has("tracker-status") { add("health", "Health", "heart", 20, .health) }
        if !captureKinds.isEmpty { own.append(.init(id: "capture", title: "Quick Capture", symbol: "square.and.pencil", order: 30) { AnyView(EmptyView()) }) }
        if model.has("links"), !model.profile.links.isEmpty { add("links", "Open in Browser", "globe", 60, .links) }
        return (AppSection.items + own).sorted { $0.order < $1.order }
    }

    private var captureKinds: [CaptureDraft.Kind] {
        (model.has("meal-capture") ? [.dated] : []) + (model.has(TextEntry.feature) ? [.entry] : [])
    }

    private var isCapturing: Bool { if case .capture = route { true } else { false } }

    private func openPage(_ id: String) {
        // Capture goes straight to the editor. The page before it is where a sent entry returns to.
        if id == "capture", let kind = model.activeDraftKind ?? captureKinds.first {
            if !isCapturing { openCapture(kind, .today) }
            return
        }
        pageID = id
        if route != .home { openHome() }
    }

    private var fullView: some View {
        let pages = pages
        let page = isCapturing ? pages.first { $0.id == "capture" }
            : pages.first { $0.id == pageID && $0.id != "capture" } ?? pages.first
        return HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 2) {
                ForEach(pages) { item in
                    let isShown = item.id == page?.id && (route == .home || isCapturing)
                    Button { openPage(item.id) } label: {
                        Label(item.title, systemImage: item.symbol)
                            .labelStyle(MenuLabel())
                            .foregroundStyle(isShown ? PopoverPalette(scheme: scheme).surface : Color.primary)
                            .background(isShown ? Color.primary : .clear, in: RoundedRectangle(cornerRadius: 6))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(isShown ? .isSelected : [])
                }
                Spacer()
                Button { presentation.expanded = false } label: {
                    Label("Compact View", systemImage: "arrow.down.right.and.arrow.up.left").labelStyle(MenuLabel())
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain).foregroundStyle(.secondary)
                Divider().padding(.vertical, 6)
                footer
            }
            .padding(10).frame(width: 190)
            .background(.quaternary.opacity(0.4))
            Divider()
            ScrollView {
                VStack(alignment: .leading, spacing: DesktopDesign.sectionGap) {
                    if route == .home, let page {
                        Text(page.title).font(.title2.weight(.semibold)).accessibilityAddTraits(.isHeader)
                        page.view()
                        if let message = model.message { Text(message).font(.callout).foregroundStyle(.secondary) }
                    } else {
                        if isCapturing, model.activeDraftKind == nil, !model.recordingIntake, captureKinds.count > 1 {
                            Picker("Entry", selection: Binding(get: { model.captureKind ?? .dated }, set: { openCapture($0, .today) })) {
                                Text("Food").tag(CaptureDraft.Kind.dated)
                                Text("Journal").tag(CaptureDraft.Kind.entry)
                            }
                            .pickerStyle(.segmented).labelsHidden().fixedSize()
                        }
                        regularContent.frame(maxWidth: 480, alignment: .leading)
                    }
                }
                .padding(20)
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .scrollBounceBehavior(.basedOnSize)
        }
    }

    private var taskHeader: some View {
        HStack(spacing: DesktopDesign.controlGap) {
            Button {
                if case .capture = route { openHome() }
                else { returnToMain() }
            } label: {
                Image(systemName: "chevron.left").frame(width: 22, height: 22)
            }
            .buttonStyle(.plain)
            .help("Back")
            .accessibilityLabel("Back")
            Text(panelTitle).font(.headline).accessibilityAddTraits(.isHeader)
            Spacer()
        }
    }

    private var footer: some View {
        HStack(spacing: DesktopDesign.controlGap) {
            Image(nsImage: BrandMark.image(size: 16))
                .foregroundStyle(.secondary)
                .accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 2) {
                Text(model.profile.label).font(.callout.weight(.medium))
                if let session = model.session {
                    Text("\(session.account.username) · \(session.account.householdName)")
                        .font(.caption).foregroundStyle(.secondary).lineLimit(1)
                }
            }
            Spacer(minLength: 6)
            if model.session != nil && !presentation.expanded {
                Button { presentation.expanded = true } label: {
                    Image(systemName: "arrow.up.left.and.arrow.down.right").frame(width: 24, height: 24).contentShape(Rectangle())
                }
                .buttonStyle(.borderless).foregroundStyle(.secondary)
                .help("Open the full view").accessibilityLabel("Open the full view")
            }
            Menu {
                Button("Keyboard Shortcuts…") { route = .shortcuts }
                if !model.profile.requiresAccount && route == .home {
                    Button("Change Server…") { route = .setup; focusSetup() }
                }
                if model.session != nil {
                    if model.has("food-reminders") {
                        Button("Reminder Settings…") {
                            lunch = model.times.lunch
                            evening = model.times.evening
                            route = .reminders
                        }
                    }
                    if HomeSection.items.filter({ $0.title != nil }).count > 1 {
                        Picker("Show First on This Screen", selection: Binding(
                            get: { lead.first(of: HomeSection.items) ?? "" }, set: { lead.choose($0) })) {
                            ForEach(HomeSection.items.filter { $0.title != nil }) { Text($0.title ?? "").tag($0.id) }
                        }
                        .pickerStyle(.menu)
                    }
                    ForEach(HeaderMenu.items) { item in
                        Button(item.title) { close(); item.action() }
                    }
                    Divider()
                    Button("Sign Out") {
                        returnToMain()
                        Task { await model.signOut() }
                    }.disabled(model.busy || model.sending)
                }
                Divider()
                Button("Quit \(model.profile.label)") { NSApplication.shared.terminate(nil) }
                    .keyboardShortcut("q", modifiers: .command)
            } label: {
                Image(systemName: "ellipsis.circle")
                    .font(.body)
                    .foregroundStyle(.secondary)
                    .accessibilityLabel("Dayside options")
            }
            .menuStyle(.borderlessButton)
            .menuIndicator(.hidden)
            .fixedSize()
        }
    }

    @ViewBuilder private var setup: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            if let household = model.household {
                SectionTitle("Sign in to \(household.householdName ?? "Dayside Station")")
                TextField("Username", text: $model.username)
                    .focused($setupFocus, equals: .username)
                SecureField("Password", text: $model.password)
                    .focused($setupFocus, equals: .password)
                HStack {
                    Button("Change Server") { model.changeServer(); focusSetup() }
                        .disabled(model.busy)
                    Spacer()
                    Button("Sign In") { Task { await model.signIn() } }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .disabled(model.busy || model.username.isEmpty || model.password.isEmpty)
                }
            } else {
                SectionTitle(model.profile.requiresAccount ? "Connect to Dayside Station" : "Dayside Station Server")
                TextField("https://dayside.example.com", text: $model.serverText)
                    .accessibilityLabel("Server address")
                    .focused($setupFocus, equals: .server)
                HStack {
                    Spacer()
                    if model.busy { ProgressView().controlSize(.small) }
                    Button(model.profile.requiresAccount ? "Connect" : "Save Server") {
                        if model.profile.requiresAccount {
                            Task { await model.connect() }
                        } else {
                            model.saveBrowserServer()
                            returnToMain()
                        }
                    }
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.defaultAction)
                        .disabled(model.busy || ServerOrigin.parse(model.serverText) == nil)
                }
            }
        }
        .textFieldStyle(.roundedBorder)
        .controlSize(.large)
    }

    private func returnToMain() {
        captureFocused = false
        captureFocusRequestID = nil
        if model.profile.requiresAccount {
            route = model.session == nil ? .setup : .home
        } else {
            route = model.browserServer == nil ? .setup : .home
        }
    }

    private func focusSetup() {
        guard route == .setup else { return }
        setupFocus = model.household == nil ? .server : model.username.isEmpty ? .username : .password
    }

    private func capture(_ kind: CaptureDraft.Kind) -> some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            if let startedAt = model.recordingStartedAt {
                IntakeRecordingView(startedAt: startedAt, releasingSends: model.holdingIntakeKey, stop: model.stopIntakeRecording)
            } else if model.holdingIntakeKey && model.intakeAudio != nil {
                Label("Recording limit reached. Release to log.", systemImage: "mic.fill")
                    .font(.callout)
            } else if model.intakeAudio != nil {
                IntakeRecordingReview(duration: model.intakeAudioDuration, sending: model.sending,
                                      requestingMicrophone: model.requestingMicrophone,
                                      play: model.playIntakeRecording,
                                      recordAgain: model.canReplaceIntakeRecording ? {
                                          Task { await model.startIntakeRecording(replacing: true) }
                                      } : nil)
            } else if model.sending || model.hasPendingCapture {
                // On its way, or waiting for Retry: it is read, not edited, so it does not look like a field.
                // The same height, so nothing moves.
                ScrollView {
                    Text(model.captureText)
                        .foregroundStyle(.secondary)
                        .textSelection(.enabled)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.top, 5).padding(.horizontal, 10)
                }
                .frame(height: 142)
                .accessibilityLabel(kind == .dated ? "Intake being sent" : "Entry being sent")
            } else {
                TextEditor(text: $model.captureText)
                    .font(.body)
                    .padding(5)
                    .scrollContentBackground(.hidden)
                    .frame(height: 142)
                    .background(.background, in: RoundedRectangle(cornerRadius: 7))
                    .overlay {
                        RoundedRectangle(cornerRadius: 7)
                            .strokeBorder(captureFocused ? Color.accentColor : Color.secondary.opacity(0.3),
                                          lineWidth: captureFocused ? 2 : 1)
                            .allowsHitTesting(false)
                    }
                    .overlay(alignment: .topLeading) {
                        if model.captureText.isEmpty {
                            Text(kind == .dated ? "What did you eat?" : TextEntry.prompt)
                                .foregroundStyle(.secondary)
                                .padding(.top, 10).padding(.leading, 10)
                                .allowsHitTesting(false)
                                .accessibilityHidden(true)
                        }
                    }
                    .focused($captureFocused)
                    .accessibilityLabel(kind == .dated ? "Intake description" : TextEntry.title)
            }
            if !model.recordingIntake && !model.holdingIntakeKey {
                HStack {
                    if model.activeDraftKind != nil {
                        Button("Discard") { confirmingDiscard = true }
                            .buttonStyle(.borderless)
                            .disabled(model.sending)
                    } else if kind == .dated && model.captureText.isEmpty {
                        Button("Record Voice", systemImage: "mic") {
                            Task { await model.startIntakeRecording() }
                        }
                        .disabled(model.requestingMicrophone)
                    }
                    Spacer()
                    if model.sending { ProgressView().controlSize(.small) }
                    Button(captureSubmitTitle, action: submitCapture)
                        .buttonStyle(.borderedProminent)
                        .keyboardShortcut(.return, modifiers: .command)
                        .disabled(!model.canSendCapture)
                }
            }
            if model.captureText.utf8.count > 16_384 {
                Text("This entry exceeds 16 KB.").font(.caption)
            }
            if let message = model.captureMessage {
                Text(message).font(.caption)
            }
        }
        .onDisappear {
            if model.holdingIntakeKey { model.cancelHeldIntake() }
            else { model.stopIntakeRecording() }
        }
        .confirmationDialog("Discard this draft?", isPresented: $confirmingDiscard, titleVisibility: .visible) {
            Button("Discard Draft", role: .destructive) { model.discardCapture() }
                .disabled(model.sending)
            Button("Keep Draft", role: .cancel) {}
        }
        .task(id: captureFocusRequestID) {
            guard let id = captureFocusRequestID else { return }
            await Task.yield()
            guard !Task.isCancelled, presentation.request?.id == id else { return }
            captureFocused = true
            captureFocusRequestID = nil
        }
    }

    private var captureSubmitTitle: String {
        if model.sending { return "Sending…" }
        if model.hasPendingCapture { return "Retry" }
        return model.intakeAudio == nil ? "Send" : "Log Recording"
    }

    private var reminderSettings: some View {
        VStack(alignment: .leading, spacing: DesktopDesign.controlGap) {
            Grid(alignment: .leading) {
                GridRow { Text("Lunch"); ReminderTime(title: "Lunch", time: $lunch) }
                GridRow { Text("Evening"); ReminderTime(title: "Evening", time: $evening) }
            }
            Button("Save Times") { model.setTimes(lunch: lunch, evening: evening) }
            Button(model.wantsNotifications ? "Turn Off Notifications" : "Enable Notifications") {
                if model.wantsNotifications { model.disableNotifications() }
                else { Task { await model.enableNotifications() } }
            }
            .disabled(model.requestingNotificationPermission)
            if model.wantsNotifications {
                Button(model.sendingTestBanner ? "Checking…" : "Send Test Banner") {
                    Task { await model.sendTestBanner() }
                }
                .disabled(model.sendingTestBanner || model.requestingNotificationPermission)
            }
            if let result = model.testBannerMessage {
                Text(result).font(.callout).foregroundStyle(.secondary)
            }
            if model.notificationPermissionDenied {
                Text("macOS banners are off for Dayside. Check Notifications in System Settings.")
                    .font(.callout).foregroundStyle(.secondary)
            }
        }
        .textFieldStyle(.roundedBorder)
    }
}

private struct MenuLabel: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: 8) {
            configuration.icon.frame(width: 18)
            configuration.title.lineLimit(1)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 8).frame(minHeight: 30)
    }
}

/// A time of day in the person's own clock format. It is kept as "HH:mm".
struct ReminderTime: View {
    let title: String
    @Binding var time: String

    var body: some View {
        DatePicker(title, selection: Binding(get: { Self.date(time) }, set: { time = Self.text($0) }), displayedComponents: .hourAndMinute)
            .labelsHidden().fixedSize()
    }

    // An ordinary day, so a clock change today moves nothing.
    static func date(_ text: String) -> Date {
        let parts = text.split(separator: ":").compactMap { Int($0) }
        let day = DateComponents(year: 2001, month: 1, day: 1, hour: parts.first ?? 12, minute: parts.count > 1 ? parts[1] : 0)
        return Calendar.current.date(from: day) ?? .now
    }

    static func text(_ date: Date) -> String {
        let parts = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", parts.hour ?? 0, parts.minute ?? 0)
    }
}
