import {predictMatch} from '../engine/statistics';
import type {
  CalibrationSummary,
  Competition,
  ConfidenceLevel,
  EnrichedFixture,
  FixtureBucket,
  MatchPrediction,
  MatchResultEntry,
  MatchStatus,
  PreviewFixture,
  Selection1X2Code,
  SelectionSummary,
  StandingEntry,
  TeamStats,
} from '../types/football';

const DEFAULT_TIMEOUT_MS = 12_000;

export class FootballApiError extends Error {
  readonly status?: number;
  readonly code: 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'NON_JSON' | 'INVALID_PAYLOAD';

  constructor(
    message: string,
    code: 'TIMEOUT' | 'NETWORK' | 'HTTP' | 'NON_JSON' | 'INVALID_PAYLOAD',
    status?: number
  ) {
    super(message);
    this.name = 'FootballApiError';
    this.code = code;
    this.status = status;
  }
}

// Raw flat SQL row shapes returned by workers/index.ts
export interface RawCompetitionRow {
  id: string;
  name: string;
  country: string;
  code: string | null;
  season: string;
  avg_home_goals: number | null;
  avg_away_goals: number | null;
  active: number;
  logo_url: string | null;
  external_provider: string | null;
  external_id: number | string | null;
  updated_at: string | null;
}

export interface RawTeamRow {
  id: string;
  competition_id: string;
  name: string;
  short_name: string | null;
  elo_rating: number | null;
  attack_strength: number | null;
  defense_strength: number | null;
  home_xg_avg: number | null;
  away_xg_avg: number | null;
  home_xga_avg: number | null;
  away_xga_avg: number | null;
  recent_form: string | null;
  matches_played: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  points: number | null;
  goals_for: number | null;
  goals_against: number | null;
  sample_completeness: number | null;
  logo_url: string | null;
  updated_at: string | null;
}

export interface RawFixtureRow {
  id: string;
  kickoff_utc: string;
  matchday: number | null;
  status: string;
  home_score: number | null;
  away_score: number | null;
  venue: string | null;
  market_odds_home: number | null;
  market_odds_draw: number | null;
  market_odds_away: number | null;
  market_odds_over25: number | null;
  market_odds_btts_yes: number | null;
  odds_updated_at: string | null;
  source_provider: string | null;
  is_preview: number | boolean | null;
  competition_id: string;
  competition_name: string;
  competition_code: string | null;
  home_team_id: string;
  home_team: string;
  home_team_logo: string | null;
  away_team_id: string;
  away_team: string;
  away_team_logo: string | null;
  prob_home: number | null;
  prob_draw: number | null;
  prob_away: number | null;
  lambda_home: number | null;
  lambda_away: number | null;
  elo_home_win: number | null;
  elo_draw: number | null;
  elo_away_win: number | null;
  poisson_home_win: number | null;
  poisson_draw: number | null;
  poisson_away_win: number | null;
  prob_over_15: number | null;
  prob_over_25: number | null;
  prob_under_25: number | null;
  prob_btts_yes: number | null;
  confidence_level: string | null;
  confidence_score: number | null;
  confidence_provisional: number | boolean | null;
  primary_code: string | null;
  primary_pick: string | null;
  primary_probability: number | null;
  selections_json: string | null;
  explanation_simple: string | null;
  model_version: string | null;
}

export interface RawStandingRow {
  id: string;
  competition_id: string;
  competition_name: string;
  season: string;
  name: string;
  short_name: string | null;
  logo_url: string | null;
  matches_played: number | null;
  won: number | null;
  drawn: number | null;
  lost: number | null;
  goals_for: number | null;
  goals_against: number | null;
  goal_diff: number | null;
  points: number | null;
  recent_form: string | null;
  elo_rating: number | null;
  sample_completeness: number | null;
  updated_at: string | null;
}

export interface RawResultRow {
  id: string;
  kickoff_utc: string;
  status: string;
  home_score: number | null;
  away_score: number | null;
  venue: string | null;
  competition_id: string;
  competition_name: string;
  competition_code: string | null;
  home_team: string;
  away_team: string;
  primary_code: string | null;
  primary_pick: string | null;
  primary_probability: number | null;
  prob_home: number | null;
  prob_draw: number | null;
  prob_away: number | null;
  confidence_level: string | null;
  confidence_score: number | null;
  confidence_provisional: number | boolean | null;
  brier_score: number | null;
  log_loss: number | null;
  primary_pick_hit: number | boolean | null;
  evaluated_at: string | null;
}

