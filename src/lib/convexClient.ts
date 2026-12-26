import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import {
  CONVEX_DEPLOYMENT_URL,
  type AdminSession,
  type AuthorizedDevicesListResult,
  type CatalogDocument,
  type CategoryItem,
  type CredentialType,
  type DeviceChallengeResult,
  type DeviceLimitValue,
  type DeviceRecoverArgs,
  type DeviceSecurityStatus,
  type DeviceSignInArgs,
  type DocumentStatus,
  type DocumentVersion,
  type DuplicateCheckResult,
  type DuplicateMatch,
  type ImportDocumentArgs,
  type ImportDocumentResult,
  type OperationChallengeResult,
  type OperationGrantResult,
  type SessionStatusResult,
  type StoredSection,
  type UpdateCredentialArgs,
  type UpsertCategoryArgs,
} from '../types/comundoc.ts';

export interface ComunDocBackendClient {
  readonly deploymentUrl: string;
  checkPublicConnection(): Promise<CategoryItem[]>;

  // DeviceAuth actions (fail-closed, sin signIn legado)
  getDeviceSecurityStatus(): Promise<DeviceSecurityStatus>;
  beginDeviceChallenge(args: {
    username: string;
    devicePublicKeyJwk: string;
    origin: string;
    purpose: 'login' | 'recover';
  }): Promise<DeviceChallengeResult>;
  signInDevice(args: DeviceSignInArgs): Promise<AdminSession>;
  recoverDevice(args: DeviceRecoverArgs): Promise<AdminSession>;
  beginOperationChallenge(args: {
    sessionToken: string;
    operation: string;
    argsHash: string;
    origin: string;
  }): Promise<OperationChallengeResult>;
  authorizeOperation(args: {
    sessionToken: string;
    challengeId: string;
    signature: string;
    operation: string;
    argsHash: string;
    origin: string;
  }): Promise<OperationGrantResult>;
  updateCredential(args: UpdateCredentialArgs): Promise<AdminSession>;
  listAuthorizedDevices(args: {
    sessionToken: string;
  }): Promise<AuthorizedDevicesListResult>;
  updateDeviceLimit(args: {
    sessionToken: string;
    operationGrant: string;
    maxActiveDevices: DeviceLimitValue;
    revokeDeviceIds?: string[];
  }): Promise<{
    maxActiveDevices: DeviceLimitValue;
    activeDeviceCount: number;
    revokedCount: number;
  }>;
  revokeAuthorizedDevice(args: {
    sessionToken: string;
    operationGrant: string;
    targetDeviceId: string;
  }): Promise<{
    revokedDeviceId: string;
    activeDeviceCount: number;
  }>;
  renameAuthorizedDevice(args: {
    sessionToken: string;
    operationGrant: string;
    targetDeviceId: string;
    label: string;
  }): Promise<{
    targetDeviceId: string;
    label: string;
  }>;
  getSessionStatus(args: { sessionToken: string }): Promise<SessionStatusResult>;
  signOut(args: { sessionToken: string }): Promise<void>;

  // Queries protegidas por sessionToken vinculado al dispositivo
  listCategories(args: { sessionToken: string }): Promise<CategoryItem[]>;
  listDocuments(args: {
    sessionToken: string;
    statusFilter?: DocumentStatus;
    categorySlug?: string;
  }): Promise<CatalogDocument[]>;
  checkDuplicateFingerprint(args: {
    sessionToken: string;
    contentSha256?: string;
    sourceFileSha256?: string;
  }): Promise<DuplicateCheckResult>;
  listVersionsByDocument(args: {
    sessionToken: string;
    documentId: string;
  }): Promise<DocumentVersion[]>;
  listSectionsByVersion(args: {
    sessionToken: string;
    documentId: string;
    versionId: string;
  }): Promise<StoredSection[]>;

