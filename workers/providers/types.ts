// Shared Provider-Independent Domain Types, Status Codec, Lock & Quota Helpers
// Used by API-Football v3 and The Odds API v4 adapters.

export const API_FOOTBALL_PROVIDER_ID = 'api-football';
export const THE_ODDS_API_PROVIDER_ID = 'the-odds-api';

export type FootballProviderId = typeof API_FOOTBALL_PROVIDER_ID | typeof THE_ODDS_API_PROVIDER_ID;

export interface AllowedProviderAdapter {
  key: FootballProviderId;
  label: string;
  allowedBaseUrl: string;
  allowedHost: string;
  defaultSecretName: string;
  defaultDailyLimit: number;
  description: string;
}

/**
 * Strict SSRF-safe adapter registry. Workers may ONLY fetch from these verified HTTPS origins.
 */
export const ALLOWED_PROVIDER_ADAPTERS: AllowedProviderAdapter[] = [
  {
    key: API_FOOTBALL_PROVIDER_ID,
    label: 'API-Football v3',
    allowedBaseUrl: 'https://v3.football.api-sports.io',
    allowedHost: 'v3.football.api-sports.io',
    defaultSecretName: 'DATA_PROVIDER_API_KEY',
    defaultDailyLimit: 100,
    description: 'Competitions, seasons, teams, standings, team statistics, and fixtures.',
  },
  {
    key: THE_ODDS_API_PROVIDER_ID,
    label: 'The Odds API v4',
    allowedBaseUrl: 'https://api.the-odds-api.com',
    allowedHost: 'api.the-odds-api.com',
    defaultSecretName: 'THE_ODDS_API_KEY',
    defaultDailyLimit: 16,
    description: 'Sports discovery, upcoming/live events, bookmaker odds (h2h, totals, spreads), and scores.',
  },
];

export function validateProviderBaseUrl(adapterKey: string, baseUrl: string): {ok: boolean; normalized?: string; error?: string} {
  const adapter = ALLOWED_PROVIDER_ADAPTERS.find((a) => a.key === adapterKey);
  if (!adapter) {
    return {ok: false, error: `Unsupported adapter '${adapterKey}'. Allowed: api-football, the-odds-api.`};
  }
  let parsed: URL;
  try {
    parsed = new URL(baseUrl.trim());
  } catch {
    return {ok: false, error: 'Invalid provider base URL.'};
  }
  if (parsed.protocol !== 'https:') {
    return {ok: false, error: 'Provider base URL must use HTTPS.'};
  }
  if (parsed.hostname.toLowerCase() !== adapter.allowedHost) {
    return {
      ok: false,
      error: `For security, adapter '${adapterKey}' only permits host '${adapter.allowedHost}'.`,
    };
  }
  return {ok: true, normalized: adapter.allowedBaseUrl};
}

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

