# brain

Builds the board's data from free feeds. `node brain/build.mjs` writes:

- `data/today.json`: what the board, the island, the widget and the morning brief read.
- `data/candidates.json`: games the daily editor may pick from (see `EDITOR.md`).
- `data/matchday.ics`: the calendar feed (Tier 1 plus the editor's picks).

## Layout

| File | Job |
| --- | --- |
| `build.mjs` | Command line entry. Reads `config.json` and `data/*.json`, runs the pipeline, writes the outputs, prints a summary. |
| `lib/pipeline.mjs` | `runBuild({ cfg, now, get, problems, data })`: the whole build with no file or network access of its own. |
| `lib/fetch.mjs` | `createFetcher()`: cached JSON `get(url)`; failures go to `problems` and resolve to `null`. |
| `lib/window.mjs` | The time window (`windowDaysBack` / `windowDaysAhead`) and the months/years to ask feeds for. |
| `lib/normalize.mjs` | ESPN event -> board event. |
| `lib/watch.mjs` | Where to watch: channels -> services, blackouts, league fallback rules. |
| `lib/board.mjs` | De-duplicates events by id (highest tier wins) and keeps every event found per Tier 1 team. |
| `lib/editorial.mjs` | Merges `manual.json` events and `picks.json` tiers and "why" lines. |
| `lib/next.mjs` | "My teams": each Tier 1 team's next game. |
| `lib/stories.mjs` | Cleans `stories.json`. |
| `lib/ics.mjs` | The calendar file. |
| `lib/sports.mjs` | Per-sport facts: emoji, label, how long an event runs. |
| `sources/*.mjs` | One module per kind of feed. |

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
| `get(url)` | Cached fetch of parsed JSON, `null` on failure (the failure is already recorded). |
| `base` | `https://site.api.espn.com/apis/site/v2/sports` |
| `now`, `months`, `years` | The build's clock, and the `YYYYMM` months / years the window touches. |
| `tier` | Team sources: 1 or 2. |
| `normalize(ev, { sport, league, tier, team, feed })` | ESPN event -> board event (or `null`). |
| `emit(e)` | Team sources: add to the board, and for Tier 1 also to that team's "next game" list. |
| `add(e)` | Add to the board only. Events outside the window are dropped here. |
| `soccerTeams` | League sources: `[{ tier, name }]` for every `soccerTeam` entry. |
| `cfg` | The parsed config. |

An unknown `kind` is reported in `problems` rather than silently skipped.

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

`today.json` itself is `{ generatedAt, brief, nextByTeam, stories, events, problems }`.
