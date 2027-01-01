import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {describe, expect, it} from 'vitest';
import {
  THE_ODDS_API_PROVIDER_ID,
  filterFootballCompetitions,
  matchOddsEventToFixture,
  parseOddsApiEventsResponse,
  parseOddsApiOddsResponse,
  parseOddsApiScoresResponse,
  parseOddsApiSportsResponse,
  theOddsApiGet,
} from '../../workers/providers/theOddsApi';
import {
  runTheOddsApiOddsSync,
  runTheOddsApiScoresSync,
  runTheOddsApiSportsSync,
} from '../../workers/sync/footballSync';

function createD1(): {db: D1Database; raw: DatabaseSync} {
  const raw = new DatabaseSync(':memory:');
  for (const file of [
    '0001_initial_schema.sql',
    '0002_phase2_schema.sql',
    '0003_admin_control_centre.sql',
    '0004_sports_calibration_markets.sql',
  ]) {
    raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'workers/migrations', file), 'utf-8'));
  }
  raw.prepare(`UPDATE data_providers SET enabled = 1, free_tier_daily_limit = 16 WHERE id = ?`).run(
    THE_ODDS_API_PROVIDER_ID
  );

  const makeStmt = (query: string, boundArgs: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T = Record<string, unknown>>() {
      const row = raw.prepare(query).get(...(boundArgs as Array<string | number | null>));
      return (row ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      const rows = raw.prepare(query).all(...(boundArgs as Array<string | number | null>));
      return {results: rows as T[], success: true};
    },
    async run() {
      const info = raw.prepare(query).run(...(boundArgs as Array<string | number | null>));
      return {
        success: true,
        meta: {changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0)},
      };
    },
  });
  return {db: {prepare: (q: string) => makeStmt(q)}, raw};
}

