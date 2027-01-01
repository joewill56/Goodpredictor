// Dedicated API client for GOOD PREDICTOR ADMIN (admin.goodpredictor.com).
// Admin session tokens live strictly in React memory — NEVER localStorage or sessionStorage.

import {apiRequest, ApiClientError, buildApiUrl, resolveApiBaseUrl} from '../services/apiClient';
import type {EnrollChallengeResponse} from './webauthnClient';

export {ApiClientError, resolveApiBaseUrl};

export type FootballProviderId = 'api-football' | 'the-odds-api';

export type AdminLoginResult =
  | {
      requiresDeviceEnrollment: true;
      enrollmentToken: string;
      enrollmentCodeConfigured: boolean;
      username: string;
    }
  | {
      requiresDeviceVerification: true;
      challengeId: string;
      challenge: string;
      rpId: string;
      timeout: number;
      allowCredentials: Array<{type: 'public-key'; id: string; transports?: string[]}>;
      recoveryToken: string;
      recoveryCodeConfigured: boolean;
      username: string;
    };

export interface AdminDeviceSummary {
  id: string;
  label: string;
  algorithm?: number;
  sign_count?: number;
  status: 'ACTIVE' | 'REVOKED';
  registered_via?: string;
  registered_at?: string;
  last_active_at?: string | null;
  revoked_at?: string | null;
  revoked_by?: string | null;
  revoke_reason?: string | null;
  isCurrent?: boolean;
}

export interface AdminSessionResponse {
  authenticated: boolean;
  username: string;
  expiresAt: string | null;
  device: {id: string; label: string; status: string};
}

export function adminLogin(username: string, password: string): Promise<AdminLoginResult> {
  return apiRequest<AdminLoginResult>('/api/admin/login', {
    method: 'POST',
    body: {username, password},
  });
}

export function adminEnrollChallenge(
  bearerToken: string,
  payload: {enrollmentCode?: string; label: string}
): Promise<EnrollChallengeResponse> {
  return apiRequest<EnrollChallengeResponse>('/api/admin/devices/enroll/challenge', {
    method: 'POST',
    token: bearerToken,
    body: payload,
  });
}

export function adminRecoveryChallenge(
  recoveryToken: string,
  payload: {recoveryCode: string; label: string}
): Promise<EnrollChallengeResponse> {
  return apiRequest<EnrollChallengeResponse>('/api/admin/devices/recovery/challenge', {
    method: 'POST',
    token: recoveryToken,
    body: payload,
  });
}

export function adminEnrollVerify(
  bearerToken: string,
  payload: {challengeId: string; label: string; credential: unknown}
): Promise<{
  registered: boolean;
  token?: string;
  expiresAt?: string;
  username?: string;
  device: {id: string; label: string; status: string; registeredVia: string};
}> {
  return apiRequest('/api/admin/devices/enroll/verify', {
    method: 'POST',
    token: bearerToken,
    body: payload,
  });
}

export function adminAuthVerify(payload: {
  challengeId: string;
  credential: unknown;
}): Promise<{
  token: string;
  username: string;
  expiresAt: string;
  device: {id: string; label: string; status: string};
}> {
  return apiRequest('/api/admin/devices/auth/verify', {
    method: 'POST',
    body: payload,
  });
}

export function adminLogout(token: string): Promise<{ok: boolean}> {
  return apiRequest('/api/admin/logout', {method: 'POST', token});
}

export function adminCheckSession(token: string): Promise<AdminSessionResponse> {
  return apiRequest<AdminSessionResponse>('/api/admin/me', {token});
}

export function adminGetDevices(token: string): Promise<{
  currentDeviceId: string;
  enrollmentCodeConfigured: boolean;
  recoveryCodeConfigured: boolean;
  devices: AdminDeviceSummary[];
}> {
  return apiRequest('/api/admin/devices', {token});
}

export function adminRenameDevice(
  token: string,
  deviceId: string,
  label: string
): Promise<{ok: boolean; id: string; label: string}> {
  return apiRequest(`/api/admin/devices/${encodeURIComponent(deviceId)}`, {
    method: 'PATCH',
    token,
    body: {label},
  });
}

export function adminRevokeDevice(
  token: string,
  deviceId: string,
  reason: string
): Promise<{ok: boolean; id: string; status: string}> {
  return apiRequest(`/api/admin/devices/${encodeURIComponent(deviceId)}/revoke`, {
    method: 'POST',
    token,
    body: {reason},
  });
}

