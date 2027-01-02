import type {
  AddDocumentVersionArgs,
  AdminSession,
  AuthorSpeakerId,
  ConcreteCredentialType,
  CreateEphemerisArgs,
  CredentialType,
  DeviceLimitValue,
  DocumentStatus,
  HomeHighlightTargetType,
  ImportDocumentArgs,
  ImportDocumentResult,
  ImportEphemeridesBatchArgs,
  ImportEphemeridesBatchResult,
  UpdateDocumentArgs,
  UpdateEphemerisArgs,
  UpsertAuthorPortraitArgs,
  UpsertCategoryArgs,
  UpsertSectionArgs,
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
  | 'DEVICE_LIMIT_REACHED'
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
  const maybeData =
    error && typeof error === 'object'
      ? (error as { data?: unknown }).data
      : undefined;
  const dataCode =
    maybeData && typeof maybeData === 'object'
      ? String((maybeData as { code?: unknown }).code ?? '')
      : '';
  const raw = `${dataCode} ${error instanceof Error ? error.message : String(error ?? '')}`;
  if (raw.includes('ENROLLMENT_REQUIRED')) return 'ENROLLMENT_REQUIRED';
  if (raw.includes('DEVICE_LIMIT_REACHED')) return 'DEVICE_LIMIT_REACHED';
  if (raw.includes('DEVICE_MISMATCH')) return 'DEVICE_MISMATCH';
  if (
    /could not find public function|function.*not found|does not exist/i.test(raw)
  ) {
    return 'ENDPOINT_MISSING';
  }
  return 'OTHER';
}

function stripUndefinedAndAuthKeys(
  obj: Record<string, unknown>
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'sessionToken' || k === 'operationGrant' || v === undefined) {
      continue;
    }
    out[k] = v;
  }
  return out;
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
    origin?: string;
  }): Promise<string>;
  authorizedGenerateSourceUploadUrl(params: {
    sessionToken: string;
    mimeType: string;
    sizeBytes?: number;
  }): Promise<string>;
  authorizedImportDocumentWithSections(
    params: ImportDocumentArgs
  ): Promise<ImportDocumentResult>;
  authorizedUpdateDocument(
    params: UpdateDocumentArgs
  ): Promise<{ id: string; revision: number }>;
  authorizedSetDocumentStatus(params: {
    sessionToken: string;
    documentId: string;
    status: DocumentStatus;
  }): Promise<{ id: string; status: DocumentStatus }>;
  authorizedAddDocumentVersion(
    params: AddDocumentVersionArgs
  ): Promise<{ versionId: string }>;
  authorizedUpsertSection(
    params: UpsertSectionArgs
  ): Promise<{ sectionId: string }>;
  authorizedPublishVersion(params: {
    sessionToken: string;
    documentId: string;
    versionId: string;
  }): Promise<unknown>;
  authorizedGenerateAuthorPortraitUploadUrl(params: {
    sessionToken: string;
    mimeType: string;
    sizeBytes?: number;
    variant?: 'portrait' | 'thumbnail';
  }): Promise<string>;
  authorizedUpsertAuthorPortrait(
    params: UpsertAuthorPortraitArgs
  ): Promise<{
    id: string;
    speakerId: AuthorSpeakerId;
    revision: number;
    updatedAt: number;
  }>;
  authorizedRemoveAuthorPortrait(params: {
    sessionToken: string;
    speakerId: AuthorSpeakerId;
  }): Promise<{
    removed: boolean;
    speakerId: AuthorSpeakerId;
    revision: number;
  }>;
  authorizedAddHomeHighlight(params: {
    sessionToken: string;
    targetType: HomeHighlightTargetType;
    documentId?: string;
    newsId?: string;
    setAsFeatured?: boolean;
  }): Promise<{ id: string }>;
  authorizedReorderHomeHighlights(params: {
    sessionToken: string;
    orderedIds: string[];
  }): Promise<{ updated: number }>;
  authorizedSetFeaturedHomeHighlight(params: {
    sessionToken: string;
    highlightId: string;
    isFeatured: boolean;
  }): Promise<{ id: string; isFeatured: boolean }>;
  authorizedRemoveHomeHighlight(params: {
    sessionToken: string;
    highlightId: string;
  }): Promise<{ removed: boolean }>;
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
  authorizedUpdateDeviceLimit(params: {
    sessionToken: string;
    maxActiveDevices: DeviceLimitValue;
    revokeDeviceIds?: string[];
  }): Promise<{
    maxActiveDevices: DeviceLimitValue;
    activeDeviceCount: number;
    revokedCount: number;
  }>;
  authorizedRevokeDevice(params: {
    sessionToken: string;
    targetDeviceId: string;
  }): Promise<{
    revokedDeviceId: string;
    activeDeviceCount: number;
  }>;
  authorizedRenameDevice(params: {
    sessionToken: string;
    targetDeviceId: string;
    label: string;
  }): Promise<{
    targetDeviceId: string;
    label: string;
  }>;
  authorizedCreateEphemeris(
    params: CreateEphemerisArgs
  ): Promise<{ id: string; revision: number }>;
  authorizedUpdateEphemeris(
    params: UpdateEphemerisArgs
  ): Promise<{ id: string; revision: number }>;
  authorizedDeleteEphemeris(params: {
    sessionToken: string;
    ephemerisId: string;
  }): Promise<{ removed: boolean; revision: number }>;
  authorizedImportEphemeridesBatch(
    params: ImportEphemeridesBatchArgs
  ): Promise<ImportEphemeridesBatchResult>;
}

