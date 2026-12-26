import { useState, type FormEvent } from 'react';
import { ArrowLeft, Eye, EyeOff, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import {
  CONVEX_DEPLOYMENT_URL,
  OFFICIAL_ICON_PATH,
  type CredentialType,
} from '../types/comundoc.ts';
import type { SecurityGateEvaluation } from '../lib/originPolicy.ts';
import { DeviceAuthError, detectDeviceAuthErrorCode } from '../lib/deviceAuth.ts';
import {
  RECOVERY_KEY_DIGITS,
  validateRecoveryKey,
} from '../lib/credentialPolicy.ts';

type AccessMode = 'login' | 'enroll' | 'recover';

interface LoginViewProps {
  isOnline: boolean;
  securityGateState: 'checking' | 'ready';
  securityGate: SecurityGateEvaluation | null;
  onRetrySecurityGate: () => void;
  onBackToCover: () => void;
  onSignInDevice: (params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    confirmEnrollment: boolean;
  }) => Promise<void>;
  onRecoverDevice: (params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    recoveryKey: string;
  }) => Promise<void>;
  noticeMessage?: string;
}

export function LoginView({
  isOnline,
  securityGateState,
  securityGate,
  onRetrySecurityGate,
  onBackToCover,
  onSignInDevice,
  onRecoverDevice,
  noticeMessage,
}: LoginViewProps) {
  const [mode, setMode] = useState<AccessMode>('login');
  const [username, setUsername] = useState('');
  const [credential, setCredential] = useState('');
  const [credentialType, setCredentialType] = useState<CredentialType>('auto');
  const [showCredential, setShowCredential] = useState(false);

  const [pendingDeviceId, setPendingDeviceId] = useState<string | null>(null);
  const [enrollmentAccepted, setEnrollmentAccepted] = useState(false);
  const [recoverReason, setRecoverReason] = useState<'limit_reached' | 'mismatch'>(
    'mismatch'
  );

  const [recoveryKey, setRecoveryKey] = useState('');
  const [showRecoveryKey, setShowRecoveryKey] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const clearSensitiveInputs = () => {
    setCredential('');
    setRecoveryKey('');
  };

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !credential) {
      setError('Ingresa tu usuario administrador y credencial.');
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSignInDevice({
        username: trimmedUser,
        credential,
        credentialType,
        confirmEnrollment: false,
      });
      clearSensitiveInputs();
    } catch (err) {
      const code = detectDeviceAuthErrorCode(err);
      if (code === 'ENROLLMENT_REQUIRED') {
        setPendingDeviceId(err instanceof DeviceAuthError ? err.deviceId || null : null);
        setEnrollmentAccepted(false);
        setMode('enroll');
        setError(null);
      } else if (code === 'DEVICE_LIMIT_REACHED' || code === 'DEVICE_MISMATCH') {
        setPendingDeviceId(err instanceof DeviceAuthError ? err.deviceId || null : null);
        setRecoverReason(code === 'DEVICE_LIMIT_REACHED' ? 'limit_reached' : 'mismatch');
        setRecoveryKey('');
        setMode('recover');
        setError(null);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo completar el acceso seguro.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleEnrollmentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!enrollmentAccepted) {
      setError('Debes confirmar el registro de este navegador autorizado.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      // Renueva un desafío nuevo en backend y firma con confirmEnrollment: true
      await onSignInDevice({
        username: username.trim(),
        credential,
        credentialType,
        confirmEnrollment: true,
      });
      clearSensitiveInputs();
    } catch (err) {
      const code = detectDeviceAuthErrorCode(err);
      if (code === 'DEVICE_LIMIT_REACHED' || code === 'DEVICE_MISMATCH') {
        setRecoverReason(code === 'DEVICE_LIMIT_REACHED' ? 'limit_reached' : 'mismatch');
        setRecoveryKey('');
        setMode('recover');
        setError(null);
      } else {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo completar el enrolamiento del navegador.'
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleRecoverSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmedUser = username.trim();
    if (!trimmedUser || !credential) {
      setError('Ingresa usuario administrador y credencial vigente.');
      return;
    }
    const keyError = validateRecoveryKey(recoveryKey);
    if (keyError) {
      setError(keyError);
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onRecoverDevice({
        username: trimmedUser,
        credential,
        credentialType,
        recoveryKey,
      });
      clearSensitiveInputs();
    } catch (err) {
      setRecoveryKey('');
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la recuperación del dispositivo.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const isGateReady =
    isOnline && securityGateState === 'ready' && securityGate?.allowed;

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
            onClick={() => {
              clearSensitiveInputs();
              onBackToCover();
            }}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium text-[#525E70] hover:text-[#17202E]"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Volver a portada
          </button>
        </div>
      </header>

      <main className="mx-auto flex w-full max-w-md flex-1 items-center px-6 py-10">
        <div className="w-full border border-[#E0DBD0] bg-white p-7 sm:p-8">
          {!isOnline && (
            <div className="space-y-5" role="alert">
              <div className="flex items-start gap-3">
                <WifiOff className="mt-0.5 h-5 w-5 shrink-0 text-[#C9363F]" />
                <div className="space-y-1.5">
                  <h1 className="text-lg font-semibold text-[#17202E]">
                    Sin conexión a internet
                  </h1>
                  <p className="text-xs leading-relaxed text-[#525E70]">
                    {noticeMessage ||
                      'ComunDoc Admin requiere conexión activa con Convex para verificar la seguridad del servidor y autenticar este navegador.'}
                  </p>
                </div>
              </div>

              <div className="border-t border-[#E0DBD0] pt-4 text-xs text-[#6D7787]">
                <p>
                  No existe acceso administrativo offline ni credenciales guardadas
                  en caché local.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRetrySecurityGate}
                  className="inline-flex items-center gap-1.5 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar conexión
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearSensitiveInputs();
                    onBackToCover();
                  }}
                  className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
                >
                  Volver a portada
                </button>
              </div>
            </div>
          )}

          {isOnline && securityGateState === 'checking' && (
            <div className="space-y-3 py-6 text-center">
              <p className="text-sm font-medium text-[#17202E]">
                Verificando seguridad del servidor...
              </p>
              <p className="font-mono text-xs text-[#6D7787]">
                {CONVEX_DEPLOYMENT_URL}
              </p>
            </div>
          )}

          {isOnline && securityGateState === 'ready' && !isGateReady && (
            <div className="space-y-5">
              <div className="flex items-start gap-3">
                <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#C9363F]" />
                <div className="space-y-1.5">
                  <h1 className="text-lg font-semibold text-[#17202E]">
                    {securityGate?.message ||
                      'Seguridad pendiente de configuración del servidor'}
                  </h1>
                  <p className="text-xs leading-relaxed text-[#525E70]">
                    {securityGate?.detail ||
                      'El acceso administrativo permanece bloqueado hasta que el backend habilite DeviceAuth con un dominio final HTTPS.'}
                  </p>
                </div>
              </div>

              <div className="border-t border-[#E0DBD0] pt-4 text-xs text-[#6D7787]">
                <p>
                  No se utiliza acceso legado ni claves locales de respaldo.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  onClick={onRetrySecurityGate}
                  className="inline-flex items-center gap-1.5 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar verificación
                </button>
                <button
                  type="button"
                  onClick={() => {
                    clearSensitiveInputs();
                    onBackToCover();
                  }}
                  className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
                >
                  Volver a portada
                </button>
              </div>
            </div>
          )}

          {isGateReady && mode === 'login' && (
            <div>
              <div className="mb-6 space-y-1">
                <h1 className="text-xl font-semibold text-[#17202E]">
                  Acceso administrativo
                </h1>
                <p className="text-xs leading-relaxed text-[#525E70]">
                  Verificación vinculada al navegador autorizado en{' '}
                  <span className="font-mono">{securityGate?.allowedOrigin}</span>.
                </p>
              </div>

              {securityGate?.enforcementMode === 'transition' && (
                <div className="mb-5 border border-[#C59B27]/40 bg-[#FDF8EA] px-3.5 py-2.5 text-xs leading-relaxed text-[#6E530B]">
                  Servidor en transición segura: este panel exige DeviceAuth y firma
                  criptográfica del navegador desde ahora. Activa{' '}
                  <span className="font-mono">COMUNDOC_ADMIN_DEVICE_ENFORCEMENT=strict</span>{' '}
                  en Convex tras vincular tu navegador definitivo.
                </div>
              )}

              {noticeMessage && (
                <div className="mb-5 border border-[#0C3168]/25 bg-[#EDF2F8] px-3.5 py-2.5 text-xs text-[#0C3168]">
                  {noticeMessage}
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="mb-5 border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs leading-relaxed text-[#8E1F27]"
                >
                  {error}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-username"
                    className="block text-sm font-medium text-[#17202E]"
                  >
                    Usuario
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    disabled={submitting}
                    className="w-full border border-[#C9C2B3] bg-white px-3.5 py-2.5 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
                    placeholder="Usuario administrador"
                  />
                </div>

                <div className="space-y-1.5">
                  <span className="block text-sm font-medium text-[#17202E]">
                    Tipo de credencial
                  </span>
                  <div className="grid grid-cols-3 gap-1 bg-[#F3F0E9] p-1">
                    {(
                      [
                        { value: 'auto', label: 'Automático' },
                        { value: 'pin', label: 'PIN' },
                        { value: 'password', label: 'Contraseña' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.value}
                        type="button"
                        disabled={submitting}
                        onClick={() => setCredentialType(opt.value)}
                        className={`py-1.5 text-xs font-medium transition-colors ${
                          credentialType === opt.value
                            ? 'bg-white text-[#0C3168]'
                            : 'text-[#525E70] hover:text-[#17202E]'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-credential"
                    className="block text-sm font-medium text-[#17202E]"
                  >
                    {credentialType === 'pin'
                      ? 'PIN numérico (6 a 12 dígitos)'
                      : credentialType === 'password'
                        ? 'Contraseña'
                        : 'PIN o contraseña'}
                  </label>
                  <div className="relative">
                    <input
                      id="login-credential"
                      type={showCredential ? 'text' : 'password'}
                      inputMode={credentialType === 'pin' ? 'numeric' : undefined}
                      autoComplete="current-password"
                      value={credential}
                      onChange={(e) => setCredential(e.target.value)}
                      disabled={submitting}
                      className="w-full border border-[#C9C2B3] bg-white px-3.5 py-2.5 pr-11 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCredential((prev) => !prev)}
                      aria-label={
                        showCredential ? 'Ocultar credencial' : 'Mostrar credencial'
                      }
                      className="absolute inset-y-0 right-0 flex items-center px-3 text-[#525E70] hover:text-[#17202E]"
                    >
                      {showCredential ? (
                        <EyeOff className="h-4 w-4" />
                      ) : (
                        <Eye className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full bg-[#0C3168] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-60"
                >
                  {submitting ? 'Firmando desafío...' : 'Entrar al panel'}
                </button>
              </form>

              <p className="mt-5 text-xs leading-relaxed text-[#6D7787]">
                El token de sesión se guarda únicamente en memoria. La clave
                privada del navegador nunca es exportable.
              </p>
            </div>
          )}

          {isGateReady && mode === 'enroll' && (
            <form onSubmit={handleEnrollmentSubmit} className="space-y-4">
              <h1 className="text-xl font-semibold text-[#17202E]">
                Registrar este navegador
              </h1>
              <p className="text-xs leading-relaxed text-[#525E70]">
                Este navegador aún no está autorizado para esta cuenta. Al
                confirmar, quedará registrado dentro de los navegadores
                administrativos permitidos en{' '}
                <span className="font-mono">{securityGate?.allowedOrigin}</span>{' '}
                (límite configurable dentro del panel hasta un máximo de 3).
              </p>

              {typeof securityGate?.activeDeviceCount === 'number' &&
                typeof securityGate?.maxActiveDevices === 'number' && (
                  <p className="border border-[#E0DBD0] bg-[#FAF8F4] px-3 py-2 text-xs text-[#17202E] tabular-nums">
                    Navegadores activos actualmente:{' '}
                    <span className="font-semibold">
                      {securityGate.activeDeviceCount} de{' '}
                      {securityGate.maxActiveDevices}
                    </span>{' '}
                    permitidos en esta cuenta.
                  </p>
                )}

              {pendingDeviceId && (
                <div className="border border-[#E0DBD0] bg-[#FAF8F4] p-3">
                  <p className="text-[11px] font-medium text-[#525E70]">
                    ID de navegador (SHA-256 de SPKI público)
                  </p>
                  <p className="mt-1 break-all font-mono text-[11px] text-[#17202E]">
                    {pendingDeviceId}
                  </p>
                </div>
              )}

              {error && (
                <div
                  role="alert"
                  className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs text-[#8E1F27]"
                >
                  {error}
                </div>
              )}

              <label className="flex items-start gap-2.5 text-xs leading-relaxed text-[#17202E]">
                <input
                  type="checkbox"
                  checked={enrollmentAccepted}
                  onChange={(e) => setEnrollmentAccepted(e.target.checked)}
                  disabled={submitting}
                  className="mt-0.5 h-4 w-4 accent-[#0C3168]"
                />
                <span>
                  Confirmo que estoy en mi equipo y dominio definitivo y deseo
                  registrar este navegador entre los dispositivos autorizados de
                  esta cuenta.
                </span>
              </label>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-60"
                >
                  {submitting ? 'Vinculando...' : 'Confirmar y vincular'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
                >
                  Cancelar
                </button>
              </div>
            </form>
          )}

          {isGateReady && mode === 'recover' && (
            <form onSubmit={handleRecoverSubmit} className="space-y-4" noValidate>
              <h1 className="text-xl font-semibold text-[#17202E]">
                Recuperar navegador autorizado
              </h1>
              <p className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs leading-relaxed text-[#8E1F27]">
                {recoverReason === 'limit_reached'
                  ? `Esta cuenta alcanzó el límite configurado de navegadores activos (${securityGate?.maxActiveDevices ?? 3}). Puedes revocar un navegador desde Seguridad en otro equipo ya autorizado, o usar aquí tu clave de 22 dígitos para revocar los navegadores anteriores y autorizar este.`
                  : 'Este navegador no puede acceder bajo la configuración actual de dispositivos. Al completar la recuperación con tu clave de 22 dígitos, el servidor revocará los navegadores anteriores y todas sus sesiones activas.'}
              </p>

              {error && (
                <div
                  role="alert"
                  className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs text-[#8E1F27]"
                >
                  {error}
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor="rec-username"
                  className="block text-xs font-semibold text-[#17202E]"
                >
                  Usuario administrador
                </label>
                <input
                  id="rec-username"
                  type="text"
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  disabled={submitting}
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rec-cred"
                  className="block text-xs font-semibold text-[#17202E]"
                >
                  Credencial vigente ({credentialType === 'pin' ? 'PIN' : credentialType === 'password' ? 'contraseña' : 'PIN o contraseña'})
                </label>
                <input
                  id="rec-cred"
                  type="password"
                  autoComplete="current-password"
                  value={credential}
                  onChange={(e) => setCredential(e.target.value)}
                  disabled={submitting}
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="rec-key"
                  className="block text-xs font-semibold text-[#17202E]"
                >
                  Clave de recuperación ({RECOVERY_KEY_DIGITS} dígitos)
                </label>
                <div className="relative">
                  <input
                    id="rec-key"
                    type={showRecoveryKey ? 'text' : 'password'}
                    inputMode="numeric"
                    autoComplete="off"
                    value={recoveryKey}
                    onChange={(e) => setRecoveryKey(e.target.value)}
                    disabled={submitting}
                    placeholder="Solo dígitos"
                    className="w-full border border-[#C9C2B3] bg-white px-3 py-2 pr-10 font-mono text-sm disabled:bg-[#F3F0E9]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowRecoveryKey((prev) => !prev)}
                    aria-label={showRecoveryKey ? 'Ocultar clave' : 'Mostrar clave'}
                    className="absolute inset-y-0 right-0 flex items-center px-3 text-[#525E70] hover:text-[#17202E]"
                  >
                    {showRecoveryKey ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
                <p className="text-[11px] text-[#6D7787]">
                  Se transmite únicamente por HTTPS a la acción del servidor y no
                  se guarda en el navegador.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="submit"
                  disabled={submitting}
                  className="bg-[#C9363F] px-4 py-2 text-xs font-medium text-white hover:bg-[#A92A32] disabled:opacity-60"
                >
                  {submitting ? 'Revocando y vinculando...' : 'Recuperar acceso'}
                </button>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => {
                    setRecoveryKey('');
                    setMode('login');
                    setError(null);
                  }}
                  className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
                >
                  Volver
                </button>
              </div>
            </form>
          )}
        </div>
      </main>
    </div>
  );
}
