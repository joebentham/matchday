// Offline checks for the island's pure logic (Sources/MatchdayIsland/Model.swift). Run: island/test/run.sh
import Foundation

var failures = 0
func check(_ ok: Bool, _ what: String, line: Int = #line) {
    print((ok ? "  ok   " : "  FAIL ") + what)
    if !ok { failures += 1; print("       at test/main.swift:\(line)") }
}

print("Dates")
let feedStart = parseISODate("2026-11-29T16:30:00.000Z")
let manualStart = parseISODate("2026-11-28T14:00:00Z")
check(feedStart != nil, "feed start with milliseconds parses")
check(manualStart != nil, "manual start without milliseconds parses (chess, darts, snooker)")
check(manualStart == parseISODate("2026-11-28T14:00:00.000Z"), "both forms give the same instant")
check(parseISODate("not a date") == nil, "garbage is nil")

print("Polled state vs a reloaded today.json")
check(keepsPolledState("in", over: "pre"), "poll says live, today.json still says pre: keep the poll")
check(keepsPolledState("in", over: "in"), "both live: keep the poll (fresher clock and score)")
check(keepsPolledState("post", over: "in"), "poll says final, today.json still live: keep the poll")
check(!keepsPolledState("in", over: "post"), "poll last saw it live (Mac slept), today.json says final: take today.json")
check(!keepsPolledState("pre", over: "in"), "poll says pre, today.json says live: take today.json")

print("Lossy decoding")
struct Ev: Decodable { let id: String; let title: String; let start: String }
let json = Data("""
[{"id":"a","title":"A","start":"x"},{"id":"b","start":"x"},42,{"id":"c","title":"C","start":"x"}]
""".utf8)
check((try? JSONDecoder().decode([Ev].self, from: json)) == nil, "plain decoding fails on one bad element (the old behaviour)")
if let l = try? JSONDecoder().decode(LossyList<Ev>.self, from: json) {
    check(l.items.map(\.id) == ["a", "c"], "lossy decoding keeps the good events in order")
    check(l.skipped == 2, "and counts the two it skipped")
} else {
    check(false, "lossy decoding succeeds")
}
check((try? JSONDecoder().decode(LossyList<Ev>.self, from: Data("[]".utf8)))?.items.isEmpty == true, "empty list decodes")

print(failures == 0 ? "\nAll island checks passed." : "\n\(failures) island check(s) failed.")
exit(failures == 0 ? 0 : 1)