function asFiniteNumber(val: unknown, fallback: number): number {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

function asNullableNumber(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function normalizeStatus(raw: string | null | undefined): MatchStatus {
  const upper = (raw ?? 'SCHEDULED').toUpperCase();
  if (
    upper === 'LIVE' ||
    upper === 'FINISHED' ||
    upper === 'POSTPONED' ||
    upper === 'CANCELLED'
  ) {
    return upper;
  }
  return 'SCHEDULED';
}

function normalizeConfidenceLevel(raw: string | null | undefined): ConfidenceLevel | null {
  if (!raw) return null;
  const upper = raw.toUpperCase();
  if (upper === 'LOW' || upper === 'MODERATE' || upper === 'STRONG') return upper;
  if (upper === 'HIGH') return 'STRONG';
  return null;
}

function normalize1X2Code(raw: string | null | undefined): Selection1X2Code | null {
  if (raw === '1' || raw === 'X' || raw === '2') return raw;
  return null;
}

export function parseRecentForm(raw: string | null | undefined): Array<'W' | 'D' | 'L'> {
  if (!raw) return [];
  const trimmed = raw.trim();
  if (!trimmed) return [];

  if (trimmed.startsWith('[')) {
    try {
      const parsed = JSON.parse(trimmed);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => String(item).trim().toUpperCase())
          .filter((ch): ch is 'W' | 'D' | 'L' => ch === 'W' || ch === 'D' || ch === 'L')
          .slice(-5);
      }
    } catch {
      // Fall through to character parsing
    }
  }

  return trimmed
    .toUpperCase()
    .split(/[^A-Z]+/)
    .join('')
    .split('')
    .filter((ch): ch is 'W' | 'D' | 'L' => ch === 'W' || ch === 'D' || ch === 'L')
    .slice(-5);
}

export function bucketForKickoff(
  kickoffUtc: string,
  status: MatchStatus,
  now: Date = new Date()
): FixtureBucket {
  if (status === 'FINISHED' || status === 'CANCELLED') return 'finished';
  if (status === 'LIVE') return 'today';

  const kickoff = new Date(kickoffUtc);
  if (Number.isNaN(kickoff.getTime())) return 'upcoming';

  const sameUtcDay =
    kickoff.getUTCFullYear() === now.getUTCFullYear() &&
    kickoff.getUTCMonth() === now.getUTCMonth() &&
    kickoff.getUTCDate() === now.getUTCDate();

  const sameLocalDay =
    kickoff.getFullYear() === now.getFullYear() &&
    kickoff.getMonth() === now.getMonth() &&
    kickoff.getDate() === now.getDate();

  return sameUtcDay || sameLocalDay ? 'today' : 'upcoming';
}

function deriveShortName(name: string, shortName?: string | null): string {
  if (shortName && shortName.trim().length > 0) return shortName.trim();
  const words = name.trim().split(/\s+/).filter(Boolean);
  if (words.length === 1) return words[0].slice(0, 3).toUpperCase();
  return words
    .map((w) => w[0])
    .join('')
    .slice(0, 4)
    .toUpperCase();
}

export function mapCompetitionRow(row: RawCompetitionRow): Competition {
  return {
    id: row.id,
    name: row.name,
    shortName: row.code && row.code.trim().length > 0 ? row.code.trim() : row.name,
    country: row.country || 'International',
    season: row.season || '',
    avgHomeGoals: asFiniteNumber(row.avg_home_goals, 1.48),
    avgAwayGoals: asFiniteNumber(row.avg_away_goals, 1.18),
    logoUrl: row.logo_url ?? null,
  };
}

