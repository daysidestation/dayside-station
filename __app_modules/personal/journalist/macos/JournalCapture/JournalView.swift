import DesktopApp
import DesktopCore
import DesktopShell
import Foundation
import SwiftUI

@MainActor final class JournalModel: ObservableObject {
    private let client = SessionClient()
    private let store: KeychainStore
    private let defaults: UserDefaults
    private var draft: CaptureDraft?
    private var session: Session?
    @Published var server: String
    @Published var username: String
    @Published var password = ""
    @Published var text = ""
    @Published var message = ""
    @Published var busy = false
    var ready: Bool { session != nil }
    var retry: Bool { draft != nil }

    init(profile: Profile, id: String) {
        store = KeychainStore(service: id)
        defaults = UserDefaults(suiteName: id) ?? .standard
        server = defaults.string(forKey: "server") ?? profile.serverURL?.absoluteString ?? ""
        username = defaults.string(forKey: "username") ?? profile.username ?? ""
    }

    func restore() async {
        guard !ready, !busy else { return }
        busy = true
        defer { busy = false }
        do {
            guard let saved = try await store.load() else { return }
            session = try await client.provision(server: saved.server, token: saved.token, expectedUsername: saved.account.username)
        } catch { message = ConnectionFailure.message(error) }
    }

    func perform() async {
        guard !busy else { return }
        busy = true
        defer { busy = false; password = "" }
        do {
            if let session {
                let pending = draft ?? CaptureDraft(kind: .entry, text: text)
                draft = pending
                _ = try await CaptureClient(client: client).submit(pending, session: session)
                draft = nil
                text = ""
                message = TextEntry.receipt
            } else {
                guard let origin = ServerOrigin.parse(server) else { throw URLError(.badURL) }
                let verified = try await client.login(server: origin, username: username, password: password)
                try await store.save(verified)
                defaults.set(origin.absoluteString, forKey: "server")
                defaults.set(username, forKey: "username")
                session = verified
                message = ""
            }
        } catch { message = ConnectionFailure.message(error) }
    }

    func signOut() async {
        guard !busy, let session else { return }
        busy = true
        defer { busy = false }
        do {
            try await store.clear()
            self.session = nil
            text = ""
            draft = nil
            message = ""
            try await client.logout(session)
        } catch { message = ConnectionFailure.message(error) }
    }
    func discard() { draft = nil; text = ""; message = "" }
}

@MainActor struct JournalView: View {
    @StateObject private var model: JournalModel
    init(profile: Profile, id: String) {
        _model = StateObject(wrappedValue: JournalModel(profile: profile, id: id))
    }
    var body: some View {
        VStack(alignment: .leading) {
            Text(TextEntry.title).font(.headline)
            if model.ready {
                Text(TextEntry.prompt)
                TextEditor(text: $model.text).frame(height: 128).disabled(model.retry)
                HStack {
                    Button(model.retry ? "Retry" : "Send") { Task { await model.perform() } }
                        .disabled(model.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || model.text.utf8.count > 16384)
                    if model.retry { Button("Discard") { model.discard() } }
                    Button("Sign Out") { Task { await model.signOut() } }
                }
            } else {
                TextField("HTTPS server", text: $model.server)
                TextField("Username", text: $model.username)
                SecureField("Password", text: $model.password)
                Button("Sign In") { Task { await model.perform() } }
            }
            Text(model.message)
        }.disabled(model.busy).task { await model.restore() }
    }
}
