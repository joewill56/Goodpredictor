// API-Football v3 Server-Side Provider Adapter for GOOD PREDICTOR
// Host: https://v3.football.api-sports.io
// Authenticates solely via server-side env.DATA_PROVIDER_API_KEY (x-apisports-key header).
// Enforces atomic daily quota reservation in D1 (`provider_usage_daily`), request timeouts,
// sanitized logging (never exposes API keys), and strict payload validation.

export const API_FOOTBALL_PROVIDER_ID = 'api-football';
export const API_FOOTBALL_BASE_URL = 'https://v3.football.api-sports.io';
const DEFAULT_TIMEOUT_MS = 10_000;
const MIN_TIMEOUT_MS = 1_000;
const MAX_TIMEOUT_MS = 20_000;

export type NormalizedFixtureStatus =
  | 'SCHEDULED'
  | 'LIVE'
  | 'FINISHED'
  | 'POSTPONED'
  | 'CANCELLED';

export interface ProviderConfigRow {
  id: string;
  name: string;
  endpoint_base: string;
  free_tier_daily_limit: number;
  enabled: number;
  last_sync_at: string | null;
  last_status: string | null;
}

export interface ApiFootballEnvelope<T> {
  get?: string;
  parameters?: Record<string, string>;
  errors?: Record<string, string> | string[];
  results?: number;
  paging?: {current: number; total: number};
  response?: T[];
}

export interface NormalizedCompetition {
  externalId: string;
  name: string;
  country: string;
  code: string;
  season: string;
  logoUrl: string | null;
}

export interface NormalizedTeamStanding {
  externalId: string;
  name: string;
  shortName: string;
  logoUrl: string | null;
  matchesPlayed: number;
  won: number;
  drawn: number;
  lost: number;
  goalsFor: number;
  goalsAgainst: number;
  points: number;
  recentForm: string;
  homePlayed: number;
  homeGoalsFor: number;
  homeGoalsAgainst: number;
  awayPlayed: number;
  awayGoalsFor: number;
  awayGoalsAgainst: number;
}

export interface NormalizedStandingsBundle {
  competition: NormalizedCompetition;
  teams: NormalizedTeamStanding[];
}

export interface NormalizedFixture {
  externalId: string;
  competitionExternalId: string;
  competitionName: string;
  competitionCountry: string;
  competitionSeason: string;
  competitionLogoUrl: string | null;
  homeTeamExternalId: string;
  homeTeamName: string;
  homeTeamLogoUrl: string | null;
  awayTeamExternalId: string;
  awayTeamName: string;
  awayTeamLogoUrl: string | null;
  kickoffUtc: string;
  matchday: number | null;
  status: NormalizedFixtureStatus;
  homeScore: number | null;
  awayScore: number | null;
  venue: string | null;
}

export interface NormalizedOdds {
  fixtureExternalId: string;
  home: number | null;
  draw: number | null;
  away: number | null;
  over25: number | null;
  bttsYes: number | null;
  updatedAt: string;
}

export interface NormalizedTeamInfo {
  externalId: string;
  name: string;
  shortName: string;
  logoUrl: string | null;
}

export interface ApiFootballRequestOptions {
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  now?: Date;
}

export type ApiFootballErrorCode =
  | 'provider-disabled'
  | 'missing-api-key'
  | 'quota-exhausted'
  | 'rate-limited'
  | 'rate-limited-minute'
  | 'rate-limited-daily'
  | 'provider-cooldown'
  | 'auth-error'
  | 'plan-restricted'
  | 'timeout'
  | 'http-error'
  | 'api-error'
  | 'invalid-response'
  | 'invalid-params';

export type RateLimitKind = 'minute' | 'daily';

export interface ParsedProviderStatus {
  rateLimited: boolean;
  rateLimitType: RateLimitKind | null;
  retryAfterUtc: string | null;
  lastError: string | null;
  lastSuccessSyncAt: string | null;
  rawStatus: string | null;
}

