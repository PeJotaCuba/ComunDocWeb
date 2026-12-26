import { ConvexError, v } from "convex/values";
import { internalMutation, internalQuery } from "./_generated/server";
import {
  concreteCredentialTypeValidator,
  deviceChallengePurposeValidator,
} from "./schema";
import {
  computeNextFailedAttempt,
  isLoginLocked,
  isSessionActive,
  MAX_ADMIN_ACTIVE_DEVICES,
  normalizeUsername,
  resolveMaxActiveDevices,
  sanitizeDeviceLabel,
  SESSION_TTL_MS,
  validateMaxActiveDevices,
} from "./lib/securityRules";
import { requireAdminSession, sha256Hex } from "./lib/authGuard";

/**
 * Obtiene un administrador por nombre de usuario (uso interno exclusivo del servidor).
 */
export const getAdminByUsername = internalQuery({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    return await ctx.db
      .query("adminUsers")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
  },
});

/**
 * Obtiene el estado de intentos de inicio de sesión para un usuario (uso interno).
 */
export const getLoginAttemptState = internalQuery({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    return await ctx.db
      .query("adminLoginAttempts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
  },
});

/**
 * Resumen no sensible del estado de enrolamiento y cambio de contraseña inicial.
 */
export const getAdminDeviceSecuritySummary = internalQuery({
  args: {},
  handler: async (ctx) => {
    const admins = await ctx.db.query("adminUsers").collect();
    const activeAdmins = admins.filter((a) => a.isActive);
    const activeDevices = (await ctx.db.query("adminDevices").collect()).filter(
      (d) => d.status === "active",
    );
    const primaryAdmin = activeAdmins[0] ?? admins[0] ?? null;

    return {
      deviceEnrolled: activeDevices.length > 0,
      activeDeviceCount: activeDevices.length,
      maxActiveDevices: resolveMaxActiveDevices(primaryAdmin?.maxActiveDevices),
      mustChangePassword: activeAdmins.some((a) => a.mustChangePassword),
    };
  },
});

/**
 * Inicialización de uso único del administrador inicial `admin`.
 * Nunca sobrescribe un administrador existente ni permite reutilizar el secreto de arranque.
 */
export const createBootstrapAdminIfAbsent = internalMutation({
  args: {
    username: v.string(),
    passwordHash: v.string(),
    passwordSalt: v.string(),
    hashAlgorithm: v.literal("scrypt-v1"),
  },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    const existing = await ctx.db
      .query("adminUsers")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();

    if (existing) {
      return { created: false as const, adminId: existing._id };
    }

    const now = Date.now();
    const adminId = await ctx.db.insert("adminUsers", {
      username: normalized,
      passwordHash: args.passwordHash,
      passwordSalt: args.passwordSalt,
      hashAlgorithm: args.hashAlgorithm,
      mustChangePassword: true,
      bootstrapConsumedAt: now,
      role: "admin",
      isActive: true,
      createdAt: now,
      updatedAt: now,
    });

    return { created: true as const, adminId };
  },
});

/**
 * Registra un intento fallido de acceso aplicando la ventana de límite y bloqueo temporal.
 */
export const recordFailedLoginAttempt = internalMutation({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    const now = Date.now();
    const existing = await ctx.db
      .query("adminLoginAttempts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();

    const next = computeNextFailedAttempt(existing, now);

    if (existing) {
      await ctx.db.patch(existing._id, {
        attemptCount: next.attemptCount,
        windowStartAt: next.windowStartAt,
        lockedUntil: next.lockedUntil,
        updatedAt: now,
      });
    } else {
      await ctx.db.insert("adminLoginAttempts", {
        username: normalized,
        attemptCount: next.attemptCount,
        windowStartAt: next.windowStartAt,
        lockedUntil: next.lockedUntil,
        updatedAt: now,
      });
    }

    return {
      locked: next.locked,
      lockedUntil: next.lockedUntil ?? null,
    };
  },
});

