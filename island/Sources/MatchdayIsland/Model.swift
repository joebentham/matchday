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
