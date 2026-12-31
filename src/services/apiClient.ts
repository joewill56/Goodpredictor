// Centralized API client for GOOD PREDICTOR frontend.
// Ensures cross-origin requests from Cloudflare Pages (goodpredictor.pages.dev)
// reach the deployed Cloudflare Worker instead of hitting static SPA HTML fallback.

export const PRODUCTION_WORKER_URL = 'https://goodpredictor-api.pajoeit-convert.workers.dev';
const DEFAULT_TIMEOUT_MS = 12_000;

export type ApiErrorCode =
  | 'TIMEOUT'
  | 'NETWORK'
  | 'HTTP'
  | 'NON_JSON'
  | 'INVALID_PAYLOAD';

export class ApiClientError extends Error {
  readonly status?: number;
  readonly code: ApiErrorCode;
  readonly retryAfterUtc?: string | null;
  readonly errorCode?: string;

  constructor(
    message: string,
    code: ApiErrorCode,
    status?: number,
    extras?: {retryAfterUtc?: string | null; errorCode?: string}
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.retryAfterUtc = extras?.retryAfterUtc ?? null;
    this.errorCode = extras?.errorCode;
  }
}

export function resolveApiBaseUrl(
  envOverride?: string | undefined,
  currentOrigin?: string | undefined
): string {
  const configured = (envOverride ?? (import.meta.env?.VITE_API_BASE_URL as string | undefined) ?? '')
    .trim()
    .replace(/\/+$/, '');
  if (configured) return configured;

  const origin = (
    currentOrigin ??
    (typeof window !== 'undefined' && window.location ? window.location.origin : '')
  )
    .trim()
    .replace(/\/+$/, '');

  if (origin === PRODUCTION_WORKER_URL) {
    return '';
  }

  return PRODUCTION_WORKER_URL;
}