export interface AdminOverviewResponse {
  plans: Array<Record<string, unknown>>;
  adConfig: Record<string, unknown> | null;
  providers: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
  activeLicenses: number;
  activeDevices: number;
  publishedPlans: number;
  adErrors: number;
  counts: {
    competitions: number;
    teams: number;
    fixtures: number;
    predictions: number;
    evaluations: number;
    results: number;
    oddsSnapshots: number;
  };
  secretPresence: Record<string, boolean>;
  aiConfig: AdminAIConfig;
}

export function adminGetOverview(token: string): Promise<AdminOverviewResponse> {
  return apiRequest<AdminOverviewResponse>('/api/admin/overview', {token});
}

export interface AdminProviderStatusDetail {
  id: string;
  name: string;
  adapterKey: string;
  endpointBase: string;
  secretName: string;
  enabled: boolean;
  secretConfigured: boolean;
  requestsUsedToday: number;
  dailyLimit: number;
  remainingDailyAllowance: number;
  lastSyncAt: string | null;
  lastSuccessSyncAt: string | null;
  lastEndpoint: string | null;
  lastStatusCode: number | null;
  rateLimited: boolean;
  rateLimitType: 'minute' | 'daily' | 'hourly' | null;
  retryAfterUtc: string | null;
  syncRunning: boolean;
  syncLockUntilUtc: string | null;
  lastError: string | null;
  planNote?: string;
}

export interface AllowedAdapterOption {
  key: FootballProviderId;
  label: string;
  allowedBaseUrl: string;
  allowedHost: string;
  defaultSecretName: string;
  defaultDailyLimit: number;
  description: string;
}

export interface AdminProvidersResponse {
  dateUtc: string;
  providers: Array<Record<string, unknown> & {id: string; name: string; adapterKey?: string; endpoint_base: string; secretName?: string; enabled: number; requestsUsedToday?: number; dailyLimit?: number; remainingDailyAllowance?: number; secretConfigured?: boolean; lastError?: string | null; lastSuccessSyncAt?: string | null}>;
  trackedCompetitions: Array<{external_provider: string; external_id: string; name: string; season: string}>;
  discoveredOddsSportsCount: number;
  allowedAdapters: AllowedAdapterOption[];
  apiKeyConfigured: boolean;
  theOddsApiKeyConfigured: boolean;
  apiFootballStatus: AdminProviderStatusDetail | null;
  theOddsApiStatus: AdminProviderStatusDetail | null;
}

export function adminGetProviders(token: string): Promise<AdminProvidersResponse> {
  return apiRequest<AdminProvidersResponse>('/api/admin/providers', {token});
}

export function adminSaveProvider(
  token: string,
  payload: {
    id?: string;
    name: string;
    adapterKey: FootballProviderId;
    endpointBase: string;
    secretName: string;
    freeTierDailyLimit: number;
    enabled: boolean;
  }
): Promise<{ok: boolean; id: string}> {
  return apiRequest('/api/admin/providers', {method: 'POST', token, body: payload});
}

