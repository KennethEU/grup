// Udskriv en gemt udskrifts-HTML til en A4-PDF med Macens WebKit, den samme
// motor som Safari (400. gennemsyn). Playwrights WebKit kan ikke lave PDF.
// Det er dagens Safari, ikke Safari 15.4.
//
//   swiftc -O tools/udskrift-webkit.swift -o <scratchpad>/udskrift-webkit
//   <scratchpad>/udskrift-webkit ind.html ud.pdf
//
// Skriften hentes fra http://localhost:5199 (start Vite dér først).
import Cocoa
import WebKit

let args = CommandLine.arguments
let inURL = URL(fileURLWithPath: args[1])
let outURL = URL(fileURLWithPath: args[2])

class D: NSObject, WKNavigationDelegate {
    var window: NSWindow!
    func webView(_ wv: WKWebView, didFinish navigation: WKNavigation!) {
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) {
            let pi = NSPrintInfo.shared.copy() as! NSPrintInfo
            pi.paperSize = NSSize(width: 595.28, height: 841.89)
            pi.topMargin = 0; pi.bottomMargin = 0; pi.leftMargin = 0; pi.rightMargin = 0
            pi.horizontalPagination = .automatic; pi.verticalPagination = .automatic
            pi.jobDisposition = .save
            pi.dictionary()[NSPrintInfo.AttributeKey.jobSavingURL] = outURL
            let op = wv.printOperation(with: pi)
            op.showsPrintPanel = false; op.showsProgressPanel = false
            op.view?.frame = wv.bounds
            op.runModal(for: self.window, delegate: self, didRun: #selector(self.done(_:success:contextInfo:)), contextInfo: nil)
        }
    }
    @objc func done(_ op: NSPrintOperation, success: Bool, contextInfo: UnsafeMutableRawPointer?) {
        print("ok=\(success)"); exit(success ? 0 : 1)
    }
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let d = D()
let wv = WKWebView(frame: NSRect(x: 0, y: 0, width: 800, height: 1100))
d.window = NSWindow(contentRect: wv.frame, styleMask: [.titled], backing: .buffered, defer: false)
d.window.contentView = wv
wv.navigationDelegate = d
let html = try! String(contentsOf: inURL, encoding: .utf8)
wv.loadHTMLString(html, baseURL: URL(string: "http://localhost:5199/"))
DispatchQueue.main.asyncAfter(deadline: .now() + 30) { print("timeout"); exit(2) }
app.run()
