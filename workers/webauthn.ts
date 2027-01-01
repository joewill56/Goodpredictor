// Pure Web Crypto + minimal CBOR WebAuthn/Passkey verifier for Cloudflare Workers.
// Zero external dependencies. Supports ES256 (ECDSA P-256, alg -7) and RS256 (RSA, alg -257).
// Verifies challenge, origin, rpIdHash, user-present flag, signCount monotonicity, and signature.

const encoder = new TextEncoder();

export interface WebAuthnRegistrationPayload {
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    attestationObject: string;
    transports?: string[];
  };
  type: 'public-key';
}

export interface WebAuthnAssertionPayload {
  id: string;
  rawId: string;
  response: {
    clientDataJSON: string;
    authenticatorData: string;
    signature: string;
    userHandle?: string | null;
  };
  type: 'public-key';
}

export interface VerifiedCredential {
  credentialId: string;
  publicKeySpkiB64: string;
  algorithm: number;
  signCount: number;
  transports: string[];
}

export interface VerificationResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> {
  const clean = input.trim().replace(/-/g, '+').replace(/_/g, '/');
  const padded = clean + '==='.slice((clean.length + 3) % 4);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function generateChallengeBase64Url(byteLength = 32): string {
  const bytes = new Uint8Array(byteLength);
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

// ---------- Minimal RFC 8949 CBOR decoder (sufficient for WebAuthn attestationObject & COSE keys) ----------

function decodeCbor(data: Uint8Array): unknown {
  let offset = 0;

  const readUint = (ai: number): number => {
    if (ai < 24) return ai;
    if (ai === 24) {
      if (offset + 1 > data.length) throw new Error('CBOR truncated uint8');
      return data[offset++];
    }
    if (ai === 25) {
      if (offset + 2 > data.length) throw new Error('CBOR truncated uint16');
      const v = (data[offset] << 8) | data[offset + 1];
      offset += 2;
      return v;
    }
    if (ai === 26) {
      if (offset + 4 > data.length) throw new Error('CBOR truncated uint32');
      const v =
        ((data[offset] << 24) >>> 0) +
        (data[offset + 1] << 16) +
        (data[offset + 2] << 8) +
        data[offset + 3];
      offset += 4;
      return v;
    }
    if (ai === 27) {
      if (offset + 8 > data.length) throw new Error('CBOR truncated uint64');
      let v = 0;
      for (let i = 0; i < 8; i++) v = v * 256 + data[offset + i];
      offset += 8;
      return v;
    }
    throw new Error(`Unsupported CBOR additional info: ${ai}`);
  };

  const readItem = (): unknown => {
    if (offset >= data.length) throw new Error('CBOR unexpected EOF');
    const initial = data[offset++];
    const major = initial >> 5;
    const ai = initial & 0x1f;

    if (major === 0) return readUint(ai);
    if (major === 1) return -1 - readUint(ai);
    if (major === 2) {
      const len = readUint(ai);
      if (offset + len > data.length) throw new Error('CBOR truncated bytes');
      const slice = data.slice(offset, offset + len);
      offset += len;
      return slice;
    }
    if (major === 3) {
      const len = readUint(ai);
      if (offset + len > data.length) throw new Error('CBOR truncated string');
      const slice = data.slice(offset, offset + len);
      offset += len;
      return new TextDecoder().decode(slice);
    }
    if (major === 4) {
      const len = readUint(ai);
      const arr: unknown[] = [];
      for (let i = 0; i < len; i++) arr.push(readItem());
      return arr;
    }
    if (major === 5) {
      const len = readUint(ai);
      const map = new Map<unknown, unknown>();
      for (let i = 0; i < len; i++) {
        const k = readItem();
        const v = readItem();
        map.set(k, v);
      }
      return map;
    }
    if (major === 6) {
      readUint(ai); // tag number ignored
      return readItem();
    }
    if (major === 7) {
      if (ai === 20) return false;
      if (ai === 21) return true;
      if (ai === 22) return null;
      if (ai === 23) return undefined;
      throw new Error(`Unsupported CBOR simple value: ${ai}`);
    }
    throw new Error(`Unsupported CBOR major type: ${major}`);
  };

  return readItem();
}

function readUint32BE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] << 24) >>> 0) +
    (bytes[offset + 1] << 16) +
    (bytes[offset + 2] << 8) +
    bytes[offset + 3]
  );
}

