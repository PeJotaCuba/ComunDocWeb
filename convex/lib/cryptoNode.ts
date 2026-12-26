"use node";

import {
  createHash,
  createPublicKey,
  randomBytes,
  scrypt as scryptCallback,
  timingSafeEqual,
  verify,
  type JsonWebKey as NodeJsonWebKey,
  type KeyObject,
} from "node:crypto";
import { promisify } from "node:util";

const scrypt = promisify(scryptCallback);

const SCRYPT_KEY_LENGTH = 64;
const SALT_BYTE_LENGTH = 32;
const SESSION_TOKEN_BYTES = 32;
const CHALLENGE_NONCE_BYTES = 24;
const OPERATION_GRANT_BYTES = 32;

export interface PasswordHashResult {
  hashHex: string;
  saltHex: string;
  algorithm: "scrypt-v1";
}

/**
 * Genera un hash con sal aleatoria única usando `scrypt` integrado de Node.js.
 */
export async function hashPassword(plainPassword: string): Promise<PasswordHashResult> {
  const salt = randomBytes(SALT_BYTE_LENGTH);
  const derived = (await scrypt(plainPassword, salt, SCRYPT_KEY_LENGTH)) as Buffer;
  return {
    hashHex: derived.toString("hex"),
    saltHex: salt.toString("hex"),
    algorithm: "scrypt-v1",
  };
}

/**
 * Verifica una contraseña o PIN contra su hash y sal usando comparación en tiempo constante.
 */
export async function verifyPassword(
  plainPassword: string,
  expectedHashHex: string,
  saltHex: string,
): Promise<boolean> {
  if (!plainPassword || !expectedHashHex || !saltHex) return false;
  try {
    const salt = Buffer.from(saltHex, "hex");
    const expected = Buffer.from(expectedHashHex, "hex");
    if (expected.length !== SCRYPT_KEY_LENGTH) return false;
    const derived = (await scrypt(plainPassword, salt, SCRYPT_KEY_LENGTH)) as Buffer;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

/**
 * Compara dos secretos de longitud arbitraria en tiempo constante vía SHA-256.
 */
export function verifyConstantTimeString(provided: string, expected: string): boolean {
  if (!provided || !expected) return false;
  const a = createHash("sha256").update(provided, "utf8").digest();
  const b = createHash("sha256").update(expected, "utf8").digest();
  return timingSafeEqual(a, b);
}

/**
 * Genera un token opaco aleatorio de 256 bits para sesiones administrativas.
 */
export function generateSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

/**
 * Genera un nonce criptográfico para retos de autenticación o autorización.
 */
export function generateChallengeNonce(): string {
  return randomBytes(CHALLENGE_NONCE_BYTES).toString("base64url");
}

/**
 * Genera un grant de un solo uso de 256 bits para mutaciones privilegiadas.
 */
export function generateOperationGrant(): string {
  return randomBytes(OPERATION_GRANT_BYTES).toString("base64url");
}

/**
 * Calcula SHA-256 hexadecimal en minúsculas; en base de datos solo se guarda este hash.
 */
export function hashSessionToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export interface ParsedP256DeviceKey {
  keyObject: KeyObject;
  spkiDer: Buffer;
  deviceId: string;
}

/**
 * Valida estrictamente un JWK público ECDSA P-256 (sin componente privado `d`)
 * y calcula su `deviceId` idéntico al cliente web: SHA-256 hexadecimal en minúsculas
 * de los bytes DER SPKI exportados.
 */
export function parseAndValidateP256PublicKeyJwk(publicKeyJwkJson: string): ParsedP256DeviceKey {
  let parsed: unknown;
  try {
    parsed = JSON.parse(publicKeyJwkJson);
  } catch {
    throw new Error("La clave pública JWK del dispositivo no es un JSON válido.");
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("La clave pública JWK debe ser un objeto válido.");
  }

  const jwk = parsed as NodeJsonWebKey & { d?: unknown };
  if (jwk.kty !== "EC" || jwk.crv !== "P-256") {
    throw new Error("La clave del dispositivo debe ser ECDSA P-256.");
  }
  if (typeof jwk.x !== "string" || typeof jwk.y !== "string" || !jwk.x || !jwk.y) {
    throw new Error("La clave pública P-256 carece de coordenadas válidas.");
  }
  if ("d" in jwk && jwk.d !== undefined) {
    throw new Error("Nunca se debe enviar el componente privado de la clave del dispositivo.");
  }

  const keyObject = createPublicKey({
    key: {
      kty: "EC",
      crv: "P-256",
      x: jwk.x,
      y: jwk.y,
    },
    format: "jwk",
  });

  const spkiDer = keyObject.export({ type: "spki", format: "der" }) as Buffer;
  const deviceId = createHash("sha256").update(spkiDer).digest("hex");
  return { keyObject, spkiDer, deviceId };
}

export function computeDeviceIdFromJwk(publicKeyJwkJson: string): string {
  return parseAndValidateP256PublicKeyJwk(publicKeyJwkJson).deviceId;
}

/**
 * Verifica una firma ECDSA P-256 SHA-256 en formato IEEE-P1363 raw (64 bytes base64url sin `=`)
 * sobre los bytes UTF-8 literales del reto emitido por el servidor.
 */
export function verifyEcdsaP256Signature(
  publicKeyJwkJson: string,
  challengeUtf8: string,
  signatureBase64Url: string,
): boolean {
  try {
    if (!signatureBase64Url || !/^[A-Za-z0-9_-]+$/.test(signatureBase64Url.trim())) {
      return false;
    }
    const signature = Buffer.from(signatureBase64Url.trim(), "base64url");
    if (signature.byteLength !== 64) {
      return false;
    }
    const { keyObject } = parseAndValidateP256PublicKeyJwk(publicKeyJwkJson);
    return verify(
      "sha256",
      Buffer.from(challengeUtf8, "utf8"),
      {
        key: keyObject,
        dsaEncoding: "ieee-p1363",
      },
      signature,
    );
  } catch {
    return false;
  }
}