export function mapTeamRow(row: RawTeamRow): TeamStats {
  const matchesPlayed = asFiniteNumber(row.matches_played, 0);
  return {
    id: row.id,
    name: row.name,
    shortName: deriveShortName(row.name, row.short_name),
    competitionId: row.competition_id,
    eloRating: asFiniteNumber(row.elo_rating, 1500),
    attackStrength: asFiniteNumber(row.attack_strength, 1.0),
    defenseStrength: asFiniteNumber(row.defense_strength, 1.0),
    homeXgAvg: asFiniteNumber(row.home_xg_avg, 1.35),
    awayXgAvg: asFiniteNumber(row.away_xg_avg, 1.1),
    homeXgaAvg: asFiniteNumber(row.home_xga_avg, 1.15),
    awayXgaAvg: asFiniteNumber(row.away_xga_avg, 1.35),
    recentForm: parseRecentForm(row.recent_form),
    matchesPlayed,
    won: asFiniteNumber(row.won, 0),
    drawn: asFiniteNumber(row.drawn, 0),
    lost: asFiniteNumber(row.lost, 0),
    goalsFor: asFiniteNumber(row.goals_for, 0),
    goalsAgainst: asFiniteNumber(row.goals_against, 0),
    points: asFiniteNumber(row.points, 0),
    sampleCompleteness: Math.max(0, Math.min(1, asFiniteNumber(row.sample_completeness, matchesPlayed > 0 ? Math.min(1, matchesPlayed / 20) : 0))),
    logoUrl: row.logo_url ?? null,
  };
}

export function mapStandingRow(row: RawStandingRow): StandingEntry {
  const goalsFor = asFiniteNumber(row.goals_for, 0);
  const goalsAgainst = asFiniteNumber(row.goals_against, 0);
  const matchesPlayed = asFiniteNumber(row.matches_played, 0);
  return {
    id: row.id,
    competitionId: row.competition_id,
    competitionName: row.competition_name,
    season: row.season ?? '',
    name: row.name,
    shortName: deriveShortName(row.name, row.short_name),
    logoUrl: row.logo_url ?? null,
    matchesPlayed,
    won: asFiniteNumber(row.won, 0),
    drawn: asFiniteNumber(row.drawn, 0),
    lost: asFiniteNumber(row.lost, 0),
    goalsFor,
    goalsAgainst,
    goalDiff: asFiniteNumber(row.goal_diff, goalsFor - goalsAgainst),
    points: asFiniteNumber(row.points, 0),
    recentForm: parseRecentForm(row.recent_form),
    eloRating: asFiniteNumber(row.elo_rating, 1500),
    sampleCompleteness: Math.max(0, Math.min(1, asFiniteNumber(row.sample_completeness, matchesPlayed > 0 ? Math.min(1, matchesPlayed / 20) : 0))),
    updatedAt: row.updated_at ?? null,
  };
}

export function mapResultRow(row: RawResultRow): MatchResultEntry {
  const pickHitRaw = row.primary_pick_hit;
  const primaryPickHit =
    typeof pickHitRaw === 'boolean'
      ? pickHitRaw
      : typeof pickHitRaw === 'number'
        ? pickHitRaw === 1
        : null;

  return {
    id: row.id,
    kickoffUtc: row.kickoff_utc,
    status: normalizeStatus(row.status),
    homeScore: asNullableNumber(row.home_score),
    awayScore: asNullableNumber(row.away_score),
    venue: row.venue ?? null,
    competitionId: row.competition_id,
    competitionName: row.competition_name,
    competitionCode: row.competition_code ?? null,
    homeTeam: row.home_team,
    awayTeam: row.away_team,
    primaryCode: normalize1X2Code(row.primary_code),
    primaryPick: row.primary_pick ?? null,
    primaryProbability: asNullableNumber(row.primary_probability),
    probHome: asNullableNumber(row.prob_home),
    probDraw: asNullableNumber(row.prob_draw),
    probAway: asNullableNumber(row.prob_away),
    confidenceLevel: normalizeConfidenceLevel(row.confidence_level),
    confidenceScore: asNullableNumber(row.confidence_score),
    confidenceProvisional: Boolean(row.confidence_provisional),
    brierScore: asNullableNumber(row.brier_score),
    logLoss: asNullableNumber(row.log_loss),
    primaryPickHit,
    evaluatedAt: row.evaluated_at ?? null,
  };
}

function buildFallbackTeam(id: string, name: string, competitionId: string, logoUrl: string | null): TeamStats {
  return {
    id,
    name,
    shortName: deriveShortName(name),
    competitionId,
    eloRating: 1500,
    attackStrength: 1.0,
    defenseStrength: 1.0,
    homeXgAvg: 1.35,
    awayXgAvg: 1.1,
    homeXgaAvg: 1.15,
    awayXgaAvg: 1.35,
    recentForm: [],
    matchesPlayed: 0,
    won: 0,
    drawn: 0,
    lost: 0,
    goalsFor: 0,
    goalsAgainst: 0,
    points: 0,
    sampleCompleteness: 0,
    logoUrl,
  };
}

