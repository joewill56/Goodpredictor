// The Odds API v4 Server-Side Provider Adapter for GOOD PREDICTOR
// Official host: https://api.the-odds-api.com
// Docs: https://the-odds-api.com/liveapi/guides/v4/
// Authenticates strictly via server-side env.THE_ODDS_API_KEY using the x-api-key header.
// Never exposes API keys in URLs, responses, logs, or frontend bundles.
// Responsibilities: dynamic football competition/sport discovery, events, bookmaker odds
// (h2h, totals, spreads), and scores where supported. Does NOT replace API-Football standings/stats.

import {
  THE_ODDS_API_PROVIDER_ID,
  computeNextUtcDayResetIso,
  loadProviderConfig,
  parseHeaderInt,
  parseProviderStatus,
  persistProviderCooldownForId,
  recordProviderEndpointStatus,
  reserveProviderQuotaForId,
  sanitizeSecret,
  type ProviderCallResult,
  type ProviderRequestOptions,
} from './types';

export {THE_ODDS_API_PROVIDER_ID};
export const THE_ODDS_API_BASE_URL = 'https://api.the-odds-api.com';
const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 20_000;

export interface OddsApiSport {
  key: string;
  group: string;
  title: string;
  description: string;
  active: boolean;
  has_outrights: boolean;
}

export interface OddsApiEvent {
  id: string;
  sport_key: string;
  sport_title: string;
  commence_time: string;
  home_team: string;
  away_team: string;
}

export interface OddsApiOutcome {
  name: string;
  price: number;
  point?: number;
}

export interface OddsApiMarket {
  key: string;
  last_update?: string;
  outcomes: OddsApiOutcome[];
}

export interface OddsApiBookmaker {
  key: string;
  title: string;
  last_update?: string;
  markets: OddsApiMarket[];
}

export interface OddsApiEventOdds extends OddsApiEvent {
  bookmakers: OddsApiBookmaker[];
}

export interface OddsApiScoreEvent extends OddsApiEvent {
  completed: boolean;
  scores: Array<{name: string; score: string}> | null;
  last_update: string | null;
}

export interface NormalizedBookmakerMarket {
  providerEventId: string;
  sportKey: string;
  homeTeam: string;
  awayTeam: string;
  kickoffUtc: string;
  bookmakerKey: string;
  bookmakerTitle: string;
  marketKey: string;
  homeOdds: number | null;
  drawOdds: number | null;
  awayOdds: number | null;
  over25Odds: number | null;
  under25Odds: number | null;
  handicapLine: number | null;
  handicapHomeOdds: number | null;
  handicapAwayOdds: number | null;
  outcomesJson: string;
  sourceUpdatedAt: string | null;
}

export interface TheOddsApiCallResult<T> extends ProviderCallResult<T> {
  requestsRemaining?: number | null;
  requestsUsed?: number | null;
  requestsLastCost?: number | null;
}

function isValidOddsDecimal(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 1.01 && value <= 250;
}

