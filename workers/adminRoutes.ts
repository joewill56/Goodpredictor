// Admin Control Centre, Device-Locked WebAuthn/Passkeys, Publishable Subscription Plans,
// Licence Lifecycle, Advertising Error Auditing, SSRF-Safe Provider Management, and Audit Logs.

import {
  generateRandomHex,
  sha256Hex,
  signToken,
  timingSafeEqualHex,
  verifyToken,
} from './auth';
import {
  DEFAULT_FREE_PERMISSIONS,
  DEFAULT_PAID_PERMISSIONS,
  ODDS_API_REGIONS,
  PREMIUM_FEATURE_CATALOG,
  normalizePermissionsMap,
} from '../src/types/marketsAndFeatures';
import {
  runDeterministicCalibration,
  type CalibrationMatchRecord,
  type CalibrationParameters,
} from './modelCalibration';
import {apiFootballCheckStatus} from './providers/apiFootball';
import {sanitizeOddsApiRegions, theOddsApiCheckStatus} from './providers/theOddsApi';
import {
  ALLOWED_PROVIDER_ADAPTERS,
  API_FOOTBALL_PROVIDER_ID,
  THE_ODDS_API_PROVIDER_ID,
  ensureProviderRows,
  sanitizeSecret,
  validateProviderBaseUrl,
} from './providers/types';
import {
  generateChallengeBase64Url,
  resolveRpIdFromOrigin,
  verifyWebAuthnAssertion,
  verifyWebAuthnRegistration,
  type WebAuthnAssertionPayload,
  type WebAuthnRegistrationPayload,
} from './webauthn';

export interface AdminRouteEnv {
  DB: D1Database;
  DATA_PROVIDER_API_KEY?: string;
  THE_ODDS_API_KEY?: string;
  TOKEN_SIGNING_SECRET?: string;
  ADMIN_BOOTSTRAP_SECRET?: string;
  ADMIN_DEVICE_ENROLLMENT_CODE?: string;
  ADMIN_RECOVERY_CODE?: string;
  ALLOWED_ORIGIN?: string;
}

export interface VerifiedAdminContext {
  adminId: string;
  username: string;
  deviceId: string;
  deviceLabel: string;
  sessionId: string;
  exp: number;
}

type ReplyFn = (data: unknown, status?: number, extraHeaders?: Record<string, string>) => Response;

const SESSION_TTL_SECONDS = 60 * 60 * 4; // 4h
const ENROLL_TOKEN_TTL_SECONDS = 60 * 10; // 10m
const CHALLENGE_TTL_SECONDS = 60 * 5; // 5m

const SECRET_ENV_NAMES = new Set(['DATA_PROVIDER_API_KEY', 'THE_ODDS_API_KEY']);

function getSecretConfigured(env: AdminRouteEnv, secretName: string | null | undefined): boolean {
  if (!secretName) return false;
  if (secretName === 'DATA_PROVIDER_API_KEY') {
    return Boolean(env.DATA_PROVIDER_API_KEY && env.DATA_PROVIDER_API_KEY.trim().length > 0);
  }
  if (secretName === 'THE_ODDS_API_KEY') {
    return Boolean(env.THE_ODDS_API_KEY && env.THE_ODDS_API_KEY.trim().length > 0);
  }
  return false;
}

function redactForLog(value: string, env: AdminRouteEnv): string {
  let clean = value;
  const secrets = [
    env.DATA_PROVIDER_API_KEY,
    env.THE_ODDS_API_KEY,
    env.TOKEN_SIGNING_SECRET,
    env.ADMIN_BOOTSTRAP_SECRET,
    env.ADMIN_DEVICE_ENROLLMENT_CODE,
    env.ADMIN_RECOVERY_CODE,
  ];
  for (const s of secrets) {
    if (s && s.trim().length >= 4) {
      clean = sanitizeSecret(clean, s);
    }
  }
  return clean.slice(0, 500);
}

export function resolveTrustedAdminOrigin(request: Request, env: AdminRouteEnv): string | null {
  const reqOrigin = request.headers.get('origin')?.trim().replace(/\/+$/, '');
  if (!reqOrigin) {
    const reqUrl = new URL(request.url);
    return reqUrl.origin;
  }
  if (!env.ALLOWED_ORIGIN) return null;
  const allowed = env.ALLOWED_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => s && s !== '*');
  return allowed.includes(reqOrigin) ? reqOrigin : null;
}