  // Mutations protegidas por sessionToken + operationGrant de un solo uso
  upsertCategory(
    args: UpsertCategoryArgs & { operationGrant: string }
  ): Promise<unknown>;
  generateSourceUploadUrl(args: {
    sessionToken: string;
    operationGrant: string;
    mimeType: string;
    sizeBytes?: number;
  }): Promise<string>;
  uploadSourceTextFile(uploadUrl: string, bytes: Uint8Array): Promise<string>;
  importDocumentWithSections(
    args: ImportDocumentArgs & { operationGrant: string }
  ): Promise<ImportDocumentResult>;
  publishVersion(args: {
    sessionToken: string;
    operationGrant: string;
    documentId: string;
    versionId: string;
  }): Promise<unknown>;
  invokeHomeHighlightMutation?<TResult = unknown>(
    operation: `adminHomeHighlights:${string}`,
    args: Record<string, unknown> & {
      sessionToken: string;
      operationGrant: string;
    }
  ): Promise<TResult>;
}

const publicCategoriesListRef = makeFunctionReference<
  'query',
  Record<string, never>,
  CategoryItem[]
>('categories:list');

const getDeviceSecurityStatusRef = makeFunctionReference<
  'action',
  Record<string, never>,
  DeviceSecurityStatus
>('adminAuth:getDeviceSecurityStatus');

const beginDeviceChallengeRef = makeFunctionReference<
  'action',
  {
    username: string;
    devicePublicKeyJwk: string;
    origin: string;
    purpose: 'login' | 'recover';
  },
  DeviceChallengeResult
>('adminAuth:beginDeviceChallenge');

const signInDeviceRef = makeFunctionReference<
  'action',
  DeviceSignInArgs & Record<string, unknown>,
  AdminSession
>('adminAuth:signInDevice');

const recoverDeviceRef = makeFunctionReference<
  'action',
  DeviceRecoverArgs & Record<string, unknown>,
  AdminSession
>('adminAuth:recoverDevice');

const beginOperationChallengeRef = makeFunctionReference<
  'action',
  { sessionToken: string; operation: string; argsHash: string; origin: string },
  OperationChallengeResult
>('adminAuth:beginOperationChallenge');

const authorizeOperationRef = makeFunctionReference<
  'action',
  {
    sessionToken: string;
    challengeId: string;
    signature: string;
    operation: string;
    argsHash: string;
    origin: string;
  },
  OperationGrantResult
>('adminAuth:authorizeOperation');

const updateCredentialRef = makeFunctionReference<
  'action',
  UpdateCredentialArgs & Record<string, unknown>,
  AdminSession
>('adminAuth:updateCredential');

const getSessionStatusRef = makeFunctionReference<
  'action',
  { sessionToken: string },
  SessionStatusResult
>('adminAuth:getSessionStatus');

const signOutRef = makeFunctionReference<
  'action',
  { sessionToken: string },
  unknown
>('adminAuth:signOut');

const listAuthorizedDevicesRef = makeFunctionReference<
  'action',
  { sessionToken: string },
  AuthorizedDevicesListResult
>('adminAuth:listAuthorizedDevices');

const updateDeviceLimitRef = makeFunctionReference<
  'action',
  {
    sessionToken: string;
    operationGrant: string;
    maxActiveDevices: number;
    revokeDeviceIds?: string[];
  },
  {
    maxActiveDevices: DeviceLimitValue;
    activeDeviceCount: number;
    revokedCount: number;
  }
>('adminAuth:updateDeviceLimit');

const revokeAuthorizedDeviceRef = makeFunctionReference<
  'action',
  {
    sessionToken: string;
    operationGrant: string;
    targetDeviceId: string;
  },
  {
    revokedDeviceId: string;
    activeDeviceCount: number;
  }
>('adminAuth:revokeAuthorizedDevice');

const renameAuthorizedDeviceRef = makeFunctionReference<
  'action',
  {
    sessionToken: string;
    operationGrant: string;
    targetDeviceId: string;
    label: string;
  },
  {
    targetDeviceId: string;
    label: string;
  }
>('adminAuth:renameAuthorizedDevice');

const listCategoriesRef = makeFunctionReference<
  'query',
  { sessionToken: string },
  CategoryItem[]
>('adminCatalog:listCategories');

