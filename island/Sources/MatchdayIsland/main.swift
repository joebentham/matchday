import AppKit
import Combine
import ServiceManagement
import SwiftUI

let pageURL = URL(string: "https://joebentham.github.io/matchday/")!
let dataURL = URL(string: "https://joebentham.github.io/matchday/data/today.json")!
let espnBase = "https://site.api.espn.com/apis/site/v2/sports"

// MARK: - Data

struct Tier: Codable, Equatable {
    let raw: String
    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let i = try? c.decode(Int.self) { raw = String(i) } else { raw = (try? c.decode(String.self)) ?? "" }
    }
    func encode(to encoder: Encoder) throws { var c = encoder.singleValueContainer(); try c.encode(raw) }
}

struct WatchOption: Codable {
    /// Service key from config.json (`hulu`, `espn`, ...), used to pick the tvOS app.
    let key: String?
    let name: String
    let owned: Bool?
    let url: String?
}

struct Watch: Codable {
    let options: [WatchOption]
    let note: String?
}

struct Score: Codable {
    var home: String?
    var away: String?
}

struct Event: Codable, Identifiable {
    let id: String
    let sport: String
    let league: String?
    let title: String
    let detail: String?
    let home: String?
    let away: String?
    let homeAbbr: String?
    let awayAbbr: String?
    let start: String
    var state: String
    var statusText: String?
    var score: Score?
    let tier: Tier
    let pick: String?
    let hideScore: Bool?
    let watch: Watch
    let why: String?
    let timeTbc: Bool?
    let feed: String?

    static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    var date: Date { parseISODate(start) ?? .distantFuture }
    var rank: Int { tier.raw == "1" ? 0 : (pick != nil || tier.raw == "marquee" || tier.raw == "wildcard") ? 1 : 2 }
    var isMine: Bool { tier.raw == "1" }
    var emoji: String {
        ["soccer": "⚽️", "football": "🏈", "cricket": "🏏", "rugby": "🏉", "darts": "🎯",
         "basketball": "🏀", "hockey": "🏒", "baseball": "⚾️"][sport] ?? "🏟️"
    }
    /// Rough "probably still on" length in hours, for when the feed has not caught up.
    var hours: Double {
        ["cricket": 8, "football": 3.5, "baseball": 3.5, "darts": 9, "soccer": 2, "rugby": 2][sport] ?? 2.5
    }
    var awayFirst: Bool { title.contains(" at ") }
    var matchup: String {
        guard let h = homeAbbr, let a = awayAbbr else { return title }
        return awayFirst ? "\(a) @ \(h)" : "\(h) v \(a)"
    }
    /// The service to open: the first one that is owned or unconfirmed.
    var link: WatchOption? { watch.options.first { $0.owned != false && $0.url != nil } }
    /// The service to send to the Apple TV: the first owned-or-unconfirmed option whose tvOS app is installed there.
    var tvTarget: (option: WatchOption, app: String)? {
        for o in watch.options where o.owned != false {
            if let k = o.key, let app = AppleTV.appName(for: k) { return (o, app) }
        }
        return nil
    }
    var whereText: String {
        if let l = link { return l.name + (l.owned == nil ? "?" : "") }
        if let first = watch.options.first { return "Not on your services (\(first.name))" }
        return "Where to watch unknown"
    }
    func shortScore(_ s: String?) -> String {
        guard let s = s else { return "-" }
        return s.components(separatedBy: " (").first ?? s
    }
    var scoreLine: String {
        guard let h = homeAbbr ?? home, let a = awayAbbr ?? away else { return "" }
        let hs = shortScore(score?.home), as_ = shortScore(score?.away)
        return awayFirst ? "\(a) \(as_)  \(h) \(hs)" : "\(h) \(hs)  \(a) \(as_)"
    }
}

// MARK: - Apple TV

/// Bridge to appletv/matchday_atv.py (copied into the app bundle by build.sh), which wakes the Apple TV and
/// opens the app over pyatv. Ready once appletv/setup.sh has made the Python environment and paired.
enum AppleTV {
    static let support = FileManager.default.homeDirectoryForCurrentUser
        .appendingPathComponent("Library/Application Support/Matchday")
    static var python: URL { support.appendingPathComponent("venv/bin/python") }
    static var script: URL? { Bundle.main.url(forResource: "matchday_atv", withExtension: "py") }
    static var setupScript: URL? { Bundle.main.url(forResource: "setup", withExtension: "sh") }
    private static var cache: (stamp: Date, apps: [String: String])?

    /// Service key -> installed tvOS app name, from appletv.json (written at pairing). Empty when not set up.
    static var apps: [String: String] {
        let fm = FileManager.default
        let map = support.appendingPathComponent("appletv.json")
        guard fm.isExecutableFile(atPath: python.path), script != nil,
              fm.fileExists(atPath: support.appendingPathComponent("appletv-credentials.json").path),
              let stamp = (try? fm.attributesOfItem(atPath: map.path))?[.modificationDate] as? Date else { return [:] }
        if let c = cache, c.stamp == stamp { return c.apps }
        var apps: [String: String] = [:]
        if let data = try? Data(contentsOf: map),
           let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
           let m = root["apps"] as? [String: [String: Any]] {
            for (k, v) in m { if let n = v["name"] as? String { apps[k] = n } }
        }
        cache = (stamp, apps)
        return apps
    }
    static var isReady: Bool { !apps.isEmpty }
    static func appName(for key: String) -> String? { apps[key] }

    /// A link worth handing to tvOS instead of just opening the app: only Apple TV app item pages for now,
    /// since no other service in the feed has a documented deep link to a live event.
    static func deepLink(_ o: WatchOption) -> String? {
        guard o.key == "appletv", let s = o.url, let u = URL(string: s), u.host == "tv.apple.com", u.path.count > 1 else { return nil }
        return s
    }

    /// Runs the launcher off the main thread; calls back on main with nil on success or a short error.
    static func launch(key: String, url: String?, done: @escaping (String?) -> Void) {
        guard let script = script else { done("Launcher missing from the app"); return }
        DispatchQueue.global(qos: .userInitiated).async {
            let p = Process()
            p.executableURL = python
            p.arguments = [script.path, "launch", key] + (url.map { ["--url", $0] } ?? [])
            let pipe = Pipe()
            p.standardOutput = pipe
            // The launcher's stderr goes to ~/Library/Logs/Matchday/appletv.log, so failures can be diagnosed.
            let logDir = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Library/Logs/Matchday")
            try? FileManager.default.createDirectory(at: logDir, withIntermediateDirectories: true)
            let logURL = logDir.appendingPathComponent("appletv.log")
            if !FileManager.default.fileExists(atPath: logURL.path) { FileManager.default.createFile(atPath: logURL.path, contents: nil) }
            let log = try? FileHandle(forWritingTo: logURL)
            log?.seekToEndOfFile()
            log?.write(Data("\n[\(Date())] launch \(key)\(url.map { " --url \($0)" } ?? "")\n".utf8))
            p.standardError = log ?? FileHandle.nullDevice
            var failure: String?
            defer { try? log?.close() }
            do {
                try p.run()
                let killer = DispatchWorkItem { if p.isRunning { p.terminate() } }
                DispatchQueue.global().asyncAfter(deadline: .now() + 40, execute: killer)
                let data = pipe.fileHandleForReading.readDataToEndOfFile()
                p.waitUntilExit()
                killer.cancel()
                let last = String(decoding: data, as: UTF8.self).split(separator: "\n").last.map(String.init) ?? ""
                let json = (try? JSONSerialization.jsonObject(with: Data(last.utf8))) as? [String: Any]
                if p.terminationStatus != 0 || json?["ok"] as? Bool != true {
                    failure = (json?["error"] as? String) ?? (p.terminationReason == .uncaughtSignal ? "Apple TV timed out" : "Apple TV didn't respond")
                }
                log?.write(Data("result: \(failure ?? "ok") (exit \(p.terminationStatus))\n".utf8))
            } catch {
                failure = "Couldn't start the launcher"
            }
            DispatchQueue.main.async { done(failure) }
        }
    }

