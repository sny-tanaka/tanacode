import AppKit
// Electron を使わない、AppKit だけの確認ダイアログ。どこまで進むかを時刻つきで出す
let t0 = Date()
func at(_ s: String) { print(String(format: "RESULT alert %.2fs %@", Date().timeIntervalSince(t0), s)); fflush(stdout) }
let app = NSApplication.shared
app.setActivationPolicy(.regular)
let w = NSWindow(contentRect: NSRect(x: 100, y: 100, width: 500, height: 400), styleMask: [.titled], backing: .buffered, defer: false)
w.makeKeyAndOrderFront(nil)
DispatchQueue.main.asyncAfter(deadline: .now() + 1) {
  at("窓を出した")
  let a = NSAlert(); at("NSAlert を作った")
  a.messageText = "yes?"; a.addButton(withTitle: "OK"); at("ボタンを足した")
  a.beginSheetModal(for: w) { _ in at("閉じた"); exit(0) }
  at("シートを出した")
  DispatchQueue.main.asyncAfter(deadline: .now() + 1) { w.endSheet(a.window); at("閉じるよう頼んだ") }
}
app.run()
