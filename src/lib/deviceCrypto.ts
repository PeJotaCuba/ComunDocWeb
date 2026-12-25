import { sha256FromBytes, sha256FromText } from './sha256.ts';

const EXCLUDED_CANONICAL_KEYS = new Set(['sessionToken', 'operationGrant']);

function getSubtleCrypto(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error(
      'Este navegador no soporta WebCrypto necesario para la identidad de dispositivo.'
    );
  }
  return subtle;
}

export function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  const base64 =
    typeof globalThis.btoa === 'function'
      ? globalThis.btoa(binary)
      : Buffer.from(bytes).toString('base64');
  return base64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function base64UrlToBytes(base64url: string): Uint8Array {
  const normalized = base64url.replace(/-/g, '+').replace(/_/g, '/');
  const padded =
    normalized + '='.repeat((4 - (normalized.length % 4 || 4)) % 4);
  if (typeof globalThis.atob === 'function') {
    const binary = globalThis.atob(padded);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(padded, 'base64'));
}

function canonicalizeValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'boolean' || typeof value === 'string') return value;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error('No se puede canonicalizar un número no finito en argsHash.');
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) =>
      item === undefined ? null : canonicalizeValue(item)
    );
  }
  if (typeof value === 'object') {
    const source = value as Record<string, unknown>;
    const sortedKeys = Object.keys(source).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    const sorted: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = source[key];
      if (entry === undefined) continue;
      sorted[key] = canonicalizeValue(entry);
    }
    return sorted;
  }
  throw new Error(`Tipo no soportado en JSON canónico: ${typeof value}`);
}

/**
 * Serializa parámetros de una mutación en JSON canónico UTF-8:
 * - Claves de objetos ordenadas lexicográficamente de forma recursiva
 * - Orden de arrays preservado
 * - Propiedades `undefined` omitidas
 * - Excluye `sessionToken` y `operationGrant` en nivel superior
 */
export function canonicalizeOperationArgs(
  args: Record<string, unknown>
): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(args)) {
    if (EXCLUDED_CANONICAL_KEYS.has(key)) continue;
    if (args[key] === undefined) continue;
    filtered[key] = args[key];
  }
  return JSON.stringify(canonicalizeValue(filtered));
}

export async function computeOperationArgsHash(
  args: Record<string, unknown>
): Promise<string> {
  const canonicalJson = canonicalizeOperationArgs(args);
  return sha256FromText(canonicalJson);
}

export interface GeneratedDeviceIdentity {
  privateKey: CryptoKey;
  publicKey: CryptoKey;
  publicKeyJwk: string;
  deviceId: string;
  createdAt: number;
}

export async function computeDeviceIdFromPublicKey(
  publicKey: CryptoKey
): Promise<string> {
  const subtle = getSubtleCrypto();
  const spki = await subtle.exportKey('spki', publicKey);
  return sha256FromBytes(new Uint8Array(spki));
}

export async function generateDeviceIdentity(): Promise<GeneratedDeviceIdentity> {
  const subtle = getSubtleCrypto();
  const keyPair = await subtle.generateKey(
    { name: 'ECDSA', namedCurve: 'P-256' },
    false, // clave privada estrictamente NO exportable
    ['sign', 'verify']
  );

  if (keyPair.privateKey.extractable) {
    throw new Error('La clave privada del dispositivo no debe ser exportable.');
  }

  const [publicJwkObj, deviceId] = await Promise.all([
    subtle.exportKey('jwk', keyPair.publicKey),
    computeDeviceIdFromPublicKey(keyPair.publicKey),
  ]);

  return {
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicKeyJwk: JSON.stringify(publicJwkObj),
    deviceId,
    createdAt: Date.now(),
  };
}

/**
 * Firma el texto UTF-8 exacto del desafío usando ECDSA P-256 / SHA-256.
 * WebCrypto produce firma raw IEEE-P1363 (r || s, 64 bytes) codificada en base64url.
 */
export async function signChallengeUtf8(
  privateKey: CryptoKey,
  challenge: string
): Promise<string> {
  const subtle = getSubtleCrypto();
  const challengeBytes = new TextEncoder().encode(challenge);
  const rawSignature = await subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    privateKey,
    challengeBytes
  );
  const signatureBytes = new Uint8Array(rawSignature);
  if (signatureBytes.byteLength !== 64) {
    throw new Error(
      `Longitud de firma IEEE-P1363 inesperada: ${signatureBytes.byteLength} bytes.`
    );
  }
  return bytesToBase64Url(signatureBytes);
}

/**
 * Verificación auxiliar de firma raw IEEE-P1363 base64url contra JWK público.
 */
export async function verifyChallengeSignature(
  publicKeyJwk: string,
  challenge: string,
  signatureBase64Url: string
): Promise<boolean> {
  const subtle = getSubtleCrypto();
  const parsedJwk = JSON.parse(publicKeyJwk) as JsonWebKey;
  const pubKey = await subtle.importKey(
    'jwk',
    parsedJwk,
    { name: 'ECDSA', namedCurve: 'P-256' },
    true,
    ['verify']
  );
  const sigBytes = base64UrlToBytes(signatureBase64Url);
  const sigCopy = new Uint8Array(sigBytes.byteLength);
  sigCopy.set(sigBytes);
  const msgBytes = new TextEncoder().encode(challenge);
  return subtle.verify(
    { name: 'ECDSA', hash: 'SHA-256' },
    pubKey,
    sigCopy.buffer,
    msgBytes
  );
}
