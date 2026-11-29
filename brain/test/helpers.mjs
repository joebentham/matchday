// Shared bits for the tests: a small config that does not change when config.json does, and an ESPN event builder.
export const cfg = {
  windowDaysAhead: 7, windowDaysBack: 1,
  hideScoresFor: ['Arsenal'],
  tier1: [], tier2: [], candidateLeagues: [],
  services: {
    hulu: { name: 'Hulu Live', owned: true, url: 'https://hulu.test/' },
    peacock: { name: 'Peacock', owned: true, url: 'https://peacock.test/' },
    espn: { name: 'ESPN+', owned: true, url: 'https://espn.test/' },
    youtube: { name: 'YouTube', owned: true, free: true, url: 'https://youtube.test/' },
    willow: { name: 'Willow', owned: null, url: 'https://willow.test/' },
    msg: { name: 'MSG Networks', owned: false, url: 'https://msg.test/' },
    leaguepass: { name: 'NBA League Pass', owned: false, url: 'https://nba.test/' },
    fubo: { name: 'Fubo', owned: false, url: 'https://fubo.test/' },
  },
  channelToService: { 'ESPN+': 'espn', NBC: ['hulu', 'peacock'], ESPN: 'hulu', MSG: 'msg', 'ESPN Deportes': null, Fubo: 'fubo', Willow: 'willow' },
  leagueFallback: [
    { match: 'team:New York Knicks', services: ['msg'], note: 'Knicks on MSG' },
    { match: 'sport:cricket', services: ['willow'], note: 'Usually Willow' },
    { match: 'premier league', services: ['peacock', 'hulu'], note: 'Peacock or NBC' },
    { match: 'nba', services: ['leaguepass'], note: 'League Pass' },
  ],
  inMarketBlackout: { whenChannels: ['MSG'], dropServices: ['espn'], note: 'Blacked out here' },
};

// A minimal ESPN scoreboard/schedule event with the fields lib/normalize.mjs reads.
export function espnEvent({ id = '1', date = '2026-11-29T16:30Z', name = 'Manchester City at Arsenal', home = 'Arsenal', away = 'Manchester City',
  state = 'pre', homeScore, awayScore, broadcasts = [], league, seasonType, competitors, competitions } = {}) {
  const team = (displayName, homeAway, score) => ({ homeAway, ...(score !== undefined ? { score } : {}),
    team: { displayName, abbreviation: displayName.slice(0, 3).toUpperCase() } });
  return {
    id, date, name, ...(league ? { league } : {}), ...(seasonType ? { seasonType: { type: seasonType } } : {}),
    links: [{ rel: ['summary', 'desktop'], href: `https://espn.test/game/${id}` }],
    competitions: competitions ?? [{
      competitors: competitors ?? [team(home, 'home', homeScore), team(away, 'away', awayScore)],
      status: { type: { state, shortDetail: state === 'post' ? 'FT' : 'Sat 11:30 AM' } },
      venue: { fullName: 'Emirates Stadium' },
      broadcasts: broadcasts.map(n => ({ names: [n] })),
    }],
  };
}

// A board event as normalize() would make it, for tests that do not care about ESPN shapes.
export const boardEvent = (over = {}) => ({
  id: 'soccer-1', sport: 'soccer', league: 'Premier League', title: 'A v B', detail: null, home: 'A', away: 'B',
  homeAbbr: 'A', awayAbbr: 'B', feed: 'soccer/eng.1', start: '2026-11-29T16:30:00.000Z', state: 'pre', statusText: '',
  score: null, venue: null, links: null, preseason: false, tier: 'candidate', team: null, hideScore: false,
  watch: { channels: [], source: 'unknown', note: null, options: [] }, ...over,
});
