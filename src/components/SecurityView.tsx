import { useEffect, useState, type FormEvent } from 'react';
import { Download, RefreshCw } from 'lucide-react';
import {
  OFFICIAL_ICON_PATH,
  type AdminSession,
  type AuthorizedDevicesListResult,
  type ConcreteCredentialType,
  type CredentialType,
  type DeviceLimitValue,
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
import type { ServerEnforcementMode } from '../lib/originPolicy.ts';

interface SecurityViewProps {
  session: AdminSession;
  allowedOrigin?: string;
  enforcementMode?: ServerEnforcementMode;
  mandatoryPasswordChange?: boolean;
  pwaInstall?: PWAInstallState;
  devicesData?: AuthorizedDevicesListResult | null;
  devicesLoading?: boolean;
  devicesError?: string;
  onRefreshDevices?: () => void;
  onUpdateDeviceLimit?: (params: {
    maxActiveDevices: DeviceLimitValue;
    revokeDeviceIds?: string[];
  }) => Promise<void>;
  onRevokeDevice?: (targetDeviceId: string) => Promise<void>;
  onRenameDevice?: (targetDeviceId: string, label: string) => Promise<void>;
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
  enforcementMode,
  mandatoryPasswordChange = false,
  pwaInstall,
  devicesData,
  devicesLoading = false,
  devicesError,
  onRefreshDevices,
  onUpdateDeviceLimit,
  onRevokeDevice,
  onRenameDevice,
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

  // Estado gestión de navegadores autorizados (1 a 3)
  const serverLimit: DeviceLimitValue = devicesData?.maxActiveDevices ?? 3;
  const [selectedLimit, setSelectedLimit] = useState<DeviceLimitValue>(serverLimit);
  const [selectedRevokeIds, setSelectedRevokeIds] = useState<string[]>([]);
  const [deviceActionBusy, setDeviceActionBusy] = useState(false);
  const [deviceActionError, setDeviceActionError] = useState<string | null>(null);
  const [deviceActionSuccess, setDeviceActionSuccess] = useState<string | null>(null);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [editingDeviceId, setEditingDeviceId] = useState<string | null>(null);
  const [editingLabel, setEditingLabel] = useState('');
  const [showRevokedHistory, setShowRevokedHistory] = useState(false);

  useEffect(() => {
    setSelectedLimit(devicesData?.maxActiveDevices ?? 3);
    setSelectedRevokeIds([]);
    setConfirmRevokeId(null);
  }, [devicesData]);

  const activeDevices = (devicesData?.devices ?? []).filter(
    (d) => d.status === 'active'
  );
  const revokedDevices = (devicesData?.devices ?? []).filter(
    (d) => d.status === 'revoked'
  );

  const excessDevicesNeeded = Math.max(0, activeDevices.length - selectedLimit);
  const remainingAfterSelection = activeDevices.length - selectedRevokeIds.length;
  const hasLimitOrRevokeChanges =
    selectedLimit !== serverLimit || selectedRevokeIds.length > 0;
  const canApplyLimit =
    Boolean(onUpdateDeviceLimit) &&
    !deviceActionBusy &&
    hasLimitOrRevokeChanges &&
    remainingAfterSelection <= selectedLimit;

  const toggleRevokeSelection = (deviceId: string) => {
    setDeviceActionError(null);
    setDeviceActionSuccess(null);
    setSelectedRevokeIds((prev) =>
      prev.includes(deviceId)
        ? prev.filter((id) => id !== deviceId)
        : [...prev, deviceId]
    );
  };

  const handleApplyDeviceLimit = async () => {
    if (!onUpdateDeviceLimit || !canApplyLimit) return;
    setDeviceActionError(null);
    setDeviceActionSuccess(null);
    setDeviceActionBusy(true);
    try {
      await onUpdateDeviceLimit({
        maxActiveDevices: selectedLimit,
        revokeDeviceIds:
          selectedRevokeIds.length > 0 ? selectedRevokeIds : undefined,
      });
      setSelectedRevokeIds([]);
      setDeviceActionSuccess(
        selectedRevokeIds.length > 0
          ? `Límite actualizado a ${selectedLimit} navegador(es) y ${selectedRevokeIds.length} navegador(es) revocado(s).`
          : `Límite actualizado a ${selectedLimit} navegador(es) autorizado(s).`
      );
    } catch (err) {
      setDeviceActionError(
        err instanceof Error
          ? err.message
          : 'No se pudo actualizar el límite de navegadores.'
      );
    } finally {
      setDeviceActionBusy(false);
    }
  };

  const handleConfirmSingleRevoke = async (targetDeviceId: string) => {
    if (!onRevokeDevice) return;
    setDeviceActionError(null);
    setDeviceActionSuccess(null);
    setDeviceActionBusy(true);
    try {
      await onRevokeDevice(targetDeviceId);
      setConfirmRevokeId(null);
      setDeviceActionSuccess(
        'Navegador revocado. Sus sesiones activas fueron cerradas en el servidor.'
      );
    } catch (err) {
      setDeviceActionError(
        err instanceof Error
          ? err.message
          : 'No se pudo revocar el navegador seleccionado.'
      );
    } finally {
      setDeviceActionBusy(false);
    }
  };

  const handleSaveRename = async (e: FormEvent, targetDeviceId: string) => {
    e.preventDefault();
    if (!onRenameDevice) return;
    const cleaned = editingLabel.replace(/\s+/g, ' ').trim();
    if (!cleaned) {
      setDeviceActionError('El nombre del navegador no puede quedar vacío.');
      return;
    }
    setDeviceActionError(null);
    setDeviceActionSuccess(null);
    setDeviceActionBusy(true);
    try {
      await onRenameDevice(targetDeviceId, cleaned);
      setEditingDeviceId(null);
      setEditingLabel('');
      setDeviceActionSuccess('Nombre del navegador actualizado.');
    } catch (err) {
      setDeviceActionError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar el nombre del navegador.'
      );
    } finally {
      setDeviceActionBusy(false);
    }
  };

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
        <h2 className="font-editorial text-base font-bold text-[#17202E]">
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
      <div className="border-b border-[#E2DDD2] pb-4">
        <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
          Cuenta y dispositivos · DeviceAuth
        </p>
        <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E]">
          Seguridad y navegadores autorizados
        </h1>
        <p className="mt-1 text-sm text-[#4C586A]">
          Gestiona el límite de hasta 3 navegadores activos, revoca accesos y actualiza el PIN o la contraseña fuerte con firma criptográfica.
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
        <div className="space-y-1 border-t border-[#E0DBD0] pt-4 md:col-span-2 lg:col-span-3">
          <p className="text-xs text-[#525E70]">
            Navegador vinculado (SHA-256 de SPKI público; la clave privada no es
            exportable)
          </p>
          <p className="break-all font-mono text-xs text-[#17202E]">
            {session.deviceId}
          </p>
        </div>
        <div className="space-y-1 border-t border-[#E0DBD0] pt-4">
          <p className="text-xs text-[#525E70]">Modo de cumplimiento</p>
          <p className="text-sm font-medium text-[#17202E]">
            {enforcementMode === 'strict'
              ? 'Estricto activo'
              : enforcementMode === 'transition'
                ? 'Transición segura'
                : 'Verificado'}
          </p>
        </div>
      </section>

      {enforcementMode === 'transition' && (
        <div
          role="status"
          className="border border-[#C59B27]/40 bg-[#FDF8EA] px-4 py-3 text-xs leading-relaxed text-[#6E530B]"
        >
          Tu navegador ya está protegido con DeviceAuth. Cuando hayas confirmado el
          acceso desde tu dominio definitivo y actualizado la contraseña inicial, configura{' '}
          <span className="font-mono font-semibold">
            COMUNDOC_ADMIN_DEVICE_ENFORCEMENT=strict
          </span>{' '}
          en los Secrets del proyecto Convex <span className="font-mono">famous-emu-297</span>{' '}
          para bloquear cualquier método heredado en el servidor.
        </div>
      )}

      <section className="space-y-5 border border-[#E2DDD2] bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E2DDD2] pb-4">
          <div className="space-y-1">
            <h2 className="font-editorial text-lg font-bold text-[#17202E]">
              Navegadores autorizados y límite de acceso
            </h2>
            <p className="text-xs leading-relaxed text-[#4C586A]">
              El administrador decide cuántos navegadores pueden usar esta cuenta
              simultáneamente (1, 2 o máximo 3) y cuáles conservar o revocar.
            </p>
          </div>
          <div className="flex items-center gap-3">
            {devicesData && (
              <span className="text-xs font-medium text-[#17202E] tabular-nums">
                {devicesData.activeDeviceCount} de {devicesData.maxActiveDevices}{' '}
                activos · tope máximo 3
              </span>
            )}
            {onRefreshDevices && (
              <button
                type="button"
                onClick={onRefreshDevices}
                disabled={devicesLoading || deviceActionBusy}
                className="inline-flex items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-60"
              >
                <RefreshCw
                  className={`h-3.5 w-3.5 ${devicesLoading ? 'animate-spin' : ''}`}
                />
                Actualizar
              </button>
            )}
          </div>
        </div>

        {(devicesError || deviceActionError) && (
          <div
            role="alert"
            className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]"
          >
            {deviceActionError || devicesError}
          </div>
        )}

        {deviceActionSuccess && (
          <div
            role="status"
            className="border border-[#176A45]/25 bg-[#ECF6F0] px-3 py-2 text-xs text-[#176A45]"
          >
            {deviceActionSuccess}
          </div>
        )}

        <div className="flex flex-wrap items-end justify-between gap-4 border border-[#E0DBD0] bg-[#FAF8F4] p-4">
          <div className="space-y-2">
            <span className="block text-xs font-medium text-[#17202E]">
              Límite permitido de navegadores activos
            </span>
            <div className="inline-grid grid-cols-3 gap-1 bg-[#E7E1D5] p-1">
              {([1, 2, 3] as const).map((limitValue) => (
                <button
                  key={limitValue}
                  type="button"
                  disabled={deviceActionBusy || devicesLoading}
                  onClick={() => {
                    setDeviceActionError(null);
                    setDeviceActionSuccess(null);
                    setSelectedLimit(limitValue);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium transition-colors tabular-nums ${
                    selectedLimit === limitValue
                      ? 'bg-white text-[#0C3168]'
                      : 'text-[#525E70] hover:text-[#17202E]'
                  }`}
                >
                  {limitValue === 1
                    ? '1 navegador'
                    : `${limitValue} navegadores`}
                </button>
              ))}
            </div>
            <p className="text-[11px] leading-relaxed text-[#525E70]">
              {excessDevicesNeeded > 0
                ? `Tienes ${activeDevices.length} navegadores activos. Marca al menos ${excessDevicesNeeded} navegador(es) distinto(s) al actual en la lista para revocar al aplicar el límite de ${selectedLimit}.`
                : 'Al bajar el límite por debajo de los navegadores activos actuales, podrás elegir exactamente cuáles revocar y cuáles conservar.'}
            </p>
          </div>

          <button
            type="button"
            disabled={!canApplyLimit}
            onClick={() => void handleApplyDeviceLimit()}
            className="bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-50"
          >
            {deviceActionBusy
              ? 'Firmando y aplicando...'
              : selectedRevokeIds.length > 0
                ? `Aplicar límite (${selectedLimit}) y revocar (${selectedRevokeIds.length})`
                : `Guardar límite (${selectedLimit})`}
          </button>
        </div>

        {devicesLoading && !devicesData ? (
          <p className="py-4 text-xs text-[#525E70]">
            Cargando navegadores vinculados...
          </p>
        ) : activeDevices.length === 0 ? (
          <p className="py-2 text-xs text-[#525E70]">
            No hay navegadores activos registrados en la respuesta actual.
          </p>
        ) : (
          <div className="divide-y divide-[#E0DBD0] border border-[#E0DBD0]">
            {activeDevices.map((device) => {
              const checkedForRevoke = selectedRevokeIds.includes(device.deviceId);
              const isEditing = editingDeviceId === device.deviceId;
              const isConfirmingRevoke = confirmRevokeId === device.deviceId;

              return (
                <div
                  key={device.deviceId}
                  className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="flex min-w-0 items-start gap-3">
                    <input
                      type="checkbox"
                      aria-label={`Seleccionar ${device.label} para revocar`}
                      disabled={device.isCurrent || deviceActionBusy}
                      checked={checkedForRevoke}
                      onChange={() => toggleRevokeSelection(device.deviceId)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#C9363F] disabled:opacity-40"
                    />
                    <div className="min-w-0 space-y-1">
                      {isEditing ? (
                        <form
                          onSubmit={(e) => void handleSaveRename(e, device.deviceId)}
                          className="flex flex-wrap items-center gap-2"
                        >
                          <input
                            type="text"
                            maxLength={48}
                            value={editingLabel}
                            onChange={(e) => setEditingLabel(e.target.value)}
                            disabled={deviceActionBusy}
                            className="border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs text-[#17202E]"
                            placeholder="Ej. Portátil oficina"
                          />
                          <button
                            type="submit"
                            disabled={deviceActionBusy}
                            className="bg-[#0C3168] px-2.5 py-1 text-xs font-medium text-white hover:bg-[#09244D]"
                          >
                            Guardar
                          </button>
                          <button
                            type="button"
                            disabled={deviceActionBusy}
                            onClick={() => {
                              setEditingDeviceId(null);
                              setEditingLabel('');
                            }}
                            className="border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs text-[#17202E] hover:bg-[#F3F0E9]"
                          >
                            Cancelar
                          </button>
                        </form>
                      ) : (
                        <div className="flex flex-wrap items-baseline gap-2">
                          <span className="text-sm font-semibold text-[#17202E]">
                            {device.label}
                          </span>
                          {device.isCurrent && (
                            <span className="text-xs font-semibold text-[#176A45]">
                              · Navegador actual
                            </span>
                          )}
                        </div>
                      )}

                      <p
                        title={device.deviceId}
                        className="font-mono text-[11px] text-[#525E70]"
                      >
                        ID: {device.deviceId.slice(0, 12)}…{device.deviceId.slice(-8)}
                        <span aria-hidden="true"> · </span>
                        {device.allowedOrigin}
                      </p>

                      <p className="text-[11px] text-[#6D7787] tabular-nums">
                        Registrado: {formatDateTime(device.enrolledAt)}
                        <span aria-hidden="true"> · </span>
                        Último uso: {formatDateTime(device.lastUsedAt)}
                      </p>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    {!isEditing && onRenameDevice && (
                      <button
                        type="button"
                        disabled={deviceActionBusy}
                        onClick={() => {
                          setEditingDeviceId(device.deviceId);
                          setEditingLabel(device.label);
                          setConfirmRevokeId(null);
                        }}
                        className="border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-50"
                      >
                        Renombrar
                      </button>
                    )}

                    {!device.isCurrent && onRevokeDevice && (
                      isConfirmingRevoke ? (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={deviceActionBusy}
                            onClick={() =>
                              void handleConfirmSingleRevoke(device.deviceId)
                            }
                            className="bg-[#C9363F] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#A92A32] disabled:opacity-50"
                          >
                            Confirmar revocación
                          </button>
                          <button
                            type="button"
                            disabled={deviceActionBusy}
                            onClick={() => setConfirmRevokeId(null)}
                            className="border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs text-[#17202E] hover:bg-[#F3F0E9]"
                          >
                            Cancelar
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          disabled={deviceActionBusy}
                          onClick={() => {
                            setConfirmRevokeId(device.deviceId);
                            setEditingDeviceId(null);
                          }}
                          className="border border-[#C9363F]/40 bg-white px-3 py-1.5 text-xs font-medium text-[#C9363F] hover:bg-[#FCEEEF] disabled:opacity-50"
                        >
                          Revocar
                        </button>
                      )
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {revokedDevices.length > 0 && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setShowRevokedHistory((prev) => !prev)}
              className="text-xs font-medium text-[#525E70] underline hover:text-[#17202E]"
            >
              {showRevokedHistory
                ? `Ocultar historial de navegadores revocados (${revokedDevices.length})`
                : `Ver historial de navegadores revocados (${revokedDevices.length})`}
            </button>
            {showRevokedHistory && (
              <div className="mt-3 divide-y divide-[#E0DBD0] border border-[#E0DBD0] bg-[#FAF8F4]">
                {revokedDevices.map((device) => (
                  <div
                    key={`${device.deviceId}-${device.revokedAt ?? device.enrolledAt}`}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs text-[#525E70]"
                  >
                    <div>
                      <span className="font-medium text-[#17202E]">
                        {device.label}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono text-[11px]">
                        {device.deviceId.slice(0, 12)}…{device.deviceId.slice(-8)}
                      </span>
                    </div>
                    <div className="text-[11px] tabular-nums">
                      Revocado:{' '}
                      {device.revokedAt ? formatDateTime(device.revokedAt) : '—'}
                      {device.revokedReason ? ` · ${device.revokedReason}` : ''}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      {pwaInstall && (
        <section className="flex flex-wrap items-center justify-between gap-4 border border-[#E2DDD2] bg-white p-6">
          <div className="max-w-2xl space-y-1">
            <h2 className="font-editorial text-base font-bold text-[#17202E]">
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
            <h2 className="font-editorial text-base font-bold text-[#17202E]">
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
