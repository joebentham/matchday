import Foundation

// Pure logic with no AppKit or SwiftUI, so it can be checked by `island/test/run.sh` without launching the app.

private let isoWithFraction: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return f
}()
private let isoPlain: ISO8601DateFormatter = {
    let f = ISO8601DateFormatter()
    f.formatOptions = [.withInternetDateTime]
    return f
}()

/// Reads a today.json `start`. Feed events carry milliseconds ("2026-11-29T16:30:00.000Z"); the editor's
/// manual events (darts, chess, snooker) don't ("2026-11-29T14:00:00Z"), and a formatter set up for one
/// rejects the other.
func parseISODate(_ s: String) -> Date? {
    isoWithFraction.date(from: s) ?? isoPlain.date(from: s)
}

/// A game's state only moves forward: pre, then in, then post.
func stateRank(_ state: String) -> Int { state == "post" ? 2 : state == "in" ? 1 : 0 }

/// On a reload of today.json, keep what the ESPN poll said about a game unless today.json has seen it further
/// along. The poll is usually fresher, but not after the Mac slept through the end of a game: the scoreboard has
/// moved on to the next day and no longer lists it, so only today.json knows it finished.
func keepsPolledState(_ polled: String, over published: String) -> Bool {
    stateRank(polled) >= stateRank(published)
}

/// Decodes a JSON array, skipping elements that don't decode, so one malformed event (say a manual event
/// missing a field) can't make the whole of today.json unreadable.
struct LossyList<T: Decodable>: Decodable {
    let items: [T]
    let skipped: Int

    private struct Skip: Decodable { init(from decoder: Decoder) throws {} }

    init(from decoder: Decoder) throws {
        var c = try decoder.unkeyedContainer()
        var items: [T] = [], skipped = 0
        while !c.isAtEnd {
            if let v = try? c.decode(T.self) {
                items.append(v)
            } else {
                // A failed decode doesn't move the container on; read the element as nothing to step past it.
                _ = try c.decode(Skip.self)
                skipped += 1
            }
        }
        self.items = items
        self.skipped = skipped
    }
}

/// ESPN's football clock is reliable, but its rugby clock sticks at "1'" all match. Its rugby feed does carry
/// the exact match time of every try, card and substitution, so anchor the clock to the newest event when it
/// appears (plus ~30 s for the feed's delay), tick from there, and snap again at the next event. Stoppages
/// make it run a little fast between events, so it is shown with "~". Before the first event seen since
/// launch there is nothing to anchor to, so show only the half. ESPN's own clock text is never shown.
struct RugbyClock: Equatable {
    /// Latest event time seen in the feed, in match seconds.
    var seenMax: Double
    var anchorSecs: Double?
    var anchorWall: Date?
    /// Last ESPN status name, e.g. STATUS_FIRST_HALF.
    var phase: String

    /// Feeds one poll of a live game into `clock` (nil the first time) and returns what to show:
    /// "~23'", "1st half", "Half-time", or "" for a phase this doesn't know (shown as plain LIVE).
    static func text(_ clock: inout RugbyClock?, phase name: String, eventMax: Double?, now: Date) -> String {
        let second = name.contains("SECOND_HALF"), half = name.contains("HALFTIME")
        guard second || half || name.contains("FIRST_HALF") else { return "" }
        let m = eventMax ?? 0
        var st = clock ?? RugbyClock(seenMax: m, anchorSecs: nil, anchorWall: nil, phase: name)
        if clock != nil {
            let fresh = m > st.seenMax
            if fresh {
                st.anchorSecs = m + 30
                st.anchorWall = now
            }
            // Saw the second half start: the clock restarts from 40:00. An anchor from the first half doesn't
            // count, even one past 40:00 (a penalty in first-half stoppage time), or the clock would run on
            // through the half-time break. Only an event in this same poll can already be into the second half.
            if second, !st.phase.contains("SECOND_HALF") {
                st.anchorSecs = fresh && m >= 2400 ? m + 30 : 2400
                st.anchorWall = now
            }
        }
        // Never move back: a feed that briefly lists fewer events would otherwise re-anchor to an old one.
        st.seenMax = max(st.seenMax, m)
        st.phase = name
        clock = st
        if half { return "Half-time" }
        guard let anchor = st.anchorSecs, let wall = st.anchorWall, !(second && anchor < 2400) else {
            return second ? "2nd half" : "1st half"
        }
        let minute = Int((anchor + now.timeIntervalSince(wall)) / 60)
        let cap = second ? 80 : 40
        return minute >= cap ? "~\(cap)+'" : "~\(minute)'"
    }
}
