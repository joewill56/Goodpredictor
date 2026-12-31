// Cloudflare Worker entry point for GOOD PREDICTOR
// Handles API routes, server-side GP- (and legacy WILL-) license verification, protected admin routes,
// optional safeguarded AI explanations (default DISABLED), static SPA asset serving,
// and Cron Triggers. Mathematical prediction engine remains sole source of predictions.

import type {AIAdminConfig, AIExplanationRequest, AIProviderId} from '../src/types/ai';
import {AI_PROVIDER_MODELS} from './ai/providers';
import {runAIExplanation} from './ai/service';
import {
  derivePasswordHash,
  generateRandomHex,
  isValidLicenseCodeFormat,
  sha256Hex,
  signToken,
  timingSafeEqualHex,
  verifyToken,
} from './auth';
import {
  API_FOOTBALL_PROVIDER_ID,
  isFatalSyncErrorCode,
  isRateLimitErrorCode,
  isValidIsoDate,
  isValidPositiveInt,
  loadApiFootballConfig,
  parseProviderStatus,
} from './providers/apiFootball';
import {
  generatePredictionsDetailed,
  generatePredictionsForScheduledFixtures,
  loadActiveApiFootballCompetitions,
  pruneExpiredAiTables,
  runCompetitionsSync,
  runFixturesSyncByDate,
  runOddsSyncByDate,
  runStandingsSync,
  runTeamsSync,
  settleFinishedFixtures,
  type SyncSummary,
} from './sync/footballSync';

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: WorkersAIBinding;
  DATA_PROVIDER_API_KEY?: string;
  GEMINI_API_KEY?: string;
  OPENROUTER_API_KEY?: string;
  ALLOWED_ORIGIN?: string;
  TOKEN_SIGNING_SECRET?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  PAYMENTS_ENABLED?: string;
  AI_INFERENCE_ENABLED?: string;
}

const DEFAULT_AI_CONFIG: AIAdminConfig = {
  enabled: false,
  provider: 'disabled',
  model: 'gemini-helium',
  dailyLimit: 250,
  perClientMinuteLimit: 10,
  timeoutMs: 10000,
  cacheTtlSeconds: 3600,
};

function jsonResponse(
  data: unknown,
  status = 200,
  origin?: string,
  extraHeaders?: Record<string, string>
): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['vary'] = 'Origin';
  }
  return new Response(JSON.stringify(data), {status, headers});
}

function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const set = new Set<string>();
  if (!raw) return set;
  for (const part of raw.split(',')) {
    const trimmed = part.trim().replace(/\/+$/, '');
    if (trimmed && trimmed !== '*') {
      set.add(trimmed);
    }
  }
  return set;
}

function allowedOriginFor(request: Request, env: Env): string | undefined {
  const reqOrigin = request.headers.get('origin')?.trim().replace(/\/+$/, '');
  if (!reqOrigin || !env.ALLOWED_ORIGIN) return undefined;
  const allowlist = parseAllowedOrigins(env.ALLOWED_ORIGIN);
  return allowlist.has(reqOrigin) ? reqOrigin : undefined;
}

function httpStatusForSync(summary: SyncSummary): number {
  if (summary.ok) return 200;
  if (isRateLimitErrorCode(summary.errorCode)) return 429;
  if (summary.errorCode === 'auth-error' || summary.errorCode === 'plan-restricted') return 502;
  return 502;
}

async function requireAdmin(
  request: Request,
  env: Env
): Promise<Record<string, unknown> | null> {
  if (!env.TOKEN_SIGNING_SECRET) return null;
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const payload = await verifyToken(auth.slice(7), env.TOKEN_SIGNING_SECRET);
  if (!payload || payload.role !== 'admin') return null;
  return payload;
}

async function loadAIConfig(env: Env): Promise<AIAdminConfig> {
  const row = await env.DB.prepare(
    `SELECT enabled, provider, model, daily_limit, per_client_minute_limit, timeout_ms, cache_ttl_seconds, updated_at
     FROM ai_config WHERE id = 'default'`
  ).first<{
    enabled: number;
    provider: AIProviderId;
    model: string;
    daily_limit: number;
    per_client_minute_limit: number;
    timeout_ms: number;
    cache_ttl_seconds: number;
    updated_at: string;
  }>();

  if (!row) return DEFAULT_AI_CONFIG;
  return {
    enabled: row.enabled === 1,
    provider: row.provider,
    model: row.model,
    dailyLimit: row.daily_limit,
    perClientMinuteLimit: row.per_client_minute_limit,
    timeoutMs: row.timeout_ms,
    cacheTtlSeconds: row.cache_ttl_seconds,
    updatedAt: row.updated_at,
  };
}