    /// Opens the one-time setup (environment + pairing) in Terminal.
    static func openSetup() {
        guard let s = setupScript else { return }
        NSWorkspace.shared.open([s], withApplicationAt: URL(fileURLWithPath: "/System/Applications/Utilities/Terminal.app"),
                                configuration: NSWorkspace.OpenConfiguration())
    }
}

/// Feedback for the last "Watch on Apple TV" press, shown in the island and the menu bar for a few seconds.
struct TVNote {
    enum Phase { case sending, done, failed }
    let id: String
    let phase: Phase
    let text: String
}

/// A one-line game update (kick-off, a goal, full time) shown briefly under the pill instead of opening the full view.
struct GameAlert: Equatable {
    enum Kind { case start, score, final }
    let id: String
    let kind: Kind
    let emoji: String
    let headline: String
    let text: String
}

/// What one ESPN scoreboard poll says about one game.
struct FeedUpdate {
    var state: String?
    var status: String?
    var home: String?
    var away: String?
    var phase: String?
    /// Match time, in seconds, of the newest scoring play, card or substitution.
    var eventMax: Double?
    /// Newest scoring play as "B. Saka 67'", and how many scoring plays the feed lists.
    var scorer: String?
    var scoringPlays: Int = 0
}

/// The newest line of ESPN's play-by-play for a game: "77'" and "Goal! Germany 5, Netherlands 0. …".
struct LatestPlay {
    let clock: String?
    let text: String

    /// Reads ESPN's game summary: soccer commentary, the current NFL drive, or the play list (NBA, NHL, MLB),
    /// falling back to key events. Nil when the summary has none of these.
    static func from(_ root: [String: Any], sport: String) -> LatestPlay? {
        func shown(_ d: [String: Any], _ k: String) -> String? { (d[k] as? [String: Any])?["displayValue"] as? String }
        func text(_ d: [String: Any]) -> String? { (d["text"] as? String).flatMap { $0.isEmpty ? nil : $0 } }
        if let c = (root["commentary"] as? [[String: Any]])?.last(where: { text($0) != nil }) {
            return LatestPlay(clock: shown(c, "time"), text: text(c)!)
        }
        let drives = root["drives"] as? [String: Any]
        let drivePlay = ((drives?["current"] as? [String: Any])?["plays"] as? [[String: Any]])?.last
            ?? ((drives?["previous"] as? [[String: Any]])?.last?["plays"] as? [[String: Any]])?.last
        if let p = drivePlay ?? (root["plays"] as? [[String: Any]])?.last, let t = text(p) {
            let period = ((p["period"] as? [String: Any])?["number"] as? Int).map { (sport == "hockey" ? "P" : "Q") + String($0) }
            let when = sport == "baseball" ? "" : [period, shown(p, "clock")].compactMap { $0 }.joined(separator: " ")
            return LatestPlay(clock: when.isEmpty ? nil : when, text: t)
        }
        if let k = (root["keyEvents"] as? [[String: Any]])?.last(where: { text($0) != nil }) {
            return LatestPlay(clock: shown(k, "clock"), text: text(k)!)
        }
        return nil
    }
}

struct Payload: Decodable {
    let generatedAt: String?
    let events: [Event]
    /// Feed requests that failed in the build that wrote this file.
    let problems: [String]

    private enum Keys: String, CodingKey { case generatedAt, events, problems }
    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: Keys.self)
        generatedAt = try? c.decode(String.self, forKey: .generatedAt)
        let list = try c.decode(LossyList<Event>.self, forKey: .events)
        if list.skipped > 0 { NSLog("today.json: skipped \(list.skipped) event(s) that could not be read") }
        events = list.items
        problems = (try? c.decode([String].self, forKey: .problems)) ?? []
    }
}

let timeFormatter: DateFormatter = {
    let f = DateFormatter()
    f.timeStyle = .short
    f.dateStyle = .none
    return f
}()
let dayFormatter: DateFormatter = {
    let f = DateFormatter()
    f.dateFormat = "EEE"
    return f
}()

/// Debug: `--fake-live` (or MATCHDAY_FAKE_LIVE=1) adds two made-up games, one live and one about to start,
/// so the switcher and show/hide logic can be checked when nothing real is on. Off in normal launches.
let fakeLive = CommandLine.arguments.contains("--fake-live") || ProcessInfo.processInfo.environment["MATCHDAY_FAKE_LIVE"] == "1"
let launchedAt = Date()

func fakeEvents() -> [Event] {
    let iso = { (d: Date) in Event.iso.string(from: d) }
    let json = """
    [{"id":"fake-1","sport":"soccer","league":"Premier League","title":"Arsenal v Chelsea","detail":"Fake game for testing",
      "home":"Arsenal","away":"Chelsea","homeAbbr":"ARS","awayAbbr":"CHE","start":"\(iso(launchedAt.addingTimeInterval(-3600)))",
      "state":"in","statusText":"67'","score":{"home":"2","away":"1"},"tier":1,"hideScore":true,
      "watch":{"options":[{"name":"Sky Sports","owned":true,"url":"https://www.skysports.com/watch"},
        {"key":"peacock","name":"Peacock","owned":true,"url":"https://www.peacocktv.com/sports/live-and-upcoming"}]},"why":"Debug: fake live game."},
     {"id":"fake-2","sport":"basketball","league":"NBA","title":"Celtics at Knicks","detail":"Fake game for testing",
      "home":"Knicks","away":"Celtics","homeAbbr":"NYK","awayAbbr":"BOS","start":"\(iso(launchedAt.addingTimeInterval(360)))",
      "state":"pre","tier":2,"watch":{"options":[{"name":"NBA League Pass","owned":true,"url":"https://www.nba.com/watch"}]},
      "why":"Debug: fake game about to start."}]
    """
    return (try? JSONDecoder().decode([Event].self, from: Data(json.utf8))) ?? []
}

