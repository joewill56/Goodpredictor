import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {describe, expect, it, vi} from 'vitest';
import {issueDeviceBoundSession} from '../../workers/adminRoutes';
import worker, {type Env} from '../../workers/index';
import {
  apiFootballGet,
  normalizeFixtureStatus,
  parseFixturesResponse,
  parseOddsResponse,
  parseStandingsResponse,
  reserveProviderQuota,
  sanitizeSecret,
} from '../../workers/providers/apiFootball';
import {
  generatePredictionsDetailed,
  generatePredictionsForScheduledFixtures,
  persistFixtures,
  persistOddsUpdates,
  persistStandingsBundle,
  runCompetitionsSync,
  runFixturesSyncByDate,
  runFixturesSyncByLeagueWindow,
  runFullSyncPipeline,
  runOddsSyncByDate,
  runStandingsSync,
  settleFinishedFixtures,
} from '../../workers/sync/footballSync';

function createInMemoryD1(): {db: D1Database; raw: DatabaseSync} {
  const raw = new DatabaseSync(':memory:');
  const s1 = fs.readFileSync(
    path.resolve(process.cwd(), 'workers/migrations/0001_initial_schema.sql'),
    'utf-8'
  );
  const s2 = fs.readFileSync(
    path.resolve(process.cwd(), 'workers/migrations/0002_phase2_schema.sql'),
    'utf-8'
  );
  const s3 = fs.readFileSync(
    path.resolve(process.cwd(), 'workers/migrations/0003_admin_control_centre.sql'),
    'utf-8'
  );
  const s4 = fs.readFileSync(
    path.resolve(process.cwd(), 'workers/migrations/0004_sports_calibration_markets.sql'),
    'utf-8'
  );
  raw.exec('PRAGMA foreign_keys = ON;');
  raw.exec(s1);
  raw.exec(s2);
  raw.exec(s3);
  raw.exec(s4);

  const makeStmt = (query: string, boundArgs: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T = Record<string, unknown>>() {
      const stmt = raw.prepare(query);
      const row = stmt.get(...(boundArgs as Array<string | number | null>));
      return (row ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      const stmt = raw.prepare(query);
      const rows = stmt.all(...(boundArgs as Array<string | number | null>));
      return {results: rows as T[], success: true};
    },
    async run() {
      const stmt = raw.prepare(query);
      const info = stmt.run(...(boundArgs as Array<string | number | null>));
      return {
        success: true,
        meta: {
          changes: Number(info.changes ?? 0),
          last_row_id: Number(info.lastInsertRowid ?? 0),
        },
      };
    },
  });

  const db: D1Database = {
    prepare(query: string) {
      return makeStmt(query);
    },
  };

  return {db, raw};
}

function enableProvider(raw: DatabaseSync, dailyLimit = 100): void {
  raw
    .prepare(
      `UPDATE data_providers SET enabled = 1, free_tier_daily_limit = ? WHERE id = 'api-football'`
    )
    .run(dailyLimit);
}

async function issueTrustedAdminTestToken(
  db: D1Database,
  raw: DatabaseSync,
  signingSecret: string,
  username = 'boss'
): Promise<string> {
  const existing = raw
    .prepare(`SELECT id FROM admin_credentials WHERE username = ?`)
    .get(username) as {id: string} | undefined;
  const adminId = existing?.id ?? crypto.randomUUID();
  if (!existing) {
    raw
      .prepare(
        `INSERT INTO admin_credentials (id, username, password_hash, password_salt, iterations, created_at, updated_at)
         VALUES (?, ?, 'test-hash', 'test-salt', 100000, datetime('now'), datetime('now'))`
      )
      .run(adminId, username);
  }
  const deviceId = crypto.randomUUID();
  raw
    .prepare(
      `INSERT INTO admin_devices (
         id, admin_id, label, credential_id, public_key_spki, algorithm, sign_count, status, registered_via, registered_at, last_active_at
       ) VALUES (?, ?, 'Test Trusted Device', ?, 'test-spki', -7, 0, 'ACTIVE', 'enrollment-code', datetime('now'), datetime('now'))`
    )
    .run(deviceId, adminId, `cred-${deviceId}`);
  const session = await issueDeviceBoundSession(db, signingSecret, {adminId, username, deviceId});
  return session.token;
}

const SAMPLE_STANDINGS_RESPONSE = {
  get: 'standings',
  errors: [],
  results: 1,
  response: [
    {
      league: {
        id: 39,
        name: 'Premier League',
        country: 'England',
        logo: 'https://media.api-sports.io/football/leagues/39.png',
        season: 2026,
        standings: [
          [
            {
              rank: 1,
              team: {
                id: 42,
                name: 'Arsenal',
                logo: 'https://media.api-sports.io/football/teams/42.png',
              },
              points: 35,
              form: 'WWWDW',
              all: {played: 15, win: 11, draw: 2, lose: 2, goals: {for: 32, against: 12}},
              home: {played: 8, goals: {for: 19, against: 5}},
              away: {played: 7, goals: {for: 13, against: 7}},
            },
            {
              rank: 2,
              team: {
                id: 40,
                name: 'Liverpool',
                logo: 'https://media.api-sports.io/football/teams/40.png',
              },
              points: 33,
              form: 'WDWWW',
              all: {played: 15, win: 10, draw: 3, lose: 2, goals: {for: 29, against: 14}},
              home: {played: 7, goals: {for: 16, against: 6}},
              away: {played: 8, goals: {for: 13, against: 8}},
            },
          ],
        ],
      },
    },
  ],
};