const listDocumentsRef = makeFunctionReference<
  'query',
  { sessionToken: string; statusFilter?: DocumentStatus; categorySlug?: string },
  CatalogDocument[]
>('adminCatalog:listDocuments');

const checkDuplicateFingerprintRef = makeFunctionReference<
  'query',
  { sessionToken: string; contentSha256?: string; sourceFileSha256?: string },
  unknown
>('adminCatalog:checkDuplicateFingerprint');

const generateSourceUploadUrlRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    mimeType: string;
    sizeBytes?: number;
  },
  string | { uploadUrl: string }
>('adminCatalog:generateSourceUploadUrl');

const importDocumentWithSectionsRef = makeFunctionReference<
  'mutation',
  ImportDocumentArgs & Record<string, unknown> & { operationGrant: string },
  ImportDocumentResult
>('adminCatalog:importDocumentWithSections');

const publishVersionRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    documentId: string;
    versionId: string;
  },
  unknown
>('adminCatalog:publishVersion');

const upsertCategoryRef = makeFunctionReference<
  'mutation',
  UpsertCategoryArgs & Record<string, unknown> & { operationGrant: string },
  unknown
>('adminCatalog:upsertCategory');

const listVersionsByDocumentRef = makeFunctionReference<
  'query',
  { sessionToken: string; documentId: string },
  DocumentVersion[]
>('adminCatalog:listVersionsByDocument');

const listSectionsByVersionRef = makeFunctionReference<
  'query',
  { sessionToken: string; documentId: string; versionId: string },
  StoredSection[]
>('adminCatalog:listSectionsByVersion');

function normalizeDuplicateResponse(raw: unknown): DuplicateCheckResult {
  if (!raw || typeof raw !== 'object') {
    return { isDuplicate: false, matches: [], raw };
  }

  const obj = raw as Record<string, unknown>;
  const matches: DuplicateMatch[] = [];

  const pushEntry = (item: unknown, matchedBy?: string) => {
    if (!item || typeof item !== 'object') return;
    const rec = item as Record<string, unknown>;
    matches.push({
      documentId:
        typeof rec.documentId === 'string'
          ? rec.documentId
          : typeof rec._id === 'string'
            ? rec._id
            : typeof rec.id === 'string'
              ? rec.id
              : undefined,
      versionId: typeof rec.versionId === 'string' ? rec.versionId : undefined,
      title: typeof rec.title === 'string' ? rec.title : undefined,
      categorySlug:
        typeof rec.categorySlug === 'string' ? rec.categorySlug : undefined,
      status: typeof rec.status === 'string' ? rec.status : undefined,
      versionLabel:
        typeof rec.versionLabel === 'string' ? rec.versionLabel : undefined,
      matchedBy:
        typeof rec.matchedBy === 'string' ? rec.matchedBy : matchedBy,
    });
  };

  if (Array.isArray(obj.matches)) {
    for (const item of obj.matches) pushEntry(item);
  }
  if (Array.isArray(obj.duplicates)) {
    for (const item of obj.duplicates) pushEntry(item);
  }
  if (Array.isArray(obj.contentMatches)) {
    for (const item of obj.contentMatches) pushEntry(item, 'contentSha256');
  }
  if (Array.isArray(obj.sourceFileMatches)) {
    for (const item of obj.sourceFileMatches) pushEntry(item, 'sourceFileSha256');
  }
  if (obj.existingDocument && typeof obj.existingDocument === 'object') {
    pushEntry(obj.existingDocument);
  }
  if (obj.document && typeof obj.document === 'object') {
    pushEntry(obj.document);
  }

  const explicitFlag =
    obj.isDuplicate === true ||
    obj.duplicate === true ||
    obj.exists === true ||
    obj.found === true;

  if (
    explicitFlag &&
    matches.length === 0 &&
    (typeof obj.documentId === 'string' || typeof obj.title === 'string')
  ) {
    pushEntry(obj);
  }

  return {
    isDuplicate: explicitFlag || matches.length > 0,
    matches,
    raw,
  };
}