/**
 * Limpia el contador de intentos fallidos tras un acceso correcto.
 */
export const clearLoginAttempts = internalMutation({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    const existing = await ctx.db
      .query("adminLoginAttempts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
    if (existing) {
      await ctx.db.delete(existing._id);
    }
  },
});

/**
 * Crea una nueva sesión administrativa guardando únicamente el hash SHA-256 del token.
 */
export const createSession = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    tokenHash: v.string(),
    deviceId: v.optional(v.string()),
    origin: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const expiresAt = now + SESSION_TTL_MS;
    await ctx.db.insert("adminSessions", {
      adminId: args.adminId,
      tokenHash: args.tokenHash,
      deviceId: args.deviceId,
      origin: args.origin,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });
    return { expiresAt };
  },
});

/**
 * Consulta una sesión activa por hash de token (uso interno).
 * Verifica también que si está vinculada a un dispositivo, este siga activo.
 */
export const getActiveSessionInfo = internalQuery({
  args: { tokenHash: v.string() },
  handler: async (ctx, args) => {
    const session = await ctx.db
      .query("adminSessions")
      .withIndex("by_token_hash", (q) => q.eq("tokenHash", args.tokenHash))
      .unique();

    const now = Date.now();
    if (!session || !isSessionActive(session, now)) return null;

    const admin = await ctx.db.get(session.adminId);
    if (!admin || !admin.isActive) return null;

    let devicePublicKeyJwk: string | null = null;
    if (session.deviceId) {
      const activeDevices = await ctx.db
        .query("adminDevices")
        .withIndex("by_admin_status", (q) =>
          q.eq("adminId", admin._id).eq("status", "active"),
        )
        .collect();
      const matchingDevice = activeDevices.find(
        (device) => device.deviceId === session.deviceId,
      );
      if (!matchingDevice) {
        return null;
      }
      devicePublicKeyJwk = matchingDevice.publicKeyJwk;
    }

    return {
      adminId: admin._id,
      username: admin.username,
      passwordHash: admin.passwordHash,
      passwordSalt: admin.passwordSalt,
      pinHash: admin.pinHash ?? null,
      pinSalt: admin.pinSalt ?? null,
      mustChangePassword: admin.mustChangePassword,
      passwordChangedAt: admin.passwordChangedAt ?? null,
      pinConfigured: Boolean(admin.pinHash && admin.pinSalt),
      passwordConfigured: Boolean(admin.passwordHash && admin.passwordSalt),
      sessionId: session._id,
      expiresAt: session.expiresAt,
      deviceId: session.deviceId ?? null,
      origin: session.origin ?? null,
      devicePublicKeyJwk,
    };
  },
});

/**
 * Comprueba si un usuario está actualmente bloqueado temporalmente.
 */
export const checkLockStatus = internalQuery({
  args: { username: v.string() },
  handler: async (ctx, args) => {
    const normalized = normalizeUsername(args.username);
    const state = await ctx.db
      .query("adminLoginAttempts")
      .withIndex("by_username", (q) => q.eq("username", normalized))
      .unique();
    const now = Date.now();
    return {
      locked: isLoginLocked(state, now),
      lockedUntil: state?.lockedUntil ?? null,
    };
  },
});

/**
 * Revoca una sesión concreta (cierre de sesión).
 */
export const revokeSessionByToken = internalMutation({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    const verified = await requireAdminSession(ctx, args.sessionToken, {
      requirePasswordChanged: false,
    });
    await ctx.db.patch(verified.session._id, {
      revokedAt: Date.now(),
    });
    return { revoked: true };
  },
});

/**
 * Actualiza el hash de contraseña del administrador, desactiva `mustChangePassword`
 * y revoca todas las sesiones previas (compatibilidad de transición).
 */