function normalizeTeamToken(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\b(fc|cf|afc|sc|ac|as|fk|cd|ud|rcd|sd|sv|vfb|vfl|rb|bv|ssc)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function normalizeOddsTeamName(name: string): string {
  return normalizeTeamToken(name);
}

export async function theOddsApiGet<T>(
  db: D1Database,
  apiKey: string | undefined,
  endpointPath: string,
  params: Record<string, string | number> = {},
  options: ProviderRequestOptions = {}
): Promise<TheOddsApiCallResult<T>> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      data: [],
      statusCode: null,
      errorCode: 'missing-api-key',
      errorMessage: 'THE_ODDS_API_KEY is not configured in Cloudflare Worker secrets.',
    };
  }

  const config = await loadProviderConfig(db, THE_ODDS_API_PROVIDER_ID);
  if (!config || config.enabled !== 1) {
    return {
      ok: false,
      data: [],
      statusCode: null,
      errorCode: 'provider-disabled',
      errorMessage: 'The Odds API v4 provider is disabled in data_providers.',
    };
  }

  const safePath = endpointPath.startsWith('/') ? endpointPath : `/${endpointPath}`;
  if (!/^\/v4\/sports(?:\/[a-z0-9_.-]+\/(?:events|odds|scores))?$/i.test(safePath)) {
    return {
      ok: false,
      data: [],
      statusCode: null,
      errorCode: 'invalid-params',
      errorMessage: 'Invalid or non-allowlisted The Odds API v4 endpoint path.',
    };
  }

  const url = new URL(`${THE_ODDS_API_BASE_URL}${safePath}`);
  for (const [k, v] of Object.entries(params)) {
    if (k.toLowerCase() === 'apikey' || k.toLowerCase() === 'api_key') continue;
    url.searchParams.set(k, String(v));
  }

  const now = options.now ?? new Date();
  const parsedStatus = parseProviderStatus(
    config.last_status,
    null,
    config.free_tier_daily_limit,
    now
  );
  if (parsedStatus.rateLimited && parsedStatus.retryAfterUtc) {
    return {
      ok: false,
      data: [],
      statusCode: 429,
      errorCode: 'provider-cooldown',
      rateLimitType: parsedStatus.rateLimitType,
      retryAfterUtc: parsedStatus.retryAfterUtc,
      errorMessage: sanitizeSecret(
        `The Odds API cooldown active until ${parsedStatus.retryAfterUtc}.`,
        cleanKey
      ),
    };
  }

  const dateUtc = now.toISOString().slice(0, 10);
  // /v4/sports is a metadata/catalogue discovery endpoint and does not consume odds quota.
  const isMetadataDiscovery = safePath === '/v4/sports';
  const quota = isMetadataDiscovery
    ? {allowed: true, requestsUsed: 0, dailyLimit: config.free_tier_daily_limit, remaining: null as number | null}
    : await reserveProviderQuotaForId(
        db,
        THE_ODDS_API_PROVIDER_ID,
        dateUtc,
        config.free_tier_daily_limit,
        safePath
      );
  if (!quota.allowed) {
    const retryAfterUtc = computeNextUtcDayResetIso(now);
    const msg = `The Odds API daily request limit reached (${quota.requestsUsed}/${quota.dailyLimit}).`;
    await persistProviderCooldownForId(db, THE_ODDS_API_PROVIDER_ID, 'daily', retryAfterUtc, msg);
    return {
      ok: false,
      data: [],
      statusCode: 429,
      errorCode: 'quota-exhausted',
      rateLimitType: 'daily',
      retryAfterUtc,
      remainingDailyAllowance: 0,
      errorMessage: msg,
    };
  }

  const timeoutMs = Math.max(
    MIN_TIMEOUT_MS,
    Math.min(MAX_TIMEOUT_MS, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  );
  const fetchImpl = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let response: Response;
  try {
    // Authenticate using x-api-key header (never query string)
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        'x-api-key': cleanKey,
        accept: 'application/json',
      },
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    await recordProviderEndpointStatus(db, THE_ODDS_API_PROVIDER_ID, dateUtc, safePath, null);
    return {
      ok: false,
      data: [],
      statusCode: null,
      remainingDailyAllowance: quota.remaining,
      errorCode: isAbort ? 'timeout' : 'http-error',
      errorMessage: sanitizeSecret(
        isAbort
          ? `The Odds API request timed out after ${timeoutMs}ms.`
          : err instanceof Error
            ? err.message
            : 'Network error calling The Odds API.',
        cleanKey
      ),
    };
  } finally {
    clearTimeout(timer);
  }

  await recordProviderEndpointStatus(
    db,
    THE_ODDS_API_PROVIDER_ID,
    dateUtc,
    safePath,
    response.status
  );

  const requestsRemaining = parseHeaderInt(response.headers, 'x-requests-remaining');
  const requestsUsed = parseHeaderInt(response.headers, 'x-requests-used');
  const requestsLastCost = parseHeaderInt(response.headers, 'x-requests-last');

  if (response.status === 429) {
    const retrySecRaw = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
    const waitSec =
      Number.isFinite(retrySecRaw) && retrySecRaw > 0
        ? Math.min(3600, Math.max(30, retrySecRaw))
        : 120;
    const retryAfterUtc = new Date(now.getTime() + waitSec * 1000).toISOString();
    const msg = `The Odds API rate limit exceeded (HTTP 429). Retry after ${retryAfterUtc}.`;
    await persistProviderCooldownForId(db, THE_ODDS_API_PROVIDER_ID, 'minute', retryAfterUtc, msg);
    return {
      ok: false,
      data: [],
      statusCode: 429,
      errorCode: 'rate-limited-minute',
      rateLimitType: 'minute',
      retryAfterUtc,
      remainingDailyAllowance: quota.remaining,
      rateLimitRemaining: requestsRemaining,
      requestsRemaining,
      requestsUsed,
      requestsLastCost,
      errorMessage: msg,
    };
  }

  if (response.status === 401 || response.status === 403) {
    let detail = '';
    try {
      const errBody = (await response.json()) as {message?: string; error_code?: string};
      if (errBody?.message) detail = ` ${errBody.message}`;
    } catch {
      // ignore non-JSON body
    }
    const isQuota = detail.toLowerCase().includes('quota') || detail.toLowerCase().includes('usage');
    if (isQuota) {
      const retryAfterUtc = computeNextUtcDayResetIso(now);
      const msg = sanitizeSecret(`The Odds API usage quota exhausted.${detail}`, cleanKey);
      await persistProviderCooldownForId(db, THE_ODDS_API_PROVIDER_ID, 'daily', retryAfterUtc, msg);
      return {
        ok: false,
        data: [],
        statusCode: response.status,
        errorCode: 'quota-exhausted',
        rateLimitType: 'daily',
        retryAfterUtc,
        remainingDailyAllowance: quota.remaining,
        rateLimitRemaining: requestsRemaining ?? 0,
        requestsRemaining: requestsRemaining ?? 0,
        requestsUsed,
        requestsLastCost,
        errorMessage: msg,
      };
    }
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      remainingDailyAllowance: quota.remaining,
      rateLimitRemaining: requestsRemaining,
      requestsRemaining,
      requestsUsed,
      requestsLastCost,
      errorCode: response.status === 403 ? 'plan-restricted' : 'auth-error',
      errorMessage: sanitizeSecret(
        response.status === 403
          ? `The Odds API subscription plan does not permit this endpoint (HTTP 403).${detail}`
          : `The Odds API authentication failed (HTTP 401). Check THE_ODDS_API_KEY.${detail}`,
        cleanKey
      ),
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      remainingDailyAllowance: quota.remaining,
      rateLimitRemaining: requestsRemaining,
      requestsRemaining,
      requestsUsed,
      requestsLastCost,
      errorCode: 'http-error',
      errorMessage: `The Odds API returned HTTP ${response.status}.`,
    };
  }

  let parsed: unknown;
  try {
    parsed = await response.json();
  } catch {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      remainingDailyAllowance: quota.remaining,
      rateLimitRemaining: requestsRemaining,
      requestsRemaining,
      requestsUsed,
      requestsLastCost,
      errorCode: 'invalid-response',
      errorMessage: 'The Odds API returned invalid JSON.',
    };
  }

  if (requestsRemaining === 0) {
    const retryAfterUtc = computeNextUtcDayResetIso(now);
    await persistProviderCooldownForId(
      db,
      THE_ODDS_API_PROVIDER_ID,
      'daily',
      retryAfterUtc,
      'The Odds API reported 0 requests remaining.'
    );
  }

  const rows = Array.isArray(parsed) ? (parsed as T[]) : [];
  return {
    ok: true,
    data: rows,
    empty: rows.length === 0,
    statusCode: response.status,
    remainingDailyAllowance: quota.remaining,
    rateLimitRemaining: requestsRemaining,
    requestsRemaining,
    requestsUsed,
    requestsLastCost,
  };
}

