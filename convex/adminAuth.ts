"use node";

import { ConvexError, v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { action } from "./_generated/server";
import { internal } from "./_generated/api";
import {
  concreteCredentialTypeValidator,
  credentialTypeValidator,
  deviceChallengePurposeValidator,
} from "./schema";
import {
  computeDeviceIdFromJwk,
  generateChallengeNonce,
  generateOperationGrant,
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  verifyConstantTimeString,
  verifyEcdsaP256Signature,
  verifyPassword,
} from "./lib/cryptoNode";
import {
  ALLOWED_ORIGIN_ENV_NAME,
  BOOTSTRAP_PASSWORD_ENV_NAME,
  buildUpdateCredentialHashableArgs,
  computeOperationArgsHashWeb,
  DEVICE_CHALLENGE_TTL_MS,
  DEVICE_ENFORCEMENT_ENV_NAME,
  DEVICE_RECOVERY_KEY_ENV_NAME,
  INITIAL_ADMIN_USERNAME,
  isStrictDeviceEnforcementEnabled,
  isValidRecoveryKey,
  isValidSha256Hex,
  normalizeAllowedAdminOrigin,
  normalizePinInput,
  normalizeUsername,
  OPERATION_CHALLENGE_TTL_MS,
  OPERATION_GRANT_TTL_MS,
  validateNewPasswordPolicy,
  validatePinPolicy,
  type ConcreteCredentialType,
  type CredentialType,
} from "./lib/securityRules";

const GENERIC_AUTH_ERROR = "Credenciales inválidas.";
const LOCKED_AUTH_ERROR =
  "Demasiados intentos fallidos. Espera unos minutos antes de reintentar.";

interface AdminAuthSessionPayload {
  sessionToken: string;
  username: string;
  mustChangePassword: boolean;
  expiresAt: number;
  passwordChangedAt: number | null;
}

interface AdminDeviceSessionPayload {
  sessionToken: string;
  username: string;
  mustChangePassword: boolean;
  expiresAt: number;
  passwordChangedAt: number | null;
  deviceId: string;
  pinConfigured: boolean;
  passwordConfigured: boolean;
}

interface AdminAuthUserRecord {
  _id: Id<"adminUsers">;
  username: string;
  passwordHash: string;
  passwordSalt: string;
  pinHash?: string;
  pinSalt?: string;
  mustChangePassword: boolean;
  passwordChangedAt?: number;
  isActive: boolean;
}

interface AdminActiveSessionInfo {
  adminId: Id<"adminUsers">;
  username: string;
  passwordHash: string;
  passwordSalt: string;
  pinHash: string | null;
  pinSalt: string | null;
  mustChangePassword: boolean;
  passwordChangedAt: number | null;
  pinConfigured: boolean;
  passwordConfigured: boolean;
  sessionId: Id<"adminSessions">;
  expiresAt: number;
  deviceId: string | null;
  origin: string | null;
  devicePublicKeyJwk: string | null;
}

export interface DeviceSecurityStatusPayload {
  configured: boolean;
  enforcementEnabled: boolean;
  allowedOriginConfigured: boolean;
  recoveryKeyConfigured: boolean;
  allowedOrigin?: string;
  deviceEnrolled: boolean;
  activeDeviceCount: number;
  maxActiveDevices: 1 | 2 | 3;
  mustChangePassword: boolean;
}

function readDeviceSecurityEnv() {
  const rawAllowedOrigin = process.env[ALLOWED_ORIGIN_ENV_NAME];
  const allowedOrigin = normalizeAllowedAdminOrigin(rawAllowedOrigin);
  const rawRecoveryKey = process.env[DEVICE_RECOVERY_KEY_ENV_NAME]?.trim() ?? "";
  const recoveryKeyConfigured = isValidRecoveryKey(rawRecoveryKey);
  const enforcementEnabled = isStrictDeviceEnforcementEnabled(
    process.env[DEVICE_ENFORCEMENT_ENV_NAME],
  );
  const allowedOriginConfigured = allowedOrigin !== null;
  const configured = allowedOriginConfigured && recoveryKeyConfigured;
  return {
    configured,
    enforcementEnabled,
    allowedOriginConfigured,
    recoveryKeyConfigured,
    allowedOrigin,
    recoveryKey: recoveryKeyConfigured ? rawRecoveryKey : null,
  };
}

function assertDeviceSecurityConfiguredAndOriginAllowed(originInput: string): {
  allowedOrigin: string;
  recoveryKey: string;
  enforcementEnabled: boolean;
} {
  const env = readDeviceSecurityEnv();
  if (!env.allowedOriginConfigured || !env.allowedOrigin) {
    throw new ConvexError({
      code: "ORIGIN_NOT_CONFIGURED",
      message:
        "Falta configurar COMUNDOC_ADMIN_ALLOWED_ORIGIN con un dominio HTTPS definitivo válido en Convex Secrets.",
    });
  }
  if (!env.recoveryKeyConfigured || !env.recoveryKey) {
    throw new ConvexError({
      code: "RECOVERY_KEY_NOT_CONFIGURED",
      message:
        "Falta configurar COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY (22 dígitos) en Convex Secrets.",
    });
  }

  let normalizedRequestOrigin: string;
  try {
    normalizedRequestOrigin = new URL(originInput.trim()).origin;
  } catch {
    throw new ConvexError({
      code: "ORIGIN_NOT_ALLOWED",
      message: "El origen de la solicitud no es válido.",
    });
  }

  if (normalizedRequestOrigin !== env.allowedOrigin) {
    throw new ConvexError({
      code: "ORIGIN_NOT_ALLOWED",
      message: `Origen no autorizado (${normalizedRequestOrigin}).`,
    });
  }

  return {
    allowedOrigin: env.allowedOrigin,
    recoveryKey: env.recoveryKey,
    enforcementEnabled: env.enforcementEnabled,
  };
}

async function verifyAdminCredential(
  admin: {
    passwordHash: string;
    passwordSalt: string;
    pinHash?: string | null;
    pinSalt?: string | null;
  },
  credential: string,
  credentialType: CredentialType,
): Promise<{ valid: boolean; matchedType: ConcreteCredentialType | null }> {
  const trimmedPin = normalizePinInput(credential);
  const hasPin = Boolean(admin.pinHash && admin.pinSalt);

  if (credentialType === "pin") {
    if (!hasPin || !validatePinPolicy(trimmedPin).ok) {
      return { valid: false, matchedType: null };
    }
    const ok = await verifyPassword(trimmedPin, admin.pinHash!, admin.pinSalt!);
    return { valid: ok, matchedType: ok ? "pin" : null };
  }

  if (credentialType === "password") {
    const ok = await verifyPassword(credential, admin.passwordHash, admin.passwordSalt);
    return { valid: ok, matchedType: ok ? "password" : null };
  }

  // Modo automático: prueba PIN primero cuando el formato es 6–12 dígitos y existe PIN configurado
  if (hasPin && validatePinPolicy(trimmedPin).ok) {
    const pinOk = await verifyPassword(trimmedPin, admin.pinHash!, admin.pinSalt!);
    if (pinOk) {
      return { valid: true, matchedType: "pin" };
    }
  }

  const pwdOk = await verifyPassword(credential, admin.passwordHash, admin.passwordSalt);
  return { valid: pwdOk, matchedType: pwdOk ? "password" : null };
}

/**
 * Consulta pública de estado de seguridad de único navegador (sin exponer secretos).
 */
export const getDeviceSecurityStatus = action({
  args: {},
  handler: async (ctx): Promise<DeviceSecurityStatusPayload> => {
    const env = readDeviceSecurityEnv();
    const summary: {
      deviceEnrolled: boolean;
      activeDeviceCount: number;
      maxActiveDevices: 1 | 2 | 3;
      mustChangePassword: boolean;
    } = await ctx.runQuery(
      internal.adminAuthInternal.getAdminDeviceSecuritySummary,
      {},
    );

    return {
      configured: env.configured,
      enforcementEnabled: env.enforcementEnabled,
      allowedOriginConfigured: env.allowedOriginConfigured,
      recoveryKeyConfigured: env.recoveryKeyConfigured,
      ...(env.allowedOrigin ? { allowedOrigin: env.allowedOrigin } : {}),
      deviceEnrolled: summary.deviceEnrolled,
      activeDeviceCount: summary.activeDeviceCount,
      maxActiveDevices: summary.maxActiveDevices,
      mustChangePassword: summary.mustChangePassword,
    };
  },
});

/**
 * Emite un reto efímero para firmar con la clave ECDSA P-256 del navegador
 * antes de iniciar sesión o recuperar el dispositivo único.
 */
export const beginDeviceChallenge = action({
  args: {
    username: v.string(),
    devicePublicKeyJwk: v.string(),
    origin: v.string(),
    purpose: deviceChallengePurposeValidator,
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    challengeId: string;
    challenge: string;
    expiresAt: number;
    deviceId: string;
  }> => {
    const { allowedOrigin } = assertDeviceSecurityConfiguredAndOriginAllowed(
      args.origin,
    );
    const username = normalizeUsername(args.username);
    if (!username) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "El nombre de usuario es obligatorio.",
      });
    }

    let deviceId: string;
    try {
      deviceId = computeDeviceIdFromJwk(args.devicePublicKeyJwk);
    } catch (err) {
      throw new ConvexError({
        code: "INVALID_DEVICE_KEY",
        message:
          err instanceof Error
            ? err.message
            : "La clave pública del navegador no es válida.",
      });
    }

    const now = Date.now();
    const expiresAt = now + DEVICE_CHALLENGE_TTL_MS;
    const challenge = `comundoc:device:${args.purpose}:${allowedOrigin}:${deviceId}:${generateChallengeNonce()}`;

    const created: { challengeId: Id<"adminDeviceChallenges"> } =
      await ctx.runMutation(internal.adminAuthInternal.createDeviceChallenge, {
        username,
        deviceId,
        publicKeyJwk: args.devicePublicKeyJwk,
        origin: allowedOrigin,
        purpose: args.purpose,
        challenge,
        expiresAt,
      });

    return {
      challengeId: created.challengeId,
      challenge,
      expiresAt,
      deviceId,
    };
  },
});