export function adminUpdateProvider(
  token: string,
  providerId: string,
  payload: {enabled?: boolean; freeTierDailyLimit?: number}
): Promise<{id: string; enabled: boolean; freeTierDailyLimit: number; secretConfigured: boolean}> {
  return apiRequest(`/api/admin/providers/${encodeURIComponent(providerId)}`, {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export function adminRemoveProvider(
  token: string,
  providerId: string
): Promise<{ok: boolean; id: string; removed: boolean}> {
  return apiRequest(`/api/admin/providers/${encodeURIComponent(providerId)}`, {
    method: 'DELETE',
    token,
  });
}

export function adminTestProvider(
  token: string,
  providerId: string
): Promise<{ok: boolean; statusCode: number | null; accountName?: string | null; planName?: string | null; active?: boolean; requestsCurrent?: number | null; requestsLimitDay?: number | null; requestsRemaining?: number | null; sportsCount?: number; errorMessage?: string; errorCode?: string}> {
  return apiRequest(`/api/admin/providers/${encodeURIComponent(providerId)}/test`, {
    method: 'POST',
    token,
  });
}

export interface AdminOddsSport {
  sport_key: string;
  sport_group: string;
  title: string;
  description: string;
  active: number;
  has_outrights: number;
  enabled?: number;
  public_visible?: number;
  is_football?: number;
  available_bookmakers_json?: string | null;
  supported_markets_json?: string | null;
  last_odds_sync_at?: string | null;
  discovered_at: string;
}

export interface AdminOddsSportsSummary {
  total: number;
  active: number;
  inactive: number;
  football: number;
  enabled: number;
  publicVisible: number;
}

export function adminGetOddsSports(token: string): Promise<{
  sports: AdminOddsSport[];
  summary?: AdminOddsSportsSummary;
}> {
  return apiRequest('/api/admin/providers/the-odds-api/sports', {token});
}

export function adminToggleOddsSport(
  token: string,
  sportKey: string,
  payload: {enabled?: boolean; publicVisible?: boolean}
): Promise<{ok: boolean; sportKey: string; enabled: boolean; publicVisible: boolean}> {
  return apiRequest(
    `/api/admin/providers/the-odds-api/sports/${encodeURIComponent(sportKey)}`,
    {method: 'PATCH', token, body: payload}
  );
}

export interface AdminBookmakerRow {
  bookmakerKey: string;
  title: string;
  region: string;
  enabled: boolean;
  available: boolean;
  markets?: string[];
  lastSeenAt?: string | null;
}

export interface AdminOddsSettings {
  selectedRegions: string[];
  selectedBookmakers: string[];
  selectedMarkets: string[];
  autoRefreshHours?: number;
}

export function adminGetOddsBookmakers(token: string): Promise<{
  bookmakers: AdminBookmakerRow[];
  availableRegions: Array<{code: string; label: string; description: string}>;
  settings: AdminOddsSettings;
}> {
  return apiRequest('/api/admin/providers/the-odds-api/bookmakers', {token});
}

export function adminUpdateOddsBookmakers(
  token: string,
  payload: {
    selectedRegions?: string[] | string;
    selectedBookmakers?: string[];
    selectedMarkets?: string[];
    autoRefreshHours?: number;
    toggleBookmaker?: {bookmakerKey: string; region: string; enabled: boolean};
  }
): Promise<{ok: boolean; settings?: AdminOddsSettings}> {
  return apiRequest('/api/admin/providers/the-odds-api/bookmakers', {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export type AdminSyncAction =
  | 'full'
  | 'competitions'
  | 'sports'
  | 'events'
  | 'standings'
  | 'teams'
  | 'fixtures'
  | 'odds'
  | 'scores'
  | 'predictions'
  | 'settle';

export interface AdminSyncResponse {
  action: string;
  providerId?: FootballProviderId;
  ok: boolean;
  skipped?: boolean;
  empty?: boolean;
  reason?: string;
  errorCode?: string;
  requestsMade?: number;
  recordsReceived?: number;
  recordsSaved?: number;
  recordsSkipped?: number;
  remainingDailyAllowance?: number | null;
  competitionsSynced?: number;
  teamsSynced?: number;
  fixturesSynced?: number;
  oddsSynced?: number;
  predictionsGenerated?: number;
  skippedInsufficientData?: number;
  fixturesSettled?: number;
  details?: string[];
  steps?: AdminSyncResponse[];
  errors: string[];
}

export function adminRunSync(
  token: string,
  payload: {
    action: AdminSyncAction;
    provider?: FootballProviderId;
    leagueIds?: number[];
    sportKeys?: string[];
    season?: number;
    date?: string;
    regions?: string;
    markets?: string;
    bookmakers?: string;
  }
): Promise<AdminSyncResponse> {
  return apiRequest<AdminSyncResponse>('/api/admin/sync', {
    method: 'POST',
    token,
    body: payload,
    timeoutMs: 45_000,
  });
}

export function adminGetCompetitions(token: string): Promise<{
  competitions: Array<{
    id: string;
    name: string;
    country: string;
    code: string;
    season: string;
    active: number;
    external_provider: string | null;
    external_id: string | null;
    updated_at: string;
  }>;
}> {
  return apiRequest('/api/admin/competitions', {token});
}

export function adminUpdateCompetition(
  token: string,
  id: string,
  payload: {active?: boolean; season?: string}
): Promise<{ok: boolean}> {
  return apiRequest(`/api/admin/competitions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export function adminGetOddsSnapshots(token: string): Promise<{
  snapshots: Array<{
    id: string;
    fixture_id: string | null;
    provider_id: string;
    sport_key: string;
    home_team: string;
    away_team: string;
    kickoff_utc: string;
    bookmaker_title: string;
    market_key: string;
    home_odds: number | null;
    draw_odds: number | null;
    away_odds: number | null;
    over25_odds: number | null;
    under25_odds: number | null;
    handicap_line: number | null;
    handicap_home_odds: number | null;
    handicap_away_odds: number | null;
    source_updated_at: string | null;
    fetched_at: string;
  }>;
}> {
  return apiRequest('/api/admin/odds-snapshots', {token});
}

// Public read endpoints reused by Admin viewer for Teams/Standings/Fixtures/Results preview
export function adminFetchPublicData<T>(path: string): Promise<T> {
  return apiRequest<T>(path, {cache: 'no-store'});
}

// ---------- Subscription Plans ----------

export interface AdminPlan {
  id: string;
  name: string;
  description: string;
  durationDays: number;
  priceNgn: number;
  priceDisplay: string;
  currency: string;
  features: string[];
  benefits: string[];
  limits: Record<string, unknown>;
  promoText: string | null;
  displayOrder: number;
  adsFree: boolean;
  advancedMetricsEnabled: boolean;
  marketPermissions?: Record<string, boolean>;
  active: boolean;
  isPublished: boolean;
  archived: boolean;
  updatedAt: string | null;
}

export function adminGetPlans(token: string): Promise<{plans: AdminPlan[]; allowedDurations: number[]}> {
  return apiRequest('/api/admin/plans', {token});
}

export function adminCreatePlan(token: string, payload: Partial<AdminPlan>): Promise<{plan: AdminPlan}> {
  return apiRequest('/api/admin/plans', {method: 'POST', token, body: payload});
}

export function adminUpdatePlan(
  token: string,
  id: string,
  payload: Partial<AdminPlan>
): Promise<{plan: AdminPlan}> {
  return apiRequest(`/api/admin/plans/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    token,
    body: payload,
  });
}

export function adminArchivePlan(token: string, id: string): Promise<{ok: boolean; archived: boolean}> {
  return apiRequest(`/api/admin/plans/${encodeURIComponent(id)}`, {method: 'DELETE', token});
}

// ---------- Licence Codes ----------

export interface AdminLicenseRow {
  id: string;
  code_hint: string;
  plan_id: string;
  plan_name: string;
  status: string;
  max_devices: number;
  active_device_count: number;
  regeneration_count: number;
  max_regenerations: number;
  expires_at: string | null;
  notes: string | null;
  created_at: string;
  last_verified_at: string | null;
  revoked_at: string | null;
  revoke_reason: string | null;
}

export function adminGetLicenses(token: string): Promise<{licenses: AdminLicenseRow[]}> {
  return apiRequest('/api/admin/licenses', {token});
}

export function adminIssueLicense(
  token: string,
  payload: {planId: string; maxDevices?: number; expiresAt?: string | null; notes?: string}
): Promise<{id: string; code: string; hint: string; expiresAt: string}> {
  return apiRequest('/api/admin/licenses', {method: 'POST', token, body: payload});
}

export function adminRevokeLicense(
  token: string,
  id: string,
  reason: string
): Promise<{ok: boolean}> {
  return apiRequest(`/api/admin/licenses/${encodeURIComponent(id)}/revoke`, {
    method: 'POST',
    token,
    body: {reason},
  });
}

export function adminRegenerateLicense(
  token: string,
  id: string
): Promise<{ok: boolean; id: string; code: string; hint: string; expiresAt: string | null}> {
  return apiRequest(`/api/admin/licenses/${encodeURIComponent(id)}/regenerate`, {
    method: 'POST',
    token,
  });
}

// ---------- Advertising & Error Auditing ----------

export interface AdAuditEvent {
  id: string;
  placement: string;
  event_type: string;
  status: 'SUCCESS' | 'WARNING' | 'ERROR';
  error_code: string | null;
  message: string;
  provider_name: string | null;
  created_at: string;
}

export function adminGetAds(token: string): Promise<{
  config: Record<string, unknown> | null;
  events: AdAuditEvent[];
}> {
  return apiRequest('/api/admin/ads', {token});
}

export function adminUpdateAds(
  token: string,
  payload: {
    adsEnabled?: boolean;
    rewardedEnabled?: boolean;
    rewardedUnlockMinutes?: number;
    bannerPlacementHome?: boolean;
    bannerPlacementMatches?: boolean;
    bannerPlacementAnalysis?: boolean;
    bannerPlacementStandings?: boolean;
    providerName?: string;
    notes?: string;
  }
): Promise<{config: Record<string, unknown> | null}> {
  return apiRequest('/api/admin/ads', {method: 'PATCH', token, body: payload});
}

export function adminLogAdEvent(
  token: string,
  payload: {
    placement: string;
    eventType: string;
    status: 'SUCCESS' | 'WARNING' | 'ERROR';
    errorCode?: string;
    message: string;
    providerName?: string;
  }
): Promise<{ok: boolean; id: string}> {
  return apiRequest('/api/admin/ads/events', {method: 'POST', token, body: payload});
}

// ---------- Logs & Audit Trail ----------

export interface SystemLogRow {
  id: string;
  level: string;
  source: string;
  category: string | null;
  provider_id: string | null;
  error_code: string | null;
  operation_status: string | null;
  message: string;
  created_at: string;
}

export interface AuditLogRow {
  id: string;
  actor_username: string | null;
  device_id: string | null;
  category: string;
  action: string;
  target_type: string | null;
  target_id: string | null;
  result: string;
  message: string;
  created_at: string;
}

export function adminGetLogs(
  token: string,
  filters: {severity?: string; provider?: string; category?: string; search?: string; from?: string; to?: string; limit?: number; offset?: number}
): Promise<{logs: SystemLogRow[]; total: number}> {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== '') params.set(k, String(v));
  });
  return apiRequest(`/api/admin/logs?${params.toString()}`, {token});
}

export function adminGetAuditLogs(token: string, category = ''): Promise<{auditLogs: AuditLogRow[]}> {
  const query = category ? `?category=${encodeURIComponent(category)}` : '';
  return apiRequest(`/api/admin/audit-logs${query}`, {token});
}

export async function adminExportLogs(
  token: string,
  format: 'csv' | 'json',
  filters: {severity?: string; provider?: string; category?: string; search?: string; from?: string; to?: string}
): Promise<string> {
  const params = new URLSearchParams({format});
  Object.entries(filters).forEach(([k, v]) => {
    if (v !== undefined && v !== '') params.set(k, String(v));
  });
  const url = buildApiUrl(`/api/admin/logs/export?${params.toString()}`);
  const res = await fetch(url, {
    headers: {Authorization: `Bearer ${token}`},
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new ApiClientError(`Export failed (${res.status})`, 'HTTP', res.status);
  }
  return res.text();
}

// ---------- AI Config ----------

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

export function adminGetAiConfig(token: string): Promise<AdminAIConfig> {
  return apiRequest<AdminAIConfig>('/api/admin/ai-config', {token});
}

export function adminSaveAiConfig(token: string, cfg: Partial<AdminAIConfig>): Promise<AdminAIConfig> {
  return apiRequest<AdminAIConfig>('/api/admin/ai-config', {method: 'PATCH', token, body: cfg});
}

export function adminGetAiUsage(token: string): Promise<{
  dateUtc: string;
  totalRequests: number;
  aiCallsSucceeded: number;
  cacheHits: number;
  fallbackCount: number;
  safeguardRejections: number;
  rateLimitedCount: number;
  dailyLimit: number;
}> {
  return apiRequest('/api/admin/ai-usage', {token});
}

// ---------- Free-Tier Permissions ----------

export function adminGetFreePermissions(token: string): Promise<{
  freePermissions: Record<string, boolean>;
  featureCatalog: Array<{
    key: string;
    label: string;
    description: string;
    category: string;
    defaultFree: boolean;
    defaultPaid: boolean;
  }>;
}> {
  return apiRequest('/api/admin/permissions/free', {token});
}

export function adminUpdateFreePermissions(
  token: string,
  permissions: Record<string, boolean>
): Promise<{ok: boolean; freePermissions: Record<string, boolean>}> {
  return apiRequest('/api/admin/permissions/free', {
    method: 'PATCH',
    token,
    body: {permissions},
  });
}

// ---------- Controlled Model Recalibration (Admin Only, Strictly Local D1) ----------

export interface CalibrationMetrics {
  sampleSize: number;
  accuracy: number;
  brierScore: number;
  logLoss: number;
  eceGap: number;
  over25Brier?: number | null;
  bttsBrier?: number | null;
  avgMarketLogLoss?: number | null;
}

export interface ModelParameters {
  homeAdvantageElo: number;
  dixonColesRho: number;
  eloBlendWeight: number;
  halfTimeShare: number;
  min1x2Prob: number;
  minDoubleChanceProb: number;
  minBttsProb: number;
}

export interface ModelVersionRow {
  id: string;
  versionLabel: string;
  status: 'ACTIVE' | 'PROPOSED' | 'ARCHIVED' | 'REJECTED';
  parentVersionId?: string | null;
  parameters: ModelParameters;
  samplesEvaluated: number;
  accuracy: number | null;
  brierScore: number | null;
  logLoss: number | null;
  eceGap: number | null;
  improvesPerformance: boolean;
  notes?: string | null;
  createdAt?: string | null;
  approvedAt?: string | null;
}

export interface CalibrationRunRow {
  id: string;
  baseVersionId: string;
  proposedVersionId?: string | null;
  status: 'PROPOSED_READY' | 'NO_IMPROVEMENT' | 'INSUFFICIENT_DATA' | 'APPROVED' | 'REJECTED';
  datasetTotalFinished: number;
  datasetValidEvaluated: number;
  datasetExcludedInvalid: number;
  trainSampleCount: number;
  validationSampleCount: number;
  missingDataSummary?: string;
  currentMetrics?: CalibrationMetrics | null;
  proposedMetrics?: CalibrationMetrics | null;
  perCompetition?: Array<Record<string, unknown>>;
  perMarket?: Array<Record<string, unknown>>;
  findings?: string[];
  externalApiCalls: number;
  createdAt: string;
  decidedAt?: string | null;
}

export interface AdminModelStatusResponse {
  activeVersion: ModelVersionRow | null;
  versions: ModelVersionRow[];
  runs: CalibrationRunRow[];
  datasetSummary: {
    finishedFixtures: number;
    matchedPredictions: number;
    storedOddsSnapshots: number;
    externalApiCallsUsed: number;
  };
}

export function adminGetModelStatus(token: string): Promise<AdminModelStatusResponse> {
  return apiRequest<AdminModelStatusResponse>('/api/admin/model/status', {token});
}

export function adminRecalibrateModel(token: string): Promise<{
  runId: string;
  proposedVersionId?: string | null;
  status: string;
  externalApiCalls: number;
  datasetValidEvaluated: number;
  trainSampleCount: number;
  validationSampleCount: number;
  findings?: string[];
  missingDataSummary?: string;
  currentMetrics?: CalibrationMetrics;
  proposedMetrics?: CalibrationMetrics | null;
}> {
  return apiRequest('/api/admin/model/recalibrate', {
    method: 'POST',
    token,
    timeoutMs: 45_000,
  });
}

export function adminApproveModelVersion(
  token: string,
  versionId: string
): Promise<{ok: boolean; id: string; status: string}> {
  return apiRequest(`/api/admin/model/versions/${encodeURIComponent(versionId)}/approve`, {
    method: 'POST',
    token,
  });
}

export function adminRejectModelVersion(
  token: string,
  versionId: string,
  note = ''
): Promise<{ok: boolean; id: string; status: string}> {
  return apiRequest(`/api/admin/model/versions/${encodeURIComponent(versionId)}/reject`, {
    method: 'POST',
    token,
    body: {note},
  });
}

export function adminRollbackModelVersion(
  token: string,
  versionId: string
): Promise<{ok: boolean; id: string; status: string}> {
  return apiRequest(`/api/admin/model/versions/${encodeURIComponent(versionId)}/rollback`, {
    method: 'POST',
    token,
  });
}

export async function adminExportCalibrationRun(token: string, runId: string): Promise<string> {
  const url = buildApiUrl(`/api/admin/model/calibration-runs/${encodeURIComponent(runId)}/export`);
  const res = await fetch(url, {
    headers: {Authorization: `Bearer ${token}`},
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new ApiClientError(`Export failed (${res.status})`, 'HTTP', res.status);
  }
  return res.text();
}