function readUint16BE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] << 8) | bytes[offset + 1];
}

async function sha256Bytes(data: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return new Uint8Array(digest);
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

function encodeDerLen(len: number): Uint8Array {
  if (len < 0x80) return new Uint8Array([len]);
  if (len < 0x100) return new Uint8Array([0x81, len]);
  return new Uint8Array([0x82, (len >> 8) & 0xff, len & 0xff]);
}

function concatBytes(...chunks: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const buffer = new ArrayBuffer(total);
  const out = new Uint8Array(buffer);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

async function coseKeyToSpki(coseMap: Map<unknown, unknown>): Promise<{
  algorithm: number;
  spkiBytes: Uint8Array<ArrayBuffer>;
}> {
  const kty = coseMap.get(1);
  const alg = coseMap.get(3);

  // EC2 P-256 (ES256, alg = -7)
  if (kty === 2 && alg === -7) {
    const crv = coseMap.get(-1);
    const x = coseMap.get(-2);
    const y = coseMap.get(-3);
    if (crv !== 1 || !(x instanceof Uint8Array) || !(y instanceof Uint8Array)) {
      throw new Error('Invalid EC2 P-256 COSE public key.');
    }
    if (x.length !== 32 || y.length !== 32) {
      throw new Error('Invalid EC2 P-256 coordinate length.');
    }
    // Import via JWK and export standard SPKI for uniform storage & verification
    const jwk: JsonWebKey = {
      kty: 'EC',
      crv: 'P-256',
      x: bytesToBase64Url(x),
      y: bytesToBase64Url(y),
      ext: true,
    };
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      {name: 'ECDSA', namedCurve: 'P-256'},
      true,
      ['verify']
    );
    const spki = await crypto.subtle.exportKey('spki', key);
    return {algorithm: -7, spkiBytes: new Uint8Array(spki)};
  }

  // RSA (RS256, alg = -257)
  if (kty === 3 && alg === -257) {
    const n = coseMap.get(-1);
    const e = coseMap.get(-2);
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) {
      throw new Error('Invalid RSA COSE public key.');
    }
    const jwk: JsonWebKey = {
      kty: 'RSA',
      n: bytesToBase64Url(n),
      e: bytesToBase64Url(e),
      alg: 'RS256',
      ext: true,
    };
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk,
      {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
      true,
      ['verify']
    );
    const spki = await crypto.subtle.exportKey('spki', key);
    return {algorithm: -257, spkiBytes: new Uint8Array(spki)};
  }

  throw new Error(`Unsupported WebAuthn public key algorithm (kty=${String(kty)}, alg=${String(alg)}).`);
}

function parseClientData(clientDataB64: string): {
  type: string;
  challenge: string;
  origin: string;
  rawBytes: Uint8Array<ArrayBuffer>;
} {
  const rawBytes = base64UrlToBytes(clientDataB64);
  const text = new TextDecoder().decode(rawBytes);
  const parsed = JSON.parse(text) as {type?: string; challenge?: string; origin?: string};
  if (!parsed?.type || !parsed?.challenge || !parsed?.origin) {
    throw new Error('Malformed WebAuthn clientDataJSON.');
  }
  return {
    type: parsed.type,
    challenge: parsed.challenge,
    origin: parsed.origin.replace(/\/+$/, ''),
    rawBytes,
  };
}

/**
 * Converts a DER-encoded ECDSA signature (produced by WebAuthn authenticators)
 * into raw IEEE P1363 (r || s, 64 bytes) required by Web Crypto `subtle.verify`.
 */
