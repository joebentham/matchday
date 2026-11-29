# brain

Builds the board's data from free feeds. `node brain/build.mjs` writes:

- `data/today.json`: what the board, the island, the widget and the morning brief read.
- `data/candidates.json`: games the daily editor may pick from (see `EDITOR.md`).
- `data/matchday.ics`: the calendar feed (Tier 1 plus the editor's picks).

It exits 0 when it wrote them (even if some feeds failed: see Reliability), and 2 when it wrote nothing because
most feeds failed and there was no previous build to fall back on.

Other commands (all from the repository root, no dependencies, Node 22 or later):

| Command | |
| --- | --- |
| `npm test` | The offline test suite (`brain/test/*.test.mjs`, `widget/test/*.test.mjs`). Runs in CI on every push. |
| `node brain/validate.mjs` | Checks the editor's files against `EDITOR.md`; exits 1 on errors. Run the build first to also check picks against the board. |
| `node brain/health.mjs [--notify] [--state file]` | Is anything seriously wrong? Exits 1 for a new problem; `--notify` pushes it to ntfy (`NTFY_TOPIC`). |
| `UPDATE_GOLDEN=1 npm test` | Rewrites `brain/test/fixtures/golden/` after an intended change to the output; review the diff. |

## Layout

| File | Job |
| --- | --- |
| `build.mjs` | Command line entry. Reads `config.json`, `data/*.json` and the previous build, runs the pipeline, writes the outputs atomically, prints a summary. |
| `lib/pipeline.mjs` | `runBuild({ cfg, now, get, problems, failures, stats, data, previous })`: the whole build with no file or network access of its own. Runs each config entry as a source and writes `health`. |
| `lib/fetch.mjs` | `createFetcher()`: cached JSON `get(url)` with a timeout, retries and a circuit breaker; failures go to `problems` (strings) and `failures` (structured) and resolve to `null`. |
| `lib/carry.mjs` | Last-good data: a failed source's events from the previous build, marked stale. |
| `lib/window.mjs` | The time window (`windowDaysBack` / `windowDaysAhead`) and the months/years to ask feeds for. |
| `lib/normalize.mjs` | ESPN event -> board event. |
| `lib/watch.mjs` | Where to watch: channels -> services, blackouts, league fallback rules. |
| `lib/board.mjs` | De-duplicates events by id (highest tier wins) and keeps every event found per Tier 1 team. |
| `lib/editorial.mjs` | Cleans and merges `manual.json` events and `picks.json` tiers and "why" lines (malformed entries are skipped with a problem). |
| `lib/next.mjs` | "My teams": each Tier 1 team's next game. |
| `lib/stories.mjs` | Cleans `stories.json`. |
| `lib/ics.mjs` | The calendar file. |
| `lib/sports.mjs` | Per-sport facts (how long an event runs). |
| `lib/validate.mjs`, `validate.mjs` | Checks the editor's files (library and command line). |
| `lib/health.mjs`, `health.mjs` | The health check and its ntfy alerts (library and command line). |
| `lib/files.mjs`, `lib/site.mjs` | Atomic writes and JSON reads; the published site's address. |
| `sources/*.mjs` | One module per kind of feed. |
| `test/` | `*.test.mjs` (Node's test runner), `helpers.mjs` (a small fixed config), `build-helpers.mjs` and `fixtures/` (the end-to-end build). |

## Sources

A source module exports `kind` and `async collect(entry, ctx)`, and is registered in `sources/index.mjs`:

- `teamSources` handle `config.json` `tier1` / `tier2` entries, chosen by the entry's `kind`
  (`soccerTeam`, `teamSchedule`, `cricket`, `rugby`, `manual`).
- `leagueSources` handle `candidateLeagues` entries, chosen by the entry's `kind` (default `scoreboard`):
  `scoreboard` (any ESPN league; optional `onlyListed`, `skipStages`), `collegeFootball`, `f1` (ESPN plus jolpica),
  `golf`, `tennis` (Slams plus an `include` regex), `mma` and `lichess` (chess broadcasts).
  Sports with no home and away side build their events with `eventOf` in `lib/normalize.mjs`: no score and no `feed`.

`ctx` gives a source everything it needs, so it never touches the network or the clock directly:

| Field | |
| --- | --- |
| `get(url)` | Cached fetch of parsed JSON, `null` on failure (the failure is already recorded, and marks this source as failed). |
| `base` | `https://site.api.espn.com/apis/site/v2/sports` |
| `now`, `months`, `years` | The build's clock, and the `YYYYMM` months / years the window touches. |
| `tier` | Team sources: 1 or 2. |
| `normalize(ev, { sport, league, tier, team, feed })` | ESPN event -> board event (or `null`). |
| `emit(e)` | Team sources: add to the board, and for Tier 1 also to that team's "next game" list. |
| `add(e)` | Add to the board only. Events outside the window are dropped here. |
| `soccerTeams` | League sources: `[{ tier, name }]` for every `soccerTeam` entry. |
| `cfg` | The parsed config. |

An unknown `kind` is reported in `problems` rather than silently skipped. A source that throws is reported in
`problems` and treated as failed; the other sources still run.

## Board event (an item of `today.json` `events`)

| Field | |
| --- | --- |
| `id` | `<sport>-<espn id>`, or `manual-…` for editor events. Stable across builds. |
| `sport` | `soccer`, `football`, `baseball`, `basketball`, `hockey`, `cricket`, `rugby`, `darts`, `golf`, `f1`, `tennis`, `mma`, `chess`, … |
| `league`, `title`, `detail` | `detail` is e.g. "1st ODI" for cricket, otherwise `null`. |
| `home`, `away`, `homeAbbr`, `awayAbbr` | Display names and abbreviations; `null` for golf, F1, tennis, UFC and chess events, whose `title` names the event and `statusText` carries the leader or result. |
| `feed` | ESPN scoreboard path the clients poll for live scores, e.g. `soccer/eng.1`, or `null`. |
| `start` | ISO 8601 UTC. With `timeTbc: true` only the date is reliable. |
| `state`, `statusText`, `score` | `pre` / `in` / `post`; feed status text; `{ home, away }` strings or `null` before the start. |
| `venue`, `links` | `links` is `{ gamecast, highlights }` taken from the listing, or `null`. |
| `preseason` | Preseason / spring training. |
| `tier` | `1`, `2`, `"marquee"` or `"wildcard"` (candidates never reach `today.json`). |
| `team` | The config team this event is for, or `null`. |
| `hideScore` | Never show this score or result (spoiler rule, `config.json` `hideScoresFor`). |
| `watch` | `{ channels, source: listing / league-default / editor / unknown, note, options: [{ key, name, owned, url, free? }] }`. |
| `why`, `pick` | From `picks.json`: one sentence, and the editor's tier when promoted. |
| `origin` | The source that produced it: `team/<label or name>` or `league/<league>`. Missing for editor events. |
| `stale`, `staleSince` | Only on events carried over from an earlier build because their source failed: `true`, and when that copy was fetched. |

`today.json` itself is `{ generatedAt, brief, nextByTeam, stories, events, problems, health }`. A `nextByTeam` entry
whose team's feed failed has `stale: true` and `staleSince` too.

### `health`

| Field | |
| --- | --- |
| `status` | `ok`, `degraded` (some sources failed) or `broken` (at least half failed). |
| `summary` | One line, e.g. "1 of 27 sources failed; 3 events carried over from 2026-11-29T03:07:00.000Z". |
| `sources` | How many sources fetch anything (entries of kind `manual` do not). |
| `failed` | `[{ source, since, requests, errors: [up to 3 "<url> -> <error>"], moreErrors? }]`. `since` carries over while it keeps failing. |
| `carried` | Events (board and candidates) carried over this build. |
| `previous` | `{ from: local / published / <dir>, generatedAt }` of the build used for carry-over, or `null`. |
| `fetch` | `{ requests, retried, failed, skipped }` from the fetcher. |
| `brief` | `{ date, ageDays }`: the editor's `brief.date` and how many New York days old it is. |
| `editor` | Problems reading the editor's files (also in `problems`); `node brain/validate.mjs` has the full check. |

## Reliability

- **Retries.** Each request has a 15 s timeout. Network errors, timeouts, HTTP 408, 429 and 5xx and bodies that are not
  JSON are retried, 3 attempts in all, with exponential backoff and jitter, honouring `Retry-After` (capped at 30 s).
  Other 4xx answers are final. Circuit breakers keep an outage to about a minute: after 3 failures in a row in one feed
  family (e.g. `…/sports/cricket`) the rest of that family is skipped this build, and after 4 in a row on one host
  spanning two or more families the whole host is. A broken cricket feed never takes the other sports with it.
- **Last-good data.** The build reads the previous `today.json` and `candidates.json`: `data/` if they are there, else
  the published copies (`lib/site.mjs`), as in GitHub Actions where `data/today.json` is not committed.
  `MATCHDAY_PREVIOUS` overrides this: `none`, a directory, or a base URL ending in `/`. When a source fails, its events
  from that build come back marked `stale`; a fresh copy of the same game from another feed always wins but keeps the
  failed team's tier. Carried events still have to be inside the window, and the editor's picks are applied afresh.
- **Never publish an empty board.** If most sources fail and there is no previous build, nothing is written (exit 2),
  so the publish workflow deploys nothing and the site keeps its last good data.
- **Atomic writes.** Outputs are written to a temporary file and renamed, so a client never reads half a file.
- **Noticing.** The publish workflow runs `brain/health.mjs --notify` after every build. Errors: the build wrote nothing
  or is over 2 hours old; most feeds failing; after 09:30 New York the brief is not dated today; the editor's files fail
  validation. Warning: one source failing for 6 hours or more. New problems go out as one ntfy push to `NTFY_TOPIC`
  (the topic that gets the morning brief), at most once per problem per New York day; what was sent is kept in the
  Actions cache (`.health/alerts.json`). The health step never stops the deploy; the run then goes red, once per
  problem per day, which also emails the owner. `.github/workflows/ci.yml` runs `npm test` and `node brain/validate.mjs`
  on every push and pull request.
