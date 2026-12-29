import UIKit
import WebKit

/// Answers the page: a value, or a message that says what went wrong.
typealias Reply = @MainActor @Sendable (Any?, String?) -> Void

/// Does what the page cannot: keeps files, reads chess.com, and uses the clipboard and the share sheet.
@MainActor
final class Bridge: NSObject, WKScriptMessageHandlerWithReply, WKNavigationDelegate {
    weak var view: WKWebView?
    private let archive = ArchiveFolder()
    private let site = Site()
    /// One at a time and in order, so a read always sees the write before it.
    private let queue = DispatchQueue(label: "archive", qos: .userInitiated)

    func userContentController(
        _ controller: WKUserContentController, didReceive message: WKScriptMessage,
        replyHandler reply: @escaping Reply
    ) {
        guard message.frameInfo.isMainFrame, let request = message.body as? [String: Any], let action = request["action"] as? String else {
            return reply(nil, "The app sent something it does not understand.")
        }
        let given = { (key: String) in request[key] as? String ?? "" }
        let (name, text) = (given("name"), given("text"))

        switch action {
        case "all":
            let folder = given("folder")
            inOrder(reply) { try $0.all(folder) }
        case "read": inOrder(reply) { try $0.read(name) }
        case "write": inOrder(reply) { try $0.write(name, text); return nil }
        case "remove": inOrder(reply) { try $0.remove(name); return nil }
        case "setAside": inOrder(reply) { try $0.setAside(name); return nil }
        case "get": site.get(given("url"), reply)
        case "paste": reply(UIPasteboard.general.string ?? "", nil)
        case "copy":
            UIPasteboard.general.string = text
            reply(NSNull(), nil)
        case "open":
            guard let url = URL(string: given("url")), url.scheme == "https", url.host == "www.chess.com" || url.host == "chess.com" else {
                return reply(nil, "This is not a chess.com page.")
            }
            UIApplication.shared.open(url) { _ in reply(NSNull(), nil) }
        case "share": share(text, as: name, reply)
        default: reply(nil, "Unknown action.")
        }
    }

    private func inOrder(_ reply: @escaping Reply, _ work: @escaping @Sendable (ArchiveFolder) throws -> Any?) {
        queue.async { [archive] in
            let answer: (Any?, String?)
            do {
                answer = (try work(archive) ?? NSNull(), nil)
            } catch {
                answer = (nil, error.localizedDescription)
            }
            DispatchQueue.main.async { reply(answer.0, answer.1) }
        }
    }

    private func share(_ text: String, as name: String, _ reply: @escaping Reply) {
        let file = FileManager.default.temporaryDirectory.appendingPathComponent((name as NSString).lastPathComponent)
        do {
            try Data(text.utf8).write(to: file, options: .atomic)
        } catch {
            return reply(nil, error.localizedDescription)
        }
        guard let owner = view?.window?.rootViewController, owner.presentedViewController == nil else { return reply(false, nil) }
        let sheet = UIActivityViewController(activityItems: [file], applicationActivities: nil)
        sheet.completionWithItemsHandler = { _, done, _, _ in
            try? FileManager.default.removeItem(at: file)
            reply(done, nil)
        }
        sheet.popoverPresentationController?.sourceView = view
        owner.present(sheet, animated: true)
    }

    // MARK: The page

    /// The keyboard pushes the page up. Make sure it comes all the way down again.
    @objc func settle() {
        view?.scrollView.setContentOffset(.zero, animated: false)
    }

    /// Only the app's own page is ever shown here.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor @Sendable (WKNavigationActionPolicy) -> Void) {
        decisionHandler(action.request.url?.scheme == PageFiles.scheme ? .allow : .cancel)
    }

    /// iOS stops the page when memory runs out. Everything is saved, so start it again.
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: PageFiles.start))
    }
}