// ---------- Strict Payload Parsers ----------

export function parseOddsApiSportsResponse(items: unknown[]): OddsApiSport[] {
  const out: OddsApiSport[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const key = typeof item.key === 'string' ? item.key.trim() : '';
    const title = typeof item.title === 'string' ? item.title.trim() : '';
    const group = typeof item.group === 'string' ? item.group.trim() : 'Other';
    if (!key || !title) continue;
    out.push({
      key,
      group,
      title,
      description: typeof item.description === 'string' ? item.description.trim() : '',
      active: Boolean(item.active),
      has_outrights: Boolean(item.has_outrights),
    });
  }
  return out;
}

export function filterFootballCompetitions(sports: OddsApiSport[]): OddsApiSport[] {
  return sports.filter(
    (s) => s.active && !s.has_outrights && s.group.toLowerCase() === 'soccer'
  );
}

const VALID_ODDS_REGIONS = new Set(['uk', 'eu', 'us', 'us2', 'au']);

export function sanitizeOddsApiRegions(input: string | string[] | undefined): string {
  const list = Array.isArray(input)
    ? input
    : typeof input === 'string'
      ? input.split(',')
      : ['eu', 'uk'];
  const cleaned = Array.from(
    new Set(
      list
        .map((r) => r.trim().toLowerCase())
        .filter((r) => VALID_ODDS_REGIONS.has(r))
    )
  );
  return cleaned.length > 0 ? cleaned.join(',') : 'eu,uk';
}