const SAMPLE_FIXTURES_RESPONSE = {
  get: 'fixtures',
  errors: [],
  results: 1,
  response: [
    {
      fixture: {
        id: 123456,
        date: '2026-12-30T15:00:00+00:00',
        venue: {name: 'Emirates Stadium'},
        status: {short: 'NS'},
      },
      league: {
        id: 39,
        name: 'Premier League',
        country: 'England',
        logo: 'https://media.api-sports.io/football/leagues/39.png',
        season: 2026,
        round: 'Regular Season - 16',
      },
      teams: {
        home: {id: 42, name: 'Arsenal', logo: 'https://media.api-sports.io/football/teams/42.png'},
        away: {id: 40, name: 'Liverpool', logo: 'https://media.api-sports.io/football/teams/40.png'},
      },
      goals: {home: null, away: null},
    },
    // Malformed item without fixture id should be skipped safely
    {
      fixture: {date: 'not-a-date'},
      league: {id: 39},
    },
  ],
};

const SAMPLE_ODDS_RESPONSE = {
  get: 'odds',
  errors: [],
  results: 1,
  response: [
    {
      fixture: {id: 123456},
      update: '2026-12-29T10:00:00+00:00',
      bookmakers: [
        {
          id: 8,
          name: 'Bet365',
          bets: [
            {
              id: 1,
              name: 'Match Winner',
              values: [
                {value: 'Home', odd: '2.05', suspended: false},
                {value: 'Draw', odd: '3.50', suspended: false},
                {value: 'Away', odd: '3.60', suspended: false},
              ],
            },
            {
              id: 5,
              name: 'Goals Over/Under',
              values: [
                {value: 'Over', odd: '1.85', handicap: '2.5', suspended: false},
                {value: 'Under', odd: '1.95', handicap: '2.5', suspended: false},
              ],
            },
            {
              id: 8,
              name: 'Both Teams Score',
              values: [
                {value: 'Yes', odd: '1.72', suspended: false},
                {value: 'No', odd: '2.10', suspended: false},
              ],
            },
          ],
        },
      ],
    },
  ],
};