export interface ApiFootballCallResult<T> {
  ok: boolean;
  data: T[];
  empty?: boolean;
  statusCode: number | null;
  errorCode?: ApiFootballErrorCode;
  errorMessage?: string;
  retryAfterUtc?: string | null;
  rateLimitType?: RateLimitKind | null;
  rateLimitRemaining?: number | null;
  rateLimitDaily?: number | null;
  paging?: {current: number; total: number};
}

export function sanitizeSecret(text: string, apiKey?: string): string {
  let clean = text;
  if (apiKey && apiKey.trim().length >= 4) {
    clean = clean.split(apiKey.trim()).join('[REDACTED]');
  }
  return clean.slice(0, 300);
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export function isValidPositiveInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

export function deriveShortCode(name: string, explicitCode?: string | null): string {
  const cleanExplicit = (explicitCode ?? '').trim().toUpperCase();
  if (cleanExplicit.length >= 2 && cleanExplicit.length <= 5) return cleanExplicit;
  const alpha = name
    .replace(/[^A-Za-z0-9\s]/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (alpha.length === 1) return alpha[0].slice(0, 3).toUpperCase();
  return alpha
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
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

function parseSafeInt(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.trunc(raw);
  }
  return fallback;
}

function parseHeaderInt(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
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

export function isFatalSyncErrorCode(code?: ApiFootballErrorCode | string): boolean {
  return (
    code === 'provider-disabled' ||
    code === 'missing-api-key' ||
    code === 'quota-exhausted' ||
    code === 'rate-limited' ||
    code === 'rate-limited-minute' ||
    code === 'rate-limited-daily' ||
    code === 'provider-cooldown' ||
    code === 'auth-error' ||
    code === 'plan-restricted'
  );
}

export function isRateLimitErrorCode(code?: ApiFootballErrorCode | string): boolean {
  return (
    code === 'quota-exhausted' ||
    code === 'rate-limited' ||
    code === 'rate-limited-minute' ||
    code === 'rate-limited-daily' ||
    code === 'provider-cooldown'
  );
}

export function computeNextUtcDayResetIso(now: Date): string {
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 5, 0)
  ).toISOString();
}

export function encodeCooldownStatus(
  kind: RateLimitKind,
  retryAfterUtc: string,
  reason: string
): string {
  const cleanReason = reason.replace(/\|/g, ' ').slice(0, 120);
  return `cooldown:${kind}|${retryAfterUtc}|${cleanReason}`.slice(0, 220);
}

export function encodeOkStatus(actionLabel: string, nowIso: string): string {
  return `ok|${nowIso}|${actionLabel.replace(/\|/g, ' ')}`.slice(0, 220);
}

export function encodeErrorStatus(code: string, nowIso: string, reason: string): string {
  return `error|${code}|${nowIso}|${reason.replace(/\|/g, ' ')}`.slice(0, 220);
}

export function parseProviderStatus(
  rawStatus: string | null | undefined,
  usageRow?: {requests_used?: number; daily_limit_snapshot?: number} | null,
  dailyLimit?: number,
  now: Date = new Date()
): ParsedProviderStatus {
  const raw = rawStatus?.trim() || null;
  let rateLimited = false;
  let rateLimitType: RateLimitKind | null = null;
  let retryAfterUtc: string | null = null;
  let lastError: string | null = null;
  let lastSuccessSyncAt: string | null = null;

  if (raw) {
    if (raw.startsWith('cooldown:')) {
      const rest = raw.slice('cooldown:'.length);
      const [kindRaw, retryRaw, ...reasonParts] = rest.split('|');
      const kind: RateLimitKind = kindRaw === 'daily' ? 'daily' : 'minute';
      const parsedRetry = retryRaw ? new Date(retryRaw) : null;
      const reasonText = reasonParts.join('|').trim() || `API-Football ${kind} rate limit active.`;
      if (parsedRetry && !Number.isNaN(parsedRetry.getTime()) && parsedRetry.getTime() > now.getTime()) {
        rateLimited = true;
        rateLimitType = kind;
        retryAfterUtc = parsedRetry.toISOString();
      }
      lastError = reasonText;
    } else if (raw.startsWith('ok|')) {
      const [, ts, ...detailParts] = raw.split('|');
      if (ts && !Number.isNaN(new Date(ts).getTime())) {
        lastSuccessSyncAt = new Date(ts).toISOString();
      }
      void detailParts;
    } else if (raw.startsWith('error|')) {
      const [, code, , ...reasonParts] = raw.split('|');
      lastError = reasonParts.join('|').trim() || code || 'API-Football error.';
    } else if (raw.includes('-error:')) {
      lastError = raw.split('-error:').slice(1).join('-error:').trim() || raw;
    }
  }

  const effectiveLimit =
    typeof dailyLimit === 'number' && dailyLimit > 0
      ? dailyLimit
      : typeof usageRow?.daily_limit_snapshot === 'number'
        ? usageRow.daily_limit_snapshot
        : 0;
  const used = typeof usageRow?.requests_used === 'number' ? usageRow.requests_used : 0;

  if (!rateLimited && effectiveLimit > 0 && used >= effectiveLimit) {
    rateLimited = true;
    rateLimitType = 'daily';
    retryAfterUtc = computeNextUtcDayResetIso(now);
    lastError = lastError ?? `Daily quota reached (${used}/${effectiveLimit}).`;
  }

  return {
    rateLimited,
    rateLimitType,
    retryAfterUtc,
    lastError,
    lastSuccessSyncAt,
    rawStatus: raw,
  };
}

export async function loadApiFootballConfig(db: D1Database): Promise<ProviderConfigRow | null> {
  return db
    .prepare(
      `SELECT id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status
       FROM data_providers WHERE id = ?`
    )
    .bind(API_FOOTBALL_PROVIDER_ID)
    .first<ProviderConfigRow>();
}

async function persistProviderCooldown(
  db: D1Database,
  kind: RateLimitKind,
  retryAfterUtc: string,
  reason: string
): Promise<void> {
  await db
    .prepare(
      `UPDATE data_providers
       SET last_sync_at = datetime('now'), last_status = ?
       WHERE id = ?`
    )
    .bind(encodeCooldownStatus(kind, retryAfterUtc, reason), API_FOOTBALL_PROVIDER_ID)
    .run()
    .catch(() => undefined);
}

/**
 * Atomically reserves 1 request unit against the configured daily limit in
 * `provider_usage_daily`. Never allows concurrent Worker invocations to exceed
 * `dailyLimit`.
 */
export async function reserveProviderQuota(
  db: D1Database,
  dateUtc: string,
  dailyLimit: number,
  endpointPath: string
): Promise<{allowed: boolean; requestsUsed: number; dailyLimit: number}> {
  const safeLimit = Math.max(0, Math.trunc(dailyLimit));
  if (safeLimit <= 0) {
    return {allowed: false, requestsUsed: 0, dailyLimit: safeLimit};
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO provider_usage_daily (
         provider_id, date_utc, requests_used, daily_limit_snapshot,
         last_endpoint, last_status_code, updated_at
       ) VALUES (?, ?, 0, ?, ?, NULL, datetime('now'))`
    )
    .bind(API_FOOTBALL_PROVIDER_ID, dateUtc, safeLimit, endpointPath)
    .run();

  const updateRes = await db
    .prepare(
      `UPDATE provider_usage_daily
       SET requests_used = requests_used + 1,
           daily_limit_snapshot = ?,
           last_endpoint = ?,
           updated_at = datetime('now')
       WHERE provider_id = ? AND date_utc = ? AND requests_used < ?`
    )
    .bind(safeLimit, endpointPath, API_FOOTBALL_PROVIDER_ID, dateUtc, safeLimit)
    .run();

  const row = await db
    .prepare(
      `SELECT requests_used FROM provider_usage_daily
       WHERE provider_id = ? AND date_utc = ?`
    )
    .bind(API_FOOTBALL_PROVIDER_ID, dateUtc)
    .first<{requests_used: number}>();

  const changed = updateRes.meta?.changes;
  const allowed = typeof changed === 'number' ? changed > 0 : false;
  return {
    allowed,
    requestsUsed: row?.requests_used ?? (allowed ? 1 : safeLimit),
    dailyLimit: safeLimit,
  };
}

async function recordProviderStatus(
  db: D1Database,
  dateUtc: string,
  endpointPath: string,
  statusCode: number | null
): Promise<void> {
  await db
    .prepare(
      `UPDATE provider_usage_daily
       SET last_endpoint = ?, last_status_code = ?, updated_at = datetime('now')
       WHERE provider_id = ? AND date_utc = ?`
    )
    .bind(endpointPath, statusCode, API_FOOTBALL_PROVIDER_ID, dateUtc)
    .run();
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
  const parsedStatus = parseProviderStatus(config.last_status, null, config.free_tier_daily_limit, now);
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
    await persistProviderCooldown(db, 'daily', retryAfterUtc, msg);
    return {
      ok: false,
      data: [],
      statusCode: 429,
      errorCode: 'quota-exhausted',
      rateLimitType: 'daily',
      retryAfterUtc,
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
    await recordProviderStatus(db, dateUtc, endpointPath, null).catch(() => undefined);
    return {
      ok: false,
      data: [],
      statusCode: null,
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

  const rateLimitRemaining = parseHeaderInt(response.headers, 'x-ratelimit-requests-remaining');
  const rateLimitDaily = parseHeaderInt(response.headers, 'x-ratelimit-requests-limit');
  await recordProviderStatus(db, dateUtc, endpointPath, response.status).catch(() => undefined);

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
    await persistProviderCooldown(db, rateLimitType, retryAfterUtc, msg);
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
      lower.includes('plan') || lower.includes('subscription') || lower.includes('not available');

    if (isMinuteLimit || isDailyLimit) {
      const rateLimitType: RateLimitKind = isMinuteLimit ? 'minute' : 'daily';
      const retryAfterUtc = isMinuteLimit
        ? new Date(now.getTime() + 65_000).toISOString()
        : computeNextUtcDayResetIso(now);
      await persistProviderCooldown(db, rateLimitType, retryAfterUtc, sanitizedMsg);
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
    };
  }

  return {
    ok: true,
    data: envelope.response,
    empty: envelope.response.length === 0,
    statusCode: response.status,
    rateLimitRemaining,
    rateLimitDaily,
    paging: envelope.paging,
  };
}

// ---------- Strict Payload Parsers (official API-Football v3 shapes) ----------

interface RawLeagueItem {
  league?: {id?: number; name?: string; logo?: string | null};
  country?: {name?: string; code?: string | null};
  seasons?: Array<{year?: number; current?: boolean}>;
}

export function parseLeaguesResponse(items: RawLeagueItem[]): NormalizedCompetition[] {
  const out: NormalizedCompetition[] = [];
  for (const item of items) {
    const id = item?.league?.id;
    const name = item?.league?.name?.trim();
    if (!isValidPositiveInt(id) || !name) continue;
    const currentSeason =
      item.seasons?.find((s) => s?.current && isValidPositiveInt(s.year)) ??
      item.seasons?.find((s) => isValidPositiveInt(s.year));
    const seasonYear = currentSeason?.year ?? new Date().getUTCFullYear();
    out.push({
      externalId: String(id),
      name,
      country: item.country?.name?.trim() || 'International',
      code: deriveShortCode(name),
      season: String(seasonYear),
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
      typeof item.goals?.home === 'number' && Number.isInteger(item.goals.home) && item.goals.home >= 0
        ? item.goals.home
        : null;
    const awayScore =
      typeof item.goals?.away === 'number' && Number.isInteger(item.goals.away) && item.goals.away >= 0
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

    // Select first valid non-suspended price from available bookmakers
    for (const bm of bookmakers) {
      const bets = Array.isArray(bm?.bets) ? bm.bets : [];
      for (const bet of bets) {
        const values = Array.isArray(bet?.values) ? bet.values : [];
        const betName = (bet.name ?? '').toLowerCase();

        // Market 1: Match Winner (1X2)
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

        // Market 5: Goals Over/Under 2.5 (supports both "Over 2.5" and value="Over" + handicap="2.5")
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

        // Market 8: Both Teams Score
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
      updatedRaw && !Number.isNaN(updatedRaw.getTime())
        ? updatedRaw.toISOString()
        : fallbackNowIso;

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