export const updatePasswordAndRotateSessions = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    passwordHash: v.string(),
    passwordSalt: v.string(),
    hashAlgorithm: v.literal("scrypt-v1"),
    newSessionTokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    await ctx.db.patch(args.adminId, {
      passwordHash: args.passwordHash,
      passwordSalt: args.passwordSalt,
      hashAlgorithm: args.hashAlgorithm,
      mustChangePassword: false,
      passwordChangedAt: now,
      updatedAt: now,
    });

    const sessions = await ctx.db
      .query("adminSessions")
      .withIndex("by_admin_active", (q) =>
        q.eq("adminId", args.adminId).eq("revokedAt", undefined),
      )
      .collect();

    for (const s of sessions) {
      await ctx.db.patch(s._id, { revokedAt: now });
    }

    const expiresAt = now + SESSION_TTL_MS;
    await ctx.db.insert("adminSessions", {
      adminId: args.adminId,
      tokenHash: args.newSessionTokenHash,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });

    return { expiresAt, passwordChangedAt: now };
  },
});

/**
 * Crea un reto efímero de autenticación o recuperación de dispositivo.
 */
export const createDeviceChallenge = internalMutation({
  args: {
    username: v.string(),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    origin: v.string(),
    purpose: deviceChallengePurposeValidator,
    challenge: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const challengeId = await ctx.db.insert("adminDeviceChallenges", {
      username: normalizeUsername(args.username),
      deviceId: args.deviceId,
      publicKeyJwk: args.publicKeyJwk,
      origin: args.origin,
      purpose: args.purpose,
      challenge: args.challenge,
      expiresAt: args.expiresAt,
      createdAt: now,
    });
    return { challengeId };
  },
});

/**
 * Consulta un reto de dispositivo vigente (sin consumirlo aún).
 */
export const getDeviceChallengeById = internalQuery({
  args: { challengeId: v.id("adminDeviceChallenges") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.challengeId);
  },
});

/**
 * Consume atómicamente un reto de dispositivo verificando usuario, dispositivo, origen y expiración.
 */
export const consumeDeviceChallenge = internalMutation({
  args: {
    challengeId: v.id("adminDeviceChallenges"),
    username: v.string(),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    origin: v.string(),
    purpose: deviceChallengePurposeValidator,
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.challengeId);
    const now = Date.now();
    if (!record || record.usedAt !== undefined || record.expiresAt <= now) {
      throw new ConvexError({
        code: "INVALID_CHALLENGE",
        message: "El desafío criptográfico expiró o ya fue utilizado.",
      });
    }

    if (
      record.username !== normalizeUsername(args.username) ||
      record.deviceId !== args.deviceId ||
      record.publicKeyJwk !== args.publicKeyJwk ||
      record.origin !== args.origin ||
      record.purpose !== args.purpose
    ) {
      throw new ConvexError({
        code: "CHALLENGE_MISMATCH",
        message: "El desafío no corresponde a este navegador o propósito.",
      });
    }

    await ctx.db.patch(record._id, { usedAt: now });
    return { challenge: record.challenge };
  },
});

/**
 * Valida o enrola el navegador dentro del límite configurado (1 a 3 dispositivos)
 * y crea una sesión vinculada a su identidad criptográfica.
 */