describe('The Odds API v4 integration', () => {
  it('uses x-api-key header (never query string), allows only /v4/sports allowlisted paths, and tracks quota headers', async () => {
    const {db, raw} = createD1();
    const secret = 'odds-secret-do-not-leak-999';
    let capturedUrl = '';
    let capturedKey = '';

    const res = await theOddsApiGet(
      db,
      secret,
      '/v4/sports',
      {all: 'false'},
      {
        fetchFn: async (url, init) => {
          capturedUrl = String(url);
          capturedKey = new Headers(init?.headers).get('x-api-key') ?? '';
          return new Response(
            JSON.stringify([
              {key: 'soccer_epl', group: 'Soccer', title: 'EPL', description: 'English Premier League', active: true, has_outrights: false},
              {key: 'basketball_nba', group: 'Basketball', title: 'NBA', description: 'US Basketball', active: true, has_outrights: false},
            ]),
            {
              status: 200,
              headers: {
                'content-type': 'application/json',
                'x-requests-remaining': '492',
                'x-requests-used': '8',
                'x-requests-last': '1',
              },
            }
          );
        },
      }
    );

    expect(res.ok).toBe(true);
    expect(capturedUrl).toContain('https://api.the-odds-api.com/v4/sports');
    expect(capturedUrl).not.toContain(secret);
    expect(capturedUrl).not.toContain('apiKey=');
    expect(capturedKey).toBe(secret);
    expect(res.requestsRemaining).toBe(492);
    expect(res.requestsUsed).toBe(8);

    const parsed = parseOddsApiSportsResponse(res.data);
    const footballOnly = filterFootballCompetitions(parsed);
    expect(footballOnly).toHaveLength(1);
    expect(footballOnly[0].key).toBe('soccer_epl');

    // Disallowed path MUST be rejected before calling fetch
    const blocked = await theOddsApiGet(db, secret, '/v4/../../admin', {});
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('invalid-params');

    // /v4/sports discovery endpoint is quota-free metadata and MUST NOT increment daily odds request count
    const usageRow = raw.prepare(`SELECT requests_used FROM provider_usage_daily WHERE provider_id = ?`).get(THE_ODDS_API_PROVIDER_ID) as {requests_used: number} | undefined;
    expect(usageRow?.requests_used ?? 0).toBe(0);
  });

  it('safely matches unambiguous events, refuses ambiguous duplicates, and never overwrites valid odds with empty/invalid data', async () => {
    const candidates = [
      {id: 'fx-ars-liv', homeTeamName: 'Arsenal', awayTeamName: 'Liverpool', kickoffUtc: '2026-11-10T15:00:00Z'},
      {id: 'fx-dup-1', homeTeamName: 'United FC', awayTeamName: 'City FC', kickoffUtc: '2026-11-10T15:00:00Z'},
      {id: 'fx-dup-2', homeTeamName: 'United FC', awayTeamName: 'City FC', kickoffUtc: '2026-11-10T16:00:00Z'},
    ];

    expect(
      matchOddsEventToFixture(
        {homeTeam: 'Arsenal FC', awayTeam: 'Liverpool FC', kickoffUtc: '2026-11-10T15:30:00Z'},
        candidates
      )
    ).toBe('fx-ars-liv');

    // Ambiguous double-match returns null
    expect(
      matchOddsEventToFixture(
        {homeTeam: 'United FC', awayTeam: 'City FC', kickoffUtc: '2026-11-10T15:30:00Z'},
        candidates
      )
    ).toBeNull();

    // Outside ±4h window returns null
    expect(
      matchOddsEventToFixture(
        {homeTeam: 'Arsenal', awayTeam: 'Liverpool', kickoffUtc: '2026-11-12T15:00:00Z'},
        candidates
      )
    ).toBeNull();

    const {db, raw} = createD1();
    const now = new Date().toISOString();
    const kickoffIso = new Date(Date.now() + 2 * 86400_000).toISOString().replace(/\.\d{3}Z$/, 'Z');
    raw.prepare(`INSERT INTO competitions (id, name, country, code, season, active, updated_at) VALUES ('c1', 'EPL', 'England', 'EPL', '2026', 1, ?)`).run(now);
    raw.prepare(`INSERT INTO teams (id, competition_id, name, short_name, updated_at) VALUES ('t1', 'c1', 'Arsenal', 'ARS', ?), ('t2', 'c1', 'Liverpool', 'LIV', ?)`).run(now, now);
    raw.prepare(
      `INSERT INTO fixtures (
         id, competition_id, home_team_id, away_team_id, kickoff_utc, status,
         market_odds_home, market_odds_draw, market_odds_away, market_odds_over25,
         source_provider, updated_at
       ) VALUES ('fx-ars-liv', 'c1', 't1', 't2', ?, 'SCHEDULED', 2.1, 3.4, 3.5, 1.85, 'api-football', ?)`
    ).run(kickoffIso, now);

    // Sports discovery calls all=true and persists ALL sports (football + non-football, active + inactive) with 0 odds requests
    const sportsRes = await runTheOddsApiSportsSync(db, 'odds-key-123', {
      fetchFn: async (url) => {
        expect(String(url)).toContain('all=true');
        return new Response(
          JSON.stringify([
            {key: 'soccer_epl', group: 'Soccer', title: 'EPL', description: 'Premier League', active: true, has_outrights: false},
            {key: 'soccer_italy_serie_b', group: 'Soccer', title: 'Serie B', description: 'Off-season', active: false, has_outrights: false},
            {key: 'basketball_nba', group: 'Basketball', title: 'NBA', description: 'US Basketball', active: true, has_outrights: false},
          ]),
          {status: 200, headers: {'content-type': 'application/json'}}
        );
      },
    });
    expect(sportsRes.ok).toBe(true);
    expect(sportsRes.requestsMade).toBe(0);
    expect(sportsRes.recordsSaved).toBe(3);
    const nonFootball = raw.prepare(`SELECT enabled, is_football FROM provider_sports_catalog WHERE sport_key = 'basketball_nba'`).get() as {enabled: number; is_football: number};
    expect(nonFootball.is_football).toBe(0);
    expect(nonFootball.enabled).toBe(0);

    // Invalid/empty odds response MUST leave existing valid fixture odds intact
    const emptyOdds = await runTheOddsApiOddsSync(db, 'odds-key-123', ['soccer_epl'], {
      fetchFn: async () => new Response('[]', {status: 200, headers: {'content-type': 'application/json'}}),
    });
    expect(emptyOdds.ok).toBe(true);
    expect(emptyOdds.empty).toBe(true);
    const untouched = raw.prepare(`SELECT market_odds_home, market_odds_draw, market_odds_away FROM fixtures WHERE id = 'fx-ars-liv'`).get() as {
      market_odds_home: number;
      market_odds_draw: number;
      market_odds_away: number;
    };
    expect(untouched.market_odds_home).toBe(2.1);

    // Real odds snapshot updates bookmaker odds WITHOUT altering predictions
    const parsedOdds = parseOddsApiOddsResponse([
      {
        id: 'evt-1',
        sport_key: 'soccer_epl',
        home_team: 'Arsenal',
        away_team: 'Liverpool',
        commence_time: '2026-11-10T15:00:00Z',
        bookmakers: [
          {
            key: 'bet365',
            title: 'Bet365',
            last_update: '2026-11-09T12:00:00Z',
            markets: [
              {
                key: 'h2h',
                outcomes: [
                  {name: 'Arsenal', price: 1.95},
                  {name: 'Draw', price: 3.6},
                  {name: 'Liverpool', price: 3.8},
                ],
              },
              {
                key: 'totals',
                outcomes: [
                  {name: 'Over', point: 2.5, price: 1.8},
                  {name: 'Under', point: 2.5, price: 2.0},
                ],
              },
            ],
          },
        ],
      },
    ]);
    expect(parsedOdds).toHaveLength(2);

    const parsedEvents = parseOddsApiEventsResponse([
      {id: 'evt-1', sport_key: 'soccer_epl', home_team: 'Arsenal', away_team: 'Liverpool', commence_time: '2026-11-10T15:00:00Z'},
    ]);
    expect(parsedEvents).toHaveLength(1);

    const oddsSync = await runTheOddsApiOddsSync(db, 'odds-key-123', ['soccer_epl'], {
      fetchFn: async () =>
        new Response(
          JSON.stringify([
            {
              id: 'evt-1',
              sport_key: 'soccer_epl',
              home_team: 'Arsenal',
              away_team: 'Liverpool',
              commence_time: kickoffIso,
              bookmakers: [
                {
                  key: 'bet365',
                  title: 'Bet365',
                  last_update: '2026-11-09T12:00:00Z',
                  markets: [
                    {
                      key: 'h2h',
                      outcomes: [
                        {name: 'Arsenal', price: 1.95},
                        {name: 'Draw', price: 3.6},
                        {name: 'Liverpool', price: 3.8},
                      ],
                    },
                  ],
                },
              ],
            },
          ]),
          {status: 200, headers: {'content-type': 'application/json'}}
        ),
    });
    expect(oddsSync.ok).toBe(true);
    expect(oddsSync.oddsSynced).toBe(1);

    const updatedFx = raw.prepare(`SELECT market_odds_home, market_odds_over25 FROM fixtures WHERE id = 'fx-ars-liv'`).get() as {
      market_odds_home: number;
      market_odds_over25: number;
    };
    expect(updatedFx.market_odds_home).toBe(1.95);
    expect(updatedFx.market_odds_over25).toBe(1.85); // preserved because totals omitted!

    // Scores update cleanly
    const parsedScores = parseOddsApiScoresResponse([
      {
        id: 'evt-1',
        sport_key: 'soccer_epl',
        home_team: 'Arsenal',
        away_team: 'Liverpool',
        commence_time: '2026-11-10T15:00:00Z',
        completed: true,
        scores: [
          {name: 'Arsenal', score: '2'},
          {name: 'Liverpool', score: '1'},
        ],
      },
    ]);
    expect(parsedScores[0].homeScore).toBe(2);

    const scoreSync = await runTheOddsApiScoresSync(db, 'odds-key-123', ['soccer_epl'], {
      fetchFn: async () =>
        new Response(
          JSON.stringify([
            {
              id: 'evt-1',
              sport_key: 'soccer_epl',
              home_team: 'Arsenal',
              away_team: 'Liverpool',
              commence_time: kickoffIso,
              completed: true,
              scores: [
                {name: 'Arsenal', score: '2'},
                {name: 'Liverpool', score: '1'},
              ],
            },
          ]),
          {status: 200, headers: {'content-type': 'application/json'}}
        ),
    });
    expect(scoreSync.ok).toBe(true);
    const fxDone = raw.prepare(`SELECT status, home_score, away_score FROM fixtures WHERE id = 'fx-ars-liv'`).get() as {
      status: string;
      home_score: number;
      away_score: number;
    };
    expect(fxDone.status).toBe('FINISHED');
    expect(fxDone.home_score).toBe(2);
    expect(fxDone.away_score).toBe(1);
  });
});
