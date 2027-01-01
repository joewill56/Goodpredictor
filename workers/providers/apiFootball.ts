// API-Football v3 Server-Side Provider Adapter for GOOD PREDICTOR
// Host: https://v3.football.api-sports.io
// Authenticates solely via server-side env.DATA_PROVIDER_API_KEY (x-apisports-key header).
// Enforces atomic daily quota reservation in D1 (`provider_usage_daily`), per-minute
// burst protection via X-RateLimit-Remaining headers, persistent cooldowns, request
// timeouts, sanitized logging (never exposes API keys), and strict payload validation.

import {
  API_FOOTBALL_PROVIDER_ID,
  computeNextUtcDayResetIso,
  deriveShortCode,
  encodeCooldownStatus,
  encodeErrorStatus,
  encodeOkStatus,
  isFatalSyncErrorCode,
  isRateLimitErrorCode,
  isValidIsoDate,
  isValidPositiveInt,
  loadProviderConfig,
  parseHeaderInt,
  parseProviderStatus,
  parseSafeInt,
  persistProviderCooldownForId,
  recordProviderEndpointStatus,
  reserveProviderQuotaForId,
  sanitizeSecret,
  type NormalizedCompetition,
  type NormalizedFixture,
  type NormalizedFixtureStatus,
  type NormalizedOdds,
  type NormalizedStandingsBundle,
  type NormalizedTeamInfo,
  type NormalizedTeamStanding,
  type ParsedProviderStatus,
  type ProviderCallResult,
  type ProviderConfigRow,
  type ProviderErrorCode,
  type ProviderRequestOptions,
  type RateLimitKind,
} from './types';

export {
  API_FOOTBALL_PROVIDER_ID,
  computeNextUtcDayResetIso,
  deriveShortCode,
  encodeCooldownStatus,
  encodeErrorStatus,
  encodeOkStatus,
  isFatalSyncErrorCode,
  isRateLimitErrorCode,
  isValidIsoDate,
  isValidPositiveInt,
  parseProviderStatus,
  sanitizeSecret,
  type NormalizedCompetition,
  type NormalizedFixture,
  type NormalizedFixtureStatus,
  type NormalizedOdds,
  type NormalizedStandingsBundle,
  type NormalizedTeamInfo,
  type NormalizedTeamStanding,
  type ParsedProviderStatus,
  type ProviderConfigRow,
  type RateLimitKind,
};

export const API_FOOTBALL_BASE_URL = 'https://v3.football.api-sports.io';
const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 20_000;

export interface ApiFootballEnvelope<T> {
  get?: string;
  parameters?: Record<string, string>;
  errors?: Record<string, string> | string[];
  results?: number;
  paging?: {current: number; total: number};
  response?: T[];
}

export type ApiFootballRequestOptions = ProviderRequestOptions;
export type ApiFootballErrorCode = ProviderErrorCode;
export type ApiFootballCallResult<T> = ProviderCallResult<T>;

export interface ApiFootballAccountStatus {
  ok: boolean;
  statusCode: number | null;
  accountName?: string | null;
  planName?: string | null;
  active?: boolean;
  requestsCurrent?: number | null;
  requestsLimitDay?: number | null;
  errorCode?: ApiFootballErrorCode;
  errorMessage?: string;
}

export function normalizeFixtureStatus(shortStatus?: string | null): NormalizedFixtureStatus {
  const code = (shortStatus ?? '').trim().toUpperCase();
  switch (code) {
    case 'TBD':
    case 'NS':
      return 'SCHEDULED';
    case '1H':
    case 'HT':
    case '2H':
    case 'ET':
    case 'BT':
    case 'P':
    case 'LIVE':
      return 'LIVE';
    case 'FT':
    case 'AET':
    case 'PEN':
      return 'FINISHED';
    case 'PST':
    case 'SUSP':
    case 'INT':
      return 'POSTPONED';
    case 'CANC':
    case 'ABD':
    case 'AWD':
    case 'WO':
      return 'CANCELLED';
    default:
      return 'SCHEDULED';
  }
}

export function parseMatchday(round?: string | null): number | null {
  if (!round) return null;
  const match = round.match(/(\d+)\s*$/);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isInteger(num) && num > 0 && num < 200 ? num : null;
}