/**
 * Inicia sesión vinculando la sesión a la identidad criptográfica única del navegador.
 */
export const signInDevice = action({
  args: {
    username: v.string(),
    credential: v.string(),
    credentialType: credentialTypeValidator,
    devicePublicKeyJwk: v.string(),
    origin: v.string(),
    challengeId: v.id("adminDeviceChallenges"),
    signature: v.string(),
    confirmEnrollment: v.boolean(),
  },
  handler: async (ctx, args): Promise<AdminDeviceSessionPayload> => {
    const { allowedOrigin } = assertDeviceSecurityConfiguredAndOriginAllowed(
      args.origin,
    );
    const username = normalizeUsername(args.username);
    if (!username || !args.credential) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: GENERIC_AUTH_ERROR,
      });
    }

    const lockStatus: { locked: boolean; lockedUntil: number | null } =
      await ctx.runQuery(internal.adminAuthInternal.checkLockStatus, {
        username,
      });
    if (lockStatus.locked) {
      throw new ConvexError({
        code: "RATE_LIMITED",
        message: LOCKED_AUTH_ERROR,
      });
    }

    let deviceId: string;
    try {
      deviceId = computeDeviceIdFromJwk(args.devicePublicKeyJwk);
    } catch {
      throw new ConvexError({
        code: "INVALID_DEVICE_KEY",
        message: "La clave pública del dispositivo no es válida.",
      });
    }

    const consumed: { challenge: string } = await ctx.runMutation(
      internal.adminAuthInternal.consumeDeviceChallenge,
      {
        challengeId: args.challengeId,
        username,
        deviceId,
        publicKeyJwk: args.devicePublicKeyJwk,
        origin: allowedOrigin,
        purpose: "login",
      },
    );

    const sigValid = verifyEcdsaP256Signature(
      args.devicePublicKeyJwk,
      consumed.challenge,
      args.signature,
    );
    if (!sigValid) {
      await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: "INVALID_SIGNATURE",
        message: "La firma criptográfica del navegador no es válida.",
      });
    }

    let admin: AdminAuthUserRecord | null = await ctx.runQuery(
      internal.adminAuthInternal.getAdminByUsername,
      { username },
    );

    if (
      !admin &&
      username === INITIAL_ADMIN_USERNAME &&
      args.credentialType !== "pin"
    ) {
      const bootstrapSecret = process.env[BOOTSTRAP_PASSWORD_ENV_NAME];
      if (!bootstrapSecret || bootstrapSecret.trim().length === 0) {
        await ctx.runMutation(
          internal.adminAuthInternal.recordFailedLoginAttempt,
          { username },
        );
        throw new ConvexError({
          code: "BOOTSTRAP_NOT_CONFIGURED",
          message:
            "El servidor no tiene configurada la variable COMUNDOC_ADMIN_BOOTSTRAP_PASSWORD.",
        });
      }

      const expected = await hashPassword(bootstrapSecret);
      const matches = await verifyPassword(
        args.credential,
        expected.hashHex,
        expected.saltHex,
      );
      if (!matches) {
        const failed: { locked: boolean } = await ctx.runMutation(
          internal.adminAuthInternal.recordFailedLoginAttempt,
          { username },
        );
        throw new ConvexError({
          code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
          message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
        });
      }

      await ctx.runMutation(
        internal.adminAuthInternal.createBootstrapAdminIfAbsent,
        {
          username: INITIAL_ADMIN_USERNAME,
          passwordHash: expected.hashHex,
          passwordSalt: expected.saltHex,
          hashAlgorithm: expected.algorithm,
        },
      );

      admin = await ctx.runQuery(internal.adminAuthInternal.getAdminByUsername, {
        username: INITIAL_ADMIN_USERNAME,
      });
    }

    if (!admin || !admin.isActive) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    const credResult = await verifyAdminCredential(
      admin,
      args.credential,
      args.credentialType,
    );
    if (!credResult.valid) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    await ctx.runMutation(internal.adminAuthInternal.clearLoginAttempts, {
      username,
    });

    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);

    const enrolled: { expiresAt: number } = await ctx.runMutation(
      internal.adminAuthInternal.enrollDeviceAndCreateSession,
      {
        adminId: admin._id,
        deviceId,
        publicKeyJwk: args.devicePublicKeyJwk,
        origin: allowedOrigin,
        confirmEnrollment: args.confirmEnrollment,
        tokenHash,
      },
    );

    return {
      sessionToken,
      username: admin.username,
      mustChangePassword: admin.mustChangePassword,
      expiresAt: enrolled.expiresAt,
      passwordChangedAt: admin.passwordChangedAt ?? null,
      deviceId,
      pinConfigured: Boolean(admin.pinHash && admin.pinSalt),
      passwordConfigured: Boolean(admin.passwordHash && admin.passwordSalt),
    };
  },
});