final class Store: ObservableObject {
    @Published var events: [Event] = []
    @Published var now = Date()
    @Published var revealed: Set<String> = []
    @Published var pulse = false
    /// Pointer over the island. Opening it fetches the shown game's latest play so the full view is current.
    @Published var hover = false {
        didSet { if hover, !oldValue { fetchLatest() } }
    }
    /// Latest play per game id, fetched only while the full view is open (the summary is a few hundred KB).
    @Published var latest: [String: LatestPlay] = [:]
    /// The game picked in the switcher. Cleared once that game is no longer on, which brings back the automatic choice.
    @Published var selectedId: String?
    /// Show the island all day (next game when nothing is on), as the app used to.
    @Published var alwaysShow = UserDefaults.standard.bool(forKey: "alwaysShowIsland") {
        didSet { UserDefaults.standard.set(alwaysShow, forKey: "alwaysShowIsland") }
    }
    /// Something is live, about to start, or finished under five minutes ago: the island should be up.
    @Published private(set) var onAir = false
    /// Current size of the visible pill, reported by the view, used for hit-testing the mouse.
    var pillSize = CGSize(width: 290, height: 30)
    /// Room kept at the right end of the pill for Lump (the Desk Buddy app), whose notch wing docks there while
    /// both are up. 0 when Lump isn't showing. See `AppDelegate.postSlot`.
    @Published var dock: CGFloat = 0
    /// Width of the collapsed pill, reported by the view, so the delegate can tell Lump where his slot is.
    @Published var collapsedWidth: CGFloat = 0
    @Published var loaded = false
    /// The last fetch of today.json failed (offline, or the board not published yet). Cleared by the next good load.
    @Published var loadFailed = false
    /// How many feed requests failed in the build behind the loaded today.json.
    @Published var problems = 0
    private var retryPending = false
    /// What to say when there are no games to list: empty schedule, still loading, or the board can't be reached.
    var emptyText: String {
        if loaded { return problems > 0 ? "Nothing listed · some feeds didn't load" : "Nothing on the schedule right now." }
        return loadFailed ? "Can't reach the board · retrying" : "Loading…"
    }
    /// Games whose "on now" alert has been shown this session, so a game is announced once, not on every reload.
    private var announced: Set<String> = []
    /// The small update line under the pill (kick-off, goal, full time). Cleared after a few seconds.
    @Published var alert: GameAlert?
    private var alertClear: DispatchWorkItem?
    private var lastActive: Date?
    private var lingerId: String?
    /// Events whose state has come from the ESPN poll, so their `pre` can be trusted over the clock.
    private var polled: Set<String> = []
    private var timers: [Timer] = []
    /// Per rugby game: the latest event time seen in the feed, the clock anchor taken from it, and the last phase.
    private var rugby: [String: (seenMax: Double, anchorSecs: Double?, anchorWall: Date?, phase: String)] = [:]

    /// ESPN's football clock is reliable, but its rugby clock sticks at "1'" all match. Its rugby feed does carry
    /// the exact match time of every try, card and substitution, so anchor the clock to the newest event when it
    /// appears (plus ~30 s for the feed's delay), tick from there, and snap again at the next event. Stoppages
    /// make it run a little fast between events, so it is shown with "~". Before the first event seen since
    /// launch there is nothing to anchor to, so show only the half.
    private func liveClock(_ e: Event, phaseName: String?, feedText: String?, eventMax: Double?) -> String? {
        guard e.sport == "rugby", let name = phaseName else { return feedText }
        let second = name.contains("SECOND_HALF"), half = name.contains("HALFTIME")
        guard second || half || name.contains("FIRST_HALF") else { return feedText }
        let m = eventMax ?? 0
        var st = rugby[e.id] ?? (m, nil, nil, name)
        if rugby[e.id] != nil {
            if m > st.seenMax {
                st.anchorSecs = m + 30
                st.anchorWall = now
            }
            // Saw the second half start: the clock restarts from 40:00 unless a later event already says more.
            if second, !st.phase.contains("SECOND_HALF"), (st.anchorSecs ?? 0) < 2400 {
                st.anchorSecs = 2400
                st.anchorWall = now
            }
        }
        st.seenMax = m
        st.phase = name
        rugby[e.id] = st
        if half { return "Half-time" }
        guard let anchor = st.anchorSecs, let wall = st.anchorWall, !(second && anchor < 2400) else {
            return second ? "2nd half" : "1st half"
        }
        let minute = Int((anchor + now.timeIntervalSince(wall)) / 60)
        let cap = second ? 80 : 40
        return minute >= cap ? "~\(cap)+'" : "~\(minute)'"
    }

    func start() {
        load()
        timers.append(Timer.scheduledTimer(withTimeInterval: 300, repeats: true) { [weak self] _ in self?.load() })
        timers.append(Timer.scheduledTimer(withTimeInterval: 15, repeats: true) { [weak self] _ in self?.tick() })
    }

    func isLive(_ e: Event) -> Bool {
        if e.state == "in" { return true }
        // Fallback for events the feed has not reported on: assume on from the start time for a typical length.
        guard e.state == "pre", e.timeTbc != true, !polled.contains(e.id) else { return false }
        let elapsed = now.timeIntervalSince(e.date)
        return elapsed >= 0 && elapsed < e.hours * 3600
    }
    /// Starts within ten minutes, or the feed says it has not started yet although the start time has passed (delayed).
    func isSoon(_ e: Event) -> Bool {
        guard e.state == "pre", e.timeTbc != true, !isLive(e) else { return false }
        let until = e.date.timeIntervalSince(now)
        if until > 0 { return until <= 600 }
        return polled.contains(e.id) && -until < e.hours * 3600
    }
    func isActive(_ e: Event) -> Bool { e.timeTbc != true && (isLive(e) || isSoon(e)) }
    func isEnded(_ e: Event) -> Bool { e.state == "post" || (!isActive(e) && e.date < now) }

    /// Games that keep the island up, best first: live before about-to-start, then tier 1, picks, tier 2.
    var active: [Event] {
        events.filter(isActive).sorted { a, b in
            (isLive(a) ? 0 : 1, a.rank, a.date) < (isLive(b) ? 0 : 1, b.rank, b.date)
        }
    }
    var chosen: Event? { active.first { $0.id == selectedId } ?? active.first }
    var live: [Event] { events.filter(isLive).sorted { $0.rank < $1.rank } }
    var upcoming: [Event] {
        events.filter { !isLive($0) && $0.state != "post" && $0.timeTbc != true && $0.date > now }.sorted { $0.date < $1.date }
    }
    /// The single answer to "what should I put on?": the best live game, else the next one worth knowing about.
    var top: Event? { live.first ?? upcoming.first { $0.rank < 2 } ?? upcoming.first }
    /// The game the island shows: the chosen active one, the one that just finished, or (always-show) the next one.
    var shown: Event? {
        if let c = chosen { return c }
        if onAir, let id = lingerId, let e = events.first(where: { $0.id == id }) { return e }
        return alwaysShow ? top : nil
    }
    var later: [Event] {
        let s = shown?.id
        let pool = (active.count > 1 ? [] : active) + upcoming.filter { !isActive($0) }
        return Array(pool.filter { $0.id != s }.prefix(3))
    }
    func scoreHidden(_ e: Event) -> Bool { e.hideScore == true && !revealed.contains(e.id) }
    func hasScore(_ e: Event) -> Bool { e.score != nil && (isLive(e) || e.state == "post") }

    func select(_ e: Event) {
        selectedId = e.id
        refreshOnAir()
    }

    @Published var tvNote: TVNote?
    private var tvNoteClear: DispatchWorkItem?

    func openOnMac(_ e: Event) {
        NSWorkspace.shared.open(e.link?.url.flatMap { URL(string: $0) } ?? pageURL)
    }

    /// Wakes the Apple TV and opens the game's app there. If that fails, says so and opens it on this Mac instead.
    func watchOnTV(_ e: Event) {
        guard let t = e.tvTarget, let key = t.option.key else { openOnMac(e); return }
        if tvNote?.phase == .sending { return }
        setNote(TVNote(id: e.id, phase: .sending, text: "Sending \(t.app) to Apple TV…"), clearAfter: nil)
        AppleTV.launch(key: key, url: AppleTV.deepLink(t.option)) { [weak self] err in
            guard let self = self else { return }
            if let err = err {
                NSLog("Apple TV launch failed: \(err)")
                self.setNote(TVNote(id: e.id, phase: .failed, text: "Apple TV didn't respond · opened here"), clearAfter: 7)
                self.openOnMac(e)
            } else {
                self.setNote(TVNote(id: e.id, phase: .done, text: "\(t.app) is opening on Apple TV"), clearAfter: 6)
            }
        }
    }

    private func setNote(_ n: TVNote, clearAfter: Double?) {
        tvNoteClear?.cancel()
        tvNote = n
        guard let s = clearAfter else { return }
        let w = DispatchWorkItem { [weak self] in self?.tvNote = nil }
        tvNoteClear = w
        DispatchQueue.main.asyncAfter(deadline: .now() + s, execute: w)
    }

