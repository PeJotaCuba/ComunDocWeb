import { ConvexError } from "convex/values";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Doc } from "../_generated/dataModel";
import {
  computeOperationArgsHashWeb,
  DEVICE_ENFORCEMENT_ENV_NAME,
  isSessionActive,
  isStrictDeviceEnforcementEnabled,
} from "./securityRules";

type ReadCtx = QueryCtx | MutationCtx;

/**
 * Calcula SHA-256 en hexadecimal minúscula usando Web Crypto estándar (compatible con Convex V8).
 * Coincide byte a byte con `crypto.createHash("sha256")` en Node.js.
 */
export async function sha256Hex(rawToken: string): Promise<string> {
  const bytes = new TextEncoder().encode(rawToken);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export interface VerifiedAdminContext {
  admin: Doc<"adminUsers">;
  session: Doc<"adminSessions">;
}

function readServerEnv(name: string): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  return process.env[name];
}

/**
 * Verifica que el token de sesión sea válido, no expirado y no revocado.
 * Cuando `requirePasswordChanged` es true (predeterminado), bloquea cualquier
 * gestión o publicación mientras `mustChangePassword` sea true.
 */
export async function requireAdminSession(
  ctx: ReadCtx,
  sessionToken: string,
  options: { requirePasswordChanged?: boolean } = {},
): Promise<VerifiedAdminContext> {
  const requirePasswordChanged = options.requirePasswordChanged ?? true;
  const trimmed = sessionToken.trim();
  if (trimmed.length < 16) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Sesión administrativa inválida o expirada.",
    });
  }

  const tokenHash = await sha256Hex(trimmed);
  const session = await ctx.db
    .query("adminSessions")
    .withIndex("by_token_hash", (q) => q.eq("tokenHash", tokenHash))
    .unique();

  const now = Date.now();
  if (!session || !isSessionActive(session, now)) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Sesión administrativa inválida o expirada.",
    });
  }

  const admin = await ctx.db.get(session.adminId);
  if (!admin || !admin.isActive) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Sesión administrativa inválida o expirada.",
    });
  }

  // Si la sesión está vinculada a un navegador autorizado, valida que siga activo (hasta 3 dispositivos)
  if (session.deviceId) {
    const activeDevices = await ctx.db
      .query("adminDevices")
      .withIndex("by_admin_status", (q) =>
        q.eq("adminId", admin._id).eq("status", "active"),
      )
      .collect();
    const isDeviceActive = activeDevices.some(
      (device) => device.deviceId === session.deviceId,
    );
    if (!isDeviceActive) {
      throw new ConvexError({
        code: "DEVICE_REVOKED",
        message: "El navegador asociado a esta sesión fue revocado.",
      });
    }
  } else if (isStrictDeviceEnforcementEnabled(readServerEnv(DEVICE_ENFORCEMENT_ENV_NAME))) {
    throw new ConvexError({
      code: "DEVICE_AUTH_REQUIRED",
      message: "El modo estricto exige una sesión vinculada a un navegador autorizado.",
    });
  }

  if (requirePasswordChanged && admin.mustChangePassword) {
    throw new ConvexError({
      code: "PASSWORD_CHANGE_REQUIRED",
      message:
        "Debes cambiar la contraseña inicial antes de gestionar o publicar contenidos.",
    });
  }

  return { admin, session };
}

/**
 * Protege todas las mutaciones administrativas privilegiadas con:
 * 1) Sesión administrativa activa (y cambio obligatorio de contraseña si aplica).
 * 2) En modo estricto o en sesiones vinculadas a dispositivo (siempre desde Web):
 *    valida y consume atómicamente un `operationGrant` de un solo uso ligado a
 *    `{ sessionId, adminId, deviceId, origin, operation, argsHash }`.
 */
export async function requirePrivilegedMutation(
  ctx: MutationCtx,
  params: {
    sessionToken: string;
    operationGrant?: string;
    operation: string;
    args: Record<string, unknown>;
    requirePasswordChanged?: boolean;
  },
): Promise<VerifiedAdminContext> {
  const verified = await requireAdminSession(ctx, params.sessionToken, {
    requirePasswordChanged: params.requirePasswordChanged ?? true,
  });

  const strict = isStrictDeviceEnforcementEnabled(readServerEnv(DEVICE_ENFORCEMENT_ENV_NAME));
  const sessionBoundToDevice = Boolean(verified.session.deviceId);
  const rawGrant = params.operationGrant?.trim() ?? "";

  if (!strict && !sessionBoundToDevice && !rawGrant) {
    // Transición temporal exclusivamente para clientes sin DeviceAuth antes de activar modo estricto.
    // Toda sesión vinculada por DeviceAuth (Web siempre) exige operationGrant en todas las mutaciones.
    return verified;
  }

  if (!verified.session.deviceId || !verified.session.origin) {
    throw new ConvexError({
      code: "DEVICE_AUTH_REQUIRED",
      message: "Esta operación requiere autenticación criptográfica del navegador autorizado.",
    });
  }

  if (!rawGrant) {
    throw new ConvexError({
      code: "OPERATION_GRANT_REQUIRED",
      message: "Falta la autorización criptográfica de un solo uso (operationGrant).",
    });
  }

  const grantHash = await sha256Hex(rawGrant);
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
    grantRecord.sessionId !== verified.session._id ||
    grantRecord.adminId !== verified.admin._id ||
    grantRecord.deviceId !== verified.session.deviceId ||
    grantRecord.origin !== verified.session.origin ||
    grantRecord.operation !== params.operation
  ) {
    throw new ConvexError({
      code: "OPERATION_GRANT_MISMATCH",
      message: "La autorización criptográfica no corresponde a esta operación o sesión.",
    });
  }

  const expectedArgsHash = await computeOperationArgsHashWeb(params.args);
  if (grantRecord.argsHash !== expectedArgsHash) {
    throw new ConvexError({
      code: "OPERATION_ARGS_MISMATCH",
      message: "Los parámetros firmados no coinciden con la operación solicitada.",
    });
  }

  await ctx.db.patch(grantRecord._id, { usedAt: now });
  return verified;
}

/**
 * Garantiza que un valor de URL sea http/https seguro o esté vacío.
 */
export function assertSafeOptionalUrl(url: string | undefined): void {
  if (!url || url.trim().length === 0) return;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error("Protocolo no permitido");
    }
  } catch {
    throw new ConvexError({
      code: "INVALID_URL",
      message: "La URL de fuente debe utilizar http:// o https://.",
    });
  }
}

/**
 * Exige que una URL opcional de imagen autorizada utilice estrictamente https://.
 */
export function assertSafeOptionalHttpsUrl(url: string | undefined): void {
  if (!url || url.trim().length === 0) return;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:") {
      throw new Error("Protocolo no permitido");
    }
  } catch {
    throw new ConvexError({
      code: "INVALID_IMAGE_URL",
      message: "La URL de imagen autorizada debe utilizar https://.",
    });
  }
}