/**
 * Recupera el acceso en un navegador nuevo verificando la clave secreta de 22 dígitos,
 * credencial administrativa vigente y firma P-256. Revoca dispositivo y sesiones previas.
 */
export const recoverDevice = action({
  args: {
    username: v.string(),
    credential: v.string(),
    credentialType: credentialTypeValidator,
    devicePublicKeyJwk: v.string(),
    origin: v.string(),
    challengeId: v.id("adminDeviceChallenges"),
    signature: v.string(),
    recoveryKey: v.string(),
  },
  handler: async (ctx, args): Promise<AdminDeviceSessionPayload> => {
    const { allowedOrigin, recoveryKey: expectedRecoveryKey } =
      assertDeviceSecurityConfiguredAndOriginAllowed(args.origin);
    const username = normalizeUsername(args.username);
    if (!username || !args.credential) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: GENERIC_AUTH_ERROR,
      });
    }

    const lockStatus: { locked: boolean } = await ctx.runQuery(
      internal.adminAuthInternal.checkLockStatus,
      { username },
    );
    if (lockStatus.locked) {
      throw new ConvexError({
        code: "RATE_LIMITED",
        message: LOCKED_AUTH_ERROR,
      });
    }

    let deviceId: string;
    try {
      deviceId = computeDeviceIdFromJwk(args.devicePublicKeyJwk);
    } catch {
      throw new ConvexError({
        code: "INVALID_DEVICE_KEY",
        message: "La clave pública del dispositivo no es válida.",
      });
    }

    const consumed: { challenge: string } = await ctx.runMutation(
      internal.adminAuthInternal.consumeDeviceChallenge,
      {
        challengeId: args.challengeId,
        username,
        deviceId,
        publicKeyJwk: args.devicePublicKeyJwk,
        origin: allowedOrigin,
        purpose: "recover",
      },
    );

    const sigValid = verifyEcdsaP256Signature(
      args.devicePublicKeyJwk,
      consumed.challenge,
      args.signature,
    );
    if (!sigValid) {
      await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: "INVALID_SIGNATURE",
        message: "La firma criptográfica del navegador no es válida.",
      });
    }

    const providedRecovery = args.recoveryKey.replace(/[\s-]+/g, "").trim();
    if (
      !isValidRecoveryKey(providedRecovery) ||
      !verifyConstantTimeString(providedRecovery, expectedRecoveryKey)
    ) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_RECOVERY_KEY",
        message: failed.locked
          ? LOCKED_AUTH_ERROR
          : "La clave de recuperación de 22 dígitos es incorrecta.",
      });
    }

    const admin: AdminAuthUserRecord | null = await ctx.runQuery(
      internal.adminAuthInternal.getAdminByUsername,
      { username },
    );
    if (!admin || !admin.isActive) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    const credResult = await verifyAdminCredential(
      admin,
      args.credential,
      args.credentialType,
    );
    if (!credResult.valid) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    await ctx.runMutation(internal.adminAuthInternal.clearLoginAttempts, {
      username,
    });

    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);

    const recovered: { expiresAt: number } = await ctx.runMutation(
      internal.adminAuthInternal.revokeDevicesAndCreateSession,
      {
        adminId: admin._id,
        deviceId,
        publicKeyJwk: args.devicePublicKeyJwk,
        origin: allowedOrigin,
        tokenHash,
      },
    );

    return {
      sessionToken,
      username: admin.username,
      mustChangePassword: admin.mustChangePassword,
      expiresAt: recovered.expiresAt,
      passwordChangedAt: admin.passwordChangedAt ?? null,
      deviceId,
      pinConfigured: Boolean(admin.pinHash && admin.pinSalt),
      passwordConfigured: Boolean(admin.passwordHash && admin.passwordSalt),
    };
  },
});