    func whenText(_ e: Event) -> String {
        let mins = Int(e.date.timeIntervalSince(now) / 60)
        if mins < 0 { return "starting" }
        if mins < 60 { return "in \(max(mins, 1)) min" }
        if Calendar.current.isDateInToday(e.date) { return timeFormatter.string(from: e.date) }
        return "\(dayFormatter.string(from: e.date)) \(timeFormatter.string(from: e.date))"
    }

    func load() {
        var req = URLRequest(url: dataURL)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let data = data, let p = try? JSONDecoder().decode(Payload.self, from: data) else {
                // Keep whatever was loaded before, and try again in 30 s rather than waiting for the 5-minute refresh.
                DispatchQueue.main.async {
                    guard let self = self else { return }
                    self.loadFailed = true
                    guard !self.retryPending else { return }
                    self.retryPending = true
                    DispatchQueue.main.asyncAfter(deadline: .now() + 30) { [weak self] in
                        self?.retryPending = false
                        self?.load()
                    }
                }
                return
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                // today.json is published hourly, so for games already polled from ESPN its state, clock and score
                // are usually older than what we have. Keep ours, or every reload flips a live game back to "pre",
                // unless today.json has the game further along: after the Mac sleeps through a final whistle the
                // scoreboard no longer lists the game, and keeping ours would leave it "live" for good.
                let old = Dictionary(self.events.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
                var fresh = p.events + (fakeLive ? fakeEvents() : [])
                for i in fresh.indices where self.polled.contains(fresh[i].id) {
                    guard let o = old[fresh[i].id], keepsPolledState(o.state, over: fresh[i].state) else { continue }
                    fresh[i].state = o.state
                    fresh[i].statusText = o.statusText
                    fresh[i].score = o.score
                }
                self.events = fresh
                self.problems = p.problems.count
                let first = !self.loaded
                self.loaded = true
                self.loadFailed = false
                self.tick()
                // `--demo` opens the island once at launch, for checking the expanded layout.
                // `--select ID` picks that game in the switcher at launch, as a click on its chip would.
                if first, let i = CommandLine.arguments.firstIndex(of: "--select"), i + 1 < CommandLine.arguments.count {
                    self.selectedId = CommandLine.arguments[i + 1]
                    self.refreshOnAir()
                }
                if first, CommandLine.arguments.contains("--demo") { self.expandBriefly() }
                // `--demo-alert` shows a sample update line, for checking the small alert layout.
                if first, CommandLine.arguments.contains("--demo-alert") {
                    self.flash(GameAlert(id: "demo", kind: .score, emoji: "⚽️", headline: "GOAL", text: "B. Saka 67' · ARS 2  CHE 1"))
                }
            }
        }.resume()
    }

    func tick() {
        now = Date()
        // Poll live scores directly for anything on now or starting within ten minutes.
        let hot = events.filter { $0.feed != nil && $0.state != "post" && (isActive($0) || abs($0.date.timeIntervalSince(now)) < 600) }
        for feed in Set(hot.compactMap { $0.feed }) { poll(feed) }
        refreshOnAir()
        if hover || pulse { fetchLatest() }
    }

    /// The latest play to show in place of the game's description: live games only, and never for a hidden score,
    /// since the play-by-play gives goals away.
    func latestFor(_ e: Event) -> LatestPlay? {
        isLive(e) && !scoreHidden(e) ? latest[e.id] : nil
    }

    /// Fetches ESPN's game summary for the game on show and keeps its newest play.
    func fetchLatest() {
        guard let e = shown, isLive(e), !scoreHidden(e), let feed = e.feed else { return }
        let espnId = e.id.components(separatedBy: "-").dropFirst().joined(separator: "-")
        guard let url = URL(string: "\(espnBase)/\(feed)/summary?event=\(espnId)") else { return }
        var req = URLRequest(url: url)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let data = data, let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let play = LatestPlay.from(root, sport: e.sport) else { return }
            DispatchQueue.main.async { self?.latest[e.id] = play }
        }.resume()
    }

    /// Works out whether the island should be up, drops a stale selection, and flags a game the first time it goes live.
    func refreshOnAir() {
        let a = active
        if let s = selectedId, !a.contains(where: { $0.id == s }) { selectedId = nil }
        if let c = chosen {
            lastActive = now
            lingerId = c.id
        }
        let on = !a.isEmpty || (lastActive.map { now.timeIntervalSince($0) < 300 } ?? false)
        if !on { lingerId = nil }
        if on != onAir { onAir = on }
        guard loaded else { return }
        // A game with a feed counts as started only once ESPN says so, not from the clock alone (it may be delayed).
        for e in live where e.timeTbc != true && !announced.contains(e.id) && (e.feed == nil || polled.contains(e.id)) {
            announced.insert(e.id)
            if e.rank < 2 || e.id == chosen?.id {
                flash(GameAlert(id: e.id, kind: .start, emoji: e.emoji, headline: "ON NOW", text: e.title))
            }
        }
    }

    /// Shows the small update line under the pill for a few seconds. A newer alert replaces an older one.
    func flash(_ a: GameAlert) {
        alertClear?.cancel()
        withAnimation(.spring(response: 0.36, dampingFraction: 0.82)) { alert = a }
        let w = DispatchWorkItem { [weak self] in
            withAnimation(.spring(response: 0.36, dampingFraction: 0.82)) { self?.alert = nil }
        }
        alertClear = w
        DispatchQueue.main.asyncAfter(deadline: .now() + 7, execute: w)
    }

    /// Opens the full view for a few seconds. Only the `--demo` launch flag uses this now.
    func expandBriefly() {
        withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) { pulse = true }
        fetchLatest()
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) { self?.pulse = false }
        }
    }

    /// The update worth flashing when a poll changes a game: the final whistle, or a score in a sport where
    /// scores are rare enough to be news (not basketball or cricket). Only for the game on show, tier 1 and picks.
    /// Score alerts never fire for a game whose score is hidden, since even "goal" would give it away.
    private func alertFor(before b: Event, after e: Event, update u: FeedUpdate) -> GameAlert? {
        guard b.state == "in", e.rank < 2 || e.id == shown?.id else { return nil }
        if e.state == "post" {
            let word = e.sport == "soccer" || e.sport == "rugby" ? "FULL TIME" : "FINAL"
            return GameAlert(id: e.id, kind: .final, emoji: e.emoji, headline: word, text: scoreHidden(e) ? e.title : e.scoreLine)
        }
        let words = ["soccer": "GOAL", "hockey": "GOAL", "football": "SCORE", "rugby": "SCORE", "baseball": "RUN"]
        guard e.state == "in", let word = words[e.sport], !scoreHidden(e) else { return nil }
        let num = { (s: String?) in s.flatMap { Int(e.shortScore($0)) } }
        guard let bh = num(b.score?.home), let ba = num(b.score?.away),
              let h = num(e.score?.home), let a = num(e.score?.away), h + a > bh + ba else { return nil }
        let team = h > bh ? (e.homeAbbr ?? e.home ?? "") : (e.awayAbbr ?? e.away ?? "")
        // Name the scorer only when the feed's list of goals has caught up with the score, so it is this goal.
        let who = (e.sport == "soccer" || e.sport == "hockey") && u.scoringPlays == h + a ? u.scorer : nil
        let text = [who ?? team, e.scoreLine].filter { !$0.isEmpty }.joined(separator: " · ")
        return GameAlert(id: e.id, kind: .score, emoji: e.emoji, headline: word, text: text)
    }

    private func poll(_ feed: String) {
        guard let url = URL(string: "\(espnBase)/\(feed)/scoreboard") else { return }
        var req = URLRequest(url: url)
        req.cachePolicy = .reloadIgnoringLocalCacheData
        URLSession.shared.dataTask(with: req) { [weak self] data, _, _ in
            guard let data = data,
                  let root = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let evs = root["events"] as? [[String: Any]] else { return }
            var updates: [String: FeedUpdate] = [:]
            for ev in evs {
                guard let id = ev["id"] as? String,
                      let comp = (ev["competitions"] as? [[String: Any]])?.first else { continue }
                let status = (comp["status"] as? [String: Any]) ?? (ev["status"] as? [String: Any]) ?? [:]
                let type = status["type"] as? [String: Any] ?? [:]
                var u = FeedUpdate(state: type["state"] as? String,
                                   status: (status["summary"] as? String) ?? (type["shortDetail"] as? String),
                                   phase: type["name"] as? String)
                for c in comp["competitors"] as? [[String: Any]] ?? [] {
                    let s = (c["score"] as? String) ?? ((c["score"] as? [String: Any])?["displayValue"] as? String)
                    if c["homeAway"] as? String == "home" { u.home = s } else { u.away = s }
                }
                let details = comp["details"] as? [[String: Any]] ?? []
                let secs = { (d: [String: Any]) in (d["clock"] as? [String: Any])?["value"] as? Double }
                u.eventMax = details.compactMap(secs).max()
                let scoring = details.filter { $0["scoringPlay"] as? Bool == true }
                u.scoringPlays = scoring.count
                if let last = scoring.max(by: { (secs($0) ?? 0) < (secs($1) ?? 0) }) {
                    let athlete = (last["athletesInvolved"] as? [[String: Any]])?.first
                    let name = (athlete?["shortName"] as? String) ?? (athlete?["displayName"] as? String)
                    let clock = (last["clock"] as? [String: Any])?["displayValue"] as? String
                    let own = ((last["type"] as? [String: Any])?["text"] as? String)?.localizedCaseInsensitiveContains("own") == true
                    u.scorer = name.map { [$0 + (own ? " (og)" : ""), clock].compactMap { $0 }.joined(separator: " ") }
                }
                updates[id] = u
            }
            DispatchQueue.main.async {
                guard let self = self else { return }
                var changed = self.events
                var alerts: [GameAlert] = []
                for i in changed.indices where changed[i].feed == feed {
                    let espnId = changed[i].id.components(separatedBy: "-").dropFirst().joined(separator: "-")
                    guard let u = updates[espnId] else { continue }
                    let before = changed[i]
                    let seenBefore = self.polled.contains(before.id)
                    let clock = u.state == "in" ? self.liveClock(changed[i], phaseName: u.phase, feedText: u.status, eventMax: u.eventMax) : u.status
                    if let st = u.state { changed[i].state = st; self.polled.insert(changed[i].id) }
                    if let d = clock { changed[i].statusText = d }
                    if changed[i].state != "pre" { changed[i].score = Score(home: u.home, away: u.away) }
                    // The first poll since launch is only a baseline: nothing has "just happened" yet.
                    if seenBefore, self.loaded, let a = self.alertFor(before: before, after: changed[i], update: u) { alerts.append(a) }
                }
                self.events = changed
                self.refreshOnAir()
                if let a = alerts.last { self.flash(a) }
            }
        }.resume()
    }
}