export interface NormalizedCompetition {
  externalId: string;
  name: string;
  country: string;
  code: string;
  /** Human-readable season label or year stored in competitions.season */
  season: string;
  /** Optional provider-specific season ID (used by Sportmonks v3) */
  seasonExternalId?: string | null;
  /** Optional list of available season years/IDs reported by the provider */
  availableSeasons?: number[];
  /** Optional flag indicating whether the provider marked this season current */
  isCurrentSeason?: boolean;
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

export interface ProviderRequestOptions {
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  now?: Date;
  /** Sequential spacing between outbound calls in the same sync run (ms). */
  requestDelayMs?: number;
}

export type ProviderErrorCode =
  | 'provider-disabled'
  | 'missing-api-key'
  | 'quota-exhausted'
  | 'rate-limited'
  | 'rate-limited-minute'
  | 'rate-limited-daily'
  | 'provider-cooldown'
  | 'provider-busy'
  | 'auth-error'
  | 'plan-restricted'
  | 'timeout'
  | 'http-error'
  | 'api-error'
  | 'invalid-response'
  | 'invalid-params';

export type RateLimitKind = 'minute' | 'daily' | 'hourly';

export interface ParsedProviderStatus {
  rateLimited: boolean;
  rateLimitType: RateLimitKind | null;
  retryAfterUtc: string | null;
  syncRunning: boolean;
  syncLockUntilUtc: string | null;
  lastError: string | null;
  lastSuccessSyncAt: string | null;
  rawStatus: string | null;
}

export interface ProviderCallResult<T> {
  ok: boolean;
  data: T[];
  empty?: boolean;
  statusCode: number | null;
  errorCode?: ProviderErrorCode;
  errorMessage?: string;
  retryAfterUtc?: string | null;
  rateLimitType?: RateLimitKind | null;
  /** Daily remaining requests reported by provider headers/envelope */
  rateLimitRemaining?: number | null;
  /** Daily limit reported by provider headers/envelope */
  rateLimitDaily?: number | null;
  /** Per-minute / per-window remaining requests reported by provider headers/envelope */
  rateLimitMinuteRemaining?: number | null;
  /** Per-minute / per-window limit reported by provider headers/envelope */
  rateLimitMinuteLimit?: number | null;
  /** Local D1 remaining daily allowance after this request */
  remainingDailyAllowance?: number | null;
  paging?: {current: number; total: number};
}

export function isFootballProviderId(value: string): value is FootballProviderId {
  return value === API_FOOTBALL_PROVIDER_ID || value === THE_ODDS_API_PROVIDER_ID;
}

export function sanitizeSecret(text: string, secret?: string): string {
  let clean = text;
  if (secret && secret.trim().length >= 4) {
    clean = clean.split(secret.trim()).join('[REDACTED]');
  }
  return clean.slice(0, 350);
}

export function isValidIsoDate(dateStr: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === dateStr;
}

export function addDaysIsoDate(dateStr: string, days: number): string {
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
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
  if (alpha.length === 0) return 'TM';
  if (alpha.length === 1) return alpha[0].slice(0, 3).toUpperCase();
  return alpha
    .slice(0, 3)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
}

export function parseSafeInt(raw: unknown, fallback = 0): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw >= 0) {
    return Math.trunc(raw);
  }
  if (typeof raw === 'string') {
    const parsed = Number.parseInt(raw, 10);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return fallback;
}