/**
 * Emite un reto ligado a una operación concreta y a su `argsHash` canónico.
 */
export const beginOperationChallenge = action({
  args: {
    sessionToken: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    origin: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ challengeId: string; challenge: string; expiresAt: number }> => {
    const { allowedOrigin } = assertDeviceSecurityConfiguredAndOriginAllowed(
      args.origin,
    );

    const trimmedToken = args.sessionToken.trim();
    if (!trimmedToken) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o expirada.",
      });
    }

    const tokenHash = hashSessionToken(trimmedToken);
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );

    if (
      !sessionInfo ||
      !sessionInfo.deviceId ||
      !sessionInfo.devicePublicKeyJwk ||
      sessionInfo.origin !== allowedOrigin
    ) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "La sesión no corresponde a un navegador autorizado activo.",
      });
    }

    const operation = args.operation.trim();
    if (!operation || !isValidSha256Hex(args.argsHash)) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "Parámetros inválidos para reto de operación.",
      });
    }

    if (
      sessionInfo.mustChangePassword &&
      operation !== "adminAuth:updateCredential"
    ) {
      throw new ConvexError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message:
          "Debes cambiar la contraseña inicial antes de autorizar operaciones editoriales.",
      });
    }

    const now = Date.now();
    const expiresAt = now + OPERATION_CHALLENGE_TTL_MS;
    const challenge = `comundoc:op:${operation}:${args.argsHash.toLowerCase()}:${allowedOrigin}:${generateChallengeNonce()}`;

    const created: { challengeId: Id<"adminOperationChallenges"> } =
      await ctx.runMutation(
        internal.adminAuthInternal.createOperationChallenge,
        {
          sessionId: sessionInfo.sessionId,
          adminId: sessionInfo.adminId,
          deviceId: sessionInfo.deviceId,
          origin: allowedOrigin,
          operation,
          argsHash: args.argsHash.toLowerCase(),
          challenge,
          expiresAt,
        },
      );

    return {
      challengeId: created.challengeId,
      challenge,
      expiresAt,
    };
  },
});