export function extractConvexErrorMessage(error: unknown): string {
  if (!(error instanceof Error)) {
    return 'No se pudo completar la comunicación con el servidor.';
  }
  const maybeData = (error as { data?: unknown }).data;
  if (maybeData && typeof maybeData === 'object') {
    const dataRecord = maybeData as Record<string, unknown>;
    if (typeof dataRecord.message === 'string' && dataRecord.message.trim()) {
      return dataRecord.message.trim();
    }
  } else if (typeof maybeData === 'string' && maybeData.trim()) {
    return maybeData.trim();
  }

  const msg = error.message || '';
  if (msg.includes('Failed to fetch') || msg.includes('NetworkError')) {
    return 'No hay conexión con https://famous-emu-297.convex.cloud. Verifica tu red e intenta de nuevo.';
  }
  const cleaned = msg
    .replace(/^\[CONVEX[^\]]*\]\s*/i, '')
    .replace(/^Uncaught (?:ConvexError|Error):\s*/i, '')
    .replace(/\s+at\s+.+$/s, '')
    .trim();

  if (cleaned.startsWith('{') && cleaned.endsWith('}')) {
    try {
      const parsed = JSON.parse(cleaned) as Record<string, unknown>;
      if (typeof parsed.message === 'string' && parsed.message.trim()) {
        return parsed.message.trim();
      }
    } catch {
      // Si no es JSON válido, devolver el texto limpio.
    }
  }
  return cleaned || 'Error del servidor Convex.';
}

export function isValidCredentialType(value: string): value is CredentialType {
  return value === 'auto' || value === 'pin' || value === 'password';
}