export const enrollDeviceAndCreateSession = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    origin: v.string(),
    confirmEnrollment: v.boolean(),
    tokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const admin = await ctx.db.get(args.adminId);
    if (!admin || !admin.isActive) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Cuenta administrativa inactiva.",
      });
    }

    const maxActiveDevices = resolveMaxActiveDevices(admin.maxActiveDevices);
    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();

    const currentDevice =
      activeDevices.find((device) => device.deviceId === args.deviceId) ?? null;

    if (currentDevice) {
      await ctx.db.patch(currentDevice._id, {
        lastUsedAt: now,
        allowedOrigin: args.origin,
      });
    } else {
      if (activeDevices.length >= maxActiveDevices) {
        throw new ConvexError({
          code: "DEVICE_LIMIT_REACHED",
          message: `DEVICE_LIMIT_REACHED: Ya hay ${activeDevices.length} de ${maxActiveDevices} navegador(es) autorizado(s) activo(s). Revoca alguno desde otro navegador vinculado o usa la recuperación de 22 dígitos.`,
        });
      }
      if (!args.confirmEnrollment) {
        throw new ConvexError({
          code: "ENROLLMENT_REQUIRED",
          message:
            "ENROLLMENT_REQUIRED: Este navegador aún no está registrado en los dispositivos autorizados.",
        });
      }

      const allAdminDevices = await ctx.db
        .query("adminDevices")
        .withIndex("by_admin_status", (q) => q.eq("adminId", args.adminId))
        .collect();
      const defaultLabel = `Navegador ${allAdminDevices.length + 1}`;

      await ctx.db.insert("adminDevices", {
        adminId: args.adminId,
        deviceId: args.deviceId,
        publicKeyJwk: args.publicKeyJwk,
        label: defaultLabel,
        allowedOrigin: args.origin,
        status: "active",
        enrolledAt: now,
        lastUsedAt: now,
      });
    }

    const expiresAt = now + SESSION_TTL_MS;
    await ctx.db.insert("adminSessions", {
      adminId: args.adminId,
      tokenHash: args.tokenHash,
      deviceId: args.deviceId,
      origin: args.origin,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });

    return { expiresAt };
  },
});

/**
 * Revoca los navegadores previos y todas las sesiones activas tras validar la clave
 * de recuperación de 22 dígitos, vincula el nuevo navegador y crea una sesión nueva.
 */
export const revokeDevicesAndCreateSession = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    origin: v.string(),
    tokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();

    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();
    for (const dev of activeDevices) {
      await ctx.db.patch(dev._id, {
        status: "revoked",
        revokedAt: now,
        revokedReason: "device_recovery",
      });
    }

    const activeSessions = await ctx.db
      .query("adminSessions")
      .withIndex("by_admin_active", (q) =>
        q.eq("adminId", args.adminId).eq("revokedAt", undefined),
      )
      .collect();
    for (const s of activeSessions) {
      await ctx.db.patch(s._id, { revokedAt: now });
    }

    await ctx.db.insert("adminDevices", {
      adminId: args.adminId,
      deviceId: args.deviceId,
      publicKeyJwk: args.publicKeyJwk,
      label: "Navegador recuperado",
      allowedOrigin: args.origin,
      status: "active",
      enrolledAt: now,
      lastUsedAt: now,
    });

    const expiresAt = now + SESSION_TTL_MS;
    await ctx.db.insert("adminSessions", {
      adminId: args.adminId,
      tokenHash: args.tokenHash,
      deviceId: args.deviceId,
      origin: args.origin,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });

    return { expiresAt };
  },
});

/**
 * Crea un reto efímero para autorizar una mutación privilegiada concreta.
 */
export const createOperationChallenge = internalMutation({
  args: {
    sessionId: v.id("adminSessions"),
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    origin: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    challenge: v.string(),
    expiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const now = Date.now();
    const challengeId = await ctx.db.insert("adminOperationChallenges", {
      sessionId: args.sessionId,
      adminId: args.adminId,
      deviceId: args.deviceId,
      origin: args.origin,
      operation: args.operation,
      argsHash: args.argsHash,
      challenge: args.challenge,
      expiresAt: args.expiresAt,
      createdAt: now,
    });
    return { challengeId };
  },
});

export const getOperationChallengeById = internalQuery({
  args: { challengeId: v.id("adminOperationChallenges") },
  handler: async (ctx, args) => {
    return await ctx.db.get(args.challengeId);
  },
});

/**
 * Consume atómicamente el reto de operación verificando sesión, dispositivo, origen,
 * operación y argsHash, y registra el hash del operationGrant de un solo uso.
 */