export function parseOddsApiEventsResponse(items: unknown[]): OddsApiEvent[] {
  const out: OddsApiEvent[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const sportKey = typeof item.sport_key === 'string' ? item.sport_key.trim() : '';
    const homeTeam = typeof item.home_team === 'string' ? item.home_team.trim() : '';
    const awayTeam = typeof item.away_team === 'string' ? item.away_team.trim() : '';
    const commence = typeof item.commence_time === 'string' ? item.commence_time.trim() : '';
    if (!id || !sportKey || !homeTeam || !awayTeam || !commence) continue;
    const parsedDate = new Date(commence);
    if (Number.isNaN(parsedDate.getTime())) continue;
    out.push({
      id,
      sport_key: sportKey,
      sport_title: typeof item.sport_title === 'string' ? item.sport_title.trim() : sportKey,
      commence_time: parsedDate.toISOString(),
      home_team: homeTeam,
      away_team: awayTeam,
    });
  }
  return out;
}

export function parseOddsApiOddsResponse(items: unknown[]): NormalizedBookmakerMarket[] {
  const out: NormalizedBookmakerMarket[] = [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const event = raw as Record<string, unknown>;
    const eventId = typeof event.id === 'string' ? event.id.trim() : '';
    const sportKey = typeof event.sport_key === 'string' ? event.sport_key.trim() : '';
    const homeTeam = typeof event.home_team === 'string' ? event.home_team.trim() : '';
    const awayTeam = typeof event.away_team === 'string' ? event.away_team.trim() : '';
    const commence = typeof event.commence_time === 'string' ? event.commence_time.trim() : '';
    if (!eventId || !homeTeam || !awayTeam || !commence) continue;
    const parsedDate = new Date(commence);
    if (Number.isNaN(parsedDate.getTime())) continue;

    const bookmakers = Array.isArray(event.bookmakers) ? event.bookmakers : [];
    for (const bkRaw of bookmakers) {
      if (!bkRaw || typeof bkRaw !== 'object') continue;
      const bk = bkRaw as Record<string, unknown>;
      const bkKey = typeof bk.key === 'string' ? bk.key.trim() : '';
      const bkTitle = typeof bk.title === 'string' ? bk.title.trim() : bkKey;
      if (!bkKey) continue;
      const bkUpdated = typeof bk.last_update === 'string' ? bk.last_update : null;
      const markets = Array.isArray(bk.markets) ? bk.markets : [];

      for (const mRaw of markets) {
        if (!mRaw || typeof mRaw !== 'object') continue;
        const m = mRaw as Record<string, unknown>;
        const mKey = typeof m.key === 'string' ? m.key.trim() : '';
        if (!mKey) continue;
        const outcomes = Array.isArray(m.outcomes) ? (m.outcomes as OddsApiOutcome[]) : [];
        if (outcomes.length === 0) continue;

        let homeOdds: number | null = null;
        let drawOdds: number | null = null;
        let awayOdds: number | null = null;
        let over25Odds: number | null = null;
        let under25Odds: number | null = null;
        let handicapLine: number | null = null;
        let handicapHomeOdds: number | null = null;
        let handicapAwayOdds: number | null = null;

        if (mKey === 'h2h') {
          for (const o of outcomes) {
            if (!isValidOddsDecimal(o?.price) || typeof o?.name !== 'string') continue;
            const n = o.name.trim().toLowerCase();
            if (n === homeTeam.toLowerCase()) homeOdds = o.price;
            else if (n === awayTeam.toLowerCase()) awayOdds = o.price;
            else if (n === 'draw') drawOdds = o.price;
          }
        } else if (mKey === 'totals') {
          for (const o of outcomes) {
            if (!isValidOddsDecimal(o?.price) || typeof o?.name !== 'string') continue;
            if (Number(o.point) === 2.5) {
              const n = o.name.trim().toLowerCase();
              if (n === 'over') over25Odds = o.price;
              else if (n === 'under') under25Odds = o.price;
            }
          }
        } else if (mKey === 'spreads') {
          for (const o of outcomes) {
            if (!isValidOddsDecimal(o?.price) || typeof o?.name !== 'string') continue;
            const n = o.name.trim().toLowerCase();
            if (n === homeTeam.toLowerCase()) {
              handicapHomeOdds = o.price;
              if (typeof o.point === 'number' && Number.isFinite(o.point)) handicapLine = o.point;
            } else if (n === awayTeam.toLowerCase()) {
              handicapAwayOdds = o.price;
            }
          }
        }

        // Skip rows with no valid odds parsed
        if (
          homeOdds === null &&
          drawOdds === null &&
          awayOdds === null &&
          over25Odds === null &&
          under25Odds === null &&
          handicapHomeOdds === null &&
          handicapAwayOdds === null
        ) {
          continue;
        }

        out.push({
          providerEventId: eventId,
          sportKey,
          homeTeam,
          awayTeam,
          kickoffUtc: parsedDate.toISOString(),
          bookmakerKey: bkKey,
          bookmakerTitle: bkTitle,
          marketKey: mKey,
          homeOdds,
          drawOdds,
          awayOdds,
          over25Odds,
          under25Odds,
          handicapLine,
          handicapHomeOdds,
          handicapAwayOdds,
          outcomesJson: JSON.stringify(outcomes.slice(0, 6)),
          sourceUpdatedAt: typeof m.last_update === 'string' ? m.last_update : bkUpdated,
        });
      }
    }
  }
  return out;
}

