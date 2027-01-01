// Browser WebAuthn / Passkey helpers for GOOD PREDICTOR ADMIN trusted device registration and sign-in.
// Converts ArrayBuffers to/from base64url safely with zero external dependencies.

export function bytesToBase64Url(bytes: ArrayBuffer | Uint8Array): string {
  const arr = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = '';
  for (let i = 0; i < arr.length; i += 1) {
    binary += String.fromCharCode(arr[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(b64url: string): Uint8Array<ArrayBuffer> {
  const padLen = (4 - (b64url.length % 4)) % 4;
  const padded = b64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen);
  const binary = atob(padded);
  const buffer = new ArrayBuffer(binary.length);
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.PublicKeyCredential !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(
      navigator.credentials &&
        typeof navigator.credentials.create === 'function' &&
        typeof navigator.credentials.get === 'function'
    )
  );
}

export interface EnrollChallengeResponse {
  challengeId: string;
  challenge: string;
  rp: {name: string; id: string};
  user: {id: string; name: string; displayName: string};
  excludeCredentials?: Array<{type: 'public-key'; id: string}>;
  timeout?: number;
  attestation?: AttestationConveyancePreference;
  authenticatorSelection?: AuthenticatorSelectionCriteria;
  pubKeyCredParams: Array<{type: 'public-key'; alg: number}>;
}

export async function createDevicePasskey(challengeResp: EnrollChallengeResponse) {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys / WebAuthn are not supported in this browser. Use a modern HTTPS browser.');
  }

  const encoder = new TextEncoder();
  const credential = (await navigator.credentials.create({
    publicKey: {
      challenge: base64UrlToBytes(challengeResp.challenge),
      rp: challengeResp.rp,
      user: {
        id: encoder.encode(challengeResp.user.id),
        name: challengeResp.user.name,
        displayName: challengeResp.user.displayName,
      },
      pubKeyCredParams: challengeResp.pubKeyCredParams,
      timeout: challengeResp.timeout ?? 60000,
      attestation: challengeResp.attestation ?? 'none',
      authenticatorSelection: challengeResp.authenticatorSelection ?? {
        userVerification: 'preferred',
        residentKey: 'preferred',
      },
      excludeCredentials: (challengeResp.excludeCredentials ?? []).map((c) => ({
        type: 'public-key' as const,
        id: base64UrlToBytes(c.id),
      })),
    },
  })) as PublicKeyCredential | null;

  if (!credential) {
    throw new Error('Device registration was cancelled.');
  }

  const response = credential.response as AuthenticatorAttestationResponse;
  const transports =
    typeof response.getTransports === 'function' ? response.getTransports() : [];

  return {
    id: credential.id,
    rawId: bytesToBase64Url(credential.rawId),
    type: 'public-key' as const,
    response: {
      clientDataJSON: bytesToBase64Url(response.clientDataJSON),
      attestationObject: bytesToBase64Url(response.attestationObject),
      transports,
    },
  };
}

export interface LoginChallengeResponse {
  challengeId: string;
  challenge: string;
  rpId: string;
  timeout?: number;
  allowCredentials?: Array<{type: 'public-key'; id: string; transports?: string[]}>;
}

export async function assertDevicePasskey(challengeResp: LoginChallengeResponse) {
  if (!isWebAuthnSupported()) {
    throw new Error('Passkeys / WebAuthn are not supported in this browser.');
  }

  const assertion = (await navigator.credentials.get({
    publicKey: {
      challenge: base64UrlToBytes(challengeResp.challenge),
      rpId: challengeResp.rpId,
      timeout: challengeResp.timeout ?? 60000,
      userVerification: 'preferred',
      allowCredentials: (challengeResp.allowCredentials ?? []).map((c) => ({
        type: 'public-key' as const,
        id: base64UrlToBytes(c.id),
        transports: c.transports as AuthenticatorTransport[] | undefined,
      })),
    },
  })) as PublicKeyCredential | null;

  if (!assertion) {
    throw new Error('Device verification was cancelled.');
  }

  const response = assertion.response as AuthenticatorAssertionResponse;
  return {
    id: assertion.id,
    rawId: bytesToBase64Url(assertion.rawId),
    type: 'public-key' as const,
    response: {
      clientDataJSON: bytesToBase64Url(response.clientDataJSON),
      authenticatorData: bytesToBase64Url(response.authenticatorData),
      signature: bytesToBase64Url(response.signature),
      userHandle: response.userHandle ? bytesToBase64Url(response.userHandle) : null,
    },
  };
}
