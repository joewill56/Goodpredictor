// Centralized PUBLIC API client for GOOD PREDICTOR client website.
// Contains ONLY public customer endpoints — zero admin routes, zero secret names,
// zero provider-management helpers.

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
  readonly payload?: unknown;

  constructor(
    message: string,
    code: ApiErrorCode,
    status?: number,
    extras?: {retryAfterUtc?: string | null; errorCode?: string; payload?: unknown}
  ) {
    super(message);
    this.name = 'ApiClientError';
    this.code = code;
    this.status = status;
    this.retryAfterUtc = extras?.retryAfterUtc ?? null;
    this.errorCode = extras?.errorCode;
    this.payload = extras?.payload;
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
      let payload: unknown;

      if (isJson) {
        try {
          const errBody = (await response.json()) as {
            error?: string;
            message?: string;
            errors?: string[];
            errorCode?: string;
            retryAfterUtc?: string | null;
          };
          payload = errBody;
          if (errBody.error) detail = errBody.error;
          else if (errBody.message) detail = errBody.message;
          else if (Array.isArray(errBody.errors) && errBody.errors[0]) detail = errBody.errors[0];
          if (errBody.retryAfterUtc) retryAfterUtc = errBody.retryAfterUtc;
          if (errBody.errorCode) errorCode = errBody.errorCode;
        } catch {
          // Keep HTTP status fallback
        }
      } else if (response.status === 404) {
        detail = 'This service is temporarily unavailable. Please try again later.';
      }

      throw new ApiClientError(detail, 'HTTP', response.status, {
        retryAfterUtc,
        errorCode,
        payload,
      });
    }

    if (!isJson) {
      throw new ApiClientError(
        'Unexpected response received from server. Please refresh and try again.',
        'NON_JSON',
        response.status
      );
    }

    return (await response.json()) as T;
  } catch (err) {
    if (err instanceof ApiClientError) throw err;
    if (timedOut) {
      throw new ApiClientError(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s. Please retry.`,
        'TIMEOUT'
      );
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }
    throw new ApiClientError(
      err instanceof Error ? err.message : 'Unable to connect right now. Please check your connection.',
      'NETWORK'
    );
  } finally {
    globalThis.clearTimeout(timer);
    options.signal?.removeEventListener('abort', forwardAbort);
  }
}

// ---------- Typed Public Client Endpoints ----------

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
  permissions?: Record<string, boolean>;
  token?: string;
  expiresAt?: string | null;
  error?: string;
}

export function verifyLicenseCode(code: string): Promise<LicenseVerifyResponse> {
  return apiRequest<LicenseVerifyResponse>('/api/license/verify', {
    method: 'POST',
    body: {code},
  });
}

export interface PublishedPlan {
  id: string;
  name: string;
  description: string;
  durationDays: number;
  priceNgn: number;
  priceDisplay: string;
  currency: string;
  features: string[];
  benefits: string[];
  promoText: string | null;
  displayOrder: number;
  adsFree: boolean;
  advancedMetricsEnabled: boolean;
}

export function fetchPublishedPlans(signal?: AbortSignal): Promise<{plans: PublishedPlan[]}> {
  return apiRequest<{plans: PublishedPlan[]}>('/api/plans', {signal, cache: 'no-store'});
}

export interface PublicAdsConfig {
  adsEnabled: boolean;
  rewardedEnabled: boolean;
  rewardedUnlockMinutes: number;
  placements: {
    home: boolean;
    matches: boolean;
    analysis: boolean;
    standings: boolean;
  };
  updatedAt: string | null;
}

export function fetchPublicAdsConfig(signal?: AbortSignal): Promise<PublicAdsConfig> {
  return apiRequest<PublicAdsConfig>('/api/ads/config', {signal, cache: 'no-store'});
}

export interface FeaturesConfigResponse {
  freePermissions: Record<string, boolean>;
  featureCatalog: Array<{
    key: string;
    label: string;
    description: string;
    category: string;
    defaultFree: boolean;
    defaultPaid: boolean;
  }>;
}

export function fetchFeaturesConfig(signal?: AbortSignal): Promise<FeaturesConfigResponse> {
  return apiRequest<FeaturesConfigResponse>('/api/features/config', {signal, cache: 'default'});
}

