import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {describe, expect, it} from 'vitest';
import {issueDeviceBoundSession} from '../../workers/adminRoutes';
import worker, {type Env} from '../../workers/index';
import {
  runDeterministicCalibration,
  type CalibrationMatchRecord,
  type CalibrationParameters,
} from '../../workers/modelCalibration';
import {sanitizeOddsApiRegions} from '../../workers/providers/theOddsApi';
import {predictMatch} from '../engine/statistics';
import {
  DEFAULT_FREE_PERMISSIONS,
  DEFAULT_PAID_PERMISSIONS,
  MARKET_EXPLANATIONS,
  ODDS_API_REGIONS,
  PREMIUM_FEATURE_CATALOG,
} from '../types/marketsAndFeatures';
import type {Competition, TeamStats} from '../types/football';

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

async function createTrustedAdminToken(db: D1Database, raw: DatabaseSync, secret: string) {
  raw
    .prepare(
      `INSERT INTO admin_credentials (id, username, password_hash, password_salt, iterations, created_at, updated_at)
       VALUES ('adm-1', 'admin', 'h', 's', 100000, datetime('now'), datetime('now'))`
    )
    .run();
  raw
    .prepare(
      `INSERT INTO admin_devices (
         id, admin_id, label, credential_id, public_key_spki, algorithm, sign_count,
         status, registered_via, registered_at, last_active_at
       ) VALUES ('dev-1', 'adm-1', 'Mac', 'cred-1', 'spki-key', -7, 1, 'ACTIVE', 'bootstrap', datetime('now'), datetime('now'))`
    )
    .run();
  const session = await issueDeviceBoundSession(db, secret, {
    adminId: 'adm-1',
    username: 'admin',
    deviceId: 'dev-1',
  });
  return session.token;
}

const EPL: Competition = {
  id: 'epl',
  name: 'Premier League',
  shortName: 'EPL',
  country: 'England',
  season: '2026',
  avgHomeGoals: 1.52,
  avgAwayGoals: 1.18,
};

function makeTeam(id: string, name: string, elo: number, atk: number, def: number): TeamStats {
  return {
    id,
    name,
    shortName: name.slice(0, 3).toUpperCase(),
    competitionId: 'epl',
    eloRating: elo,
    attackStrength: atk,
    defenseStrength: def,
    homeXgAvg: 1.6 * atk,
    awayXgAvg: 1.2 * atk,
    homeXgaAvg: 1.1 * def,
    awayXgaAvg: 1.3 * def,
    recentForm: ['W', 'W', 'D', 'W', 'L'],
    matchesPlayed: 22,
    won: 13,
    drawn: 5,
    lost: 4,
    goalsFor: 38,
    goalsAgainst: 20,
    points: 44,
    sampleCompleteness: 0.92,
  };
}

const BASE_PARAMS: CalibrationParameters = {
  homeAdvantageElo: 62,
  dixonColesRho: -0.06,
  eloBlendWeight: 0.4,
  halfTimeShare: 0.45,
  min1x2Prob: 0.45,
  minDoubleChanceProb: 0.72,
  minBttsProb: 0.56,
};

function buildHistoricalRecords(count: number): CalibrationMatchRecord[] {
  const rows: CalibrationMatchRecord[] = [];
  for (let i = 0; i < count; i++) {
    const dt = new Date(Date.UTC(2026, 0, 1 + i)).toISOString();
    const isStrongHome = i % 3 !== 2;
    rows.push({
      fixtureId: `fx-${i}`,
      competitionId: i % 2 === 0 ? 'epl' : 'laliga',
      competitionName: i % 2 === 0 ? 'Premier League' : 'La Liga',
      kickoffUtc: dt,
      homeScore: isStrongHome ? (i % 4 === 0 ? 3 : 2) : 1,
      awayScore: isStrongHome ? (i % 5 === 0 ? 1 : 0) : 2,
      lambdaHome: isStrongHome ? 1.85 : 1.15,
      lambdaAway: isStrongHome ? 0.92 : 1.55,
      eloHome: isStrongHome ? 1720 : 1580,
      eloAway: isStrongHome ? 1560 : 1690,
      probHome: isStrongHome ? 0.62 : 0.28,
      probDraw: 0.22,
      probAway: isStrongHome ? 0.16 : 0.5,
      probOver25: 0.54,
      probBttsYes: 0.52,
      marketOddsHome: isStrongHome ? 1.7 : 3.4,
      marketOddsDraw: 3.6,
      marketOddsAway: isStrongHome ? 5.2 : 2.1,
    });
  }
  return rows;
}