function buildFallbackCompetition(id: string, name: string, code: string | null): Competition {
  return {
    id,
    name,
    shortName: code && code.trim().length > 0 ? code.trim() : name,
    country: 'International',
    season: '',
    avgHomeGoals: 1.48,
    avgAwayGoals: 1.18,
    logoUrl: null,
  };
}

function parseSelectionsJson(raw: string | null | undefined): SelectionSummary | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<SelectionSummary>;
    if (
      parsed &&
      parsed.result1X2 &&
      Array.isArray(parsed.all1X2) &&
      Array.isArray(parsed.doubleChanceRanked) &&
      parsed.bestDoubleChance &&
      parsed.bttsSelection &&
      Array.isArray(parsed.allBtts)
    ) {
      return parsed as SelectionSummary;
    }
  } catch {
    // Ignore malformed selections_json and rely on computed prediction
  }
  return null;
}

function overlayStoredPrediction(computed: MatchPrediction, row: RawFixtureRow): MatchPrediction {
  const hasStored1X2 =
    typeof row.prob_home === 'number' &&
    typeof row.prob_draw === 'number' &&
    typeof row.prob_away === 'number';

  if (!hasStored1X2) return computed;

  const probHomeWin = row.prob_home!;
  const probDraw = row.prob_draw!;
  const probAwayWin = row.prob_away!;
  const lambdaHome = asFiniteNumber(row.lambda_home, computed.lambdaHome);
  const lambdaAway = asFiniteNumber(row.lambda_away, computed.lambdaAway);
  const storedSelections = parseSelectionsJson(row.selections_json);
  const storedConfLevel = normalizeConfidenceLevel(row.confidence_level);
  const storedPrimaryCode = normalize1X2Code(row.primary_code);
  const storedOver15 = asNullableNumber(row.prob_over_15);
  const storedOver25 = asNullableNumber(row.prob_over_25);
  const storedUnder25 = asNullableNumber(row.prob_under_25);
  const storedBttsYes = asNullableNumber(row.prob_btts_yes);

  return {
    ...computed,
    lambdaHome,
    lambdaAway,
    expectedTotalGoals: Number((lambdaHome + lambdaAway).toFixed(3)),
    eloHomeWin: asFiniteNumber(row.elo_home_win, computed.eloHomeWin),
    eloDraw: asFiniteNumber(row.elo_draw, computed.eloDraw),
    eloAwayWin: asFiniteNumber(row.elo_away_win, computed.eloAwayWin),
    poissonHomeWin: asFiniteNumber(row.poisson_home_win, computed.poissonHomeWin),
    poissonDraw: asFiniteNumber(row.poisson_draw, computed.poissonDraw),
    poissonAwayWin: asFiniteNumber(row.poisson_away_win, computed.poissonAwayWin),
    probHomeWin,
    probDraw,
    probAwayWin,
    doubleChance: {
      homeOrDraw: Math.min(1, probHomeWin + probDraw),
      homeOrAway: Math.min(1, probHomeWin + probAwayWin),
      drawOrAway: Math.min(1, probDraw + probAwayWin),
    },
    totals: {
      ...computed.totals,
      over15: storedOver15 ?? computed.totals.over15,
      under15: storedOver15 !== null ? Math.max(0, 1 - storedOver15) : computed.totals.under15,
      over25: storedOver25 ?? computed.totals.over25,
      under25:
        storedUnder25 ??
        (storedOver25 !== null ? Math.max(0, 1 - storedOver25) : computed.totals.under25),
    },
    btts: {
      yes: storedBttsYes ?? computed.btts.yes,
      no: storedBttsYes !== null ? Math.max(0, 1 - storedBttsYes) : computed.btts.no,
    },
    selections: storedSelections ?? computed.selections,
    primaryCode: storedPrimaryCode ?? computed.primaryCode,
    primaryPick: row.primary_pick ?? computed.primaryPick,
    primaryProbability: asFiniteNumber(row.primary_probability, computed.primaryProbability),
    confidenceLevel: storedConfLevel ?? computed.confidenceLevel,
    confidenceScore: asFiniteNumber(row.confidence_score, computed.confidenceScore),
    confidenceProvisional:
      row.confidence_provisional === null || row.confidence_provisional === undefined
        ? computed.confidenceProvisional
        : Boolean(row.confidence_provisional),
    simpleExplanation:
      row.explanation_simple && row.explanation_simple.trim().length > 0
        ? row.explanation_simple
        : computed.simpleExplanation,
  };
}