describe('API-Football Provider Adapter & Sync Pipeline', () => {
  it('no-ops cleanly with zero outbound calls when key is missing or provider is disabled', async () => {
    const {db, raw} = createInMemoryD1();
    const fetchSpy = vi.fn();

    // Default migration seed keeps api-football disabled
    const disabledRes = await apiFootballGet(db, 'test-secret-key', '/fixtures', {date: '2026-12-30'}, {fetchFn: fetchSpy});
    expect(disabledRes.ok).toBe(false);
    expect(disabledRes.errorCode).toBe('provider-disabled');
    expect(fetchSpy).not.toHaveBeenCalled();

    enableProvider(raw, 10);
    const missingKeyRes = await apiFootballGet(db, '   ', '/fixtures', {date: '2026-12-30'}, {fetchFn: fetchSpy});
    expect(missingKeyRes.ok).toBe(false);
    expect(missingKeyRes.errorCode).toBe('missing-api-key');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('sends x-apisports-key header strictly server-side and never puts key in URL', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 10);
    const secretKey = 'super-secret-apifb-key';
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({get: 'fixtures', errors: [], results: 0, response: []}), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-requests-limit': '100',
          'x-ratelimit-requests-remaining': '99',
        },
      })
    );

    const res = await apiFootballGet(
      db,
      secretKey,
      '/fixtures',
      {date: '2026-12-30'},
      {fetchFn: fetchSpy, now: new Date('2026-12-29T12:00:00Z')}
    );

    expect(res.ok).toBe(true);
    expect(res.rateLimitDaily).toBe(100);
    expect(res.rateLimitRemaining).toBe(99);
    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(String(calledUrl)).toBe('https://v3.football.api-sports.io/fixtures?date=2026-12-30');
    expect(String(calledUrl)).not.toContain(secretKey);
    expect((init?.headers as Record<string, string>)['x-apisports-key']).toBe(secretKey);
  });

  it('enforces atomic daily request limits via provider_usage_daily', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 2);

    const r1 = await reserveProviderQuota(db, '2026-12-29', 2, '/fixtures');
    const r2 = await reserveProviderQuota(db, '2026-12-29', 2, '/odds');
    const r3 = await reserveProviderQuota(db, '2026-12-29', 2, '/standings');

    expect(r1.allowed).toBe(true);
    expect(r1.requestsUsed).toBe(1);
    expect(r2.allowed).toBe(true);
    expect(r2.requestsUsed).toBe(2);
    expect(r3.allowed).toBe(false);
    expect(r3.requestsUsed).toBe(2);

    const fetchSpy = vi.fn();
    const blocked = await apiFootballGet(
      db,
      'demo-key-12345',
      '/fixtures',
      {date: '2026-12-30'},
      {fetchFn: fetchSpy, now: new Date('2026-12-29T12:00:00Z')}
    );
    expect(blocked.ok).toBe(false);
    expect(blocked.errorCode).toBe('quota-exhausted');
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('classifies daily vs per-minute rate limits, persists cooldowns, handles 401/403/plan/empty/invalid JSON, and redacts secrets', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 20);
    const key = 'leak-test-key-9999';
    const baseNow = new Date('2026-12-29T12:00:00Z');

    // HTTP 200 with logical daily limit error echoing the key
    const dailyFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: {requests: `You have reached the request limit for the day for key ${key}`},
          response: [],
        }),
        {status: 200, headers: {'content-type': 'application/json'}}
      )
    );
    const dailyRes = await apiFootballGet(
      db,
      key,
      '/fixtures',
      {date: '2026-12-30'},
      {fetchFn: dailyFetch, now: baseNow}
    );
    expect(dailyRes.ok).toBe(false);
    expect(dailyRes.errorCode).toBe('rate-limited-daily');
    expect(dailyRes.rateLimitType).toBe('daily');
    expect(dailyRes.retryAfterUtc).toBe('2026-12-30T00:05:00.000Z');
    expect(dailyRes.errorMessage).not.toContain(key);
    expect(dailyRes.errorMessage).toContain('[REDACTED]');

    // Subsequent call during active cooldown MUST NOT call fetch or burn quota
    const blockedSpy = vi.fn();
    const cooldownRes = await apiFootballGet(
      db,
      key,
      '/odds',
      {date: '2026-12-30'},
      {fetchFn: blockedSpy, now: new Date('2026-12-29T12:01:00Z')}
    );
    expect(cooldownRes.ok).toBe(false);
    expect(cooldownRes.errorCode).toBe('provider-cooldown');
    expect(blockedSpy).not.toHaveBeenCalled();

    // Clear cooldown and test per-minute rateLimit error (HTTP 200 JSON)
    raw.prepare(`UPDATE data_providers SET last_status = NULL WHERE id = 'api-football'`).run();
    const minuteFetch = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          errors: {rateLimit: 'Too many requests. Your rate limit per minute has been reached.'},
          response: [],
        }),
        {status: 200, headers: {'content-type': 'application/json'}}
      )
    );
    const minRes = await apiFootballGet(
      db,
      key,
      '/fixtures',
      {date: '2026-12-30'},
      {fetchFn: minuteFetch, now: baseNow}
    );
    expect(minRes.ok).toBe(false);
    expect(minRes.errorCode).toBe('rate-limited-minute');
    expect(minRes.rateLimitType).toBe('minute');
    expect(minRes.retryAfterUtc).toBe('2026-12-29T12:01:05.000Z');

    // Clear cooldown and test HTTP 429, 401, plan-restricted, invalid JSON, empty 200, timeout
    raw.prepare(`UPDATE data_providers SET last_status = NULL WHERE id = 'api-football'`).run();
    const r429Fetch = vi.fn().mockResolvedValue(
      new Response('Too many requests', {
        status: 429,
        headers: {'x-ratelimit-requests-remaining': '50', 'retry-after': '45'},
      })
    );
    const r429 = await apiFootballGet(db, key, '/odds', {date: '2026-12-30'}, {fetchFn: r429Fetch, now: baseNow});
    expect(r429.ok).toBe(false);
    expect(r429.errorCode).toBe('rate-limited-minute');
    expect(r429.statusCode).toBe(429);

    raw.prepare(`UPDATE data_providers SET last_status = NULL WHERE id = 'api-football'`).run();
    const r401Fetch = vi.fn().mockResolvedValue(new Response('Unauthorized', {status: 401}));
    const r401 = await apiFootballGet(db, key, '/leagues', {id: 39}, {fetchFn: r401Fetch, now: baseNow});
    expect(r401.ok).toBe(false);
    expect(r401.errorCode).toBe('auth-error');

    const planFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({errors: {plan: 'Free plans do not have access to this season.'}, response: []}), {
        status: 200,
        headers: {'content-type': 'application/json'},
      })
    );
    const planRes = await apiFootballGet(db, key, '/standings', {league: 39, season: 2020}, {fetchFn: planFetch, now: baseNow});
    expect(planRes.ok).toBe(false);
    expect(planRes.errorCode).toBe('plan-restricted');

    const badJsonFetch = vi.fn().mockResolvedValue(new Response('not-json', {status: 200}));
    const badJson = await apiFootballGet(db, key, '/teams', {league: 39, season: 2026}, {fetchFn: badJsonFetch, now: baseNow});
    expect(badJson.ok).toBe(false);
    expect(badJson.errorCode).toBe('invalid-response');

    const emptyFetch = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({errors: [], results: 0, response: []}), {
        status: 200,
        headers: {'content-type': 'application/json'},
      })
    );
    const emptyRes = await apiFootballGet(db, key, '/fixtures', {date: '2026-12-30'}, {fetchFn: emptyFetch, now: baseNow});
    expect(emptyRes.ok).toBe(true);
    expect(emptyRes.empty).toBe(true);

    // Timeout abort
    const abortFetch = vi.fn().mockRejectedValue(Object.assign(new Error('Aborted'), {name: 'AbortError'}));
    const timeoutRes = await apiFootballGet(db, key, '/standings', {league: 39, season: 2026}, {fetchFn: abortFetch});
    expect(timeoutRes.ok).toBe(false);
    expect(timeoutRes.errorCode).toBe('timeout');
    expect(sanitizeSecret(`bad ${key}`, key)).toBe('bad [REDACTED]');
  });

  it('normalizes statuses, standings, fixtures, and odds (including Over 2.5 formats)', () => {
    expect(normalizeFixtureStatus('NS')).toBe('SCHEDULED');
    expect(normalizeFixtureStatus('2H')).toBe('LIVE');
    expect(normalizeFixtureStatus('FT')).toBe('FINISHED');
    expect(normalizeFixtureStatus('PST')).toBe('POSTPONED');
    expect(normalizeFixtureStatus('CANC')).toBe('CANCELLED');

    const standings = parseStandingsResponse(SAMPLE_STANDINGS_RESPONSE.response);
    expect(standings).toHaveLength(1);
    expect(standings[0].teams).toHaveLength(2);
    expect(standings[0].teams[0].won).toBe(11);
    expect(standings[0].teams[0].recentForm).toBe('WWWDW');

    const fixtures = parseFixturesResponse(SAMPLE_FIXTURES_RESPONSE.response);
    expect(fixtures).toHaveLength(1); // malformed fixture safely skipped
    expect(fixtures[0].venue).toBe('Emirates Stadium');
    expect(fixtures[0].matchday).toBe(16);

    const odds = parseOddsResponse(SAMPLE_ODDS_RESPONSE.response, '2026-12-29T10:00:00.000Z');
    expect(odds).toHaveLength(1);
    expect(odds[0]).toMatchObject({
      fixtureExternalId: '123456',
      home: 2.05,
      draw: 3.5,
      away: 3.6,
      over25: 1.85,
      bttsYes: 1.72,
    });
  });

  it('syncs idempotently, preserves missing fields, generates deterministic predictions, and protects settled snapshots', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 50);

    const standingsBundles = parseStandingsResponse(SAMPLE_STANDINGS_RESPONSE.response);
    await persistStandingsBundle(db, standingsBundles[0]);
    await persistStandingsBundle(db, standingsBundles[0]); // duplicate run

    expect(raw.prepare(`SELECT COUNT(*) AS c FROM competitions`).get()?.c).toBe(1);
    expect(raw.prepare(`SELECT COUNT(*) AS c FROM teams`).get()?.c).toBe(2);

    const fixtures = parseFixturesResponse(SAMPLE_FIXTURES_RESPONSE.response);
    await persistFixtures(db, fixtures);
    // Re-sync with missing venue must NOT erase existing venue
    await persistFixtures(db, [{...fixtures[0], venue: null}]);

    expect(raw.prepare(`SELECT COUNT(*) AS c FROM fixtures`).get()?.c).toBe(1);
    expect(raw.prepare(`SELECT venue FROM fixtures WHERE external_id = '123456'`).get()?.venue).toBe(
      'Emirates Stadium'
    );

    const odds = parseOddsResponse(SAMPLE_ODDS_RESPONSE.response, '2026-12-29T10:00:00.000Z');
    const updated1 = await persistOddsUpdates(db, odds, 60, new Date('2026-12-29T12:00:00Z'));
    expect(updated1).toBe(1);
    // Within cooldown window -> skipped
    const updated2 = await persistOddsUpdates(db, odds, 60, new Date('2026-12-29T10:30:00Z'));
    expect(updated2).toBe(0);

    const genCount = await generatePredictionsForScheduledFixtures(db);
    expect(genCount).toBe(1);
    const predBefore = raw
      .prepare(`SELECT prob_home, confidence_level, primary_code, selections_json, confidence_provisional FROM predictions`)
      .get() as Record<string, unknown>;
    expect(['LOW', 'MODERATE', 'STRONG']).toContain(predBefore.confidence_level);
    expect(['1', 'X', '2']).toContain(predBefore.primary_code);
    expect(predBefore.confidence_provisional).toBe(1);
    expect(JSON.parse(String(predBefore.selections_json)).result1X2.code).toBe(predBefore.primary_code);

    // Repeat prediction generation stays single row
    await generatePredictionsForScheduledFixtures(db);
    expect(raw.prepare(`SELECT COUNT(*) AS c FROM predictions`).get()?.c).toBe(1);

    // Match finishes -> snapshot frozen & never downgraded back to SCHEDULED
    await persistFixtures(db, [{...fixtures[0], status: 'FINISHED', homeScore: 2, awayScore: 1}]);
    await persistFixtures(db, [{...fixtures[0], status: 'SCHEDULED', homeScore: null, awayScore: null}]);
    const fxRow = raw.prepare(`SELECT status, home_score, away_score FROM fixtures`).get() as Record<string, unknown>;
    expect(fxRow).toEqual({status: 'FINISHED', home_score: 2, away_score: 1});

    // Mutate team ratings and re-run generator: FINISHED prediction MUST stay intact
    raw.prepare(`UPDATE teams SET elo_rating = 1900 WHERE external_id = '42'`).run();
    const afterFinishGen = await generatePredictionsForScheduledFixtures(db);
    expect(afterFinishGen).toBe(0);
    const predAfter = raw.prepare(`SELECT prob_home FROM predictions`).get() as Record<string, unknown>;
    expect(predAfter.prob_home).toBe(predBefore.prob_home);

    // Settle evaluates once & updates Elo exactly once
    const settled1 = await settleFinishedFixtures(db);
    expect(settled1).toBe(1);
    const eloAfter1 = raw.prepare(`SELECT elo_rating FROM teams WHERE external_id = '42'`).get()?.elo_rating;
    const settled2 = await settleFinishedFixtures(db);
    expect(settled2).toBe(0);
    const eloAfter2 = raw.prepare(`SELECT elo_rating FROM teams WHERE external_id = '42'`).get()?.elo_rating;
    expect(eloAfter2).toBe(eloAfter1);
    expect(raw.prepare(`SELECT COUNT(*) AS c FROM prediction_evaluations`).get()?.c).toBe(1);
  });

  it('serves real data endpoints, protects admin sync routes, and executes Cron sync cleanly', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 20);
    const signingSecret = 'unit-test-signing-secret-123456';
    const apiKey = 'unit-test-apifb-secret-654321';

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/standings')) {
        return new Response(JSON.stringify(SAMPLE_STANDINGS_RESPONSE), {
          status: 200,
          headers: {'content-type': 'application/json'},
        });
      }
      if (urlStr.includes('/odds')) {
        return new Response(JSON.stringify(SAMPLE_ODDS_RESPONSE), {
          status: 200,
          headers: {'content-type': 'application/json'},
        });
      }
      return new Response(JSON.stringify(SAMPLE_FIXTURES_RESPONSE), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    });

    const origFetch = globalThis.fetch;
    globalThis.fetch = mockFetch as unknown as typeof fetch;

    try {
      const env: Env = {
        DB: db,
        ASSETS: {fetch: async () => new Response('SPA', {status: 200})} as Fetcher,
        DATA_PROVIDER_API_KEY: apiKey,
        TOKEN_SIGNING_SECRET: signingSecret,
      };

      // Admin route rejects unauthenticated access
      const unauth = await worker.fetch(new Request('https://example.com/api/admin/providers'), env);
      expect(unauth.status).toBe(401);

      const token = await issueTrustedAdminTestToken(db, raw, signingSecret);

      // Admin providers route returns boolean only — never secret value
      const provRes = await worker.fetch(
        new Request('https://example.com/api/admin/providers', {
          headers: {authorization: `Bearer ${token}`},
        }),
        env
      );
      expect(provRes.status).toBe(200);
      const provText = await provRes.text();
      expect(provText).not.toContain(apiKey);
      expect(JSON.parse(provText).apiKeyConfigured).toBe(true);

      // Run sync helpers directly with mocked fetch
      const sRes = await runStandingsSync(db, apiKey, [{leagueId: 39, season: 2026}], {fetchFn: mockFetch});
      expect(sRes.ok).toBe(true);
      const fRes = await runFixturesSyncByDate(db, apiKey, '2026-12-30', new Set(['39']), {fetchFn: mockFetch});
      expect(fRes.ok).toBe(true);
      const oRes = await runOddsSyncByDate(db, apiKey, '2026-12-30', {fetchFn: mockFetch});
      expect(oRes.ok).toBe(true);

      // Trigger Cron 0 5 * * *
      await worker.scheduled({cron: '0 5 * * *', scheduledTime: Date.parse('2026-12-30T05:00:00Z')}, env);

      // Public read endpoints return synchronized D1 data
      for (const pathName of ['/api/competitions', '/api/teams', '/api/standings', '/api/fixtures', '/api/results']) {
        const res = await worker.fetch(new Request(`https://example.com${pathName}`), env);
        expect(res.status).toBe(200);
        const body = await res.text();
        expect(body).not.toContain(apiKey);
      }

      const fxBody = (await (
        await worker.fetch(new Request('https://example.com/api/fixtures?status=SCHEDULED'), env)
      ).json()) as {fixtures: Array<Record<string, unknown>>};
      expect(fxBody.fixtures).toHaveLength(1);
      expect(fxBody.fixtures[0].home_team).toBe('Arsenal');
      expect(fxBody.fixtures[0].venue).toBe('Emirates Stadium');
      expect(fxBody.fixtures[0].market_odds_over25).toBe(1.85);
    } finally {
      globalThis.fetch = origFetch;
    }
  });

  it('skips prediction generation for teams with zero match history', async () => {
    const {db} = createInMemoryD1();
    const fixtures = parseFixturesResponse(SAMPLE_FIXTURES_RESPONSE.response);
    await persistFixtures(db, fixtures);

    const res = await generatePredictionsDetailed(db);
    expect(res.predictionsGenerated).toBe(0);
    expect(res.skippedInsufficientData).toBe(1);
  });

  it('supports multi-origin CORS, /api/health D1 ping, admin auth hardening, no-store headers, and 429 sync status', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 10);
    const signingSecret = 'cors-auth-test-signing-secret-123';
    const env: Env = {
      DB: db,
      ASSETS: {fetch: async () => new Response('SPA', {status: 200})} as Fetcher,
      DATA_PROVIDER_API_KEY: 'dummy-api-key-value',
      TOKEN_SIGNING_SECRET: signingSecret,
      ADMIN_BOOTSTRAP_SECRET: 'boot-secret-xyz',
      ALLOWED_ORIGIN: 'https://goodpredictor.pages.dev,https://goodpredictor.com',
    };

    // Allowed origin receives CORS headers on OPTIONS preflight
    const preflight = await worker.fetch(
      new Request('https://goodpredictor-api.pajoeit-convert.workers.dev/api/admin/login', {
        method: 'OPTIONS',
        headers: {origin: 'https://goodpredictor.pages.dev'},
      }),
      env
    );
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('https://goodpredictor.pages.dev');
    expect(preflight.headers.get('vary')).toBe('Origin');

    // Disallowed origin MUST NOT be echoed
    const badOrigin = await worker.fetch(
      new Request('https://goodpredictor-api.pajoeit-convert.workers.dev/api/health', {
        headers: {origin: 'https://evil.example.com'},
      }),
      env
    );
    expect(badOrigin.status).toBe(200);
    expect(badOrigin.headers.get('access-control-allow-origin')).toBeNull();

    // Health check verifies D1
    const health = (await badOrigin.json()) as {status: string; dbOk: boolean; timestamp: string};
    expect(health.status).toBe('ok');
    expect(health.dbOk).toBe(true);
    expect(health.timestamp).toBeTruthy();

    // Bootstrap & login flow (including wrong password and malformed JSON)
    const bootRes = await worker.fetch(
      new Request('https://worker.test/api/admin/bootstrap', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({
          username: 'boss',
          password: 'strong-password-123',
          bootstrapSecret: 'boot-secret-xyz',
        }),
      }),
      env
    );
    expect(bootRes.status).toBe(201);
    expect(bootRes.headers.get('cache-control')).toBe('no-store');

    const badJsonLogin = await worker.fetch(
      new Request('https://worker.test/api/admin/login', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: '{broken-json',
      }),
      env
    );
    expect(badJsonLogin.status).toBe(400);

    const wrongPw = await worker.fetch(
      new Request('https://worker.test/api/admin/login', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({username: 'boss', password: 'wrong-password'}),
      }),
      env
    );
    expect(wrongPw.status).toBe(401);

    const loginOk = await worker.fetch(
      new Request('https://worker.test/api/admin/login', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://goodpredictor.pages.dev',
        },
        body: JSON.stringify({username: 'boss', password: 'strong-password-123'}),
      }),
      env
    );
    expect(loginOk.status).toBe(200);
    expect(loginOk.headers.get('access-control-allow-origin')).toBe('https://goodpredictor.pages.dev');
    expect(loginOk.headers.get('cache-control')).toBe('no-store');
    const loginPayload = (await loginOk.json()) as {
      requiresDeviceEnrollment?: boolean;
      enrollmentToken?: string;
      token?: string;
    };
    // Because zero devices are enrolled yet, password login MUST NOT issue a full admin token!
    expect(loginPayload.requiresDeviceEnrollment).toBe(true);
    expect(loginPayload.token).toBeUndefined();
    expect(loginPayload.enrollmentToken).toBeTruthy();

    // Restricted enrollment-only token MUST be rejected on normal admin endpoints
    const scopedDenied = await worker.fetch(
      new Request('https://worker.test/api/admin/me', {
        headers: {authorization: `Bearer ${loginPayload.enrollmentToken}`},
      }),
      env
    );
    expect(scopedDenied.status).toBe(401);

    // Issue a real device-bound trusted session for the rest of the checks
    const token = await issueTrustedAdminTestToken(db, raw, signingSecret, 'boss');

    // Malformed bearer token MUST return 401 (never 500)
    const malformed = await worker.fetch(
      new Request('https://worker.test/api/admin/me', {
        headers: {authorization: 'Bearer %%%not-base64%%%.sig'},
      }),
      env
    );
    expect(malformed.status).toBe(401);

    // Valid token works on /api/admin/me and /api/admin/overview with DB counts
    const me = await worker.fetch(
      new Request('https://worker.test/api/admin/me', {
        headers: {authorization: `Bearer ${token}`},
      }),
      env
    );
    expect(me.status).toBe(200);
    expect((await me.json()) as {authenticated: boolean; username: string}).toMatchObject({
      authenticated: true,
      username: 'boss',
    });

    const overview = (await (
      await worker.fetch(
        new Request('https://worker.test/api/admin/overview', {
          headers: {authorization: `Bearer ${token}`},
        }),
        env
      )
    ).json()) as {counts: Record<string, number>};
    expect(overview.counts).toMatchObject({
      competitions: 0,
      teams: 0,
      fixtures: 0,
      predictions: 0,
      evaluations: 0,
      results: 0,
    });

    // Fixture sync with zero active comps and no leagueIds returns 400 (never floods D1)
    const unboundedFx = await worker.fetch(
      new Request('https://worker.test/api/admin/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({action: 'fixtures', date: '2026-12-30'}),
      }),
      env
    );
    expect(unboundedFx.status).toBe(400);

    // Active cooldown causes POST /api/admin/sync to return 429 cleanly
    const futureRetry = new Date(Date.now() + 120_000).toISOString();
    raw
      .prepare(`UPDATE data_providers SET last_status = ? WHERE id = 'api-football'`)
      .run(`cooldown:minute|${futureRetry}|Per-minute rate limit`);

    const sync429 = await worker.fetch(
      new Request('https://worker.test/api/admin/sync', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({action: 'competitions', leagueIds: [39]}),
      }),
      env
    );
    expect(sync429.status).toBe(429);

    const providersAfter = (await (
      await worker.fetch(
        new Request('https://worker.test/api/admin/providers', {
          headers: {authorization: `Bearer ${token}`},
        }),
        env
      )
    ).json()) as {apiFootballStatus: {rateLimited: boolean; rateLimitType: string; retryAfterUtc: string}};
    expect(providersAfter.apiFootballStatus.rateLimited).toBe(true);
    expect(providersAfter.apiFootballStatus.rateLimitType).toBe('minute');
    expect(providersAfter.apiFootballStatus.retryAfterUtc).toBe(futureRetry);
  });

  it('persists proactive 65s cooldown when x-ratelimit-remaining hits 0', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 100);
    const now = new Date('2026-12-29T12:00:00Z');
    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({get: 'leagues', errors: [], results: 0, response: []}), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'x-ratelimit-limit': '10',
          'x-ratelimit-remaining': '0',
          'x-ratelimit-requests-limit': '100',
          'x-ratelimit-requests-remaining': '95',
        },
      })
    );

    const res = await apiFootballGet(db, 'test-key-1234', '/leagues', {id: 39}, {fetchFn: fetchSpy, now});
    expect(res.ok).toBe(true);
    expect(res.rateLimitMinuteRemaining).toBe(0);
    expect(res.rateLimitMinuteLimit).toBe(10);

    // Next call inside 65s window must be blocked locally without fetch
    const blockedSpy = vi.fn();
    const next = await apiFootballGet(
      db,
      'test-key-1234',
      '/standings',
      {league: 39, season: 2024},
      {fetchFn: blockedSpy, now: new Date('2026-12-29T12:00:20Z')}
    );
    expect(next.ok).toBe(false);
    expect(next.errorCode).toBe('provider-cooldown');
    expect(next.rateLimitType).toBe('minute');
    expect(blockedSpy).not.toHaveBeenCalled();
  });

  it('captures availableSeasons without forcing current=true and syncs 7-day league fixtures window', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 50);
    const calledUrls: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      calledUrls.push(urlStr);
      if (urlStr.includes('/leagues')) {
        return new Response(
          JSON.stringify({
            get: 'leagues',
            errors: [],
            results: 1,
            response: [
              {
                league: {id: 39, name: 'Premier League', logo: 'https://example.com/pl.png'},
                country: {name: 'England'},
                seasons: [
                  {year: 2023, current: false},
                  {year: 2024, current: false},
                  {year: 2025, current: true},
                ],
              },
            ],
          }),
          {status: 200, headers: {'content-type': 'application/json'}}
        );
      }
      return new Response(JSON.stringify(SAMPLE_FIXTURES_RESPONSE), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    });

    const compRes = await runCompetitionsSync(db, 'apifb-key-1234', [39], {fetchFn: mockFetch});
    expect(compRes.ok).toBe(true);
    expect(compRes.competitionsSynced).toBe(1);
    expect(compRes.requestsMade).toBe(1);
    expect(calledUrls[0]).toBe('https://v3.football.api-sports.io/leagues?id=39');
    expect(calledUrls[0]).not.toContain('current=true');
    expect(compRes.details?.[0]).toContain('2025');
    expect(compRes.details?.[0]).toContain('2024');
    expect(compRes.details?.[0]).toContain('2023');

    const storedSeason = raw
      .prepare(`SELECT season FROM competitions WHERE external_provider = 'api-football' AND external_id = '39'`)
      .get()?.season;
    expect(storedSeason).toBe('2025');

    const fxRes = await runFixturesSyncByLeagueWindow(
      db,
      'apifb-key-1234',
      [{leagueId: 39, season: 2025}],
      '2026-12-28',
      {fetchFn: mockFetch, windowDays: 7}
    );
    expect(fxRes.ok).toBe(true);
    expect(fxRes.fixturesSynced).toBe(1);
    expect(calledUrls[1]).toBe(
      'https://v3.football.api-sports.io/fixtures?league=39&season=2025&from=2026-12-28&to=2027-01-04'
    );
  });

  it('halts full sync pipeline immediately on plan-restricted error and reports per-step breakdown', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 50);

    const mockFetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      if (urlStr.includes('/leagues')) {
        return new Response(
          JSON.stringify({
            get: 'leagues',
            errors: [],
            results: 1,
            response: [
              {
                league: {id: 39, name: 'Premier League'},
                country: {name: 'England'},
                seasons: [{year: 2025, current: true}],
              },
            ],
          }),
          {status: 200, headers: {'content-type': 'application/json'}}
        );
      }
      return new Response(
        JSON.stringify({
          errors: {plan: 'Free plans do not have access to this season, try from 2022 to 2024.'},
          response: [],
        }),
        {status: 200, headers: {'content-type': 'application/json'}}
      );
    });

    const summary = await runFullSyncPipeline(
      db,
      'api-football',
      {apiFootballKey: 'apifb-key-1234'},
      {leagueIds: [39], dateUtc: '2026-12-28'},
      {fetchFn: mockFetch}
    );
    expect(summary.ok).toBe(false);
    expect(summary.errorCode).toBe('plan-restricted');
    expect(summary.steps?.map((s) => s.action)).toEqual(['competitions', 'standings', 'predictions']);
    expect(summary.requestsMade).toBe(2);
    expect(summary.errors.join(' ')).toContain('2022 to 2024');
  });

  it('blocks concurrent sync via D1 lease lock and returns 429 provider-busy without calling fetch', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 50);
    const futureLock = new Date(Date.now() + 60_000).toISOString();
    raw
      .prepare(`UPDATE data_providers SET last_status = ? WHERE id = 'api-football'`)
      .run(`running|${futureLock}|cron`);

    const fetchSpy = vi.fn();
    const res = await runCompetitionsSync(db, 'apifb-key-1234', [39], {fetchFn: fetchSpy});
    expect(res.ok).toBe(false);
    expect(res.errorCode).toBe('provider-busy');
    expect(res.requestsMade).toBe(0);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('skips prediction generation when only one team has match history', async () => {
    const {db, raw} = createInMemoryD1();
    const fixtures = parseFixturesResponse(SAMPLE_FIXTURES_RESPONSE.response);
    await persistFixtures(db, fixtures);
    // Give Arsenal match history, leave Liverpool at 0 matches played
    raw
      .prepare(`UPDATE teams SET matches_played = 12, goals_for = 24, goals_against = 10 WHERE external_id = '42'`)
      .run();

    const res = await generatePredictionsDetailed(db);
    expect(res.predictionsGenerated).toBe(0);
    expect(res.skippedInsufficientData).toBe(1);
    expect(res.totalEligibleChecked).toBe(1);
  });

  it('supports GET /api/admin/providers/api-football/status and preserves D1 season when season is omitted in POST /api/admin/sync', async () => {
    const {db, raw} = createInMemoryD1();
    enableProvider(raw, 50);
    const signingSecret = 'status-season-test-secret-123456';
    const apiKey = 'apifb-status-secret-9999';

    // Seed competition in D1 with season 2024 (different from calendar year 2026/2027)
    raw
      .prepare(
        `INSERT INTO competitions (id, name, country, code, season, external_provider, external_id, active, updated_at)
         VALUES ('apifb-comp-39', 'Premier League', 'England', 'PL', '2024', 'api-football', '39', 1, datetime('now'))`
      )
      .run();

    const calledUrls: string[] = [];
    const origFetch = globalThis.fetch;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const urlStr = String(input);
      calledUrls.push(urlStr);
      if (urlStr.includes('/status')) {
        return new Response(
          JSON.stringify({
            get: 'status',
            errors: [],
            response: {
              account: {firstname: 'Test', lastname: 'User'},
              subscription: {plan: 'Free', active: true},
              requests: {current: 7, limit_day: 100},
            },
          }),
          {status: 200, headers: {'content-type': 'application/json'}}
        );
      }
      return new Response(JSON.stringify(SAMPLE_STANDINGS_RESPONSE), {
        status: 200,
        headers: {'content-type': 'application/json'},
      });
    }) as unknown as typeof fetch;

    try {
      const env: Env = {
        DB: db,
        ASSETS: {fetch: async () => new Response('SPA', {status: 200})} as Fetcher,
        DATA_PROVIDER_API_KEY: apiKey,
        TOKEN_SIGNING_SECRET: signingSecret,
      };
      const token = await issueTrustedAdminTestToken(db, raw, signingSecret);

      // Zero-quota status route
      const statusRes = await worker.fetch(
        new Request('https://worker.test/api/admin/providers/api-football/status', {
          headers: {authorization: `Bearer ${token}`},
        }),
        env
      );
      expect(statusRes.status).toBe(200);
      const statusText = await statusRes.text();
      expect(statusText).not.toContain(apiKey);
      const statusJson = JSON.parse(statusText) as {planName: string; requestsCurrent: number; requestsLimitDay: number};
      expect(statusJson.planName).toBe('Free');
      expect(statusJson.requestsCurrent).toBe(7);
      expect(statusJson.requestsLimitDay).toBe(100);
      // Must NOT burn local D1 quota
      expect(raw.prepare(`SELECT COUNT(*) AS c FROM provider_usage_daily`).get()?.c).toBe(0);

      // Sync standings without season override -> MUST use D1 competition season '2024'
      const syncRes = await worker.fetch(
        new Request('https://worker.test/api/admin/sync', {
          method: 'POST',
          headers: {'content-type': 'application/json', authorization: `Bearer ${token}`},
          body: JSON.stringify({provider: 'api-football', action: 'standings', leagueIds: [39]}),
        }),
        env
      );
      expect(syncRes.status).toBe(200);
      expect(calledUrls.some((u) => u.includes('/standings?league=39&season=2024'))).toBe(true);
    } finally {
      globalThis.fetch = origFetch;
    }
  });
});
