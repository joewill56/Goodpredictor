// Idempotent D1 Sync, Deterministic Team Ratings, Prediction Engine Bridge & Settlement
// Uses existing deterministic statistical engine (`src/engine/statistics.ts`) verbatim.
// Zero randomness. Zero AI inference. Never overwrites settled prediction snapshots.

import {computeBrierScore, predictMatch} from '../../src/engine/statistics';
import type {
  Competition,
  EvaluatedPredictionSample,
  HistoricalCalibrationMetrics,
  Selection1X2Code,
  TeamStats,
} from '../../src/types/football';
import {
  API_FOOTBALL_PROVIDER_ID,
  apiFootballGet,
  encodeErrorStatus,
  encodeOkStatus,
  isFatalSyncErrorCode,
  isRateLimitErrorCode,
  isValidIsoDate,
  isValidPositiveInt,
  parseFixturesResponse,
  parseLeaguesResponse,
  parseOddsResponse,
  parseStandingsResponse,
  parseTeamsResponse,
  sanitizeSecret,
  type ApiFootballErrorCode,
  type ApiFootballRequestOptions,
  type NormalizedCompetition,
  type NormalizedFixture,
  type NormalizedOdds,
  type NormalizedStandingsBundle,
  type NormalizedTeamInfo,
  type RateLimitKind,
} from '../providers/apiFootball';

export const MODEL_VERSION = 'elo-poisson-dc-v1';
const DEFAULT_HOME_GOALS = 1.52;
const DEFAULT_AWAY_GOALS = 1.18;
const ELO_K_FACTOR = 20;
const ELO_HOME_ADVANTAGE = 65;

export interface SyncSummary {
  action: string;
  ok: boolean;
  skipped?: boolean;
  empty?: boolean;
  reason?: string;
  errorCode?: ApiFootballErrorCode;
  rateLimitType?: RateLimitKind | null;
  retryAfterUtc?: string | null;
  competitionsSynced?: number;
  teamsSynced?: number;
  fixturesSynced?: number;
  oddsSynced?: number;
  predictionsGenerated?: number;
  skippedInsufficientData?: number;
  fixturesSettled?: number;
  prunedCacheRows?: number;
  prunedRateLimitRows?: number;
  errors: string[];
}