/**
 * Verifica la firma P-256 sobre el reto de operación y emite un `operationGrant`
 * de un solo uso vinculado a sesión, dispositivo, origen, operación y `argsHash`.
 */
export const authorizeOperation = action({
  args: {
    sessionToken: v.string(),
    challengeId: v.id("adminOperationChallenges"),
    signature: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    origin: v.string(),
  },
  handler: async (ctx, args): Promise<{ operationGrant: string }> => {
    const { allowedOrigin } = assertDeviceSecurityConfiguredAndOriginAllowed(
      args.origin,
    );

    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );

    if (
      !sessionInfo ||
      !sessionInfo.deviceId ||
      !sessionInfo.devicePublicKeyJwk ||
      sessionInfo.origin !== allowedOrigin
    ) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o dispositivo revocado.",
      });
    }

    const challengeDoc = await ctx.runQuery(
      internal.adminAuthInternal.getOperationChallengeById,
      { challengeId: args.challengeId },
    );

    const now = Date.now();
    if (
      !challengeDoc ||
      challengeDoc.usedAt !== undefined ||
      challengeDoc.expiresAt <= now
    ) {
      throw new ConvexError({
        code: "INVALID_CHALLENGE",
        message: "El reto de operación expiró o ya fue utilizado.",
      });
    }

    const normalizedArgsHash = args.argsHash.trim().toLowerCase();
    const operation = args.operation.trim();

    if (
      challengeDoc.sessionId !== sessionInfo.sessionId ||
      challengeDoc.adminId !== sessionInfo.adminId ||
      challengeDoc.deviceId !== sessionInfo.deviceId ||
      challengeDoc.origin !== allowedOrigin ||
      challengeDoc.operation !== operation ||
      challengeDoc.argsHash !== normalizedArgsHash
    ) {
      throw new ConvexError({
        code: "CHALLENGE_MISMATCH",
        message: "El reto no coincide con la operación, sesión u origen.",
      });
    }

    const sigValid = verifyEcdsaP256Signature(
      sessionInfo.devicePublicKeyJwk,
      challengeDoc.challenge,
      args.signature,
    );
    if (!sigValid) {
      throw new ConvexError({
        code: "INVALID_SIGNATURE",
        message: "La firma criptográfica del navegador no es válida.",
      });
    }

    const operationGrant = generateOperationGrant();
    const grantHash = hashSessionToken(operationGrant);

    await ctx.runMutation(
      internal.adminAuthInternal.consumeOperationChallengeAndCreateGrant,
      {
        challengeId: args.challengeId,
        sessionId: sessionInfo.sessionId,
        adminId: sessionInfo.adminId,
        deviceId: sessionInfo.deviceId,
        origin: allowedOrigin,
        operation,
        argsHash: normalizedArgsHash,
        grantHash,
        grantExpiresAt: now + OPERATION_GRANT_TTL_MS,
      },
    );

    return { operationGrant };
  },
});

/**
 * Actualiza de forma independiente la contraseña fuerte o el PIN del administrador,
 * exigiendo `operationGrant` firmado cuyo `argsHash` cubre `{ currentCredentialType, newCredentialType }`.
 */
export const updateCredential = action({
  args: {
    sessionToken: v.string(),
    operationGrant: v.string(),
    currentCredential: v.string(),
    currentCredentialType: credentialTypeValidator,
    newCredential: v.string(),
    newCredentialType: concreteCredentialTypeValidator,
  },
  handler: async (ctx, args): Promise<AdminDeviceSessionPayload> => {
    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );

    if (
      !sessionInfo ||
      !sessionInfo.deviceId ||
      !sessionInfo.origin
    ) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o sin navegador vinculado.",
      });
    }

    const currentCheck = await verifyAdminCredential(
      sessionInfo,
      args.currentCredential,
      args.currentCredentialType,
    );
    if (!currentCheck.valid) {
      throw new ConvexError({
        code: "INVALID_CURRENT_PASSWORD",
        message: "La credencial actual no es correcta.",
      });
    }

    let preparedCredential = args.newCredential;
    if (args.newCredentialType === "pin") {
      const pinCheck = validatePinPolicy(args.newCredential);
      if (!pinCheck.ok) {
        throw new ConvexError({
          code: pinCheck.code,
          message: pinCheck.message,
        });
      }
      preparedCredential = pinCheck.pin;
      if (sessionInfo.pinHash && sessionInfo.pinSalt) {
        const samePin = await verifyPassword(
          preparedCredential,
          sessionInfo.pinHash,
          sessionInfo.pinSalt,
        );
        if (samePin) {
          throw new ConvexError({
            code: "PIN_REUSED",
            message: "El nuevo PIN debe ser diferente al PIN actual.",
          });
        }
      }
    } else {
      const pwdCheck = validateNewPasswordPolicy(
        args.newCredential,
        sessionInfo.username,
      );
      if (!pwdCheck.ok) {
        throw new ConvexError({
          code: pwdCheck.code,
          message: pwdCheck.message,
        });
      }
      const samePwd = await verifyPassword(
        args.newCredential,
        sessionInfo.passwordHash,
        sessionInfo.passwordSalt,
      );
      if (samePwd) {
        throw new ConvexError({
          code: "PASSWORD_REUSED",
          message: "La nueva contraseña debe ser diferente a la actual.",
        });
      }
    }

    // Regla especial: argsHash de updateCredential se calcula exclusivamente sobre los tipos de credencial
    const expectedArgsHash = await computeOperationArgsHashWeb(
      buildUpdateCredentialHashableArgs({
        currentCredentialType: args.currentCredentialType,
        newCredentialType: args.newCredentialType,
      }),
    );

    const nextHash = await hashPassword(preparedCredential);
    const newSessionToken = generateSessionToken();
    const newSessionTokenHash = hashSessionToken(newSessionToken);

    const rotated: {
      expiresAt: number;
      mustChangePassword: boolean;
      passwordChangedAt: number | null;
      pinConfigured: boolean;
      passwordConfigured: boolean;
    } = await ctx.runMutation(
      internal.adminAuthInternal.consumeGrantAndUpdateCredential,
      {
        adminId: sessionInfo.adminId,
        sessionId: sessionInfo.sessionId,
        deviceId: sessionInfo.deviceId,
        origin: sessionInfo.origin,
        operationGrant: args.operationGrant,
        expectedArgsHash,
        newCredentialType: args.newCredentialType,
        newHashHex: nextHash.hashHex,
        newSaltHex: nextHash.saltHex,
        newSessionTokenHash,
      },
    );

    return {
      sessionToken: newSessionToken,
      username: sessionInfo.username,
      mustChangePassword: rotated.mustChangePassword,
      expiresAt: rotated.expiresAt,
      passwordChangedAt: rotated.passwordChangedAt,
      deviceId: sessionInfo.deviceId,
      pinConfigured: rotated.pinConfigured,
      passwordConfigured: rotated.passwordConfigured,
    };
  },
});

