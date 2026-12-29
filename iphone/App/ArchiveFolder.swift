import Foundation

/// The archive's folder on this iPhone. It shows up in the Files app under Postmortem.
/// Used from one queue only.
final class ArchiveFolder: @unchecked Sendable {
    private let files = FileManager.default
    private var ready = false

    private let root: URL = {
        let documents = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
        #if DEBUG
        // Tests keep their games apart from real ones.
        if let name = ProcessInfo.processInfo.environment["POSTMORTEM_FOLDER"] {
            return documents.appendingPathComponent("tests").appendingPathComponent(name)
        }
        #endif
        return documents.appendingPathComponent("archive")
    }()

    func all(_ folder: String) throws -> [[String: String]] {
        let dir = try place(folder)
        try files.createDirectory(at: dir, withIntermediateDirectories: true)
        return try files.contentsOfDirectory(atPath: dir.path).filter { $0.hasSuffix(".json") }.sorted().map { name in
            // A file that is not text comes out changed, and the archive then sets it aside as damaged.
            ["name": name, "text": String(decoding: try Data(contentsOf: dir.appendingPathComponent(name)), as: UTF8.self)]
        }
    }

    func read(_ name: String) throws -> String? {
        let file = try place(name)
        guard files.fileExists(atPath: file.path) else { return nil }
        return String(decoding: try Data(contentsOf: file), as: UTF8.self)
    }

    /// Writes beside the file first, so a crash never leaves half a file.
    func write(_ name: String, _ text: String) throws {
        try Data(text.utf8).write(to: place(name), options: .atomic)
    }

    func remove(_ name: String) throws {
        let file = try place(name)
        if files.fileExists(atPath: file.path) { try files.removeItem(at: file) }
    }

    func setAside(_ name: String) throws {
        let file = try place(name)
        var target = file.appendingPathExtension("damaged")
        var n = 2
        while files.fileExists(atPath: target.path) {
            target = file.appendingPathExtension("damaged\(n)")
            n += 1
        }
        try files.moveItem(at: file, to: target)
    }

    /// Where a name like "games/1.json" lives. Refuses anything outside the archive.
    private func place(_ name: String) throws -> URL {
        if !ready {
            try prepare()
            ready = true
        }
        let parts = name.split(separator: "/", omittingEmptySubsequences: false)
        guard !name.isEmpty, !parts.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." }) else { throw CocoaError(.fileReadInvalidFileName) }
        return root.appendingPathComponent(name)
    }

    /// The first start begins with the games that came with the app.
    private func prepare() throws {
        if files.fileExists(atPath: root.path) { return }
        try files.createDirectory(at: root.deletingLastPathComponent(), withIntermediateDirectories: true)
        var starter = Bundle.main.url(forResource: "starter-archive", withExtension: nil)
        #if DEBUG
        if ProcessInfo.processInfo.environment["POSTMORTEM_EMPTY"] != nil { starter = nil }
        #endif
        guard let starter, files.fileExists(atPath: starter.appendingPathComponent("games").path) else {
            return try files.createDirectory(at: root, withIntermediateDirectories: true)
        }
        // Copied aside and then moved, so an interrupted first start does not leave half an archive.
        let temporary = root.appendingPathExtension("new")
        try? files.removeItem(at: temporary)
        try files.copyItem(at: starter, to: temporary)
        try files.moveItem(at: temporary, to: root)
    }
}
