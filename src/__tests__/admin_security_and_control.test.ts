import fs from 'node:fs';
import path from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {describe, expect, it} from 'vitest';
import worker, {type Env} from '../../workers/index';
import {bytesToBase64Url} from '../admin/webauthnClient';

function createD1(): {db: D1Database; raw: DatabaseSync} {
  const raw = new DatabaseSync(':memory:');
  for (const file of [
    '0001_initial_schema.sql',
    '0002_phase2_schema.sql',
    '0003_admin_control_centre.sql',
    '0004_sports_calibration_markets.sql',
  ]) {
    raw.exec(fs.readFileSync(path.resolve(process.cwd(), 'workers/migrations', file), 'utf-8'));
  }

  const makeStmt = (query: string, boundArgs: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(query, values);
    },
    async first<T = Record<string, unknown>>() {
      const row = raw.prepare(query).get(...(boundArgs as Array<string | number | null>));
      return (row ?? null) as T | null;
    },
    async all<T = Record<string, unknown>>() {
      const rows = raw.prepare(query).all(...(boundArgs as Array<string | number | null>));
      return {results: rows as T[], success: true};
    },
    async run() {
      const info = raw.prepare(query).run(...(boundArgs as Array<string | number | null>));
      return {
        success: true,
        meta: {changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0)},
      };
    },
  });
  return {db: {prepare: (q: string) => makeStmt(q)}, raw};
}

// Minimal CBOR encoder for generating real ES256 WebAuthn test attestations
function cborUint(major: number, n: number): Uint8Array {
  const head = major << 5;
  if (n < 24) return Uint8Array.of(head | n);
  if (n < 256) return Uint8Array.of(head | 24, n);
  return Uint8Array.of(head | 25, (n >> 8) & 0xff, n & 0xff);
}
function cborBytes(b: Uint8Array): Uint8Array {
  const h = cborUint(2, b.length);
  const out = new Uint8Array(h.length + b.length);
  out.set(h, 0);
  out.set(b, h.length);
  return out;
}
function cborText(s: string): Uint8Array {
  const b = new TextEncoder().encode(s);
  const h = cborUint(3, b.length);
  const out = new Uint8Array(h.length + b.length);
  out.set(h, 0);
  out.set(b, h.length);
  return out;
}
function cborNeg(n: number): Uint8Array {
  return cborUint(1, -1 - n);
}
function concat(...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, p) => sum + p.length, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const p of parts) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}

async function buildMockEs256Passkey() {
  const kp = await crypto.subtle.generateKey({name: 'ECDSA', namedCurve: 'P-256'}, true, ['sign', 'verify']);
  const jwk = await crypto.subtle.exportKey('jwk', kp.publicKey);
  const xBytes = Uint8Array.from(atob(jwk.x!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const yBytes = Uint8Array.from(atob(jwk.y!.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const credentialId = crypto.getRandomValues(new Uint8Array(16));

  const coseKey = concat(
    cborUint(5, 5), // map(5)
    cborUint(0, 1), cborUint(0, 2), // kty: EC2
    cborUint(0, 3), cborNeg(-7), // alg: ES256
    cborNeg(-1), cborUint(0, 1), // crv: P-256
    cborNeg(-2), cborBytes(xBytes),
    cborNeg(-3), cborBytes(yBytes)
  );

  return {
    keyPair: kp,
    credentialId,
    credentialIdB64: bytesToBase64Url(credentialId),
    coseKey,
  };
}

async function makeAttestation(
  passkey: Awaited<ReturnType<typeof buildMockEs256Passkey>>,
  challenge: string,
  origin: string,
  rpId: string
) {
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const flags = Uint8Array.of(0x41); // UP | AT
  const signCount = Uint8Array.of(0, 0, 0, 1);
  const aaguid = new Uint8Array(16);
  const idLen = Uint8Array.of(0, passkey.credentialId.length);
  const authData = concat(rpIdHash, flags, signCount, aaguid, idLen, passkey.credentialId, passkey.coseKey);
  const attestationObject = concat(
    cborUint(5, 3),
    cborText('fmt'), cborText('none'),
    cborText('attStmt'), cborUint(5, 0),
    cborText('authData'), cborBytes(authData)
  );
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({type: 'webauthn.create', challenge, origin, crossOrigin: false})
  );
  return {
    id: passkey.credentialIdB64,
    rawId: passkey.credentialIdB64,
    type: 'public-key' as const,
    response: {
      clientDataJSON: bytesToBase64Url(clientDataJSON),
      attestationObject: bytesToBase64Url(attestationObject),
      transports: ['internal'],
    },
  };
}

async function makeAssertion(
  passkey: Awaited<ReturnType<typeof buildMockEs256Passkey>>,
  challenge: string,
  origin: string,
  rpId: string,
  counter: number
) {
  const rpIdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rpId)));
  const flags = Uint8Array.of(0x01); // UP
  const sc = new Uint8Array(4);
  new DataView(sc.buffer).setUint32(0, counter, false);
  const authenticatorData = concat(rpIdHash, flags, sc);
  const clientDataJSON = new TextEncoder().encode(
    JSON.stringify({type: 'webauthn.get', challenge, origin, crossOrigin: false})
  );
  const cdHash = new Uint8Array(await crypto.subtle.digest('SHA-256', clientDataJSON));
  const signedData = concat(authenticatorData, cdHash);
  const sigRaw = new Uint8Array(
    await crypto.subtle.sign({name: 'ECDSA', hash: 'SHA-256'}, passkey.keyPair.privateKey, signedData)
  );
  return {
    id: passkey.credentialIdB64,
    rawId: passkey.credentialIdB64,
    type: 'public-key' as const,
    response: {
      clientDataJSON: bytesToBase64Url(clientDataJSON),
      authenticatorData: bytesToBase64Url(authenticatorData),
      signature: bytesToBase64Url(sigRaw),
      userHandle: null,
    },
  };
}

