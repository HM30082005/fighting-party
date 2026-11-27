// Party Fighter menu bar app. Build: tools/menubar/build.sh (free Apple command line tools only).
// Shows the game server's state in the menu bar and runs it. Everything that touches Node, git or
// the AI tools goes through server.sh next to this file (copied into the app's Resources).
import AppKit

let port = 3030
let baseURL = "http://localhost:\(port)"

struct RoomInfo {
    let code: String
    let phase: String
    let players: Int
    let connected: Int
    let bots: Int
    let joinUrl: String
    let ping: Int?
    let pingMax: Int?
}

struct ServerStatus {
    var mode: String          // online, lan, local or unknown (an older server without the status route)
    var publicUrl: String?
    var rooms: [RoomInfo]
    var upSec: Int?
}

struct CheckLine {
    let level: String  // OK, WARN, FAIL
    let what: String
    let detail: String
    var mark: String { level == "OK" ? "✅" : level == "WARN" ? "⚠️" : "❌" }
}

func parseCheck(_ text: String) -> [CheckLine] {
    text.split(separator: "\n").compactMap { line in
        let parts = line.split(separator: "\t", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, ["OK", "WARN", "FAIL"].contains(parts[0]) else { return nil }
        return CheckLine(level: parts[0], what: parts[1], detail: parts[2])
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private var item: NSStatusItem!
    private let menu = NSMenu()
    private var status: ServerStatus?        // nil = server off
    private var busy: String?                // "Starting…" etc. while an action runs
    private var aiLines: [CheckLine] = []
    private var aiCheckedAt: Date?
    private var aiChecking = false
    private var tunnelProblem: String?
    private var pollTimer: Timer?
    private var firstPoll = true

    private let project = Bundle.main.bundleURL.deletingLastPathComponent()
    private var script: String { Bundle.main.path(forResource: "server", ofType: "sh") ?? "" }

    private var savedMode: String {
        get { UserDefaults.standard.string(forKey: "mode") ?? "lan" }
        set { UserDefaults.standard.set(newValue, forKey: "mode") }
    }

    // MARK: Lifecycle

    func applicationDidFinishLaunching(_ notification: Notification) {
        item = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        menu.delegate = self
        menu.autoenablesItems = false
        item.menu = menu
        redraw()
        poll()
        pollTimer = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { [weak self] _ in self?.poll() }
        refreshAI(force: true)
    }

    /// Double-clicking the app again opens its menu.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        item.button?.performClick(nil)
        return false
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        guard status != nil, busy == nil else { return .terminateNow }
        let choice = ask("Stop the game server too?",
                         "If you keep it running, players stay connected and you can open Party Fighter again later to see it.",
                         ["Stop server and quit", "Keep it running", "Cancel"])
        if choice == 2 { return .terminateCancel }
        if choice == 1 { return .terminateNow }
        runScript(["stop"]) { _, _, _ in NSApp.reply(toApplicationShouldTerminate: true) }
        return .terminateLater
    }

    // MARK: Polling

    private func poll() {
        fetchJSON("\(baseURL)/api/launcher/status") { [weak self] json, code in
            guard let self = self else { return }
            if let json = json, json["ok"] as? Bool == true {
                self.status = self.parseStatus(json)
                self.afterPoll()
            } else if code != nil {
                // Something answered but not the status route: an older server, or another program.
                self.fetchJSON("\(baseURL)/api/health") { health, _ in
                    self.status = health?["game"] as? String == "party-fighter"
                        ? ServerStatus(mode: "unknown", publicUrl: nil, rooms: [], upSec: nil) : nil
                    self.afterPoll()
                }
            } else {
                self.status = nil
                self.afterPoll()
            }
        }
    }

    private func afterPoll() {
        redraw()
        if firstPoll {
            firstPoll = false
            if status == nil { offerStart() } else { notify("Party Fighter is already running.") }
        }
    }

    private func parseStatus(_ json: [String: Any]) -> ServerStatus {
        let rooms = (json["rooms"] as? [[String: Any]] ?? []).map { r in
            RoomInfo(code: r["code"] as? String ?? "?",
                     phase: r["phase"] as? String ?? "",
                     players: r["players"] as? Int ?? 0,
                     connected: r["connected"] as? Int ?? 0,
                     bots: r["bots"] as? Int ?? 0,
                     joinUrl: r["joinUrl"] as? String ?? "",
                     ping: r["ping"] as? Int,
                     pingMax: r["pingMax"] as? Int)
        }
        return ServerStatus(mode: json["mode"] as? String ?? "unknown",
                            publicUrl: json["publicUrl"] as? String,
                            rooms: rooms,
                            upSec: json["upSec"] as? Int)
    }

    private func fetchJSON(_ url: String, timeout: TimeInterval = 1.5, done: @escaping ([String: Any]?, Int?) -> Void) {
        var req = URLRequest(url: URL(string: url)!)
        req.timeoutInterval = timeout
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { data, response, _ in
            let code = (response as? HTTPURLResponse)?.statusCode
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            DispatchQueue.main.async { done(json ?? nil, code) }
        }.resume()
    }

    // MARK: Menu bar icon

    private func modeName(_ mode: String) -> String {
        switch mode {
        case "online": return "Online"
        case "lan": return "Same Wi-Fi"
        case "local": return "This Mac only"
        default: return "Running"
        }
    }

    private func redraw() {
        guard let button = item.button else { return }
        var symbol = "gamecontroller"
        var title = ""
        var dim = false
        if let busy = busy {
            symbol = "hourglass"
            title = busy
        } else if let s = status {
            symbol = s.mode == "online" ? "globe" : s.mode == "lan" ? "wifi" : "gamecontroller.fill"
            if tunnelProblem != nil { symbol = "exclamationmark.triangle" }
            if let room = s.rooms.first {
                title = "\(room.code) · \(room.connected)👤"
                if let ping = room.ping { title += " · \(ping) ms" }
            }
        } else {
            dim = true
        }
        let image = NSImage(systemSymbolName: symbol, accessibilityDescription: "Party Fighter")
        image?.isTemplate = true
        button.image = image
        button.imagePosition = title.isEmpty ? .imageOnly : .imageLeft
        button.appearsDisabled = dim
        button.title = title.isEmpty ? "" : " " + title
        button.font = NSFont.monospacedDigitSystemFont(ofSize: NSFont.systemFontSize, weight: .regular)
        button.toolTip = status == nil ? "Party Fighter: server off" : "Party Fighter: \(modeName(status!.mode))"
    }

    // MARK: Menu

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        let s = status
        func info(_ text: String) { let i = NSMenuItem(title: text, action: nil, keyEquivalent: ""); i.isEnabled = false; menu.addItem(i) }
        func action(_ title: String, _ sel: Selector, _ key: String = "", enabled: Bool = true) {
            let i = NSMenuItem(title: title, action: sel, keyEquivalent: key)
            i.target = self
            i.isEnabled = enabled && busy == nil
            menu.addItem(i)
        }

        if let busy = busy {
            info("Party Fighter: \(busy)")
        } else if let s = s {
            var head = "Party Fighter: on · \(modeName(s.mode))"
            if let up = s.upSec { head += " · up \(up >= 3600 ? "\(up / 3600) h \(up % 3600 / 60) min" : "\(up / 60) min")" }
            info(head)
            if let problem = tunnelProblem { info("⚠️ \(problem)") }
            if s.rooms.isEmpty { info("No room yet. Open the host page to make one.") }
            for room in s.rooms.prefix(3) {
                var line = "Room \(room.code) · \(phaseName(room.phase)) · \(room.connected) of \(room.players) players online"
                if room.bots > 0 { line += " + \(room.bots) bot\(room.bots == 1 ? "" : "s")" }
                info(line)
                if let ping = room.ping {
                    info("    Ping \(ping) ms\((room.pingMax ?? ping) > ping ? " (worst \(room.pingMax!) ms)" : "")")
                } else if room.phase == "tournament" {
                    info("    Ping: measuring…")
                }
            }
        } else {
            info("Party Fighter: off")
        }

        menu.addItem(.separator())
        action("Open host page", #selector(openHost), "o", enabled: s != nil)
        action("Copy join link", #selector(copyJoinLink), "c", enabled: s?.publicUrl != nil || s?.rooms.first != nil)
        menu.addItem(.separator())
        if let s = s {
            action("Restart server", #selector(restartServer), "r")
            action("Stop server", #selector(stopServer))
            let other = s.mode == "online" ? "Same Wi-Fi" : "Online"
            action("Switch to \(other)", #selector(switchMode))
        } else {
            action("Start online…", #selector(startOnline))
            action("Start on Same Wi-Fi…", #selector(startLan))
        }
        action("Run game-night check", #selector(runCheck))
        action("Update game…", #selector(updateGame))

        menu.addItem(.separator())
        if aiChecking && aiLines.isEmpty { info("AI: checking…") }
        for line in aiLines { info("\(line.mark) \(line.what): \(line.detail)") }
        if let at = aiCheckedAt { info("    AI checked \(relative(at))\(aiChecking ? ", checking again…" : "")") }
        action("Check AI login again", #selector(checkAINow), enabled: !aiChecking)
        action("Open AI settings", #selector(openAISettings), enabled: s != nil)

        menu.addItem(.separator())
        action("Show server log", #selector(openLog))
        let quit = NSMenuItem(title: "Quit Party Fighter", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        menu.addItem(quit)

        if let at = aiCheckedAt, Date().timeIntervalSince(at) > 120 { refreshAI(force: false) }
    }

    private func phaseName(_ phase: String) -> String {
        ["lobby": "lobby", "create": "making fighters", "survey": "survey", "draft": "ability draft",
         "tournament": "fighting", "results": "results"][phase] ?? phase
    }

    private func relative(_ date: Date) -> String {
        let s = Int(Date().timeIntervalSince(date))
        return s < 60 ? "just now" : "\(s / 60) min ago"
    }

    // MARK: Actions

    @objc private func openHost() { NSWorkspace.shared.open(URL(string: "\(baseURL)/host")!) }
    @objc private func openAISettings() { NSWorkspace.shared.open(URL(string: "\(baseURL)/settings")!) }
    @objc private func openLog() {
        let log = project.appendingPathComponent("packages/server/data/launcher.log")
        NSWorkspace.shared.open(log)
    }

    @objc private func copyJoinLink() {
        guard let s = status else { return }
        let link = s.rooms.first?.joinUrl ?? s.publicUrl ?? ""
        NSPasteboard.general.clearContents()
        NSPasteboard.general.setString(link, forType: .string)
        notify("Join link copied: \(link)")
    }

    @objc private func startOnline() { startFlow("online", check: true) }
    @objc private func startLan() { startFlow("lan", check: true) }

    @objc private func restartServer() {
        guard confirmIfPlaying("Restart the server?") else { return }
        restart(mode: currentMode())
    }

    @objc private func stopServer() {
        guard confirmIfPlaying("Stop the server?") else { return }
        setBusy("Stopping…")
        runScript(["stop"]) { code, _, err in
            self.setBusy(nil)
            self.tunnelProblem = nil
            if code == 0 { self.notify("The game server has stopped.") } else { self.alert("Couldn't stop the server", err) }
            self.poll()
        }
    }

    @objc private func switchMode() {
        let next = currentMode() == "online" ? "lan" : "online"
        guard confirmIfPlaying("Switch to \(modeName(next))?") else { return }
        restart(mode: next, check: true)
    }

    @objc private func runCheck() {
        let mode = status.map { _ in currentMode() } ?? savedMode
        setBusy("Checking…")
        runScript(["check", mode]) { _, out, _ in
            self.setBusy(nil)
            let lines = self.applyCheck(out)
            let ok = !lines.contains { $0.level != "OK" }
            self.alert(ok ? "All set for game night (\(self.modeName(mode)))" : "Game-night check (\(self.modeName(mode)))",
                       lines.map { "\($0.mark) \($0.what): \($0.detail)" }.joined(separator: "\n"))
        }
    }

    @objc private func checkAINow() { refreshAI(force: true) }

    @objc private func updateGame() {
        let running = status != nil
        let choice = ask("Update Party Fighter?",
                         "This downloads the latest game from GitHub (git pull), installs packages if they changed"
                         + (running ? " and restarts the server" : "") + ".\n\nYour own uncommitted changes are kept. If they clash with the update, it stops and nothing changes.",
                         ["Update", "Cancel"])
        guard choice == 0 else { return }
        if running && !confirmIfPlaying("Restart the server for the update?") { return }
        let mode = currentMode()
        setBusy("Updating…")
        runScript(["update"]) { code, out, err in
            self.setBusy(nil)
            if code != 0 {
                self.alert("The update didn't finish", (out + "\n" + err).trimmingCharacters(in: .whitespacesAndNewlines).suffixLines(12))
                return
            }
            let last = out.split(separator: "\n").last.map(String.init) ?? ""
            if last == "UPTODATE" {
                self.notify("Party Fighter is already up to date.")
                return
            }
            self.notify("Updated (\(last.replacingOccurrences(of: "UPDATED ", with: "")) new commits).")
            if running { self.restart(mode: mode) }
        }
    }

    // MARK: Start / restart

    private func currentMode() -> String {
        if let m = status?.mode, m == "online" || m == "lan" { return m }
        return savedMode
    }

    private func offerStart() {
        let choice = ask("Start Party Fighter",
                         "Choose how players will join. A quick game-night check runs first.",
                         ["Same Wi-Fi", "Online", "Not now"], defaultIndex: savedMode == "online" ? 1 : 0)
        if choice == 0 { startFlow("lan", check: true) }
        if choice == 1 { startFlow("online", check: true) }
    }

    /// Game-night check (unless skipped), then start, then open the host page.
    private func startFlow(_ mode: String, check: Bool, openHostAfter: Bool = true) {
        savedMode = mode
        guard check else { return start(mode, openHostAfter: openHostAfter) }
        setBusy("Checking…")
        runScript(["check", mode]) { _, out, _ in
            self.setBusy(nil)
            let lines = self.applyCheck(out)
            let fails = lines.filter { $0.level == "FAIL" }
            let warns = lines.filter { $0.level == "WARN" }
            if fails.isEmpty && warns.isEmpty {
                self.notify("Game-night check passed.")
                self.start(mode, openHostAfter: openHostAfter)
                return
            }
            let text = lines.map { "\($0.mark) \($0.what): \($0.detail)" }.joined(separator: "\n")
            let title = fails.isEmpty ? "Ready, with a warning" : "Game-night check found a problem"
            let choice = self.ask(title, text, [fails.isEmpty ? "Start" : "Start anyway", "Cancel"])
            if choice == 0 { self.start(mode, openHostAfter: openHostAfter) }
        }
    }

    private func start(_ mode: String, openHostAfter: Bool) {
        tunnelProblem = nil
        setBusy(mode == "online" ? "Starting online…" : "Starting…")
        runScript(["start", mode]) { code, _, err in
            self.setBusy(nil)
            self.poll()
            guard code == 0 else { return self.alert("The server didn't start", err) }
            if openHostAfter { self.openHost() }
            if mode == "online" { self.verifyTunnel(deadline: Date().addingTimeInterval(70)) }
        }
    }

    private func restart(mode: String, check: Bool = false) {
        setBusy("Restarting…")
        runScript(["stop"]) { code, _, err in
            self.setBusy(nil)
            guard code == 0 else { return self.alert("Couldn't stop the server", err) }
            // The host page reconnects by itself, so don't open a second tab.
            self.startFlow(mode, check: check, openHostAfter: false)
        }
    }

    /// The tunnel comes up after the server: wait for its address, then load it from outside.
    private func verifyTunnel(deadline: Date) {
        guard status != nil || Date() < deadline else { return }
        if let url = status?.publicUrl, url.contains("trycloudflare.com") {
            checkPublicUrl(url, tries: 8)
            return
        }
        if Date() >= deadline {
            tunnelProblem = "Online link didn't start. Only Same Wi-Fi works now."
            redraw()
            notify("The online link didn't start. Friends on your Wi-Fi can still join. Try Restart server.")
            return
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { self.verifyTunnel(deadline: deadline) }
    }

    private func checkPublicUrl(_ url: String, tries: Int) {
        fetchJSON("\(url)/api/health", timeout: 6) { json, _ in
            if json?["game"] as? String == "party-fighter" {
                self.tunnelProblem = nil
                self.redraw()
                self.notify("Online link works: \(url)")
            } else if tries > 1 {
                // A new trycloudflare name can take a few seconds to resolve.
                DispatchQueue.main.asyncAfter(deadline: .now() + 3) { self.checkPublicUrl(url, tries: tries - 1) }
            } else {
                self.tunnelProblem = "The online link doesn't answer yet."
                self.redraw()
                self.notify("The online link doesn't answer. Try Restart server, or use Same Wi-Fi.")
            }
        }
    }

    private func refreshAI(force: Bool) {
        guard !aiChecking, force || aiCheckedAt == nil || Date().timeIntervalSince(aiCheckedAt!) > 120 else { return }
        aiChecking = true
        runScript(["ai"]) { _, out, _ in
            self.aiChecking = false
            self.aiLines = parseCheck(out)
            self.aiCheckedAt = Date()
        }
    }

    /// Keeps the AI lines of a full check, so the menu shows the newest result.
    private func applyCheck(_ out: String) -> [CheckLine] {
        let lines = parseCheck(out)
        let ai = lines.filter { $0.what.contains("AI") || $0.what.hasPrefix("Claude") || $0.what.hasPrefix("Codex") }
        if !ai.isEmpty { aiLines = ai; aiCheckedAt = Date() }
        return lines
    }

    private func confirmIfPlaying(_ question: String) -> Bool {
        guard let playing = status?.rooms.first(where: { !["lobby", "results"].contains($0.phase) }) else { return true }
        return ask(question, "Room \(playing.code) is in the middle of a game (\(phaseName(playing.phase))). The game is saved and continues after the restart, but everyone gets disconnected for a few seconds.",
                   ["Continue", "Cancel"]) == 0
    }

    // MARK: Helpers

    private func setBusy(_ text: String?) {
        busy = text
        redraw()
    }

    private func runScript(_ args: [String], done: @escaping (Int32, String, String) -> Void) {
        let script = self.script
        let project = self.project.path
        DispatchQueue.global(qos: .userInitiated).async {
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/bin/bash")
            p.arguments = [script] + args
            var env = ProcessInfo.processInfo.environment
            env["FP_PROJECT"] = project
            env["PORT"] = String(port)
            p.environment = env
            let out = Pipe(), err = Pipe()
            p.standardOutput = out
            p.standardError = err
            p.standardInput = FileHandle.nullDevice
            var code: Int32 = 1
            var o = "", e = ""
            do {
                try p.run()
                // Read before waiting so a chatty command can't fill the pipe and hang.
                let od = out.fileHandleForReading.readDataToEndOfFile()
                let ed = err.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                code = p.terminationStatus
                o = String(decoding: od, as: UTF8.self)
                e = String(decoding: ed, as: UTF8.self)
            } catch {
                e = "Couldn't run the helper script: \(error.localizedDescription)"
            }
            DispatchQueue.main.async { done(code, o, e) }
        }
    }

    @discardableResult
    private func ask(_ title: String, _ text: String, _ buttons: [String], defaultIndex: Int = 0) -> Int {
        NSApp.activate(ignoringOtherApps: true)
        let a = NSAlert()
        a.messageText = title
        a.informativeText = text
        // Put the default first so Return picks it; map the answer back to the caller's order.
        var order = Array(buttons.indices)
        if defaultIndex != 0 { order.swapAt(0, defaultIndex) }
        for i in order { a.addButton(withTitle: buttons[i]) }
        let response = a.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
        return order[max(0, min(order.count - 1, response))]
    }

    private func alert(_ title: String, _ text: String) {
        ask(title, text.isEmpty ? "No details." : text, ["OK"])
    }

    private func notify(_ text: String) {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: "/usr/bin/osascript")
        p.arguments = ["-e", "on run argv", "-e", "display notification (item 1 of argv) with title \"Party Fighter\"", "-e", "end run", text]
        try? p.run()
    }
}

extension String {
    func suffixLines(_ n: Int) -> String { split(separator: "\n", omittingEmptySubsequences: false).suffix(n).joined(separator: "\n") }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