/**
 * Acción heredada protegida para compatibilidad durante transición controlada.
 * Bloqueada completamente cuando `COMUNDOC_ADMIN_DEVICE_ENFORCEMENT` está en modo estricto.
 */
export const signIn = action({
  args: {
    username: v.string(),
    password: v.string(),
  },
  handler: async (ctx, args): Promise<AdminAuthSessionPayload> => {
    if (isStrictDeviceEnforcementEnabled(process.env[DEVICE_ENFORCEMENT_ENV_NAME])) {
      throw new ConvexError({
        code: "DEVICE_AUTH_REQUIRED",
        message:
          "El acceso administrativo exige autenticación criptográfica de navegador único (signInDevice).",
      });
    }

    const username = normalizeUsername(args.username);
    const password = args.password;

    if (!username || !password) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: GENERIC_AUTH_ERROR,
      });
    }

    const lockStatus: { locked: boolean; lockedUntil: number | null } =
      await ctx.runQuery(internal.adminAuthInternal.checkLockStatus, {
        username,
      });
    if (lockStatus.locked) {
      throw new ConvexError({
        code: "RATE_LIMITED",
        message: LOCKED_AUTH_ERROR,
      });
    }

    let admin: AdminAuthUserRecord | null = await ctx.runQuery(
      internal.adminAuthInternal.getAdminByUsername,
      { username },
    );

    if (!admin && username === INITIAL_ADMIN_USERNAME) {
      const bootstrapSecret = process.env[BOOTSTRAP_PASSWORD_ENV_NAME];
      if (!bootstrapSecret || bootstrapSecret.trim().length === 0) {
        await ctx.runMutation(
          internal.adminAuthInternal.recordFailedLoginAttempt,
          { username },
        );
        throw new ConvexError({
          code: "BOOTSTRAP_NOT_CONFIGURED",
          message:
            "El servidor no tiene configurada la variable COMUNDOC_ADMIN_BOOTSTRAP_PASSWORD.",
        });
      }

      const expected = await hashPassword(bootstrapSecret);
      const matches = await verifyPassword(
        password,
        expected.hashHex,
        expected.saltHex,
      );
      if (!matches) {
        const failed: { locked: boolean } = await ctx.runMutation(
          internal.adminAuthInternal.recordFailedLoginAttempt,
          { username },
        );
        throw new ConvexError({
          code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
          message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
        });
      }

      await ctx.runMutation(
        internal.adminAuthInternal.createBootstrapAdminIfAbsent,
        {
          username: INITIAL_ADMIN_USERNAME,
          passwordHash: expected.hashHex,
          passwordSalt: expected.saltHex,
          hashAlgorithm: expected.algorithm,
        },
      );

      admin = await ctx.runQuery(internal.adminAuthInternal.getAdminByUsername, {
        username: INITIAL_ADMIN_USERNAME,
      });
    }

    if (!admin || !admin.isActive) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    const passwordValid = await verifyPassword(
      password,
      admin.passwordHash,
      admin.passwordSalt,
    );
    if (!passwordValid) {
      const failed: { locked: boolean } = await ctx.runMutation(
        internal.adminAuthInternal.recordFailedLoginAttempt,
        { username },
      );
      throw new ConvexError({
        code: failed.locked ? "RATE_LIMITED" : "INVALID_CREDENTIALS",
        message: failed.locked ? LOCKED_AUTH_ERROR : GENERIC_AUTH_ERROR,
      });
    }

    await ctx.runMutation(internal.adminAuthInternal.clearLoginAttempts, {
      username,
    });

    const sessionToken = generateSessionToken();
    const tokenHash = hashSessionToken(sessionToken);
    const createdSession: { expiresAt: number } = await ctx.runMutation(
      internal.adminAuthInternal.createSession,
      {
        adminId: admin._id,
        tokenHash,
      },
    );

    return {
      sessionToken,
      username: admin.username,
      mustChangePassword: admin.mustChangePassword,
      expiresAt: createdSession.expiresAt,
      passwordChangedAt: admin.passwordChangedAt ?? null,
    };
  },
});