export function parseOddsApiScoresResponse(items: unknown[]): Array<{
  providerEventId: string;
  sportKey: string;
  homeTeam: string;
  awayTeam: string;
  kickoffUtc: string;
  completed: boolean;
  homeScore: number | null;
  awayScore: number | null;
}> {
  const out: Array<{
    providerEventId: string;
    sportKey: string;
    homeTeam: string;
    awayTeam: string;
    kickoffUtc: string;
    completed: boolean;
    homeScore: number | null;
    awayScore: number | null;
  }> = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    const sportKey = typeof item.sport_key === 'string' ? item.sport_key.trim() : '';
    const homeTeam = typeof item.home_team === 'string' ? item.home_team.trim() : '';
    const awayTeam = typeof item.away_team === 'string' ? item.away_team.trim() : '';
    const commence = typeof item.commence_time === 'string' ? item.commence_time.trim() : '';
    if (!id || !homeTeam || !awayTeam || !commence) continue;
    const parsedDate = new Date(commence);
    if (Number.isNaN(parsedDate.getTime())) continue;

    let homeScore: number | null = null;
    let awayScore: number | null = null;
    if (Array.isArray(item.scores)) {
      for (const sRaw of item.scores) {
        if (!sRaw || typeof sRaw !== 'object') continue;
        const s = sRaw as Record<string, unknown>;
        const name = typeof s.name === 'string' ? s.name.trim().toLowerCase() : '';
        const val = Number.parseInt(String(s.score ?? ''), 10);
        if (!Number.isInteger(val) || val < 0) continue;
        if (name === homeTeam.toLowerCase()) homeScore = val;
        if (name === awayTeam.toLowerCase()) awayScore = val;
      }
    }

    out.push({
      providerEventId: id,
      sportKey,
      homeTeam,
      awayTeam,
      kickoffUtc: parsedDate.toISOString(),
      completed: Boolean(item.completed),
      homeScore,
      awayScore,
    });
  }
  return out;
}

