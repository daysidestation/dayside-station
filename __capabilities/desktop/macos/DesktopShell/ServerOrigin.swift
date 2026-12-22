import Foundation

public enum ServerOrigin {
    public static func parse(_ value: String) -> URL? {
        guard var url = URLComponents(string: value.trimmingCharacters(in: .whitespacesAndNewlines)),
              url.scheme?.lowercased() == "https", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil, url.query == nil, url.fragment == nil,
              url.percentEncodedPath.isEmpty || url.percentEncodedPath == "/" else { return nil }
        url.scheme = "https"
        url.host = host.lowercased()
        url.path = ""
        if url.port == 443 { url.port = nil }
        return url.url
    }

    public static func link(_ path: String, at origin: URL) -> URL? {
        guard path.hasPrefix("/"), !path.hasPrefix("//"), !path.contains("\\"),
              !path.utf8.contains(where: { $0 <= 32 }),
              let target = URL(string: path, relativeTo: origin)?.absoluteURL,
              target.scheme == origin.scheme, target.host == origin.host, target.port == origin.port else { return nil }
        return target
    }
}