describe('Device-locked Admin security & Control Centre routes', () => {
  it('enforces full WebAuthn enrollment, passkey login, immediate revocation, SSRF-safe providers, selective plan publishing, licence regeneration, ad error auditing, and log CSV export', async () => {
    const {db} = createD1();
    const origin = 'https://admin.goodpredictor.com';
    const env: Env = {
      DB: db,
      ASSETS: {fetch: async () => new Response('ADMIN', {status: 200})} as Fetcher,
      DATA_PROVIDER_API_KEY: 'secret-af-key-zzz',
      THE_ODDS_API_KEY: 'secret-odds-key-zzz',
      TOKEN_SIGNING_SECRET: 'signing-secret-xyz-123456',
      ADMIN_BOOTSTRAP_SECRET: 'boot-secret',
      ADMIN_DEVICE_ENROLLMENT_CODE: 'enroll-secret-code-123',
      ADMIN_RECOVERY_CODE: 'recovery-secret-code-999',
      ALLOWED_ORIGIN: `https://goodpredictor.com,${origin}`,
    };

    // 1. Bootstrap admin account
    const boot = await worker.fetch(
      new Request(`${origin}/api/admin/bootstrap`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin},
        body: JSON.stringify({
          username: 'owner',
          password: 'OwnerPassword!2026',
          bootstrapSecret: 'boot-secret',
        }),
      }),
      env
    );
    expect(boot.status).toBe(201);

    // 2. First login -> returns enrollment-only token (NO full admin access)
    const login1 = await worker.fetch(
      new Request(`${origin}/api/admin/login`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin},
        body: JSON.stringify({username: 'owner', password: 'OwnerPassword!2026'}),
      }),
      env
    );
    const l1Json = (await login1.json()) as {requiresDeviceEnrollment: boolean; enrollmentToken: string};
    expect(l1Json.requiresDeviceEnrollment).toBe(true);

    // Wrong enrollment code -> 403
    const badCode = await worker.fetch(
      new Request(`${origin}/api/admin/devices/enroll/challenge`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${l1Json.enrollmentToken}`},
        body: JSON.stringify({label: 'Owner Phone', enrollmentCode: 'wrong-code'}),
      }),
      env
    );
    expect(badCode.status).toBe(403);

    // Valid enrollment challenge + real ES256 WebAuthn registration
    const chRes = await worker.fetch(
      new Request(`${origin}/api/admin/devices/enroll/challenge`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${l1Json.enrollmentToken}`},
        body: JSON.stringify({label: 'Owner Phone', enrollmentCode: 'enroll-secret-code-123'}),
      }),
      env
    );
    expect(chRes.status).toBe(200);
    const chJson = (await chRes.json()) as {challengeId: string; challenge: string; rp: {id: string}};
    const passkey = await buildMockEs256Passkey();
    const attestation = await makeAttestation(passkey, chJson.challenge, origin, chJson.rp.id);

    const enrollVerify = await worker.fetch(
      new Request(`${origin}/api/admin/devices/enroll/verify`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${l1Json.enrollmentToken}`},
        body: JSON.stringify({challengeId: chJson.challengeId, label: 'Owner Phone', credential: attestation}),
      }),
      env
    );
    expect(enrollVerify.status).toBe(201);
    const evJson = (await enrollVerify.json()) as {token: string; device: {id: string}};
    const session1 = evJson.token;
    const deviceId = evJson.device.id;

    // Trusted session accesses /api/admin/me
    const me = await worker.fetch(
      new Request(`${origin}/api/admin/me`, {headers: {authorization: `Bearer ${session1}`, origin}}),
      env
    );
    expect(me.status).toBe(200);
    expect(((await me.json()) as {device: {label: string}}).device.label).toBe('Owner Phone');

    // 3. Subsequent login MUST require WebAuthn assertion (never bare token)
    const login2 = await worker.fetch(
      new Request(`${origin}/api/admin/login`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin},
        body: JSON.stringify({username: 'owner', password: 'OwnerPassword!2026'}),
      }),
      env
    );
    const l2Json = (await login2.json()) as {requiresDeviceVerification: boolean; challengeId: string; challenge: string; rpId: string};
    expect(l2Json.requiresDeviceVerification).toBe(true);

    const assertion = await makeAssertion(passkey, l2Json.challenge, origin, l2Json.rpId, 2);
    const authVerify = await worker.fetch(
      new Request(`${origin}/api/admin/devices/auth/verify`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin},
        body: JSON.stringify({challengeId: l2Json.challengeId, credential: assertion}),
      }),
      env
    );
    expect(authVerify.status).toBe(200);
    const session2 = ((await authVerify.json()) as {token: string}).token;

    // 4. SSRF protection blocks arbitrary provider URLs
    const ssrfAttempt = await worker.fetch(
      new Request(`${origin}/api/admin/providers`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({
          name: 'Evil',
          adapterKey: 'the-odds-api',
          endpointBase: 'https://169.254.169.254/latest/meta-data',
          secretName: 'THE_ODDS_API_KEY',
        }),
      }),
      env
    );
    expect(ssrfAttempt.status).toBe(400);

    // 5. Selective Subscription Plan publishing
    const hiddenPlan = await worker.fetch(
      new Request(`${origin}/api/admin/plans`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({name: 'Hidden Draft Plan', durationDays: 14, priceNgn: 1500, active: true, isPublished: false}),
      }),
      env
    );
    expect(hiddenPlan.status).toBe(201);
    const pubPlan = await worker.fetch(
      new Request(`${origin}/api/admin/plans`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({name: 'Public 6-Month Pass', durationDays: 180, priceNgn: 9000, active: true, isPublished: true}),
      }),
      env
    );
    expect(pubPlan.status).toBe(201);
    const pubPlanId = ((await pubPlan.json()) as {plan: {id: string}}).plan.id;

    const publicPlans = (await (
      await worker.fetch(new Request('https://goodpredictor.com/api/plans'), env)
    ).json()) as {plans: Array<{name: string}>};
    expect(publicPlans.plans.some((p) => p.name === 'Public 6-Month Pass')).toBe(true);
    expect(publicPlans.plans.some((p) => p.name === 'Hidden Draft Plan')).toBe(false);

    // 6. Licence issue -> verify -> regenerate invalidates old code
    const licIssue = await worker.fetch(
      new Request(`${origin}/api/admin/licenses`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({planId: pubPlanId, maxDevices: 2}),
      }),
      env
    );
    const lic = (await licIssue.json()) as {id: string; code: string};
    const regenRes = await worker.fetch(
      new Request(`${origin}/api/admin/licenses/${lic.id}/regenerate`, {
        method: 'POST',
        headers: {origin, authorization: `Bearer ${session2}`},
      }),
      env
    );
    expect(regenRes.status).toBe(200);
    const newCode = ((await regenRes.json()) as {code: string}).code;
    expect(newCode).not.toBe(lic.code);

    const oldVerify = await worker.fetch(
      new Request('https://goodpredictor.com/api/license/verify', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: lic.code}),
      }),
      env
    );
    expect(oldVerify.status).toBe(404);

    const newVerify = await worker.fetch(
      new Request('https://goodpredictor.com/api/license/verify', {
        method: 'POST',
        headers: {'content-type': 'application/json'},
        body: JSON.stringify({code: newCode}),
      }),
      env
    );
    expect(newVerify.status).toBe(200);

    // 7. Advertising error audit logging & redacted CSV export
    const adEv = await worker.fetch(
      new Request(`${origin}/api/admin/ads/events`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({
          placement: 'home-banner',
          eventType: 'render-error',
          status: 'ERROR',
          errorCode: 'NO_FILL',
          message: 'No ad fill available',
        }),
      }),
      env
    );
    expect(adEv.status).toBe(201);

    const csvRes = await worker.fetch(
      new Request(`${origin}/api/admin/logs/export?format=csv`, {
        headers: {origin, authorization: `Bearer ${session2}`},
      }),
      env
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers.get('content-type')).toContain('text/csv');
    const csvText = await csvRes.text();
    expect(csvText).not.toContain('secret-af-key-zzz');
    expect(csvText).not.toContain('secret-odds-key-zzz');

    // 8. Revoking the device immediately invalidates previously issued tokens!
    const revoke = await worker.fetch(
      new Request(`${origin}/api/admin/devices/${deviceId}/revoke`, {
        method: 'POST',
        headers: {'content-type': 'application/json', origin, authorization: `Bearer ${session2}`},
        body: JSON.stringify({reason: 'Lost phone test'}),
      }),
      env
    );
    expect(revoke.status).toBe(200);

    const afterRevoke = await worker.fetch(
      new Request(`${origin}/api/admin/me`, {
        headers: {origin, authorization: `Bearer ${session2}`},
      }),
      env
    );
    expect(afterRevoke.status).toBe(401);
  });
});
