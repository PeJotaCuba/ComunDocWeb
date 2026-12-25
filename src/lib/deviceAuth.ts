import type {
  AdminSession,
  ConcreteCredentialType,
  CredentialType,
  ImportDocumentArgs,
  ImportDocumentResult,
  UpsertCategoryArgs,
} from '../types/comundoc.ts';
import type { ComunDocBackendClient } from './convexClient.ts';
import {
  computeOperationArgsHash,
  signChallengeUtf8,
} from './deviceCrypto.ts';
import type { DeviceIdentityStore } from './deviceStore.ts';
import {
  evaluateDeviceSecurityGate,
  SECURITY_PENDING_MESSAGE,
  type EvaluateOriginOptions,
  type SecurityGateEvaluation,
} from './originPolicy.ts';
import {
  normalizeRecoveryKey,
  validatePinInput,
  validateRecoveryKey,
  validateStrongPassword,
} from './credentialPolicy.ts';

export type DeviceAuthErrorCode =
  | 'ENROLLMENT_REQUIRED'
  | 'DEVICE_MISMATCH'
  | 'ENDPOINT_MISSING'
  | 'SECURITY_DISABLED'
  | 'ORIGIN_BLOCKED'
  | 'OTHER';

export class DeviceAuthError extends Error {
  readonly code: DeviceAuthErrorCode;
  readonly deviceId?: string;

  constructor(code: DeviceAuthErrorCode, message: string, deviceId?: string) {
    super(message);
    this.name = 'DeviceAuthError';
    this.code = code;
    this.deviceId = deviceId;
  }
}

export function detectDeviceAuthErrorCode(error: unknown): DeviceAuthErrorCode {
  if (error instanceof DeviceAuthError) return error.code;
  const raw = error instanceof Error ? error.message : String(error ?? '');
  if (raw.includes('ENROLLMENT_REQUIRED')) return 'ENROLLMENT_REQUIRED';
  if (raw.includes('DEVICE_MISMATCH')) return 'DEVICE_MISMATCH';
  if (
    /could not find public function|function.*not found|does not exist/i.test(raw)
  ) {
    return 'ENDPOINT_MISSING';
  }
  return 'OTHER';
}

export interface DeviceAuthService {
  getDeviceSummary(): Promise<{ deviceId: string; publicKeyJwk: string }>;
  checkSecurityGate(currentOrigin: string): Promise<SecurityGateEvaluation>;
  signInWithDevice(params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    origin: string;
    confirmEnrollment: boolean;
  }): Promise<AdminSession>;
  recoverWithDevice(params: {
    username: string;
    credential: string;
    credentialType: CredentialType;
    origin: string;
    recoveryKey: string;
  }): Promise<AdminSession>;
  requestOperationGrant(params: {
    sessionToken: string;
    operation: string;
    args: Record<string, unknown>;
  }): Promise<string>;
  authorizedGenerateSourceUploadUrl(params: {
    sessionToken: string;
    mimeType: string;
    sizeBytes?: number;
  }): Promise<string>;
  authorizedImportDocumentWithSections(
    params: ImportDocumentArgs
  ): Promise<ImportDocumentResult>;
  authorizedPublishVersion(params: {
    sessionToken: string;
    documentId: string;
    versionId: string;
  }): Promise<unknown>;
  authorizedHomeHighlightMutation<TResult = unknown>(params: {
    sessionToken: string;
    operation: `adminHomeHighlights:${string}`;
    args: Record<string, unknown>;
  }): Promise<TResult>;
  authorizedUpsertCategory(params: UpsertCategoryArgs): Promise<unknown>;
  authorizedUpdateCredential(params: {
    sessionToken: string;
    currentCredential: string;
    currentCredentialType: CredentialType;
    newCredential: string;
    newCredentialType: ConcreteCredentialType;
  }): Promise<AdminSession>;
}