export function createConvexComunDocClient(
  deploymentUrl: string = CONVEX_DEPLOYMENT_URL
): ComunDocBackendClient {
  const client = new ConvexHttpClient(deploymentUrl);

  return {
    deploymentUrl,

    async checkPublicConnection() {
      const result = await client.query(publicCategoriesListRef, {});
      return Array.isArray(result) ? result : [];
    },

    async getDeviceSecurityStatus() {
      return client.action(getDeviceSecurityStatusRef, {});
    },

    async beginDeviceChallenge(args) {
      return client.action(beginDeviceChallengeRef, args);
    },

    async signInDevice(args) {
      return client.action(
        signInDeviceRef,
        args as DeviceSignInArgs & Record<string, unknown>
      );
    },

    async recoverDevice(args) {
      return client.action(
        recoverDeviceRef,
        args as DeviceRecoverArgs & Record<string, unknown>
      );
    },

    async beginOperationChallenge(args) {
      return client.action(beginOperationChallengeRef, args);
    },

    async authorizeOperation(args) {
      return client.action(authorizeOperationRef, args);
    },

    async updateCredential(args) {
      return client.action(
        updateCredentialRef,
        args as UpdateCredentialArgs & Record<string, unknown>
      );
    },

    async listAuthorizedDevices(args) {
      return client.action(listAuthorizedDevicesRef, {
        sessionToken: args.sessionToken,
      });
    },

    async updateDeviceLimit(args) {
      const actionArgs: {
        sessionToken: string;
        operationGrant: string;
        maxActiveDevices: number;
        revokeDeviceIds?: string[];
      } = {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        maxActiveDevices: args.maxActiveDevices,
      };
      if (args.revokeDeviceIds && args.revokeDeviceIds.length > 0) {
        actionArgs.revokeDeviceIds = args.revokeDeviceIds;
      }
      return client.action(updateDeviceLimitRef, actionArgs);
    },

    async revokeAuthorizedDevice(args) {
      return client.action(revokeAuthorizedDeviceRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        targetDeviceId: args.targetDeviceId,
      });
    },

    async renameAuthorizedDevice(args) {
      return client.action(renameAuthorizedDeviceRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        targetDeviceId: args.targetDeviceId,
        label: args.label,
      });
    },

    async getSessionStatus(args) {
      return client.action(getSessionStatusRef, {
        sessionToken: args.sessionToken,
      });
    },

    async signOut(args) {
      await client.action(signOutRef, { sessionToken: args.sessionToken });
    },

    async listCategories(args) {
      const result = await client.query(listCategoriesRef, {
        sessionToken: args.sessionToken,
      });
      return Array.isArray(result) ? result : [];
    },

    async listDocuments(args) {
      const queryArgs: {
        sessionToken: string;
        statusFilter?: DocumentStatus;
        categorySlug?: string;
      } = { sessionToken: args.sessionToken };
      if (args.statusFilter) queryArgs.statusFilter = args.statusFilter;
      if (args.categorySlug) queryArgs.categorySlug = args.categorySlug;

      const result = await client.query(listDocumentsRef, queryArgs);
      return Array.isArray(result) ? result : [];
    },

    async checkDuplicateFingerprint(args) {
      const queryArgs: {
        sessionToken: string;
        contentSha256?: string;
        sourceFileSha256?: string;
      } = { sessionToken: args.sessionToken };
      if (args.contentSha256) queryArgs.contentSha256 = args.contentSha256;
      if (args.sourceFileSha256) queryArgs.sourceFileSha256 = args.sourceFileSha256;

      const result = await client.query(checkDuplicateFingerprintRef, queryArgs);
      return normalizeDuplicateResponse(result);
    },

    async generateSourceUploadUrl(args) {
      const mutationArgs: {
        sessionToken: string;
        operationGrant: string;
        mimeType: string;
        sizeBytes?: number;
      } = {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        mimeType: args.mimeType,
      };
      if (typeof args.sizeBytes === 'number' && Number.isFinite(args.sizeBytes)) {
        mutationArgs.sizeBytes = args.sizeBytes;
      }
      const result = await client.mutation(generateSourceUploadUrlRef, mutationArgs);
      if (typeof result === 'string' && result.trim()) {
        return result.trim();
      }
      if (result && typeof result === 'object' && typeof result.uploadUrl === 'string') {
        return result.uploadUrl.trim();
      }
      throw new Error('El servidor no devolvió una URL de subida válida.');
    },

    async uploadSourceTextFile(uploadUrl, bytes) {
      const parsed = new URL(uploadUrl);
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
        throw new Error('La URL de subida devuelta por el servidor no es segura.');
      }

      const bodyCopy = new Uint8Array(bytes.byteLength);
      bodyCopy.set(bytes);

      const response = await fetch(uploadUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
        },
        body: bodyCopy,
      });

      if (!response.ok) {
        throw new Error(`Falló la subida del archivo TXT (HTTP ${response.status}).`);
      }

      const json = (await response.json()) as { storageId?: string };
      if (!json?.storageId || typeof json.storageId !== 'string') {
        throw new Error('La subida del TXT no devolvió un storageId válido.');
      }
      return json.storageId;
    },

    async importDocumentWithSections(args) {
      return client.mutation(
        importDocumentWithSectionsRef,
        args as ImportDocumentArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async publishVersion(args) {
      return client.mutation(publishVersionRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        documentId: args.documentId,
        versionId: args.versionId,
      });
    },

    async upsertCategory(args) {
      return client.mutation(
        upsertCategoryRef,
        args as UpsertCategoryArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async invokeHomeHighlightMutation<TResult = unknown>(
      operation: `adminHomeHighlights:${string}`,
      args: Record<string, unknown> & {
        sessionToken: string;
        operationGrant: string;
      }
    ) {
      const ref = makeFunctionReference<
        'mutation',
        Record<string, unknown>,
        TResult
      >(operation);
      return client.mutation(ref, args);
    },

    async listVersionsByDocument(args) {
      const result = await client.query(listVersionsByDocumentRef, {
        sessionToken: args.sessionToken,
        documentId: args.documentId,
      });
      return Array.isArray(result) ? result : [];
    },

    async listSectionsByVersion(args) {
      const result = await client.query(listSectionsByVersionRef, {
        sessionToken: args.sessionToken,
        documentId: args.documentId,
        versionId: args.versionId,
      });
      return Array.isArray(result) ? result : [];
    },
  };
}