// MARK: - Island view

struct IslandView: View {
    @ObservedObject var store: Store
    let notchWidth: CGFloat
    let barHeight: CGFloat
    private var expanded: Bool { store.hover || store.pulse }
    /// The small update line shows only while the full view is closed; hovering opens the full view as usual.
    private var alert: GameAlert? { expanded ? nil : store.alert }
    private var spring: Animation { .spring(response: 0.36, dampingFraction: 0.82) }

    var body: some View {
        let pill = pillText
        let collapsed = collapsedWidth(pill)
        let width = expanded ? max(440, collapsed) : alert.map { max(collapsed, alertWidth($0)) } ?? collapsed
        let radius: CGFloat = expanded ? 28 : alert != nil ? 18 : 13
        VStack(spacing: 0) {
            VStack(spacing: 0) {
                // On a notch the top row keeps its collapsed width even when the pill widens (alert, full view),
                // so the emoji and Lump's slot stay hugging the notch.
                Group { if notchWidth > 0 { notchRow(pill) } else { wideRow(pill) } }
                    .frame(width: notchWidth > 0 ? collapsed : nil, height: barHeight)
                if let a = alert { alertRow(a).transition(.opacity) }
                if expanded { expandedBody.transition(.opacity) }
            }
            .frame(width: width)
            .background(Color.black)
            .clipShape(UnevenRoundedRectangle(bottomLeadingRadius: radius, bottomTrailingRadius: radius, style: .continuous))
            .shadow(color: .black.opacity(expanded ? 0.4 : alert != nil ? 0.25 : 0), radius: 20, y: 10)
            .background(GeometryReader { g in Color.clear.onAppear { store.pillSize = g.size }.onChange(of: g.size) { _, n in store.pillSize = n } })
            Spacer(minLength: 0)
        }
        .onChange(of: collapsed, initial: true) { _, n in if store.collapsedWidth != n { store.collapsedWidth = n } }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .environment(\.colorScheme, .dark)
        .animation(spring, value: expanded)
        .animation(spring, value: store.alert)
    }

    /// What the collapsed pill says, worked out once so the width can be measured from the same strings.
    private struct PillText {
        let emoji: String
        let live: Bool
        let left: String
        let right: String
        /// The few characters shown right of the notch when Lump isn't there: clock, countdown or kick-off.
        let glance: String
        let others: Int
    }

    private var pillText: PillText {
        let t = store.shown
        let live = t.map(store.isLive) ?? false
        let ended = t.map(store.isEnded) ?? false
        let left: String = {
            guard let t = t else { return store.loaded ? "Nothing on" : "Matchday" }
            if store.hasScore(t) && !store.scoreHidden(t) { return t.scoreLine }
            return t.matchup
        }()
        let right: String = {
            guard let t = t else { return "" }
            // Manual events (darts) carry an empty status, so fall back to the plain word.
            let status = t.statusText.flatMap { $0.isEmpty ? nil : String($0.prefix(16)) }
            if live { return store.scoreHidden(t) ? "LIVE" : status ?? "LIVE" }
            if ended { return store.scoreHidden(t) ? "Ended" : status ?? "Ended" }
            return store.whenText(t)
        }()
        let glance: String = {
            guard let t = t, !ended else { return "" }
            if live {
                // A short clock ("67'", "HT", "~23'") only; darts and the like have none, and "LIVE" is the red dot's job.
                guard !store.scoreHidden(t), let s = t.statusText, !s.isEmpty, s.count <= 5, s.uppercased() != "LIVE" else { return "" }
                return s
            }
            let mins = Int(t.date.timeIntervalSince(store.now) / 60)
            if mins < 0 { return "" }
            if mins < 60 { return "\(max(mins, 1))m" }
            return Calendar.current.isDateInToday(t.date) ? timeFormatter.string(from: t.date) : ""
        }()
        return PillText(emoji: t?.emoji ?? "🏟️", live: live, left: left, right: right, glance: glance,
                        others: store.active.filter { $0.id != t?.id }.count)
    }