function parsePositiveOdd(raw: unknown): number | null {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1.0) {
    return Number(raw.toFixed(3));
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseFloat(raw);
    if (Number.isFinite(parsed) && parsed > 1.0) {
      return Number(parsed.toFixed(3));
    }
  }
  return null;
}

function extractApiErrors(errors: unknown): string | null {
  if (!errors) return null;
  if (Array.isArray(errors)) {
    const messages = errors
      .map((e) => (typeof e === 'string' ? e.trim() : String(e)))
      .filter(Boolean);
    return messages.length > 0 ? messages.join('; ') : null;
  }
  if (typeof errors === 'object') {
    const entries = Object.entries(errors as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${String(v ?? '').trim()}`)
      .filter((s) => !s.endsWith(': '));
    return entries.length > 0 ? entries.join('; ') : null;
  }
  return null;
}

export async function loadApiFootballConfig(db: D1Database): Promise<ProviderConfigRow | null> {
  return loadProviderConfig(db, API_FOOTBALL_PROVIDER_ID);
}

export async function reserveProviderQuota(
  db: D1Database,
  dateUtc: string,
  dailyLimit: number,
  endpointPath: string
): Promise<{allowed: boolean; requestsUsed: number; dailyLimit: number; remaining: number}> {
  return reserveProviderQuotaForId(db, API_FOOTBALL_PROVIDER_ID, dateUtc, dailyLimit, endpointPath);
}

/**
 * Checks API-Football `/status` endpoint (zero daily quota cost per API-Football docs)
 * to diagnose key validity, plan name, and server-side request count.
 */
export async function apiFootballCheckStatus(
  apiKey: string | undefined,
  options: Pick<ApiFootballRequestOptions, 'timeoutMs' | 'fetchFn'> = {}
): Promise<ApiFootballAccountStatus> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      statusCode: null,
      errorCode: 'missing-api-key',
      errorMessage: 'DATA_PROVIDER_API_KEY is not configured.',
    };
  }
  const timeoutMs = Math.max(
    MIN_TIMEOUT_MS,
    Math.min(MAX_TIMEOUT_MS, options.timeoutMs ?? DEFAULT_TIMEOUT_MS)
  );
  const fetchImpl = options.fetchFn ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${API_FOOTBALL_BASE_URL}/status`, {
      method: 'GET',
      headers: {
        'x-apisports-key': cleanKey,
        accept: 'application/json',
      },
      signal: controller.signal,
    });
    if (!response.ok) {
      return {
        ok: false,
        statusCode: response.status,
        errorCode: response.status === 401 || response.status === 403 ? 'auth-error' : 'http-error',
        errorMessage: `API-Football /status returned HTTP ${response.status}.`,
      };
    }
    const payload = (await response.json()) as {
      errors?: Record<string, string> | string[];
      response?: {
        account?: {firstname?: string; lastname?: string; email?: string};
        subscription?: {plan?: string; active?: boolean};
        requests?: {current?: number; limit_day?: number};
      };
    };
    const apiErr = extractApiErrors(payload.errors);
    if (apiErr) {
      return {
        ok: false,
        statusCode: response.status,
        errorCode: 'api-error',
        errorMessage: sanitizeSecret(`API-Football /status error: ${apiErr}`, cleanKey),
      };
    }
    const r = payload.response;
    const nameParts = [r?.account?.firstname, r?.account?.lastname].filter(Boolean).join(' ').trim();
    return {
      ok: true,
      statusCode: response.status,
      accountName: nameParts || null,
      planName: r?.subscription?.plan ?? null,
      active: Boolean(r?.subscription?.active),
      requestsCurrent: typeof r?.requests?.current === 'number' ? r.requests.current : null,
      requestsLimitDay: typeof r?.requests?.limit_day === 'number' ? r.requests.limit_day : null,
    };
  } catch (err) {
    return {
      ok: false,
      statusCode: null,
      errorCode: 'http-error',
      errorMessage: sanitizeSecret(
        err instanceof Error ? err.message : 'Failed to reach API-Football /status.',
        cleanKey
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function apiFootballGet<T>(
  db: D1Database,
  apiKey: string | undefined,
  endpointPath: '/leagues' | '/standings' | '/teams' | '/fixtures' | '/odds',
  params: Record<string, string | number>,
  options: ApiFootballRequestOptions = {}
): Promise<ApiFootballCallResult<T>> {
  const cleanKey = (apiKey ?? '').trim();
  if (!cleanKey) {
    return {
      ok: false,
      data: [],
      statusCode: null,
      errorCode: 'missing-api-key',
      errorMessage: 'DATA_PROVIDER_API_KEY is not configured.',
    };
  }

  const config = await loadApiFootballConfig(db);
  if (!config || config.enabled !== 1) {
    return {
      ok: false,
      data: [],
      statusCode: null,
      errorCode: 'provider-disabled',
      errorMessage: 'API-Football provider is disabled in data_providers.',
    };
  }

  // Enforce fixed HTTPS allowlisted host — never fetch arbitrary URLs from DB/input
  const url = new URL(`${API_FOOTBALL_BASE_URL}${endpointPath}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, String(v));
  }

  const now = options.now ?? new Date();

  // Check active rate-limit cooldown BEFORE consuming quota or calling API-Football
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
        `API-Football ${parsedStatus.rateLimitType ?? 'rate'} limit cooldown active until ${parsedStatus.retryAfterUtc}.`,
        cleanKey
      ),
    };
  }

  const dateUtc = now.toISOString().slice(0, 10);
  const quota = await reserveProviderQuota(
    db,
    dateUtc,
    config.free_tier_daily_limit,
    endpointPath
  );
  if (!quota.allowed) {
    const retryAfterUtc = computeNextUtcDayResetIso(now);
    const msg = `Daily quota reached (${quota.requestsUsed}/${quota.dailyLimit}).`;
    await persistProviderCooldownForId(db, API_FOOTBALL_PROVIDER_ID, 'daily', retryAfterUtc, msg);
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
    response = await fetchImpl(url.toString(), {
      method: 'GET',
      headers: {
        'x-apisports-key': cleanKey,
        accept: 'application/json',
      },
      signal: controller.signal,
    });
  } catch (err) {
    const isAbort =
      err instanceof Error &&
      (err.name === 'AbortError' || err.message.toLowerCase().includes('abort'));
    await recordProviderEndpointStatus(db, API_FOOTBALL_PROVIDER_ID, dateUtc, endpointPath, null);
    return {
      ok: false,
      data: [],
      statusCode: null,
      remainingDailyAllowance: quota.remaining,
      errorCode: isAbort ? 'timeout' : 'http-error',
      errorMessage: sanitizeSecret(
        isAbort
          ? `API-Football request timed out after ${timeoutMs}ms.`
          : err instanceof Error
            ? err.message
            : 'Network error calling API-Football.',
        cleanKey
      ),
    };
  } finally {
    clearTimeout(timer);
  }

  // API-Football returns BOTH daily AND per-minute headers
  const rateLimitRemaining = parseHeaderInt(response.headers, 'x-ratelimit-requests-remaining');
  const rateLimitDaily = parseHeaderInt(response.headers, 'x-ratelimit-requests-limit');
  const rateLimitMinuteRemaining = parseHeaderInt(response.headers, 'x-ratelimit-remaining');
  const rateLimitMinuteLimit = parseHeaderInt(response.headers, 'x-ratelimit-limit');

  await recordProviderEndpointStatus(
    db,
    API_FOOTBALL_PROVIDER_ID,
    dateUtc,
    endpointPath,
    response.status
  );

  if (response.status === 429) {
    const retryHeader = Number.parseInt(response.headers.get('retry-after') ?? '', 10);
    const isDaily = rateLimitRemaining === 0;
    const retryAfterUtc = isDaily
      ? computeNextUtcDayResetIso(now)
      : new Date(
          now.getTime() +
            (Number.isFinite(retryHeader) && retryHeader > 0
              ? Math.min(300, Math.max(15, retryHeader))
              : 65) *
              1000
        ).toISOString();
    const rateLimitType: RateLimitKind = isDaily ? 'daily' : 'minute';
    const msg = isDaily
      ? 'API-Football daily request limit exceeded (HTTP 429).'
      : 'API-Football per-minute rate limit exceeded (HTTP 429).';
    await persistProviderCooldownForId(db, API_FOOTBALL_PROVIDER_ID, rateLimitType, retryAfterUtc, msg);
    return {
      ok: false,
      data: [],
      statusCode: 429,
      errorCode: isDaily ? 'rate-limited-daily' : 'rate-limited-minute',
      rateLimitType,
      retryAfterUtc,
      errorMessage: msg,
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  if (response.status === 401 || response.status === 403) {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      errorCode: 'auth-error',
      errorMessage: `API-Football authentication/access denied (HTTP ${response.status}). Check DATA_PROVIDER_API_KEY and subscription plan.`,
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  if (!response.ok) {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      errorCode: 'http-error',
      errorMessage: `API-Football returned HTTP ${response.status}.`,
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  let envelope: ApiFootballEnvelope<T>;
  try {
    envelope = (await response.json()) as ApiFootballEnvelope<T>;
  } catch {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      errorCode: 'invalid-response',
      errorMessage: 'API-Football returned invalid JSON.',
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  // API-Football frequently signals auth, quota, and plan errors inside HTTP 200 JSON.
  const apiError = extractApiErrors(envelope?.errors);
  if (apiError) {
    const lower = apiError.toLowerCase();
    const sanitizedMsg = sanitizeSecret(`API-Football error: ${apiError}`, cleanKey);

    const isMinuteLimit =
      lower.includes('ratelimit') ||
      lower.includes('per minute') ||
      lower.includes('too many requests');
    const isDailyLimit =
      lower.includes('for the day') ||
      lower.includes('daily') ||
      (lower.includes('request limit') && !isMinuteLimit) ||
      rateLimitRemaining === 0;
    const isAuthError =
      lower.includes('invalid api key') ||
      lower.includes('missing application key') ||
      lower.includes('token') ||
      lower.includes('unauthorized');
    const isPlanError =
      lower.includes('plan') ||
      lower.includes('subscription') ||
      lower.includes('not available') ||
      lower.includes('do not have access') ||
      lower.includes('free plans') ||
      lower.includes('suspended') ||
      lower.includes('upgrade');

    if (isMinuteLimit || isDailyLimit) {
      const rateLimitType: RateLimitKind = isMinuteLimit ? 'minute' : 'daily';
      const retryAfterUtc = isMinuteLimit
        ? new Date(now.getTime() + 65_000).toISOString()
        : computeNextUtcDayResetIso(now);
      await persistProviderCooldownForId(
        db,
        API_FOOTBALL_PROVIDER_ID,
        rateLimitType,
        retryAfterUtc,
        sanitizedMsg
      );
      return {
        ok: false,
        data: [],
        statusCode: 429,
        errorCode: isMinuteLimit ? 'rate-limited-minute' : 'rate-limited-daily',
        rateLimitType,
        retryAfterUtc,
        errorMessage: sanitizedMsg,
        rateLimitRemaining,
        rateLimitDaily,
        rateLimitMinuteRemaining,
        rateLimitMinuteLimit,
        remainingDailyAllowance: quota.remaining,
      };
    }

    if (isAuthError) {
      return {
        ok: false,
        data: [],
        statusCode: response.status,
        errorCode: 'auth-error',
        errorMessage: sanitizedMsg,
        rateLimitRemaining,
        rateLimitDaily,
        rateLimitMinuteRemaining,
        rateLimitMinuteLimit,
        remainingDailyAllowance: quota.remaining,
      };
    }

    if (isPlanError) {
      return {
        ok: false,
        data: [],
        statusCode: response.status,
        errorCode: 'plan-restricted',
        errorMessage: sanitizedMsg,
        rateLimitRemaining,
        rateLimitDaily,
        rateLimitMinuteRemaining,
        rateLimitMinuteLimit,
        remainingDailyAllowance: quota.remaining,
      };
    }

    return {
      ok: false,
      data: [],
      statusCode: response.status,
      errorCode: 'api-error',
      errorMessage: sanitizedMsg,
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  if (!Array.isArray(envelope?.response)) {
    return {
      ok: false,
      data: [],
      statusCode: response.status,
      errorCode: 'invalid-response',
      errorMessage: 'API-Football response envelope missing response array.',
      rateLimitRemaining,
      rateLimitDaily,
      rateLimitMinuteRemaining,
      rateLimitMinuteLimit,
      remainingDailyAllowance: quota.remaining,
    };
  }

  // Proactively record a cooldown if API-Football headers warn we hit 0 remaining
  if (rateLimitRemaining === 0) {
    await persistProviderCooldownForId(
      db,
      API_FOOTBALL_PROVIDER_ID,
      'daily',
      computeNextUtcDayResetIso(now),
      'API-Football daily header quota reached 0 remaining.'
    );
  } else if (rateLimitMinuteRemaining === 0) {
    await persistProviderCooldownForId(
      db,
      API_FOOTBALL_PROVIDER_ID,
      'minute',
      new Date(now.getTime() + 65_000).toISOString(),
      'API-Football per-minute header limit reached 0 remaining.'
    );
  }

  return {
    ok: true,
    data: envelope.response,
    empty: envelope.response.length === 0,
    statusCode: response.status,
    rateLimitRemaining,
    rateLimitDaily,
    rateLimitMinuteRemaining,
    rateLimitMinuteLimit,
    remainingDailyAllowance: quota.remaining,
    paging: envelope.paging,
  };
}

// ---------- Strict Payload Parsers (official API-Football v3 shapes) ----------

interface RawLeagueItem {
  league?: {id?: number; name?: string; logo?: string | null};
  country?: {name?: string; code?: string | null};
  seasons?: Array<{year?: number; current?: boolean; start?: string; end?: string}>;
}

export function parseLeaguesResponse(items: RawLeagueItem[]): NormalizedCompetition[] {
  const out: NormalizedCompetition[] = [];
  for (const item of items) {
    const id = item?.league?.id;
    const name = item?.league?.name?.trim();
    if (!isValidPositiveInt(id) || !name) continue;
    const validSeasons = (item.seasons ?? [])
      .filter((s) => isValidPositiveInt(s?.year))
      .map((s) => ({year: s.year as number, current: Boolean(s.current)}));
    const availableSeasons = Array.from(new Set(validSeasons.map((s) => s.year))).sort(
      (a, b) => b - a
    );
    const currentSeason =
      validSeasons.find((s) => s.current) ?? validSeasons[validSeasons.length - 1];
    const seasonYear = currentSeason?.year ?? new Date().getUTCFullYear();
    out.push({
      externalId: String(id),
      name,
      country: item.country?.name?.trim() || 'International',
      code: deriveShortCode(name),
      season: String(seasonYear),
      seasonExternalId: String(seasonYear),
      availableSeasons,
      isCurrentSeason: Boolean(currentSeason?.current),
      logoUrl: typeof item.league?.logo === 'string' ? item.league.logo : null,
    });
  }
  return out;
}

interface RawTeamItem {
  team?: {
    id?: number;
    name?: string;
    code?: string | null;
    logo?: string | null;
  };
}

export function parseTeamsResponse(items: RawTeamItem[]): NormalizedTeamInfo[] {
  const out: NormalizedTeamInfo[] = [];
  for (const item of items) {
    const id = item?.team?.id;
    const name = item?.team?.name?.trim();
    if (!isValidPositiveInt(id) || !name) continue;
    out.push({
      externalId: String(id),
      name,
      shortName: deriveShortCode(name, item.team?.code),
      logoUrl: typeof item.team?.logo === 'string' ? item.team.logo : null,
    });
  }
  return out;
}

interface RawStandingRow {
  team?: {id?: number; name?: string; logo?: string | null};
  points?: number;
  form?: string | null;
  all?: {
    played?: number;
    win?: number;
    draw?: number;
    lose?: number;
    goals?: {for?: number; against?: number};
  };
  home?: {played?: number; goals?: {for?: number; against?: number}};
  away?: {played?: number; goals?: {for?: number; against?: number}};
}

interface RawStandingsItem {
  league?: {
    id?: number;
    name?: string;
    country?: string;
    logo?: string | null;
    season?: number;
    standings?: RawStandingRow[][];
  };
}

export function parseStandingsResponse(items: RawStandingsItem[]): NormalizedStandingsBundle[] {
  const bundles: NormalizedStandingsBundle[] = [];
  for (const item of items) {
    const lg = item?.league;
    if (!lg || !isValidPositiveInt(lg.id) || !lg.name?.trim()) continue;
    const competition: NormalizedCompetition = {
      externalId: String(lg.id),
      name: lg.name.trim(),
      country: lg.country?.trim() || 'International',
      code: deriveShortCode(lg.name),
      season: String(lg.season ?? new Date().getUTCFullYear()),
      seasonExternalId: String(lg.season ?? new Date().getUTCFullYear()),
      logoUrl: typeof lg.logo === 'string' ? lg.logo : null,
    };

    const groups = Array.isArray(lg.standings) ? lg.standings : [];
    const seenTeamIds = new Set<string>();
    const teams: NormalizedTeamStanding[] = [];

    for (const group of groups) {
      if (!Array.isArray(group)) continue;
      for (const row of group) {
        const teamId = row?.team?.id;
        const teamName = row?.team?.name?.trim();
        if (!isValidPositiveInt(teamId) || !teamName) continue;
        const extId = String(teamId);
        if (seenTeamIds.has(extId)) continue;
        seenTeamIds.add(extId);

        const cleanForm = (row.form ?? '')
          .toUpperCase()
          .replace(/[^WDL]/g, '')
          .slice(-5);

        teams.push({
          externalId: extId,
          name: teamName,
          shortName: deriveShortCode(teamName),
          logoUrl: typeof row.team?.logo === 'string' ? row.team.logo : null,
          matchesPlayed: parseSafeInt(row.all?.played),
          won: parseSafeInt(row.all?.win),
          drawn: parseSafeInt(row.all?.draw),
          lost: parseSafeInt(row.all?.lose),
          goalsFor: parseSafeInt(row.all?.goals?.for),
          goalsAgainst: parseSafeInt(row.all?.goals?.against),
          points: parseSafeInt(row.points),
          recentForm: cleanForm,
          homePlayed: parseSafeInt(row.home?.played),
          homeGoalsFor: parseSafeInt(row.home?.goals?.for),
          homeGoalsAgainst: parseSafeInt(row.home?.goals?.against),
          awayPlayed: parseSafeInt(row.away?.played),
          awayGoalsFor: parseSafeInt(row.away?.goals?.for),
          awayGoalsAgainst: parseSafeInt(row.away?.goals?.against),
        });
      }
    }

    bundles.push({competition, teams});
  }
  return bundles;
}

interface RawFixtureItem {
  fixture?: {
    id?: number;
    date?: string;
    venue?: {name?: string | null};
    status?: {short?: string | null};
  };
  league?: {
    id?: number;
    name?: string;
    country?: string;
    logo?: string | null;
    season?: number;
    round?: string | null;
  };
  teams?: {
    home?: {id?: number; name?: string; logo?: string | null};
    away?: {id?: number; name?: string; logo?: string | null};
  };
  goals?: {home?: number | null; away?: number | null};
}

export function parseFixturesResponse(items: RawFixtureItem[]): NormalizedFixture[] {
  const out: NormalizedFixture[] = [];
  for (const item of items) {
    const fixId = item?.fixture?.id;
    const lgId = item?.league?.id;
    const homeId = item?.teams?.home?.id;
    const awayId = item?.teams?.away?.id;
    const dateRaw = item?.fixture?.date;
    const homeName = item?.teams?.home?.name?.trim();
    const awayName = item?.teams?.away?.name?.trim();

    if (
      !isValidPositiveInt(fixId) ||
      !isValidPositiveInt(lgId) ||
      !isValidPositiveInt(homeId) ||
      !isValidPositiveInt(awayId) ||
      !homeName ||
      !awayName ||
      !dateRaw
    ) {
      continue;
    }

    const parsedDate = new Date(dateRaw);
    if (Number.isNaN(parsedDate.getTime())) continue;

    const homeScore =
      typeof item.goals?.home === 'number' &&
      Number.isInteger(item.goals.home) &&
      item.goals.home >= 0
        ? item.goals.home
        : null;
    const awayScore =
      typeof item.goals?.away === 'number' &&
      Number.isInteger(item.goals.away) &&
      item.goals.away >= 0
        ? item.goals.away
        : null;

    out.push({
      externalId: String(fixId),
      competitionExternalId: String(lgId),
      competitionName: item.league?.name?.trim() || `League ${lgId}`,
      competitionCountry: item.league?.country?.trim() || 'International',
      competitionSeason: String(item.league?.season ?? parsedDate.getUTCFullYear()),
      competitionLogoUrl: typeof item.league?.logo === 'string' ? item.league.logo : null,
      homeTeamExternalId: String(homeId),
      homeTeamName: homeName,
      homeTeamLogoUrl: typeof item.teams?.home?.logo === 'string' ? item.teams.home.logo : null,
      awayTeamExternalId: String(awayId),
      awayTeamName: awayName,
      awayTeamLogoUrl: typeof item.teams?.away?.logo === 'string' ? item.teams.away.logo : null,
      kickoffUtc: parsedDate.toISOString(),
      matchday: parseMatchday(item.league?.round),
      status: normalizeFixtureStatus(item.fixture?.status?.short),
      homeScore,
      awayScore,
      venue:
        typeof item.fixture?.venue?.name === 'string' && item.fixture.venue.name.trim()
          ? item.fixture.venue.name.trim()
          : null,
    });
  }
  return out;
}

interface RawOddsValue {
  value?: string | number;
  odd?: string | number;
  handicap?: string | number | null;
  suspended?: boolean;
}

interface RawOddsItem {
  fixture?: {id?: number};
  update?: string;
  bookmakers?: Array<{
    id?: number;
    name?: string;
    bets?: Array<{
      id?: number;
      name?: string;
      values?: RawOddsValue[];
    }>;
  }>;
}

export function parseOddsResponse(items: RawOddsItem[], fallbackNowIso: string): NormalizedOdds[] {
  const out: NormalizedOdds[] = [];
  for (const item of items) {
    const fixId = item?.fixture?.id;
    if (!isValidPositiveInt(fixId)) continue;
    const bookmakers = Array.isArray(item.bookmakers) ? item.bookmakers : [];

    let home: number | null = null;
    let draw: number | null = null;
    let away: number | null = null;
    let over25: number | null = null;
    let bttsYes: number | null = null;

    for (const bm of bookmakers) {
      const bets = Array.isArray(bm?.bets) ? bm.bets : [];
      for (const bet of bets) {
        const values = Array.isArray(bet?.values) ? bet.values : [];
        const betName = (bet.name ?? '').toLowerCase();

        if (bet.id === 1 || betName === 'match winner') {
          for (const v of values) {
            if (v?.suspended) continue;
            const label = String(v?.value ?? '').trim().toLowerCase();
            const odd = parsePositiveOdd(v?.odd);
            if (!odd) continue;
            if (home === null && label === 'home') home = odd;
            else if (draw === null && label === 'draw') draw = odd;
            else if (away === null && label === 'away') away = odd;
          }
        }

        if (bet.id === 5 || betName === 'goals over/under') {
          for (const v of values) {
            if (v?.suspended) continue;
            const label = String(v?.value ?? '').trim().toLowerCase();
            const handicap = v?.handicap != null ? String(v.handicap).trim() : '';
            const odd = parsePositiveOdd(v?.odd);
            if (!odd) continue;
            if (
              over25 === null &&
              (label === 'over 2.5' || (label === 'over' && handicap === '2.5'))
            ) {
              over25 = odd;
            }
          }
        }

        if (bet.id === 8 || betName === 'both teams score') {
          for (const v of values) {
            if (v?.suspended) continue;
            const label = String(v?.value ?? '').trim().toLowerCase();
            const odd = parsePositiveOdd(v?.odd);
            if (!odd) continue;
            if (bttsYes === null && label === 'yes') bttsYes = odd;
          }
        }
      }
      if (home !== null && draw !== null && away !== null && over25 !== null && bttsYes !== null) {
        break;
      }
    }

    if (home === null && draw === null && away === null && over25 === null && bttsYes === null) {
      continue;
    }

    const updatedRaw = item.update ? new Date(item.update) : null;
    const updatedAt =
      updatedRaw && !Number.isNaN(updatedRaw.getTime()) ? updatedRaw.toISOString() : fallbackNowIso;

    out.push({
      fixtureExternalId: String(fixId),
      home,
      draw,
      away,
      over25,
      bttsYes,
      updatedAt,
    });
  }
  return out;
}