export function parseHeaderInt(headers: Headers, name: string): number | null {
  const raw = headers.get(name);
  if (!raw) return null;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

export function isFatalSyncErrorCode(code?: ProviderErrorCode | string): boolean {
  return (
    code === 'provider-disabled' ||
    code === 'missing-api-key' ||
    code === 'quota-exhausted' ||
    code === 'rate-limited' ||
    code === 'rate-limited-minute' ||
    code === 'rate-limited-daily' ||
    code === 'provider-cooldown' ||
    code === 'provider-busy' ||
    code === 'auth-error' ||
    code === 'plan-restricted'
  );
}

export function isRateLimitErrorCode(code?: ProviderErrorCode | string): boolean {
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
  const cleanReason = reason.replace(/\|/g, ' ').slice(0, 140);
  return `cooldown:${kind}|${retryAfterUtc}|${cleanReason}`.slice(0, 220);
}

export function encodeRunningStatus(lockUntilUtc: string, owner: string): string {
  const cleanOwner = owner.replace(/\|/g, ' ').slice(0, 60);
  return `running|${lockUntilUtc}|${cleanOwner}`.slice(0, 220);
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
  let syncRunning = false;
  let syncLockUntilUtc: string | null = null;
  let lastError: string | null = null;
  let lastSuccessSyncAt: string | null = null;

  if (raw) {
    if (raw.startsWith('cooldown:')) {
      const rest = raw.slice('cooldown:'.length);
      const [kindRaw, retryRaw, ...reasonParts] = rest.split('|');
      const kind: RateLimitKind =
        kindRaw === 'daily' ? 'daily' : kindRaw === 'hourly' ? 'hourly' : 'minute';
      const parsedRetry = retryRaw ? new Date(retryRaw) : null;
      const reasonText =
        reasonParts.join('|').trim() || `Provider ${kind} rate limit active.`;
      if (
        parsedRetry &&
        !Number.isNaN(parsedRetry.getTime()) &&
        parsedRetry.getTime() > now.getTime()
      ) {
        rateLimited = true;
        rateLimitType = kind;
        retryAfterUtc = parsedRetry.toISOString();
      }
      lastError = reasonText;
    } else if (raw.startsWith('running|')) {
      const [, lockIso] = raw.split('|');
      const parsedLock = lockIso ? new Date(lockIso) : null;
      if (
        parsedLock &&
        !Number.isNaN(parsedLock.getTime()) &&
        parsedLock.getTime() > now.getTime()
      ) {
        syncRunning = true;
        syncLockUntilUtc = parsedLock.toISOString();
      }
    } else if (raw.startsWith('ok|')) {
      const [, ts] = raw.split('|');
      if (ts && !Number.isNaN(new Date(ts).getTime())) {
        lastSuccessSyncAt = new Date(ts).toISOString();
      }
    } else if (raw.startsWith('error|')) {
      const [, code, , ...reasonParts] = raw.split('|');
      lastError = reasonParts.join('|').trim() || code || 'Provider error.';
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
    syncRunning,
    syncLockUntilUtc,
    lastError,
    lastSuccessSyncAt,
    rawStatus: raw,
  };
}

/**
 * Ensures both `api-football` and `the-odds-api` provider registry rows exist
 * without modifying any existing user settings (`enabled`, daily limit, status).
 */
export async function ensureProviderRows(db: D1Database): Promise<void> {
  await db
    .prepare(
      `INSERT OR IGNORE INTO data_providers (
         id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status
       ) VALUES (?, 'API-Football', 'https://v3.football.api-sports.io', 100, 0, NULL, 'disabled-awaiting-key')`
    )
    .bind(API_FOOTBALL_PROVIDER_ID)
    .run()
    .catch(() => undefined);

  await db
    .prepare(
      `INSERT OR IGNORE INTO data_providers (
         id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status
       ) VALUES (?, 'The Odds API v4', 'https://api.the-odds-api.com', 16, 0, NULL, 'disabled-awaiting-key')`
    )
    .bind(THE_ODDS_API_PROVIDER_ID)
    .run()
    .catch(() => undefined);
}

export async function loadProviderConfig(
  db: D1Database,
  providerId: FootballProviderId
): Promise<ProviderConfigRow | null> {
  return db
    .prepare(
      `SELECT id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status
       FROM data_providers WHERE id = ?`
    )
    .bind(providerId)
    .first<ProviderConfigRow>();
}

export async function persistProviderCooldownForId(
  db: D1Database,
  providerId: FootballProviderId,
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
    .bind(encodeCooldownStatus(kind, retryAfterUtc, reason), providerId)
    .run()
    .catch(() => undefined);
}

export async function loadRemainingDailyAllowance(
  db: D1Database,
  providerId: FootballProviderId,
  dateUtc: string
): Promise<{used: number; limit: number; remaining: number}> {
  const [config, usage] = await Promise.all([
    loadProviderConfig(db, providerId),
    db
      .prepare(
        `SELECT requests_used, daily_limit_snapshot
         FROM provider_usage_daily
         WHERE provider_id = ? AND date_utc = ?`
      )
      .bind(providerId, dateUtc)
      .first<{requests_used: number; daily_limit_snapshot: number}>(),
  ]);
  const limit = config?.free_tier_daily_limit ?? usage?.daily_limit_snapshot ?? 0;
  const used = usage?.requests_used ?? 0;
  return {used, limit, remaining: Math.max(0, limit - used)};
}

/**
 * Atomically reserves 1 request unit against the configured daily limit in
 * `provider_usage_daily`. Never allows concurrent Worker invocations to exceed
 * `dailyLimit`.
 */
export async function reserveProviderQuotaForId(
  db: D1Database,
  providerId: FootballProviderId,
  dateUtc: string,
  dailyLimit: number,
  endpointPath: string
): Promise<{allowed: boolean; requestsUsed: number; dailyLimit: number; remaining: number}> {
  const safeLimit = Math.max(0, Math.trunc(dailyLimit));
  if (safeLimit <= 0) {
    return {allowed: false, requestsUsed: 0, dailyLimit: safeLimit, remaining: 0};
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO provider_usage_daily (
         provider_id, date_utc, requests_used, daily_limit_snapshot,
         last_endpoint, last_status_code, updated_at
       ) VALUES (?, ?, 0, ?, ?, NULL, datetime('now'))`
    )
    .bind(providerId, dateUtc, safeLimit, endpointPath)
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
    .bind(safeLimit, endpointPath, providerId, dateUtc, safeLimit)
    .run();

  const row = await db
    .prepare(
      `SELECT requests_used FROM provider_usage_daily
       WHERE provider_id = ? AND date_utc = ?`
    )
    .bind(providerId, dateUtc)
    .first<{requests_used: number}>();

  const changed = updateRes.meta?.changes;
  const allowed = typeof changed === 'number' ? changed > 0 : false;
  const used = row?.requests_used ?? (allowed ? 1 : safeLimit);
  return {
    allowed,
    requestsUsed: used,
    dailyLimit: safeLimit,
    remaining: Math.max(0, safeLimit - used),
  };
}

export async function recordProviderEndpointStatus(
  db: D1Database,
  providerId: FootballProviderId,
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
    .bind(endpointPath, statusCode, providerId, dateUtc)
    .run()
    .catch(() => undefined);
}

/**
 * Acquires a short D1-backed sync lease so Cron jobs and manual Admin syncs
 * cannot collide and burst provider rate limits concurrently.
 * Never overwrites an active cooldown status.
 */
export async function acquireProviderSyncLock(
  db: D1Database,
  providerId: FootballProviderId,
  owner: string,
  leaseSeconds = 90,
  now: Date = new Date()
): Promise<{acquired: boolean; reason?: 'provider-cooldown' | 'provider-busy'; retryAfterUtc?: string | null}> {
  const config = await loadProviderConfig(db, providerId);
  if (!config) return {acquired: true};

  const parsed = parseProviderStatus(config.last_status, null, config.free_tier_daily_limit, now);
  if (parsed.rateLimited && parsed.retryAfterUtc) {
    return {acquired: false, reason: 'provider-cooldown', retryAfterUtc: parsed.retryAfterUtc};
  }
  if (parsed.syncRunning && parsed.syncLockUntilUtc) {
    return {acquired: false, reason: 'provider-busy', retryAfterUtc: parsed.syncLockUntilUtc};
  }

  const nowIso = now.toISOString();
  const lockUntilUtc = new Date(now.getTime() + leaseSeconds * 1000).toISOString();
  const res = await db
    .prepare(
      `UPDATE data_providers
       SET last_status = ?
       WHERE id = ?
         AND (
           last_status IS NULL
           OR (
             last_status NOT LIKE 'cooldown:%'
             AND (last_status NOT LIKE 'running|%' OR substr(last_status, 9, 24) < ?)
           )
           OR (
             last_status LIKE 'cooldown:%'
             AND substr(last_status, instr(last_status, '|') + 1, 24) < ?
           )
         )`
    )
    .bind(encodeRunningStatus(lockUntilUtc, owner), providerId, nowIso, nowIso)
    .run();

  if ((res.meta?.changes ?? 0) > 0) {
    return {acquired: true};
  }

  const latest = await loadProviderConfig(db, providerId);
  const latestParsed = parseProviderStatus(latest?.last_status, null, latest?.free_tier_daily_limit, now);
  if (latestParsed.rateLimited) {
    return {acquired: false, reason: 'provider-cooldown', retryAfterUtc: latestParsed.retryAfterUtc};
  }
  return {acquired: false, reason: 'provider-busy', retryAfterUtc: latestParsed.syncLockUntilUtc};
}

/**
 * Releases a previously acquired sync lease ONLY if the row is still marked
 * `running|...`, preserving any cooldown or ok/error status written during sync.
 */
export async function releaseProviderSyncLock(
  db: D1Database,
  providerId: FootballProviderId,
  fallbackStatus: string | null = null
): Promise<void> {
  await db
    .prepare(
      `UPDATE data_providers
       SET last_status = ?
       WHERE id = ? AND last_status LIKE 'running|%'`
    )
    .bind(fallbackStatus, providerId)
    .run()
    .catch(() => undefined);
}

export async function sleepMs(ms: number): Promise<void> {
  if (ms <= 0) return;
  await new Promise((resolve) => setTimeout(resolve, ms));
}