export const consumeOperationChallengeAndCreateGrant = internalMutation({
  args: {
    challengeId: v.id("adminOperationChallenges"),
    sessionId: v.id("adminSessions"),
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    origin: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    grantHash: v.string(),
    grantExpiresAt: v.number(),
  },
  handler: async (ctx, args) => {
    const record = await ctx.db.get(args.challengeId);
    const now = Date.now();
    if (!record || record.usedAt !== undefined || record.expiresAt <= now) {
      throw new ConvexError({
        code: "INVALID_CHALLENGE",
        message: "El reto de autorización expiró o ya fue utilizado.",
      });
    }

    if (
      record.sessionId !== args.sessionId ||
      record.adminId !== args.adminId ||
      record.deviceId !== args.deviceId ||
      record.origin !== args.origin ||
      record.operation !== args.operation ||
      record.argsHash !== args.argsHash
    ) {
      throw new ConvexError({
        code: "CHALLENGE_MISMATCH",
        message: "La firma no corresponde a la operación o sesión actual.",
      });
    }

    await ctx.db.patch(record._id, { usedAt: now });
    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();
    const matchedDevice = activeDevices.find((d) => d.deviceId === args.deviceId);
    if (matchedDevice) {
      await ctx.db.patch(matchedDevice._id, { lastUsedAt: now });
    }
    await ctx.db.insert("adminOperationGrants", {
      grantHash: args.grantHash,
      sessionId: args.sessionId,
      adminId: args.adminId,
      deviceId: args.deviceId,
      origin: args.origin,
      operation: args.operation,
      argsHash: args.argsHash,
      expiresAt: args.grantExpiresAt,
      createdAt: now,
    });

    return { granted: true };
  },
});

/**
 * Consume el operationGrant de `adminAuth:updateCredential`, actualiza contraseña o PIN
 * de forma independiente y rota las sesiones del dispositivo autorizado.
 */
export const consumeGrantAndUpdateCredential = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    sessionId: v.id("adminSessions"),
    deviceId: v.string(),
    origin: v.string(),
    operationGrant: v.string(),
    expectedArgsHash: v.string(),
    newCredentialType: concreteCredentialTypeValidator,
    newHashHex: v.string(),
    newSaltHex: v.string(),
    newSessionTokenHash: v.string(),
  },
  handler: async (ctx, args) => {
    const grantHash = await sha256Hex(args.operationGrant.trim());
    const grantRecord = await ctx.db
      .query("adminOperationGrants")
      .withIndex("by_grant_hash", (q) => q.eq("grantHash", grantHash))
      .unique();

    const now = Date.now();
    if (!grantRecord || grantRecord.usedAt !== undefined || grantRecord.expiresAt <= now) {
      throw new ConvexError({
        code: "INVALID_OPERATION_GRANT",
        message: "La autorización de operación expiró o ya fue utilizada.",
      });
    }

    if (
      grantRecord.sessionId !== args.sessionId ||
      grantRecord.adminId !== args.adminId ||
      grantRecord.deviceId !== args.deviceId ||
      grantRecord.origin !== args.origin ||
      grantRecord.operation !== "adminAuth:updateCredential" ||
      grantRecord.argsHash !== args.expectedArgsHash
    ) {
      throw new ConvexError({
        code: "OPERATION_GRANT_MISMATCH",
        message: "El grant firmado no coincide con esta actualización de credencial.",
      });
    }

    const admin = await ctx.db.get(args.adminId);
    if (!admin || !admin.isActive) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Cuenta administrativa inactiva.",
      });
    }

    await ctx.db.patch(grantRecord._id, { usedAt: now });

    if (args.newCredentialType === "pin") {
      await ctx.db.patch(args.adminId, {
        pinHash: args.newHashHex,
        pinSalt: args.newSaltHex,
        pinHashAlgorithm: "scrypt-v1",
        pinChangedAt: now,
        updatedAt: now,
      });
    } else {
      await ctx.db.patch(args.adminId, {
        passwordHash: args.newHashHex,
        passwordSalt: args.newSaltHex,
        hashAlgorithm: "scrypt-v1",
        mustChangePassword: false,
        passwordChangedAt: now,
        updatedAt: now,
      });
    }

    const activeSessions = await ctx.db
      .query("adminSessions")
      .withIndex("by_admin_active", (q) =>
        q.eq("adminId", args.adminId).eq("revokedAt", undefined),
      )
      .collect();
    for (const s of activeSessions) {
      await ctx.db.patch(s._id, { revokedAt: now });
    }

    const expiresAt = now + SESSION_TTL_MS;
    await ctx.db.insert("adminSessions", {
      adminId: args.adminId,
      tokenHash: args.newSessionTokenHash,
      deviceId: args.deviceId,
      origin: args.origin,
      createdAt: now,
      expiresAt,
      lastSeenAt: now,
    });

    const refreshedAdmin = await ctx.db.get(args.adminId);
    return {
      expiresAt,
      mustChangePassword: refreshedAdmin?.mustChangePassword ?? false,
      passwordChangedAt: refreshedAdmin?.passwordChangedAt ?? null,
      pinConfigured: Boolean(refreshedAdmin?.pinHash && refreshedAdmin?.pinSalt),
      passwordConfigured: Boolean(
        refreshedAdmin?.passwordHash && refreshedAdmin?.passwordSalt,
      ),
    };
  },
});