/**
 * Acción heredada protegida para transición controlada; bloqueada en modo estricto.
 */
export const changePassword = action({
  args: {
    sessionToken: v.string(),
    currentPassword: v.string(),
    newPassword: v.string(),
  },
  handler: async (ctx, args): Promise<AdminAuthSessionPayload> => {
    if (isStrictDeviceEnforcementEnabled(process.env[DEVICE_ENFORCEMENT_ENV_NAME])) {
      throw new ConvexError({
        code: "DEVICE_AUTH_REQUIRED",
        message:
          "Usa updateCredential con autorización criptográfica del navegador vinculado.",
      });
    }

    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o expirada.",
      });
    }
    if (sessionInfo.deviceId) {
      throw new ConvexError({
        code: "DEVICE_AUTH_REQUIRED",
        message:
          "Las sesiones de navegador único deben actualizar credenciales mediante updateCredential firmado.",
      });
    }

    const currentMatches = await verifyPassword(
      args.currentPassword,
      sessionInfo.passwordHash,
      sessionInfo.passwordSalt,
    );
    if (!currentMatches) {
      throw new ConvexError({
        code: "INVALID_CURRENT_PASSWORD",
        message: "La contraseña actual no es correcta.",
      });
    }

    if (args.currentPassword === args.newPassword) {
      throw new ConvexError({
        code: "PASSWORD_REUSED",
        message: "La nueva contraseña debe ser diferente a la actual.",
      });
    }

    const policy = validateNewPasswordPolicy(
      args.newPassword,
      sessionInfo.username,
    );
    if (!policy.ok) {
      throw new ConvexError({ code: policy.code, message: policy.message });
    }

    const nextHash = await hashPassword(args.newPassword);
    const newSessionToken = generateSessionToken();
    const newSessionTokenHash = hashSessionToken(newSessionToken);

    const rotated: { expiresAt: number; passwordChangedAt: number } =
      await ctx.runMutation(
        internal.adminAuthInternal.updatePasswordAndRotateSessions,
        {
          adminId: sessionInfo.adminId,
          passwordHash: nextHash.hashHex,
          passwordSalt: nextHash.saltHex,
          hashAlgorithm: nextHash.algorithm,
          newSessionTokenHash,
        },
      );

    return {
      sessionToken: newSessionToken,
      username: sessionInfo.username,
      mustChangePassword: false,
      expiresAt: rotated.expiresAt,
      passwordChangedAt: rotated.passwordChangedAt,
    };
  },
});

type SessionStatusResult =
  | { authenticated: false; valid: false }
  | {
      authenticated: true;
      valid: true;
      username: string;
      mustChangePassword: boolean;
      expiresAt: number;
      passwordChangedAt: number | null;
      deviceId: string | null;
      pinConfigured: boolean;
      passwordConfigured: boolean;
    };

/**
 * Consulta el estado de la sesión actual sin exponer datos sensibles.
 */
export const getSessionStatus = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<SessionStatusResult> => {
    const trimmed = args.sessionToken.trim();
    if (!trimmed) return { authenticated: false, valid: false };

    const tokenHash = hashSessionToken(trimmed);
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo) {
      return { authenticated: false, valid: false };
    }
    return {
      authenticated: true,
      valid: true,
      username: sessionInfo.username,
      mustChangePassword: sessionInfo.mustChangePassword,
      expiresAt: sessionInfo.expiresAt,
      passwordChangedAt: sessionInfo.passwordChangedAt,
      deviceId: sessionInfo.deviceId,
      pinConfigured: sessionInfo.pinConfigured,
      passwordConfigured: sessionInfo.passwordConfigured,
    };
  },
});

/**
 * Revoca inmediatamente la sesión actual en el servidor.
 */
export const signOut = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<{ signedOut: true }> => {
    await ctx.runMutation(internal.adminAuthInternal.revokeSessionByToken, {
      sessionToken: args.sessionToken,
    });
    return { signedOut: true };
  },
});

export interface AuthorizedDeviceSummaryPayload {
  deviceId: string;
  label: string;
  allowedOrigin: string;
  status: "active" | "revoked";
  enrolledAt: number;
  lastUsedAt: number;
  revokedAt: number | null;
  revokedReason: string | null;
  isCurrent: boolean;
}

export interface AuthorizedDevicesListPayload {
  maxActiveDevices: 1 | 2 | 3;
  maxAllowedLimit: 3;
  activeDeviceCount: number;
  currentDeviceId: string;
  devices: AuthorizedDeviceSummaryPayload[];
}

/**
 * Lista los navegadores autorizados vinculados a la cuenta administrativa y el límite vigente.
 */