export function buildApiUrl(path: string, baseUrl: string = resolveApiBaseUrl()): string {
  if (/^https?:\/\//i.test(path)) return path;
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${baseUrl}${normalizedPath}`;
}

export interface ApiRequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string | null;
  signal?: AbortSignal;
  timeoutMs?: number;
  cache?: RequestCache;
  baseUrl?: string;
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const url = buildApiUrl(path, options.baseUrl);
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  let timedOut = false;

  const timer = globalThis.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);

  const forwardAbort = () => controller.abort();
  options.signal?.addEventListener('abort', forwardAbort);

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };
  if (options.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }

  const isSensitive =
    path.startsWith('/api/admin/') ||
    path.startsWith('/api/license/') ||
    Boolean(options.token);

  try {
    const response = await fetch(url, {
      method: options.method ?? 'GET',
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      cache: options.cache ?? (isSensitive ? 'no-store' : 'default'),
      signal: controller.signal,
    });

    const contentType = response.headers.get('content-type') ?? '';
    const isJson = contentType.toLowerCase().includes('application/json');

    if (!response.ok) {
      let detail = `Request failed (${response.status})`;
      let retryAfterUtc: string | null = null;
      let errorCode: string | undefined;

      if (isJson) {
        try {
          const errBody = (await response.json()) as {
            error?: string;
            message?: string;
            errors?: string[];
            errorCode?: string;
            retryAfterUtc?: string | null;
          };
          if (errBody.error) detail = errBody.error;
          else if (errBody.message) detail = errBody.message;
          else if (Array.isArray(errBody.errors) && errBody.errors[0]) detail = errBody.errors[0];
          if (errBody.retryAfterUtc) retryAfterUtc = errBody.retryAfterUtc;
          if (errBody.errorCode) errorCode = errBody.errorCode;
        } catch {
          // Keep HTTP status fallback
        }
      } else if (response.status === 404) {
        detail = `API endpoint ${path} was not found on ${url}. Verify Worker deployment.`;
      }

      throw new ApiClientError(detail, 'HTTP', response.status, {retryAfterUtc, errorCode});
    }

    if (!isJson) {
      throw new ApiClientError(
        `Endpoint ${path} returned non-JSON content (likely SPA HTML). Check VITE_API_BASE_URL or Worker routing.`,
        'NON_JSON',
        response.status
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (timedOut) {
      throw new ApiClientError(
        `Request to ${path} timed out after ${Math.round(timeoutMs / 1000)}s. Please retry.`,
        'TIMEOUT'
      );
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      err instanceof Error ? err.message : `Network error reaching ${url}.`,
      'NETWORK'
    );
  } finally {
    globalThis.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

// ---------- Typed Public & Admin API Helpers ----------

export interface HealthResponse {
  status: 'ok' | 'degraded';
  dbOk: boolean;
  app: string;
  engine: string;
  aiEnabled: boolean;
  aiProvider: string;
  paymentsEnabled: boolean;
  timestamp: string;
}

export function fetchHealth(signal?: AbortSignal): Promise<HealthResponse> {
  return apiRequest<HealthResponse>('/api/health', {signal, cache: 'no-store'});
}

export interface LicenseVerifyResponse {
  valid: boolean;
  plan?: string;
  adsFree?: boolean;
  advancedMetrics?: boolean;
  expiresAt?: string | null;
  error?: string;
}

export function verifyLicenseCode(code: string): Promise<LicenseVerifyResponse> {
  return apiRequest<LicenseVerifyResponse>('/api/license/verify', {
    method: 'POST',
    body: {code},
  });
}

export interface AdminLoginResponse {
  token: string;
  username: string;
  expiresAt?: string;
}

export function adminLogin(username: string, password: string): Promise<AdminLoginResponse> {
  return apiRequest<AdminLoginResponse>('/api/admin/login', {
    method: 'POST',
    body: {username, password},
  });
}

export interface AdminSessionResponse {
  authenticated: boolean;
  username: string;
  expiresAt: string | null;
}

export function adminCheckSession(token: string): Promise<AdminSessionResponse> {
  return apiRequest<AdminSessionResponse>('/api/admin/me', {token});
}

export interface AdminOverviewResponse {
  plans: Array<{
    id: string;
    name: string;
    duration_days: number;
    price_display?: string;
    ads_free: number;
    advanced_metrics_enabled: number;
    active?: number;
  }>;
  adConfig: Record<string, unknown> | null;
  providers: Array<Record<string, unknown>>;
  logs: Array<{
    id: string;
    level: string;
    source: string;
    message: string;
    created_at: string;
  }>;
  activeLicenses: number;
  counts?: {
    competitions: number;
    teams: number;
    fixtures: number;
    predictions: number;
    evaluations: number;
    results: number;
  };
  aiConfig: AdminAIConfig;
}

export function adminGetOverview(token: string): Promise<AdminOverviewResponse> {
  return apiRequest<AdminOverviewResponse>('/api/admin/overview', {token});
}

export interface AdminProviderRow {
  id: string;
  name: string;
  endpoint_base: string;
  free_tier_daily_limit: number;
  enabled: number;
  last_sync_at: string | null;
  last_status: string | null;
  requestsUsedToday?: number;
  dailyLimit?: number;
  rateLimited?: boolean;
  rateLimitType?: 'minute' | 'daily' | null;
  retryAfterUtc?: string | null;
  lastError?: string | null;
  lastSuccessSyncAt?: string | null;
}

export interface AdminProvidersResponse {
  dateUtc: string;
  providers: AdminProviderRow[];
  usageToday: Array<Record<string, unknown>>;
  apiKeyConfigured: boolean;
  apiFootballStatus: {
    enabled: boolean;
    requestsUsedToday: number;
    dailyLimit: number;
    lastSyncAt: string | null;
    lastSuccessSyncAt: string | null;
    lastEndpoint: string | null;
    lastStatusCode: number | null;
    rateLimited: boolean;
    rateLimitType: 'minute' | 'daily' | null;
    retryAfterUtc: string | null;
    lastError: string | null;
  } | null;
}

export function adminGetProviders(token: string): Promise<AdminProvidersResponse> {
  return apiRequest<AdminProvidersResponse>('/api/admin/providers', {token});
}

export function adminUpdateApiFootball(
  token: string,
  payload: {enabled?: boolean; freeTierDailyLimit?: number}
): Promise<{
  id: string;
  enabled: boolean;
  freeTierDailyLimit: number;
  apiKeyConfigured: boolean;
}> {
  return apiRequest('/api/admin/providers/api-football', {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export type AdminSyncAction =
  | 'competitions'
  | 'teams'
  | 'standings'
  | 'fixtures'
  | 'odds'
  | 'predictions'
  | 'settle';

export interface AdminSyncResponse {
  action: string;
  ok: boolean;
  skipped?: boolean;
  empty?: boolean;
  reason?: string;
  errorCode?: string;
  rateLimitType?: 'minute' | 'daily' | null;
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

export function adminRunSync(
  token: string,
  payload: {
    action: AdminSyncAction;
    leagueIds?: number[];
    season?: number;
    date?: string;
  }
): Promise<AdminSyncResponse> {
  return apiRequest<AdminSyncResponse>('/api/admin/sync', {
    method: 'POST',
    token,
    body: payload,
    timeoutMs: 25_000,
  });
}

export function adminIssueLicense(
  token: string,
  payload: {planId: string; maxDevices?: number; expiresAt?: string | null}
): Promise<{code: string; hint: string}> {
  return apiRequest('/api/admin/licenses', {
    method: 'POST',
    token,
    body: payload,
  });
}

export interface AdminAIConfig {
  enabled: boolean;
  provider: 'disabled' | 'cloudflare-workers-ai' | 'gemini' | 'openrouter';
  model: string;
  dailyLimit: number;
  perClientMinuteLimit: number;
  secretsConfigured?: {
    cloudflareWorkersAI: boolean;
    gemini: boolean;
    openrouter: boolean;
  };
}

export interface AdminAIUsage {
  dateUtc: string;
  totalRequests: number;
  aiCallsSucceeded: number;
  cacheHits: number;
  fallbackCount: number;
  safeguardRejections: number;
  rateLimitedCount: number;
  dailyLimit: number;
}

export function adminGetAiConfig(token: string): Promise<AdminAIConfig> {
  return apiRequest<AdminAIConfig>('/api/admin/ai-config', {token});
}

export function adminSaveAiConfig(
  token: string,
  cfg: Partial<AdminAIConfig>
): Promise<AdminAIConfig> {
  return apiRequest<AdminAIConfig>('/api/admin/ai-config', {
    method: 'PATCH',
    token,
    body: cfg,
  });
}

export function adminGetAiUsage(token: string): Promise<AdminAIUsage> {
  return apiRequest<AdminAIUsage>('/api/admin/ai-usage', {token});
}