/**
 * Lista los navegadores vinculados (activos y revocados recientes) sin exponer claves públicas completas.
 */
export const listDevicesByAdmin = internalQuery({
  args: {
    adminId: v.id("adminUsers"),
    currentDeviceId: v.string(),
  },
  handler: async (ctx, args) => {
    const admin = await ctx.db.get(args.adminId);
    if (!admin || !admin.isActive) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Cuenta administrativa inactiva.",
      });
    }

    const maxActiveDevices = resolveMaxActiveDevices(admin.maxActiveDevices);
    const allDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) => q.eq("adminId", args.adminId))
      .collect();

    const sorted = allDevices.sort((a, b) => {
      if (a.status !== b.status) {
        return a.status === "active" ? -1 : 1;
      }
      if (a.deviceId === args.currentDeviceId && b.deviceId !== args.currentDeviceId) {
        return -1;
      }
      if (b.deviceId === args.currentDeviceId && a.deviceId !== args.currentDeviceId) {
        return 1;
      }
      return b.lastUsedAt - a.lastUsedAt;
    });

    const activeDeviceCount = sorted.filter((d) => d.status === "active").length;

    return {
      maxActiveDevices,
      maxAllowedLimit: MAX_ADMIN_ACTIVE_DEVICES as 3,
      activeDeviceCount,
      currentDeviceId: args.currentDeviceId,
      devices: sorted.map((d) => ({
        deviceId: d.deviceId,
        label: d.label ?? "Navegador autorizado",
        allowedOrigin: d.allowedOrigin,
        status: d.status,
        enrolledAt: d.enrolledAt,
        lastUsedAt: d.lastUsedAt,
        revokedAt: d.revokedAt ?? null,
        revokedReason: d.revokedReason ?? null,
        isCurrent: d.deviceId === args.currentDeviceId,
      })),
    };
  },
});

