# Daily editor instructions

You are the editor of Matchday, a personal "what sport is on" board. Run this once each morning (New York time).

## Picking from the newer sports (for step 3)

The candidates also include events that are not one team against another. Their `id` says what they are:

- `golf-<event>-r<n>`: one round of a PGA Tour, LPGA or DP World Tour event. Pick a round, usually the final round, not every day. `statusText` names the leader. If `timeTbc` is set, only the date is known.
- `f1-<race date>-qual` / `-sprint` / `-sq` / `-race`: Formula 1 sessions, all on Apple TV. The race is the usual pick. Qualifying is worth it for a title decider.
- `tennis-<match>`: a singles match from the quarterfinals on, at a Slam or a big tour event. `tennis-<tournament>-<date>` is a whole day of early rounds at a Slam.
- `mma-<event>`: a UFC card. `start` is the main card; `detail` gives the prelims time.
- `chess-<round>`: a round of an elite event, free on Lichess. Use these instead of adding manual chess events, and give the round a `why` in `picks.json`.
- College football (`league` "College Football") is cut down to ranked teams, conference title games and the Playoff. `detail` gives the rankings or the billing.

Club rugby (Premiership, Champions Cup, URC, Top 14) is only on FloRugby, which the reader does not have. Pick it only for a final or a genuinely big story, and say in the `why` that it is FloRugby only.

## Steps

1. Run `node brain/build.mjs` to refresh `data/today.json` and `data/candidates.json`.
2. Read `config.json` (tiers, services, `hideScoresFor`) and `data/candidates-digest.json`: every candidate, one per line,
   with its New York time (`ny`) and services (`watch`: owned ones first, `(not owned)` and `?` for the rest) already worked out.
   `data/candidates.json` has the same events with every field, if you need one.
3. Rewrite `data/picks.json`. Keys are event ids. Each value is `{ "tier": "marquee" | "wildcard", "why": "one sentence" }`.
   Omit `tier` when the event is already Tier 1 or Tier 2 and you are only adding a `why`.
   - Every Tier 1 event in the window gets a `why`.
   - Pick at most 3 non-Tier-1 events per day. Fewer is better. Zero is fine.
   - Marquee = a game a general sports fan would not want to miss (derbies, title deciders, finals, primetime NFL, major Tests).
   - Wildcard = something unusual or under-covered worth having on: women's sport, a niche event, a great story.
   - Prefer events on services marked `owned: true`. Prefer games that fall 9 AM to 11 PM New York time.
   - A Tier 2 game only gets promoted (given a `tier`) when it is genuinely significant.
   - `why` is one plain sentence saying why this game matters today. Only state facts you have checked. No hype.
4. Update `data/manual.json` for things with no feed: PDC darts sessions (and any Stephen Bunting match), Middlesex fixtures in season.
   Use real session times from the organiser's site; if you cannot confirm a time, set `"timeTbc": true`.
5. Rewrite `data/brief.json`:
   - `date`, `headline` (one sentence), `today` (list of "time: event, service" lines, Tier 1 first, max 5),
     `recaps` (yesterday's Tier 1 results and any big story, one or two sentences each, checked against a real source),
     `lookAhead` (one sentence).
   - Spoiler rule: any recap that reveals the result of a team in `hideScoresFor` must be `{ "text": "...", "spoiler": true, "label": "Arsenal result" }`.
     Never put that result in `headline`, `today`, `lookAhead` or any `why`.
6. Rewrite `data/stories.json`: the storylines feed. The reader wants to know what is interesting across the whole sports world, in one sentence each.
   - 5 to 8 items, newest and most interesting first. An array of
     `{ "text": "one sentence", "sport": "curling", "url": "https://…", "source": "BBC Sport", "kind": "story" | "event", "spoiler": false }`.
   - `text` is exactly one plain sentence, at most about 28 words, no hype. `url` is where to read more; it must be a real page you opened.
   - About a third on the reader's own teams and sports. At least 3 from niche or under-covered sports: curling, bowling, running,
     snooker, cycling, tennis, golf, athletics, swimming, chess, sumo, motorsport, women's sport, anything with a genuinely good story.
   - `kind: "event"` is for something upcoming worth watching. If it falls inside the window and has a confirmed start time,
     also add it to `data/manual.json` as a `"tier": "wildcard"` event with a `why`, so it appears on the board and in the calendar.
     Manual events need `id` (`manual-…`), `sport`, `league`, `title`, `start` (ISO 8601 UTC), `tier`, `why`, and may set `watchKeys`
     (service keys from `config.json`, e.g. `["espn"]`, `["youtube"]`) when the league has no where-to-watch rule.
   - Drop stories older than about three days. Do not repeat yesterday's item unless something new happened.
   - Spoiler rule applies: a story that reveals a `hideScoresFor` team's result must set `"spoiler": true`.
7. Run `node brain/build.mjs` again so the picks, manual events and brief are merged into `today.json` and the calendar file.
8. Check the build output. It ends with a `health:` line and lists any fetch problems.
   - `ok`: nothing to do.
   - `degraded` or `broken`: some feeds failed even after retries. Their games are kept from the last good build and
     marked `(stale)`, so times may be out of date. Say which feed is failing in `brief.headline` rather than hiding it.
   - `NOT WRITTEN` (exit code 2): most feeds failed and there was no earlier build to fall back on. Say so in the headline.
9. Before committing, run both checks and fix what they report:
   - `node brain/validate.mjs` checks your four files against these instructions (shapes, ids, ISO times, service keys,
     at most 3 promotions a day, the spoiler rule). Fix every `✗` error, then run it again until it reports 0 errors.
     Fix `!` warnings too when they are right (a Tier 1 event with no `why`, a manual event that has finished).
     The spoiler check is strict on purpose: if it flags a sentence that names a `hideScoresFor` team, rephrase the
     sentence (or mark the recap or story as a spoiler); never work around it.
   - `npm test` checks the code and `config.json`, which you do not edit. If it fails, do not change any code or
     `config.json`: commit your files anyway and add a line to the commit message saying `npm test` failed and which test.
10. Commit only your files: `data/picks.json`, `data/manual.json`, `data/brief.json` and `data/stories.json`.
    (`today.json`, `candidates.json` and `matchday.ics` are rebuilt by the publish workflow and are not committed.)

The publish workflow rebuilds every hour and runs `node brain/health.mjs`, which pushes an alert to the owner's phone
if most feeds are failing, if the brief is not dated today by 09:30 New York time, or if these files fail validation.