export async function recordAdminAudit(
  db: D1Database,
  env: AdminRouteEnv,
  entry: {
    actorAdminId?: string | null;
    actorUsername?: string | null;
    deviceId?: string | null;
    category: string;
    action: string;
    targetType?: string | null;
    targetId?: string | null;
    previousValue?: unknown;
    newValue?: unknown;
    result: 'SUCCESS' | 'DENIED' | 'ERROR';
    message: string;
  }
): Promise<void> {
  const prevJson =
    entry.previousValue !== undefined
      ? redactForLog(JSON.stringify(entry.previousValue), env)
      : null;
  const nextJson =
    entry.newValue !== undefined ? redactForLog(JSON.stringify(entry.newValue), env) : null;
  await db
    .prepare(
      `INSERT INTO admin_audit_logs (
         id, actor_admin_id, actor_username, device_id, category, action,
         target_type, target_id, previous_value_json, new_value_json,
         result, message, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    )
    .bind(
      crypto.randomUUID(),
      entry.actorAdminId ?? null,
      entry.actorUsername ?? null,
      entry.deviceId ?? null,
      entry.category.slice(0, 60),
      entry.action.slice(0, 80),
      entry.targetType ?? null,
      entry.targetId ?? null,
      prevJson,
      nextJson,
      entry.result,
      redactForLog(entry.message, env)
    )
    .run()
    .catch(() => undefined);
}

export async function issueDeviceBoundSession(
  db: D1Database,
  signingSecret: string,
  params: {adminId: string; username: string; deviceId: string}
): Promise<{token: string; sessionId: string; expiresAt: string}> {
  const nowSec = Math.floor(Date.now() / 1000);
  const exp = nowSec + SESSION_TTL_SECONDS;
  const sessionId = crypto.randomUUID();
  const token = await signToken(
    {
      role: 'admin',
      scope: 'full',
      sub: params.adminId,
      username: params.username,
      deviceId: params.deviceId,
      sid: sessionId,
      exp,
    },
    signingSecret
  );
  const tokenHash = await sha256Hex(token);
  await db
    .prepare(
      `INSERT INTO admin_device_sessions (
         id, admin_id, device_id, token_hash, expires_at, revoked_at, created_at, last_seen_at
       ) VALUES (?, ?, ?, ?, ?, NULL, datetime('now'), datetime('now'))`
    )
    .bind(sessionId, params.adminId, params.deviceId, tokenHash, exp)
    .run();

  await db
    .prepare(`UPDATE admin_devices SET last_active_at = datetime('now') WHERE id = ?`)
    .bind(params.deviceId)
    .run();

  return {token, sessionId, expiresAt: new Date(exp * 1000).toISOString()};
}

/**
 * Verifies:
 * 1. Valid HMAC-signed bearer token with role=admin & scope=full
 * 2. Matching non-revoked, non-expired row in admin_device_sessions
 * 3. Matching ACTIVE trusted device in admin_devices
 * Revoking a device immediately invalidates all sessions for that device.
 */
export async function requireTrustedAdmin(
  request: Request,
  env: AdminRouteEnv
): Promise<VerifiedAdminContext | null> {
  if (!env.TOKEN_SIGNING_SECRET) return null;
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const rawToken = auth.slice(7).trim();
  const payload = await verifyToken(rawToken, env.TOKEN_SIGNING_SECRET);
  if (
    !payload ||
    payload.role !== 'admin' ||
    payload.scope !== 'full' ||
    typeof payload.sub !== 'string' ||
    typeof payload.deviceId !== 'string' ||
    typeof payload.sid !== 'string' ||
    typeof payload.exp !== 'number'
  ) {
    return null;
  }

  const tokenHash = await sha256Hex(rawToken);
  const nowSec = Math.floor(Date.now() / 1000);

  const row = await env.DB.prepare(
    `SELECT s.id AS session_id, s.revoked_at, s.expires_at,
            d.id AS device_id, d.label AS device_label, d.status AS device_status,
            a.id AS admin_id, a.username
     FROM admin_device_sessions s
     JOIN admin_devices d ON d.id = s.device_id
     JOIN admin_credentials a ON a.id = s.admin_id
     WHERE s.id = ? AND s.token_hash = ? AND s.admin_id = ? AND s.device_id = ?`
  )
    .bind(payload.sid, tokenHash, payload.sub, payload.deviceId)
    .first<{
      session_id: string;
      revoked_at: string | null;
      expires_at: number;
      device_id: string;
      device_label: string;
      device_status: string;
      admin_id: string;
      username: string;
    }>();

  if (!row || row.revoked_at !== null || row.expires_at < nowSec || row.device_status !== 'ACTIVE') {
    return null;
  }

  // Update last_seen timestamps opportunistically
  await env.DB.prepare(
    `UPDATE admin_device_sessions SET last_seen_at = datetime('now') WHERE id = ?`
  )
    .bind(row.session_id)
    .run()
    .catch(() => undefined);

  return {
    adminId: row.admin_id,
    username: row.username,
    deviceId: row.device_id,
    deviceLabel: row.device_label,
    sessionId: row.session_id,
    exp: row.expires_at,
  };
}

export async function verifyEnrollmentScopeToken(
  request: Request,
  env: AdminRouteEnv
): Promise<{adminId: string; username: string} | null> {
  if (!env.TOKEN_SIGNING_SECRET) return null;
  const auth = request.headers.get('authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const payload = await verifyToken(auth.slice(7).trim(), env.TOKEN_SIGNING_SECRET);
  if (
    !payload ||
    payload.role !== 'admin' ||
    payload.scope !== 'enroll-device' ||
    typeof payload.sub !== 'string' ||
    typeof payload.username !== 'string'
  ) {
    return null;
  }
  return {adminId: payload.sub, username: payload.username};
}

export async function issueEnrollmentScopeToken(
  signingSecret: string,
  adminId: string,
  username: string
): Promise<string> {
  return signToken(
    {
      role: 'admin',
      scope: 'enroll-device',
      sub: adminId,
      username,
      exp: Math.floor(Date.now() / 1000) + ENROLL_TOKEN_TTL_SECONDS,
    },
    signingSecret
  );
}

async function verifyServerSecretCode(
  submitted: string | undefined,
  configured: string | undefined
): Promise<boolean> {
  const cleanSub = (submitted ?? '').trim();
  const cleanCfg = (configured ?? '').trim();
  if (!cleanSub || !cleanCfg) return false;
  const [h1, h2] = await Promise.all([sha256Hex(cleanSub), sha256Hex(cleanCfg)]);
  return timingSafeEqualHex(h1, h2);
}

function csvCell(value: unknown): string {
  const raw = String(value ?? '').replace(/\r?\n/g, ' ');
  const neutralized = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

// ---------- Subscription Plans Serializer ----------

function parseJsonArray(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function parseJsonObject(raw: string | null | undefined): Record<string, unknown> {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

function mapPlanRow(row: Record<string, unknown>) {
  return {
    id: String(row.id),
    name: String(row.name),
    description: typeof row.description === 'string' ? row.description : '',
    durationDays: Number(row.duration_days ?? 30),
    priceNgn: Number(row.price_ngn ?? 0),
    priceDisplay:
      typeof row.price_display === 'string' && row.price_display.trim()
        ? row.price_display
        : `₦${Number(row.price_ngn ?? 0).toLocaleString('en-US')}`,
    currency: typeof row.currency === 'string' ? row.currency : 'NGN',
    features: parseJsonArray(row.features_json as string | null),
    benefits: parseJsonArray(row.benefits_json as string | null),
    limits: parseJsonObject(row.limits_json as string | null),
    promoText: typeof row.promo_text === 'string' ? row.promo_text : null,
    displayOrder: Number(row.display_order ?? 100),
    adsFree: Number(row.ads_free ?? 1) === 1,
    advancedMetricsEnabled: Number(row.advanced_metrics_enabled ?? 1) === 1,
    marketPermissions: normalizePermissionsMap(
      parseJsonObject(row.market_permissions_json as string | null),
      Number(row.advanced_metrics_enabled ?? 1) === 1
        ? DEFAULT_PAID_PERMISSIONS
        : DEFAULT_FREE_PERMISSIONS
    ),
    active: Number(row.active ?? 0) === 1,
    isPublished: Number(row.is_published ?? 0) === 1,
    archived: Number(row.archived ?? 0) === 1,
    createdAt: row.created_at ?? null,
    updatedAt: row.updated_at ?? row.created_at ?? null,
  };
}

const ALLOWED_DURATION_DAYS = new Set([14, 30, 90, 180, 300, 365]);

// ---------- Public & Protected Route Dispatcher ----------

export async function handlePublicConfigRoutes(
  request: Request,
  url: URL,
  env: AdminRouteEnv,
  reply: ReplyFn
): Promise<Response | null> {
  // Public published subscription plans ONLY (never leaks unpublished, disabled, or archived plans)
  if (url.pathname === '/api/plans' && request.method === 'GET') {
    const rows = await env.DB.prepare(
      `SELECT id, name, description, duration_days, price_ngn, price_display, currency,
              features_json, benefits_json, limits_json, promo_text, display_order,
              ads_free, advanced_metrics_enabled, market_permissions_json, active, is_published, archived, created_at, updated_at
       FROM subscription_plans
       WHERE active = 1 AND is_published = 1 AND archived = 0
       ORDER BY display_order ASC, duration_days ASC`
    ).all<Record<string, unknown>>();
    return reply({plans: rows.results.map(mapPlanRow)}, 200);
  }

  // Public free-tier permissions & feature catalog (non-sensitive configuration)
  if (url.pathname === '/api/features/config' && request.method === 'GET') {
    const cfgRow = await env.DB.prepare(
      `SELECT config_value_json, updated_at FROM platform_config WHERE config_key = 'free_tier_permissions'`
    )
      .first<{config_value_json: string; updated_at: string | null}>()
      .catch(() => null);
    const freePermissions = normalizePermissionsMap(
      cfgRow ? parseJsonObject(cfgRow.config_value_json) : null,
      DEFAULT_FREE_PERMISSIONS
    );
    return reply(
      {
        freePermissions,
        featureCatalog: PREMIUM_FEATURE_CATALOG,
        updatedAt: cfgRow?.updated_at ?? null,
      },
      200
    );
  }

  // Public non-sensitive advertising placement toggles
  if (url.pathname === '/api/ads/config' && request.method === 'GET') {
    const row = await env.DB.prepare(
      `SELECT ads_enabled, rewarded_unlock_minutes, banner_placement_home,
              banner_placement_matches, banner_placement_analysis,
              banner_placement_standings, rewarded_enabled, updated_at
       FROM ad_config WHERE id = 'default'`
    ).first<Record<string, unknown>>();
    return reply(
      {
        adsEnabled: Number(row?.ads_enabled ?? 1) === 1,
        rewardedEnabled: Number(row?.rewarded_enabled ?? 1) === 1,
        rewardedUnlockMinutes: Number(row?.rewarded_unlock_minutes ?? 30),
        placements: {
          home: Number(row?.banner_placement_home ?? 1) === 1,
          matches: Number(row?.banner_placement_matches ?? 1) === 1,
          analysis: Number(row?.banner_placement_analysis ?? 1) === 1,
          standings: Number(row?.banner_placement_standings ?? 1) === 1,
        },
        updatedAt: row?.updated_at ?? null,
      },
      200
    );
  }

  return null;
}

export async function handleAdminExtendedRoutes(
  request: Request,
  url: URL,
  env: AdminRouteEnv,
  reply: ReplyFn
): Promise<Response | null> {
  // ---------- DEVICE ENROLLMENT & WEBAUTHN AUTH ROUTES ----------

  if (url.pathname === '/api/admin/devices/enroll/challenge' && request.method === 'POST') {
    if (!env.TOKEN_SIGNING_SECRET) {
      return reply({error: 'Server signing secret is not configured.'}, 503);
    }
    const body = (await request.json().catch(() => null)) as {
      enrollmentCode?: string;
      label?: string;
    } | null;
    if (!body) return reply({error: 'Invalid JSON request body.'}, 400);

    const trusted = await requireTrustedAdmin(request, env);
    const enrollScoped = trusted ? null : await verifyEnrollmentScopeToken(request, env);

    if (!trusted && !enrollScoped) {
      return reply({error: 'Authenticate with admin password first before enrolling a device.'}, 401);
    }

    const adminId = trusted ? trusted.adminId : enrollScoped!.adminId;
    const username = trusted ? trusted.username : enrollScoped!.username;
    const label = String(body.label ?? 'My Trusted Device').trim().slice(0, 60) || 'My Trusted Device';

    const origin = resolveTrustedAdminOrigin(request, env);
    if (!origin) {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: adminId,
        actorUsername: username,
        category: 'device-security',
        action: 'device-enroll-challenge',
        result: 'DENIED',
        message: 'Enrollment denied: untrusted request origin.',
      });
      return reply({error: 'Untrusted origin for device registration.'}, 403);
    }

    // First-time / enrollment-scoped registration REQUIRES ADMIN_DEVICE_ENROLLMENT_CODE
    if (!trusted) {
      if (!env.ADMIN_DEVICE_ENROLLMENT_CODE || !env.ADMIN_DEVICE_ENROLLMENT_CODE.trim()) {
        return reply(
          {
            error:
              'ADMIN_DEVICE_ENROLLMENT_CODE is not configured in Cloudflare Worker secrets yet.',
          },
          503
        );
      }
      const codeValid = await verifyServerSecretCode(
        body.enrollmentCode,
        env.ADMIN_DEVICE_ENROLLMENT_CODE
      );
      if (!codeValid) {
        await recordAdminAudit(env.DB, env, {
          actorAdminId: adminId,
          actorUsername: username,
          category: 'device-security',
          action: 'device-enroll-attempt',
          result: 'DENIED',
          message: `Failed device enrollment code attempt for label "${label}".`,
        });
        return reply({error: 'Invalid enrollment code.'}, 403);
      }
    }

    const rpId = resolveRpIdFromOrigin(origin);
    const challenge = generateChallengeBase64Url(32);
    const challengeId = crypto.randomUUID();
    const nowSec = Math.floor(Date.now() / 1000);
    const purpose = trusted ? 'add-device' : 'enroll';

    await env.DB.prepare(
      `INSERT INTO admin_device_challenges (
         id, purpose, challenge_b64url, admin_id, device_label, origin, rp_id, expires_at, used_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, datetime('now'))`
    )
      .bind(challengeId, purpose, challenge, adminId, label, origin, rpId, nowSec + CHALLENGE_TTL_SECONDS)
      .run();

    const existing = await env.DB.prepare(
      `SELECT credential_id FROM admin_devices WHERE admin_id = ? AND status = 'ACTIVE'`
    )
      .bind(adminId)
      .all<{credential_id: string}>();

    return reply(
      {
        challengeId,
        challenge,
        rp: {name: 'GOOD PREDICTOR ADMIN', id: rpId},
        user: {
          id: adminId,
          name: username,
          displayName: `${username} (Admin)`,
        },
        excludeCredentials: existing.results.map((r) => ({type: 'public-key', id: r.credential_id})),
        timeout: 60000,
        attestation: 'none',
        authenticatorSelection: {
          userVerification: 'preferred',
          residentKey: 'preferred',
        },
        pubKeyCredParams: [
          {type: 'public-key', alg: -7},
          {type: 'public-key', alg: -257},
        ],
      },
      200
    );
  }

  if (url.pathname === '/api/admin/devices/enroll/verify' && request.method === 'POST') {
    if (!env.TOKEN_SIGNING_SECRET) {
      return reply({error: 'Server signing secret is not configured.'}, 503);
    }
    const body = (await request.json().catch(() => null)) as {
      challengeId?: string;
      label?: string;
      credential?: WebAuthnRegistrationPayload;
    } | null;
    if (!body?.challengeId || !body?.credential) {
      return reply({error: 'challengeId and WebAuthn credential are required.'}, 400);
    }

    const trusted = await requireTrustedAdmin(request, env);
    const enrollScoped = trusted ? null : await verifyEnrollmentScopeToken(request, env);
    if (!trusted && !enrollScoped) {
      return reply({error: 'Unauthorized.'}, 401);
    }
    const adminId = trusted ? trusted.adminId : enrollScoped!.adminId;
    const username = trusted ? trusted.username : enrollScoped!.username;

    const nowSec = Math.floor(Date.now() / 1000);
    const chRow = await env.DB.prepare(
      `SELECT id, purpose, challenge_b64url, admin_id, device_label, origin, rp_id, expires_at, used_at
       FROM admin_device_challenges WHERE id = ?`
    )
      .bind(body.challengeId)
      .first<{
        id: string;
        purpose: string;
        challenge_b64url: string;
        admin_id: string;
        device_label: string | null;
        origin: string;
        rp_id: string;
        expires_at: number;
        used_at: string | null;
      }>();

    if (
      !chRow ||
      chRow.used_at !== null ||
      chRow.expires_at < nowSec ||
      chRow.admin_id !== adminId ||
      (chRow.purpose !== 'enroll' && chRow.purpose !== 'add-device' && chRow.purpose !== 'recovery')
    ) {
      return reply({error: 'Enrollment challenge is invalid, expired, or already used.'}, 400);
    }

    // Consume challenge immediately to prevent replay
    const consume = await env.DB.prepare(
      `UPDATE admin_device_challenges SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL`
    )
      .bind(chRow.id)
      .run();
    if ((consume.meta?.changes ?? 0) === 0) {
      return reply({error: 'Challenge already consumed.'}, 409);
    }

    const verified = await verifyWebAuthnRegistration(body.credential, {
      challenge: chRow.challenge_b64url,
      expectedOrigin: chRow.origin,
      expectedRpId: chRow.rp_id,
    });
    if (!verified.ok || !verified.value) {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: adminId,
        actorUsername: username,
        category: 'device-security',
        action: 'device-register-failed',
        result: 'DENIED',
        message: verified.error ?? 'WebAuthn registration failed.',
      });
      return reply({error: verified.error ?? 'Device credential verification failed.'}, 400);
    }

    const deviceId = crypto.randomUUID();
    const label =
      String(body.label ?? chRow.device_label ?? 'My Trusted Device').trim().slice(0, 60) ||
      'My Trusted Device';
    const registeredVia =
      chRow.purpose === 'recovery' ? 'recovery' : chRow.purpose === 'add-device' ? 'admin' : 'enrollment-code';

    await env.DB.prepare(
      `INSERT INTO admin_devices (
         id, admin_id, label, credential_id, public_key_spki, algorithm, sign_count,
         transports_json, status, registered_via, registered_at, last_active_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, datetime('now'), datetime('now'))`
    )
      .bind(
        deviceId,
        adminId,
        label,
        verified.value.credentialId,
        verified.value.publicKeySpkiB64,
        verified.value.algorithm,
        verified.value.signCount,
        JSON.stringify(verified.value.transports),
        registeredVia
      )
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: adminId,
      actorUsername: username,
      deviceId,
      category: 'device-security',
      action: 'device-registered',
      targetType: 'admin_device',
      targetId: deviceId,
      newValue: {label, algorithm: verified.value.algorithm, registeredVia},
      result: 'SUCCESS',
      message: `Registered trusted admin device "${label}" via ${registeredVia}.`,
    });

    if (trusted) {
      return reply(
        {
          registered: true,
          device: {id: deviceId, label, status: 'ACTIVE', registeredVia},
        },
        201
      );
    }

    const session = await issueDeviceBoundSession(env.DB, env.TOKEN_SIGNING_SECRET, {
      adminId,
      username,
      deviceId,
    });
    return reply(
      {
        registered: true,
        token: session.token,
        expiresAt: session.expiresAt,
        username,
        device: {id: deviceId, label, status: 'ACTIVE', registeredVia},
      },
      201
    );
  }

  // Device recovery challenge (requires valid password-verified enroll token AND recovery/enrollment secret)
  if (url.pathname === '/api/admin/devices/recovery/challenge' && request.method === 'POST') {
    const enrollScoped = await verifyEnrollmentScopeToken(request, env);
    if (!enrollScoped) {
      return reply({error: 'Verify your admin username and password first.'}, 401);
    }
    const body = (await request.json().catch(() => null)) as {
      recoveryCode?: string;
      label?: string;
    } | null;
    const expectedSecret = env.ADMIN_RECOVERY_CODE?.trim() || env.ADMIN_DEVICE_ENROLLMENT_CODE?.trim();
    if (!expectedSecret) {
      return reply(
        {error: 'Server recovery secret (ADMIN_RECOVERY_CODE or ADMIN_DEVICE_ENROLLMENT_CODE) is not configured.'},
        503
      );
    }
    const valid = await verifyServerSecretCode(body?.recoveryCode, expectedSecret);
    if (!valid) {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: enrollScoped.adminId,
        actorUsername: enrollScoped.username,
        category: 'device-security',
        action: 'device-recovery-attempt',
        result: 'DENIED',
        message: 'Failed device recovery code attempt.',
      });
      return reply({error: 'Invalid recovery / enrollment code.'}, 403);
    }

    const origin = resolveTrustedAdminOrigin(request, env);
    if (!origin) return reply({error: 'Untrusted origin.'}, 403);

    const rpId = resolveRpIdFromOrigin(origin);
    const challenge = generateChallengeBase64Url(32);
    const challengeId = crypto.randomUUID();
    const label = String(body?.label ?? 'Replacement Admin Device').trim().slice(0, 60);
    const nowSec = Math.floor(Date.now() / 1000);

    await env.DB.prepare(
      `INSERT INTO admin_device_challenges (
         id, purpose, challenge_b64url, admin_id, device_label, origin, rp_id, expires_at, used_at, created_at
       ) VALUES (?, 'recovery', ?, ?, ?, ?, ?, ?, NULL, datetime('now'))`
    )
      .bind(challengeId, challenge, enrollScoped.adminId, label, origin, rpId, nowSec + CHALLENGE_TTL_SECONDS)
      .run();

    return reply(
      {
        challengeId,
        challenge,
        rp: {name: 'GOOD PREDICTOR ADMIN', id: rpId},
        user: {id: enrollScoped.adminId, name: enrollScoped.username, displayName: `${enrollScoped.username} (Recovery)`},
        timeout: 60000,
        attestation: 'none',
        pubKeyCredParams: [
          {type: 'public-key', alg: -7},
          {type: 'public-key', alg: -257},
        ],
      },
      200
    );
  }

  // Returning trusted device assertion verification
  if (url.pathname === '/api/admin/devices/auth/verify' && request.method === 'POST') {
    if (!env.TOKEN_SIGNING_SECRET) {
      return reply({error: 'Server signing secret not configured.'}, 503);
    }
    const body = (await request.json().catch(() => null)) as {
      challengeId?: string;
      credential?: WebAuthnAssertionPayload;
    } | null;
    if (!body?.challengeId || !body?.credential?.id) {
      return reply({error: 'challengeId and WebAuthn assertion credential are required.'}, 400);
    }

    const nowSec = Math.floor(Date.now() / 1000);
    const chRow = await env.DB.prepare(
      `SELECT id, purpose, challenge_b64url, admin_id, origin, rp_id, expires_at, used_at
       FROM admin_device_challenges WHERE id = ?`
    )
      .bind(body.challengeId)
      .first<{
        id: string;
        purpose: string;
        challenge_b64url: string;
        admin_id: string;
        origin: string;
        rp_id: string;
        expires_at: number;
        used_at: string | null;
      }>();

    if (!chRow || chRow.purpose !== 'login' || chRow.used_at !== null || chRow.expires_at < nowSec) {
      return reply({error: 'Authentication challenge is invalid or expired.'}, 400);
    }

    const consume = await env.DB.prepare(
      `UPDATE admin_device_challenges SET used_at = datetime('now') WHERE id = ? AND used_at IS NULL`
    )
      .bind(chRow.id)
      .run();
    if ((consume.meta?.changes ?? 0) === 0) {
      return reply({error: 'Challenge already used.'}, 409);
    }

    const device = await env.DB.prepare(
      `SELECT d.id, d.label, d.credential_id, d.public_key_spki, d.algorithm, d.sign_count, d.status,
              a.username
       FROM admin_devices d
       JOIN admin_credentials a ON a.id = d.admin_id
       WHERE d.admin_id = ? AND d.credential_id = ?`
    )
      .bind(chRow.admin_id, body.credential.id)
      .first<{
        id: string;
        label: string;
        credential_id: string;
        public_key_spki: string;
        algorithm: number;
        sign_count: number;
        status: string;
        username: string;
      }>();

    if (!device || device.status !== 'ACTIVE') {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: chRow.admin_id,
        category: 'device-security',
        action: 'device-login-denied',
        result: 'DENIED',
        message: 'Login denied: unregistered or revoked device credential.',
      });
      return reply({error: 'This device is not registered or has been revoked.'}, 403);
    }

    const check = await verifyWebAuthnAssertion(
      body.credential,
      {
        credentialId: device.credential_id,
        publicKeySpkiB64: device.public_key_spki,
        algorithm: device.algorithm,
        signCount: device.sign_count,
      },
      {
        challenge: chRow.challenge_b64url,
        expectedOrigin: chRow.origin,
        expectedRpId: chRow.rp_id,
      }
    );

    if (!check.ok || !check.value) {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: chRow.admin_id,
        actorUsername: device.username,
        deviceId: device.id,
        category: 'device-security',
        action: 'device-login-denied',
        result: 'DENIED',
        message: check.error ?? 'Device signature verification failed.',
      });
      return reply({error: check.error ?? 'Device verification failed.'}, 403);
    }

    await env.DB.prepare(
      `UPDATE admin_devices SET sign_count = ?, last_active_at = datetime('now') WHERE id = ?`
    )
      .bind(check.value.newSignCount, device.id)
      .run();

    const session = await issueDeviceBoundSession(env.DB, env.TOKEN_SIGNING_SECRET, {
      adminId: chRow.admin_id,
      username: device.username,
      deviceId: device.id,
    });

    await recordAdminAudit(env.DB, env, {
      actorAdminId: chRow.admin_id,
      actorUsername: device.username,
      deviceId: device.id,
      category: 'device-security',
      action: 'device-login-success',
      targetType: 'admin_device',
      targetId: device.id,
      result: 'SUCCESS',
      message: `Authenticated on trusted device "${device.label}".`,
    });

    return reply(
      {
        token: session.token,
        username: device.username,
        expiresAt: session.expiresAt,
        device: {id: device.id, label: device.label, status: 'ACTIVE'},
      },
      200
    );
  }

  // Logout (revoke current server-side session immediately)
  if (url.pathname === '/api/admin/logout' && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({ok: true}, 200);
    await env.DB.prepare(
      `UPDATE admin_device_sessions SET revoked_at = datetime('now') WHERE id = ?`
    )
      .bind(admin.sessionId)
      .run();
    return reply({ok: true}, 200);
  }

  // ---------- ALL ROUTES BELOW REQUIRE TRUSTED REGISTERED ADMIN DEVICE ----------

  if (url.pathname === '/api/admin/devices' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const rows = await env.DB.prepare(
      `SELECT id, label, algorithm, sign_count, status, registered_via,
              registered_at, last_active_at, revoked_at, revoked_by, revoke_reason
       FROM admin_devices
       WHERE admin_id = ?
       ORDER BY status ASC, registered_at DESC`
    )
      .bind(admin.adminId)
      .all<Record<string, unknown>>();

    return reply(
      {
        currentDeviceId: admin.deviceId,
        enrollmentCodeConfigured: Boolean(env.ADMIN_DEVICE_ENROLLMENT_CODE?.trim()),
        recoveryCodeConfigured: Boolean(
          env.ADMIN_RECOVERY_CODE?.trim() || env.ADMIN_DEVICE_ENROLLMENT_CODE?.trim()
        ),
        devices: rows.results.map((d) => ({
          ...d,
          isCurrent: d.id === admin.deviceId,
        })),
      },
      200
    );
  }

  const deviceRenameMatch = url.pathname.match(/^\/api\/admin\/devices\/([^/]+)$/);
  if (deviceRenameMatch && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const targetId = deviceRenameMatch[1];
    const body = (await request.json().catch(() => null)) as {label?: string} | null;
    const label = String(body?.label ?? '').trim().slice(0, 60);
    if (!label) return reply({error: 'Device label is required.'}, 400);

    const prev = await env.DB.prepare(
      `SELECT id, label FROM admin_devices WHERE id = ? AND admin_id = ?`
    )
      .bind(targetId, admin.adminId)
      .first<{id: string; label: string}>();
    if (!prev) return reply({error: 'Device not found.'}, 404);

    await env.DB.prepare(`UPDATE admin_devices SET label = ? WHERE id = ?`)
      .bind(label, targetId)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'device-security',
      action: 'device-renamed',
      targetType: 'admin_device',
      targetId,
      previousValue: {label: prev.label},
      newValue: {label},
      result: 'SUCCESS',
      message: `Renamed device "${prev.label}" to "${label}".`,
    });
    return reply({ok: true, id: targetId, label}, 200);
  }

  const deviceRevokeMatch = url.pathname.match(/^\/api\/admin\/devices\/([^/]+)\/revoke$/);
  if (deviceRevokeMatch && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const targetId = deviceRevokeMatch[1];
    const body = (await request.json().catch(() => ({}))) as {reason?: string};
    const reason = String(body.reason ?? 'Revoked by administrator').trim().slice(0, 160);

    const prev = await env.DB.prepare(
      `SELECT id, label, status FROM admin_devices WHERE id = ? AND admin_id = ?`
    )
      .bind(targetId, admin.adminId)
      .first<{id: string; label: string; status: string}>();
    if (!prev) return reply({error: 'Device not found.'}, 404);

    await env.DB.prepare(
      `UPDATE admin_devices
       SET status = 'REVOKED', revoked_at = datetime('now'), revoked_by = ?, revoke_reason = ?
       WHERE id = ?`
    )
      .bind(admin.username, reason, targetId)
      .run();

    // Immediately revoke ALL issued sessions for this device!
    await env.DB.prepare(
      `UPDATE admin_device_sessions SET revoked_at = datetime('now') WHERE device_id = ? AND revoked_at IS NULL`
    )
      .bind(targetId)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'device-security',
      action: 'device-revoked',
      targetType: 'admin_device',
      targetId,
      previousValue: {status: prev.status, label: prev.label},
      newValue: {status: 'REVOKED', reason},
      result: 'SUCCESS',
      message: `Revoked device "${prev.label}" and invalidated all active sessions.`,
    });

    return reply({ok: true, id: targetId, status: 'REVOKED'}, 200);
  }

  // ---------- SSRF-SAFE PROVIDER ADD / REMOVE / TEST ----------

  if (url.pathname === '/api/admin/providers' && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const body = (await request.json().catch(() => null)) as {
      id?: string;
      name?: string;
      adapterKey?: string;
      endpointBase?: string;
      secretName?: string;
      freeTierDailyLimit?: number;
      enabled?: boolean;
    } | null;

    if (!body?.name || !body?.adapterKey || !body?.endpointBase) {
      return reply({error: 'name, adapterKey, and endpointBase are required.'}, 400);
    }
    const urlCheck = validateProviderBaseUrl(body.adapterKey, body.endpointBase);
    if (!urlCheck.ok || !urlCheck.normalized) {
      await recordAdminAudit(env.DB, env, {
        actorAdminId: admin.adminId,
        actorUsername: admin.username,
        deviceId: admin.deviceId,
        category: 'providers',
        action: 'provider-add-rejected',
        result: 'DENIED',
        message: urlCheck.error ?? 'Blocked invalid provider URL.',
      });
      return reply({error: urlCheck.error ?? 'Invalid provider configuration.'}, 400);
    }

    const secretName = String(body.secretName ?? '').trim().toUpperCase();
    if (!SECRET_ENV_NAMES.has(secretName)) {
      return reply(
        {error: `Secret name must be an approved Cloudflare Worker secret: ${Array.from(SECRET_ENV_NAMES).join(', ')}.`},
        400
      );
    }

    const rawId = String(body.id ?? body.adapterKey)
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    if (!rawId) {
      return reply({error: 'Provider id must contain alphanumeric characters.'}, 400);
    }
    const dailyLimit = Math.max(1, Math.min(100_000, Math.trunc(Number(body.freeTierDailyLimit ?? 100))));
    const enabled = body.enabled ? 1 : 0;

    await env.DB.prepare(
      `INSERT INTO data_providers (
         id, name, endpoint_base, free_tier_daily_limit, enabled, last_sync_at, last_status,
         adapter_key, secret_name, is_custom, removed_at
       ) VALUES (?, ?, ?, ?, ?, NULL, 'configured', ?, ?, 1, NULL)
       ON CONFLICT(id) DO UPDATE SET
         name = excluded.name,
         endpoint_base = excluded.endpoint_base,
         free_tier_daily_limit = excluded.free_tier_daily_limit,
         enabled = excluded.enabled,
         adapter_key = excluded.adapter_key,
         secret_name = excluded.secret_name,
         removed_at = NULL`
    )
      .bind(rawId, body.name.trim().slice(0, 80), urlCheck.normalized, dailyLimit, enabled, body.adapterKey, secretName)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'providers',
      action: 'provider-saved',
      targetType: 'data_provider',
      targetId: rawId,
      newValue: {name: body.name.trim(), adapterKey: body.adapterKey, secretName, dailyLimit, enabled: enabled === 1},
      result: 'SUCCESS',
      message: `Saved API provider "${body.name.trim()}" (${rawId}).`,
    });

    return reply({ok: true, id: rawId, adapterKey: body.adapterKey, endpointBase: urlCheck.normalized, secretName}, 201);
  }

  const providerDeleteMatch = url.pathname.match(/^\/api\/admin\/providers\/([^/]+)$/);
  if (providerDeleteMatch && request.method === 'DELETE') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const providerId = providerDeleteMatch[1];

    // Soft-remove ONLY — never delete historical fixtures, predictions, or odds snapshots!
    const existing = await env.DB.prepare(`SELECT id, name FROM data_providers WHERE id = ?`)
      .bind(providerId)
      .first<{id: string; name: string}>();
    if (!existing) return reply({error: 'Provider not found.'}, 404);

    await env.DB.prepare(
      `UPDATE data_providers SET enabled = 0, removed_at = datetime('now'), last_status = 'removed-by-admin' WHERE id = ?`
    )
      .bind(providerId)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'providers',
      action: 'provider-removed',
      targetType: 'data_provider',
      targetId: providerId,
      previousValue: existing,
      newValue: {enabled: false, removed: true},
      result: 'SUCCESS',
      message: `Disabled & removed provider "${existing.name}" (historical data preserved).`,
    });

    return reply({ok: true, id: providerId, removed: true, historyPreserved: true}, 200);
  }

  const providerTestMatch = url.pathname.match(/^\/api\/admin\/providers\/([^/]+)\/test$/);
  if (providerTestMatch && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    await ensureProviderRows(env.DB);
    const providerId = providerTestMatch[1];

    const row = await env.DB.prepare(
      `SELECT id, adapter_key, secret_name FROM data_providers WHERE id = ?`
    )
      .bind(providerId)
      .first<{id: string; adapter_key: string | null; secret_name: string | null}>();
    if (!row) return reply({error: 'Provider not found.'}, 404);

    const adapterKey = row.adapter_key || row.id;
    const result =
      adapterKey === THE_ODDS_API_PROVIDER_ID
        ? await theOddsApiCheckStatus(env.THE_ODDS_API_KEY)
        : adapterKey === API_FOOTBALL_PROVIDER_ID
          ? await apiFootballCheckStatus(env.DATA_PROVIDER_API_KEY)
          : {ok: false, statusCode: null, errorMessage: `Unsupported adapter '${adapterKey}'.`};

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'providers',
      action: 'provider-connectivity-test',
      targetType: 'data_provider',
      targetId: providerId,
      result: result.ok ? 'SUCCESS' : 'ERROR',
      message: result.ok
        ? `Connectivity test passed for ${providerId}.`
        : `Connectivity test failed for ${providerId}: ${result.errorMessage ?? 'error'}`,
    });

    return reply({providerId, adapterKey, ...result}, result.ok ? 200 : 502);
  }

  if (url.pathname === '/api/admin/providers/the-odds-api/sports' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const rows = await env.DB.prepare(
      `SELECT sport_key, sport_group, title, description, active, has_outrights,
              enabled, public_visible, is_football, available_bookmakers_json,
              last_odds_sync_at, discovered_at
       FROM provider_sports_catalog
       WHERE provider_id = ?
       ORDER BY is_football DESC, active DESC, title ASC`
    )
      .bind(THE_ODDS_API_PROVIDER_ID)
      .all<Record<string, unknown>>();
    const sports = rows.results.map((r) => ({
      ...r,
      active: Number(r.active ?? 0) === 1,
      has_outrights: Number(r.has_outrights ?? 0) === 1,
      enabled: Number(r.enabled ?? 1) === 1,
      public_visible: Number(r.public_visible ?? 0) === 1,
      is_football: Number(r.is_football ?? 0) === 1,
      available_bookmakers: parseJsonArray(r.available_bookmakers_json as string | null),
    }));
    const summary = {
      total: sports.length,
      active: sports.filter((s) => s.active).length,
      outOfSeason: sports.filter((s) => !s.active).length,
      football: sports.filter((s) => s.is_football).length,
      enabled: sports.filter((s) => s.enabled).length,
    };
    return reply({sports, summary}, 200);
  }

  const sportToggleMatch = url.pathname.match(/^\/api\/admin\/providers\/the-odds-api\/sports\/([^/]+)$/);
  if (sportToggleMatch && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const sportKey = decodeURIComponent(sportToggleMatch[1]).trim();
    if (!/^[a-z0-9_.-]+$/i.test(sportKey)) {
      return reply({error: 'Invalid sport key.'}, 400);
    }
    const existing = await env.DB.prepare(
      `SELECT sport_key, title, enabled, public_visible FROM provider_sports_catalog
       WHERE provider_id = ? AND sport_key = ?`
    )
      .bind(THE_ODDS_API_PROVIDER_ID, sportKey)
      .first<{sport_key: string; title: string; enabled: number; public_visible: number}>();
    if (!existing) return reply({error: 'Sport not found in catalogue.'}, 404);

    const body = (await request.json().catch(() => ({}))) as {
      enabled?: boolean;
      publicVisible?: boolean;
    };
    const nextEnabled =
      typeof body.enabled === 'boolean' ? (body.enabled ? 1 : 0) : existing.enabled;
    const nextPublic =
      typeof body.publicVisible === 'boolean'
        ? body.publicVisible
          ? 1
          : 0
        : existing.public_visible;

    await env.DB.prepare(
      `UPDATE provider_sports_catalog
       SET enabled = ?, public_visible = ?
       WHERE provider_id = ? AND sport_key = ?`
    )
      .bind(nextEnabled, nextPublic, THE_ODDS_API_PROVIDER_ID, sportKey)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'providers',
      action: 'sport-visibility-updated',
      targetType: 'sport',
      targetId: sportKey,
      previousValue: {enabled: existing.enabled === 1, publicVisible: existing.public_visible === 1},
      newValue: {enabled: nextEnabled === 1, publicVisible: nextPublic === 1},
      result: 'SUCCESS',
      message: `Updated ${existing.title} (${sportKey}): enabled=${nextEnabled === 1}, public=${nextPublic === 1}.`,
    });

    return reply(
      {ok: true, sportKey, enabled: nextEnabled === 1, publicVisible: nextPublic === 1},
      200
    );
  }

  if (url.pathname === '/api/admin/providers/the-odds-api/bookmakers' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const bkRows = await env.DB.prepare(
      `SELECT bookmaker_key, title, region, enabled, available, markets_json, last_seen_at
       FROM provider_bookmakers_catalog
       WHERE provider_id = ?
       ORDER BY available DESC, title ASC`
    )
      .bind(THE_ODDS_API_PROVIDER_ID)
      .all<Record<string, unknown>>()
      .catch(() => ({results: [] as Array<Record<string, unknown>>}));
    const settingsRow = await env.DB.prepare(
      `SELECT config_value_json, updated_at FROM platform_config WHERE config_key = 'the_odds_api_settings'`
    )
      .first<{config_value_json: string; updated_at: string | null}>()
      .catch(() => null);
    const settings = settingsRow
      ? parseJsonObject(settingsRow.config_value_json)
      : {selectedRegions: ['eu', 'uk'], selectedBookmakers: [], selectedMarkets: ['h2h', 'totals', 'spreads'], autoRefreshHours: 24};
    return reply(
      {
        bookmakers: bkRows.results.map((r) => ({
          bookmakerKey: String(r.bookmaker_key),
          title: String(r.title),
          region: String(r.region),
          enabled: Number(r.enabled ?? 1) === 1,
          available: Number(r.available ?? 1) === 1,
          markets: parseJsonArray(r.markets_json as string | null),
          lastSeenAt: r.last_seen_at ?? null,
        })),
        availableRegions: ODDS_API_REGIONS,
        settings,
      },
      200
    );
  }

  if (url.pathname === '/api/admin/providers/the-odds-api/bookmakers' && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const body = (await request.json().catch(() => ({}))) as {
      selectedRegions?: string[] | string;
      selectedBookmakers?: string[];
      selectedMarkets?: string[];
      autoRefreshHours?: number;
      toggleBookmaker?: {bookmakerKey: string; region: string; enabled: boolean};
    };

    if (body.toggleBookmaker?.bookmakerKey) {
      await env.DB.prepare(
        `UPDATE provider_bookmakers_catalog
         SET enabled = ?
         WHERE provider_id = ? AND bookmaker_key = ? AND region = ?`
      )
        .bind(
          body.toggleBookmaker.enabled ? 1 : 0,
          THE_ODDS_API_PROVIDER_ID,
          String(body.toggleBookmaker.bookmakerKey).trim(),
          String(body.toggleBookmaker.region || 'eu,uk').trim()
        )
        .run();
    }

    const currentRow = await env.DB.prepare(
      `SELECT config_value_json FROM platform_config WHERE config_key = 'the_odds_api_settings'`
    )
      .first<{config_value_json: string}>()
      .catch(() => null);
    const current = currentRow ? parseJsonObject(currentRow.config_value_json) : {};
    const nextRegions =
      body.selectedRegions !== undefined
        ? sanitizeOddsApiRegions(body.selectedRegions).split(',')
        : Array.isArray(current.selectedRegions)
          ? current.selectedRegions
          : ['eu', 'uk'];
    const nextBookmakers = Array.isArray(body.selectedBookmakers)
      ? body.selectedBookmakers.map((b) => String(b).trim().toLowerCase()).filter((b) => /^[a-z0-9_-]+$/.test(b))
      : Array.isArray(current.selectedBookmakers)
        ? current.selectedBookmakers
        : [];
    const allowedMarkets = new Set(['h2h', 'totals', 'spreads', 'outrights', 'btts', 'draw_no_bet']);
    const nextMarkets = Array.isArray(body.selectedMarkets)
      ? body.selectedMarkets.map((m) => String(m).trim().toLowerCase()).filter((m) => allowedMarkets.has(m))
      : Array.isArray(current.selectedMarkets)
        ? current.selectedMarkets
        : ['h2h', 'totals', 'spreads'];
    const nextHours =
      typeof body.autoRefreshHours === 'number' && Number.isFinite(body.autoRefreshHours)
        ? Math.max(1, Math.min(168, Math.round(body.autoRefreshHours)))
        : Number(current.autoRefreshHours ?? 24);

    const nextSettings = {
      selectedRegions: nextRegions,
      selectedBookmakers: nextBookmakers,
      selectedMarkets: nextMarkets.length > 0 ? nextMarkets : ['h2h', 'totals', 'spreads'],
      autoRefreshHours: nextHours,
    };

    await env.DB.prepare(
      `INSERT INTO platform_config (config_key, config_value_json, updated_by, updated_at)
       VALUES ('the_odds_api_settings', ?, ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET
         config_value_json = excluded.config_value_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(nextSettings), admin.username)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'providers',
      action: 'odds-settings-updated',
      targetType: 'provider',
      targetId: THE_ODDS_API_PROVIDER_ID,
      previousValue: current,
      newValue: nextSettings,
      result: 'SUCCESS',
      message: `Updated The Odds API regions (${nextRegions.join(',')}) and bookmaker selection.`,
    });

    return reply({ok: true, settings: nextSettings}, 200);
  }

  // ---------- FREE-TIER CONFIGURABLE FEATURE PERMISSIONS ----------

  if (url.pathname === '/api/admin/permissions/free' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const row = await env.DB.prepare(
      `SELECT config_value_json, updated_by, updated_at FROM platform_config WHERE config_key = 'free_tier_permissions'`
    )
      .first<{config_value_json: string; updated_by: string | null; updated_at: string | null}>()
      .catch(() => null);
    return reply(
      {
        permissions: normalizePermissionsMap(
          row ? parseJsonObject(row.config_value_json) : null,
          DEFAULT_FREE_PERMISSIONS
        ),
        featureCatalog: PREMIUM_FEATURE_CATALOG,
        updatedBy: row?.updated_by ?? null,
        updatedAt: row?.updated_at ?? null,
      },
      200
    );
  }

  if (url.pathname === '/api/admin/permissions/free' && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const body = (await request.json().catch(() => ({}))) as {permissions?: Record<string, boolean>};
    const nextPermissions = normalizePermissionsMap(body.permissions, DEFAULT_FREE_PERMISSIONS);
    await env.DB.prepare(
      `INSERT INTO platform_config (config_key, config_value_json, updated_by, updated_at)
       VALUES ('free_tier_permissions', ?, ?, datetime('now'))
       ON CONFLICT(config_key) DO UPDATE SET
         config_value_json = excluded.config_value_json,
         updated_by = excluded.updated_by,
         updated_at = excluded.updated_at`
    )
      .bind(JSON.stringify(nextPermissions), admin.username)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'subscriptions',
      action: 'free-permissions-updated',
      targetType: 'platform_config',
      targetId: 'free_tier_permissions',
      newValue: nextPermissions,
      result: 'SUCCESS',
      message: 'Updated free-tier feature and market access permissions.',
    });
    return reply({ok: true, permissions: nextPermissions}, 200);
  }

  // ---------- ADMIN-ONLY CONTROLLED MODEL RECALIBRATION & ROLLBACK ----------
  // Uses strictly local D1 data (0 external API requests). Requires explicit admin approval.

  if (url.pathname === '/api/admin/model/status' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const versionsRes = await env.DB.prepare(
      `SELECT * FROM model_versions ORDER BY created_at DESC LIMIT 30`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({results: [] as Array<Record<string, unknown>>}));

    const runsRes = await env.DB.prepare(
      `SELECT * FROM model_calibration_runs ORDER BY created_at DESC LIMIT 20`
    )
      .all<Record<string, unknown>>()
      .catch(() => ({results: [] as Array<Record<string, unknown>>}));

    const finishedRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM fixtures WHERE status = 'FINISHED' AND home_score IS NOT NULL AND away_score IS NOT NULL`
    ).first<{cnt: number}>();
    const evaluatedRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM predictions p JOIN fixtures f ON f.id = p.fixture_id WHERE f.status = 'FINISHED' AND f.home_score IS NOT NULL AND f.away_score IS NOT NULL`
    ).first<{cnt: number}>();
    const oddsRow = await env.DB.prepare(`SELECT COUNT(*) AS cnt FROM provider_odds_snapshots`)
      .first<{cnt: number}>()
      .catch(() => ({cnt: 0}));

    const mapVersion = (v: Record<string, unknown>) => ({
      id: String(v.id),
      versionLabel: String(v.version_label),
      status: String(v.status),
      parentVersionId: v.parent_version_id ?? null,
      parameters: {
        homeAdvantageElo: Number(v.home_advantage_elo ?? 65),
        dixonColesRho: Number(v.dixon_coles_rho ?? -0.06),
        eloBlendWeight: Number(v.elo_blend_weight ?? 0.25),
        halfTimeShare: Number(v.half_time_share ?? 0.45),
        min1x2Prob: Number(v.min_1x2_prob ?? 0.45),
        minDoubleChanceProb: Number(v.min_double_chance_prob ?? 0.68),
        minBttsProb: Number(v.min_btts_prob ?? 0.56),
      },
      samplesEvaluated: Number(v.samples_evaluated ?? 0),
      accuracy: v.accuracy !== null ? Number(v.accuracy) : null,
      brierScore: v.brier_score !== null ? Number(v.brier_score) : null,
      logLoss: v.log_loss !== null ? Number(v.log_loss) : null,
      eceGap: v.ece_gap !== null ? Number(v.ece_gap) : null,
      improvesPerformance: Number(v.improves_performance ?? 0) === 1,
      comparison: parseJsonObject(v.comparison_json as string | null),
      initiatedBy: v.initiated_by ?? null,
      approvedBy: v.approved_by ?? null,
      notes: v.notes ?? null,
      createdAt: v.created_at ?? null,
      approvedAt: v.approved_at ?? null,
    });

    const versions = versionsRes.results.map(mapVersion);
    const activeVersion = versions.find((v) => v.status === 'ACTIVE') ?? null;

    return reply(
      {
        activeVersion,
        versions,
        runs: runsRes.results.map((r) => ({
          id: String(r.id),
          baseVersionId: String(r.base_version_id),
          proposedVersionId: r.proposed_version_id ? String(r.proposed_version_id) : null,
          status: String(r.status),
          datasetTotalFinished: Number(r.dataset_total_finished ?? 0),
          datasetValidEvaluated: Number(r.dataset_valid_evaluated ?? 0),
          datasetExcludedInvalid: Number(r.dataset_excluded_invalid ?? 0),
          trainSampleCount: Number(r.train_sample_count ?? 0),
          validationSampleCount: Number(r.validation_sample_count ?? 0),
          missingDataSummary: r.missing_data_summary ? String(r.missing_data_summary) : '',
          currentMetrics: parseJsonObject(r.current_metrics_json as string | null),
          proposedMetrics: r.proposed_metrics_json ? parseJsonObject(r.proposed_metrics_json as string) : null,
          perCompetition: parseJsonArray(r.per_competition_json as string | null),
          perMarket: parseJsonArray(r.per_market_json as string | null),
          findings: parseJsonArray(r.findings_json as string | null),
          externalApiCalls: Number(r.external_api_calls ?? 0),
          initiatedBy: String(r.initiated_by ?? 'admin'),
          decidedBy: r.decided_by ? String(r.decided_by) : null,
          decisionNote: r.decision_note ? String(r.decision_note) : null,
          createdAt: String(r.created_at ?? ''),
          decidedAt: r.decided_at ? String(r.decided_at) : null,
        })),
        datasetSummary: {
          finishedFixtures: finishedRow?.cnt ?? 0,
          matchedPredictions: evaluatedRow?.cnt ?? 0,
          storedOddsSnapshots: oddsRow?.cnt ?? 0,
          externalApiCallsUsed: 0,
        },
      },
      200
    );
  }

  if (url.pathname === '/api/admin/model/recalibrate' && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const activeRow = await env.DB.prepare(
      `SELECT * FROM model_versions WHERE status = 'ACTIVE' ORDER BY approved_at DESC, created_at DESC LIMIT 1`
    ).first<Record<string, unknown>>();

    const baseVersionId = activeRow ? String(activeRow.id) : 'model-v1-baseline';
    const currentParameters: CalibrationParameters = {
      homeAdvantageElo: Number(activeRow?.home_advantage_elo ?? 65),
      dixonColesRho: Number(activeRow?.dixon_coles_rho ?? -0.06),
      eloBlendWeight: Number(activeRow?.elo_blend_weight ?? 0.25),
      halfTimeShare: Number(activeRow?.half_time_share ?? 0.45),
      min1x2Prob: Number(activeRow?.min_1x2_prob ?? 0.45),
      minDoubleChanceProb: Number(activeRow?.min_double_chance_prob ?? 0.68),
      minBttsProb: Number(activeRow?.min_btts_prob ?? 0.56),
    };

    const rawFinishedRes = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM fixtures WHERE status = 'FINISHED' AND home_score IS NOT NULL AND away_score IS NOT NULL`
    ).first<{cnt: number}>();

    // Load strictly local historical D1 data (0 external API requests!)
    const histRows = await env.DB.prepare(
      `SELECT f.id AS fixture_id, f.competition_id, c.name AS competition_name, f.kickoff_utc,
              f.home_score, f.away_score, f.market_odds_home, f.market_odds_draw, f.market_odds_away,
              p.lambda_home, p.lambda_away, p.elo_home, p.elo_away,
              p.prob_home, p.prob_draw, p.prob_away, p.prob_over_25, p.prob_btts_yes
       FROM fixtures f
       JOIN competitions c ON c.id = f.competition_id
       JOIN predictions p ON p.fixture_id = f.id
       WHERE f.status = 'FINISHED' AND f.home_score IS NOT NULL AND f.away_score IS NOT NULL
       ORDER BY f.kickoff_utc ASC
       LIMIT 1000`
    ).all<Record<string, unknown>>();

    const records: CalibrationMatchRecord[] = histRows.results.map((r) => ({
      fixtureId: String(r.fixture_id),
      competitionId: String(r.competition_id),
      competitionName: String(r.competition_name),
      kickoffUtc: String(r.kickoff_utc),
      homeScore: Number(r.home_score),
      awayScore: Number(r.away_score),
      lambdaHome: Number(r.lambda_home),
      lambdaAway: Number(r.lambda_away),
      eloHome: Number(r.elo_home),
      eloAway: Number(r.elo_away),
      probHome: Number(r.prob_home),
      probDraw: Number(r.prob_draw),
      probAway: Number(r.prob_away),
      probOver25: r.prob_over_25 !== null ? Number(r.prob_over_25) : null,
      probBttsYes: r.prob_btts_yes !== null ? Number(r.prob_btts_yes) : null,
      marketOddsHome: r.market_odds_home !== null ? Number(r.market_odds_home) : null,
      marketOddsDraw: r.market_odds_draw !== null ? Number(r.market_odds_draw) : null,
      marketOddsAway: r.market_odds_away !== null ? Number(r.market_odds_away) : null,
    }));

    const result = runDeterministicCalibration({
      rawFinishedCount: rawFinishedRes?.cnt ?? 0,
      records,
      currentParameters,
    });

    const runId = `cal-${crypto.randomUUID().slice(0, 12)}`;
    let proposedVersionId: string | null = null;
    if (result.status === 'PROPOSED_READY' && result.proposedParameters && result.proposedMetrics) {
      proposedVersionId = `model-${crypto.randomUUID().slice(0, 8)}`;
      const versionLabel = `v${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${proposedVersionId.slice(-4)}`;
      await env.DB.prepare(
        `INSERT INTO model_versions (
           id, version_label, status, parent_version_id,
           home_advantage_elo, dixon_coles_rho, elo_blend_weight, half_time_share,
           min_1x2_prob, min_double_chance_prob, min_btts_prob,
           samples_evaluated, accuracy, brier_score, log_loss, ece_gap,
           improves_performance, comparison_json, report_json,
           initiated_by, notes, created_at
         ) VALUES (?, ?, 'PROPOSED', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, datetime('now'))`
      )
        .bind(
          proposedVersionId,
          versionLabel,
          baseVersionId,
          result.proposedParameters.homeAdvantageElo,
          result.proposedParameters.dixonColesRho,
          result.proposedParameters.eloBlendWeight,
          result.proposedParameters.halfTimeShare,
          result.proposedParameters.min1x2Prob,
          result.proposedParameters.minDoubleChanceProb,
          result.proposedParameters.minBttsProb,
          result.datasetValidEvaluated,
          result.proposedMetrics.accuracy,
          result.proposedMetrics.brierScore,
          result.proposedMetrics.logLoss,
          result.proposedMetrics.eceGap,
          JSON.stringify({current: result.currentMetrics, proposed: result.proposedMetrics}),
          JSON.stringify(result),
          admin.username,
          'Pending explicit administrator approval. Production predictions unchanged.'
        )
        .run();
    }

    await env.DB.prepare(
      `INSERT INTO model_calibration_runs (
         id, base_version_id, proposed_version_id, status,
         dataset_total_finished, dataset_valid_evaluated, dataset_excluded_invalid,
         train_sample_count, validation_sample_count, missing_data_summary,
         current_metrics_json, proposed_metrics_json, per_competition_json,
         per_market_json, findings_json, external_api_calls,
         initiated_by, device_id, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, datetime('now'))`
    )
      .bind(
        runId,
        baseVersionId,
        proposedVersionId,
        result.status,
        result.datasetTotalFinished,
        result.datasetValidEvaluated,
        result.datasetExcludedInvalid,
        result.trainSampleCount,
        result.validationSampleCount,
        result.missingDataSummary,
        JSON.stringify(result.currentMetrics),
        result.proposedMetrics ? JSON.stringify(result.proposedMetrics) : null,
        JSON.stringify(result.perCompetition),
        JSON.stringify(result.perMarket),
        JSON.stringify(result.findings),
        admin.username,
        admin.deviceId
      )
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'model-calibration',
      action: 'recalibration-run',
      targetType: 'model_calibration_run',
      targetId: runId,
      newValue: {status: result.status, proposedVersionId, externalApiCalls: 0, evaluated: result.datasetValidEvaluated},
      result: 'SUCCESS',
      message: `Model recalibration completed (${result.status}, ${result.datasetValidEvaluated} matches evaluated, 0 external API calls).`,
    });

    return reply({runId, proposedVersionId, ...result}, 200);
  }

  const versionActionMatch = url.pathname.match(/^\/api\/admin\/model\/versions\/([^/]+)\/(approve|reject|rollback)$/);
  if (versionActionMatch && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const versionId = decodeURIComponent(versionActionMatch[1]);
    const verb = versionActionMatch[2];
    const body = (await request.json().catch(() => ({}))) as {note?: string};
    const note = typeof body.note === 'string' ? body.note.trim().slice(0, 300) : '';

    const target = await env.DB.prepare(`SELECT * FROM model_versions WHERE id = ?`)
      .bind(versionId)
      .first<Record<string, unknown>>();
    if (!target) return reply({error: 'Model version not found.'}, 404);

    if (verb === 'approve') {
      if (target.status !== 'PROPOSED') {
        return reply({error: 'Only PROPOSED model versions can be approved.'}, 400);
      }
      await env.DB.prepare(
        `UPDATE model_versions SET status = 'ARCHIVED' WHERE status = 'ACTIVE'`
      ).run();
      await env.DB.prepare(
        `UPDATE model_versions SET status = 'ACTIVE', approved_by = ?, approved_at = datetime('now'), notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`
      )
        .bind(admin.username, note, versionId)
        .run();
      await env.DB.prepare(
        `UPDATE model_calibration_runs SET status = 'APPROVED', decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE proposed_version_id = ?`
      )
        .bind(admin.username, note || 'Approved by administrator.', versionId)
        .run();
      await recordAdminAudit(env.DB, env, {
        actorAdminId: admin.adminId,
        actorUsername: admin.username,
        deviceId: admin.deviceId,
        category: 'model-calibration',
        action: 'model-version-approved',
        targetType: 'model_version',
        targetId: versionId,
        newValue: {versionLabel: target.version_label, status: 'ACTIVE'},
        result: 'SUCCESS',
        message: `Approved and activated model version ${target.version_label}. Previous version archived for rollback.`,
      });
      return reply({ok: true, id: versionId, status: 'ACTIVE'}, 200);
    }

    if (verb === 'reject') {
      if (target.status !== 'PROPOSED') {
        return reply({error: 'Only PROPOSED model versions can be rejected.'}, 400);
      }
      await env.DB.prepare(
        `UPDATE model_versions SET status = 'REJECTED', approved_by = ?, approved_at = datetime('now'), notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`
      )
        .bind(admin.username, note, versionId)
        .run();
      await env.DB.prepare(
        `UPDATE model_calibration_runs SET status = 'REJECTED', decided_by = ?, decision_note = ?, decided_at = datetime('now') WHERE proposed_version_id = ?`
      )
        .bind(admin.username, note || 'Rejected by administrator.', versionId)
        .run();
      await recordAdminAudit(env.DB, env, {
        actorAdminId: admin.adminId,
        actorUsername: admin.username,
        deviceId: admin.deviceId,
        category: 'model-calibration',
        action: 'model-version-rejected',
        targetType: 'model_version',
        targetId: versionId,
        result: 'SUCCESS',
        message: `Rejected proposed model version ${target.version_label}.`,
      });
      return reply({ok: true, id: versionId, status: 'REJECTED'}, 200);
    }

    // Rollback
    if (target.status === 'ACTIVE' || target.status === 'REJECTED' || target.status === 'PROPOSED') {
      return reply({error: 'Can only roll back to an ARCHIVED or previously ROLLED_BACK approved version.'}, 400);
    }
    await env.DB.prepare(
      `UPDATE model_versions SET status = 'ROLLED_BACK' WHERE status = 'ACTIVE'`
    ).run();
    await env.DB.prepare(
      `UPDATE model_versions SET status = 'ACTIVE', approved_by = ?, approved_at = datetime('now'), notes = COALESCE(NULLIF(?, ''), notes) WHERE id = ?`
    )
      .bind(admin.username, note || 'Restored via administrator rollback.', versionId)
      .run();
    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'model-calibration',
      action: 'model-version-rollback',
      targetType: 'model_version',
      targetId: versionId,
      newValue: {versionLabel: target.version_label, status: 'ACTIVE'},
      result: 'SUCCESS',
      message: `Rolled back active model to ${target.version_label}.`,
    });
    return reply({ok: true, id: versionId, status: 'ACTIVE'}, 200);
  }

  const exportRunMatch = url.pathname.match(/^\/api\/admin\/model\/calibration-runs\/([^/]+)\/export$/);
  if (exportRunMatch && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const runId = decodeURIComponent(exportRunMatch[1]);
    const row = await env.DB.prepare(`SELECT * FROM model_calibration_runs WHERE id = ?`)
      .bind(runId)
      .first<Record<string, unknown>>();
    if (!row) return reply({error: 'Calibration run not found.'}, 404);
    const payload = {
      id: row.id,
      baseVersionId: row.base_version_id,
      proposedVersionId: row.proposed_version_id,
      status: row.status,
      datasetTotalFinished: row.dataset_total_finished,
      datasetValidEvaluated: row.dataset_valid_evaluated,
      datasetExcludedInvalid: row.dataset_excluded_invalid,
      trainSampleCount: row.train_sample_count,
      validationSampleCount: row.validation_sample_count,
      missingDataSummary: row.missing_data_summary,
      currentMetrics: parseJsonObject(row.current_metrics_json as string | null),
      proposedMetrics: row.proposed_metrics_json ? parseJsonObject(row.proposed_metrics_json as string) : null,
      perCompetition: parseJsonArray(row.per_competition_json as string | null),
      perMarket: parseJsonArray(row.per_market_json as string | null),
      findings: parseJsonArray(row.findings_json as string | null),
      externalApiCalls: 0,
      initiatedBy: row.initiated_by,
      decidedBy: row.decided_by,
      createdAt: row.created_at,
      decidedAt: row.decided_at,
    };
    return reply(payload, 200, {
      'content-disposition': `attachment; filename="calibration-report-${runId}.json"`,
    });
  }

  // ---------- SUBSCRIPTION PLANS MANAGEMENT (2w, 1m, 6m, 1y + SELECTIVE PUBLISH) ----------

  if (url.pathname === '/api/admin/plans' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const rows = await env.DB.prepare(
      `SELECT * FROM subscription_plans ORDER BY archived ASC, display_order ASC, duration_days ASC`
    ).all<Record<string, unknown>>();
    return reply({plans: rows.results.map(mapPlanRow), allowedDurations: Array.from(ALLOWED_DURATION_DAYS).sort((a, b) => a - b)}, 200);
  }

  if (url.pathname === '/api/admin/plans' && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (!body) return reply({error: 'Invalid JSON request body.'}, 400);

    const name = String(body.name ?? '').trim().slice(0, 80);
    const durationDays = Math.trunc(Number(body.durationDays ?? 30));
    const priceNgn = Math.max(0, Math.trunc(Number(body.priceNgn ?? 0)));
    if (!name) return reply({error: 'Plan name is required.'}, 400);
    if (!ALLOWED_DURATION_DAYS.has(durationDays)) {
      return reply({error: 'Duration must be one of: 14 (2 weeks), 30 (1 month), 90 (3 months), 180 (6 months), 300 (season), or 365 (1 year) days.'}, 400);
    }

    const id = `plan-${crypto.randomUUID().slice(0, 8)}`;
    const description = String(body.description ?? '').trim().slice(0, 300);
    const currency = String(body.currency ?? 'NGN').trim().toUpperCase().slice(0, 6) || 'NGN';
    const priceDisplay =
      typeof body.priceDisplay === 'string' && body.priceDisplay.trim()
        ? body.priceDisplay.trim().slice(0, 32)
        : currency === 'NGN'
          ? `₦${priceNgn.toLocaleString('en-US')}`
          : `${currency} ${priceNgn.toLocaleString('en-US')}`;
    const features = Array.isArray(body.features)
      ? body.features.map((f) => String(f).trim()).filter(Boolean).slice(0, 12)
      : [];
    const benefits = Array.isArray(body.benefits)
      ? body.benefits.map((b) => String(b).trim()).filter(Boolean).slice(0, 12)
      : [];
    const limits =
      body.limits && typeof body.limits === 'object' && !Array.isArray(body.limits)
        ? body.limits
        : {};
    const promoText =
      typeof body.promoText === 'string' && body.promoText.trim()
        ? body.promoText.trim().slice(0, 120)
        : null;
    const displayOrder = Math.max(0, Math.min(9999, Math.trunc(Number(body.displayOrder ?? 50))));
    const adsFree = body.adsFree === false ? 0 : 1;
    const advancedMetrics = body.advancedMetricsEnabled === false ? 0 : 1;
    const active = body.active === false ? 0 : 1;
    const isPublished = active === 1 && body.isPublished === true ? 1 : 0;

    const marketPermissions = normalizePermissionsMap(
      body.marketPermissions,
      advancedMetrics === 1 ? DEFAULT_PAID_PERMISSIONS : DEFAULT_FREE_PERMISSIONS
    );

    await env.DB.prepare(
      `INSERT INTO subscription_plans (
         id, name, description, duration_days, price_ngn, price_display, currency,
         features_json, benefits_json, limits_json, promo_text, display_order,
         ads_free, advanced_metrics_enabled, market_permissions_json, active, is_published, archived, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, datetime('now'), datetime('now'))`
    )
      .bind(
        id,
        name,
        description,
        durationDays,
        priceNgn,
        priceDisplay,
        currency,
        JSON.stringify(features),
        JSON.stringify(benefits),
        JSON.stringify(limits),
        promoText,
        displayOrder,
        adsFree,
        advancedMetrics,
        JSON.stringify(marketPermissions),
        active,
        isPublished
      )
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'subscriptions',
      action: 'plan-created',
      targetType: 'subscription_plan',
      targetId: id,
      newValue: {name, durationDays, priceNgn, active: active === 1, isPublished: isPublished === 1},
      result: 'SUCCESS',
      message: `Created subscription plan "${name}" (${durationDays} days).`,
    });

    const created = await env.DB.prepare(`SELECT * FROM subscription_plans WHERE id = ?`)
      .bind(id)
      .first<Record<string, unknown>>();
    return reply({plan: created ? mapPlanRow(created) : {id}}, 201);
  }

  const planMatch = url.pathname.match(/^\/api\/admin\/plans\/([^/]+)$/);
  if (planMatch && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const planId = planMatch[1];
    const current = await env.DB.prepare(`SELECT * FROM subscription_plans WHERE id = ?`)
      .bind(planId)
      .first<Record<string, unknown>>();
    if (!current) return reply({error: 'Plan not found.'}, 404);

    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const durationDays =
      body.durationDays !== undefined ? Math.trunc(Number(body.durationDays)) : Number(current.duration_days);
    if (!ALLOWED_DURATION_DAYS.has(durationDays)) {
      return reply({error: 'Unsupported subscription duration.'}, 400);
    }
    const name =
      body.name !== undefined ? String(body.name).trim().slice(0, 80) : String(current.name);
    const description =
      body.description !== undefined
        ? String(body.description).trim().slice(0, 300)
        : String(current.description ?? '');
    const priceNgn =
      body.priceNgn !== undefined ? Math.max(0, Math.trunc(Number(body.priceNgn))) : Number(current.price_ngn ?? 0);
    const currency =
      body.currency !== undefined
        ? String(body.currency).trim().toUpperCase().slice(0, 6)
        : String(current.currency ?? 'NGN');
    const priceDisplay =
      body.priceDisplay !== undefined
        ? String(body.priceDisplay).trim().slice(0, 32)
        : String(current.price_display ?? `₦${priceNgn.toLocaleString('en-US')}`);
    const featuresJson = Array.isArray(body.features)
      ? JSON.stringify(body.features.map((f) => String(f).trim()).filter(Boolean).slice(0, 12))
      : String(current.features_json ?? '[]');
    const benefitsJson = Array.isArray(body.benefits)
      ? JSON.stringify(body.benefits.map((b) => String(b).trim()).filter(Boolean).slice(0, 12))
      : String(current.benefits_json ?? '[]');
    const limitsJson =
      body.limits && typeof body.limits === 'object' && !Array.isArray(body.limits)
        ? JSON.stringify(body.limits)
        : String(current.limits_json ?? '{}');
    const promoText =
      body.promoText === null
        ? null
        : body.promoText !== undefined
          ? String(body.promoText).trim().slice(0, 120) || null
          : (current.promo_text as string | null);
    const displayOrder =
      body.displayOrder !== undefined
        ? Math.max(0, Math.min(9999, Math.trunc(Number(body.displayOrder))))
        : Number(current.display_order ?? 100);
    const adsFree = body.adsFree !== undefined ? (body.adsFree ? 1 : 0) : Number(current.ads_free ?? 1);
    const advancedMetrics =
      body.advancedMetricsEnabled !== undefined
        ? body.advancedMetricsEnabled
          ? 1
          : 0
        : Number(current.advanced_metrics_enabled ?? 1);
    const active = body.active !== undefined ? (body.active ? 1 : 0) : Number(current.active ?? 1);
    const archived = body.archived !== undefined ? (body.archived ? 1 : 0) : Number(current.archived ?? 0);
    const isPublished =
      active === 1 && archived === 0
        ? body.isPublished !== undefined
          ? body.isPublished
            ? 1
            : 0
          : Number(current.is_published ?? 0)
        : 0;

    const marketPermissionsJson =
      body.marketPermissions && typeof body.marketPermissions === 'object'
        ? JSON.stringify(
            normalizePermissionsMap(
              body.marketPermissions,
              advancedMetrics === 1 ? DEFAULT_PAID_PERMISSIONS : DEFAULT_FREE_PERMISSIONS
            )
          )
        : String(current.market_permissions_json ?? '{}');

    await env.DB.prepare(
      `UPDATE subscription_plans
       SET name = ?, description = ?, duration_days = ?, price_ngn = ?, price_display = ?, currency = ?,
           features_json = ?, benefits_json = ?, limits_json = ?, promo_text = ?, display_order = ?,
           ads_free = ?, advanced_metrics_enabled = ?, market_permissions_json = ?, active = ?, is_published = ?, archived = ?,
           updated_at = datetime('now')
       WHERE id = ?`
    )
      .bind(
        name,
        description,
        durationDays,
        priceNgn,
        priceDisplay,
        currency,
        featuresJson,
        benefitsJson,
        limitsJson,
        promoText,
        displayOrder,
        adsFree,
        advancedMetrics,
        marketPermissionsJson,
        active,
        isPublished,
        archived,
        planId
      )
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'subscriptions',
      action: 'plan-updated',
      targetType: 'subscription_plan',
      targetId: planId,
      previousValue: {name: current.name, active: current.active === 1, isPublished: current.is_published === 1, archived: current.archived === 1},
      newValue: {name, active: active === 1, isPublished: isPublished === 1, archived: archived === 1, priceNgn, durationDays},
      result: 'SUCCESS',
      message: `Updated subscription plan "${name}".`,
    });

    const updated = await env.DB.prepare(`SELECT * FROM subscription_plans WHERE id = ?`)
      .bind(planId)
      .first<Record<string, unknown>>();
    return reply({plan: updated ? mapPlanRow(updated) : {id: planId}}, 200);
  }

  if (planMatch && request.method === 'DELETE') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const planId = planMatch[1];

    // Safe archive instead of hard delete so historical licenses remain intact
    const current = await env.DB.prepare(`SELECT id, name FROM subscription_plans WHERE id = ?`)
      .bind(planId)
      .first<{id: string; name: string}>();
    if (!current) return reply({error: 'Plan not found.'}, 404);

    await env.DB.prepare(
      `UPDATE subscription_plans SET active = 0, is_published = 0, archived = 1, updated_at = datetime('now') WHERE id = ?`
    )
      .bind(planId)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'subscriptions',
      action: 'plan-archived',
      targetType: 'subscription_plan',
      targetId: planId,
      previousValue: current,
      newValue: {archived: true, isPublished: false},
      result: 'SUCCESS',
      message: `Archived subscription plan "${current.name}".`,
    });

    return reply({ok: true, id: planId, archived: true}, 200);
  }

  // ---------- LICENCE CODES LIFECYCLE ----------

  if (url.pathname === '/api/admin/licenses' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const rows = await env.DB.prepare(
      `SELECT l.id, l.code_hint, l.plan_id, sp.name AS plan_name, l.status,
              l.max_devices, l.expires_at, l.created_at, l.last_verified_at,
              l.customer_account_id, l.regeneration_count, l.max_regenerations,
              l.notes, l.revoked_at, l.revoked_by, l.revoke_reason,
              (SELECT COUNT(*) FROM license_devices ld WHERE ld.license_id = l.id) AS active_device_count
       FROM license_codes l
       JOIN subscription_plans sp ON sp.id = l.plan_id
       ORDER BY l.created_at DESC
       LIMIT 200`
    ).all();
    return reply({licenses: rows.results}, 200);
  }

  const licRevokeMatch = url.pathname.match(/^\/api\/admin\/licenses\/([^/]+)\/revoke$/);
  if (licRevokeMatch && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const id = licRevokeMatch[1];
    const body = (await request.json().catch(() => ({}))) as {reason?: string};
    const reason = String(body.reason ?? 'Revoked by administrator').trim().slice(0, 160);

    const current = await env.DB.prepare(
      `SELECT id, code_hint, status FROM license_codes WHERE id = ?`
    )
      .bind(id)
      .first<{id: string; code_hint: string; status: string}>();
    if (!current) return reply({error: 'License not found.'}, 404);

    await env.DB.prepare(
      `UPDATE license_codes
       SET status = 'REVOKED', revoked_at = datetime('now'), revoked_by = ?, revoke_reason = ?
       WHERE id = ?`
    )
      .bind(admin.username, reason, id)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'licenses',
      action: 'license-revoked',
      targetType: 'license_code',
      targetId: id,
      previousValue: {codeHint: current.code_hint, status: current.status},
      newValue: {status: 'REVOKED', reason},
      result: 'SUCCESS',
      message: `Revoked license ${current.code_hint}.`,
    });

    return reply({ok: true, id, status: 'REVOKED'}, 200);
  }

  const licRegenMatch = url.pathname.match(/^\/api\/admin\/licenses\/([^/]+)\/regenerate$/);
  if (licRegenMatch && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const id = licRegenMatch[1];

    const current = await env.DB.prepare(
      `SELECT id, code_hint, status, regeneration_count, max_regenerations, expires_at
       FROM license_codes WHERE id = ?`
    )
      .bind(id)
      .first<{
        id: string;
        code_hint: string;
        status: string;
        regeneration_count: number;
        max_regenerations: number;
        expires_at: string | null;
      }>();
    if (!current) return reply({error: 'License not found.'}, 404);
    if (current.status !== 'ACTIVE') {
      return reply({error: 'Only ACTIVE licenses can be regenerated.'}, 400);
    }
    if (current.regeneration_count >= current.max_regenerations) {
      return reply({error: 'Maximum regeneration limit reached for this license.'}, 403);
    }

    const seg = () => generateRandomHex(2).toUpperCase();
    const newCode = `GP-${seg()}-${seg()}-${seg()}`;
    const newHash = await sha256Hex(newCode);
    const newHint = `${newCode.slice(0, 9)}••••${newCode.slice(-4)}`;

    await env.DB.prepare(
      `UPDATE license_codes
       SET code_hash = ?, code_hint = ?, regeneration_count = regeneration_count + 1
       WHERE id = ?`
    )
      .bind(newHash, newHint, id)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'licenses',
      action: 'license-regenerated',
      targetType: 'license_code',
      targetId: id,
      previousValue: {codeHint: current.code_hint},
      newValue: {codeHint: newHint, regenerationCount: current.regeneration_count + 1},
      result: 'SUCCESS',
      message: `Regenerated license code (previous code invalidated; expiry preserved).`,
    });

    return reply({ok: true, id, code: newCode, hint: newHint, expiresAt: current.expires_at}, 200);
  }

  // ---------- ADVERTISING MANAGEMENT & ERROR AUDITING ----------

  if (url.pathname === '/api/admin/ads' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const [cfg, events] = await Promise.all([
      env.DB.prepare(`SELECT * FROM ad_config WHERE id = 'default'`).first(),
      env.DB.prepare(`SELECT * FROM ad_audit_events ORDER BY created_at DESC LIMIT 100`).all(),
    ]);
    return reply({config: cfg, events: events.results}, 200);
  }

  if (url.pathname === '/api/admin/ads' && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const current = await env.DB.prepare(`SELECT * FROM ad_config WHERE id = 'default'`).first<Record<string, unknown>>();
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;

    const adsEnabled = body.adsEnabled !== undefined ? (body.adsEnabled ? 1 : 0) : Number(current?.ads_enabled ?? 1);
    const rewardedEnabled =
      body.rewardedEnabled !== undefined ? (body.rewardedEnabled ? 1 : 0) : Number(current?.rewarded_enabled ?? 1);
    const rewardedUnlockMinutes = Math.max(
      5,
      Math.min(240, Math.trunc(Number(body.rewardedUnlockMinutes ?? current?.rewarded_unlock_minutes ?? 30)))
    );
    const home =
      body.bannerPlacementHome !== undefined
        ? body.bannerPlacementHome
          ? 1
          : 0
        : Number(current?.banner_placement_home ?? 1);
    const matches =
      body.bannerPlacementMatches !== undefined
        ? body.bannerPlacementMatches
          ? 1
          : 0
        : Number(current?.banner_placement_matches ?? 1);
    const analysis =
      body.bannerPlacementAnalysis !== undefined
        ? body.bannerPlacementAnalysis
          ? 1
          : 0
        : Number(current?.banner_placement_analysis ?? 1);
    const standings =
      body.bannerPlacementStandings !== undefined
        ? body.bannerPlacementStandings
          ? 1
          : 0
        : Number(current?.banner_placement_standings ?? 1);
    const providerName =
      body.providerName !== undefined
        ? String(body.providerName).trim().slice(0, 80) || 'none-configured'
        : String(current?.provider_name ?? 'none-configured');
    const notes =
      body.notes !== undefined ? String(body.notes).trim().slice(0, 300) : (current?.notes as string | null) ?? null;

    await env.DB.prepare(
      `UPDATE ad_config
       SET ads_enabled = ?, rewarded_enabled = ?, rewarded_unlock_minutes = ?,
           banner_placement_home = ?, banner_placement_matches = ?,
           banner_placement_analysis = ?, banner_placement_standings = ?,
           provider_name = ?, notes = ?, updated_at = datetime('now')
       WHERE id = 'default'`
    )
      .bind(adsEnabled, rewardedEnabled, rewardedUnlockMinutes, home, matches, analysis, standings, providerName, notes)
      .run();

    await env.DB.prepare(
      `INSERT INTO ad_audit_events (id, placement, event_type, status, error_code, message, provider_name, created_at)
       VALUES (?, 'global', 'config-updated', 'SUCCESS', NULL, ?, ?, datetime('now'))`
    )
      .bind(
        crypto.randomUUID(),
        `Advertising configuration updated (adsEnabled=${adsEnabled === 1}, rewarded=${rewardedEnabled === 1}, unlock=${rewardedUnlockMinutes}m).`,
        providerName
      )
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'advertising',
      action: 'ad-config-updated',
      previousValue: {adsEnabled: Number(current?.ads_enabled ?? 1) === 1, providerName: current?.provider_name},
      newValue: {adsEnabled: adsEnabled === 1, rewardedEnabled: rewardedEnabled === 1, providerName},
      result: 'SUCCESS',
      message: `Updated advertising settings (provider: ${providerName}).`,
    });

    const updated = await env.DB.prepare(`SELECT * FROM ad_config WHERE id = 'default'`).first();
    return reply({config: updated}, 200);
  }

  if (url.pathname === '/api/admin/ads/events' && request.method === 'POST') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const body = (await request.json().catch(() => null)) as {
      placement?: string;
      eventType?: string;
      status?: string;
      errorCode?: string;
      message?: string;
      providerName?: string;
    } | null;
    if (!body?.placement || !body?.message) {
      return reply({error: 'placement and message are required.'}, 400);
    }
    const status =
      body.status === 'ERROR' || body.status === 'WARNING' || body.status === 'SUCCESS'
        ? body.status
        : 'WARNING';
    const msg = redactForLog(body.message, env);
    const errCode = body.errorCode ? String(body.errorCode).slice(0, 40) : null;
    const id = crypto.randomUUID();

    await env.DB.prepare(
      `INSERT INTO ad_audit_events (id, placement, event_type, status, error_code, message, provider_name, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))`
    )
      .bind(id, body.placement.slice(0, 60), String(body.eventType ?? 'diagnostic').slice(0, 60), status, errCode, msg, body.providerName ? String(body.providerName).slice(0, 60) : null)
      .run();

    if (status === 'ERROR') {
      await env.DB.prepare(
        `UPDATE ad_config SET last_error_code = ?, last_error_message = ?, last_error_at = datetime('now') WHERE id = 'default'`
      )
        .bind(errCode ?? 'AD_ERROR', msg)
        .run();
    }

    return reply({ok: true, id}, 201);
  }

  // ---------- ADMIN DATA BROWSER (COMPETITIONS, TEAMS, FIXTURES, ODDS, PREDICTIONS) ----------

  if (url.pathname === '/api/admin/competitions' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const rows = await env.DB.prepare(
      `SELECT id, name, country, code, season, active, external_provider, external_id, logo_url, updated_at
       FROM competitions ORDER BY active DESC, country ASC, name ASC`
    ).all();
    return reply({competitions: rows.results}, 200);
  }

  const compPatchMatch = url.pathname.match(/^\/api\/admin\/competitions\/([^/]+)$/);
  if (compPatchMatch && request.method === 'PATCH') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const compId = compPatchMatch[1];
    const body = (await request.json().catch(() => ({}))) as {active?: boolean; season?: string};
    const current = await env.DB.prepare(`SELECT id, name, active, season FROM competitions WHERE id = ?`)
      .bind(compId)
      .first<{id: string; name: string; active: number; season: string}>();
    if (!current) return reply({error: 'Competition not found.'}, 404);

    const nextActive = typeof body.active === 'boolean' ? (body.active ? 1 : 0) : current.active;
    const nextSeason = typeof body.season === 'string' && body.season.trim() ? body.season.trim().slice(0, 16) : current.season;

    await env.DB.prepare(`UPDATE competitions SET active = ?, season = ?, updated_at = datetime('now') WHERE id = ?`)
      .bind(nextActive, nextSeason, compId)
      .run();

    await recordAdminAudit(env.DB, env, {
      actorAdminId: admin.adminId,
      actorUsername: admin.username,
      deviceId: admin.deviceId,
      category: 'competitions',
      action: 'competition-updated',
      targetType: 'competition',
      targetId: compId,
      previousValue: {active: current.active === 1, season: current.season},
      newValue: {active: nextActive === 1, season: nextSeason},
      result: 'SUCCESS',
      message: `Updated competition "${current.name}".`,
    });
    return reply({ok: true, id: compId, active: nextActive === 1, season: nextSeason}, 200);
  }

  if (url.pathname === '/api/admin/odds-snapshots' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const rows = await env.DB.prepare(
      `SELECT id, fixture_id, provider_id, provider_event_id, sport_key,
              home_team, away_team, kickoff_utc, bookmaker_title, market_key,
              home_odds, draw_odds, away_odds, over25_odds, under25_odds,
              handicap_line, handicap_home_odds, handicap_away_odds,
              source_updated_at, fetched_at
       FROM provider_odds_snapshots
       ORDER BY fetched_at DESC
       LIMIT 100`
    ).all();
    return reply({snapshots: rows.results}, 200);
  }

  // ---------- MONITORING, STRUCTURED LOGS, COPY/EXPORT & AUDIT TRAIL ----------

  if (url.pathname === '/api/admin/audit-logs' && request.method === 'GET') {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);
    const limit = Math.max(1, Math.min(200, Number.parseInt(url.searchParams.get('limit') ?? '100', 10) || 100));
    const category = url.searchParams.get('category')?.trim() || '';
    const rows = category
      ? await env.DB.prepare(
          `SELECT * FROM admin_audit_logs WHERE category = ? ORDER BY created_at DESC LIMIT ?`
        )
          .bind(category, limit)
          .all()
      : await env.DB.prepare(
          `SELECT * FROM admin_audit_logs ORDER BY created_at DESC LIMIT ?`
        )
          .bind(limit)
          .all();
    return reply({auditLogs: rows.results}, 200);
  }

  if (
    (url.pathname === '/api/admin/logs' || url.pathname === '/api/admin/logs/export') &&
    request.method === 'GET'
  ) {
    const admin = await requireTrustedAdmin(request, env);
    if (!admin) return reply({error: 'Unauthorized.'}, 401);

    const severity = url.searchParams.get('severity')?.trim().toUpperCase() || '';
    const provider = url.searchParams.get('provider')?.trim() || '';
    const category = url.searchParams.get('category')?.trim() || '';
    const search = url.searchParams.get('search')?.trim() || '';
    const fromDate = url.searchParams.get('from')?.trim() || '';
    const toDate = url.searchParams.get('to')?.trim() || '';
    const limit = Math.max(1, Math.min(500, Number.parseInt(url.searchParams.get('limit') ?? '100', 10) || 100));
    const offset = Math.max(0, Number.parseInt(url.searchParams.get('offset') ?? '0', 10) || 0);

    const where: string[] = [];
    const args: unknown[] = [];
    if (severity === 'INFO' || severity === 'WARN' || severity === 'ERROR') {
      where.push('level = ?');
      args.push(severity);
    }
    if (provider) {
      where.push('(provider_id = ? OR source LIKE ?)');
      args.push(provider, `%${provider}%`);
    }
    if (category) {
      where.push('category = ?');
      args.push(category);
    }
    if (search) {
      where.push('(message LIKE ? OR source LIKE ? OR COALESCE(error_code, \'\') LIKE ?)');
      args.push(`%${search}%`, `%${search}%`, `%${search}%`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(fromDate)) {
      where.push('created_at >= ?');
      args.push(`${fromDate} 00:00:00`);
    }
    if (/^\d{4}-\d{2}-\d{2}$/.test(toDate)) {
      where.push('created_at <= ?');
      args.push(`${toDate} 23:59:59`);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const rows = await env.DB.prepare(
      `SELECT id, level, source, category, provider_id, error_code, operation_status, message, created_at
       FROM system_logs
       ${whereSql}
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`
    )
      .bind(...args, limit, offset)
      .all<Record<string, unknown>>();

    const sanitizedRows = rows.results.map((r) => ({
      ...r,
      message: redactForLog(String(r.message ?? ''), env),
    }));

    if (url.pathname === '/api/admin/logs/export') {
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'json';
      if (format === 'csv') {
        const header = 'id,created_at,level,source,category,provider_id,error_code,operation_status,message';
        const lines = sanitizedRows.map((r: Record<string, unknown>) =>
          [
            r.id,
            r.created_at,
            r.level,
            r.source,
            r.category,
            r.provider_id,
            r.error_code,
            r.operation_status,
            r.message,
          ]
            .map(csvCell)
            .join(',')
        );
        return new Response([header, ...lines].join('\n'), {
          status: 200,
          headers: {
            'content-type': 'text/csv; charset=utf-8',
            'content-disposition': 'attachment; filename="good-predictor-logs.csv"',
            'cache-control': 'no-store',
            'x-content-type-options': 'nosniff',
          },
        });
      }
      return reply(
        {
          exportedAt: new Date().toISOString(),
          count: sanitizedRows.length,
          logs: sanitizedRows,
        },
        200,
        {'content-disposition': 'attachment; filename="good-predictor-logs.json"'}
      );
    }

    const totalRow = await env.DB.prepare(
      `SELECT COUNT(*) AS cnt FROM system_logs ${whereSql}`
    )
      .bind(...args)
      .first<{cnt: number}>();

    return reply(
      {
        logs: sanitizedRows,
        total: totalRow?.cnt ?? sanitizedRows.length,
        limit,
        offset,
        adapters: ALLOWED_PROVIDER_ADAPTERS,
        secretPresence: {
          DATA_PROVIDER_API_KEY: getSecretConfigured(env, 'DATA_PROVIDER_API_KEY'),
          THE_ODDS_API_KEY: getSecretConfigured(env, 'THE_ODDS_API_KEY'),
        },
      },
      200
    );
  }

  return null;
}