function derEcdsaToP1363(der: Uint8Array): Uint8Array<ArrayBuffer> {
  if (der.length === 64) {
    const buf = new ArrayBuffer(64);
    const out = new Uint8Array(buf);
    out.set(der);
    return out;
  }
  if (der[0] !== 0x30) throw new Error('Invalid DER signature header.');
  let offset = 2;
  if (der[1] & 0x80) offset += der[1] & 0x7f;

  if (der[offset++] !== 0x02) throw new Error('Invalid DER r integer marker.');
  const rLen = der[offset++];
  const rSlice = der.slice(offset, offset + rLen);
  offset += rLen;

  if (der[offset++] !== 0x02) throw new Error('Invalid DER s integer marker.');
  const sLen = der[offset++];
  const sSlice = der.slice(offset, offset + sLen);

  const pad32 = (bytes: Uint8Array): Uint8Array => {
    const trimmed = bytes.length > 32 && bytes[0] === 0 ? bytes.slice(bytes.length - 32) : bytes;
    const out = new Uint8Array(32);
    if (trimmed.length > 32) throw new Error('DER integer exceeds 32 bytes.');
    out.set(trimmed, 32 - trimmed.length);
    return out;
  };

  return concatBytes(pad32(rSlice), pad32(sSlice));
}

// ---------- Public Verification APIs ----------