export function mapFixturesToEnriched(
  rows: RawFixtureRow[],
  competitions: Competition[],
  teams: TeamStats[],
  now: Date = new Date()
): EnrichedFixture[] {
  const compMap = new Map(competitions.map((c) => [c.id, c]));
  const teamMap = new Map(teams.map((t) => [t.id, t]));

  return rows.map((row) => {
    const status = normalizeStatus(row.status);
    const competition =
      compMap.get(row.competition_id) ??
      buildFallbackCompetition(row.competition_id, row.competition_name, row.competition_code);
    const homeTeam =
      teamMap.get(row.home_team_id) ??
      buildFallbackTeam(row.home_team_id, row.home_team, row.competition_id, row.home_team_logo);
    const awayTeam =
      teamMap.get(row.away_team_id) ??
      buildFallbackTeam(row.away_team_id, row.away_team, row.competition_id, row.away_team_logo);

    const hasMarket1X2 =
      typeof row.market_odds_home === 'number' &&
      typeof row.market_odds_draw === 'number' &&
      typeof row.market_odds_away === 'number';

    const marketOdds = hasMarket1X2
      ? {
          home: row.market_odds_home!,
          draw: row.market_odds_draw!,
          away: row.market_odds_away!,
          over25: asNullableNumber(row.market_odds_over25) ?? undefined,
          bttsYes: asNullableNumber(row.market_odds_btts_yes) ?? undefined,
        }
      : undefined;

    const fixture: PreviewFixture = {
      id: row.id,
      competitionId: row.competition_id,
      competitionName: row.competition_name,
      homeTeamId: row.home_team_id,
      awayTeamId: row.away_team_id,
      homeTeamName: row.home_team,
      awayTeamName: row.away_team,
      kickoffUtc: row.kickoff_utc,
      bucket: bucketForKickoff(row.kickoff_utc, status, now),
      status,
      venue: row.venue ?? 'Venue TBC',
      homeScore: asNullableNumber(row.home_score) ?? undefined,
      awayScore: asNullableNumber(row.away_score) ?? undefined,
      marketOdds,
      homeTeamLogo: row.home_team_logo ?? homeTeam.logoUrl ?? null,
      awayTeamLogo: row.away_team_logo ?? awayTeam.logoUrl ?? null,
      matchday: asNullableNumber(row.matchday),
      sourceProvider: row.source_provider ?? null,
      oddsUpdatedAt: row.odds_updated_at ?? null,
      modelVersion: row.model_version ?? null,
      isPreview: Boolean(row.is_preview),
      previewNote: Boolean(row.is_preview)
        ? 'Preview fixture stored in D1.'
        : row.source_provider
          ? `Synced via ${row.source_provider}`
          : 'Synced backend fixture.',
    };

    const computed = predictMatch(homeTeam, awayTeam, competition, marketOdds);
    const prediction = overlayStoredPrediction(computed, row);

    return {
      fixture,
      competition,
      homeTeam,
      awayTeam,
      prediction,
    };
  });
}

