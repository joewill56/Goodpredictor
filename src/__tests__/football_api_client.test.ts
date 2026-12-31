import {afterEach, describe, expect, it, vi} from 'vitest';
import {
  ApiClientError,
  PRODUCTION_WORKER_URL,
  apiRequest,
  buildApiUrl,
  resolveApiBaseUrl,
} from '../services/apiClient';
import {
  FootballApiError,
  bucketForKickoff,
  computeCalibrationSummary,
  fetchCompetitionsRaw,
  fetchFixturesRaw,
  mapCompetitionRow,
  mapFixturesToEnriched,
  mapResultRow,
  mapStandingRow,
  mapTeamRow,
  parseRecentForm,
  type RawCompetitionRow,
  type RawFixtureRow,
  type RawResultRow,
  type RawStandingRow,
  type RawTeamRow,
} from '../services/footballApi';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('footballApi helpers & mappers', () => {
  it('parses recent form from JSON array, compact string, or empty values', () => {
    expect(parseRecentForm('["W","d","L","W","W","L"]')).toEqual(['D', 'L', 'W', 'W', 'L']);
    expect(parseRecentForm('WDLWW')).toEqual(['W', 'D', 'L', 'W', 'W']);
    expect(parseRecentForm('W, D, L')).toEqual(['W', 'D', 'L']);
    expect(parseRecentForm(null)).toEqual([]);
    expect(parseRecentForm('   ')).toEqual([]);
  });

  it('buckets fixtures into today, upcoming, and finished accurately', () => {
    const now = new Date('2026-05-10T12:00:00.000Z');
    expect(bucketForKickoff('2026-05-12T18:00:00.000Z', 'LIVE', now)).toBe('today');
    expect(bucketForKickoff('2026-05-10T20:00:00.000Z', 'SCHEDULED', now)).toBe('today');
    expect(bucketForKickoff('2026-05-14T18:00:00.000Z', 'SCHEDULED', now)).toBe('upcoming');
    expect(bucketForKickoff('2026-05-09T18:00:00.000Z', 'FINISHED', now)).toBe('finished');
    expect(bucketForKickoff('2026-05-10T18:00:00.000Z', 'CANCELLED', now)).toBe('finished');
  });

  it('maps competitions, teams, standings, and results without fabricating metrics', () => {
    const compRow: RawCompetitionRow = {
      id: 'comp-pl',
      name: 'Premier League',
      country: 'England',
      code: 'EPL',
      season: '2025/26',
      avg_home_goals: 1.55,
      avg_away_goals: 1.25,
      active: 1,
      logo_url: 'https://example.com/pl.png',
      external_provider: 'api-football',
      external_id: 39,
      updated_at: '2026-05-10T00:00:00Z',
    };
    const comp = mapCompetitionRow(compRow);
    expect(comp.shortName).toBe('EPL');
    expect(comp.avgHomeGoals).toBe(1.55);
    expect(comp.logoUrl).toBe('https://example.com/pl.png');

    const teamRow: RawTeamRow = {
      id: 'team-ars',
      competition_id: 'comp-pl',
      name: 'Arsenal',
      short_name: 'ARS',
      elo_rating: 1890,
      attack_strength: 1.28,
      defense_strength: 0.72,
      home_xg_avg: 2.1,
      away_xg_avg: 1.65,
      home_xga_avg: 0.78,
      away_xga_avg: 0.95,
      recent_form: 'WWDWW',
      matches_played: 30,
      won: 21,
      drawn: 5,
      lost: 4,
      points: 68,
      goals_for: 65,
      goals_against: 24,
      sample_completeness: 0.95,
      logo_url: null,
      updated_at: null,
    };
    const team = mapTeamRow(teamRow);
    expect(team.shortName).toBe('ARS');
    expect(team.recentForm).toEqual(['W', 'W', 'D', 'W', 'W']);
    expect(team.won).toBe(21);

    const standingRow: RawStandingRow = {
      id: 'team-ars',
      competition_id: 'comp-pl',
      competition_name: 'Premier League',
      season: '2025/26',
      name: 'Arsenal',
      short_name: 'ARS',
      logo_url: null,
      matches_played: 30,
      won: 21,
      drawn: 5,
      lost: 4,
      goals_for: 65,
      goals_against: 24,
      goal_diff: 41,
      points: 68,
      recent_form: 'WWDWW',
      elo_rating: 1890,
      sample_completeness: 0.95,
      updated_at: null,
    };
    const standing = mapStandingRow(standingRow);
    expect(standing.goalDiff).toBe(41);
    expect(standing.points).toBe(68);

    const resultRow: RawResultRow = {
      id: 'fix-100',
      kickoff_utc: '2026-05-01T15:00:00Z',
      status: 'FINISHED',
      home_score: 2,
      away_score: 0,
      venue: 'Emirates Stadium',
      competition_id: 'comp-pl',
      competition_name: 'Premier League',
      competition_code: 'EPL',
      home_team: 'Arsenal',
      away_team: 'Chelsea',
      primary_code: '1',
      primary_pick: 'Home Win',
      primary_probability: 0.62,
      prob_home: 0.62,
      prob_draw: 0.22,
      prob_away: 0.16,
      confidence_level: 'HIGH', // Legacy DB label maps cleanly to STRONG
      confidence_score: 74,
      confidence_provisional: 0,
      brier_score: 0.22,
      log_loss: 0.48,
      primary_pick_hit: 1,
      evaluated_at: '2026-05-01T17:15:00Z',
    };
    const mappedResult = mapResultRow(resultRow);
    expect(mappedResult.confidenceLevel).toBe('STRONG');
    expect(mappedResult.primaryPickHit).toBe(true);
    expect(mappedResult.brierScore).toBe(0.22);
  });

  it('overlays authoritative D1 prediction snapshot values on enriched fixtures and handles sparse rows', () => {
    const raw: RawFixtureRow = {
      id: 'fix-live-1',
      kickoff_utc: '2026-05-10T18:00:00Z',
      matchday: 31,
      status: 'SCHEDULED',
      home_score: null,
      away_score: null,
      venue: 'Test Arena',
      market_odds_home: 1.85,
      market_odds_draw: 3.6,
      market_odds_away: 4.2,
      market_odds_over25: 1.9,
      market_odds_btts_yes: 1.85,
      odds_updated_at: '2026-05-10T10:00:00Z',
      source_provider: 'api-football',
      is_preview: 0,
      competition_id: 'comp-missing',
      competition_name: 'Sample League',
      competition_code: 'SL',
      home_team_id: 'team-h',
      home_team: 'Home FC',
      home_team_logo: null,
      away_team_id: 'team-a',
      away_team: 'Away FC',
      away_team_logo: null,
      prob_home: 0.58,
      prob_draw: 0.24,
      prob_away: 0.18,
      lambda_home: 1.9,
      lambda_away: 0.9,
      elo_home_win: 0.6,
      elo_draw: 0.22,
      elo_away_win: 0.18,
      poisson_home_win: 0.56,
      poisson_draw: 0.26,
      poisson_away_win: 0.18,
      prob_over_15: 0.77,
      prob_over_25: 0.52,
      prob_under_25: 0.48,
      prob_btts_yes: 0.49,
      confidence_level: 'MODERATE',
      confidence_score: 68,
      confidence_provisional: 0,
      primary_code: '1',
      primary_pick: 'Home FC Win',
      primary_probability: 0.58,
      selections_json: null,
      explanation_simple: 'Stored snapshot explanation.',
      model_version: 'v1.0',
    };

    const [enriched] = mapFixturesToEnriched([raw], [], [], new Date('2026-05-10T12:00:00Z'));
    expect(enriched.fixture.isPreview).toBe(false);
    expect(enriched.fixture.bucket).toBe('today');
    expect(enriched.prediction.probHomeWin).toBe(0.58);
    expect(enriched.prediction.probDraw).toBe(0.24);
    expect(enriched.prediction.probAwayWin).toBe(0.18);
    expect(enriched.prediction.confidenceLevel).toBe('MODERATE');
    expect(enriched.prediction.confidenceScore).toBe(68);
    expect(enriched.prediction.confidenceProvisional).toBe(false);
    expect(enriched.prediction.simpleExplanation).toBe('Stored snapshot explanation.');
    expect(enriched.prediction.matrix).toHaveLength(8);
  });

  it('computes honest calibration summaries from evaluated rows only', () => {
    expect(computeCalibrationSummary([])).toEqual({
      totalResults: 0,
      evaluatedCount: 0,
      meanBrierScore: null,
      meanLogLoss: null,
      primaryPickHitRate: null,
    });

    const summary = computeCalibrationSummary([
      mapResultRow({
        id: '1',
        kickoff_utc: '2026-05-01T15:00:00Z',
        status: 'FINISHED',
        home_score: 2,
        away_score: 1,
        venue: null,
        competition_id: 'c1',
        competition_name: 'League',
        competition_code: 'LG',
        home_team: 'A',
        away_team: 'B',
        primary_code: '1',
        primary_pick: 'Home Win',
        primary_probability: 0.6,
        prob_home: 0.6,
        prob_draw: 0.2,
        prob_away: 0.2,
        confidence_level: 'MODERATE',
        confidence_score: 60,
        confidence_provisional: 0,
        brier_score: 0.2,
        log_loss: 0.5,
        primary_pick_hit: 1,
        evaluated_at: null,
      }),
      mapResultRow({
        id: '2',
        kickoff_utc: '2026-05-02T15:00:00Z',
        status: 'FINISHED',
        home_score: 0,
        away_score: 1,
        venue: null,
        competition_id: 'c1',
        competition_name: 'League',
        competition_code: 'LG',
        home_team: 'C',
        away_team: 'D',
        primary_code: '1',
        primary_pick: 'Home Win',
        primary_probability: 0.5,
        prob_home: 0.5,
        prob_draw: 0.25,
        prob_away: 0.25,
        confidence_level: 'LOW',
        confidence_score: 40,
        confidence_provisional: 1,
        brier_score: 0.8,
        log_loss: 1.5,
        primary_pick_hit: 0,
        evaluated_at: null,
      }),
    ]);

    expect(summary.evaluatedCount).toBe(2);
    expect(summary.meanBrierScore).toBeCloseTo(0.5);
    expect(summary.meanLogLoss).toBeCloseTo(1.0);
    expect(summary.primaryPickHitRate).toBeCloseTo(0.5);
  });

  it('catches HTML fallback responses and HTTP errors cleanly', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: {'content-type': 'text/html; charset=utf-8'},
        })
      )
    );

    await expect(fetchFixturesRaw({status: 'SCHEDULED'})).rejects.toMatchObject({
      name: 'FootballApiError',
      code: 'NON_JSON',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({error: 'Database unavailable'}), {
          status: 503,
          headers: {'content-type': 'application/json'},
        })
      )
    );

    await expect(fetchCompetitionsRaw()).rejects.toMatchObject({
      name: 'FootballApiError',
      code: 'HTTP',
      status: 503,
      message: 'Database unavailable',
    });

    expect(FootballApiError).toBeDefined();
  });

  it('resolves Worker API base URL correctly and handles admin no-store + 429 retryAfterUtc', async () => {
    expect(resolveApiBaseUrl('https://custom.workers.dev/', 'https://goodpredictor.pages.dev')).toBe(
      'https://custom.workers.dev'
    );
    expect(resolveApiBaseUrl('', PRODUCTION_WORKER_URL)).toBe('');
    expect(resolveApiBaseUrl('', 'https://goodpredictor.pages.dev')).toBe(PRODUCTION_WORKER_URL);
    expect(buildApiUrl('/api/health', PRODUCTION_WORKER_URL)).toBe(
      `${PRODUCTION_WORKER_URL}/api/health`
    );

    const fetchSpy = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: 'Cooldown active',
          errorCode: 'provider-cooldown',
          retryAfterUtc: '2026-12-31T20:00:00.000Z',
        }),
        {status: 429, headers: {'content-type': 'application/json'}}
      )
    );
    vi.stubGlobal('fetch', fetchSpy);

    await expect(
      apiRequest('/api/admin/sync', {
        method: 'POST',
        token: 'tok-123',
        body: {action: 'fixtures'},
        baseUrl: PRODUCTION_WORKER_URL,
      })
    ).rejects.toMatchObject({
      name: 'ApiClientError',
      code: 'HTTP',
      status: 429,
      errorCode: 'provider-cooldown',
      retryAfterUtc: '2026-12-31T20:00:00.000Z',
    });

    const [calledUrl, init] = fetchSpy.mock.calls[0];
    expect(calledUrl).toBe(`${PRODUCTION_WORKER_URL}/api/admin/sync`);
    expect(init.cache).toBe('no-store');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok-123');
    expect(ApiClientError).toBeDefined();
  });
});