function secretPresenceFlags(env: Env) {
  return {
    cloudflareWorkersAI: Boolean(env.AI && typeof env.AI.run === 'function'),
    gemini: Boolean(env.GEMINI_API_KEY && env.GEMINI_API_KEY.trim().length > 0),
    openrouter: Boolean(env.OPENROUTER_API_KEY && env.OPENROUTER_API_KEY.trim().length > 0),
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const corsOrigin = allowedOriginFor(request, env);
    const isSensitivePath =
      url.pathname.startsWith('/api/admin/') || url.pathname.startsWith('/api/license/');
    const sensitiveHeaders = isSensitivePath ? {'cache-control': 'no-store'} : undefined;
    const reply = (data: unknown, status = 200) =>
      jsonResponse(data, status, corsOrigin, sensitiveHeaders);

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: corsOrigin
          ? {
              'access-control-allow-origin': corsOrigin,
              'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
              'access-control-allow-headers': 'content-type, authorization',
              'access-control-max-age': '86400',
              vary: 'Origin',
            }
          : {vary: 'Origin'},
      });
    }

    try {
      // Public health / architecture metadata (no secrets exposed)
      if (url.pathname === '/api/health' && request.method === 'GET') {
        let dbOk = false;
        try {
          const ping = await env.DB.prepare('SELECT 1 AS ok').first<{ok: number}>();
          dbOk = ping?.ok === 1;
        } catch {
          dbOk = false;
        }
        const aiCfg = await loadAIConfig(env).catch(() => DEFAULT_AI_CONFIG);
        return jsonResponse(
          {
            status: dbOk ? 'ok' : 'degraded',
            dbOk,
            app: 'GOOD PREDICTOR',
            engine: 'statistical-mathematical',
            aiEnabled: aiCfg.enabled && aiCfg.provider !== 'disabled',
            aiProvider: aiCfg.enabled ? aiCfg.provider : 'disabled',
            paymentsEnabled: env.PAYMENTS_ENABLED === 'true',
            timestamp: new Date().toISOString(),
          },
          dbOk ? 200 : 503,
          corsOrigin
        );
      }

      // Optional AI Explanation Endpoint (never alters mathematical predictions)
      if (url.pathname === '/api/ai/explain' && request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as AIExplanationRequest | null;
        if (!body || !body.task) {
          return jsonResponse({error: 'Invalid explanation request payload.'}, 400, corsOrigin);
        }

        const aiConfig = await loadAIConfig(env).catch(() => DEFAULT_AI_CONFIG);
        const dateUtc = new Date().toISOString().slice(0, 10);
        const rawIp = request.headers.get('cf-connecting-ip') ?? 'unknown';
        const clientKey = await sha256Hex(`${rawIp}:${dateUtc}`);
        const nowSec = Math.floor(Date.now() / 1000);
        const minuteBucket = `${clientKey}:${Math.floor(nowSec / 60)}`;

        const result = await runAIExplanation(body, {
          config: aiConfig,
          env,
          clientKey,
          cache: {
            async get(key) {
              const row = await env.DB.prepare(
                `SELECT response_text, expires_at FROM ai_response_cache WHERE cache_key = ?`
              )
                .bind(key)
                .first<{response_text: string; expires_at: number}>();
              if (!row || row.expires_at < nowSec) return null;
              return row.response_text;
            },
            async set(key, value, ttlSeconds) {
              await env.DB.prepare(
                `INSERT INTO ai_response_cache (cache_key, response_text, expires_at, created_at)
                 VALUES (?, ?, ?, datetime('now'))
                 ON CONFLICT(cache_key) DO UPDATE SET response_text = excluded.response_text, expires_at = excluded.expires_at`
              )
                .bind(key, value, nowSec + ttlSeconds)
                .run();
            },
          },
          rateLimiter: {
            async checkAndIncrement(_ck, dailyLimit, perMinuteLimit) {
              const usageRow = await env.DB.prepare(
                `SELECT total_requests FROM ai_usage_daily WHERE date_utc = ?`
              )
                .bind(dateUtc)
                .first<{total_requests: number}>();
              if ((usageRow?.total_requests ?? 0) >= dailyLimit) {
                return {allowed: false, reason: 'daily'};
              }

              const bucket = await env.DB.prepare(
                `SELECT request_count FROM ai_rate_limits WHERE bucket_key = ?`
              )
                .bind(minuteBucket)
                .first<{request_count: number}>();
              if ((bucket?.request_count ?? 0) >= perMinuteLimit) {
                return {allowed: false, reason: 'minute'};
              }

              await env.DB.prepare(
                `INSERT INTO ai_rate_limits (bucket_key, request_count, expires_at)
                 VALUES (?, 1, ?)
                 ON CONFLICT(bucket_key) DO UPDATE SET request_count = request_count + 1`
              )
                .bind(minuteBucket, nowSec + 120)
                .run();

              return {allowed: true};
            },
          },
          async onUsageEvent(event) {
            const col =
              event === 'success'
                ? 'ai_calls_succeeded'
                : event === 'cache-hit'
                  ? 'cache_hits'
                  : event === 'safeguard-rejected'
                    ? 'safeguard_rejections'
                    : event === 'rate-limited'
                      ? 'rate_limited_count'
                      : 'fallback_count';
            await env.DB.prepare(
              `INSERT INTO ai_usage_daily (date_utc, total_requests, ${col})
               VALUES (?, 1, 1)
               ON CONFLICT(date_utc) DO UPDATE SET total_requests = total_requests + 1, ${col} = ${col} + 1`
            )
              .bind(dateUtc)
              .run();
          },
        });

        return jsonResponse(result, 200, corsOrigin);
      }

      // Public fixtures & mathematical predictions read endpoint
      if (url.pathname === '/api/fixtures' && request.method === 'GET') {
        const statusParam = (url.searchParams.get('status') ?? 'SCHEDULED').toUpperCase();
        const allowedStatuses = ['SCHEDULED', 'LIVE', 'FINISHED', 'POSTPONED', 'CANCELLED'];
        const status = allowedStatuses.includes(statusParam) ? statusParam : 'SCHEDULED';
        const competitionId = url.searchParams.get('competitionId')?.trim() || null;
        const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '100', 10);
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, limitRaw)) : 100;

        const baseSelect = `SELECT f.id, f.kickoff_utc, f.matchday, f.status, f.home_score, f.away_score,
                  f.venue, f.market_odds_home, f.market_odds_draw, f.market_odds_away,
                  f.market_odds_over25, f.market_odds_btts_yes, f.odds_updated_at,
                  f.source_provider, f.is_preview,
                  c.id AS competition_id, c.name AS competition_name, c.code AS competition_code,
                  ht.id AS home_team_id, ht.name AS home_team, ht.logo_url AS home_team_logo,
                  at.id AS away_team_id, at.name AS away_team, at.logo_url AS away_team_logo,
                  p.prob_home, p.prob_draw, p.prob_away, p.lambda_home, p.lambda_away,
                  p.elo_home_win, p.elo_draw, p.elo_away_win,
                  p.poisson_home_win, p.poisson_draw, p.poisson_away_win,
                  p.prob_over_15, p.prob_over_25, p.prob_under_25, p.prob_btts_yes,
                  p.confidence_level, p.confidence_score, p.confidence_provisional,
                  p.primary_code, p.primary_pick, p.primary_probability,
                  p.selections_json, p.explanation_simple, p.model_version
           FROM fixtures f
           JOIN competitions c ON c.id = f.competition_id
           JOIN teams ht ON ht.id = f.home_team_id
           JOIN teams at ON at.id = f.away_team_id
           LEFT JOIN predictions p ON p.fixture_id = f.id`;

        const rows = competitionId
          ? await env.DB.prepare(
              `${baseSelect} WHERE f.status = ? AND f.competition_id = ? ORDER BY f.kickoff_utc ASC LIMIT ?`
            )
              .bind(status, competitionId, limit)
              .all()
          : await env.DB.prepare(
              `${baseSelect} WHERE f.status = ? ORDER BY f.kickoff_utc ASC LIMIT ?`
            )
              .bind(status, limit)
              .all();

        return jsonResponse({fixtures: rows.results}, 200, corsOrigin);
      }

      // Public competitions read endpoint
      if (url.pathname === '/api/competitions' && request.method === 'GET') {
        const rows = await env.DB.prepare(
          `SELECT id, name, country, code, season, avg_home_goals, avg_away_goals,
                  active, logo_url, external_provider, external_id, updated_at
           FROM competitions
           WHERE active = 1
           ORDER BY country ASC, name ASC`
        ).all();
        return jsonResponse({competitions: rows.results}, 200, corsOrigin);
      }

      // Public teams read endpoint
      if (url.pathname === '/api/teams' && request.method === 'GET') {
        const competitionId = url.searchParams.get('competitionId')?.trim() || null;
        const rows = competitionId
          ? await env.DB.prepare(
              `SELECT id, competition_id, name, short_name, elo_rating,
                      attack_strength, defense_strength,
                      home_xg_avg, away_xg_avg, home_xga_avg, away_xga_avg,
                      recent_form, matches_played, won, drawn, lost,
                      points, goals_for, goals_against, sample_completeness,
                      logo_url, updated_at
               FROM teams
               WHERE competition_id = ?
               ORDER BY name ASC`
            )
              .bind(competitionId)
              .all()
          : await env.DB.prepare(
              `SELECT id, competition_id, name, short_name, elo_rating,
                      attack_strength, defense_strength,
                      home_xg_avg, away_xg_avg, home_xga_avg, away_xga_avg,
                      recent_form, matches_played, won, drawn, lost,
                      points, goals_for, goals_against, sample_completeness,
                      logo_url, updated_at
               FROM teams
               ORDER BY elo_rating DESC, name ASC
               LIMIT 200`
            ).all();
        return jsonResponse({teams: rows.results}, 200, corsOrigin);
      }

      // Public standings read endpoint
      if (url.pathname === '/api/standings' && request.method === 'GET') {
        const competitionId = url.searchParams.get('competitionId')?.trim() || null;
        const rows = competitionId
          ? await env.DB.prepare(
              `SELECT t.id, t.competition_id, c.name AS competition_name, c.season,
                      t.name, t.short_name, t.logo_url,
                      t.matches_played, t.won, t.drawn, t.lost,
                      t.goals_for, t.goals_against, (t.goals_for - t.goals_against) AS goal_diff,
                      t.points, t.recent_form, t.elo_rating, t.sample_completeness, t.updated_at
               FROM teams t
               JOIN competitions c ON c.id = t.competition_id
               WHERE t.competition_id = ?
               ORDER BY t.points DESC, goal_diff DESC, t.goals_for DESC, t.name ASC`
            )
              .bind(competitionId)
              .all()
          : await env.DB.prepare(
              `SELECT t.id, t.competition_id, c.name AS competition_name, c.season,
                      t.name, t.short_name, t.logo_url,
                      t.matches_played, t.won, t.drawn, t.lost,
                      t.goals_for, t.goals_against, (t.goals_for - t.goals_against) AS goal_diff,
                      t.points, t.recent_form, t.elo_rating, t.sample_completeness, t.updated_at
               FROM teams t
               JOIN competitions c ON c.id = t.competition_id
               WHERE c.active = 1
               ORDER BY c.name ASC, t.points DESC, goal_diff DESC, t.goals_for DESC, t.name ASC
               LIMIT 200`
            ).all();
        return jsonResponse({standings: rows.results}, 200, corsOrigin);
      }

      // Public settled match results & prediction evaluations endpoint
      if (url.pathname === '/api/results' && request.method === 'GET') {
        const competitionId = url.searchParams.get('competitionId')?.trim() || null;
        const limitRaw = Number.parseInt(url.searchParams.get('limit') ?? '100', 10);
        const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(100, limitRaw)) : 100;

        const baseSelect = `SELECT f.id, f.kickoff_utc, f.status, f.home_score, f.away_score, f.venue,
                  c.id AS competition_id, c.name AS competition_name, c.code AS competition_code,
                  ht.name AS home_team, at.name AS away_team,
                  p.primary_code, p.primary_pick, p.primary_probability,
                  p.prob_home, p.prob_draw, p.prob_away,
                  p.confidence_level, p.confidence_score, p.confidence_provisional,
                  pe.brier_score, pe.log_loss, pe.primary_pick_hit, pe.evaluated_at
           FROM fixtures f
           JOIN competitions c ON c.id = f.competition_id
           JOIN teams ht ON ht.id = f.home_team_id
           JOIN teams at ON at.id = f.away_team_id
           LEFT JOIN predictions p ON p.fixture_id = f.id
           LEFT JOIN prediction_evaluations pe ON pe.prediction_id = p.id`;

        const rows = competitionId
          ? await env.DB.prepare(
              `${baseSelect} WHERE f.status = 'FINISHED' AND f.competition_id = ? ORDER BY f.kickoff_utc DESC LIMIT ?`
            )
              .bind(competitionId, limit)
              .all()
          : await env.DB.prepare(
              `${baseSelect} WHERE f.status = 'FINISHED' ORDER BY f.kickoff_utc DESC LIMIT ?`
            )
              .bind(limit)
              .all();

        return jsonResponse({results: rows.results}, 200, corsOrigin);
      }

      // Server-side GP- license code verification (legacy WILL- codes accepted; NO mandatory user account)
      if (url.pathname === '/api/license/verify' && request.method === 'POST') {
        const body = (await request.json().catch(() => null)) as {
          code?: string;
          deviceId?: string;
        } | null;
        if (!body) {
          return reply({valid: false, error: 'Invalid JSON request body.'}, 400);
        }
        const rawCode = (body.code ?? '').trim().toUpperCase();
        const deviceId = (body.deviceId ?? '').trim();

        if (!isValidLicenseCodeFormat(rawCode)) {
          return reply(
            {
              valid: false,
              error:
                'License code must match GP-XXXX-XXXX-XXXX format (legacy codes accepted).',
            },
            400
          );
        }

        const codeHash = await sha256Hex(rawCode);
        const license = await env.DB.prepare(
          `SELECT l.id, l.plan_id, l.status, l.max_devices, l.expires_at,
                  sp.name AS plan_name, sp.ads_free, sp.advanced_metrics_enabled
           FROM license_codes l
           JOIN subscription_plans sp ON sp.id = l.plan_id
           WHERE l.code_hash = ?`
        )
          .bind(codeHash)
          .first<{
            id: string;
            plan_id: string;
            status: string;
            max_devices: number;
            expires_at: string | null;
            plan_name: string;
            ads_free: number;
            advanced_metrics_enabled: number;
          }>();

        if (!license || license.status !== 'ACTIVE') {
          return jsonResponse(
            {valid: false, error: 'License code is inactive or not found.'},
            404,
            corsOrigin
          );
        }

        if (license.expires_at && new Date(license.expires_at).getTime() < Date.now()) {
          return jsonResponse(
            {valid: false, error: 'License code has expired.'},
            403,
            corsOrigin
          );
        }

        if (deviceId) {
          const deviceHash = await sha256Hex(deviceId);
          const countRow = await env.DB.prepare(
            `SELECT COUNT(*) AS cnt FROM license_devices WHERE license_id = ?`
          )
            .bind(license.id)
            .first<{cnt: number}>();

          const existing = await env.DB.prepare(
            `SELECT id FROM license_devices WHERE license_id = ? AND device_hash = ?`
          )
            .bind(license.id, deviceHash)
            .first();

          if (!existing && (countRow?.cnt ?? 0) >= license.max_devices) {
            return jsonResponse(
              {valid: false, error: 'Maximum activated devices reached for this license.'},
              403,
              corsOrigin
            );
          }

          await env.DB.prepare(
            `INSERT INTO license_devices (id, license_id, device_hash, activated_at, last_seen_at)
             VALUES (?, ?, ?, datetime('now'), datetime('now'))
             ON CONFLICT(license_id, device_hash) DO UPDATE SET last_seen_at = datetime('now')`
          )
            .bind(crypto.randomUUID(), license.id, deviceHash)
            .run();
        }

        await env.DB.prepare(
          `UPDATE license_codes SET last_verified_at = datetime('now') WHERE id = ?`
        )
          .bind(license.id)
          .run();

        const entitlementToken = env.TOKEN_SIGNING_SECRET
          ? await signToken(
              {
                role: 'premium',
                licenseId: license.id,
                planId: license.plan_id,
                adsFree: license.ads_free === 1,
                exp: Math.floor(Date.now() / 1000) + 60 * 60 * 24,
              },
              env.TOKEN_SIGNING_SECRET
            )
          : undefined;

        return reply(
          {
            valid: true,
            plan: license.plan_name,
            adsFree: license.ads_free === 1,
            advancedMetrics: license.advanced_metrics_enabled === 1,
            expiresAt: license.expires_at,
            token: entitlementToken,
          },
          200
        );
      }

      // First-run atomic admin setup (locks permanently after first admin credential is created)
      if (url.pathname === '/api/admin/bootstrap' && request.method === 'POST') {
        const existingCount = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM admin_credentials`
        ).first<{cnt: number}>();
        if ((existingCount?.cnt ?? 0) > 0) {
          return reply({error: 'Admin account already initialized.'}, 409);
        }

        const body = (await request.json().catch(() => null)) as {
          username?: string;
          password?: string;
          bootstrapSecret?: string;
        } | null;
        if (!body) {
          return reply({error: 'Invalid JSON request body.'}, 400);
        }

        if (
          env.ADMIN_BOOTSTRAP_SECRET &&
          body.bootstrapSecret !== env.ADMIN_BOOTSTRAP_SECRET
        ) {
          return reply({error: 'Invalid bootstrap secret.'}, 403);
        }

        if (!body.username || !body.password || body.password.length < 10) {
          return reply(
            {error: 'Username and password (min 10 characters) required.'},
            400
          );
        }

        const saltHex = generateRandomHex(16);
        const hashHex = await derivePasswordHash(body.password, saltHex);
        await env.DB.prepare(
          `INSERT INTO admin_credentials (id, username, password_hash, password_salt, iterations, created_at, updated_at)
           VALUES (?, ?, ?, ?, 100000, datetime('now'), datetime('now'))`
        )
          .bind(crypto.randomUUID(), body.username.trim(), hashHex, saltHex)
          .run();

        return reply({initialized: true}, 201);
      }

      // Admin Login -> returns HMAC-signed short-lived bearer token (2h)
      if (url.pathname === '/api/admin/login' && request.method === 'POST') {
        if (!env.TOKEN_SIGNING_SECRET) {
          return reply({error: 'Server signing secret not configured.'}, 503);
        }
        const body = (await request.json().catch(() => null)) as {
          username?: string;
          password?: string;
        } | null;
        if (!body || !body.username || !body.password) {
          return reply({error: 'Username and password are required.'}, 400);
        }

        const admin = await env.DB.prepare(
          `SELECT id, username, password_hash, password_salt, iterations
           FROM admin_credentials WHERE username = ?`
        )
          .bind(body.username.trim())
          .first<{
            id: string;
            username: string;
            password_hash: string;
            password_salt: string;
            iterations: number;
          }>();

        if (!admin) {
          return reply({error: 'Invalid credentials.'}, 401);
        }

        const derived = await derivePasswordHash(
          body.password,
          admin.password_salt,
          admin.iterations
        );
        if (!timingSafeEqualHex(derived, admin.password_hash)) {
          return reply({error: 'Invalid credentials.'}, 401);
        }

        const exp = Math.floor(Date.now() / 1000) + 60 * 60 * 2;
        const token = await signToken(
          {
            role: 'admin',
            sub: admin.id,
            username: admin.username,
            exp,
          },
          env.TOKEN_SIGNING_SECRET
        );
        return reply({token, username: admin.username, expiresAt: new Date(exp * 1000).toISOString()}, 200);
      }

      // Protected Admin Session Check Route
      if (url.pathname === '/api/admin/me' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);
        return reply(
          {
            authenticated: true,
            username: typeof admin.username === 'string' ? admin.username : 'admin',
            expiresAt:
              typeof admin.exp === 'number' ? new Date(admin.exp * 1000).toISOString() : null,
          },
          200
        );
      }

      // Protected Admin AI Config Read Route (secret presence booleans only; never keys!)
      if (url.pathname === '/api/admin/ai-config' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const cfg = await loadAIConfig(env);
        return reply(
          {
            ...cfg,
            secretsConfigured: secretPresenceFlags(env),
            availableModels: AI_PROVIDER_MODELS,
          },
          200
        );
      }

      // Protected Admin AI Config Update Route (no API keys stored in D1!)
      if (url.pathname === '/api/admin/ai-config' && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const body = (await request.json().catch(() => ({}))) as Partial<AIAdminConfig>;
        const allowedProviders: AIProviderId[] = [
          'disabled',
          'cloudflare-workers-ai',
          'gemini',
          'openrouter',
        ];
        const provider = allowedProviders.includes(body.provider as AIProviderId)
          ? (body.provider as AIProviderId)
          : 'disabled';
        const enabled = Boolean(body.enabled) && provider !== 'disabled';
        const model = String(body.model ?? 'gemini-helium').slice(0, 120);
        const dailyLimit = Math.max(0, Math.min(50000, Number(body.dailyLimit ?? 250)));
        const perClientMinuteLimit = Math.max(
          1,
          Math.min(120, Number(body.perClientMinuteLimit ?? 10))
        );
        const timeoutMs = Math.max(1000, Math.min(20000, Number(body.timeoutMs ?? 10000)));
        const cacheTtlSeconds = Math.max(
          60,
          Math.min(86400, Number(body.cacheTtlSeconds ?? 3600))
        );

        await env.DB.prepare(
          `INSERT INTO ai_config (id, enabled, provider, model, daily_limit, per_client_minute_limit, timeout_ms, cache_ttl_seconds, updated_at)
           VALUES ('default', ?, ?, ?, ?, ?, ?, ?, datetime('now'))
           ON CONFLICT(id) DO UPDATE SET
             enabled = excluded.enabled,
             provider = excluded.provider,
             model = excluded.model,
             daily_limit = excluded.daily_limit,
             per_client_minute_limit = excluded.per_client_minute_limit,
             timeout_ms = excluded.timeout_ms,
             cache_ttl_seconds = excluded.cache_ttl_seconds,
             updated_at = datetime('now')`
        )
          .bind(
            enabled ? 1 : 0,
            provider,
            model,
            dailyLimit,
            perClientMinuteLimit,
            timeoutMs,
            cacheTtlSeconds
          )
          .run();

        return reply(
          {
            enabled,
            provider,
            model,
            dailyLimit,
            perClientMinuteLimit,
            timeoutMs,
            cacheTtlSeconds,
            secretsConfigured: secretPresenceFlags(env),
          },
          200
        );
      }

      // Protected Admin AI Usage Monitoring Route
      if (url.pathname === '/api/admin/ai-usage' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const dateUtc = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
        const [cfg, row] = await Promise.all([
          loadAIConfig(env),
          env.DB.prepare(`SELECT * FROM ai_usage_daily WHERE date_utc = ?`)
            .bind(dateUtc)
            .first<{
              total_requests: number;
              ai_calls_succeeded: number;
              cache_hits: number;
              fallback_count: number;
              safeguard_rejections: number;
              rate_limited_count: number;
            }>(),
        ]);

        return reply(
          {
            dateUtc,
            totalRequests: row?.total_requests ?? 0,
            aiCallsSucceeded: row?.ai_calls_succeeded ?? 0,
            cacheHits: row?.cache_hits ?? 0,
            fallbackCount: row?.fallback_count ?? 0,
            safeguardRejections: row?.safeguard_rejections ?? 0,
            rateLimitedCount: row?.rate_limited_count ?? 0,
            dailyLimit: cfg.dailyLimit,
          },
          200
        );
      }

      // Protected Admin Overview Route (with real D1 row counts)
      if (url.pathname === '/api/admin/overview' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const [
          plans,
          adConfig,
          providers,
          logs,
          licenseCount,
          aiConfig,
          compCount,
          teamCount,
          fixtureCount,
          predCount,
          evalCount,
          resultCount,
        ] = await Promise.all([
          env.DB.prepare(`SELECT * FROM subscription_plans ORDER BY duration_days ASC`).all(),
          env.DB.prepare(`SELECT * FROM ad_config WHERE id = 'default'`).first(),
          env.DB.prepare(`SELECT * FROM data_providers`).all(),
          env.DB.prepare(`SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 50`).all(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM license_codes WHERE status = 'ACTIVE'`).first<{total: number}>(),
          loadAIConfig(env),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM competitions`).first<{total: number}>(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM teams`).first<{total: number}>(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM fixtures`).first<{total: number}>(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM predictions`).first<{total: number}>(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM prediction_evaluations`).first<{total: number}>(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM fixtures WHERE status = 'FINISHED'`).first<{total: number}>(),
        ]);

        return reply(
          {
            plans: plans.results,
            adConfig,
            providers: providers.results,
            logs: logs.results,
            activeLicenses: licenseCount?.total ?? 0,
            counts: {
              competitions: compCount?.total ?? 0,
              teams: teamCount?.total ?? 0,
              fixtures: fixtureCount?.total ?? 0,
              predictions: predCount?.total ?? 0,
              evaluations: evalCount?.total ?? 0,
              results: resultCount?.total ?? 0,
            },
            aiConfig: {
              ...aiConfig,
              secretsConfigured: secretPresenceFlags(env),
            },
          },
          200
        );
      }

      // Protected Admin Issue License Code Route
      if (url.pathname === '/api/admin/licenses' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const body = (await request.json().catch(() => null)) as {
          planId?: string;
          maxDevices?: number;
          expiresAt?: string | null;
        } | null;
        if (!body || !body.planId) {
          return reply({error: 'planId is required.'}, 400);
        }

        const segment = () => generateRandomHex(2).toUpperCase();
        const plainCode = `GP-${segment()}-${segment()}-${segment()}`;
        const codeHash = await sha256Hex(plainCode);
        const hint = `${plainCode.slice(0, 9)}••••${plainCode.slice(-4)}`;

        await env.DB.prepare(
          `INSERT INTO license_codes (id, code_hash, code_hint, plan_id, status, max_devices, expires_at, created_at)
           VALUES (?, ?, ?, ?, 'ACTIVE', ?, ?, datetime('now'))`
        )
          .bind(
            crypto.randomUUID(),
            codeHash,
            hint,
            body.planId,
            Math.max(1, Math.min(10, Number(body.maxDevices ?? 2))),
            body.expiresAt ?? null
          )
          .run();

        // Plaintext code returned ONCE at creation; stored hashed in D1.
        return reply({code: plainCode, hint}, 201);
      }

      // Protected Admin Data Provider Status & Usage Route (secret presence boolean only)
      if (url.pathname === '/api/admin/providers' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const dateUtc = url.searchParams.get('date') ?? new Date().toISOString().slice(0, 10);
        const safeDate = isValidIsoDate(dateUtc) ? dateUtc : new Date().toISOString().slice(0, 10);
        const [providers, usage] = await Promise.all([
          env.DB.prepare(`SELECT * FROM data_providers ORDER BY id ASC`).all<{
            id: string;
            name: string;
            endpoint_base: string;
            free_tier_daily_limit: number;
            enabled: number;
            last_sync_at: string | null;
            last_status: string | null;
          }>(),
          env.DB.prepare(`SELECT * FROM provider_usage_daily WHERE date_utc = ?`)
            .bind(safeDate)
            .all<{
              provider_id: string;
              date_utc: string;
              requests_used: number;
              daily_limit_snapshot: number;
              last_endpoint: string | null;
              last_status_code: number | null;
              updated_at: string | null;
            }>(),
        ]);

        const usageByProvider = new Map(usage.results.map((u) => [u.provider_id, u]));
        const now = new Date();
        const apiFootballRow = providers.results.find((p) => p.id === API_FOOTBALL_PROVIDER_ID);
        const apiFootballUsage = usageByProvider.get(API_FOOTBALL_PROVIDER_ID) ?? null;
        const apiFootballParsed = apiFootballRow
          ? parseProviderStatus(
              apiFootballRow.last_status,
              apiFootballUsage,
              apiFootballRow.free_tier_daily_limit,
              now
            )
          : null;

        return reply(
          {
            dateUtc: safeDate,
            providers: providers.results.map((p) => {
              const u = usageByProvider.get(p.id) ?? null;
              const parsed = parseProviderStatus(p.last_status, u, p.free_tier_daily_limit, now);
              return {
                ...p,
                requestsUsedToday: u?.requests_used ?? 0,
                dailyLimit: p.free_tier_daily_limit,
                rateLimited: parsed.rateLimited,
                rateLimitType: parsed.rateLimitType,
                retryAfterUtc: parsed.retryAfterUtc,
                lastError: parsed.lastError,
                lastSuccessSyncAt: parsed.lastSuccessSyncAt,
              };
            }),
            usageToday: usage.results,
            apiKeyConfigured: Boolean(
              env.DATA_PROVIDER_API_KEY && env.DATA_PROVIDER_API_KEY.trim().length > 0
            ),
            apiFootballStatus: apiFootballRow
              ? {
                  enabled: apiFootballRow.enabled === 1,
                  requestsUsedToday: apiFootballUsage?.requests_used ?? 0,
                  dailyLimit: apiFootballRow.free_tier_daily_limit,
                  lastSyncAt: apiFootballRow.last_sync_at,
                  lastSuccessSyncAt: apiFootballParsed?.lastSuccessSyncAt ?? null,
                  lastEndpoint: apiFootballUsage?.last_endpoint ?? null,
                  lastStatusCode: apiFootballUsage?.last_status_code ?? null,
                  rateLimited: apiFootballParsed?.rateLimited ?? false,
                  rateLimitType: apiFootballParsed?.rateLimitType ?? null,
                  retryAfterUtc: apiFootballParsed?.retryAfterUtc ?? null,
                  lastError: apiFootballParsed?.lastError ?? null,
                }
              : null,
          },
          200
        );
      }

      // Protected Admin API-Football Provider Settings Route (never stores API keys)
      if (url.pathname === '/api/admin/providers/api-football' && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const body = (await request.json().catch(() => ({}))) as {
          enabled?: boolean;
          freeTierDailyLimit?: number;
        };

        const current = await loadApiFootballConfig(env.DB);
        if (!current) {
          return reply({error: 'API-Football provider record not found.'}, 404);
        }

        const nextEnabled =
          typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : current.enabled;
        const nextLimit =
          typeof body.freeTierDailyLimit === 'number' && Number.isFinite(body.freeTierDailyLimit)
            ? Math.max(1, Math.min(100_000, Math.trunc(body.freeTierDailyLimit)))
            : current.free_tier_daily_limit;

        await env.DB.prepare(
          `UPDATE data_providers
           SET enabled = ?, free_tier_daily_limit = ?
           WHERE id = ?`
        )
          .bind(nextEnabled, nextLimit, API_FOOTBALL_PROVIDER_ID)
          .run();

        return reply(
          {
            id: API_FOOTBALL_PROVIDER_ID,
            enabled: nextEnabled === 1,
            freeTierDailyLimit: nextLimit,
            apiKeyConfigured: Boolean(
              env.DATA_PROVIDER_API_KEY && env.DATA_PROVIDER_API_KEY.trim().length > 0
            ),
          },
          200
        );
      }

      // Protected Admin Manual Sync Trigger (bounded, quota-guarded, server-side only)
      if (url.pathname === '/api/admin/sync' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return reply({error: 'Unauthorized.'}, 401);

        const body = (await request.json().catch(() => ({}))) as {
          action?: string;
          leagueIds?: unknown;
          season?: unknown;
          date?: unknown;
        };

        const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
        const dateUtc =
          typeof body.date === 'string' && isValidIsoDate(body.date)
            ? body.date
            : new Date().toISOString().slice(0, 10);
        const rawLeagueIds = Array.isArray(body.leagueIds)
          ? body.leagueIds
              .map((v) => Number(v))
              .filter((v) => isValidPositiveInt(v))
              .slice(0, 10)
          : [];
        const season =
          typeof body.season === 'number' &&
          Number.isInteger(body.season) &&
          body.season >= 2000 &&
          body.season <= 2100
            ? body.season
            : new Date().getUTCFullYear();

        if (action === 'competitions') {
          if (rawLeagueIds.length === 0) {
            return reply({error: 'Provide at least one positive integer leagueId.'}, 400);
          }
          const summary = await runCompetitionsSync(env.DB, env.DATA_PROVIDER_API_KEY, rawLeagueIds);
          return reply(summary, httpStatusForSync(summary));
        }

        if (action === 'standings' || action === 'teams') {
          const targets =
            rawLeagueIds.length > 0
              ? rawLeagueIds.map((leagueId) => ({leagueId, season}))
              : await loadActiveApiFootballCompetitions(env.DB);
          if (targets.length === 0) {
            return reply(
              {error: 'No active API-Football competitions configured. Pass leagueIds and season.'},
              400
            );
          }
          const summary =
            action === 'standings'
              ? await runStandingsSync(env.DB, env.DATA_PROVIDER_API_KEY, targets)
              : await runTeamsSync(env.DB, env.DATA_PROVIDER_API_KEY, targets);
          return reply(summary, httpStatusForSync(summary));
        }

        if (action === 'fixtures') {
          const activeComps = await loadActiveApiFootballCompetitions(env.DB);
          const filterIds =
            rawLeagueIds.length > 0
              ? new Set(rawLeagueIds.map(String))
              : activeComps.length > 0
                ? new Set(activeComps.map((c) => c.externalId))
                : undefined;
          if (!filterIds) {
            return reply(
              {
                error:
                  'Sync at least one competition or enter league IDs first so fixture sync stays bounded to tracked leagues.',
              },
              400
            );
          }
          const summary = await runFixturesSyncByDate(
            env.DB,
            env.DATA_PROVIDER_API_KEY,
            dateUtc,
            filterIds
          );
          return reply(summary, httpStatusForSync(summary));
        }

        if (action === 'odds') {
          const summary = await runOddsSyncByDate(env.DB, env.DATA_PROVIDER_API_KEY, dateUtc);
          return reply(summary, httpStatusForSync(summary));
        }

        if (action === 'predictions') {
          const result = await generatePredictionsDetailed(env.DB);
          return reply(
            {
              action: 'predictions',
              ok: true,
              predictionsGenerated: result.predictionsGenerated,
              skippedInsufficientData: result.skippedInsufficientData,
              errors: [],
            },
            200
          );
        }

        if (action === 'settle') {
          const fixturesSettled = await settleFinishedFixtures(env.DB);
          const pruned = await pruneExpiredAiTables(env.DB);
          return reply(
            {
              action: 'settle',
              ok: true,
              fixturesSettled,
              ...pruned,
              errors: [],
            },
            200
          );
        }

        return reply(
          {
            error:
              'Invalid action. Supported: competitions, standings, teams, fixtures, odds, predictions, settle.',
          },
          400
        );
      }

      if (url.pathname.startsWith('/api/')) {
        return jsonResponse({error: 'Route not found.'}, 404, corsOrigin);
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      console.error('Worker request error:', error);
      return jsonResponse({error: 'Internal server error.'}, 500, corsOrigin);
    }
  },

  // Cloudflare Cron Triggers handler (preserves existing free-tier schedules)
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const now = new Date(controller.scheduledTime || Date.now());
    const todayUtc = now.toISOString().slice(0, 10);
    const tomorrowUtc = new Date(now.getTime() + 86_400_000).toISOString().slice(0, 10);

    try {
      if (controller.cron === '0 5 * * *') {
        const activeComps = await loadActiveApiFootballCompetitions(env.DB);
        const filterIds =
          activeComps.length > 0 ? new Set(activeComps.map((c) => c.externalId)) : undefined;

        const standingsRes: SyncSummary =
          activeComps.length > 0
            ? await runStandingsSync(env.DB, env.DATA_PROVIDER_API_KEY, activeComps, {now})
            : {action: 'standings', ok: true, skipped: true, reason: 'no-active-competitions', errors: []};

        let haltedReason: string | null = !standingsRes.ok && isFatalSyncErrorCode(standingsRes.errorCode)
          ? standingsRes.errorCode ?? 'fatal'
          : standingsRes.skipped && standingsRes.reason !== 'no-active-competitions'
            ? standingsRes.reason ?? 'skipped'
            : null;

        let fixturesCount = 0;
        if (!haltedReason && filterIds) {
          const fixToday = await runFixturesSyncByDate(
            env.DB,
            env.DATA_PROVIDER_API_KEY,
            todayUtc,
            filterIds,
            {now}
          );
          fixturesCount += fixToday.fixturesSynced ?? 0;
          if (!fixToday.ok && isFatalSyncErrorCode(fixToday.errorCode)) {
            haltedReason = fixToday.errorCode ?? 'fatal';
          }
          if (!haltedReason) {
            const fixTomorrow = await runFixturesSyncByDate(
              env.DB,
              env.DATA_PROVIDER_API_KEY,
              tomorrowUtc,
              filterIds,
              {now}
            );
            fixturesCount += fixTomorrow.fixturesSynced ?? 0;
            if (!fixTomorrow.ok && isFatalSyncErrorCode(fixTomorrow.errorCode)) {
              haltedReason = fixTomorrow.errorCode ?? 'fatal';
            }
          }
        }

        const predictionsGenerated = await generatePredictionsForScheduledFixtures(env.DB);

        await env.DB.prepare(
          `INSERT INTO system_logs (id, level, source, message, created_at)
           VALUES (?, ?, 'cron', ?, datetime('now'))`
        )
          .bind(
            crypto.randomUUID(),
            haltedReason ? 'WARN' : 'INFO',
            `daily-fixture-sync (${controller.cron}): standings=${standingsRes.teamsSynced ?? 0}${standingsRes.skipped ? `(${standingsRes.reason})` : ''}, fixtures=${fixturesCount}, predictions=${predictionsGenerated}${haltedReason ? `, halted=${haltedReason}` : ''}`
          )
          .run();
        return;
      }

      if (controller.cron === '30 23 * * *') {
        const activeComps = await loadActiveApiFootballCompetitions(env.DB);
        const filterIds =
          activeComps.length > 0 ? new Set(activeComps.map((c) => c.externalId)) : undefined;

        const fixToday = filterIds
          ? await runFixturesSyncByDate(
              env.DB,
              env.DATA_PROVIDER_API_KEY,
              todayUtc,
              filterIds,
              {now}
            )
          : {action: 'fixtures', ok: true, skipped: true, reason: 'no-active-competitions', errors: []};
        const fixturesSettled = await settleFinishedFixtures(env.DB);
        const pruned = await pruneExpiredAiTables(env.DB, Math.floor(now.getTime() / 1000));

        await env.DB.prepare(
          `INSERT INTO system_logs (id, level, source, message, created_at)
           VALUES (?, ?, 'cron', ?, datetime('now'))`
        )
          .bind(
            crypto.randomUUID(),
            !fixToday.ok ? 'WARN' : 'INFO',
            `nightly-settlement-calibration (${controller.cron}): fixtures=${fixToday.fixturesSynced ?? 0}${fixToday.skipped ? `(${fixToday.reason})` : ''}, settled=${fixturesSettled}, prunedCache=${pruned.prunedCacheRows}, prunedRate=${pruned.prunedRateLimitRows}`
          )
          .run();
        return;
      }

      // Default schedule: '0 */4 * * *' (periodic projection & odds refresh)
      const activeComps = await loadActiveApiFootballCompetitions(env.DB);
      const filterIds =
        activeComps.length > 0 ? new Set(activeComps.map((c) => c.externalId)) : undefined;

      let haltedReason: string | null = null;
      let fixCount = 0;
      let oddsCount = 0;

      if (filterIds) {
        const fixToday = await runFixturesSyncByDate(
          env.DB,
          env.DATA_PROVIDER_API_KEY,
          todayUtc,
          filterIds,
          {now}
        );
        fixCount = fixToday.fixturesSynced ?? 0;
        if (!fixToday.ok && isFatalSyncErrorCode(fixToday.errorCode)) {
          haltedReason = fixToday.errorCode ?? 'fatal';
        } else if (fixToday.skipped) {
          haltedReason = fixToday.reason ?? 'skipped';
        }
      } else {
        haltedReason = 'no-active-competitions';
      }

      if (!haltedReason) {
        const oddsToday = await runOddsSyncByDate(
          env.DB,
          env.DATA_PROVIDER_API_KEY,
          todayUtc,
          {now, minOddsCooldownMinutes: 120}
        );
        oddsCount = oddsToday.oddsSynced ?? 0;
        if (!oddsToday.ok && isFatalSyncErrorCode(oddsToday.errorCode)) {
          haltedReason = oddsToday.errorCode ?? 'fatal';
        }
      }

      const predictionsGenerated = await generatePredictionsForScheduledFixtures(env.DB);

      await env.DB.prepare(
        `INSERT INTO system_logs (id, level, source, message, created_at)
         VALUES (?, ?, 'cron', ?, datetime('now'))`
      )
        .bind(
          crypto.randomUUID(),
          haltedReason && haltedReason !== 'no-active-competitions' ? 'WARN' : 'INFO',
          `periodic-projection-refresh (${controller.cron}): fixtures=${fixCount}, odds=${oddsCount}, predictions=${predictionsGenerated}${haltedReason ? `, halted=${haltedReason}` : ''}`
        )
        .run();
    } catch (error) {
      await env.DB.prepare(
        `INSERT INTO system_logs (id, level, source, message, created_at)
         VALUES (?, 'ERROR', 'cron', ?, datetime('now'))`
      )
        .bind(
          crypto.randomUUID(),
          `Cron ${controller.cron} failed: ${error instanceof Error ? error.message.slice(0, 200) : 'Unknown error'}`
        )
        .run()
        .catch(() => undefined);
    }
  },
};
