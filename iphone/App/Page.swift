import SwiftUI
import WebKit

/// The whole app is one page, served from the app itself.
struct Page: UIViewRepresentable {
    func makeCoordinator() -> Bridge { Bridge() }

    func makeUIView(context: Context) -> WKWebView {
        let bridge = context.coordinator
        let settings = WKWebViewConfiguration()
        settings.setURLSchemeHandler(PageFiles(), forURLScheme: PageFiles.scheme)
        settings.userContentController.addScriptMessageHandler(bridge, contentWorld: .page, name: "phone")
        settings.websiteDataStore = .nonPersistent()
        settings.dataDetectorTypes = []

        let view = WKWebView(frame: .zero, configuration: settings)
        view.navigationDelegate = bridge
        view.isOpaque = false
        view.backgroundColor = UIColor(named: "Background")
        view.allowsLinkPreview = false
        // The page scrolls its own lists; the page itself stays put.
        view.scrollView.isScrollEnabled = false
        view.scrollView.contentInsetAdjustmentBehavior = .never
        #if DEBUG
        view.isInspectable = true
        #endif
        bridge.view = view
        NotificationCenter.default.addObserver(
            bridge, selector: #selector(Bridge.settle), name: UIResponder.keyboardDidHideNotification, object: nil)
        view.load(URLRequest(url: PageFiles.start))
        return view
    }

    func updateUIView(_ view: WKWebView, context: Context) {}
}

/// Serves the files in the app's `web` folder to the page.
final class PageFiles: NSObject, WKURLSchemeHandler {
    static let scheme = "postmortem"
    static let start = URL(string: "postmortem://app/index.html")!

    private static let types = [
        "html": "text/html", "js": "text/javascript", "css": "text/css", "svg": "image/svg+xml", "wasm": "application/wasm",
    ]
    private let root = Bundle.main.bundleURL.appendingPathComponent("web").standardizedFileURL

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url else { return task.didFailWithError(URLError(.badURL)) }
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let headers = [
            "Content-Type": Self.types[file.pathExtension] ?? "application/octet-stream",
            "Content-Length": String(data.count),
        ]
        task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: headers)!)
        task.didReceive(data)
        task.didFinish()
    }

    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
