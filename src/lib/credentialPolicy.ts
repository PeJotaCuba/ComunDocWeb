export const PIN_MIN_LENGTH = 6;
export const PIN_MAX_LENGTH = 12;
export const PASSWORD_MIN_LENGTH = 12;
export const RECOVERY_KEY_DIGITS = 22;

export function isValidPinFormat(value: string): boolean {
  return /^\d{6,12}$/.test(value.trim());
}

export function validatePinInput(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+$/.test(trimmed)) {
    return 'El PIN debe contener únicamente dígitos numéricos.';
  }
  if (trimmed.length < PIN_MIN_LENGTH || trimmed.length > PIN_MAX_LENGTH) {
    return `El PIN debe tener entre ${PIN_MIN_LENGTH} y ${PIN_MAX_LENGTH} dígitos.`;
  }
  return null;
}

export function validateStrongPassword(value: string): string | null {
  if (value.length < PASSWORD_MIN_LENGTH) {
    return `La contraseña debe tener al menos ${PASSWORD_MIN_LENGTH} caracteres.`;
  }
  if (!/[a-z]/.test(value)) {
    return 'La contraseña debe incluir al menos una letra minúscula.';
  }
  if (!/[A-Z]/.test(value)) {
    return 'La contraseña debe incluir al menos una letra mayúscula.';
  }
  if (!/\d/.test(value)) {
    return 'La contraseña debe incluir al menos un número.';
  }
  if (!/[^A-Za-z0-9]/.test(value)) {
    return 'La contraseña debe incluir al menos un símbolo.';
  }
  return null;
}

export function normalizeRecoveryKey(raw: string): string {
  return raw.replace(/[\s-]+/g, '').trim();
}

export function validateRecoveryKey(raw: string): string | null {
  const normalized = normalizeRecoveryKey(raw);
  if (!/^\d+$/.test(normalized)) {
    return 'La clave de recuperación debe contener solo dígitos numéricos.';
  }
  if (normalized.length !== RECOVERY_KEY_DIGITS) {
    return `La clave de recuperación debe tener exactamente ${RECOVERY_KEY_DIGITS} dígitos.`;
  }
  return null;
}