export function createDeviceAuthService(params: {
  backend: ComunDocBackendClient;
  store: DeviceIdentityStore;
  originOptions?: EvaluateOriginOptions;
}): DeviceAuthService {
  const { backend, store, originOptions } = params;

  async function requireVerifiedGate(currentOrigin: string) {
    const gate = await checkSecurityGate(currentOrigin);
    if (!gate.allowed) {
      throw new DeviceAuthError(
        gate.reason === 'ORIGIN_MISMATCH' ||
          gate.reason === 'PREVIEW_OR_LOCAL_ORIGIN' ||
          gate.reason === 'INSECURE_ORIGIN'
          ? 'ORIGIN_BLOCKED'
          : 'SECURITY_DISABLED',
        gate.message || SECURITY_PENDING_MESSAGE
      );
    }
    return gate;
  }

  async function checkSecurityGate(
    currentOrigin: string
  ): Promise<SecurityGateEvaluation> {
    try {
      const status = await backend.getDeviceSecurityStatus();
      return evaluateDeviceSecurityGate(
        status,
        currentOrigin,
        undefined,
        originOptions
      );
    } catch (err) {
      const code = detectDeviceAuthErrorCode(err);
      const detail =
        code === 'ENDPOINT_MISSING'
          ? 'El backend todavía no expone adminAuth:getDeviceSecurityStatus.'
          : err instanceof Error
            ? err.message
            : 'No se pudo verificar el estado de seguridad del servidor.';
      return evaluateDeviceSecurityGate(null, currentOrigin, detail, originOptions);
    }
  }

  async function getDeviceSummary() {
    const { identity } = await store.getOrCreateIdentity();
    return {
      deviceId: identity.deviceId,
      publicKeyJwk: identity.publicKeyJwk,
    };
  }

  async function requestOperationGrant(args: {
    sessionToken: string;
    operation: string;
    args: Record<string, unknown>;
  }): Promise<string> {
    const { identity } = await store.getOrCreateIdentity();
    const argsHash = await computeOperationArgsHash(args.args);

    const challenge = await backend.beginOperationChallenge({
      sessionToken: args.sessionToken,
      operation: args.operation,
      argsHash,
    });

    if (!challenge?.challengeId || !challenge?.challenge) {
      throw new DeviceAuthError(
        'ENDPOINT_MISSING',
        SECURITY_PENDING_MESSAGE
      );
    }

    const signature = await signChallengeUtf8(
      identity.privateKey,
      challenge.challenge
    );

    const grantResult = await backend.authorizeOperation({
      sessionToken: args.sessionToken,
      challengeId: challenge.challengeId,
      signature,
    });

    if (!grantResult?.operationGrant || typeof grantResult.operationGrant !== 'string') {
      throw new Error(
        'El servidor no emitió un operationGrant válido para esta operación.'
      );
    }

    return grantResult.operationGrant;
  }

  return {
    getDeviceSummary,
    checkSecurityGate,

    async signInWithDevice({
      username,
      credential,
      credentialType,
      origin,
      confirmEnrollment,
    }) {
      const gate = await requireVerifiedGate(origin);
      const { identity } = await store.getOrCreateIdentity();

      const challenge = await backend.beginDeviceChallenge({
        username: username.trim(),
        publicKeyJwk: identity.publicKeyJwk,
        origin: gate.allowedOrigin || origin,
        purpose: 'login',
      });

      if (challenge.deviceId && challenge.deviceId !== identity.deviceId) {
        throw new Error(
          'El deviceId devuelto por el servidor no coincide con la identidad local del navegador.'
        );
      }

      const signature = await signChallengeUtf8(
        identity.privateKey,
        challenge.challenge
      );

      try {
        return await backend.signInDevice({
          username: username.trim(),
          credential,
          credentialType,
          publicKeyJwk: identity.publicKeyJwk,
          origin: gate.allowedOrigin || origin,
          challengeId: challenge.challengeId,
          signature,
          confirmEnrollment,
        });
      } catch (err) {
        const code = detectDeviceAuthErrorCode(err);
        if (code === 'ENROLLMENT_REQUIRED') {
          throw new DeviceAuthError(
            'ENROLLMENT_REQUIRED',
            'Este navegador aún no está vinculado como dispositivo administrativo único.',
            identity.deviceId
          );
        }
        if (code === 'DEVICE_MISMATCH') {
          throw new DeviceAuthError(
            'DEVICE_MISMATCH',
            'Existe otro navegador vinculado a esta cuenta. Usa la recuperación con clave de 22 dígitos.',
            identity.deviceId
          );
        }
        throw err;
      }
    },

    async recoverWithDevice({
      username,
      credential,
      credentialType,
      origin,
      recoveryKey,
    }) {
      const gate = await requireVerifiedGate(origin);
      const keyError = validateRecoveryKey(recoveryKey);
      if (keyError) {
        throw new Error(keyError);
      }

      const { identity } = await store.getOrCreateIdentity();
      const challenge = await backend.beginDeviceChallenge({
        username: username.trim(),
        publicKeyJwk: identity.publicKeyJwk,
        origin: gate.allowedOrigin || origin,
        purpose: 'recover',
      });

      if (challenge.deviceId && challenge.deviceId !== identity.deviceId) {
        throw new Error(
          'El deviceId devuelto por el servidor no coincide con la identidad local del navegador.'
        );
      }

      const signature = await signChallengeUtf8(
        identity.privateKey,
        challenge.challenge
      );

      return backend.recoverDevice({
        username: username.trim(),
        credential,
        credentialType,
        publicKeyJwk: identity.publicKeyJwk,
        origin: gate.allowedOrigin || origin,
        challengeId: challenge.challengeId,
        signature,
        recoveryKey: normalizeRecoveryKey(recoveryKey),
      });
    },

    requestOperationGrant,

    async authorizedGenerateSourceUploadUrl({
      sessionToken,
      mimeType,
      sizeBytes,
    }) {
      const args: Record<string, unknown> = { mimeType };
      if (typeof sizeBytes === 'number' && Number.isFinite(sizeBytes)) {
        args.sizeBytes = sizeBytes;
      }
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:generateSourceUploadUrl',
        args,
      });
      return backend.generateSourceUploadUrl({
        sessionToken,
        operationGrant,
        mimeType,
        sizeBytes,
      });
    },

    async authorizedImportDocumentWithSections(args) {
      const { sessionToken, ...rest } = args;
      const hashable: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(rest)) {
        if (k === 'operationGrant' || v === undefined) continue;
        hashable[k] = v;
      }
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:importDocumentWithSections',
        args: hashable,
      });
      return backend.importDocumentWithSections({
        ...args,
        operationGrant,
      });
    },

    async authorizedPublishVersion({ sessionToken, documentId, versionId }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:publishVersion',
        args: { documentId, versionId },
      });
      return backend.publishVersion({
        sessionToken,
        operationGrant,
        documentId,
        versionId,
      });
    },

    async authorizedUpsertCategory({
      sessionToken,
      slug,
      title,
      description,
      sortOrder,
      status,
    }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:upsertCategory',
        args: { slug, title, description, sortOrder, status },
      });
      return backend.upsertCategory({
        sessionToken,
        operationGrant,
        slug,
        title,
        description,
        sortOrder,
        status,
      });
    },

    async authorizedHomeHighlightMutation<TResult = unknown>({
      sessionToken,
      operation,
      args,
    }: {
      sessionToken: string;
      operation: `adminHomeHighlights:${string}`;
      args: Record<string, unknown>;
    }) {
      if (!backend.invokeHomeHighlightMutation) {
        throw new Error(
          `El cliente no tiene configurada la mutación ${operation}.`
        );
      }
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation,
        args,
      });
      return backend.invokeHomeHighlightMutation<TResult>(operation, {
        ...args,
        sessionToken,
        operationGrant,
      });
    },

    async authorizedUpdateCredential({
      sessionToken,
      currentCredential,
      currentCredentialType,
      newCredential,
      newCredentialType,
    }) {
      if (newCredentialType === 'pin') {
        const err = validatePinInput(newCredential);
        if (err) throw new Error(err);
      } else {
        const err = validateStrongPassword(newCredential);
        if (err) throw new Error(err);
      }

      const cleanNewCredential =
        newCredentialType === 'pin' ? newCredential.trim() : newCredential;

      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminAuth:updateCredential',
        args: {
          currentCredential,
          currentCredentialType,
          newCredential: cleanNewCredential,
          newCredentialType,
        },
      });

      return backend.updateCredential({
        sessionToken,
        operationGrant,
        currentCredential,
        currentCredentialType,
        newCredential: cleanNewCredential,
        newCredentialType,
      });
    },
  };
}
