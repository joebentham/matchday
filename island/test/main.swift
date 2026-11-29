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

print("Rugby clock")
let t0 = Date(timeIntervalSince1970: 1_800_000_000)
var rc: RugbyClock? = nil
check(RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: 300, now: t0) == "1st half",
      "first sight: no anchor yet (the newest event may be old), so just the half")
check(RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: 600, now: t0) == "~10'", "a new event at 10:00 anchors the clock (+30 s)")
check(RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: 600, now: t0.addingTimeInterval(300)) == "~15'", "ticks on from the anchor")
_ = RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: nil, now: t0.addingTimeInterval(330))
check(RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: 600, now: t0.addingTimeInterval(360)) == "~16'",
      "a poll with no events listed doesn't make the next one re-anchor to an old event")
check(RugbyClock.text(&rc, phase: "STATUS_FIRST_HALF", eventMax: 600, now: t0.addingTimeInterval(3000)) == "~40+'", "capped at 40+ in the first half")
check(RugbyClock.text(&rc, phase: "STATUS_HALFTIME", eventMax: 2410, now: t0.addingTimeInterval(3100)) == "Half-time", "half-time")
check(RugbyClock.text(&rc, phase: "STATUS_SECOND_HALF", eventMax: 2410, now: t0.addingTimeInterval(4000)) == "~40'",
      "second half starts from 40:00 even though a first-half event was later than 40:00")
check(RugbyClock.text(&rc, phase: "STATUS_SECOND_HALF", eventMax: 3300, now: t0.addingTimeInterval(4600)) == "~55'", "a second-half try re-anchors")
check(RugbyClock.text(&rc, phase: "STATUS_SOMETHING_ELSE", eventMax: 3300, now: t0.addingTimeInterval(4700)) == "",
      "an unknown phase shows nothing (plain LIVE), never ESPN's stuck clock")
var rc2: RugbyClock? = nil
check(RugbyClock.text(&rc2, phase: "STATUS_SECOND_HALF", eventMax: 3000, now: t0) == "2nd half", "first sight in the second half: just the half")
var rc3: RugbyClock? = nil
_ = RugbyClock.text(&rc3, phase: "STATUS_HALFTIME", eventMax: 2350, now: t0)
check(RugbyClock.text(&rc3, phase: "STATUS_SECOND_HALF", eventMax: 2700, now: t0.addingTimeInterval(1200)) == "~45'",
      "a try already scored when the second half is first seen anchors to that try, not 40:00")

print(failures == 0 ? "\nAll island checks passed." : "\n\(failures) island check(s) failed.")
exit(failures == 0 ? 0 : 1)