export function createDeviceAuthService(params: {
  backend: ComunDocBackendClient;
  store: DeviceIdentityStore;
  getOrigin?: () => string;
  originOptions?: EvaluateOriginOptions;
}): DeviceAuthService {
  const { backend, store, getOrigin, originOptions } = params;
  let lastVerifiedOrigin = '';

  function resolveOperationOrigin(explicitOrigin?: string): string {
    const candidate =
      explicitOrigin?.trim() ||
      getOrigin?.().trim() ||
      lastVerifiedOrigin ||
      (typeof window !== 'undefined' ? window.location.origin : '');
    if (!candidate) {
      throw new DeviceAuthError(
        'ORIGIN_BLOCKED',
        'No se pudo determinar el origen HTTPS actual del navegador.'
      );
    }
    return candidate;
  }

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
    if (gate.allowedOrigin) {
      lastVerifiedOrigin = gate.allowedOrigin;
    }
    return gate;
  }

  async function checkSecurityGate(
    currentOrigin: string
  ): Promise<SecurityGateEvaluation> {
    try {
      const status = await backend.getDeviceSecurityStatus();
      const evaluation = evaluateDeviceSecurityGate(
        status,
        currentOrigin,
        undefined,
        originOptions
      );
      if (evaluation.allowed && evaluation.allowedOrigin) {
        lastVerifiedOrigin = evaluation.allowedOrigin;
      }
      return evaluation;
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
    origin?: string;
  }): Promise<string> {
    const { identity } = await store.getOrCreateIdentity();
    const argsHash = await computeOperationArgsHash(args.args);
    const origin = resolveOperationOrigin(args.origin);

    const challenge = await backend.beginOperationChallenge({
      sessionToken: args.sessionToken,
      operation: args.operation,
      argsHash,
      origin,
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
      operation: args.operation,
      argsHash,
      origin,
    });

    if (
      !grantResult?.operationGrant ||
      typeof grantResult.operationGrant !== 'string'
    ) {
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
      const verifiedOrigin = gate.allowedOrigin || origin;

      const challenge = await backend.beginDeviceChallenge({
        username: username.trim(),
        devicePublicKeyJwk: identity.publicKeyJwk,
        origin: verifiedOrigin,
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
          devicePublicKeyJwk: identity.publicKeyJwk,
          origin: verifiedOrigin,
          challengeId: challenge.challengeId,
          signature,
          confirmEnrollment,
        });
      } catch (err) {
        const code = detectDeviceAuthErrorCode(err);
        if (code === 'ENROLLMENT_REQUIRED') {
          throw new DeviceAuthError(
            'ENROLLMENT_REQUIRED',
            'Este navegador aún no está registrado entre los dispositivos autorizados de esta cuenta.',
            identity.deviceId
          );
        }
        if (code === 'DEVICE_LIMIT_REACHED') {
          throw new DeviceAuthError(
            'DEVICE_LIMIT_REACHED',
            'Esta cuenta alcanzó su límite configurado de navegadores autorizados. Revoca un navegador desde otro equipo o recupera acceso con la clave de 22 dígitos.',
            identity.deviceId
          );
        }
        if (code === 'DEVICE_MISMATCH') {
          throw new DeviceAuthError(
            'DEVICE_MISMATCH',
            'Este navegador no puede acceder con el límite actual de dispositivos. Revoca otro navegador desde Seguridad o usa la clave de 22 dígitos.',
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
      const verifiedOrigin = gate.allowedOrigin || origin;
      const keyError = validateRecoveryKey(recoveryKey);
      if (keyError) {
        throw new Error(keyError);
      }

      const { identity } = await store.getOrCreateIdentity();
      const challenge = await backend.beginDeviceChallenge({
        username: username.trim(),
        devicePublicKeyJwk: identity.publicKeyJwk,
        origin: verifiedOrigin,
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
        devicePublicKeyJwk: identity.publicKeyJwk,
        origin: verifiedOrigin,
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
        ...(typeof sizeBytes === 'number' && Number.isFinite(sizeBytes)
          ? { sizeBytes }
          : {}),
      });
    },

    async authorizedImportDocumentWithSections(args) {
      const hashable = stripUndefinedAndAuthKeys(
        args as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: args.sessionToken,
        operation: 'adminCatalog:importDocumentWithSections',
        args: hashable,
      });
      return backend.importDocumentWithSections({
        ...(hashable as unknown as Omit<ImportDocumentArgs, 'sessionToken'>),
        sessionToken: args.sessionToken,
        operationGrant,
      });
    },

    async authorizedUpdateDocument(args) {
      const hashable = stripUndefinedAndAuthKeys(
        args as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: args.sessionToken,
        operation: 'adminCatalog:updateDocument',
        args: hashable,
      });
      return backend.updateDocument({
        ...(hashable as unknown as Omit<UpdateDocumentArgs, 'sessionToken'>),
        sessionToken: args.sessionToken,
        operationGrant,
      });
    },

    async authorizedSetDocumentStatus({ sessionToken, documentId, status }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:setDocumentStatus',
        args: { documentId, status },
      });
      return backend.setDocumentStatus({
        sessionToken,
        operationGrant,
        documentId,
        status,
      });
    },

    async authorizedAddDocumentVersion(args) {
      const hashable = stripUndefinedAndAuthKeys(
        args as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: args.sessionToken,
        operation: 'adminCatalog:addDocumentVersion',
        args: hashable,
      });
      return backend.addDocumentVersion({
        ...(hashable as unknown as Omit<AddDocumentVersionArgs, 'sessionToken'>),
        sessionToken: args.sessionToken,
        operationGrant,
      });
    },

    async authorizedUpsertSection(args) {
      const hashable = stripUndefinedAndAuthKeys(
        args as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: args.sessionToken,
        operation: 'adminCatalog:upsertSection',
        args: hashable,
      });
      return backend.upsertSection({
        ...(hashable as unknown as Omit<UpsertSectionArgs, 'sessionToken'>),
        sessionToken: args.sessionToken,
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

    async authorizedGenerateAuthorPortraitUploadUrl({
      sessionToken,
      mimeType,
      sizeBytes,
      variant,
    }) {
      const args: Record<string, unknown> = { mimeType };
      if (typeof sizeBytes === 'number' && Number.isFinite(sizeBytes)) {
        args.sizeBytes = sizeBytes;
      }
      if (variant === 'portrait' || variant === 'thumbnail') {
        args.variant = variant;
      }
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:generateAuthorPortraitUploadUrl',
        args,
      });
      return backend.generateAuthorPortraitUploadUrl({
        sessionToken,
        operationGrant,
        mimeType,
        ...(typeof sizeBytes === 'number' && Number.isFinite(sizeBytes)
          ? { sizeBytes }
          : {}),
        ...(variant === 'portrait' || variant === 'thumbnail'
          ? { variant }
          : {}),
      });
    },

    async authorizedUpsertAuthorPortrait(args) {
      const hashable = stripUndefinedAndAuthKeys(
        args as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: args.sessionToken,
        operation: 'adminCatalog:upsertAuthorPortrait',
        args: hashable,
      });
      return backend.upsertAuthorPortrait({
        ...(hashable as unknown as Omit<UpsertAuthorPortraitArgs, 'sessionToken'>),
        sessionToken: args.sessionToken,
        operationGrant,
      });
    },

    async authorizedRemoveAuthorPortrait({ sessionToken, speakerId }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminCatalog:removeAuthorPortrait',
        args: { speakerId },
      });
      return backend.removeAuthorPortrait({
        sessionToken,
        operationGrant,
        speakerId,
      });
    },

    async authorizedAddHomeHighlight({
      sessionToken,
      targetType,
      documentId,
      newsId,
      setAsFeatured,
    }) {
      const hashable: Record<string, unknown> = { targetType };
      if (documentId) hashable.documentId = documentId;
      if (newsId) hashable.newsId = newsId;
      if (typeof setAsFeatured === 'boolean') {
        hashable.setAsFeatured = setAsFeatured;
      }
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminHomeHighlights:addHomeHighlight',
        args: hashable,
      });
      return backend.addHomeHighlight({
        sessionToken,
        operationGrant,
        targetType,
        ...(documentId ? { documentId } : {}),
        ...(newsId ? { newsId } : {}),
        ...(typeof setAsFeatured === 'boolean' ? { setAsFeatured } : {}),
      });
    },

    async authorizedReorderHomeHighlights({ sessionToken, orderedIds }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminHomeHighlights:reorderHomeHighlights',
        args: { orderedIds },
      });
      return backend.reorderHomeHighlights({
        sessionToken,
        operationGrant,
        orderedIds,
      });
    },

    async authorizedSetFeaturedHomeHighlight({
      sessionToken,
      highlightId,
      isFeatured,
    }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminHomeHighlights:setFeaturedHomeHighlight',
        args: { highlightId, isFeatured },
      });
      return backend.setFeaturedHomeHighlight({
        sessionToken,
        operationGrant,
        highlightId,
        isFeatured,
      });
    },

    async authorizedRemoveHomeHighlight({ sessionToken, highlightId }) {
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminHomeHighlights:removeHomeHighlight',
        args: { highlightId },
      });
      return backend.removeHomeHighlight({
        sessionToken,
        operationGrant,
        highlightId,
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
      const cleanArgs = stripUndefinedAndAuthKeys(args);
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation,
        args: cleanArgs,
      });
      return backend.invokeHomeHighlightMutation<TResult>(operation, {
        ...cleanArgs,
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
          currentCredentialType,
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

    async authorizedUpdateDeviceLimit({
      sessionToken,
      maxActiveDevices,
      revokeDeviceIds,
    }) {
      const cleanRevokeIds = revokeDeviceIds
        ? revokeDeviceIds.map((id) => id.trim()).filter(Boolean)
        : [];
      const hashableArgs: Record<string, unknown> = {
        maxActiveDevices,
        ...(cleanRevokeIds.length > 0 ? { revokeDeviceIds: cleanRevokeIds } : {}),
      };
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminAuth:updateDeviceLimit',
        args: hashableArgs,
      });
      return backend.updateDeviceLimit({
        sessionToken,
        operationGrant,
        maxActiveDevices,
        ...(cleanRevokeIds.length > 0 ? { revokeDeviceIds: cleanRevokeIds } : {}),
      });
    },

    async authorizedRevokeDevice({ sessionToken, targetDeviceId }) {
      const cleanTarget = targetDeviceId.trim();
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminAuth:revokeAuthorizedDevice',
        args: { targetDeviceId: cleanTarget },
      });
      return backend.revokeAuthorizedDevice({
        sessionToken,
        operationGrant,
        targetDeviceId: cleanTarget,
      });
    },

    async authorizedRenameDevice({ sessionToken, targetDeviceId, label }) {
      const cleanTarget = targetDeviceId.trim();
      const cleanLabel = label.replace(/\s+/g, ' ').trim();
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminAuth:renameAuthorizedDevice',
        args: { targetDeviceId: cleanTarget, label: cleanLabel },
      });
      return backend.renameAuthorizedDevice({
        sessionToken,
        operationGrant,
        targetDeviceId: cleanTarget,
        label: cleanLabel,
      });
    },

    async authorizedCreateEphemeris(params) {
      const cleanArgs = stripUndefinedAndAuthKeys(
        params as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: params.sessionToken,
        operation: 'adminEphemerides:createEphemeris',
        args: cleanArgs,
      });
      return backend.createEphemeris({
        ...(cleanArgs as unknown as Omit<CreateEphemerisArgs, 'sessionToken'>),
        sessionToken: params.sessionToken,
        operationGrant,
      });
    },

    async authorizedUpdateEphemeris(params) {
      const cleanArgs = stripUndefinedAndAuthKeys(
        params as unknown as Record<string, unknown>
      );
      const operationGrant = await requestOperationGrant({
        sessionToken: params.sessionToken,
        operation: 'adminEphemerides:updateEphemeris',
        args: cleanArgs,
      });
      return backend.updateEphemeris({
        ...(cleanArgs as unknown as Omit<UpdateEphemerisArgs, 'sessionToken'>),
        sessionToken: params.sessionToken,
        operationGrant,
      });
    },

    async authorizedDeleteEphemeris({ sessionToken, ephemerisId }) {
      const cleanArgs = { ephemerisId };
      const operationGrant = await requestOperationGrant({
        sessionToken,
        operation: 'adminEphemerides:deleteEphemeris',
        args: cleanArgs,
      });
      return backend.deleteEphemeris({
        sessionToken,
        operationGrant,
        ephemerisId,
      });
    },

    async authorizedImportEphemeridesBatch(params) {
      const cleanItems = params.items.map((item) => {
        const cleaned: Record<string, unknown> = {
          month: item.month,
          day: item.day,
          title: item.title,
          text: item.text,
        };
        if (item.year !== undefined) cleaned.year = item.year;
        if (item.kind !== undefined) cleaned.kind = item.kind;
        if (item.recurrence !== undefined) {
          const rec: Record<string, unknown> = {
            type: item.recurrence.type,
            month: item.recurrence.month,
            ordinal: item.recurrence.ordinal,
            weekday: item.recurrence.weekday,
          };
          if (item.recurrence.referenceYear !== undefined) {
            rec.referenceYear = item.recurrence.referenceYear;
          }
          cleaned.recurrence = rec;
        }
        if (item.source !== undefined && item.source.trim().length > 0) {
          cleaned.source = item.source;
        }
        if (item.status !== undefined) cleaned.status = item.status;
        return cleaned;
      });
      const cleanArgs: Record<string, unknown> = {
        mode: params.mode,
        items: cleanItems,
      };
      if (params.targetMonth !== undefined) {
        cleanArgs.targetMonth = params.targetMonth;
      }
      if (params.targetYear !== undefined) {
        cleanArgs.targetYear = params.targetYear;
      }
      if (params.expectedDeleteCount !== undefined) {
        cleanArgs.expectedDeleteCount = params.expectedDeleteCount;
      }
      const operationGrant = await requestOperationGrant({
        sessionToken: params.sessionToken,
        operation: 'adminEphemerides:importEphemeridesBatch',
        args: cleanArgs,
      });
      return backend.importEphemeridesBatch({
        ...(cleanArgs as unknown as Omit<
          ImportEphemeridesBatchArgs,
          'sessionToken'
        >),
        sessionToken: params.sessionToken,
        operationGrant,
      });
    },
  };
}