/**
 * Matches a The Odds API event safely against existing D1 fixtures by normalized
 * home/away team names, optional competition similarity, and kickoff within ±4 hours.
 * Returns null if zero or multiple ambiguous matches exist (never guesses!).
 */
export function matchOddsEventToFixture(
  event: {homeTeam: string; awayTeam: string; kickoffUtc: string; sportKey?: string},
  candidates: Array<{
    id: string;
    homeTeamName: string;
    awayTeamName: string;
    kickoffUtc: string;
    competitionName?: string;
  }>
): string | null {
  const evHome = normalizeTeamToken(event.homeTeam);
  const evAway = normalizeTeamToken(event.awayTeam);
  const evTime = new Date(event.kickoffUtc).getTime();
  if (!evHome || !evAway || Number.isNaN(evTime)) return null;

  const MAX_DIFF_MS = 4 * 60 * 60 * 1000;
  const matches = candidates.filter((c) => {
    const cTime = new Date(c.kickoffUtc).getTime();
    if (Number.isNaN(cTime) || Math.abs(cTime - evTime) > MAX_DIFF_MS) return false;
    const cHome = normalizeTeamToken(c.homeTeamName);
    const cAway = normalizeTeamToken(c.awayTeamName);
    if (!cHome || !cAway) return false;
    const homeMatch = cHome === evHome || cHome.includes(evHome) || evHome.includes(cHome);
    const awayMatch = cAway === evAway || cAway.includes(evAway) || evAway.includes(cAway);
    return homeMatch && awayMatch;
  });

  if (matches.length === 1) return matches[0].id;
  // Never match ambiguous candidates automatically
  return null;
}

/**
 * Safe read-only diagnostic check for The Odds API using /v4/sports (free metadata endpoint)
 * to verify key validity and capture remaining quota headers.
 */
export async function theOddsApiCheckStatus(
  apiKey: string | undefined,
  options: ProviderRequestOptions = {}
): Promise<{
  ok: boolean;
  statusCode: number | null;
  sportsCount?: number;
  footballCount?: number;
  requestsRemaining?: number | null;
  requestsUsed?: number | null;
  errorCode?: string;
  errorMessage?: string;
}> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      statusCode: null,
      errorCode: 'missing-api-key',
      errorMessage: 'THE_ODDS_API_KEY is not configured in Cloudflare Worker secrets.',
    };
  }
  const fetchImpl = options.fetchFn ?? fetch;
  try {
    const res = await fetchImpl(`${THE_ODDS_API_BASE_URL}/v4/sports`, {
      method: 'GET',
      headers: {
        'x-api-key': cleanKey,
        accept: 'application/json',
      },
    });
    const requestsRemaining = parseHeaderInt(res.headers, 'x-requests-remaining');
    const requestsUsed = parseHeaderInt(res.headers, 'x-requests-used');
    if (!res.ok) {
      return {
        ok: false,
        statusCode: res.status,
        requestsRemaining,
        requestsUsed,
        errorCode: res.status === 401 ? 'auth-error' : res.status === 429 ? 'rate-limited' : 'http-error',
        errorMessage: sanitizeSecret(`The Odds API status check returned HTTP ${res.status}.`, cleanKey),
      };
    }
    const body = (await res.json()) as unknown[];
    const sports = parseOddsApiSportsResponse(Array.isArray(body) ? body : []);
    const football = filterFootballCompetitions(sports);
    return {
      ok: true,
      statusCode: res.status,
      sportsCount: sports.length,
      footballCount: football.length,
      requestsRemaining,
      requestsUsed,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: null,
      errorCode: 'http-error',
      errorMessage: sanitizeSecret(
        err instanceof Error ? err.message : 'Network error calling The Odds API.',
        cleanKey
      ),
    };
  }
}
