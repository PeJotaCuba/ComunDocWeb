import type { DeviceSecurityStatus } from '../types/comundoc.ts';

export const SECURITY_PENDING_MESSAGE =
  'Seguridad pendiente de configuración del servidor';

export type SecurityGateBlockReason =
  | 'SERVER_UNAVAILABLE'
  | 'NOT_ENFORCED'
  | 'ORIGIN_NOT_CONFIGURED'
  | 'PREVIEW_OR_LOCAL_ORIGIN'
  | 'ORIGIN_MISMATCH'
  | 'INSECURE_ORIGIN';

export interface SecurityGateEvaluation {
  allowed: boolean;
  reason?: SecurityGateBlockReason;
  message?: string;
  detail?: string;
  allowedOrigin?: string;
}

export function normalizeHttpsOrigin(raw?: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.pathname !== '/' && parsed.pathname !== '') return null;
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
 * Compara EXCLUSIVAMENTE contra el `allowedOrigin` exacto devuelto por Convex
 * y rechaza previews efímeros y localhost en producción.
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

  if (
    typeof status.configured !== 'boolean' ||
    typeof status.enforcementEnabled !== 'boolean' ||
    !status.configured ||
    !status.enforcementEnabled
  ) {
    return {
      allowed: false,
      reason: 'NOT_ENFORCED',
      message: SECURITY_PENDING_MESSAGE,
      detail:
        'La protección criptográfica de único navegador no está activa en Convex.',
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
  };
}