async function consumeScopedOperationGrant(
  ctx: {
    db: any;
  },
  args: {
    adminId: any;
    sessionId: any;
    deviceId: string;
    origin: string;
    operationGrant: string;
    operation: string;
    expectedArgsHash: string;
  },
) {
  const grantHash = await sha256Hex(args.operationGrant.trim());
  const grantRecord = await ctx.db
    .query("adminOperationGrants")
    .withIndex("by_grant_hash", (q: any) => q.eq("grantHash", grantHash))
    .unique();

  const now = Date.now();
  if (!grantRecord || grantRecord.usedAt !== undefined || grantRecord.expiresAt <= now) {
    throw new ConvexError({
      code: "INVALID_OPERATION_GRANT",
      message: "La autorización de operación expiró o ya fue utilizada.",
    });
  }

  if (
    grantRecord.sessionId !== args.sessionId ||
    grantRecord.adminId !== args.adminId ||
    grantRecord.deviceId !== args.deviceId ||
    grantRecord.origin !== args.origin ||
    grantRecord.operation !== args.operation ||
    grantRecord.argsHash !== args.expectedArgsHash
  ) {
    throw new ConvexError({
      code: "OPERATION_GRANT_MISMATCH",
      message: "La autorización criptográfica no corresponde a esta operación o sesión.",
    });
  }

  await ctx.db.patch(grantRecord._id, { usedAt: now });
  return now;
}

/**
 * Consume un operationGrant firmado, revoca opcionalmente los navegadores seleccionados
 * y actualiza el límite máximo permitido (1, 2 o 3).
 */
export const consumeGrantAndApplyDeviceLimit = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    sessionId: v.id("adminSessions"),
    deviceId: v.string(),
    origin: v.string(),
    operationGrant: v.string(),
    expectedArgsHash: v.string(),
    maxActiveDevices: v.number(),
    revokeDeviceIds: v.optional(v.array(v.string())),
  },
  handler: async (ctx, args) => {
    const limitCheck = validateMaxActiveDevices(args.maxActiveDevices);
    if (!limitCheck.ok) {
      throw new ConvexError({
        code: limitCheck.code,
        message: limitCheck.message,
      });
    }

    const admin = await ctx.db.get(args.adminId);
    if (!admin || !admin.isActive) {
      throw new ConvexError({
        code: "UNAUTHORIZED",
        message: "Cuenta administrativa inactiva.",
      });
    }

    const revokeSet = new Set(
      (args.revokeDeviceIds ?? []).map((id) => id.trim()).filter(Boolean),
    );
    if (revokeSet.has(args.deviceId)) {
      throw new ConvexError({
        code: "CANNOT_REVOKE_CURRENT_DEVICE",
        message:
          "No puedes revocar el navegador que estás usando ahora desde esta misma sesión.",
      });
    }

    const now = await consumeScopedOperationGrant(ctx, {
      adminId: args.adminId,
      sessionId: args.sessionId,
      deviceId: args.deviceId,
      origin: args.origin,
      operationGrant: args.operationGrant,
      operation: "adminAuth:updateDeviceLimit",
      expectedArgsHash: args.expectedArgsHash,
    });

    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();

    const remainingActive = activeDevices.filter((d) => !revokeSet.has(d.deviceId));
    if (remainingActive.length > limitCheck.limit) {
      throw new ConvexError({
        code: "DEVICE_LIMIT_EXCEEDED",
        message: `Actualmente hay ${activeDevices.length} navegadores activos y quedarían ${remainingActive.length}. Selecciona qué navegadores revocar para no superar el límite de ${limitCheck.limit}.`,
      });
    }

    let revokedCount = 0;
    for (const dev of activeDevices) {
      if (!revokeSet.has(dev.deviceId)) continue;
      await ctx.db.patch(dev._id, {
        status: "revoked",
        revokedAt: now,
        revokedReason: "admin_limit_selection",
      });
      revokedCount += 1;
    }

    if (revokeSet.size > 0) {
      const activeSessions = await ctx.db
        .query("adminSessions")
        .withIndex("by_admin_active", (q) =>
          q.eq("adminId", args.adminId).eq("revokedAt", undefined),
        )
        .collect();
      for (const s of activeSessions) {
        if (s.deviceId && revokeSet.has(s.deviceId)) {
          await ctx.db.patch(s._id, { revokedAt: now });
        }
      }
    }

    await ctx.db.patch(args.adminId, {
      maxActiveDevices: limitCheck.limit,
      updatedAt: now,
    });

    return {
      maxActiveDevices: limitCheck.limit,
      activeDeviceCount: remainingActive.length,
      revokedCount,
    };
  },
});

