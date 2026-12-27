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

export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  AI?: WorkersAIBinding;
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

function jsonResponse(data: unknown, status = 200, origin?: string): Response {
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
    'x-content-type-options': 'nosniff',
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['vary'] = 'Origin';
  }
  return new Response(JSON.stringify(data), {status, headers});
}

function allowedOriginFor(request: Request, env: Env): string | undefined {
  const reqOrigin = request.headers.get('origin');
  if (!reqOrigin || !env.ALLOWED_ORIGIN) return undefined;
  return reqOrigin === env.ALLOWED_ORIGIN ? reqOrigin : undefined;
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

    if (request.method === 'OPTIONS' && url.pathname.startsWith('/api/')) {
      return new Response(null, {
        status: 204,
        headers: corsOrigin
          ? {
              'access-control-allow-origin': corsOrigin,
              'access-control-allow-methods': 'GET, POST, PATCH, OPTIONS',
              'access-control-allow-headers': 'content-type, authorization',
            }
          : {},
      });
    }

    try {
      // Public health / architecture metadata (no secrets exposed)
      if (url.pathname === '/api/health' && request.method === 'GET') {
        const aiCfg = await loadAIConfig(env).catch(() => DEFAULT_AI_CONFIG);
        return jsonResponse(
          {
            status: 'ok',
            app: 'GOOD PREDICTOR',
            engine: 'statistical-mathematical',
            aiEnabled: aiCfg.enabled && aiCfg.provider !== 'disabled',
            aiProvider: aiCfg.enabled ? aiCfg.provider : 'disabled',
            paymentsEnabled: env.PAYMENTS_ENABLED === 'true',
          },
          200,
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
        const status = url.searchParams.get('status') ?? 'SCHEDULED';
        const rows = await env.DB.prepare(
          `SELECT f.id, f.kickoff_utc, f.status, f.home_score, f.away_score,
                  f.market_odds_home, f.market_odds_draw, f.market_odds_away,
                  f.source_provider, f.is_preview,
                  c.name AS competition_name, c.code AS competition_code,
                  ht.name AS home_team, at.name AS away_team,
                  p.prob_home, p.prob_draw, p.prob_away, p.lambda_home, p.lambda_away,
                  p.prob_over_15, p.prob_over_25, p.prob_under_25, p.prob_btts_yes,
                  p.confidence_level, p.confidence_score, p.primary_pick,
                  p.primary_probability, p.explanation_simple, p.model_version
           FROM fixtures f
           JOIN competitions c ON c.id = f.competition_id
           JOIN teams ht ON ht.id = f.home_team_id
           JOIN teams at ON at.id = f.away_team_id
           LEFT JOIN predictions p ON p.fixture_id = f.id
           WHERE f.status = ?
           ORDER BY f.kickoff_utc ASC
           LIMIT 100`
        )
          .bind(status)
          .all();
        return jsonResponse({fixtures: rows.results}, 200, corsOrigin);
      }

      // Server-side GP- license code verification (legacy WILL- codes accepted; NO mandatory user account)
      if (url.pathname === '/api/license/verify' && request.method === 'POST') {
        const body = (await request.json()) as {code?: string; deviceId?: string};
        const rawCode = (body.code ?? '').trim().toUpperCase();
        const deviceId = (body.deviceId ?? '').trim();

        if (!isValidLicenseCodeFormat(rawCode)) {
          return jsonResponse(
            {valid: false, error: 'License code must match GP-XXXX-XXXX-XXXX format (legacy codes accepted).'},
            400,
            corsOrigin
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

        return jsonResponse(
          {
            valid: true,
            plan: license.plan_name,
            adsFree: license.ads_free === 1,
            advancedMetrics: license.advanced_metrics_enabled === 1,
            expiresAt: license.expires_at,
            token: entitlementToken,
          },
          200,
          corsOrigin
        );
      }

      // First-run atomic admin setup (locks permanently after first admin credential is created)
      if (url.pathname === '/api/admin/bootstrap' && request.method === 'POST') {
        const existingCount = await env.DB.prepare(
          `SELECT COUNT(*) AS cnt FROM admin_credentials`
        ).first<{cnt: number}>();
        if ((existingCount?.cnt ?? 0) > 0) {
          return jsonResponse({error: 'Admin account already initialized.'}, 409, corsOrigin);
        }

        const body = (await request.json()) as {
          username?: string;
          password?: string;
          bootstrapSecret?: string;
        };

        if (
          env.ADMIN_BOOTSTRAP_SECRET &&
          body.bootstrapSecret !== env.ADMIN_BOOTSTRAP_SECRET
        ) {
          return jsonResponse({error: 'Invalid bootstrap secret.'}, 403, corsOrigin);
        }

        if (!body.username || !body.password || body.password.length < 10) {
          return jsonResponse(
            {error: 'Username and password (min 10 characters) required.'},
            400,
            corsOrigin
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

        return jsonResponse({initialized: true}, 201, corsOrigin);
      }

      // Admin Login -> returns HMAC-signed short-lived bearer token (2h)
      if (url.pathname === '/api/admin/login' && request.method === 'POST') {
        if (!env.TOKEN_SIGNING_SECRET) {
          return jsonResponse({error: 'Server signing secret not configured.'}, 503, corsOrigin);
        }
        const body = (await request.json()) as {username?: string; password?: string};
        if (!body.username || !body.password) {
          return jsonResponse({error: 'Credentials required.'}, 400, corsOrigin);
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
          return jsonResponse({error: 'Invalid credentials.'}, 401, corsOrigin);
        }

        const derived = await derivePasswordHash(
          body.password,
          admin.password_salt,
          admin.iterations
        );
        if (!timingSafeEqualHex(derived, admin.password_hash)) {
          return jsonResponse({error: 'Invalid credentials.'}, 401, corsOrigin);
        }

        const token = await signToken(
          {
            role: 'admin',
            sub: admin.id,
            username: admin.username,
            exp: Math.floor(Date.now() / 1000) + 60 * 60 * 2,
          },
          env.TOKEN_SIGNING_SECRET
        );
        return jsonResponse({token, username: admin.username}, 200, corsOrigin);
      }

      // Protected Admin AI Config Read Route (secret presence booleans only; never keys!)
      if (url.pathname === '/api/admin/ai-config' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({error: 'Unauthorized.'}, 401, corsOrigin);

        const cfg = await loadAIConfig(env);
        return jsonResponse(
          {
            ...cfg,
            secretsConfigured: secretPresenceFlags(env),
            availableModels: AI_PROVIDER_MODELS,
          },
          200,
          corsOrigin
        );
      }

      // Protected Admin AI Config Update Route (no API keys stored in D1!)
      if (url.pathname === '/api/admin/ai-config' && request.method === 'PATCH') {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({error: 'Unauthorized.'}, 401, corsOrigin);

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

        return jsonResponse(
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
          200,
          corsOrigin
        );
      }

      // Protected Admin AI Usage Monitoring Route
      if (url.pathname === '/api/admin/ai-usage' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({error: 'Unauthorized.'}, 401, corsOrigin);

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

        return jsonResponse(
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
          200,
          corsOrigin
        );
      }

      // Protected Admin Overview Route
      if (url.pathname === '/api/admin/overview' && request.method === 'GET') {
        const admin = await requireAdmin(request, env);
        if (!admin) {
          return jsonResponse({error: 'Unauthorized.'}, 401, corsOrigin);
        }

        const [plans, adConfig, providers, logs, licenseCount, aiConfig] = await Promise.all([
          env.DB.prepare(`SELECT * FROM subscription_plans ORDER BY duration_days ASC`).all(),
          env.DB.prepare(`SELECT * FROM ad_config WHERE id = 'default'`).first(),
          env.DB.prepare(`SELECT * FROM data_providers`).all(),
          env.DB.prepare(`SELECT * FROM system_logs ORDER BY created_at DESC LIMIT 50`).all(),
          env.DB.prepare(`SELECT COUNT(*) AS total FROM license_codes WHERE status = 'ACTIVE'`).first<{total: number}>(),
          loadAIConfig(env),
        ]);

        return jsonResponse(
          {
            plans: plans.results,
            adConfig,
            providers: providers.results,
            logs: logs.results,
            activeLicenses: licenseCount?.total ?? 0,
            aiConfig: {
              ...aiConfig,
              secretsConfigured: secretPresenceFlags(env),
            },
          },
          200,
          corsOrigin
        );
      }

      // Protected Admin Issue License Code Route
      if (url.pathname === '/api/admin/licenses' && request.method === 'POST') {
        const admin = await requireAdmin(request, env);
        if (!admin) return jsonResponse({error: 'Unauthorized.'}, 401, corsOrigin);

        const body = (await request.json()) as {
          planId?: string;
          maxDevices?: number;
          expiresAt?: string | null;
        };
        if (!body.planId) {
          return jsonResponse({error: 'planId is required.'}, 400, corsOrigin);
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
        return jsonResponse({code: plainCode, hint}, 201, corsOrigin);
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

  // Cloudflare Cron Triggers handler (free-tier scheduled execution)
  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const taskName =
      controller.cron === '0 5 * * *'
        ? 'daily-fixture-sync'
        : controller.cron === '30 23 * * *'
          ? 'nightly-settlement-calibration'
          : 'periodic-projection-refresh';

    await env.DB.prepare(
      `INSERT INTO system_logs (id, level, source, message, created_at)
       VALUES (?, 'INFO', 'cron', ?, datetime('now'))`
    )
      .bind(
        crypto.randomUUID(),
        `Executed ${taskName} (${controller.cron}). Provider sync activates once existing Python engine feed is bound in Phase 2.`
      )
      .run();
  },
};