export interface SyncOptions extends ApiFootballRequestOptions {
  minOddsCooldownMinutes?: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function makeInternalCompetitionId(externalId: string): string {
  return `apifb-comp-${externalId}`;
}

function makeInternalTeamId(externalId: string): string {
  return `apifb-team-${externalId}`;
}

function makeInternalFixtureId(externalId: string): string {
  return `apifb-fix-${externalId}`;
}

function parseFormArray(form: string): Array<'W' | 'D' | 'L'> {
  return form
    .toUpperCase()
    .split('')
    .filter((ch): ch is 'W' | 'D' | 'L' => ch === 'W' || ch === 'D' || ch === 'L')
    .slice(-5);
}

async function writeSystemLog(
  db: D1Database,
  level: 'INFO' | 'WARN' | 'ERROR',
  source: string,
  message: string,
  apiKey?: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_logs (id, level, source, message, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
    .bind(crypto.randomUUID(), level, source, sanitizeSecret(message, apiKey))
    .run()
    .catch(() => undefined);
}

async function updateProviderSyncStatus(
  db: D1Database,
  status: string,
  preserveCooldown = true
): Promise<void> {
  const sql = preserveCooldown
    ? `UPDATE data_providers
       SET last_sync_at = datetime('now'), last_status = ?
       WHERE id = ? AND (last_status IS NULL OR last_status NOT LIKE 'cooldown:%')`
    : `UPDATE data_providers
       SET last_sync_at = datetime('now'), last_status = ?
       WHERE id = ?`;
  await db
    .prepare(sql)
    .bind(status.slice(0, 220), API_FOOTBALL_PROVIDER_ID)
    .run()
    .catch(() => undefined);
}

async function resolveCompetitionId(
  db: D1Database,
  comp: NormalizedCompetition,
  avgHomeGoals?: number,
  avgAwayGoals?: number
): Promise<string> {
  const existing = await db
    .prepare(
      `SELECT id FROM competitions
       WHERE external_provider = ? AND external_id = ?`
    )
    .bind(API_FOOTBALL_PROVIDER_ID, comp.externalId)
    .first<{id: string}>();

  const id = existing?.id ?? makeInternalCompetitionId(comp.externalId);
  const safeHome =
    typeof avgHomeGoals === 'number' && Number.isFinite(avgHomeGoals)
      ? clamp(avgHomeGoals, 0.8, 2.8)
      : null;
  const safeAway =
    typeof avgAwayGoals === 'number' && Number.isFinite(avgAwayGoals)
      ? clamp(avgAwayGoals, 0.6, 2.4)
      : null;

  if (existing) {
    await db
      .prepare(
        `UPDATE competitions
         SET name = ?,
             country = ?,
             code = ?,
             season = ?,
             logo_url = COALESCE(?, logo_url),
             avg_home_goals = COALESCE(?, avg_home_goals),
             avg_away_goals = COALESCE(?, avg_away_goals),
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(
        comp.name,
        comp.country,
        comp.code,
        comp.season,
        comp.logoUrl,
        safeHome,
        safeAway,
        id
      )
      .run();
  } else {
    await db
      .prepare(
        `INSERT INTO competitions (
           id, name, country, code, season, avg_home_goals, avg_away_goals,
           active, logo_url, external_provider, external_id, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, datetime('now'))`
      )
      .bind(
        id,
        comp.name,
        comp.country,
        comp.code,
        comp.season,
        safeHome ?? DEFAULT_HOME_GOALS,
        safeAway ?? DEFAULT_AWAY_GOALS,
        comp.logoUrl,
        API_FOOTBALL_PROVIDER_ID,
        comp.externalId
      )
      .run();
  }

  return id;
}

async function resolveMinimalTeamId(
  db: D1Database,
  competitionId: string,
  team: NormalizedTeamInfo
): Promise<string> {
  const existing = await db
    .prepare(
      `SELECT id FROM teams
       WHERE external_provider = ? AND external_id = ?`
    )
    .bind(API_FOOTBALL_PROVIDER_ID, team.externalId)
    .first<{id: string}>();

  if (existing) {
    await db
      .prepare(
        `UPDATE teams
         SET name = ?,
             short_name = ?,
             logo_url = COALESCE(?, logo_url),
             updated_at = datetime('now')
         WHERE id = ?`
      )
      .bind(team.name, team.shortName, team.logoUrl, existing.id)
      .run();
    return existing.id;
  }

  const id = makeInternalTeamId(team.externalId);
  await db
    .prepare(
      `INSERT INTO teams (
         id, competition_id, name, short_name, elo_rating,
         attack_strength, defense_strength,
         home_xg_avg, away_xg_avg, home_xga_avg, away_xga_avg,
         recent_form, matches_played, won, drawn, lost,
         points, goals_for, goals_against, sample_completeness,
         logo_url, external_provider, external_id, updated_at
       ) VALUES (
         ?, ?, ?, ?, 1500.0,
         1.0, 1.0,
         ?, ?, ?, ?,
         '', 0, 0, 0, 0,
         0, 0, 0, 0.25,
         ?, ?, ?, datetime('now')
       )`
    )
    .bind(
      id,
      competitionId,
      team.name,
      team.shortName,
      DEFAULT_HOME_GOALS,
      DEFAULT_AWAY_GOALS,
      DEFAULT_AWAY_GOALS,
      DEFAULT_HOME_GOALS,
      team.logoUrl,
      API_FOOTBALL_PROVIDER_ID,
      team.externalId
    )
    .run();

  return id;
}

/**
 * Persists a normalized standings bundle into `competitions` and `teams`,
 * deriving relative attack/defense strength and per-match goal rates with
 * small-sample shrinkage toward league averages.
 * Note: Where shot-based xG is unavailable, per-match actual goals scored/conceded
 * feed home/away goal rate columns without modifying statistical formulas.
 */
export async function persistStandingsBundle(
  db: D1Database,
  bundle: NormalizedStandingsBundle
): Promise<{competitionId: string; teamsSynced: number}> {
  let totalHomePlayed = 0;
  let totalHomeGoals = 0;
  let totalAwayPlayed = 0;
  let totalAwayGoals = 0;

  for (const t of bundle.teams) {
    totalHomePlayed += t.homePlayed;
    totalHomeGoals += t.homeGoalsFor;
    totalAwayPlayed += t.awayPlayed;
    totalAwayGoals += t.awayGoalsFor;
  }

  const avgHomeGoals =
    totalHomePlayed >= 10 ? clamp(totalHomeGoals / totalHomePlayed, 0.85, 2.6) : DEFAULT_HOME_GOALS;
  const avgAwayGoals =
    totalAwayPlayed >= 10 ? clamp(totalAwayGoals / totalAwayPlayed, 0.65, 2.2) : DEFAULT_AWAY_GOALS;
  const leagueAvgPerTeamMatch = (avgHomeGoals + avgAwayGoals) / 2;

  const competitionId = await resolveCompetitionId(
    db,
    bundle.competition,
    avgHomeGoals,
    avgAwayGoals
  );

  // Small-sample prior weight (equivalent to 4 neutral league-average matches)
  const prior = 4;
  let teamsSynced = 0;

  for (const t of bundle.teams) {
    const gfPerMatch =
      (t.goalsFor + prior * leagueAvgPerTeamMatch) / (t.matchesPlayed + prior);
    const gaPerMatch =
      (t.goalsAgainst + prior * leagueAvgPerTeamMatch) / (t.matchesPlayed + prior);

    const attackStrength = clamp(gfPerMatch / Math.max(0.4, leagueAvgPerTeamMatch), 0.45, 2.1);
    const defenseStrength = clamp(gaPerMatch / Math.max(0.4, leagueAvgPerTeamMatch), 0.45, 2.1);

    const homeXgAvg = clamp(
      (t.homeGoalsFor + (prior / 2) * avgHomeGoals) / (t.homePlayed + prior / 2),
      0.35,
      3.5
    );
    const homeXgaAvg = clamp(
      (t.homeGoalsAgainst + (prior / 2) * avgAwayGoals) / (t.homePlayed + prior / 2),
      0.3,
      3.2
    );
    const awayXgAvg = clamp(
      (t.awayGoalsFor + (prior / 2) * avgAwayGoals) / (t.awayPlayed + prior / 2),
      0.3,
      3.2
    );
    const awayXgaAvg = clamp(
      (t.awayGoalsAgainst + (prior / 2) * avgHomeGoals) / (t.awayPlayed + prior / 2),
      0.35,
      3.5
    );

    // Honest completeness reflecting actual matches played & home/away split availability
    const hasSplits = t.homePlayed > 0 && t.awayPlayed > 0;
    const matchDepth = clamp(t.matchesPlayed / 15, 0, 1);
    const sampleCompleteness = Number(
      clamp(0.25 + matchDepth * 0.55 + (hasSplits ? 0.2 : 0), 0.25, 0.95).toFixed(2)
    );

    const existing = await db
      .prepare(
        `SELECT id FROM teams
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(API_FOOTBALL_PROVIDER_ID, t.externalId)
      .first<{id: string}>();

    if (existing) {
      await db
        .prepare(
          `UPDATE teams
           SET competition_id = ?,
               name = ?,
               short_name = ?,
               attack_strength = ?,
               defense_strength = ?,
               home_xg_avg = ?,
               away_xg_avg = ?,
               home_xga_avg = ?,
               away_xga_avg = ?,
               recent_form = ?,
               matches_played = ?,
               won = ?,
               drawn = ?,
               lost = ?,
               points = ?,
               goals_for = ?,
               goals_against = ?,
               sample_completeness = ?,
               logo_url = COALESCE(?, logo_url),
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          competitionId,
          t.name,
          t.shortName,
          Number(attackStrength.toFixed(4)),
          Number(defenseStrength.toFixed(4)),
          Number(homeXgAvg.toFixed(4)),
          Number(awayXgAvg.toFixed(4)),
          Number(homeXgaAvg.toFixed(4)),
          Number(awayXgaAvg.toFixed(4)),
          t.recentForm,
          t.matchesPlayed,
          t.won,
          t.drawn,
          t.lost,
          t.points,
          t.goalsFor,
          t.goalsAgainst,
          sampleCompleteness,
          t.logoUrl,
          existing.id
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO teams (
             id, competition_id, name, short_name, elo_rating,
             attack_strength, defense_strength,
             home_xg_avg, away_xg_avg, home_xga_avg, away_xga_avg,
             recent_form, matches_played, won, drawn, lost,
             points, goals_for, goals_against, sample_completeness,
             logo_url, external_provider, external_id, updated_at
           ) VALUES (
             ?, ?, ?, ?, 1500.0,
             ?, ?,
             ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             ?, ?, ?, ?,
             ?, ?, ?, datetime('now')
           )`
        )
        .bind(
          makeInternalTeamId(t.externalId),
          competitionId,
          t.name,
          t.shortName,
          Number(attackStrength.toFixed(4)),
          Number(defenseStrength.toFixed(4)),
          Number(homeXgAvg.toFixed(4)),
          Number(awayXgAvg.toFixed(4)),
          Number(homeXgaAvg.toFixed(4)),
          Number(awayXgaAvg.toFixed(4)),
          t.recentForm,
          t.matchesPlayed,
          t.won,
          t.drawn,
          t.lost,
          t.points,
          t.goalsFor,
          t.goalsAgainst,
          sampleCompleteness,
          t.logoUrl,
          API_FOOTBALL_PROVIDER_ID,
          t.externalId
        )
        .run();
    }

    teamsSynced += 1;
  }

  return {competitionId, teamsSynced};
}

/**
 * Idempotently upserts normalized fixtures into D1. Never downgrades a FINISHED
 * fixture back to SCHEDULED/LIVE and never wipes existing non-null venue/scores.
 */
export async function persistFixtures(
  db: D1Database,
  fixtures: NormalizedFixture[],
  allowedCompetitionExternalIds?: Set<string>
): Promise<{fixturesSynced: number; competitionsTouched: number}> {
  const touchedComps = new Set<string>();
  let fixturesSynced = 0;

  for (const fx of fixtures) {
    if (
      allowedCompetitionExternalIds &&
      allowedCompetitionExternalIds.size > 0 &&
      !allowedCompetitionExternalIds.has(fx.competitionExternalId)
    ) {
      continue;
    }

    const compId = await resolveCompetitionId(db, {
      externalId: fx.competitionExternalId,
      name: fx.competitionName,
      country: fx.competitionCountry,
      code: fx.competitionName
        .replace(/[^A-Za-z0-9\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 3)
        .map((w) => w[0])
        .join('')
        .toUpperCase() || 'LG',
      season: fx.competitionSeason,
      logoUrl: fx.competitionLogoUrl,
    });
    touchedComps.add(compId);

    const homeTeamId = await resolveMinimalTeamId(db, compId, {
      externalId: fx.homeTeamExternalId,
      name: fx.homeTeamName,
      shortName: fx.homeTeamName
        .replace(/[^A-Za-z0-9\s]/g, ' ')
        .trim()
        .slice(0, 3)
        .toUpperCase(),
      logoUrl: fx.homeTeamLogoUrl,
    });

    const awayTeamId = await resolveMinimalTeamId(db, compId, {
      externalId: fx.awayTeamExternalId,
      name: fx.awayTeamName,
      shortName: fx.awayTeamName
        .replace(/[^A-Za-z0-9\s]/g, ' ')
        .trim()
        .slice(0, 3)
        .toUpperCase(),
      logoUrl: fx.awayTeamLogoUrl,
    });

    const existing = await db
      .prepare(
        `SELECT id, status FROM fixtures
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(API_FOOTBALL_PROVIDER_ID, fx.externalId)
      .first<{id: string; status: string}>();

    if (existing) {
      // Never downgrade a FINISHED match back to an earlier status
      const nextStatus = existing.status === 'FINISHED' ? 'FINISHED' : fx.status;
      await db
        .prepare(
          `UPDATE fixtures
           SET competition_id = ?,
               home_team_id = ?,
               away_team_id = ?,
               kickoff_utc = ?,
               matchday = COALESCE(?, matchday),
               status = ?,
               home_score = COALESCE(?, home_score),
               away_score = COALESCE(?, away_score),
               venue = COALESCE(?, venue),
               updated_at = datetime('now')
           WHERE id = ?`
        )
        .bind(
          compId,
          homeTeamId,
          awayTeamId,
          fx.kickoffUtc,
          fx.matchday,
          nextStatus,
          fx.homeScore,
          fx.awayScore,
          fx.venue,
          existing.id
        )
        .run();
    } else {
      await db
        .prepare(
          `INSERT INTO fixtures (
             id, competition_id, home_team_id, away_team_id,
             kickoff_utc, matchday, status, home_score, away_score,
             market_odds_home, market_odds_draw, market_odds_away,
             market_odds_over25, market_odds_btts_yes, odds_updated_at,
             venue, source_provider, is_preview,
             external_provider, external_id, updated_at
           ) VALUES (
             ?, ?, ?, ?,
             ?, ?, ?, ?, ?,
             NULL, NULL, NULL,
             NULL, NULL, NULL,
             ?, ?, 0,
             ?, ?, datetime('now')
           )`
        )
        .bind(
          makeInternalFixtureId(fx.externalId),
          compId,
          homeTeamId,
          awayTeamId,
          fx.kickoffUtc,
          fx.matchday,
          fx.status,
          fx.homeScore,
          fx.awayScore,
          fx.venue,
          API_FOOTBALL_PROVIDER_ID,
          API_FOOTBALL_PROVIDER_ID,
          fx.externalId
        )
        .run();
    }

    fixturesSynced += 1;
  }

  return {fixturesSynced, competitionsTouched: touchedComps.size};
}

/**
 * Updates pre-match market odds for matching API-Football fixtures without
 * overwriting existing non-null odds with null or modifying finished matches.
 */
export async function persistOddsUpdates(
  db: D1Database,
  oddsList: NormalizedOdds[],
  cooldownMinutes = 60,
  now = new Date()
): Promise<number> {
  const cooldownCutoffMs = now.getTime() - Math.max(0, cooldownMinutes) * 60_000;
  let updated = 0;

  for (const o of oddsList) {
    const fx = await db
      .prepare(
        `SELECT id, status, odds_updated_at FROM fixtures
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(API_FOOTBALL_PROVIDER_ID, o.fixtureExternalId)
      .first<{id: string; status: string; odds_updated_at: string | null}>();

    if (!fx || fx.status !== 'SCHEDULED') continue;
    if (fx.odds_updated_at) {
      const lastMs = new Date(fx.odds_updated_at).getTime();
      if (!Number.isNaN(lastMs) && lastMs > cooldownCutoffMs) continue;
    }

    await db
      .prepare(
        `UPDATE fixtures
         SET market_odds_home = COALESCE(?, market_odds_home),
             market_odds_draw = COALESCE(?, market_odds_draw),
             market_odds_away = COALESCE(?, market_odds_away),
             market_odds_over25 = COALESCE(?, market_odds_over25),
             market_odds_btts_yes = COALESCE(?, market_odds_btts_yes),
             odds_updated_at = ?,
             updated_at = datetime('now')
         WHERE id = ? AND status = 'SCHEDULED'`
      )
      .bind(o.home, o.draw, o.away, o.over25, o.bttsYes, o.updatedAt, fx.id)
      .run();

    updated += 1;
  }

  return updated;
}

export async function loadHistoricalCalibration(
  db: D1Database
): Promise<HistoricalCalibrationMetrics | null> {
  const rows = await db
    .prepare(
      `SELECT p.prob_home, p.prob_draw, p.prob_away, f.home_score, f.away_score
       FROM prediction_evaluations pe
       JOIN predictions p ON p.id = pe.prediction_id
       JOIN fixtures f ON f.id = pe.fixture_id
       WHERE f.home_score IS NOT NULL AND f.away_score IS NOT NULL`
    )
    .all<{
      prob_home: number;
      prob_draw: number;
      prob_away: number;
      home_score: number;
      away_score: number;
    }>();

  const samples: EvaluatedPredictionSample[] = rows.results.map((r) => {
    const actualOutcome: Selection1X2Code =
      r.home_score > r.away_score ? '1' : r.home_score < r.away_score ? '2' : 'X';
    return {
      probabilities: [r.prob_home, r.prob_draw, r.prob_away],
      actualOutcome,
    };
  });

  if (samples.length === 0) return null;
  const brier = computeBrierScore(samples);
  if (brier === null) return null;
  return {
    sampleSize: samples.length,
    brierScore: brier,
  };
}

/**
 * Generates and persists deterministic mathematical predictions for SCHEDULED
 * fixtures only, using `predictMatch()` from `src/engine/statistics.ts` verbatim.
 * Historical predictions for non-SCHEDULED fixtures are never overwritten.
 */
export async function generatePredictionsDetailed(
  db: D1Database
): Promise<{predictionsGenerated: number; skippedInsufficientData: number}> {
  const calibration = await loadHistoricalCalibration(db);

  const rows = await db
    .prepare(
      `SELECT
         f.id AS fixture_id, f.status AS fixture_status,
         f.market_odds_home, f.market_odds_draw, f.market_odds_away,
         f.market_odds_over25, f.market_odds_btts_yes,
         c.id AS c_id, c.name AS c_name, c.code AS c_code, c.country AS c_country,
         c.season AS c_season, c.avg_home_goals, c.avg_away_goals,
         ht.id AS h_id, ht.name AS h_name, ht.short_name AS h_short, ht.elo_rating AS h_elo,
         ht.attack_strength AS h_att, ht.defense_strength AS h_def,
         ht.home_xg_avg AS h_hxg, ht.away_xg_avg AS h_axg,
         ht.home_xga_avg AS h_hxga, ht.away_xga_avg AS h_axga,
         ht.recent_form AS h_form, ht.matches_played AS h_mp,
         ht.won AS h_won, ht.drawn AS h_drawn, ht.lost AS h_lost,
         ht.goals_for AS h_gf, ht.goals_against AS h_ga, ht.points AS h_pts,
         ht.sample_completeness AS h_comp,
         at.id AS a_id, at.name AS a_name, at.short_name AS a_short, at.elo_rating AS a_elo,
         at.attack_strength AS a_att, at.defense_strength AS a_def,
         at.home_xg_avg AS a_hxg, at.away_xg_avg AS a_axg,
         at.home_xga_avg AS a_hxga, at.away_xga_avg AS a_axga,
         at.recent_form AS a_form, at.matches_played AS a_mp,
         at.won AS a_won, at.drawn AS a_drawn, at.lost AS a_lost,
         at.goals_for AS a_gf, at.goals_against AS a_ga, at.points AS a_pts,
         at.sample_completeness AS a_comp
       FROM fixtures f
       JOIN competitions c ON c.id = f.competition_id
       JOIN teams ht ON ht.id = f.home_team_id
       JOIN teams at ON at.id = f.away_team_id
       WHERE f.status = 'SCHEDULED' AND f.is_preview = 0
       ORDER BY f.kickoff_utc ASC
       LIMIT 200`
    )
    .all<Record<string, string | number | null>>();

  let count = 0;
  let skippedInsufficientData = 0;

  for (const r of rows.results) {
    if (r.fixture_status !== 'SCHEDULED') continue;

    const comp: Competition = {
      id: String(r.c_id),
      name: String(r.c_name),
      shortName: String(r.c_code),
      country: String(r.c_country),
      season: String(r.c_season),
      avgHomeGoals: Number(r.avg_home_goals),
      avgAwayGoals: Number(r.avg_away_goals),
    };

    const home: TeamStats = {
      id: String(r.h_id),
      name: String(r.h_name),
      shortName: String(r.h_short),
      competitionId: comp.id,
      eloRating: Number(r.h_elo),
      attackStrength: Number(r.h_att),
      defenseStrength: Number(r.h_def),
      homeXgAvg: Number(r.h_hxg),
      awayXgAvg: Number(r.h_axg),
      homeXgaAvg: Number(r.h_hxga),
      awayXgaAvg: Number(r.h_axga),
      recentForm: parseFormArray(String(r.h_form ?? '')),
      matchesPlayed: Number(r.h_mp),
      won: Number(r.h_won ?? 0),
      drawn: Number(r.h_drawn ?? 0),
      lost: Number(r.h_lost ?? 0),
      goalsFor: Number(r.h_gf),
      goalsAgainst: Number(r.h_ga),
      points: Number(r.h_pts),
      sampleCompleteness: Number(r.h_comp ?? 0.25),
    };

    const away: TeamStats = {
      id: String(r.a_id),
      name: String(r.a_name),
      shortName: String(r.a_short),
      competitionId: comp.id,
      eloRating: Number(r.a_elo),
      attackStrength: Number(r.a_att),
      defenseStrength: Number(r.a_def),
      homeXgAvg: Number(r.a_hxg),
      awayXgAvg: Number(r.a_axg),
      homeXgaAvg: Number(r.a_hxga),
      awayXgaAvg: Number(r.a_axga),
      recentForm: parseFormArray(String(r.a_form ?? '')),
      matchesPlayed: Number(r.a_mp),
      won: Number(r.a_won ?? 0),
      drawn: Number(r.a_drawn ?? 0),
      lost: Number(r.a_lost ?? 0),
      goalsFor: Number(r.a_gf),
      goalsAgainst: Number(r.a_ga),
      points: Number(r.a_pts),
      sampleCompleteness: Number(r.a_comp ?? 0.25),
    };

    // Skip generating flat meaningless 1500-vs-1500 predictions when neither team has real match history
    if (home.matchesPlayed <= 0 && away.matchesPlayed <= 0) {
      skippedInsufficientData += 1;
      continue;
    }

    const has1X2Odds =
      typeof r.market_odds_home === 'number' &&
      typeof r.market_odds_draw === 'number' &&
      typeof r.market_odds_away === 'number' &&
      r.market_odds_home > 1 &&
      r.market_odds_draw > 1 &&
      r.market_odds_away > 1;

    const marketOdds = has1X2Odds
      ? {
          home: Number(r.market_odds_home),
          draw: Number(r.market_odds_draw),
          away: Number(r.market_odds_away),
          over25:
            typeof r.market_odds_over25 === 'number' && r.market_odds_over25 > 1
              ? Number(r.market_odds_over25)
              : undefined,
          bttsYes:
            typeof r.market_odds_btts_yes === 'number' && r.market_odds_btts_yes > 1
              ? Number(r.market_odds_btts_yes)
              : undefined,
        }
      : undefined;

    const pred = predictMatch(home, away, comp, marketOdds, {
      historicalCalibration: calibration,
    });

    const fixtureId = String(r.fixture_id);

    // Double-guarded upsert: SQL WHERE clause guarantees non-SCHEDULED rows
    // can never have their historical prediction snapshots overwritten.
    await db
      .prepare(
        `INSERT INTO predictions (
           id, fixture_id, model_version,
           lambda_home, lambda_away, elo_home, elo_away,
           prob_home, prob_draw, prob_away,
           prob_over_15, prob_over_25, prob_under_25, prob_btts_yes,
           confidence_level, confidence_score,
           primary_pick, primary_probability, explanation_simple,
           scoreline_matrix_json, created_at,
           elo_home_win, elo_draw, elo_away_win,
           poisson_home_win, poisson_draw, poisson_away_win,
           primary_code, selections_json, confidence_provisional
         ) VALUES (
           ?, ?, ?,
           ?, ?, ?, ?,
           ?, ?, ?,
           ?, ?, ?, ?,
           ?, ?,
           ?, ?, ?,
           ?, datetime('now'),
           ?, ?, ?,
           ?, ?, ?,
           ?, ?, ?
         )
         ON CONFLICT(fixture_id, model_version) DO UPDATE SET
           lambda_home = excluded.lambda_home,
           lambda_away = excluded.lambda_away,
           elo_home = excluded.elo_home,
           elo_away = excluded.elo_away,
           prob_home = excluded.prob_home,
           prob_draw = excluded.prob_draw,
           prob_away = excluded.prob_away,
           prob_over_15 = excluded.prob_over_15,
           prob_over_25 = excluded.prob_over_25,
           prob_under_25 = excluded.prob_under_25,
           prob_btts_yes = excluded.prob_btts_yes,
           confidence_level = excluded.confidence_level,
           confidence_score = excluded.confidence_score,
           primary_pick = excluded.primary_pick,
           primary_probability = excluded.primary_probability,
           explanation_simple = excluded.explanation_simple,
           scoreline_matrix_json = excluded.scoreline_matrix_json,
           elo_home_win = excluded.elo_home_win,
           elo_draw = excluded.elo_draw,
           elo_away_win = excluded.elo_away_win,
           poisson_home_win = excluded.poisson_home_win,
           poisson_draw = excluded.poisson_draw,
           poisson_away_win = excluded.poisson_away_win,
           primary_code = excluded.primary_code,
           selections_json = excluded.selections_json,
           confidence_provisional = excluded.confidence_provisional
         WHERE EXISTS (
           SELECT 1 FROM fixtures f
           WHERE f.id = predictions.fixture_id AND f.status = 'SCHEDULED'
         )`
      )
      .bind(
        crypto.randomUUID(),
        fixtureId,
        MODEL_VERSION,
        pred.lambdaHome,
        pred.lambdaAway,
        home.eloRating,
        away.eloRating,
        pred.probHomeWin,
        pred.probDraw,
        pred.probAwayWin,
        pred.totals.over15,
        pred.totals.over25,
        pred.totals.under25,
        pred.btts.yes,
        pred.confidenceLevel,
        pred.confidenceScore,
        pred.primaryPick,
        pred.primaryProbability,
        pred.simpleExplanation,
        JSON.stringify(pred.topScorelines),
        pred.eloHomeWin,
        pred.eloDraw,
        pred.eloAwayWin,
        pred.poissonHomeWin,
        pred.poissonDraw,
        pred.poissonAwayWin,
        pred.primaryCode,
        JSON.stringify(pred.selections),
        pred.confidenceProvisional ? 1 : 0
      )
      .run();

    count += 1;
  }

  return {predictionsGenerated: count, skippedInsufficientData};
}

/**
 * Generates and persists deterministic mathematical predictions for SCHEDULED
 * fixtures only, using `predictMatch()` from `src/engine/statistics.ts` verbatim.
 * Historical predictions for non-SCHEDULED fixtures are never overwritten.
 */
export async function generatePredictionsForScheduledFixtures(
  db: D1Database
): Promise<number> {
  const result = await generatePredictionsDetailed(db);
  return result.predictionsGenerated;
}

/**
 * Evaluates FINISHED fixtures once, writes immutable rows to `prediction_evaluations`,
 * and applies deterministic Elo rating updates exactly once per settled match.
 */
export async function settleFinishedFixtures(db: D1Database): Promise<number> {
  const rows = await db
    .prepare(
      `SELECT
         p.id AS prediction_id, p.fixture_id, p.prob_home, p.prob_draw, p.prob_away,
         p.primary_code, p.primary_pick,
         f.home_score, f.away_score, f.home_team_id, f.away_team_id,
         ht.elo_rating AS home_elo, at.elo_rating AS away_elo
       FROM fixtures f
       JOIN predictions p ON p.fixture_id = f.id
       JOIN teams ht ON ht.id = f.home_team_id
       JOIN teams at ON at.id = f.away_team_id
       LEFT JOIN prediction_evaluations pe ON pe.prediction_id = p.id
       WHERE f.status = 'FINISHED'
         AND f.home_score IS NOT NULL
         AND f.away_score IS NOT NULL
         AND pe.id IS NULL
       ORDER BY f.kickoff_utc ASC`
    )
    .all<{
      prediction_id: string;
      fixture_id: string;
      prob_home: number;
      prob_draw: number;
      prob_away: number;
      primary_code: string | null;
      primary_pick: string;
      home_score: number;
      away_score: number;
      home_team_id: string;
      away_team_id: string;
      home_elo: number;
      away_elo: number;
    }>();

  let settled = 0;

  for (const r of rows.results) {
    const actual: Selection1X2Code =
      r.home_score > r.away_score ? '1' : r.home_score < r.away_score ? '2' : 'X';
    const o1 = actual === '1' ? 1 : 0;
    const oX = actual === 'X' ? 1 : 0;
    const o2 = actual === '2' ? 1 : 0;

    // Multi-class per-outcome Brier score matching src/engine/statistics.ts computeBrierScore()
    const brierScore = Number(
      (
        (Math.pow(r.prob_home - o1, 2) +
          Math.pow(r.prob_draw - oX, 2) +
          Math.pow(r.prob_away - o2, 2)) /
        3
      ).toFixed(4)
    );
    const actualProb =
      actual === '1' ? r.prob_home : actual === 'X' ? r.prob_draw : r.prob_away;
    const logLoss = Number((-Math.log(Math.max(1e-6, actualProb))).toFixed(4));

    const inferredCode: Selection1X2Code =
      r.primary_code === '1' || r.primary_code === 'X' || r.primary_code === '2'
        ? r.primary_code
        : r.prob_home >= r.prob_draw && r.prob_home >= r.prob_away
          ? '1'
          : r.prob_away >= r.prob_draw
            ? '2'
            : 'X';
    const primaryPickHit = inferredCode === actual ? 1 : 0;

    const insertRes = await db
      .prepare(
        `INSERT OR IGNORE INTO prediction_evaluations (
           id, prediction_id, fixture_id, brier_score, log_loss, primary_pick_hit, evaluated_at
         ) VALUES (?, ?, ?, ?, ?, ?, datetime('now'))`
      )
      .bind(
        crypto.randomUUID(),
        r.prediction_id,
        r.fixture_id,
        brierScore,
        logLoss,
        primaryPickHit
      )
      .run();

    // Update team Elo strictly once (only when evaluation row was newly inserted)
    if ((insertRes.meta?.changes ?? 0) > 0) {
      const actualHomeScore = actual === '1' ? 1 : actual === 'X' ? 0.5 : 0;
      const expectedHome =
        1 / (1 + Math.pow(10, -(r.home_elo + ELO_HOME_ADVANTAGE - r.away_elo) / 400));
      const delta = ELO_K_FACTOR * (actualHomeScore - expectedHome);

      await db
        .prepare(`UPDATE teams SET elo_rating = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(Number((r.home_elo + delta).toFixed(2)), r.home_team_id)
        .run();

      await db
        .prepare(`UPDATE teams SET elo_rating = ?, updated_at = datetime('now') WHERE id = ?`)
        .bind(Number((r.away_elo - delta).toFixed(2)), r.away_team_id)
        .run();

      settled += 1;
    }
  }

  return settled;
}

export async function pruneExpiredAiTables(
  db: D1Database,
  nowSec = Math.floor(Date.now() / 1000)
): Promise<{prunedCacheRows: number; prunedRateLimitRows: number}> {
  const [cacheRes, rateRes] = await Promise.all([
    db.prepare(`DELETE FROM ai_response_cache WHERE expires_at < ?`).bind(nowSec).run(),
    db.prepare(`DELETE FROM ai_rate_limits WHERE expires_at < ?`).bind(nowSec).run(),
  ]);
  return {
    prunedCacheRows: cacheRes.meta?.changes ?? 0,
    prunedRateLimitRows: rateRes.meta?.changes ?? 0,
  };
}

// ---------- High-level Orchestrators (called by Admin Sync & Cron Triggers) ----------

export async function runCompetitionsSync(
  db: D1Database,
  apiKey: string | undefined,
  leagueIds: number[],
  options: SyncOptions = {}
): Promise<SyncSummary> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const errors: string[] = [];
  let competitionsSynced = 0;
  let allEmpty = true;
  let lastErrorCode: ApiFootballErrorCode | undefined;
  let lastRateLimitType: RateLimitKind | null | undefined;
  let lastRetryAfterUtc: string | null | undefined;

  for (const leagueId of leagueIds) {
    if (!isValidPositiveInt(leagueId)) continue;
    const res = await apiFootballGet<unknown>(
      db,
      apiKey,
      '/leagues',
      {id: leagueId, current: 'true'},
      options
    );
    if (!res.ok) {
      if (res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key') {
        return {
          action: 'competitions',
          ok: true,
          skipped: true,
          reason: res.errorCode,
          errorCode: res.errorCode,
          errors: [],
        };
      }
      errors.push(res.errorMessage ?? 'League sync failed.');
      lastErrorCode = res.errorCode;
      lastRateLimitType = res.rateLimitType ?? null;
      lastRetryAfterUtc = res.retryAfterUtc ?? null;
      if (isFatalSyncErrorCode(res.errorCode)) break;
      continue;
    }
    const parsed = parseLeaguesResponse(res.data as Parameters<typeof parseLeaguesResponse>[0]);
    if (parsed.length > 0) allEmpty = false;
    for (const comp of parsed) {
      await resolveCompetitionId(db, comp);
      competitionsSynced += 1;
    }
  }

  const ok = errors.length === 0;
  if (ok) {
    await updateProviderSyncStatus(db, encodeOkStatus(`competitions:${competitionsSynced}`, nowIso), false);
  } else if (!isRateLimitErrorCode(lastErrorCode)) {
    await updateProviderSyncStatus(db, encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]), true);
  }
  await writeSystemLog(
    db,
    ok ? 'INFO' : 'WARN',
    'api-football-sync',
    `Competitions sync completed (${competitionsSynced} updated, ${errors.length} errors).`,
    apiKey
  );
  return {
    action: 'competitions',
    ok,
    empty: ok && allEmpty && competitionsSynced === 0,
    errorCode: lastErrorCode,
    rateLimitType: lastRateLimitType,
    retryAfterUtc: lastRetryAfterUtc,
    competitionsSynced,
    errors,
  };
}

export async function runStandingsSync(
  db: D1Database,
  apiKey: string | undefined,
  targets: Array<{leagueId: number; season: number}>,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const errors: string[] = [];
  let competitionsSynced = 0;
  let teamsSynced = 0;
  let allEmpty = true;
  let lastErrorCode: ApiFootballErrorCode | undefined;
  let lastRateLimitType: RateLimitKind | null | undefined;
  let lastRetryAfterUtc: string | null | undefined;

  for (const target of targets) {
    if (!isValidPositiveInt(target.leagueId) || !isValidPositiveInt(target.season)) continue;
    const res = await apiFootballGet<unknown>(
      db,
      apiKey,
      '/standings',
      {league: target.leagueId, season: target.season},
      options
    );
    if (!res.ok) {
      if (res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key') {
        return {
          action: 'standings',
          ok: true,
          skipped: true,
          reason: res.errorCode,
          errorCode: res.errorCode,
          errors: [],
        };
      }
      errors.push(res.errorMessage ?? 'Standings sync failed.');
      lastErrorCode = res.errorCode;
      lastRateLimitType = res.rateLimitType ?? null;
      lastRetryAfterUtc = res.retryAfterUtc ?? null;
      if (isFatalSyncErrorCode(res.errorCode)) break;
      continue;
    }

    const bundles = parseStandingsResponse(res.data as Parameters<typeof parseStandingsResponse>[0]);
    if (bundles.length > 0) allEmpty = false;
    for (const bundle of bundles) {
      const saved = await persistStandingsBundle(db, bundle);
      competitionsSynced += 1;
      teamsSynced += saved.teamsSynced;
    }
  }

  const ok = errors.length === 0;
  if (ok) {
    await updateProviderSyncStatus(db, encodeOkStatus(`standings:${teamsSynced}-teams`, nowIso), false);
  } else if (!isRateLimitErrorCode(lastErrorCode)) {
    await updateProviderSyncStatus(db, encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]), true);
  }
  await writeSystemLog(
    db,
    ok ? 'INFO' : 'WARN',
    'api-football-sync',
    `Standings sync completed (${competitionsSynced} leagues, ${teamsSynced} teams, ${errors.length} errors).`,
    apiKey
  );
  return {
    action: 'standings',
    ok,
    empty: ok && allEmpty && teamsSynced === 0,
    errorCode: lastErrorCode,
    rateLimitType: lastRateLimitType,
    retryAfterUtc: lastRetryAfterUtc,
    competitionsSynced,
    teamsSynced,
    errors,
  };
}

export async function runTeamsSync(
  db: D1Database,
  apiKey: string | undefined,
  targets: Array<{leagueId: number; season: number}>,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  const nowIso = (options.now ?? new Date()).toISOString();
  const errors: string[] = [];
  let teamsSynced = 0;
  let allEmpty = true;
  let lastErrorCode: ApiFootballErrorCode | undefined;
  let lastRateLimitType: RateLimitKind | null | undefined;
  let lastRetryAfterUtc: string | null | undefined;

  for (const target of targets) {
    if (!isValidPositiveInt(target.leagueId) || !isValidPositiveInt(target.season)) continue;
    const res = await apiFootballGet<unknown>(
      db,
      apiKey,
      '/teams',
      {league: target.leagueId, season: target.season},
      options
    );
    if (!res.ok) {
      if (res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key') {
        return {
          action: 'teams',
          ok: true,
          skipped: true,
          reason: res.errorCode,
          errorCode: res.errorCode,
          errors: [],
        };
      }
      errors.push(res.errorMessage ?? 'Teams sync failed.');
      lastErrorCode = res.errorCode;
      lastRateLimitType = res.rateLimitType ?? null;
      lastRetryAfterUtc = res.retryAfterUtc ?? null;
      if (isFatalSyncErrorCode(res.errorCode)) break;
      continue;
    }

    const teams = parseTeamsResponse(res.data as Parameters<typeof parseTeamsResponse>[0]);
    if (teams.length === 0) continue;
    allEmpty = false;

    const compRow = await db
      .prepare(
        `SELECT id FROM competitions WHERE external_provider = ? AND external_id = ?`
      )
      .bind(API_FOOTBALL_PROVIDER_ID, String(target.leagueId))
      .first<{id: string}>();
    const compId =
      compRow?.id ??
      (await resolveCompetitionId(db, {
        externalId: String(target.leagueId),
        name: `League ${target.leagueId}`,
        country: 'International',
        code: `L${target.leagueId}`,
        season: String(target.season),
        logoUrl: null,
      }));

    for (const team of teams) {
      await resolveMinimalTeamId(db, compId, team);
      teamsSynced += 1;
    }
  }

  const ok = errors.length === 0;
  if (ok) {
    await updateProviderSyncStatus(db, encodeOkStatus(`teams:${teamsSynced}`, nowIso), false);
  } else if (!isRateLimitErrorCode(lastErrorCode)) {
    await updateProviderSyncStatus(db, encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]), true);
  }
  await writeSystemLog(
    db,
    ok ? 'INFO' : 'WARN',
    'api-football-sync',
    `Teams sync completed (${teamsSynced} teams, ${errors.length} errors).`,
    apiKey
  );
  return {
    action: 'teams',
    ok,
    empty: ok && allEmpty && teamsSynced === 0,
    errorCode: lastErrorCode,
    rateLimitType: lastRateLimitType,
    retryAfterUtc: lastRetryAfterUtc,
    teamsSynced,
    errors,
  };
}

export async function runFixturesSyncByDate(
  db: D1Database,
  apiKey: string | undefined,
  dateUtc: string,
  allowedCompetitionExternalIds?: Set<string>,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  if (!isValidIsoDate(dateUtc)) {
    return {
      action: 'fixtures',
      ok: false,
      errors: ['Invalid date format. Expected YYYY-MM-DD.'],
    };
  }

  const nowIso = (options.now ?? new Date()).toISOString();
  const res = await apiFootballGet<unknown>(
    db,
    apiKey,
    '/fixtures',
    {date: dateUtc},
    options
  );
  if (!res.ok) {
    if (res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key') {
      return {
        action: 'fixtures',
        ok: true,
        skipped: true,
        reason: res.errorCode,
        errorCode: res.errorCode,
        errors: [],
      };
    }
    const msg = res.errorMessage ?? 'Fixture sync failed.';
    if (!isRateLimitErrorCode(res.errorCode)) {
      await updateProviderSyncStatus(db, encodeErrorStatus(res.errorCode ?? 'api-error', nowIso, msg), true);
    }
    await writeSystemLog(db, 'WARN', 'api-football-sync', msg, apiKey);
    return {
      action: 'fixtures',
      ok: false,
      errorCode: res.errorCode,
      rateLimitType: res.rateLimitType ?? null,
      retryAfterUtc: res.retryAfterUtc ?? null,
      fixturesSynced: 0,
      errors: [msg],
    };
  }

  const fixtures = parseFixturesResponse(res.data as Parameters<typeof parseFixturesResponse>[0]);
  const saved = await persistFixtures(db, fixtures, allowedCompetitionExternalIds);

  await updateProviderSyncStatus(
    db,
    encodeOkStatus(`fixtures:${dateUtc}:${saved.fixturesSynced}`, nowIso),
    false
  );
  await writeSystemLog(
    db,
    'INFO',
    'api-football-sync',
    `Fixtures sync for ${dateUtc}: ${saved.fixturesSynced} fixtures across ${saved.competitionsTouched} competitions${fixtures.length === 0 ? ' (empty provider response)' : ''}.`,
    apiKey
  );
  return {
    action: 'fixtures',
    ok: true,
    empty: saved.fixturesSynced === 0,
    fixturesSynced: saved.fixturesSynced,
    competitionsSynced: saved.competitionsTouched,
    errors: [],
  };
}

export async function runOddsSyncByDate(
  db: D1Database,
  apiKey: string | undefined,
  dateUtc: string,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  if (!isValidIsoDate(dateUtc)) {
    return {
      action: 'odds',
      ok: false,
      errors: ['Invalid date format. Expected YYYY-MM-DD.'],
    };
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const res = await apiFootballGet<unknown>(db, apiKey, '/odds', {date: dateUtc}, options);
  if (!res.ok) {
    if (res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key') {
      return {
        action: 'odds',
        ok: true,
        skipped: true,
        reason: res.errorCode,
        errorCode: res.errorCode,
        errors: [],
      };
    }
    const msg = res.errorMessage ?? 'Odds sync failed.';
    if (!isRateLimitErrorCode(res.errorCode)) {
      await updateProviderSyncStatus(db, encodeErrorStatus(res.errorCode ?? 'api-error', nowIso, msg), true);
    }
    await writeSystemLog(db, 'WARN', 'api-football-sync', msg, apiKey);
    return {
      action: 'odds',
      ok: false,
      errorCode: res.errorCode,
      rateLimitType: res.rateLimitType ?? null,
      retryAfterUtc: res.retryAfterUtc ?? null,
      oddsSynced: 0,
      errors: [msg],
    };
  }

  const parsed = parseOddsResponse(
    res.data as Parameters<typeof parseOddsResponse>[0],
    nowIso
  );
  const oddsSynced = await persistOddsUpdates(
    db,
    parsed,
    options.minOddsCooldownMinutes ?? 60,
    now
  );
  await updateProviderSyncStatus(db, encodeOkStatus(`odds:${dateUtc}:${oddsSynced}`, nowIso), false);
  await writeSystemLog(
    db,
    'INFO',
    'api-football-sync',
    `Odds sync for ${dateUtc}: ${oddsSynced} upcoming fixtures updated.`,
    apiKey
  );
  return {
    action: 'odds',
    ok: true,
    empty: oddsSynced === 0 && parsed.length === 0,
    oddsSynced,
    errors: [],
  };
}

export async function loadActiveApiFootballCompetitions(
  db: D1Database
): Promise<Array<{leagueId: number; season: number; externalId: string}>> {
  const rows = await db
    .prepare(
      `SELECT external_id, season FROM competitions
       WHERE active = 1
         AND external_provider = ?
         AND external_id IS NOT NULL`
    )
    .bind(API_FOOTBALL_PROVIDER_ID)
    .all<{external_id: string; season: string}>();

  const out: Array<{leagueId: number; season: number; externalId: string}> = [];
  for (const r of rows.results) {
    const leagueId = Number.parseInt(r.external_id, 10);
    const season = Number.parseInt(r.season, 10);
    if (isValidPositiveInt(leagueId) && isValidPositiveInt(season)) {
      out.push({leagueId, season, externalId: r.external_id});
    }
  }
  return out;
}
