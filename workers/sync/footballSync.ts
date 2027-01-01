// Idempotent Multi-Provider D1 Sync, Deterministic Team Ratings, Prediction Engine Bridge & Settlement
// Supports API-Football v3 (primary football data) and The Odds API v4 (events, bookmaker odds, scores).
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
  parseFixturesResponse,
  parseLeaguesResponse,
  parseOddsResponse,
  parseStandingsResponse,
  parseTeamsResponse,
} from '../providers/apiFootball';
import {
  THE_ODDS_API_PROVIDER_ID,
  filterFootballCompetitions,
  matchOddsEventToFixture,
  parseOddsApiEventsResponse,
  parseOddsApiOddsResponse,
  parseOddsApiScoresResponse,
  parseOddsApiSportsResponse,
  theOddsApiGet,
} from '../providers/theOddsApi';
import {
  acquireProviderSyncLock,
  addDaysIsoDate,
  encodeErrorStatus,
  encodeOkStatus,
  ensureProviderRows,
  isFatalSyncErrorCode,
  isRateLimitErrorCode,
  isValidIsoDate,
  isValidPositiveInt,
  loadRemainingDailyAllowance,
  releaseProviderSyncLock,
  sanitizeSecret,
  sleepMs,
  type FootballProviderId,
  type NormalizedCompetition,
  type NormalizedFixture,
  type NormalizedOdds,
  type NormalizedStandingsBundle,
  type NormalizedTeamInfo,
  type ProviderErrorCode,
  type ProviderRequestOptions,
  type RateLimitKind,
} from '../providers/types';

export const MODEL_VERSION = 'elo-poisson-dc-v1';
const DEFAULT_HOME_GOALS = 1.52;
const DEFAULT_AWAY_GOALS = 1.18;
const ELO_K_FACTOR = 20;
const ELO_HOME_ADVANTAGE = 65;

/** Safe default leagues used only when an admin explicitly starts without saved competitions. */
export const DEFAULT_API_FOOTBALL_LEAGUE_IDS = [39, 140]; // Premier League, La Liga
/** Max outbound calls per single sync run to stay well below 10 req/min free-tier limits. */
const MAX_REQUESTS_PER_RUN = 8;
const DEFAULT_PRODUCTION_REQUEST_DELAY_MS = 1_200;

export interface SyncSummary {
  action: string;
  providerId: FootballProviderId;
  ok: boolean;
  skipped?: boolean;
  empty?: boolean;
  reason?: string;
  errorCode?: ProviderErrorCode;
  rateLimitType?: RateLimitKind | null;
  retryAfterUtc?: string | null;
  cooldownUntil?: string | null;
  requestsMade: number;
  recordsReceived: number;
  recordsSaved: number;
  recordsSkipped: number;
  remainingDailyAllowance?: number | null;
  competitionsSynced?: number;
  teamsSynced?: number;
  fixturesSynced?: number;
  oddsSynced?: number;
  predictionsGenerated?: number;
  skippedInsufficientData?: number;
  fixturesSettled?: number;
  prunedCacheRows?: number;
  prunedRateLimitRows?: number;
  details?: string[];
  steps?: SyncSummary[];
  errors: string[];
}

export interface SyncOptions extends ProviderRequestOptions {
  minOddsCooldownMinutes?: number;
  skipLock?: boolean;
  windowDays?: number;
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function prefixForProvider(providerId: FootballProviderId): string {
  return providerId === THE_ODDS_API_PROVIDER_ID ? 'odds' : 'apifb';
}

function makeInternalCompetitionId(providerId: FootballProviderId, externalId: string): string {
  return `${prefixForProvider(providerId)}-comp-${externalId}`;
}

function makeInternalTeamId(providerId: FootballProviderId, externalId: string): string {
  return `${prefixForProvider(providerId)}-team-${externalId}`;
}

function makeInternalFixtureId(providerId: FootballProviderId, externalId: string): string {
  return `${prefixForProvider(providerId)}-fix-${externalId}`;
}

function resolveDelayMs(options: SyncOptions): number {
  if (typeof options.requestDelayMs === 'number' && options.requestDelayMs >= 0) {
    return options.requestDelayMs;
  }
  // Never slow down unit tests that inject a mocked fetchFn
  return options.fetchFn ? 0 : DEFAULT_PRODUCTION_REQUEST_DELAY_MS;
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
  secret?: string
): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_logs (id, level, source, message, created_at)
       VALUES (?, ?, ?, ?, datetime('now'))`
    )
    .bind(crypto.randomUUID(), level, source, sanitizeSecret(message, secret))
    .run()
    .catch(() => undefined);
}

async function updateProviderSyncStatus(
  db: D1Database,
  providerId: FootballProviderId,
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
    .bind(status.slice(0, 220), providerId)
    .run()
    .catch(() => undefined);
}

async function safeRemainingAllowance(
  db: D1Database,
  providerId: FootballProviderId,
  now: Date
): Promise<number | null> {
  try {
    const info = await loadRemainingDailyAllowance(db, providerId, now.toISOString().slice(0, 10));
    return info.remaining;
  } catch {
    return null;
  }
}

async function runWithProviderLock(
  db: D1Database,
  providerId: FootballProviderId,
  action: string,
  options: SyncOptions,
  fn: () => Promise<SyncSummary>
): Promise<SyncSummary> {
  const now = options.now ?? new Date();
  if (options.skipLock) {
    return fn();
  }

  await ensureProviderRows(db);
  const lock = await acquireProviderSyncLock(db, providerId, action, 90, now);
  if (!lock.acquired) {
    const remaining = await safeRemainingAllowance(db, providerId, now);
    const isCooldown = lock.reason === 'provider-cooldown';
    return {
      action,
      providerId,
      ok: false,
      skipped: true,
      reason: lock.reason,
      errorCode: lock.reason,
      rateLimitType: isCooldown ? 'minute' : null,
      retryAfterUtc: lock.retryAfterUtc ?? null,
      cooldownUntil: isCooldown ? lock.retryAfterUtc ?? null : null,
      requestsMade: 0,
      recordsReceived: 0,
      recordsSaved: 0,
      recordsSkipped: 0,
      remainingDailyAllowance: remaining,
      errors: [
        isCooldown
          ? `Provider cooldown active until ${lock.retryAfterUtc ?? 'shortly'}. No API requests were sent.`
          : `Another synchronization is already running (lock expires ${lock.retryAfterUtc ?? 'shortly'}).`,
      ],
    };
  }

  try {
    return await fn();
  } finally {
    await releaseProviderSyncLock(db, providerId, null);
  }
}

export async function resolveCompetitionId(
  db: D1Database,
  comp: NormalizedCompetition,
  avgHomeGoals?: number,
  avgAwayGoals?: number,
  providerId: FootballProviderId = API_FOOTBALL_PROVIDER_ID
): Promise<string> {
  const existing = await db
    .prepare(
      `SELECT id FROM competitions
       WHERE external_provider = ? AND external_id = ?`
    )
    .bind(providerId, comp.externalId)
    .first<{id: string}>();

  const id = existing?.id ?? makeInternalCompetitionId(providerId, comp.externalId);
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
             season = CASE WHEN ? != '' THEN ? ELSE season END,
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
        comp.season.trim(),
        comp.season.trim(),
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
        providerId,
        comp.externalId
      )
      .run();
  }

  return id;
}

export async function resolveMinimalTeamId(
  db: D1Database,
  competitionId: string,
  team: NormalizedTeamInfo,
  providerId: FootballProviderId = API_FOOTBALL_PROVIDER_ID
): Promise<string> {
  const existing = await db
    .prepare(
      `SELECT id FROM teams
       WHERE external_provider = ? AND external_id = ?`
    )
    .bind(providerId, team.externalId)
    .first<{id: string}>();

  if (existing) {
    // Only refresh identity fields — never overwrite populated standings/ratings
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

  const id = makeInternalTeamId(providerId, team.externalId);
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
         0, 0, 0, 0.0,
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
      providerId,
      team.externalId
    )
    .run();

  return id;
}

/**
 * Persists a normalized standings bundle into `competitions` and `teams`,
 * deriving relative attack/defense strength and per-match goal rates with
 * small-sample shrinkage toward league averages.
 * Never overwrites existing populated team standings with zero-played rows.
 */
export async function persistStandingsBundle(
  db: D1Database,
  bundle: NormalizedStandingsBundle,
  providerId: FootballProviderId = API_FOOTBALL_PROVIDER_ID
): Promise<{competitionId: string; teamsSynced: number; teamsSkipped: number}> {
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
    avgAwayGoals,
    providerId
  );

  const prior = 4;
  let teamsSynced = 0;
  let teamsSkipped = 0;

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

    const hasSplits = t.homePlayed > 0 && t.awayPlayed > 0;
    const matchDepth = clamp(t.matchesPlayed / 15, 0, 1);
    const sampleCompleteness =
      t.matchesPlayed > 0
        ? Number(clamp(0.25 + matchDepth * 0.55 + (hasSplits ? 0.2 : 0), 0.25, 0.95).toFixed(2))
        : 0;

    const existing = await db
      .prepare(
        `SELECT id, matches_played FROM teams
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(providerId, t.externalId)
      .first<{id: string; matches_played: number}>();