    private func textWidth(_ s: String, _ size: CGFloat, _ weight: NSFont.Weight, kerning: CGFloat = 0) -> CGFloat {
        let w = (s as NSString).size(withAttributes: [.font: NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)]).width
        return ceil(w + kerning * CGFloat(s.count))
    }

    /// Room each side needs: padding, emoji, live dot, text and the "+n" badge on the left; text and padding on the right.
    private func leftWidth(_ p: PillText) -> CGFloat {
        14 + 17 + 7 + (p.live ? 13 : 0) + textWidth(p.left, 12, .semibold) + (p.others > 0 ? 7 + 10 + textWidth("+\(p.others)", 10, .bold) : 0)
    }
    private func rightWidth(_ p: PillText) -> CGFloat { textWidth(p.right, 12, .medium) + 14 }

    /// On a notched screen the pill is a slim band round the notch, like the iPhone's Dynamic Island: the sport's
    /// emoji (and a red dot when live) on the left, Lump or a short glance on the right. Both sides get the same
    /// width so the pill stays centred on the notch. The full story is in the hover view and the alert line.
    private func notchSide(_ p: PillText) -> CGFloat {
        let left: CGFloat = 14 + 17 + (p.live ? 13 : 0) + 6
        let right: CGFloat = store.dock > 0 ? 8 + store.dock + 6 : p.glance.isEmpty ? 0 : 8 + textWidth(p.glance, 12, .semibold) + 14
        return max(left, right, 44)
    }

    /// Without a notch the pill is free-standing, so it grows to fit its text, up to a cap.
    private func collapsedWidth(_ p: PillText) -> CGFloat {
        if notchWidth > 0 { return notchWidth + 2 * notchSide(p) }
        return min(max(leftWidth(p) + 16 + rightWidth(p), 290), 560)
    }

    private func alertWidth(_ a: GameAlert) -> CGFloat {
        min(14 + 17 + 8 + textWidth(a.headline, 11, .bold, kerning: 0.5) + 8 + textWidth(a.text, 12, .semibold) + 14, 560)
    }

    private func notchRow(_ p: PillText) -> some View {
        let side = notchSide(p)
        return HStack(spacing: 0) {
            HStack(spacing: 7) {
                Text(p.emoji).font(.system(size: 13))
                if p.live { Circle().fill(Color.red).frame(width: 6, height: 6) }
            }
            .padding(.leading, 14)
            .frame(width: side, alignment: .leading)
            Color.clear.frame(width: notchWidth)
            Group {
                // Lump's slot: left empty, he draws himself into it from his own window (8 gap + slot + 6 edge).
                if store.dock > 0 {
                    Color.clear.frame(width: store.dock).padding(.trailing, 6)
                } else {
                    Text(p.glance).font(.system(size: 12, weight: .semibold)).monospacedDigit().lineLimit(1)
                        .foregroundStyle(p.live ? Color.red : Color.white.opacity(0.7))
                        .padding(.trailing, 14)
                }
            }
            .frame(width: side, alignment: .trailing)
        }
        .foregroundStyle(.white)
    }

    /// Without a notch: matchup or score on the left, status or kick-off time on the right.
    private func wideRow(_ p: PillText) -> some View {
        HStack(spacing: 0) {
            HStack(spacing: 7) {
                Text(p.emoji).font(.system(size: 12))
                if p.live { Circle().fill(Color.red).frame(width: 6, height: 6) }
                Text(p.left).font(.system(size: 12, weight: .semibold)).monospacedDigit().lineLimit(1)
                if p.others > 0 {
                    Text("+\(p.others)").font(.system(size: 10, weight: .bold)).foregroundStyle(.white.opacity(0.7))
                        .padding(.horizontal, 5).padding(.vertical, 1)
                        .background(Capsule().fill(Color.white.opacity(0.16)))
                }
            }
            Spacer(minLength: 16)
            Text(p.right).font(.system(size: 12, weight: .medium)).monospacedDigit().lineLimit(1)
                .foregroundStyle(p.live ? Color.red : Color.white.opacity(0.62))
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 14)
    }

    /// One line under the pill: "⚽️ GOAL  B. Saka 67' · ARS 2  CHE 1".
    private func alertRow(_ a: GameAlert) -> some View {
        let tint: Color = a.kind == .score ? .green : a.kind == .start ? .red : .white.opacity(0.6)
        return HStack(spacing: 8) {
            Text(a.emoji).font(.system(size: 12))
            Text(a.headline).font(.system(size: 11, weight: .bold)).kerning(0.5).foregroundStyle(tint).lineLimit(1)
            Text(a.text).font(.system(size: 12, weight: .semibold)).monospacedDigit().lineLimit(1)
            Spacer(minLength: 0)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 14)
        .frame(height: 26)
        .padding(.bottom, 6)
    }

    @ViewBuilder private var expandedBody: some View {
        VStack(alignment: .leading, spacing: 0) {
            if store.active.count > 1 { switcher.padding(.bottom, 12) }
            if let t = store.shown {
                let live = store.isLive(t)
                let ended = store.isEnded(t)
                Text(live ? "ON NOW" : ended ? "FINISHED" : store.isSoon(t) ? "STARTING · \(store.whenText(t).uppercased())" : "NEXT UP · \(store.whenText(t).uppercased())")
                    .font(.system(size: 11, weight: .bold)).kerning(0.5)
                    .foregroundStyle(live ? Color.red : ended ? Color.white.opacity(0.55) : Color.blue)
                Text((t.isMine ? "★ " : "") + t.title)
                    .font(.system(size: 18, weight: .bold)).padding(.top, 5).fixedSize(horizontal: false, vertical: true)
                Text([t.detail, t.league].compactMap { $0 }.joined(separator: " · "))
                    .font(.system(size: 12)).foregroundStyle(.white.opacity(0.6)).padding(.top, 2)
                if store.hasScore(t) {
                    if store.scoreHidden(t) {
                        Button("Score hidden · show") { store.revealed.insert(t.id) }
                            .buttonStyle(PillButton(fill: Color.white.opacity(0.14))).padding(.top, 9)
                    } else {
                        Text("\(t.scoreLine)\(t.statusText.map { "  ·  \($0)" } ?? "")")
                            .font(.system(size: 15, weight: .semibold)).monospacedDigit().padding(.top, 9)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                // While a game is on, the newest play replaces the editor's "why this matters" line.
                if let l = store.latestFor(t) {
                    VStack(alignment: .leading, spacing: 3) {
                        Text("LATEST" + (l.clock.map { " · \($0)" } ?? ""))
                            .font(.system(size: 10, weight: .bold)).kerning(0.5).foregroundStyle(.white.opacity(0.5))
                        Text(l.text).font(.system(size: 13)).foregroundStyle(.white.opacity(0.85))
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    .padding(.top, 8)
                } else if let why = t.why {
                    Text(why).font(.system(size: 13)).foregroundStyle(.white.opacity(0.85)).padding(.top, 8)
                        .fixedSize(horizontal: false, vertical: true)
                }
                HStack(spacing: 8) {
                    if let tv = t.tvTarget {
                        let sending = store.tvNote?.phase == .sending
                        Button(sending ? "Sending to Apple TV…" : "▶ \(tv.app) on Apple TV") { store.watchOnTV(t) }
                            .buttonStyle(PillButton(fill: .blue)).disabled(sending)
                        if t.link?.url != nil {
                            Button("Open on this Mac") { store.openOnMac(t) }
                                .buttonStyle(PillButton(fill: Color.white.opacity(0.14)))
                        }
                    } else if let l = t.link, let s = l.url, let url = URL(string: s) {
                        Button("▶ Watch on \(t.whereText)") { NSWorkspace.shared.open(url) }
                            .buttonStyle(PillButton(fill: .blue))
                    } else {
                        Text(t.whereText).font(.system(size: 12, weight: .semibold)).foregroundStyle(.white.opacity(0.6))
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .background(Capsule().fill(Color.white.opacity(0.12)))
                    }
                    Button(t.tvTarget == nil ? "Open board" : "Board") { NSWorkspace.shared.open(pageURL) }
                        .buttonStyle(PillButton(fill: Color.white.opacity(0.14)))
                }
                .padding(.top, 12)
                if let n = store.tvNote, n.id == t.id {
                    Text(n.text).font(.system(size: 12, weight: .medium))
                        .foregroundStyle(n.phase == .failed ? Color.orange : n.phase == .done ? Color.green : Color.white.opacity(0.7))
                        .padding(.top, 8)
                }
            } else {
                Text(store.emptyText)
                    .font(.system(size: 13)).foregroundStyle(.white.opacity(0.7))
            }
            if !store.later.isEmpty {
                Rectangle().fill(Color.white.opacity(0.12)).frame(height: 1).padding(.vertical, 12)
                VStack(alignment: .leading, spacing: 7) {
                    ForEach(store.later) { e in
                        HStack(spacing: 8) {
                            Text(e.emoji).font(.system(size: 12))
                            Text((e.isMine ? "★ " : "") + e.title).font(.system(size: 12, weight: .medium)).lineLimit(1)
                            Spacer(minLength: 6)
                            Text(store.isLive(e) ? "LIVE" : store.whenText(e)).font(.system(size: 12)).monospacedDigit()
                                .foregroundStyle(store.isLive(e) ? Color.red : Color.white.opacity(0.55))
                        }
                    }
                }
            }
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 18).padding(.top, 6).padding(.bottom, 16)
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// One chip per game that is on or about to start; clicking one shows it in the pill and the detail below.
    private var switcher: some View {
        let current = store.shown?.id
        return HStack(spacing: 6) {
            ForEach(Array(store.active.prefix(4))) { e in
                let selected = e.id == current
                Button { store.select(e) } label: {
                    HStack(spacing: 5) {
                        Text(e.emoji).font(.system(size: 11))
                        if store.isLive(e) { Circle().fill(Color.red).frame(width: 5, height: 5) }
                        Text(e.matchup).font(.system(size: 11, weight: .semibold)).lineLimit(1)
                    }
                    .foregroundStyle(.white.opacity(selected ? 1 : 0.7))
                    .padding(.horizontal, 10).padding(.vertical, 5)
                    .background(Capsule().fill(Color.white.opacity(selected ? 0.26 : 0.09)))
                    .overlay(Capsule().strokeBorder(Color.white.opacity(selected ? 0.45 : 0), lineWidth: 1))
                    .contentShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            Spacer(minLength: 0)
        }
    }
}

struct PillButton: ButtonStyle {
    let fill: Color
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .font(.system(size: 12, weight: .semibold)).foregroundStyle(.white)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .background(Capsule().fill(fill))
            .opacity(configuration.isPressed ? 0.7 : 1)
    }
}

// MARK: - Window, menu bar and app

final class IslandPanel: NSPanel {
    init() {
        super.init(contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false)
        isOpaque = false
        backgroundColor = .clear
        hasShadow = false
        collectionBehavior = [.canJoinAllSpaces, .stationary, .fullScreenAuxiliary, .ignoresCycle]
        isMovable = false
        hidesOnDeactivate = false
        isFloatingPanel = true
        // After isFloatingPanel, which resets the level to plain floating (under the menu bar and its icons).
        // Above the menu bar, the pill covers the status icons it sits on; Lump docks one level higher still.
        level = NSWindow.Level(rawValue: NSWindow.Level.mainMenu.rawValue + 2)
    }
    override var canBecomeKey: Bool { false }
    override var canBecomeMain: Bool { false }
    // AppKit normally pushes windows below the menu bar; the island sits in it, like a notch.
    override func constrainFrameRect(_ frameRect: NSRect, to screen: NSScreen?) -> NSRect { frameRect }
}

final class ClickThroughHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

final class ClosureItem: NSMenuItem {
    private var handler: (() -> Void)?
    convenience init(_ title: String, checked: Bool = false, _ handler: @escaping () -> Void) {
        self.init(title: title, action: #selector(fire), keyEquivalent: "")
        self.handler = handler
        target = self
        state = checked ? .on : .off
    }
    @objc private func fire() { handler?() }
}

/// Sharing the notch with Lump (the Desk Buddy app, ~/…/desk-buddy/tools/lumpbar), over distributed notifications:
/// - Lump posts `lumpWing` with ["width": n] when his notch wing shows (0 when it hides or he moves to the menu bar).
/// - The island then keeps a slot that wide at the right end of the pill and posts `islandSlot` with the slot's
///   global rect (["x","y","w","h"]), or [:] while the island is down. Lump moves into the slot, above the island.
/// - `islandHello` at launch asks a Lump that is already running to say how wide he is.
let lumpWing = Notification.Name("com.deskbuddy.lump.wing")
let islandSlot = Notification.Name("local.matchday.island.slot")
let islandHello = Notification.Name("local.matchday.island.hello")
let lumpBundleId = "com.deskbuddy.lumpbar"

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuDelegate {
    let store = Store()
    var panel: IslandPanel?
    var statusItem: NSStatusItem!
    var bag: Set<AnyCancellable> = []
    var notchWidth: CGFloat = 0
    var barHeight: CGFloat = 24
    /// How wide Lump's wing says it is; 0 when he isn't in the notch.
    var lumpWidth: CGFloat = 0
    /// The slot last sent to Lump (nil: told him the island is down), so it is posted only when it moves.
    var sentSlot: NSRect?? = .none
    var islandHidden: Bool {
        get { UserDefaults.standard.bool(forKey: "hideIsland") }
        set { UserDefaults.standard.set(newValue, forKey: "hideIsland") }
    }

    func applicationDidFinishLaunching(_ notification: Notification) {
        statusItem = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
        let menu = NSMenu()
        menu.delegate = self
        statusItem.menu = menu
        store.objectWillChange.receive(on: DispatchQueue.main).sink { [weak self] _ in
            DispatchQueue.main.async { self?.refreshStatus() }
        }.store(in: &bag)
        NotificationCenter.default.addObserver(forName: NSApplication.didChangeScreenParametersNotification, object: nil, queue: .main) { [weak self] _ in
            self?.layout()
        }
        // SwiftUI hover stops firing once another app is active, so track the pointer directly.
        NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { [weak self] _ in self?.trackPointer() }
        NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { [weak self] e in self?.trackPointer(); return e }
        Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in self?.trackPointer() }
        store.start()
        // Debug: `--tv-test KEY` sends KEY's app to the Apple TV once at launch, the same way the button does.
        if let i = CommandLine.arguments.firstIndex(of: "--tv-test"), i + 1 < CommandLine.arguments.count {
            AppleTV.launch(key: CommandLine.arguments[i + 1], url: nil) { err in NSLog("tv-test: \(err ?? "ok")") }
        }
        layout()
        refreshStatus()
        let dnc = DistributedNotificationCenter.default()
        dnc.addObserver(forName: lumpWing, object: nil, queue: .main) { [weak self] n in
            guard let self = self else { return }
            self.lumpWidth = CGFloat((n.userInfo?["width"] as? NSNumber)?.doubleValue ?? 0)
            self.updateDock(force: true)   // always answer, so a Lump that just started learns where to go
        }
        NSWorkspace.shared.notificationCenter.addObserver(forName: NSWorkspace.didTerminateApplicationNotification, object: nil, queue: .main) { [weak self] n in
            guard (n.userInfo?[NSWorkspace.applicationUserInfoKey] as? NSRunningApplication)?.bundleIdentifier == lumpBundleId else { return }
            self?.lumpWidth = 0
            self?.updateDock()
        }
        dnc.postNotificationName(islandHello, object: nil, userInfo: nil, deliverImmediately: true)
    }

    func applicationWillTerminate(_ notification: Notification) {
        DistributedNotificationCenter.default().postNotificationName(islandSlot, object: nil, userInfo: [:], deliverImmediately: true)
    }

    /// Lump docks only on a notched screen: that is the only place he draws a wing, and the only place they collide.
    func updateDock(force: Bool = false) {
        let d = notchWidth > 0 ? lumpWidth : 0
        if store.dock != d { store.dock = d }
        postSlot(force: force)
    }

    /// Lump's slot in global screen coordinates: the right end of the collapsed pill, under the menu bar.
    var slotRect: NSRect? {
        guard let p = panel, p.isVisible, store.dock > 0, store.collapsedWidth > 0 else { return nil }
        let f = p.frame
        let right = f.midX + store.collapsedWidth / 2 - 6
        return NSRect(x: right - store.dock, y: f.maxY - barHeight, width: store.dock, height: barHeight)
    }

    func postSlot(force: Bool = false) {
        let slot = slotRect
        if !force, case .some(let sent) = sentSlot, sent == slot { return }
        sentSlot = .some(slot)
        let info: [String: Double] = slot.map { ["x": $0.minX, "y": $0.minY, "w": $0.width, "h": $0.height] } ?? [:]
        DistributedNotificationCenter.default().postNotificationName(islandSlot, object: nil, userInfo: info, deliverImmediately: true)
    }

    func trackPointer() {
        guard let p = panel, p.isVisible else { return }
        let size = store.pillSize, m = NSEvent.mouseLocation, f = p.frame
        let slop: CGFloat = store.hover ? 10 : 0
        let rect = NSRect(x: f.midX - size.width / 2 - slop, y: f.maxY - size.height - slop, width: size.width + slop * 2, height: size.height + slop + 2)
        var inside = rect.contains(m)
        // Pointing at Lump is reaching for Lump, not opening the island.
        if inside, !store.hover, let s = slotRect, s.contains(m) { inside = false }
        if inside != store.hover { store.hover = inside }
    }

    /// The island is on screen only while a game is on (or just finished), unless "Always show island" is ticked.
    /// Otherwise the panel is ordered out, so nothing is drawn and nothing catches clicks.
    func applyVisibility() {
        guard let p = panel else { return }
        let want = !islandHidden && (store.alwaysShow || store.onAir)
        if want, !p.isVisible {
            p.orderFrontRegardless()
        } else if !want, p.isVisible {
            p.orderOut(nil)
            if store.hover { store.hover = false }
        }
        postSlot()
    }

    /// Pins the island to the top centre of the main screen. On a notched display it wraps the notch.
    func layout() {
        guard let screen = NSScreen.main ?? NSScreen.screens.first else { return }
        let p = panel ?? IslandPanel()
        panel = p
        var notch: CGFloat = 0
        if screen.safeAreaInsets.top > 0, let l = screen.auxiliaryTopLeftArea, let r = screen.auxiliaryTopRightArea {
            notch = max(screen.frame.width - l.width - r.width, 0)
        }
        let menuBar = screen.frame.maxY - screen.visibleFrame.maxY
        let bar = max(screen.safeAreaInsets.top, menuBar, 24)
        notchWidth = notch
        barHeight = bar
        // Wide enough for the widest pill: a 560-point alert line.
        let size = NSSize(width: 760, height: 420)
        p.setFrame(NSRect(x: screen.frame.midX - size.width / 2, y: screen.frame.maxY - size.height, width: size.width, height: size.height), display: true)
        p.contentView = ClickThroughHostingView(rootView: IslandView(store: store, notchWidth: notch, barHeight: bar))
        updateDock()
        applyVisibility()
    }

    /// With the island switched on, the menu bar item is just an icon. With it switched off, the item carries the text.
    func refreshStatus() {
        applyVisibility()
        guard let button = statusItem.button else { return }
        if let n = store.tvNote {  // feedback for a menu-bar "Watch on Apple TV"
            button.title = "📺 " + (n.phase == .sending ? "Sending…" : n.phase == .done ? "On Apple TV" : "Apple TV failed")
            return
        }
        let shown = store.shown ?? store.top
        guard islandHidden, let t = shown else {
            button.title = shown?.emoji ?? "🏟️"
            return
        }
        let live = store.isLive(t)
        if store.hasScore(t) && !store.scoreHidden(t) { button.title = "\(t.emoji) \(t.scoreLine)" }
        else { button.title = "\(t.emoji) \(t.matchup) · \(live ? "LIVE" : store.isEnded(t) ? "Ended" : store.whenText(t))" }
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        menu.removeAllItems()
        var items: [Event] = []
        for e in (store.shown.map { [$0] } ?? []) + store.active + store.upcoming where !items.contains(where: { $0.id == e.id }) {
            items.append(e)
        }
        items = Array(items.prefix(5))
        if items.isEmpty { menu.addItem(NSMenuItem(title: store.emptyText, action: nil, keyEquivalent: "")) }
        for e in items {
            let when = store.isLive(e) ? "LIVE" : store.isEnded(e) ? "Ended" : store.whenText(e)
            let title = "\(e.emoji)  \(e.isMine ? "★ " : "")\(e.title) · \(when) · \(e.whereText)"
            if let tv = e.tvTarget {
                // Same choice as the island: Apple TV first, this Mac second.
                let item = NSMenuItem(title: title, action: nil, keyEquivalent: "")
                let sub = NSMenu()
                sub.addItem(ClosureItem("📺  Watch on Apple TV (\(tv.app))") { [weak self] in self?.store.watchOnTV(e) })
                sub.addItem(ClosureItem("💻  Open on this Mac") { [weak self] in self?.store.openOnMac(e) })
                item.submenu = sub
                menu.addItem(item)
            } else {
                menu.addItem(ClosureItem(title) { [weak self] in self?.store.openOnMac(e) })
            }
        }
        // Same choice as the island's switcher: which of the games on now the island shows.
        let active = store.active
        if active.count > 1 {
            menu.addItem(.separator())
            menu.addItem(NSMenuItem(title: "Show in island", action: nil, keyEquivalent: ""))
            let current = store.shown?.id
            for e in active {
                let item = ClosureItem("\(e.emoji)  \(e.matchup) · \(store.isLive(e) ? "LIVE" : store.whenText(e))",
                                       checked: e.id == current) { [weak self] in self?.store.select(e) }
                item.indentationLevel = 1
                menu.addItem(item)
            }
        }
        menu.addItem(.separator())
        menu.addItem(ClosureItem("Open Matchday") { NSWorkspace.shared.open(pageURL) })
        menu.addItem(ClosureItem(AppleTV.isReady ? "Re-pair Apple TV…" : "Set up Apple TV…") { AppleTV.openSetup() })
        menu.addItem(ClosureItem("Show island", checked: !islandHidden) { [weak self] in
            guard let self = self else { return }
            self.islandHidden.toggle()
            self.refreshStatus()
        })
        menu.addItem(ClosureItem("Always show island", checked: store.alwaysShow) { [weak self] in
            guard let self = self else { return }
            self.store.alwaysShow.toggle()
            self.refreshStatus()
        })
        let loginOn = SMAppService.mainApp.status == .enabled
        menu.addItem(ClosureItem("Open at login", checked: loginOn) {
            do { if loginOn { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() } }
            catch { NSLog("Login item change failed: \(error.localizedDescription)") }
        })
        menu.addItem(.separator())
        menu.addItem(ClosureItem("Quit") { NSApp.terminate(nil) })
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.accessory)
app.run()
