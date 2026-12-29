import Foundation

/// Reads chess.com's public game data, and nothing else.
@MainActor
final class Site {
    private let session: URLSession = {
        let settings = URLSessionConfiguration.ephemeral
        settings.timeoutIntervalForRequest = 30
        settings.requestCachePolicy = .reloadIgnoringLocalCacheData
        settings.httpAdditionalHeaders = ["User-Agent": "Postmortem/1.0 (personal game archive)"]
        return URLSession(configuration: settings)
    }()

    func get(_ address: String, _ reply: @escaping Reply) {
        guard let url = URL(string: address), url.scheme == "https", url.host == "api.chess.com" else {
            return reply(nil, "The app only reads from chess.com.")
        }
        #if DEBUG
        if ProcessInfo.processInfo.environment["POSTMORTEM_OFFLINE"] != nil { return reply(nil, "No connection.") }
        #endif
        session.dataTask(with: url) { data, response, error in
            DispatchQueue.main.async {
                guard let data, let status = (response as? HTTPURLResponse)?.statusCode else {
                    return reply(nil, error?.localizedDescription ?? "No answer.")
                }
                reply(["status": status, "text": String(decoding: data, as: UTF8.self)] as [String: Any], nil)
            }
        }.resume()
    }
}