export async function verifyWebAuthnRegistration(
  payload: WebAuthnRegistrationPayload,
  expected: {
    challenge: string;
    expectedOrigin: string;
    expectedRpId: string;
  }
): Promise<VerificationResult<VerifiedCredential>> {
  try {
    if (!payload?.id || !payload?.response?.clientDataJSON || !payload?.response?.attestationObject) {
      return {ok: false, error: 'Missing required WebAuthn registration fields.'};
    }
    const clientData = parseClientData(payload.response.clientDataJSON);
    if (clientData.type !== 'webauthn.create') {
      return {ok: false, error: 'Unexpected WebAuthn ceremony type (expected webauthn.create).'};
    }
    if (clientData.challenge !== expected.challenge) {
      return {ok: false, error: 'WebAuthn challenge mismatch.'};
    }
    if (clientData.origin !== expected.expectedOrigin.replace(/\/+$/, '')) {
      return {ok: false, error: `WebAuthn origin mismatch (${clientData.origin}).`};
    }

    const attBytes = base64UrlToBytes(payload.response.attestationObject);
    const attObj = decodeCbor(attBytes);
    if (!(attObj instanceof Map)) {
      return {ok: false, error: 'Malformed WebAuthn attestationObject.'};
    }
    const authData = attObj.get('authData');
    if (!(authData instanceof Uint8Array) || authData.length < 55) {
      return {ok: false, error: 'Authenticator data is missing or truncated.'};
    }

    const rpIdHash = authData.slice(0, 32);
    const rpInput = encoder.encode(expected.expectedRpId);
    const rpCopy = new Uint8Array(new ArrayBuffer(rpInput.length));
    rpCopy.set(rpInput);
    const expectedRpIdHash = await sha256Bytes(rpCopy);
    if (!bytesEqual(rpIdHash, expectedRpIdHash)) {
      return {ok: false, error: 'WebAuthn rpIdHash verification failed.'};
    }

    const flags = authData[32];
    const userPresent = (flags & 0x01) !== 0;
    const attestedDataIncluded = (flags & 0x40) !== 0;
    if (!userPresent) {
      return {ok: false, error: 'Device authenticator did not confirm user presence.'};
    }
    if (!attestedDataIncluded) {
      return {ok: false, error: 'Attestation data does not include a public key credential.'};
    }

    const signCount = readUint32BE(authData, 33);
    const credIdLen = readUint16BE(authData, 53);
    if (authData.length < 55 + credIdLen + 1) {
      return {ok: false, error: 'Truncated attested credential data.'};
    }
    const credIdBytes = authData.slice(55, 55 + credIdLen);
    const credentialId = bytesToBase64Url(credIdBytes);
    if (payload.id !== credentialId && payload.rawId !== credentialId) {
      return {ok: false, error: 'Credential ID does not match attested credential ID.'};
    }

    const coseBytes = authData.slice(55 + credIdLen);
    const coseObj = decodeCbor(coseBytes);
    if (!(coseObj instanceof Map)) {
      return {ok: false, error: 'Invalid COSE public key format.'};
    }

    const {algorithm, spkiBytes} = await coseKeyToSpki(coseObj);
    const transports = Array.isArray(payload.response.transports)
      ? payload.response.transports.filter((t) => typeof t === 'string').slice(0, 8)
      : [];

    return {
      ok: true,
      value: {
        credentialId,
        publicKeySpkiB64: bytesToBase64Url(spkiBytes),
        algorithm,
        signCount,
        transports,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'WebAuthn registration verification failed.',
    };
  }
}

export async function verifyWebAuthnAssertion(
  payload: WebAuthnAssertionPayload,
  stored: {
    credentialId: string;
    publicKeySpkiB64: string;
    algorithm: number;
    signCount: number;
  },
  expected: {
    challenge: string;
    expectedOrigin: string;
    expectedRpId: string;
  }
): Promise<VerificationResult<{newSignCount: number}>> {
  try {
    if (
      !payload?.id ||
      !payload?.response?.clientDataJSON ||
      !payload?.response?.authenticatorData ||
      !payload?.response?.signature
    ) {
      return {ok: false, error: 'Missing required WebAuthn assertion fields.'};
    }
    if (payload.id !== stored.credentialId) {
      return {ok: false, error: 'Credential ID does not match registered trusted device.'};
    }

    const clientData = parseClientData(payload.response.clientDataJSON);
    if (clientData.type !== 'webauthn.get') {
      return {ok: false, error: 'Unexpected WebAuthn ceremony type (expected webauthn.get).'};
    }
    if (clientData.challenge !== expected.challenge) {
      return {ok: false, error: 'WebAuthn challenge mismatch.'};
    }
    if (clientData.origin !== expected.expectedOrigin.replace(/\/+$/, '')) {
      return {ok: false, error: `WebAuthn origin mismatch (${clientData.origin}).`};
    }

    const authData = base64UrlToBytes(payload.response.authenticatorData);
    if (authData.length < 37) {
      return {ok: false, error: 'Authenticator data is truncated.'};
    }

    const rpIdHash = authData.slice(0, 32);
    const rpInput = encoder.encode(expected.expectedRpId);
    const rpCopy = new Uint8Array(new ArrayBuffer(rpInput.length));
    rpCopy.set(rpInput);
    const expectedRpIdHash = await sha256Bytes(rpCopy);
    if (!bytesEqual(rpIdHash, expectedRpIdHash)) {
      return {ok: false, error: 'WebAuthn rpIdHash verification failed.'};
    }

    const flags = authData[32];
    if ((flags & 0x01) === 0) {
      return {ok: false, error: 'Authenticator did not confirm user presence.'};
    }

    const newSignCount = readUint32BE(authData, 33);
    // Reject cloned authenticator regressions when sign counters are active
    if (stored.signCount > 0 && newSignCount <= stored.signCount) {
      return {
        ok: false,
        error: 'Device signature counter did not advance. Possible cloned credential rejected.',
      };
    }

    const clientDataHash = await sha256Bytes(clientData.rawBytes);
    const signedData = concatBytes(authData, clientDataHash);
    const spkiBytes = base64UrlToBytes(stored.publicKeySpkiB64);
    const rawSig = base64UrlToBytes(payload.response.signature);

    let verified = false;
    if (stored.algorithm === -7) {
      const key = await crypto.subtle.importKey(
        'spki',
        spkiBytes,
        {name: 'ECDSA', namedCurve: 'P-256'},
        false,
        ['verify']
      );
      const p1363Sig = derEcdsaToP1363(rawSig);
      verified = await crypto.subtle.verify(
        {name: 'ECDSA', hash: 'SHA-256'},
        key,
        p1363Sig,
        signedData
      );
    } else if (stored.algorithm === -257) {
      const key = await crypto.subtle.importKey(
        'spki',
        spkiBytes,
        {name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256'},
        false,
        ['verify']
      );
      verified = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, rawSig, signedData);
    } else {
      return {ok: false, error: `Unsupported stored key algorithm: ${stored.algorithm}`};
    }

    if (!verified) {
      return {ok: false, error: 'Cryptographic device signature verification failed.'};
    }

    return {ok: true, value: {newSignCount}};
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'WebAuthn assertion verification failed.',
    };
  }
}

export function resolveRpIdFromOrigin(originUrl: string): string {
  const parsed = new URL(originUrl);
  return parsed.hostname.toLowerCase();
}

export function dummyHelperEncodeDerLenRef(len: number): Uint8Array {
  return encodeDerLen(len);
}