    if (existing) {
      // Never overwrite populated standings with an empty zero-played record
      if (existing.matches_played > 0 && t.matchesPlayed === 0) {
        teamsSkipped += 1;
        continue;
      }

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
               recent_form = CASE WHEN ? != '' THEN ? ELSE recent_form END,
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
          makeInternalTeamId(providerId, t.externalId),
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
          providerId,
          t.externalId
        )
        .run();
    }

    teamsSynced += 1;
  }

  return {competitionId, teamsSynced, teamsSkipped};
}

/**
 * Idempotently upserts normalized fixtures into D1. Never downgrades a FINISHED
 * fixture back to SCHEDULED/LIVE and never wipes existing non-null venue/scores.
 */
export async function persistFixtures(
  db: D1Database,
  fixtures: NormalizedFixture[],
  allowedCompetitionExternalIds?: Set<string>,
  providerId: FootballProviderId = API_FOOTBALL_PROVIDER_ID
): Promise<{fixturesSynced: number; fixturesSkipped: number; competitionsTouched: number}> {
  const touchedComps = new Set<string>();
  let fixturesSynced = 0;
  let fixturesSkipped = 0;

  for (const fx of fixtures) {
    if (
      allowedCompetitionExternalIds &&
      allowedCompetitionExternalIds.size > 0 &&
      !allowedCompetitionExternalIds.has(fx.competitionExternalId)
    ) {
      fixturesSkipped += 1;
      continue;
    }

    const compId = await resolveCompetitionId(
      db,
      {
        externalId: fx.competitionExternalId,
        name: fx.competitionName,
        country: fx.competitionCountry,
        code:
          fx.competitionName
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
      },
      undefined,
      undefined,
      providerId
    );
    touchedComps.add(compId);

    const homeTeamId = await resolveMinimalTeamId(
      db,
      compId,
      {
        externalId: fx.homeTeamExternalId,
        name: fx.homeTeamName,
        shortName: fx.homeTeamName
          .replace(/[^A-Za-z0-9\s]/g, ' ')
          .trim()
          .slice(0, 3)
          .toUpperCase(),
        logoUrl: fx.homeTeamLogoUrl,
      },
      providerId
    );

    const awayTeamId = await resolveMinimalTeamId(
      db,
      compId,
      {
        externalId: fx.awayTeamExternalId,
        name: fx.awayTeamName,
        shortName: fx.awayTeamName
          .replace(/[^A-Za-z0-9\s]/g, ' ')
          .trim()
          .slice(0, 3)
          .toUpperCase(),
        logoUrl: fx.awayTeamLogoUrl,
      },
      providerId
    );

    const existing = await db
      .prepare(
        `SELECT id, status FROM fixtures
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(providerId, fx.externalId)
      .first<{id: string; status: string}>();

    if (existing) {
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
          makeInternalFixtureId(providerId, fx.externalId),
          compId,
          homeTeamId,
          awayTeamId,
          fx.kickoffUtc,
          fx.matchday,
          fx.status,
          fx.homeScore,
          fx.awayScore,
          fx.venue,
          providerId,
          providerId,
          fx.externalId
        )
        .run();
    }

    fixturesSynced += 1;
  }

  return {fixturesSynced, fixturesSkipped, competitionsTouched: touchedComps.size};
}

/**
 * Updates pre-match market odds for matching fixtures without overwriting existing
 * non-null odds with null or modifying finished matches.
 */
export async function persistOddsUpdates(
  db: D1Database,
  oddsList: NormalizedOdds[],
  cooldownMinutes = 60,
  now = new Date(),
  providerId: FootballProviderId = API_FOOTBALL_PROVIDER_ID
): Promise<number> {
  const cooldownCutoffMs = now.getTime() - Math.max(0, cooldownMinutes) * 60_000;
  let updated = 0;

  for (const o of oddsList) {
    const fx = await db
      .prepare(
        `SELECT id, status, odds_updated_at FROM fixtures
         WHERE external_provider = ? AND external_id = ?`
      )
      .bind(providerId, o.fixtureExternalId)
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
 * fixtures ONLY when BOTH teams have real match history (`matchesPlayed >= 1`).
 * Uses `predictMatch()` from `src/engine/statistics.ts` verbatim.
 */
export async function generatePredictionsDetailed(
  db: D1Database
): Promise<{
  predictionsGenerated: number;
  skippedInsufficientData: number;
  totalEligibleChecked: number;
}> {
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
      sampleCompleteness: Number(r.h_comp ?? 0),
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
      sampleCompleteness: Number(r.a_comp ?? 0),
    };

    // Never invent predictions unless BOTH teams have actual recorded match stats
    if (home.matchesPlayed < 1 || away.matchesPlayed < 1) {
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

  return {
    predictionsGenerated: count,
    skippedInsufficientData,
    totalEligibleChecked: rows.results.length,
  };
}

export async function generatePredictionsForScheduledFixtures(
  db: D1Database
): Promise<number> {
  const result = await generatePredictionsDetailed(db);
  return result.predictionsGenerated;
}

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

// ---------- API-Football Orchestrators ----------

export async function runCompetitionsSync(
  db: D1Database,
  apiKey: string | undefined,
  leagueIds: number[],
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'competitions', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let competitionsSynced = 0;
    let recordsSkipped = 0;
    let allEmpty = true;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRateLimitType: RateLimitKind | null | undefined;
    let lastRetryAfterUtc: string | null | undefined;

    for (const leagueId of leagueIds.slice(0, MAX_REQUESTS_PER_RUN)) {
      if (!isValidPositiveInt(leagueId)) {
        recordsSkipped += 1;
        continue;
      }
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);

      // Query WITHOUT current=true so we capture BOTH the current season and all available seasons
      requestsMade += 1;
      const res = await apiFootballGet<unknown>(db, apiKey, '/leagues', {id: leagueId}, options);
      if (!res.ok) {
        errors.push(`League ${leagueId}: ${res.errorMessage ?? 'League sync failed.'}`);
        lastErrorCode = res.errorCode;
        lastRateLimitType = res.rateLimitType ?? null;
        lastRetryAfterUtc = res.retryAfterUtc ?? null;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      recordsReceived += res.data.length;
      const parsed = parseLeaguesResponse(res.data as Parameters<typeof parseLeaguesResponse>[0]);
      if (parsed.length === 0) {
        details.push(`League ${leagueId}: provider returned 0 competition records.`);
        continue;
      }
      allEmpty = false;
      for (const comp of parsed) {
        await resolveCompetitionId(db, comp, undefined, undefined, API_FOOTBALL_PROVIDER_ID);
        competitionsSynced += 1;
        const seasonsPreview =
          comp.availableSeasons && comp.availableSeasons.length > 0
            ? comp.availableSeasons.slice(0, 6).join(', ')
            : comp.season;
        details.push(`${comp.name} (ID ${comp.externalId}) -> active season ${comp.season} [available: ${seasonsPreview}]`);
      }
    }

    const ok = errors.length === 0;
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (ok && competitionsSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`competitions:${competitionsSynced}`, nowIso),
        false
      );
    } else if (!ok && !isRateLimitErrorCode(lastErrorCode)) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]),
        true
      );
    }
    await writeSystemLog(
      db,
      ok ? 'INFO' : 'WARN',
      'api-football-sync',
      `Competitions sync: req=${requestsMade}, recv=${recordsReceived}, saved=${competitionsSynced}, err=${errors.length}${errors[0] ? ` (${errors[0]})` : ''}`,
      apiKey
    );
    return {
      action: 'competitions',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok,
      empty: ok && allEmpty && competitionsSynced === 0,
      errorCode: lastErrorCode,
      rateLimitType: lastRateLimitType,
      retryAfterUtc: lastRetryAfterUtc,
      cooldownUntil: isRateLimitErrorCode(lastErrorCode) ? lastRetryAfterUtc ?? null : null,
      requestsMade,
      recordsReceived,
      recordsSaved: competitionsSynced,
      recordsSkipped,
      remainingDailyAllowance: remaining,
      competitionsSynced,
      details,
      errors,
    };
  });
}

export async function runStandingsSync(
  db: D1Database,
  apiKey: string | undefined,
  targets: Array<{leagueId: number; season: number}>,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'standings', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let competitionsSynced = 0;
    let teamsSynced = 0;
    let recordsSkipped = 0;
    let allEmpty = true;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRateLimitType: RateLimitKind | null | undefined;
    let lastRetryAfterUtc: string | null | undefined;

    for (const target of targets.slice(0, MAX_REQUESTS_PER_RUN)) {
      if (!isValidPositiveInt(target.leagueId) || !isValidPositiveInt(target.season)) {
        recordsSkipped += 1;
        continue;
      }
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);

      requestsMade += 1;
      const res = await apiFootballGet<unknown>(
        db,
        apiKey,
        '/standings',
        {league: target.leagueId, season: target.season},
        options
      );
      if (!res.ok) {
        errors.push(
          `League ${target.leagueId} (season ${target.season}): ${res.errorMessage ?? 'Standings sync failed.'}`
        );
        lastErrorCode = res.errorCode;
        lastRateLimitType = res.rateLimitType ?? null;
        lastRetryAfterUtc = res.retryAfterUtc ?? null;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      const bundles = parseStandingsResponse(
        res.data as Parameters<typeof parseStandingsResponse>[0]
      );
      const rawTeamsCount = bundles.reduce((acc, b) => acc + b.teams.length, 0);
      recordsReceived += rawTeamsCount;
      if (bundles.length === 0 || rawTeamsCount === 0) {
        details.push(
          `League ${target.leagueId} (season ${target.season}): API returned 0 standings rows (season may be unavailable or have no table yet).`
        );
        continue;
      }
      allEmpty = false;
      for (const bundle of bundles) {
        const saved = await persistStandingsBundle(db, bundle, API_FOOTBALL_PROVIDER_ID);
        competitionsSynced += 1;
        teamsSynced += saved.teamsSynced;
        recordsSkipped += saved.teamsSkipped;
        details.push(
          `${bundle.competition.name} (season ${bundle.competition.season}): saved ${saved.teamsSynced} teams${saved.teamsSkipped ? `, skipped ${saved.teamsSkipped}` : ''}.`
        );
      }
    }

    const ok = errors.length === 0;
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (ok && teamsSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`standings:${teamsSynced}-teams`, nowIso),
        false
      );
    } else if (!ok && !isRateLimitErrorCode(lastErrorCode)) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]),
        true
      );
    }
    await writeSystemLog(
      db,
      ok ? 'INFO' : 'WARN',
      'api-football-sync',
      `Standings sync: req=${requestsMade}, recv=${recordsReceived}, saved=${teamsSynced}, err=${errors.length}${errors[0] ? ` (${errors[0]})` : ''}`,
      apiKey
    );
    return {
      action: 'standings',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok,
      empty: ok && allEmpty && teamsSynced === 0,
      errorCode: lastErrorCode,
      rateLimitType: lastRateLimitType,
      retryAfterUtc: lastRetryAfterUtc,
      cooldownUntil: isRateLimitErrorCode(lastErrorCode) ? lastRetryAfterUtc ?? null : null,
      requestsMade,
      recordsReceived,
      recordsSaved: teamsSynced,
      recordsSkipped,
      remainingDailyAllowance: remaining,
      competitionsSynced,
      teamsSynced,
      details,
      errors,
    };
  });
}

export async function runTeamsSync(
  db: D1Database,
  apiKey: string | undefined,
  targets: Array<{leagueId: number; season: number}>,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'teams', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let teamsSynced = 0;
    let recordsSkipped = 0;
    let allEmpty = true;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRateLimitType: RateLimitKind | null | undefined;
    let lastRetryAfterUtc: string | null | undefined;

    for (const target of targets.slice(0, MAX_REQUESTS_PER_RUN)) {
      if (!isValidPositiveInt(target.leagueId) || !isValidPositiveInt(target.season)) {
        recordsSkipped += 1;
        continue;
      }
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);

      requestsMade += 1;
      const res = await apiFootballGet<unknown>(
        db,
        apiKey,
        '/teams',
        {league: target.leagueId, season: target.season},
        options
      );
      if (!res.ok) {
        errors.push(
          `League ${target.leagueId} (season ${target.season}): ${res.errorMessage ?? 'Teams sync failed.'}`
        );
        lastErrorCode = res.errorCode;
        lastRateLimitType = res.rateLimitType ?? null;
        lastRetryAfterUtc = res.retryAfterUtc ?? null;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      recordsReceived += res.data.length;
      const teams = parseTeamsResponse(res.data as Parameters<typeof parseTeamsResponse>[0]);
      if (teams.length === 0) {
        details.push(
          `League ${target.leagueId} (season ${target.season}): API returned 0 team records.`
        );
        continue;
      }
      allEmpty = false;

      const compRow = await db
        .prepare(
          `SELECT id FROM competitions WHERE external_provider = ? AND external_id = ?`
        )
        .bind(API_FOOTBALL_PROVIDER_ID, String(target.leagueId))
        .first<{id: string}>();
      const compId =
        compRow?.id ??
        (await resolveCompetitionId(
          db,
          {
            externalId: String(target.leagueId),
            name: `League ${target.leagueId}`,
            country: 'International',
            code: `L${target.leagueId}`,
            season: String(target.season),
            logoUrl: null,
          },
          undefined,
          undefined,
          API_FOOTBALL_PROVIDER_ID
        ));

      for (const team of teams) {
        await resolveMinimalTeamId(db, compId, team, API_FOOTBALL_PROVIDER_ID);
        teamsSynced += 1;
      }
      details.push(`League ${target.leagueId} (season ${target.season}): saved ${teams.length} teams.`);
    }

    const ok = errors.length === 0;
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (ok && teamsSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`teams:${teamsSynced}`, nowIso),
        false
      );
    } else if (!ok && !isRateLimitErrorCode(lastErrorCode)) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]),
        true
      );
    }
    await writeSystemLog(
      db,
      ok ? 'INFO' : 'WARN',
      'api-football-sync',
      `Teams sync: req=${requestsMade}, recv=${recordsReceived}, saved=${teamsSynced}, err=${errors.length}${errors[0] ? ` (${errors[0]})` : ''}`,
      apiKey
    );
    return {
      action: 'teams',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok,
      empty: ok && allEmpty && teamsSynced === 0,
      errorCode: lastErrorCode,
      rateLimitType: lastRateLimitType,
      retryAfterUtc: lastRetryAfterUtc,
      cooldownUntil: isRateLimitErrorCode(lastErrorCode) ? lastRetryAfterUtc ?? null : null,
      requestsMade,
      recordsReceived,
      recordsSaved: teamsSynced,
      recordsSkipped,
      remainingDailyAllowance: remaining,
      teamsSynced,
      details,
      errors,
    };
  });
}

/**
 * Fetches upcoming/scheduled fixtures for specific tracked `(leagueId, season)`
 * pairs over a date range (`from`..`to`), preventing wasted calls on empty single days.
 */
export async function runFixturesSyncByLeagueWindow(
  db: D1Database,
  apiKey: string | undefined,
  targets: Array<{leagueId: number; season: number}>,
  startDateUtc: string,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  if (!isValidIsoDate(startDateUtc)) {
    return {
      action: 'fixtures',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok: false,
      requestsMade: 0,
      recordsReceived: 0,
      recordsSaved: 0,
      recordsSkipped: 0,
      errors: ['Invalid date format. Expected YYYY-MM-DD.'],
    };
  }

  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'fixtures', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const delayMs = resolveDelayMs(options);
    const windowDays = clamp(options.windowDays ?? 7, 1, 14);
    const endDateUtc = addDaysIsoDate(startDateUtc, windowDays);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let fixturesSynced = 0;
    let recordsSkipped = 0;
    let competitionsTouched = 0;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRateLimitType: RateLimitKind | null | undefined;
    let lastRetryAfterUtc: string | null | undefined;

    for (const target of targets.slice(0, MAX_REQUESTS_PER_RUN)) {
      if (!isValidPositiveInt(target.leagueId) || !isValidPositiveInt(target.season)) {
        recordsSkipped += 1;
        continue;
      }
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);

      requestsMade += 1;
      const res = await apiFootballGet<unknown>(
        db,
        apiKey,
        '/fixtures',
        {
          league: target.leagueId,
          season: target.season,
          from: startDateUtc,
          to: endDateUtc,
        },
        options
      );
      if (!res.ok) {
        errors.push(
          `League ${target.leagueId} (season ${target.season}, ${startDateUtc}..${endDateUtc}): ${res.errorMessage ?? 'Fixture sync failed.'}`
        );
        lastErrorCode = res.errorCode;
        lastRateLimitType = res.rateLimitType ?? null;
        lastRetryAfterUtc = res.retryAfterUtc ?? null;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      recordsReceived += res.data.length;
      const fixtures = parseFixturesResponse(
        res.data as Parameters<typeof parseFixturesResponse>[0]
      );
      const invalidCount = Math.max(0, res.data.length - fixtures.length);
      const saved = await persistFixtures(
        db,
        fixtures,
        new Set([String(target.leagueId)]),
        API_FOOTBALL_PROVIDER_ID
      );
      fixturesSynced += saved.fixturesSynced;
      recordsSkipped += saved.fixturesSkipped + invalidCount;
      competitionsTouched += saved.competitionsTouched;
      details.push(
        `League ${target.leagueId} (season ${target.season}, ${startDateUtc}..${endDateUtc}): recv=${res.data.length}, saved=${saved.fixturesSynced}.`
      );
    }

    const ok = errors.length === 0;
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (ok && fixturesSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`fixtures:${startDateUtc}:${fixturesSynced}`, nowIso),
        false
      );
    } else if (!ok && !isRateLimitErrorCode(lastErrorCode)) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]),
        true
      );
    }
    await writeSystemLog(
      db,
      ok ? 'INFO' : 'WARN',
      'api-football-sync',
      `Fixtures sync (${startDateUtc}..${endDateUtc}): req=${requestsMade}, recv=${recordsReceived}, saved=${fixturesSynced}, skipped=${recordsSkipped}, err=${errors.length}${errors[0] ? ` (${errors[0]})` : ''}`,
      apiKey
    );
    return {
      action: 'fixtures',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok,
      empty: ok && fixturesSynced === 0,
      errorCode: lastErrorCode,
      rateLimitType: lastRateLimitType,
      retryAfterUtc: lastRetryAfterUtc,
      cooldownUntil: isRateLimitErrorCode(lastErrorCode) ? lastRetryAfterUtc ?? null : null,
      requestsMade,
      recordsReceived,
      recordsSaved: fixturesSynced,
      recordsSkipped,
      remainingDailyAllowance: remaining,
      fixturesSynced,
      competitionsSynced: competitionsTouched,
      details,
      errors,
    };
  });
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
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok: false,
      requestsMade: 0,
      recordsReceived: 0,
      recordsSaved: 0,
      recordsSkipped: 0,
      errors: ['Invalid date format. Expected YYYY-MM-DD.'],
    };
  }

  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'fixtures', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const res = await apiFootballGet<unknown>(
      db,
      apiKey,
      '/fixtures',
      {date: dateUtc},
      options
    );
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (!res.ok) {
      const msg = res.errorMessage ?? 'Fixture sync failed.';
      if (!isRateLimitErrorCode(res.errorCode)) {
        await updateProviderSyncStatus(
          db,
          API_FOOTBALL_PROVIDER_ID,
          encodeErrorStatus(res.errorCode ?? 'api-error', nowIso, msg),
          true
        );
      }
      await writeSystemLog(db, 'WARN', 'api-football-sync', msg, apiKey);
      return {
        action: 'fixtures',
        providerId: API_FOOTBALL_PROVIDER_ID,
        ok: false,
        skipped: res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key',
        reason: res.errorCode,
        errorCode: res.errorCode,
        rateLimitType: res.rateLimitType ?? null,
        retryAfterUtc: res.retryAfterUtc ?? null,
        cooldownUntil: isRateLimitErrorCode(res.errorCode) ? res.retryAfterUtc ?? null : null,
        requestsMade: 1,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        remainingDailyAllowance: remaining,
        fixturesSynced: 0,
        errors: [msg],
      };
    }

    const fixtures = parseFixturesResponse(
      res.data as Parameters<typeof parseFixturesResponse>[0]
    );
    const invalidCount = Math.max(0, res.data.length - fixtures.length);
    const saved = await persistFixtures(
      db,
      fixtures,
      allowedCompetitionExternalIds,
      API_FOOTBALL_PROVIDER_ID
    );
    const totalSkipped = saved.fixturesSkipped + invalidCount;

    if (saved.fixturesSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`fixtures:${dateUtc}:${saved.fixturesSynced}`, nowIso),
        false
      );
    }
    await writeSystemLog(
      db,
      'INFO',
      'api-football-sync',
      `Fixtures sync for ${dateUtc}: req=1, recv=${res.data.length}, saved=${saved.fixturesSynced}, skipped=${totalSkipped} across ${saved.competitionsTouched} competitions.`,
      apiKey
    );
    return {
      action: 'fixtures',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok: true,
      empty: saved.fixturesSynced === 0,
      requestsMade: 1,
      recordsReceived: res.data.length,
      recordsSaved: saved.fixturesSynced,
      recordsSkipped: totalSkipped,
      remainingDailyAllowance: remaining,
      fixturesSynced: saved.fixturesSynced,
      competitionsSynced: saved.competitionsTouched,
      details: [
        res.data.length === 0
          ? `API returned 0 fixtures on ${dateUtc}.`
          : `API returned ${res.data.length} fixtures on ${dateUtc}; ${saved.fixturesSynced} matched tracked leagues (${totalSkipped} filtered/invalid).`,
      ],
      errors: [],
    };
  });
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
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok: false,
      requestsMade: 0,
      recordsReceived: 0,
      recordsSaved: 0,
      recordsSkipped: 0,
      errors: ['Invalid date format. Expected YYYY-MM-DD.'],
    };
  }

  return runWithProviderLock(db, API_FOOTBALL_PROVIDER_ID, 'odds', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const res = await apiFootballGet<unknown>(db, apiKey, '/odds', {date: dateUtc}, options);
    const remaining = await safeRemainingAllowance(db, API_FOOTBALL_PROVIDER_ID, now);
    if (!res.ok) {
      const msg = res.errorMessage ?? 'Odds sync failed.';
      if (!isRateLimitErrorCode(res.errorCode)) {
        await updateProviderSyncStatus(
          db,
          API_FOOTBALL_PROVIDER_ID,
          encodeErrorStatus(res.errorCode ?? 'api-error', nowIso, msg),
          true
        );
      }
      await writeSystemLog(db, 'WARN', 'api-football-sync', msg, apiKey);
      return {
        action: 'odds',
        providerId: API_FOOTBALL_PROVIDER_ID,
        ok: false,
        skipped: res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key',
        reason: res.errorCode,
        errorCode: res.errorCode,
        rateLimitType: res.rateLimitType ?? null,
        retryAfterUtc: res.retryAfterUtc ?? null,
        cooldownUntil: isRateLimitErrorCode(res.errorCode) ? res.retryAfterUtc ?? null : null,
        requestsMade: 1,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        remainingDailyAllowance: remaining,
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
      now,
      API_FOOTBALL_PROVIDER_ID
    );
    if (oddsSynced > 0) {
      await updateProviderSyncStatus(
        db,
        API_FOOTBALL_PROVIDER_ID,
        encodeOkStatus(`odds:${dateUtc}:${oddsSynced}`, nowIso),
        false
      );
    }
    await writeSystemLog(
      db,
      'INFO',
      'api-football-sync',
      `Odds sync for ${dateUtc}: req=1, recv=${res.data.length}, saved=${oddsSynced}.`,
      apiKey
    );
    return {
      action: 'odds',
      providerId: API_FOOTBALL_PROVIDER_ID,
      ok: true,
      empty: oddsSynced === 0 && parsed.length === 0,
      requestsMade: 1,
      recordsReceived: res.data.length,
      recordsSaved: oddsSynced,
      recordsSkipped: Math.max(0, parsed.length - oddsSynced),
      remainingDailyAllowance: remaining,
      oddsSynced,
      errors: [],
    };
  });
}

// ---------- The Odds API v4 Orchestrators (Dynamic Sports, Events, Odds & Scores) ----------

async function loadFixtureMatchCandidates(db: D1Database): Promise<
  Array<{
    id: string;
    homeTeamName: string;
    awayTeamName: string;
    kickoffUtc: string;
    competitionName: string;
    status: string;
    homeScore: number | null;
    awayScore: number | null;
  }>
> {
  const rows = await db
    .prepare(
      `SELECT f.id, f.kickoff_utc, f.status, f.home_score, f.away_score,
              ht.name AS home_name, at.name AS away_name, c.name AS comp_name
       FROM fixtures f
       JOIN teams ht ON ht.id = f.home_team_id
       JOIN teams at ON at.id = f.away_team_id
       JOIN competitions c ON c.id = f.competition_id
       WHERE f.kickoff_utc >= datetime('now', '-3 days')
         AND f.kickoff_utc <= datetime('now', '+21 days')`
    )
    .all<{
      id: string;
      kickoff_utc: string;
      status: string;
      home_score: number | null;
      away_score: number | null;
      home_name: string;
      away_name: string;
      comp_name: string;
    }>();

  return rows.results.map((r) => ({
    id: r.id,
    homeTeamName: r.home_name,
    awayTeamName: r.away_name,
    kickoffUtc: r.kickoff_utc,
    competitionName: r.comp_name,
    status: r.status,
    homeScore: r.home_score,
    awayScore: r.away_score,
  }));
}

export async function runTheOddsApiSportsSync(
  db: D1Database,
  apiKey: string | undefined,
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, THE_ODDS_API_PROVIDER_ID, 'sports', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const res = await theOddsApiGet<unknown>(db, apiKey, '/v4/sports', {all: 'true'}, options);
    const remaining = await safeRemainingAllowance(db, THE_ODDS_API_PROVIDER_ID, now);

    if (!res.ok) {
      const msg = res.errorMessage ?? 'The Odds API sports discovery failed.';
      if (!isRateLimitErrorCode(res.errorCode)) {
        await updateProviderSyncStatus(
          db,
          THE_ODDS_API_PROVIDER_ID,
          encodeErrorStatus(res.errorCode ?? 'api-error', nowIso, msg),
          true
        );
      }
      await writeSystemLog(db, 'WARN', 'the-odds-api-sync', msg, apiKey);
      return {
        action: 'sports',
        providerId: THE_ODDS_API_PROVIDER_ID,
        ok: false,
        skipped: res.errorCode === 'provider-disabled' || res.errorCode === 'missing-api-key',
        reason: res.errorCode,
        errorCode: res.errorCode,
        rateLimitType: res.rateLimitType ?? null,
        retryAfterUtc: res.retryAfterUtc ?? null,
        cooldownUntil: isRateLimitErrorCode(res.errorCode) ? res.retryAfterUtc ?? null : null,
        requestsMade: 0,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        remainingDailyAllowance: res.requestsRemaining ?? remaining,
        competitionsSynced: 0,
        errors: [msg],
      };
    }

    const allSports = parseOddsApiSportsResponse(res.data);

    let saved = 0;
    let footballCount = 0;
    let activeCount = 0;
    let inactiveCount = 0;
    for (const sport of allSports) {
      const isFootball = sport.group.toLowerCase() === 'soccer' ? 1 : 0;
      if (isFootball) footballCount += 1;
      if (sport.active) activeCount += 1;
      else inactiveCount += 1;

      await db
        .prepare(
          `INSERT INTO provider_sports_catalog (
             provider_id, sport_key, sport_group, title, description,
             active, has_outrights, enabled, public_visible, is_football, discovered_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(provider_id, sport_key) DO UPDATE SET
             sport_group = excluded.sport_group,
             title = excluded.title,
             description = excluded.description,
             active = excluded.active,
             has_outrights = excluded.has_outrights,
             is_football = excluded.is_football,
             discovered_at = excluded.discovered_at`
        )
        .bind(
          THE_ODDS_API_PROVIDER_ID,
          sport.key,
          sport.group,
          sport.title,
          sport.description,
          sport.active ? 1 : 0,
          sport.has_outrights ? 1 : 0,
          isFootball ? 1 : 0,
          0,
          isFootball,
          nowIso
        )
        .run();
      saved += 1;
    }

    if (saved > 0) {
      await updateProviderSyncStatus(
        db,
        THE_ODDS_API_PROVIDER_ID,
        encodeOkStatus(`sports:${saved}`, nowIso),
        false
      );
    }
    await writeSystemLog(
      db,
      'INFO',
      'the-odds-api-sync',
      `Discovered ${saved} sports/competitions via /v4/sports?all=true (active=${activeCount}, out-of-season=${inactiveCount}, football=${footballCount}). Odds quota not consumed.`,
      apiKey
    );

    return {
      action: 'sports',
      providerId: THE_ODDS_API_PROVIDER_ID,
      ok: true,
      empty: saved === 0,
      requestsMade: 0,
      recordsReceived: allSports.length,
      recordsSaved: saved,
      recordsSkipped: 0,
      remainingDailyAllowance: res.requestsRemaining ?? remaining,
      competitionsSynced: footballCount,
      details: [
        `Discovered ${saved} total sports/competitions (${activeCount} active, ${inactiveCount} out-of-season, ${footballCount} football). Sports discovery did not consume odds quota.${typeof res.requestsRemaining === 'number' ? ` Odds requests remaining: ${res.requestsRemaining}.` : ''}`,
      ],
      errors: [],
    };
  });
}

async function resolveOddsSportKeys(
  db: D1Database,
  requestedKeys?: string[]
): Promise<string[]> {
  if (requestedKeys && requestedKeys.length > 0) {
    return requestedKeys
      .map((k) => k.trim())
      .filter((k) => /^[a-z0-9_.-]+$/i.test(k))
      .slice(0, 6);
  }
  const rows = await db
    .prepare(
      `SELECT sport_key FROM provider_sports_catalog
       WHERE provider_id = ? AND active = 1 AND enabled = 1 AND is_football = 1 AND has_outrights = 0
       ORDER BY title ASC
       LIMIT 6`
    )
    .bind(THE_ODDS_API_PROVIDER_ID)
    .all<{sport_key: string}>()
    .catch(() => ({results: [] as Array<{sport_key: string}>}));
  if (rows.results.length > 0) return rows.results.map((r) => r.sport_key);
  return [];
}

export async function runTheOddsApiEventsSync(
  db: D1Database,
  apiKey: string | undefined,
  sportKeys: string[] = [],
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, THE_ODDS_API_PROVIDER_ID, 'events', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const keys = await resolveOddsSportKeys(db, sportKeys);
    if (keys.length === 0) {
      return {
        action: 'events',
        providerId: THE_ODDS_API_PROVIDER_ID,
        ok: false,
        skipped: true,
        reason: 'no-sports-discovered',
        requestsMade: 0,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        errors: ['No active football sport keys found. Run "Discover Sports" first or provide sport keys.'],
      };
    }

    const candidates = await loadFixtureMatchCandidates(db);
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let matchedCount = 0;
    let ambiguousSkipped = 0;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRemaining: number | null = null;

    for (const sportKey of keys) {
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);
      requestsMade += 1;
      const res = await theOddsApiGet<unknown>(
        db,
        apiKey,
        `/v4/sports/${sportKey}/events`,
        {},
        options
      );
      if (typeof res.requestsRemaining === 'number') lastRemaining = res.requestsRemaining;
      if (!res.ok) {
        errors.push(`${sportKey}: ${res.errorMessage ?? 'Events sync failed.'}`);
        lastErrorCode = res.errorCode;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      const events = parseOddsApiEventsResponse(res.data);
      recordsReceived += events.length;
      for (const ev of events) {
        const matchedFixtureId = matchOddsEventToFixture(
          {
            homeTeam: ev.home_team,
            awayTeam: ev.away_team,
            kickoffUtc: ev.commence_time,
            sportKey: ev.sport_key,
          },
          candidates
        );
        if (matchedFixtureId) matchedCount += 1;
        else ambiguousSkipped += 1;
      }
      details.push(`${sportKey}: ${events.length} event(s) checked, ${matchedCount} safely matched.`);
    }

    const ok = errors.length === 0;
    const remaining = lastRemaining ?? (await safeRemainingAllowance(db, THE_ODDS_API_PROVIDER_ID, now));
    return {
      action: 'events',
      providerId: THE_ODDS_API_PROVIDER_ID,
      ok,
      empty: ok && recordsReceived === 0,
      errorCode: lastErrorCode,
      requestsMade,
      recordsReceived,
      recordsSaved: matchedCount,
      recordsSkipped: ambiguousSkipped,
      remainingDailyAllowance: remaining,
      details,
      errors,
    };
  });
}

export async function runTheOddsApiOddsSync(
  db: D1Database,
  apiKey: string | undefined,
  sportKeys: string[] = [],
  options: SyncOptions & {regions?: string; markets?: string; bookmakers?: string} = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, THE_ODDS_API_PROVIDER_ID, 'odds', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const keys = await resolveOddsSportKeys(db, sportKeys);
    if (keys.length === 0) {
      return {
        action: 'odds',
        providerId: THE_ODDS_API_PROVIDER_ID,
        ok: false,
        skipped: true,
        reason: 'no-sports-discovered',
        requestsMade: 0,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        errors: ['No active football sport keys found. Run "Discover Sports" first or provide sport keys.'],
      };
    }

    const validRegions = ['uk', 'eu', 'us', 'us2', 'au'];
    const regionList = (options.regions ?? 'eu,uk')
      .split(',')
      .map((r) => r.trim().toLowerCase())
      .filter((r) => validRegions.includes(r));
    const regions = regionList.length > 0 ? Array.from(new Set(regionList)).join(',') : 'eu,uk';
    const markets = options.markets?.trim() || 'h2h,totals,spreads';
    const bookmakersParam = options.bookmakers?.trim()
      ? options.bookmakers
          .split(',')
          .map((b) => b.trim().toLowerCase())
          .filter((b) => /^[a-z0-9_-]+$/.test(b))
          .join(',')
      : '';
    const candidates = await loadFixtureMatchCandidates(db);
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let snapshotsSaved = 0;
    let fixturesUpdated = 0;
    let unmatchedSkipped = 0;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRemaining: number | null = null;
    const touchedFixtureIds = new Set<string>();
    const seenBookmakers = new Map<string, {title: string; markets: Set<string>}>();

    for (const sportKey of keys) {
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);
      requestsMade += 1;
      const queryParams: Record<string, string | number> = {
        regions,
        markets,
        oddsFormat: 'decimal',
      };
      if (bookmakersParam) queryParams.bookmakers = bookmakersParam;
      const res = await theOddsApiGet<unknown>(
        db,
        apiKey,
        `/v4/sports/${sportKey}/odds`,
        queryParams,
        options
      );
      if (typeof res.requestsRemaining === 'number') lastRemaining = res.requestsRemaining;
      if (!res.ok) {
        errors.push(`${sportKey}: ${res.errorMessage ?? 'Odds sync failed.'}`);
        lastErrorCode = res.errorCode;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      const normalizedMarkets = parseOddsApiOddsResponse(res.data);
      recordsReceived += normalizedMarkets.length;

      for (const m of normalizedMarkets) {
        const bkEntry = seenBookmakers.get(m.bookmakerKey) ?? {
          title: m.bookmakerTitle,
          markets: new Set<string>(),
        };
        bkEntry.markets.add(m.marketKey);
        seenBookmakers.set(m.bookmakerKey, bkEntry);

        const matchedFixtureId = matchOddsEventToFixture(
          {
            homeTeam: m.homeTeam,
            awayTeam: m.awayTeam,
            kickoffUtc: m.kickoffUtc,
            sportKey: m.sportKey,
          },
          candidates
        );
        if (!matchedFixtureId) unmatchedSkipped += 1;

        await db
          .prepare(
            `INSERT INTO provider_odds_snapshots (
               id, fixture_id, provider_id, provider_event_id, sport_key,
               home_team, away_team, kickoff_utc, bookmaker_key, bookmaker_title, market_key,
               home_odds, draw_odds, away_odds, over25_odds, under25_odds,
               handicap_line, handicap_home_odds, handicap_away_odds,
               outcomes_json, source_updated_at, fetched_at
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(provider_id, provider_event_id, bookmaker_key, market_key) DO UPDATE SET
               fixture_id = COALESCE(excluded.fixture_id, provider_odds_snapshots.fixture_id),
               home_odds = COALESCE(excluded.home_odds, provider_odds_snapshots.home_odds),
               draw_odds = COALESCE(excluded.draw_odds, provider_odds_snapshots.draw_odds),
               away_odds = COALESCE(excluded.away_odds, provider_odds_snapshots.away_odds),
               over25_odds = COALESCE(excluded.over25_odds, provider_odds_snapshots.over25_odds),
               under25_odds = COALESCE(excluded.under25_odds, provider_odds_snapshots.under25_odds),
               handicap_line = COALESCE(excluded.handicap_line, provider_odds_snapshots.handicap_line),
               handicap_home_odds = COALESCE(excluded.handicap_home_odds, provider_odds_snapshots.handicap_home_odds),
               handicap_away_odds = COALESCE(excluded.handicap_away_odds, provider_odds_snapshots.handicap_away_odds),
               outcomes_json = excluded.outcomes_json,
               source_updated_at = COALESCE(excluded.source_updated_at, provider_odds_snapshots.source_updated_at),
               fetched_at = excluded.fetched_at`
          )
          .bind(
            crypto.randomUUID(),
            matchedFixtureId,
            THE_ODDS_API_PROVIDER_ID,
            m.providerEventId,
            m.sportKey,
            m.homeTeam,
            m.awayTeam,
            m.kickoffUtc,
            m.bookmakerKey,
            m.bookmakerTitle,
            m.marketKey,
            m.homeOdds,
            m.drawOdds,
            m.awayOdds,
            m.over25Odds,
            m.under25Odds,
            m.handicapLine,
            m.handicapHomeOdds,
            m.handicapAwayOdds,
            m.outcomesJson,
            m.sourceUpdatedAt,
            nowIso
          )
          .run();
        snapshotsSaved += 1;

        // Only update fixture market comparison columns for unambiguous matches & non-null values
        if (matchedFixtureId && (m.homeOdds !== null || m.over25Odds !== null)) {
          await db
            .prepare(
              `UPDATE fixtures
               SET market_odds_home = COALESCE(?, market_odds_home),
                   market_odds_draw = COALESCE(?, market_odds_draw),
                   market_odds_away = COALESCE(?, market_odds_away),
                   market_odds_over25 = COALESCE(?, market_odds_over25),
                   odds_updated_at = ?,
                   updated_at = datetime('now')
               WHERE id = ? AND status IN ('SCHEDULED', 'LIVE')`
            )
            .bind(
              m.homeOdds,
              m.drawOdds,
              m.awayOdds,
              m.over25Odds,
              m.sourceUpdatedAt ?? nowIso,
              matchedFixtureId
            )
            .run();
          if (!touchedFixtureIds.has(matchedFixtureId)) {
            touchedFixtureIds.add(matchedFixtureId);
            fixturesUpdated += 1;
          }
        }
      }
      // Record discovered bookmakers actually returned by The Odds API for honest reporting
      for (const [bkKey, info] of seenBookmakers.entries()) {
        await db
          .prepare(
            `INSERT INTO provider_bookmakers_catalog (
               provider_id, bookmaker_key, title, region, enabled, available, markets_json, last_seen_at
             ) VALUES (?, ?, ?, ?, 1, 1, ?, ?)
             ON CONFLICT(provider_id, bookmaker_key, region) DO UPDATE SET
               title = excluded.title,
               available = 1,
               markets_json = excluded.markets_json,
               last_seen_at = excluded.last_seen_at`
          )
          .bind(
            THE_ODDS_API_PROVIDER_ID,
            bkKey,
            info.title,
            regions,
            JSON.stringify(Array.from(info.markets)),
            nowIso
          )
          .run()
          .catch(() => {});
      }
      if (seenBookmakers.size > 0) {
        await db
          .prepare(
            `UPDATE provider_sports_catalog
             SET available_bookmakers_json = ?, last_odds_sync_at = ?
             WHERE provider_id = ? AND sport_key = ?`
          )
          .bind(JSON.stringify(Array.from(seenBookmakers.keys())), nowIso, THE_ODDS_API_PROVIDER_ID, sportKey)
          .run()
          .catch(() => {});
      }
      details.push(`${sportKey}: saved ${normalizedMarkets.length} bookmaker market row(s) across ${regions}.`);
    }

    const ok = errors.length === 0;
    const remaining = lastRemaining ?? (await safeRemainingAllowance(db, THE_ODDS_API_PROVIDER_ID, now));
    if (ok && snapshotsSaved > 0) {
      await updateProviderSyncStatus(
        db,
        THE_ODDS_API_PROVIDER_ID,
        encodeOkStatus(`odds:${snapshotsSaved}-markets`, nowIso),
        false
      );
    } else if (!ok && !isRateLimitErrorCode(lastErrorCode)) {
      await updateProviderSyncStatus(
        db,
        THE_ODDS_API_PROVIDER_ID,
        encodeErrorStatus(lastErrorCode ?? 'api-error', nowIso, errors[0]),
        true
      );
    }

    await writeSystemLog(
      db,
      ok ? 'INFO' : 'WARN',
      'the-odds-api-sync',
      `Odds sync: req=${requestsMade}, markets=${snapshotsSaved}, matchedFixtures=${fixturesUpdated}, unmatched=${unmatchedSkipped}`,
      apiKey
    );

    return {
      action: 'odds',
      providerId: THE_ODDS_API_PROVIDER_ID,
      ok,
      empty: ok && snapshotsSaved === 0,
      errorCode: lastErrorCode,
      requestsMade,
      recordsReceived,
      recordsSaved: snapshotsSaved,
      recordsSkipped: unmatchedSkipped,
      remainingDailyAllowance: remaining,
      oddsSynced: snapshotsSaved,
      fixturesSynced: fixturesUpdated,
      details,
      errors,
    };
  });
}

export async function runTheOddsApiScoresSync(
  db: D1Database,
  apiKey: string | undefined,
  sportKeys: string[] = [],
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, THE_ODDS_API_PROVIDER_ID, 'scores', options, async () => {
    const now = options.now ?? new Date();
    const nowIso = now.toISOString();
    const keys = await resolveOddsSportKeys(db, sportKeys);
    if (keys.length === 0) {
      return {
        action: 'scores',
        providerId: THE_ODDS_API_PROVIDER_ID,
        ok: false,
        skipped: true,
        reason: 'no-sports-discovered',
        requestsMade: 0,
        recordsReceived: 0,
        recordsSaved: 0,
        recordsSkipped: 0,
        errors: ['No active football sport keys found. Run "Discover Sports" first or provide sport keys.'],
      };
    }

    const candidates = await loadFixtureMatchCandidates(db);
    const delayMs = resolveDelayMs(options);
    const errors: string[] = [];
    const details: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let scoresUpdated = 0;
    let skipped = 0;
    let lastErrorCode: ProviderErrorCode | undefined;
    let lastRemaining: number | null = null;

    for (const sportKey of keys) {
      if (requestsMade > 0 && delayMs > 0) await sleepMs(delayMs);
      requestsMade += 1;
      const res = await theOddsApiGet<unknown>(
        db,
        apiKey,
        `/v4/sports/${sportKey}/scores`,
        {daysFrom: 3},
        options
      );
      if (typeof res.requestsRemaining === 'number') lastRemaining = res.requestsRemaining;
      if (!res.ok) {
        errors.push(`${sportKey}: ${res.errorMessage ?? 'Scores sync failed.'}`);
        lastErrorCode = res.errorCode;
        if (isFatalSyncErrorCode(res.errorCode)) break;
        continue;
      }

      const scores = parseOddsApiScoresResponse(res.data);
      recordsReceived += scores.length;
      for (const s of scores) {
        if (s.homeScore === null || s.awayScore === null) {
          skipped += 1;
          continue;
        }
        const matchedFixtureId = matchOddsEventToFixture(
          {
            homeTeam: s.homeTeam,
            awayTeam: s.awayTeam,
            kickoffUtc: s.kickoffUtc,
            sportKey: s.sportKey,
          },
          candidates
        );
        if (!matchedFixtureId) {
          skipped += 1;
          continue;
        }
        // Update scores without downgrading already-FINISHED fixtures
        await db
          .prepare(
            `UPDATE fixtures
             SET home_score = ?,
                 away_score = ?,
                 status = CASE WHEN status = 'FINISHED' THEN 'FINISHED' WHEN ? = 1 THEN 'FINISHED' ELSE 'LIVE' END,
                 updated_at = datetime('now')
             WHERE id = ?`
          )
          .bind(s.homeScore, s.awayScore, s.completed ? 1 : 0, matchedFixtureId)
          .run();
        scoresUpdated += 1;
      }
      details.push(`${sportKey}: processed ${scores.length} score row(s).`);
    }

    const ok = errors.length === 0;
    const remaining = lastRemaining ?? (await safeRemainingAllowance(db, THE_ODDS_API_PROVIDER_ID, now));
    if (ok && scoresUpdated > 0) {
      await updateProviderSyncStatus(
        db,
        THE_ODDS_API_PROVIDER_ID,
        encodeOkStatus(`scores:${scoresUpdated}`, nowIso),
        false
      );
    }

    return {
      action: 'scores',
      providerId: THE_ODDS_API_PROVIDER_ID,
      ok,
      empty: ok && scoresUpdated === 0,
      errorCode: lastErrorCode,
      requestsMade,
      recordsReceived,
      recordsSaved: scoresUpdated,
      recordsSkipped: skipped,
      remainingDailyAllowance: remaining,
      fixturesSynced: scoresUpdated,
      details,
      errors,
    };
  });
}

// ---------- Controlled Ordered Full Sync Pipeline ----------

export async function runFullSyncPipeline(
  db: D1Database,
  providerId: FootballProviderId,
  credentials: {apiFootballKey?: string; theOddsApiKey?: string},
  params: {
    leagueIds: number[];
    sportKeys?: string[];
    seasonOverride?: number | null;
    dateUtc: string;
  },
  options: SyncOptions = {}
): Promise<SyncSummary> {
  return runWithProviderLock(db, providerId, 'full', options, async () => {
    const innerOpts: SyncOptions = {...options, skipLock: true};
    const steps: SyncSummary[] = [];
    const errors: string[] = [];
    let requestsMade = 0;
    let recordsReceived = 0;
    let recordsSaved = 0;
    let recordsSkipped = 0;
    let halted: SyncSummary | null = null;

    const recordStep = (s: SyncSummary) => {
      steps.push(s);
      requestsMade += s.requestsMade;
      recordsReceived += s.recordsReceived;
      recordsSaved += s.recordsSaved;
      recordsSkipped += s.recordsSkipped;
      if (s.errors.length > 0) errors.push(...s.errors.map((e) => `[${s.action}] ${e}`));
      if (!s.ok && isFatalSyncErrorCode(s.errorCode)) halted = s;
    };

    if (providerId === THE_ODDS_API_PROVIDER_ID) {
      const sportsRes = await runTheOddsApiSportsSync(db, credentials.theOddsApiKey, innerOpts);
      recordStep(sportsRes);

      if (!halted) {
        const oddsRes = await runTheOddsApiOddsSync(
          db,
          credentials.theOddsApiKey,
          params.sportKeys ?? [],
          innerOpts
        );
        recordStep(oddsRes);
      }

      if (!halted) {
        const scoresRes = await runTheOddsApiScoresSync(
          db,
          credentials.theOddsApiKey,
          params.sportKeys ?? [],
          innerOpts
        );
        recordStep(scoresRes);
      }
    } else {
      const activeBefore = await loadActiveApiFootballCompetitions(db);
      const effectiveLeagueIds =
        params.leagueIds.length > 0
          ? params.leagueIds
          : activeBefore.length > 0
            ? activeBefore.map((c) => c.leagueId)
            : DEFAULT_API_FOOTBALL_LEAGUE_IDS;

      // Step 1: Competitions (resolves real current/available seasons)
      const compRes = await runCompetitionsSync(
        db,
        credentials.apiFootballKey,
        effectiveLeagueIds,
        innerOpts
      );
      recordStep(compRes);

      // Build targets using REAL D1 competition seasons unless explicitly overridden
      const activeAfter = await loadActiveApiFootballCompetitions(db);
      const byLeague = new Map(activeAfter.map((c) => [c.leagueId, c.season]));
      const targets = effectiveLeagueIds
        .map((leagueId) => ({
          leagueId,
          season: params.seasonOverride ?? byLeague.get(leagueId) ?? 0,
        }))
        .filter((t) => isValidPositiveInt(t.leagueId) && isValidPositiveInt(t.season));

      // Step 2: Standings (populates real team stats!)
      let standingsSaved = 0;
      if (!halted && targets.length > 0) {
        const stRes = await runStandingsSync(
          db,
          credentials.apiFootballKey,
          targets,
          innerOpts
        );
        standingsSaved = stRes.teamsSynced ?? 0;
        recordStep(stRes);
      }

      // Step 3: Teams fallback ONLY if standings returned 0 teams
      if (!halted && targets.length > 0 && standingsSaved === 0) {
        const tRes = await runTeamsSync(db, credentials.apiFootballKey, targets, innerOpts);
        recordStep(tRes);
      }

      // Step 4: Fixtures (7-day window per tracked league)
      if (!halted && targets.length > 0) {
        const fxRes = await runFixturesSyncByLeagueWindow(
          db,
          credentials.apiFootballKey,
          targets,
          params.dateUtc,
          innerOpts
        );
        recordStep(fxRes);
      }
    }

    // Step 5: Deterministic predictions (always safe — zero external API calls)
    const predRes = await generatePredictionsDetailed(db);
    const predSummary: SyncSummary = {
      action: 'predictions',
      providerId,
      ok: true,
      empty: predRes.predictionsGenerated === 0,
      requestsMade: 0,
      recordsReceived: predRes.totalEligibleChecked,
      recordsSaved: predRes.predictionsGenerated,
      recordsSkipped: predRes.skippedInsufficientData,
      predictionsGenerated: predRes.predictionsGenerated,
      skippedInsufficientData: predRes.skippedInsufficientData,
      details: [
        predRes.predictionsGenerated > 0
          ? `Generated ${predRes.predictionsGenerated} deterministic predictions.`
          : predRes.totalEligibleChecked === 0
            ? 'No scheduled fixtures available yet for prediction generation.'
            : `Skipped ${predRes.skippedInsufficientData} scheduled fixtures because one or both teams lack standings/match stats.`,
      ],
      errors: [],
    };
    steps.push(predSummary);
    recordsSaved += predSummary.recordsSaved;
    recordsSkipped += predSummary.recordsSkipped;

    const remaining = await safeRemainingAllowance(db, providerId, options.now ?? new Date());
    const lastFatal = halted as SyncSummary | null;
    const allOk = errors.length === 0;
    return {
      action: 'full',
      providerId,
      ok: allOk,
      empty: allOk && recordsSaved === 0,
      errorCode: lastFatal?.errorCode,
      rateLimitType: lastFatal?.rateLimitType ?? null,
      retryAfterUtc: lastFatal?.retryAfterUtc ?? null,
      cooldownUntil: lastFatal?.cooldownUntil ?? null,
      requestsMade,
      recordsReceived,
      recordsSaved,
      recordsSkipped,
      remainingDailyAllowance: remaining,
      predictionsGenerated: predRes.predictionsGenerated,
      skippedInsufficientData: predRes.skippedInsufficientData,
      steps,
      errors,
    };
  });
}

// ---------- Active Competition Loaders ----------

export async function loadActiveCompetitionsForProvider(
  db: D1Database,
  providerId: FootballProviderId
): Promise<Array<{leagueId: number; season: number; seasonRaw: string; externalId: string}>> {
  const rows = await db
    .prepare(
      `SELECT external_id, season FROM competitions
       WHERE active = 1
         AND external_provider = ?
         AND external_id IS NOT NULL`
    )
    .bind(providerId)
    .all<{external_id: string; season: string}>();

  const out: Array<{leagueId: number; season: number; seasonRaw: string; externalId: string}> = [];
  for (const r of rows.results) {
    const leagueId = Number.parseInt(r.external_id, 10);
    const season = Number.parseInt(r.season, 10);
    if (isValidPositiveInt(leagueId)) {
      out.push({
        leagueId,
        season: isValidPositiveInt(season) ? season : 0,
        seasonRaw: r.season,
        externalId: r.external_id,
      });
    }
  }
  return out;
}

export async function loadActiveApiFootballCompetitions(
  db: D1Database
): Promise<Array<{leagueId: number; season: number; externalId: string}>> {
  const rows = await loadActiveCompetitionsForProvider(db, API_FOOTBALL_PROVIDER_ID);
  return rows
    .filter((r) => isValidPositiveInt(r.season))
    .map((r) => ({leagueId: r.leagueId, season: r.season, externalId: r.externalId}));
}
