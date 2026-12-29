// « Regarder sur la télé » : Chromium ne parle pas AirPlay, WebKit si.
// Rien à voir ici : la page est invisible et le lecteur de Millemedia commande.
import AppKit
import WebKit

final class Cast: NSObject, NSApplicationDelegate, WKScriptMessageHandler {
  let window = NSWindow(contentRect: .init(x: 0, y: 0, width: 36, height: 36), styleMask: [.borderless], backing: .buffered, defer: false)
  func applicationDidFinishLaunching(_ notification: Notification) {
    guard CommandLine.arguments.count > 1, let url = URL(string: CommandLine.arguments[1]) else { NSApp.terminate(nil); return }
    let config = WKWebViewConfiguration()
    config.allowsAirPlayForMediaPlayback = true
    config.mediaTypesRequiringUserActionForPlayback = []
    config.userContentController.add(self, name: "choisir")
    let web = WKWebView(frame: window.frame, configuration: config)
    web.setValue(false, forKey: "drawsBackground")
    window.isOpaque = false
    window.backgroundColor = .clear
    window.hasShadow = false
    window.ignoresMouseEvents = true
    window.level = .floating
    window.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .ignoresCycle]
    window.contentView = web
    window.orderFrontRegardless()
    web.load(URLRequest(url: url))
  }
  /// Place la page sous le bouton (repère de l'écran, depuis le haut) et clique : la liste des télés s'ouvre là.
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    guard let at = message.body as? [String: Double], let x = at["x"], let y = at["y"], let screen = NSScreen.screens.first else { return }
    window.setFrameOrigin(.init(x: x - 18, y: screen.frame.maxY - y - 18))
    window.orderFrontRegardless()
    NSApp.activate(ignoringOtherApps: true)
    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { [window] in
      for type in [NSEvent.EventType.leftMouseDown, .leftMouseUp] {
        guard let event = NSEvent.mouseEvent(with: type, location: .init(x: 18, y: 18), modifierFlags: [], timestamp: ProcessInfo.processInfo.systemUptime, windowNumber: window.windowNumber, context: nil, eventNumber: 0, clickCount: 1, pressure: 1) else { return }
        window.sendEvent(event)
      }
    }
  }
}
let cast = Cast()
NSApplication.shared.delegate = cast
NSApp.setActivationPolicy(.accessory)
NSApp.run()