export const listAuthorizedDevices = action({
  args: { sessionToken: v.string() },
  handler: async (ctx, args): Promise<AuthorizedDevicesListPayload> => {
    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo || !sessionInfo.deviceId) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o sin navegador vinculado.",
      });
    }
    if (sessionInfo.mustChangePassword) {
      throw new ConvexError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message:
          "Debes cambiar la contraseña inicial antes de administrar dispositivos.",
      });
    }

    return await ctx.runQuery(internal.adminAuthInternal.listDevicesByAdmin, {
      adminId: sessionInfo.adminId,
      currentDeviceId: sessionInfo.deviceId,
    });
  },
});

/**
 * Configura el límite de navegadores autorizados (1, 2 o 3) y revoca en el mismo paso
 * los navegadores que el administrador decida retirar. Exige `operationGrant`.
 */
export const updateDeviceLimit = action({
  args: {
    sessionToken: v.string(),
    operationGrant: v.string(),
    maxActiveDevices: v.number(),
    revokeDeviceIds: v.optional(v.array(v.string())),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{
    maxActiveDevices: 1 | 2 | 3;
    activeDeviceCount: number;
    revokedCount: number;
  }> => {
    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo || !sessionInfo.deviceId || !sessionInfo.origin) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o sin navegador vinculado.",
      });
    }
    if (sessionInfo.mustChangePassword) {
      throw new ConvexError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message:
          "Debes cambiar la contraseña inicial antes de modificar los límites de acceso.",
      });
    }

    const cleanRevokeIds = args.revokeDeviceIds
      ? args.revokeDeviceIds.map((id) => id.trim()).filter(Boolean)
      : [];

    const hashableArgs: Record<string, unknown> = {
      maxActiveDevices: args.maxActiveDevices,
      ...(cleanRevokeIds.length > 0 ? { revokeDeviceIds: cleanRevokeIds } : {}),
    };
    const expectedArgsHash = await computeOperationArgsHashWeb(hashableArgs);

    return await ctx.runMutation(
      internal.adminAuthInternal.consumeGrantAndApplyDeviceLimit,
      {
        adminId: sessionInfo.adminId,
        sessionId: sessionInfo.sessionId,
        deviceId: sessionInfo.deviceId,
        origin: sessionInfo.origin,
        operationGrant: args.operationGrant,
        expectedArgsHash,
        maxActiveDevices: args.maxActiveDevices,
        ...(cleanRevokeIds.length > 0 ? { revokeDeviceIds: cleanRevokeIds } : {}),
      },
    );
  },
});

/**
 * Revoca un navegador específico de la lista de autorizados y cierra todas sus sesiones activas.
 */
export const revokeAuthorizedDevice = action({
  args: {
    sessionToken: v.string(),
    operationGrant: v.string(),
    targetDeviceId: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ revokedDeviceId: string; activeDeviceCount: number }> => {
    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo || !sessionInfo.deviceId || !sessionInfo.origin) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o sin navegador vinculado.",
      });
    }
    if (sessionInfo.mustChangePassword) {
      throw new ConvexError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message:
          "Debes cambiar la contraseña inicial antes de revocar dispositivos.",
      });
    }

    const expectedArgsHash = await computeOperationArgsHashWeb({
      targetDeviceId: args.targetDeviceId,
    });

    return await ctx.runMutation(
      internal.adminAuthInternal.consumeGrantAndRevokeDevice,
      {
        adminId: sessionInfo.adminId,
        sessionId: sessionInfo.sessionId,
        deviceId: sessionInfo.deviceId,
        origin: sessionInfo.origin,
        operationGrant: args.operationGrant,
        expectedArgsHash,
        targetDeviceId: args.targetDeviceId,
      },
    );
  },
});

/**
 * Asigna un nombre identificable a un navegador autorizado activo (p. ej. "Oficina", "Portátil").
 */
export const renameAuthorizedDevice = action({
  args: {
    sessionToken: v.string(),
    operationGrant: v.string(),
    targetDeviceId: v.string(),
    label: v.string(),
  },
  handler: async (
    ctx,
    args,
  ): Promise<{ targetDeviceId: string; label: string }> => {
    const tokenHash = hashSessionToken(args.sessionToken.trim());
    const sessionInfo: AdminActiveSessionInfo | null = await ctx.runQuery(
      internal.adminAuthInternal.getActiveSessionInfo,
      { tokenHash },
    );
    if (!sessionInfo || !sessionInfo.deviceId || !sessionInfo.origin) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Sesión administrativa inválida o sin navegador vinculado.",
      });
    }
    if (sessionInfo.mustChangePassword) {
      throw new ConvexError({
        code: "PASSWORD_CHANGE_REQUIRED",
        message:
          "Debes cambiar la contraseña inicial antes de renombrar dispositivos.",
      });
    }

    const expectedArgsHash = await computeOperationArgsHashWeb({
      targetDeviceId: args.targetDeviceId,
      label: args.label,
    });

    return await ctx.runMutation(
      internal.adminAuthInternal.consumeGrantAndRenameDevice,
      {
        adminId: sessionInfo.adminId,
        sessionId: sessionInfo.sessionId,
        deviceId: sessionInfo.deviceId,
        origin: sessionInfo.origin,
        operationGrant: args.operationGrant,
        expectedArgsHash,
        targetDeviceId: args.targetDeviceId,
        label: args.label,
      },
    );
  },
});
