import { useState, type FormEvent } from 'react';
import { Download } from 'lucide-react';
import {
  OFFICIAL_ICON_PATH,
  type AdminSession,
  type ConcreteCredentialType,
  type CredentialType,
} from '../types/comundoc.ts';
import {
  PASSWORD_MIN_LENGTH,
  PIN_MAX_LENGTH,
  PIN_MIN_LENGTH,
  validatePinInput,
  validateStrongPassword,
} from '../lib/credentialPolicy.ts';
import { formatDateTime } from '../lib/validation.ts';
import type { PWAInstallState } from '../lib/usePWAInstall.ts';

interface SecurityViewProps {
  session: AdminSession;
  allowedOrigin?: string;
  mandatoryPasswordChange?: boolean;
  pwaInstall?: PWAInstallState;
  onUpdateCredential: (params: {
    currentCredential: string;
    currentCredentialType: CredentialType;
    newCredential: string;
    newCredentialType: ConcreteCredentialType;
  }) => Promise<void>;
  onSignOut: () => void;
}

export function SecurityView({
  session,
  allowedOrigin,
  mandatoryPasswordChange = false,
  pwaInstall,
  onUpdateCredential,
  onSignOut,
}: SecurityViewProps) {
  // Estado formulario PIN
  const [pinCurrent, setPinCurrent] = useState('');
  const [pinCurrentType, setPinCurrentType] = useState<CredentialType>('auto');
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');
  const [pinBusy, setPinBusy] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);
  const [pinSuccess, setPinSuccess] = useState<string | null>(null);

  // Estado formulario contraseña
  const [pwdCurrent, setPwdCurrent] = useState('');
  const [pwdCurrentType, setPwdCurrentType] = useState<CredentialType>('auto');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdError, setPwdError] = useState<string | null>(null);
  const [pwdSuccess, setPwdSuccess] = useState<string | null>(null);

  const handlePinSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPinError(null);
    setPinSuccess(null);

    if (!pinCurrent) {
      setPinError('Ingresa tu credencial actual para revalidar la operación.');
      return;
    }
    const fmtErr = validatePinInput(newPin);
    if (fmtErr) {
      setPinError(fmtErr);
      return;
    }
    if (newPin.trim() !== confirmPin.trim()) {
      setPinError('La confirmación del PIN no coincide.');
      return;
    }

    setPinBusy(true);
    try {
      await onUpdateCredential({
        currentCredential: pinCurrent,
        currentCredentialType: pinCurrentType,
        newCredential: newPin.trim(),
        newCredentialType: 'pin',
      });
      setPinCurrent('');
      setNewPin('');
      setConfirmPin('');
      setPinSuccess('PIN actualizado y token de sesión rotado en memoria.');
    } catch (err) {
      setPinError(
        err instanceof Error ? err.message : 'No se pudo actualizar el PIN.'
      );
    } finally {
      setPinBusy(false);
    }
  };

  const handlePasswordSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setPwdError(null);
    setPwdSuccess(null);

    if (!pwdCurrent) {
      setPwdError('Ingresa tu credencial actual para revalidar la operación.');
      return;
    }
    const fmtErr = validateStrongPassword(newPassword);
    if (fmtErr) {
      setPwdError(fmtErr);
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdError('La confirmación de la nueva contraseña no coincide.');
      return;
    }

    setPwdBusy(true);
    try {
      await onUpdateCredential({
        currentCredential: pwdCurrent,
        currentCredentialType: pwdCurrentType,
        newCredential: newPassword,
        newCredentialType: 'password',
      });
      setPwdCurrent('');
      setNewPassword('');
      setConfirmPassword('');
      setPwdSuccess(
        'Contraseña actualizada y token de sesión rotado en memoria.'
      );
    } catch (err) {
      setPwdError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar la contraseña.'
      );
    } finally {
      setPwdBusy(false);
    }
  };

  const passwordCard = (
    <form
      onSubmit={handlePasswordSubmit}
      className="space-y-4 border border-[#E0DBD0] bg-white p-6"
      noValidate
    >
      <div className="space-y-1">
        <h2 className="text-base font-semibold text-[#17202E]">
          {session.passwordConfigured
            ? 'Cambiar contraseña fuerte'
            : 'Añadir contraseña fuerte'}
        </h2>
        <p className="text-xs leading-relaxed text-[#525E70]">
          Mínimo {PASSWORD_MIN_LENGTH} caracteres con mayúscula, minúscula, número
          y símbolo. Cada cambio exige firma criptográfica del navegador.
        </p>
      </div>

      {pwdError && (
        <div
          role="alert"
          className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]"
        >
          {pwdError}
        </div>
      )}

      {pwdSuccess && (
        <div
          role="status"
          className="border border-[#176A45]/25 bg-[#ECF6F0] px-3 py-2 text-xs text-[#176A45]"
        >
          {pwdSuccess}
        </div>
      )}

      <div className="space-y-1.5">
        <label
          htmlFor="sec-pwd-cur-type"
          className="block text-xs font-medium text-[#17202E]"
        >
          Tipo de credencial actual
        </label>
        <select
          id="sec-pwd-cur-type"
          value={pwdCurrentType}
          onChange={(e) => setPwdCurrentType(e.target.value as CredentialType)}
          disabled={pwdBusy}
          className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
        >
          <option value="auto">Automático</option>
          <option value="password">Contraseña</option>
          <option value="pin">PIN</option>
        </select>
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="sec-pwd-cur"
          className="block text-xs font-medium text-[#17202E]"
        >
          Credencial actual
        </label>
        <input
          id="sec-pwd-cur"
          type="password"
          autoComplete="current-password"
          value={pwdCurrent}
          onChange={(e) => setPwdCurrent(e.target.value)}
          disabled={pwdBusy}
          className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="sec-pwd-new"
          className="block text-xs font-medium text-[#17202E]"
        >
          Nueva contraseña
        </label>
        <input
          id="sec-pwd-new"
          type="password"
          autoComplete="new-password"
          value={newPassword}
          onChange={(e) => setNewPassword(e.target.value)}
          disabled={pwdBusy}
          className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
        />
      </div>

      <div className="space-y-1.5">
        <label
          htmlFor="sec-pwd-confirm"
          className="block text-xs font-medium text-[#17202E]"
        >
          Confirmar nueva contraseña
        </label>
        <input
          id="sec-pwd-confirm"
          type="password"
          autoComplete="new-password"
          value={confirmPassword}
          onChange={(e) => setConfirmPassword(e.target.value)}
          disabled={pwdBusy}
          className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
        />
      </div>

      <button
        type="submit"
        disabled={pwdBusy}
        className="w-full bg-[#0C3168] px-4 py-2 text-sm font-medium text-white hover:bg-[#09244D] disabled:opacity-60"
      >
        {pwdBusy ? 'Firmando y guardando...' : 'Guardar contraseña'}
      </button>
    </form>
  );

  if (mandatoryPasswordChange) {
    return (
      <div className="flex min-h-screen flex-col bg-[#FAF8F4]">
        <header className="border-b border-[#E0DBD0] bg-white px-6 py-3.5">
          <div className="mx-auto flex max-w-5xl items-center justify-between gap-8">
            <div className="flex items-center gap-2.5">
              <img
                src={OFFICIAL_ICON_PATH}
                alt="ComunDoc"
                width={28}
                height={28}
                referrerPolicy="no-referrer"
                className="h-7 w-7 rounded-md object-cover"
              />
              <span className="whitespace-nowrap text-base font-bold tracking-tight text-[#0C3168]">
                ComunDoc Admin
              </span>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              className="border border-[#C9C2B3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
            >
              Cerrar sesión
            </button>
          </div>
        </header>

        <main className="mx-auto flex w-full max-w-lg flex-1 flex-col justify-center gap-4 px-6 py-10">
          <div className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-xs leading-relaxed text-[#8E1F27]">
            El servidor requiere actualizar tu contraseña inicial antes de acceder
            a los documentos.
          </div>
          {passwordCard}
        </main>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="border-b border-[#E0DBD0] pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-[#17202E]">
          Seguridad
        </h1>
        <p className="mt-1 text-sm text-[#525E70]">
          Administra el PIN y la contraseña fuerte de la cuenta. Todas las
          operaciones requieren firma criptográfica del navegador vinculado.
        </p>
      </div>

      <section className="grid grid-cols-1 gap-4 border border-[#E0DBD0] bg-white p-6 md:grid-cols-2 lg:grid-cols-4">
        <div className="space-y-1">
          <p className="text-xs text-[#525E70]">Usuario</p>
          <p className="text-sm font-medium text-[#17202E]">{session.username}</p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-[#525E70]">Credenciales configuradas</p>
          <p className="text-sm text-[#17202E]">
            PIN: <span className="font-medium">{session.pinConfigured ? 'Sí' : 'No'}</span>
            <span aria-hidden="true"> · </span>
            Contraseña:{' '}
            <span className="font-medium">
              {session.passwordConfigured ? 'Sí' : 'No'}
            </span>
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-[#525E70]">Expiración de sesión</p>
          <p className="font-mono text-sm tabular-nums text-[#17202E]">
            {formatDateTime(session.expiresAt)}
          </p>
        </div>
        <div className="space-y-1">
          <p className="text-xs text-[#525E70]">Origen autorizado</p>
          <p className="break-all font-mono text-xs text-[#17202E]">
            {allowedOrigin || '—'}
          </p>
        </div>
        <div className="space-y-1 border-t border-[#E0DBD0] pt-4 md:col-span-2 lg:col-span-4">
          <p className="text-xs text-[#525E70]">
            Navegador vinculado (SHA-256 de SPKI público; la clave privada no es
            exportable)
          </p>
          <p className="break-all font-mono text-xs text-[#17202E]">
            {session.deviceId}
          </p>
        </div>
      </section>

      {pwaInstall && (
        <section className="flex flex-wrap items-center justify-between gap-4 border border-[#E0DBD0] bg-white p-6">
          <div className="max-w-2xl space-y-1">
            <h2 className="text-base font-semibold text-[#17202E]">
              Aplicación instalable (PWA)
            </h2>
            <p className="text-xs leading-relaxed text-[#525E70]">
              {pwaInstall.isStandalone
                ? 'ComunDoc Admin ya se está ejecutando en modo aplicación independiente. La identidad criptográfica del navegador en IndexedDB se conserva en las actualizaciones.'
                : pwaInstall.isIOS
                  ? 'En iOS/Safari, usa el botón Compartir y elige "Añadir a pantalla de inicio" para instalar ComunDoc Admin manteniendo el mismo dominio e identidad del navegador.'
                  : pwaInstall.isInstallable
                    ? 'Puedes instalar ComunDoc Admin como aplicación de escritorio o móvil en este dominio HTTPS conservando el identificador criptográfico actual.'
                    : 'También puedes instalar ComunDoc Admin desde el menú nativo del navegador si ya cumple los requisitos HTTPS. No almacena documentos ni tokens offline.'}
            </p>
            {pwaInstall.installOutcome === 'dismissed' && !pwaInstall.isStandalone && (
              <p className="text-xs text-[#6D7787]">
                Instalación pospuesta. Puedes volver a intentarlo desde aquí o desde la barra del navegador.
              </p>
            )}
          </div>

          <div className="flex items-center gap-3">
            {pwaInstall.isStandalone ? (
              <span className="border border-[#176A45]/25 bg-[#ECF6F0] px-3 py-1.5 text-xs font-medium text-[#176A45]">
                Instalada
              </span>
            ) : pwaInstall.isInstallable ? (
              <button
                type="button"
                disabled={pwaInstall.installing}
                onClick={() => void pwaInstall.triggerInstall()}
                className="inline-flex items-center gap-1.5 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-60"
              >
                <Download className="h-3.5 w-3.5" />
                {pwaInstall.installing ? 'Instalando...' : 'Instalar aplicación'}
              </button>
            ) : null}
          </div>
        </section>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <form
          onSubmit={handlePinSubmit}
          className="space-y-4 border border-[#E0DBD0] bg-white p-6"
          noValidate
        >
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-[#17202E]">
              {session.pinConfigured ? 'Cambiar PIN' : 'Configurar PIN'}
            </h2>
            <p className="text-xs leading-relaxed text-[#525E70]">
              PIN numérico de {PIN_MIN_LENGTH} a {PIN_MAX_LENGTH} dígitos. Se
              revalida tu credencial actual antes de rotar el token.
            </p>
          </div>

          {pinError && (
            <div
              role="alert"
              className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]"
            >
              {pinError}
            </div>
          )}

          {pinSuccess && (
            <div
              role="status"
              className="border border-[#176A45]/25 bg-[#ECF6F0] px-3 py-2 text-xs text-[#176A45]"
            >
              {pinSuccess}
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="sec-pin-cur-type"
              className="block text-xs font-medium text-[#17202E]"
            >
              Tipo de credencial actual
            </label>
            <select
              id="sec-pin-cur-type"
              value={pinCurrentType}
              onChange={(e) =>
                setPinCurrentType(e.target.value as CredentialType)
              }
              disabled={pinBusy}
              className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
            >
              <option value="auto">Automático</option>
              <option value="password">Contraseña</option>
              <option value="pin">PIN</option>
            </select>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sec-pin-cur"
              className="block text-xs font-medium text-[#17202E]"
            >
              Credencial actual
            </label>
            <input
              id="sec-pin-cur"
              type="password"
              autoComplete="current-password"
              value={pinCurrent}
              onChange={(e) => setPinCurrent(e.target.value)}
              disabled={pinBusy}
              className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sec-pin-new"
              className="block text-xs font-medium text-[#17202E]"
            >
              Nuevo PIN ({PIN_MIN_LENGTH}–{PIN_MAX_LENGTH} dígitos)
            </label>
            <input
              id="sec-pin-new"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={newPin}
              onChange={(e) => setNewPin(e.target.value)}
              disabled={pinBusy}
              className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3F0E9]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sec-pin-confirm"
              className="block text-xs font-medium text-[#17202E]"
            >
              Confirmar nuevo PIN
            </label>
            <input
              id="sec-pin-confirm"
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              value={confirmPin}
              onChange={(e) => setConfirmPin(e.target.value)}
              disabled={pinBusy}
              className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3F0E9]"
            />
          </div>

          <button
            type="submit"
            disabled={pinBusy}
            className="w-full bg-[#0C3168] px-4 py-2 text-sm font-medium text-white hover:bg-[#09244D] disabled:opacity-60"
          >
            {pinBusy ? 'Firmando y guardando...' : 'Guardar PIN'}
          </button>
        </form>

        {passwordCard}
      </div>
    </div>
  );
}
