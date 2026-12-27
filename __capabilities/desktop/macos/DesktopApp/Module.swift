public enum Registration {
    @MainActor public static func install() { SessionHandover.install() }
}
