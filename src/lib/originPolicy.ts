import type { DeviceLimitValue, DeviceSecurityStatus } from '../types/comundoc.ts';

export const SECURITY_PENDING_MESSAGE =
  'Seguridad pendiente de configuración del servidor';

export type SecurityGateBlockReason =
  | 'SERVER_UNAVAILABLE'
  | 'NOT_CONFIGURED'
  | 'ORIGIN_NOT_CONFIGURED'
  | 'RECOVERY_KEY_NOT_CONFIGURED'
  | 'PREVIEW_OR_LOCAL_ORIGIN'
  | 'ORIGIN_MISMATCH'
  | 'INSECURE_ORIGIN';

export type ServerEnforcementMode = 'strict' | 'transition';

export interface SecurityGateEvaluation {
  allowed: boolean;
  reason?: SecurityGateBlockReason;
  message?: string;
  detail?: string;
  allowedOrigin?: string;
  enforcementMode?: ServerEnforcementMode;
  deviceEnrolled?: boolean;
  activeDeviceCount?: number;
  maxActiveDevices?: DeviceLimitValue;
  mustChangePassword?: boolean;
}

export function normalizeHttpsOrigin(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
    if (parsed.search || parsed.hash) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isEphemeralPreviewOrLocalHost(origin: string): boolean {
  let hostname = '';
  let protocol = '';
  try {
    const parsed = new URL(origin);
    hostname = parsed.hostname.toLowerCase();
    protocol = parsed.protocol;
  } catch {
    return true;
  }

  if (protocol !== 'https:') return true;

  if (
    hostname === 'localhost' ||
    hostname === '127.0.0.1' ||
    hostname === '0.0.0.0' ||
    hostname === '[::1]' ||
    hostname === '::1' ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.run.app')
  ) {
    return true;
  }

  return false;
}

export interface EvaluateOriginOptions {
  /** Exclusivo para pruebas automatizadas aisladas; jamás true en producción. */
  allowLocalhostForIsolatedTest?: boolean;
}

/**
 * Validación fail-closed del entorno y del contrato de seguridad del servidor.
 * Compara EXCLUSIVAMENTE contra `allowedOrigin` exacto devuelto por Convex,
 * exige que `configured === true` (origen + clave de recuperación de 22 dígitos),
 * y rechaza previews efímeros y localhost en producción.
 *
 * En modo transición (`enforcementEnabled: false` con servidor configurado y origen exacto),
 * permite el acceso web únicamente vía DeviceAuth completo + firmas P-256 para facilitar
 * el primer enrolamiento de forma segura sin desactivar ni debilitar el cliente.
 */
export function evaluateDeviceSecurityGate(
  status: DeviceSecurityStatus | null,
  currentOrigin: string,
  fetchError?: string,
  options?: EvaluateOriginOptions
): SecurityGateEvaluation {
  if (fetchError || !status) {
    return {
      allowed: false,
      reason: 'SERVER_UNAVAILABLE',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        fetchError ||
        'El servidor todavía no expone adminAuth:getDeviceSecurityStatus.',
    };
  }

  if (status.allowedOriginConfigured === false) {
    return {
      allowed: false,
      reason: 'ORIGIN_NOT_CONFIGURED',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        'Falta configurar el Secret COMUNDOC_ADMIN_ALLOWED_ORIGIN con el dominio HTTPS definitivo en Convex.',
    };
  }

  if (status.recoveryKeyConfigured === false) {
    return {
      allowed: false,
      reason: 'RECOVERY_KEY_NOT_CONFIGURED',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        'Falta configurar el Secret COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY (22 dígitos) en Convex.',
    };
  }

  if (typeof status.configured !== 'boolean' || !status.configured) {
    return {
      allowed: false,
      reason: 'NOT_CONFIGURED',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        'La configuración obligatoria de DeviceAuth en Convex aún está incompleta.',
    };
  }

  if (!status.allowedOrigin || typeof status.allowedOrigin !== 'string') {
    return {
      allowed: false,
      reason: 'ORIGIN_NOT_CONFIGURED',
      message: SECURITY_PENDING_MESSAGE,
      detail: 'El servidor no devolvió un allowedOrigin definitivo.',
    };
  }

  const allowTestLocal = Boolean(options?.allowLocalhostForIsolatedTest);

  let normalizedAllowed: string | null = null;
  if (allowTestLocal) {
    try {
      normalizedAllowed = new URL(status.allowedOrigin.trim()).origin;
    } catch {
      normalizedAllowed = null;
    }
  } else {
    normalizedAllowed = normalizeHttpsOrigin(status.allowedOrigin);
  }

  if (!normalizedAllowed) {
    return {
      allowed: false,
      reason: 'INSECURE_ORIGIN',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        'El allowedOrigin configurado en el servidor no es un origen HTTPS válido.',
    };
  }

  let normalizedCurrent: string;
  try {
    normalizedCurrent = new URL(currentOrigin).origin;
  } catch {
    return {
      allowed: false,
      reason: 'INSECURE_ORIGIN',
      message: SECURITY_PENDING_MESSAGE,
      detail: 'El origen actual del navegador no es válido.',
    };
  }

  if (!allowTestLocal && isEphemeralPreviewOrLocalHost(normalizedCurrent)) {
    return {
      allowed: false,
      reason: 'PREVIEW_OR_LOCAL_ORIGIN',
      message: 'Acceso administrativo bloqueado en entorno no definitivo',
      detail: `No se permite enrolar ni operar desde preview efímero o localhost (${normalizedCurrent}). Usa el dominio final configurado: ${normalizedAllowed}.`,
      allowedOrigin: normalizedAllowed,
    };
  }

  if (normalizedCurrent !== normalizedAllowed) {
    return {
      allowed: false,
      reason: 'ORIGIN_MISMATCH',
      message: 'Origen no autorizado para acceso administrativo',
      detail: `El origen actual (${normalizedCurrent}) no coincide exactamente con el allowedOrigin del servidor (${normalizedAllowed}).`,
      allowedOrigin: normalizedAllowed,
    };
  }

  return {
    allowed: true,
    allowedOrigin: normalizedAllowed,
    enforcementMode: status.enforcementEnabled ? 'strict' : 'transition',
    deviceEnrolled: status.deviceEnrolled,
    activeDeviceCount: status.activeDeviceCount,
    maxActiveDevices: status.maxActiveDevices,
    mustChangePassword: status.mustChangePassword,
  };
}