export function computeCalibrationSummary(results: MatchResultEntry[]): CalibrationSummary {
  const brierValues = results
    .map((r) => r.brierScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const logLossValues = results
    .map((r) => r.logLoss)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const hitValues = results
    .map((r) => r.primaryPickHit)
    .filter((v): v is boolean => v !== null);

  const evaluatedCount = Math.max(brierValues.length, logLossValues.length, hitValues.length);

  return {
    totalResults: results.length,
    evaluatedCount,
    meanBrierScore:
      brierValues.length > 0
        ? brierValues.reduce((acc, v) => acc + v, 0) / brierValues.length
        : null,
    meanLogLoss:
      logLossValues.length > 0
        ? logLossValues.reduce((acc, v) => acc + v, 0) / logLossValues.length
        : null,
    primaryPickHitRate:
      hitValues.length > 0
        ? hitValues.filter(Boolean).length / hitValues.length
        : null,
  };
}

async function fetchJson<T>(
  url: string,
  options: {signal?: AbortSignal; timeoutMs?: number} = {}
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timedOut = false;

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort);

  try {
    const response = await fetch(url, {
      method: 'GET',
      headers: {Accept: 'application/json'},
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.toLowerCase().includes('application/json');

    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      if (isJson) {
        try {
          const errBody = (await response.json()) as {error?: string; message?: string};
          if (errBody.error) detail = errBody.error;
          else if (errBody.message) detail = errBody.message;
        } catch {
          // Keep status message
        }
      }
      throw new FootballApiError(detail, 'HTTP', response.status);
    }

    if (!isJson) {
      throw new FootballApiError(
        `Backend endpoint ${url} returned HTML instead of JSON. Deploy the Cloudflare Worker API or configure an /api proxy to serve live data.`,
        'NON_JSON',
        response.status
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof FootballApiError) throw err;
    if (timedOut) {
      throw new FootballApiError(
        `Request to ${url} timed out. Check your connection and retry.`,
        'TIMEOUT'
      );
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new FootballApiError(
      err instanceof Error ? err.message : `Network error reaching ${url}.`,
      'NETWORK'
    );
  } finally {
    globalThis.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function fetchFixturesRaw(
  params: {status?: MatchStatus; competitionId?: string; limit?: number} = {},
  signal?: AbortSignal
): Promise<RawFixtureRow[]> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.competitionId) qs.set('competitionId', params.competitionId);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const payload = await fetchJson<{fixtures?: unknown}>(
    `/api/fixtures${query ? `?${query}` : ''}`,
    {signal}
  );
  if (!Array.isArray(payload.fixtures)) {
    throw new FootballApiError('Invalid fixtures payload received from server.', 'INVALID_PAYLOAD');
  }
  return payload.fixtures as RawFixtureRow[];
}

export async function fetchCompetitionsRaw(signal?: AbortSignal): Promise<RawCompetitionRow[]> {
  const payload = await fetchJson<{competitions?: unknown}>('/api/competitions', {signal});
  if (!Array.isArray(payload.competitions)) {
    throw new FootballApiError(
      'Invalid competitions payload received from server.',
      'INVALID_PAYLOAD'
    );
  }
  return payload.competitions as RawCompetitionRow[];
}

export async function fetchTeamsRaw(
  competitionId?: string,
  signal?: AbortSignal
): Promise<RawTeamRow[]> {
  const query = competitionId ? `?competitionId=${encodeURIComponent(competitionId)}` : '';
  const payload = await fetchJson<{teams?: unknown}>(`/api/teams${query}`, {signal});
  if (!Array.isArray(payload.teams)) {
    throw new FootballApiError('Invalid teams payload received from server.', 'INVALID_PAYLOAD');
  }
  return payload.teams as RawTeamRow[];
}

export async function fetchStandingsRaw(
  competitionId?: string,
  signal?: AbortSignal
): Promise<RawStandingRow[]> {
  const query = competitionId ? `?competitionId=${encodeURIComponent(competitionId)}` : '';
  const payload = await fetchJson<{standings?: unknown}>(`/api/standings${query}`, {signal});
  if (!Array.isArray(payload.standings)) {
    throw new FootballApiError(
      'Invalid standings payload received from server.',
      'INVALID_PAYLOAD'
    );
  }
  return payload.standings as RawStandingRow[];
}

export async function fetchResultsRaw(
  params: {competitionId?: string; limit?: number} = {},
  signal?: AbortSignal
): Promise<RawResultRow[]> {
  const qs = new URLSearchParams();
  if (params.competitionId) qs.set('competitionId', params.competitionId);
  if (params.limit) qs.set('limit', String(params.limit));
  const query = qs.toString();
  const payload = await fetchJson<{results?: unknown}>(
    `/api/results${query ? `?${query}` : ''}`,
    {signal}
  );
  if (!Array.isArray(payload.results)) {
    throw new FootballApiError('Invalid results payload received from server.', 'INVALID_PAYLOAD');
  }
  return payload.results as RawResultRow[];
}

export function describeApiError(reason: unknown): string {
  if (reason instanceof FootballApiError) return reason.message;
  if (reason instanceof Error && reason.message) return reason.message;
  return 'Could not reach the Good Predictor backend.';
}