describe('Sports catalogue, expanded markets, permissions & model recalibration', () => {
  it('sanitizes The Odds API regions allowlist to uk, eu, us, us2, au only', () => {
    expect(ODDS_API_REGIONS.map((r) => r.code)).toEqual(['uk', 'eu', 'us', 'us2', 'au']);
    expect(sanitizeOddsApiRegions('uk, eu, us, us2, au, evil_region')).toBe('uk,eu,us,us2,au');
    expect(sanitizeOddsApiRegions('invalid')).toBe('eu,uk');
  });

  it('computes expanded football markets deterministically with valid probability conservation', () => {
    const home = makeTeam('t1', 'Arsenal', 1735, 1.32, 0.78);
    const away = makeTeam('t2', 'Chelsea', 1620, 1.08, 0.98);
    const pred = predictMatch(home, away, EPL, {
      home: 1.95,
      draw: 3.55,
      away: 3.9,
      over25: 1.82,
      bttsYes: 1.75,
    });

    expect((pred.totals.over45 ?? 0) + (pred.totals.under45 ?? 0)).toBeCloseTo(1, 5);
    expect(pred.extendedMarkets).toBeDefined();
    const ext = pred.extendedMarkets!;

    // Draw No Bet sums to ~1
    expect(ext.drawNoBet.homeProb + ext.drawNoBet.awayProb).toBeCloseTo(1, 4);
    expect(ext.drawNoBet.homeEstimatedOdds).toBeGreaterThan(1);

    // Asian Handicap lines cover -1.5 to +1.5
    expect(ext.asianHandicap.length).toBeGreaterThanOrEqual(7);
    for (const line of ext.asianHandicap) {
      expect(line.homeWinProb + line.pushProb + line.awayWinProb).toBeCloseTo(1, 3);
    }

    // European Handicap 3-way lines cover -2, -1, +1, +2
    expect(ext.europeanHandicap.map((l) => l.line)).toEqual([-2, -1, 1, 2]);
    for (const line of ext.europeanHandicap) {
      expect(line.homeProb + line.drawProb + line.awayProb).toBeCloseTo(1, 3);
    }

    // 1st Half and 2nd Half markets
    expect(
      ext.firstHalf.probHomeWin + ext.firstHalf.probDraw + ext.firstHalf.probAwayWin
    ).toBeCloseTo(1, 3);
    expect(
      ext.secondHalf.probHomeWin + ext.secondHalf.probDraw + ext.secondHalf.probAwayWin
    ).toBeCloseTo(1, 3);

    // HT/FT 9 combinations sum to ~1
    expect(ext.htFt).toHaveLength(9);
    const htFtSum = ext.htFt.reduce((acc, row) => acc + row.probability, 0);
    expect(htFtSum).toBeCloseTo(1, 3);

    // Team Goal Totals & Winning Margins
    expect(ext.teamTotals.homeOver05 + ext.teamTotals.homeUnder05).toBeCloseTo(1, 4);
    expect(ext.teamTotals.awayOver15 + ext.teamTotals.awayUnder15).toBeCloseTo(1, 4);
    const marginSum = ext.winningMargins.reduce((acc, b) => acc + b.probability, 0);
    expect(marginSum).toBeCloseTo(1, 3);

    // Final Assessment & non-guaranteed language
    expect(pred.finalAssessment).toBeDefined();
    expect(pred.finalAssessment!.headline.toLowerCase()).not.toContain('guaranteed');
    expect(pred.finalAssessment!.headline.toLowerCase()).not.toContain('sure win');
    expect(Object.keys(MARKET_EXPLANATIONS).length).toBeGreaterThanOrEqual(12);
  });

  it('produces LOW CONFIDENCE warning and alternative or NO_BET assessment on balanced/low-sample matches', () => {
    const lowA: TeamStats = {
      ...makeTeam('a', 'Team A', 1500, 1.0, 1.0),
      matchesPlayed: 3,
      sampleCompleteness: 0.2,
    };
    const lowB: TeamStats = {
      ...makeTeam('b', 'Team B', 1500, 1.0, 1.0),
      matchesPlayed: 3,
      sampleCompleteness: 0.2,
    };
    const pred = predictMatch(lowA, lowB, EPL);
    expect(pred.confidenceLevel).toBe('LOW');
    expect(pred.finalAssessment?.isLowConfidence).toBe(true);
    expect(['NO_BET', 'ALTERNATIVE_BETTER_SUPPORTED']).toContain(
      pred.finalAssessment?.recommendationType
    );
  });

  it('handles insufficient calibration data and runs chronological 70/30 backtest with 0 external API calls', () => {
    const tooFew = runDeterministicCalibration({
      rawFinishedCount: 8,
      records: buildHistoricalRecords(8),
      currentParameters: BASE_PARAMS,
    });
    expect(tooFew.status).toBe('INSUFFICIENT_DATA');
    expect(tooFew.externalApiCalls).toBe(0);
    expect(tooFew.proposedParameters).toBeNull();

    const enough = runDeterministicCalibration({
      rawFinishedCount: 30,
      records: buildHistoricalRecords(30),
      currentParameters: BASE_PARAMS,
    });
    expect(enough.externalApiCalls).toBe(0);
    expect(enough.trainSampleCount + enough.validationSampleCount).toBe(30);
    expect(enough.trainSampleCount).toBeGreaterThan(enough.validationSampleCount);
    expect(['PROPOSED_READY', 'NO_IMPROVEMENT']).toContain(enough.status);
    expect(enough.currentMetrics.sampleSize).toBeGreaterThan(0);
    expect(enough.perCompetition.length).toBeGreaterThanOrEqual(2);
    expect(enough.perMarket.length).toBeGreaterThanOrEqual(3);
  });

  it('protects admin recalibration, sports toggles & permissions routes, and serves public features config + cache headers', async () => {
    const {db, raw} = createD1();
    const secret = 'test-signing-secret-1234567890';
    const adminToken = await createTrustedAdminToken(db, raw, secret);
    const env: Env = {
      DB: db,
      ASSETS: {fetch: async () => new Response('ok')} as Fetcher,
      TOKEN_SIGNING_SECRET: secret,
    };

    // Unauthenticated access MUST be rejected (401)
    const unauthRecal = await worker.fetch(
      new Request('https://api.test/api/admin/model/recalibrate', {method: 'POST'}),
      env
    );
    expect(unauthRecal.status).toBe(401);

    const unauthPerms = await worker.fetch(
      new Request('https://api.test/api/admin/permissions/free'),
      env
    );
    expect(unauthPerms.status).toBe(401);

    // Public read endpoints return Cache-Control headers
    const pubFixtures = await worker.fetch(new Request('https://api.test/api/fixtures'), env);
    expect(pubFixtures.status).toBe(200);
    expect(pubFixtures.headers.get('cache-control')).toContain('max-age=');

    const pubTeams = await worker.fetch(new Request('https://api.test/api/teams'), env);
    expect(pubTeams.headers.get('cache-control')).toContain('max-age=');

    // Public features config returns safe free-tier defaults
    const pubFeatures = await worker.fetch(new Request('https://api.test/api/features/config'), env);
    expect(pubFeatures.status).toBe(200);
    const pubBody = (await pubFeatures.json()) as {
      freePermissions: Record<string, boolean>;
      featureCatalog: unknown[];
    };
    expect(pubBody.featureCatalog.length).toBe(PREMIUM_FEATURE_CATALOG.length);
    expect(pubBody.freePermissions).toEqual(DEFAULT_FREE_PERMISSIONS);

    // Admin updates free-tier permissions without redeploy
    const patchFree = await worker.fetch(
      new Request('https://api.test/api/admin/permissions/free', {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${adminToken}`, 'content-type': 'application/json'},
        body: JSON.stringify({permissions: {...DEFAULT_PAID_PERMISSIONS, handicap_markets: false}}),
      }),
      env
    );
    expect(patchFree.status).toBe(200);

    const updatedFeatures = (await (
      await worker.fetch(new Request('https://api.test/api/features/config'), env)
    ).json()) as {freePermissions: Record<string, boolean>};
    expect(updatedFeatures.freePermissions.bookmaker_comparison).toBe(true);
    expect(updatedFeatures.freePermissions.handicap_markets).toBe(false);

    // Admin triggers recalibration locally with 0 external API calls (insufficient data here)
    const recalRes = await worker.fetch(
      new Request('https://api.test/api/admin/model/recalibrate', {
        method: 'POST',
        headers: {Authorization: `Bearer ${adminToken}`},
      }),
      env
    );
    expect(recalRes.status).toBe(200);
    const recalJson = (await recalRes.json()) as {
      status: string;
      externalApiCalls: number;
      runId: string;
    };
    expect(recalJson.externalApiCalls).toBe(0);
    expect(recalJson.status).toBe('INSUFFICIENT_DATA');

    // Admin can export the calibration run JSON report
    const exportRes = await worker.fetch(
      new Request(`https://api.test/api/admin/model/calibration-runs/${recalJson.runId}/export`, {
        headers: {Authorization: `Bearer ${adminToken}`},
      }),
      env
    );
    expect(exportRes.status).toBe(200);
    expect(exportRes.headers.get('content-disposition')).toContain('attachment');

    // Admin can toggle sports catalogue enabled / publicVisible
    raw
      .prepare(
        `INSERT INTO provider_sports_catalog (provider_id, sport_key, sport_group, title, description, active, has_outrights, enabled, public_visible, is_football, discovered_at)
         VALUES ('the-odds-api', 'soccer_epl', 'Soccer', 'EPL', 'English Premier League', 1, 0, 1, 0, 1, datetime('now'))`
      )
      .run();
    const toggleSport = await worker.fetch(
      new Request('https://api.test/api/admin/providers/the-odds-api/sports/soccer_epl', {
        method: 'PATCH',
        headers: {Authorization: `Bearer ${adminToken}`, 'content-type': 'application/json'},
        body: JSON.stringify({enabled: false, publicVisible: true}),
      }),
      env
    );
    expect(toggleSport.status).toBe(200);
    const sportRow = raw
      .prepare(
        `SELECT enabled, public_visible FROM provider_sports_catalog WHERE sport_key = 'soccer_epl'`
      )
      .get() as {enabled: number; public_visible: number};
    expect(sportRow.enabled).toBe(0);
    expect(sportRow.public_visible).toBe(1);
  });

  it('keeps Simple Mode MatchCard beginner-friendly and free of advanced jargon', () => {
    const cardSrc = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/MatchCard.tsx'),
      'utf-8'
    );
    expect(cardSrc).toContain("if (mode === 'simple')");
    const startIdx = cardSrc.indexOf("if (mode === 'simple')");
    const endIdx = cardSrc.indexOf('ADVANCED MODE');
    expect(endIdx).toBeGreaterThan(startIdx);
    const simpleBlock = cardSrc.slice(startIdx, endIdx);
    expect(simpleBlock).not.toContain('Elo');
    expect(simpleBlock).not.toContain('Poisson');
    expect(simpleBlock).not.toContain('Dixon');
    expect(simpleBlock).not.toContain('EV');
  });
});
