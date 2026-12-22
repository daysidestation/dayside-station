public enum Registration {
    @MainActor public static func install() { print("registered") }
    @MainActor public static func run() { print("menu") }
}