/**
 * Consume un operationGrant firmado y revoca un navegador autorizado específico y sus sesiones.
 */
export const consumeGrantAndRevokeDevice = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    sessionId: v.id("adminSessions"),
    deviceId: v.string(),
    origin: v.string(),
    operationGrant: v.string(),
    expectedArgsHash: v.string(),
    targetDeviceId: v.string(),
  },
  handler: async (ctx, args) => {
    const targetId = args.targetDeviceId.trim();
    if (!targetId) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "Falta el identificador del navegador a revocar.",
      });
    }
    if (targetId === args.deviceId) {
      throw new ConvexError({
        code: "CANNOT_REVOKE_CURRENT_DEVICE",
        message:
          "No puedes revocar el navegador que estás usando ahora desde esta misma sesión.",
      });
    }

    const now = await consumeScopedOperationGrant(ctx, {
      adminId: args.adminId,
      sessionId: args.sessionId,
      deviceId: args.deviceId,
      origin: args.origin,
      operationGrant: args.operationGrant,
      operation: "adminAuth:revokeAuthorizedDevice",
      expectedArgsHash: args.expectedArgsHash,
    });

    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();

    const targets = activeDevices.filter((d) => d.deviceId === targetId);
    if (targets.length === 0) {
      throw new ConvexError({
        code: "DEVICE_NOT_FOUND",
        message: "Ese navegador ya no está activo o no pertenece a esta cuenta.",
      });
    }

    for (const dev of targets) {
      await ctx.db.patch(dev._id, {
        status: "revoked",
        revokedAt: now,
        revokedReason: "admin_revoked",
      });
    }

    const activeSessions = await ctx.db
      .query("adminSessions")
      .withIndex("by_admin_active", (q) =>
        q.eq("adminId", args.adminId).eq("revokedAt", undefined),
      )
      .collect();
    for (const s of activeSessions) {
      if (s.deviceId === targetId) {
        await ctx.db.patch(s._id, { revokedAt: now });
      }
    }

    return {
      revokedDeviceId: targetId,
      activeDeviceCount: activeDevices.length - targets.length,
    };
  },
});

/**
 * Consume un operationGrant firmado y actualiza el alias legible de un navegador activo.
 */
export const consumeGrantAndRenameDevice = internalMutation({
  args: {
    adminId: v.id("adminUsers"),
    sessionId: v.id("adminSessions"),
    deviceId: v.string(),
    origin: v.string(),
    operationGrant: v.string(),
    expectedArgsHash: v.string(),
    targetDeviceId: v.string(),
    label: v.string(),
  },
  handler: async (ctx, args) => {
    const targetId = args.targetDeviceId.trim();
    const cleanedLabel = sanitizeDeviceLabel(args.label);
    if (!targetId || !cleanedLabel) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "El identificador y el nombre del navegador son obligatorios.",
      });
    }

    await consumeScopedOperationGrant(ctx, {
      adminId: args.adminId,
      sessionId: args.sessionId,
      deviceId: args.deviceId,
      origin: args.origin,
      operationGrant: args.operationGrant,
      operation: "adminAuth:renameAuthorizedDevice",
      expectedArgsHash: args.expectedArgsHash,
    });

    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", args.adminId).eq("status", "active"),
      )
      .collect();

    const matches = activeDevices.filter((d) => d.deviceId === targetId);
    if (matches.length === 0) {
      throw new ConvexError({
        code: "DEVICE_NOT_FOUND",
        message: "No se encontró el navegador activo seleccionado.",
      });
    }

    for (const dev of matches) {
      await ctx.db.patch(dev._id, { label: cleanedLabel });
    }

    return { targetDeviceId: targetId, label: cleanedLabel };
  },
});
