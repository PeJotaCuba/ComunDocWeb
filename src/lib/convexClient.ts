import { ConvexHttpClient } from 'convex/browser';
import { makeFunctionReference } from 'convex/server';
import {
  CONVEX_DEPLOYMENT_URL,
  type AddDocumentVersionArgs,
  type AdminHomeHighlightItem,
  type AdminSession,
  type AuthorPortraitSummary,
  type AuthorSpeakerId,
  type AuthorizedDevicesListResult,
  type AvailableHomeHighlightCandidates,
  type CatalogDocument,
  type CategoryItem,
  type CreateEphemerisArgs,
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
  type EphemerisListResult,
  type EphemerisStatus,
  type EphemerisSummary,
  type HomeHighlightTargetType,
  type ImportDocumentArgs,
  type ImportDocumentResult,
  type ImportEphemeridesBatchArgs,
  type ImportEphemeridesBatchResult,
  type OperationChallengeResult,
  type OperationGrantResult,
  type SessionStatusResult,
  type StoredSection,
  type UpdateCredentialArgs,
  type UpdateDocumentArgs,
  type UpdateEphemerisArgs,
  type UpsertAuthorPortraitArgs,
  type UpsertCategoryArgs,
  type UpsertSectionArgs,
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
  listAuthorPortraits(args: {
    sessionToken: string;
  }): Promise<AuthorPortraitSummary[]>;
  listHomeHighlights(args: {
    sessionToken: string;
  }): Promise<AdminHomeHighlightItem[]>;
  listAvailableHomeHighlightCandidates(args: {
    sessionToken: string;
  }): Promise<AvailableHomeHighlightCandidates>;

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
  uploadBinaryFile(
    uploadUrl: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<string>;
  importDocumentWithSections(
    args: ImportDocumentArgs & { operationGrant: string }
  ): Promise<ImportDocumentResult>;
  updateDocument(
    args: UpdateDocumentArgs & { operationGrant: string }
  ): Promise<{ id: string; revision: number }>;
  setDocumentStatus(args: {
    sessionToken: string;
    operationGrant: string;
    documentId: string;
    status: DocumentStatus;
  }): Promise<{ id: string; status: DocumentStatus }>;
  addDocumentVersion(
    args: AddDocumentVersionArgs & { operationGrant: string }
  ): Promise<{ versionId: string }>;
  upsertSection(
    args: UpsertSectionArgs & { operationGrant: string }
  ): Promise<{ sectionId: string }>;
  publishVersion(args: {
    sessionToken: string;
    operationGrant: string;
    documentId: string;
    versionId: string;
  }): Promise<unknown>;

  // Retratos oficiales por orador (Discursos)
  generateAuthorPortraitUploadUrl(args: {
    sessionToken: string;
    operationGrant: string;
    mimeType: string;
    sizeBytes?: number;
    variant?: 'portrait' | 'thumbnail';
  }): Promise<string>;
  upsertAuthorPortrait(
    args: UpsertAuthorPortraitArgs & { operationGrant: string }
  ): Promise<{
    id: string;
    speakerId: AuthorSpeakerId;
    revision: number;
    updatedAt: number;
  }>;
  removeAuthorPortrait(args: {
    sessionToken: string;
    operationGrant: string;
    speakerId: AuthorSpeakerId;
  }): Promise<{
    removed: boolean;
    speakerId: AuthorSpeakerId;
    revision: number;
  }>;

  // Novedades de Inicio (homeHighlights)
  addHomeHighlight(args: {
    sessionToken: string;
    operationGrant: string;
    targetType: HomeHighlightTargetType;
    documentId?: string;
    newsId?: string;
    setAsFeatured?: boolean;
  }): Promise<{ id: string }>;
  reorderHomeHighlights(args: {
    sessionToken: string;
    operationGrant: string;
    orderedIds: string[];
  }): Promise<{ updated: number }>;
  setFeaturedHomeHighlight(args: {
    sessionToken: string;
    operationGrant: string;
    highlightId: string;
    isFeatured: boolean;
  }): Promise<{ id: string; isFeatured: boolean }>;
  removeHomeHighlight(args: {
    sessionToken: string;
    operationGrant: string;
    highlightId: string;
  }): Promise<{ removed: boolean }>;

  invokeHomeHighlightMutation?<TResult = unknown>(
    operation: `adminHomeHighlights:${string}`,
    args: Record<string, unknown> & {
      sessionToken: string;
      operationGrant: string;
    }
  ): Promise<TResult>;

  // Efemérides cubanas (adminEphemerides)
  getEphemeridesSummary(args: {
    sessionToken: string;
  }): Promise<EphemerisSummary>;
  listEphemerides(args: {
    sessionToken: string;
    month?: number;
    day?: number;
    statusFilter?: EphemerisStatus;
    search?: string;
    limit?: number;
  }): Promise<EphemerisListResult>;
  previewEphemerisScopeCount(args: {
    sessionToken: string;
    scope: 'month' | 'year';
    targetMonth?: number;
    targetYear?: number;
  }): Promise<{
    scope: 'month' | 'year';
    targetMonth?: number;
    targetYear?: number;
    existingCount: number;
  }>;
  createEphemeris(
    args: CreateEphemerisArgs & { operationGrant: string }
  ): Promise<{ id: string; revision: number }>;
  updateEphemeris(
    args: UpdateEphemerisArgs & { operationGrant: string }
  ): Promise<{ id: string; revision: number }>;
  deleteEphemeris(args: {
    sessionToken: string;
    operationGrant: string;
    ephemerisId: string;
  }): Promise<{ removed: boolean; revision: number }>;
  importEphemeridesBatch(
    args: ImportEphemeridesBatchArgs & { operationGrant: string }
  ): Promise<ImportEphemeridesBatchResult>;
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

const updateDocumentRef = makeFunctionReference<
  'mutation',
  UpdateDocumentArgs & Record<string, unknown> & { operationGrant: string },
  { id: string; revision: number }
>('adminCatalog:updateDocument');

const setDocumentStatusRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    documentId: string;
    status: DocumentStatus;
  },
  { id: string; status: DocumentStatus }
>('adminCatalog:setDocumentStatus');

const addDocumentVersionRef = makeFunctionReference<
  'mutation',
  AddDocumentVersionArgs & Record<string, unknown> & { operationGrant: string },
  { versionId: string }
>('adminCatalog:addDocumentVersion');

const upsertSectionRef = makeFunctionReference<
  'mutation',
  UpsertSectionArgs & Record<string, unknown> & { operationGrant: string },
  { sectionId: string }
>('adminCatalog:upsertSection');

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

const listAuthorPortraitsRef = makeFunctionReference<
  'query',
  { sessionToken: string },
  AuthorPortraitSummary[]
>('adminCatalog:listAuthorPortraits');

const generateAuthorPortraitUploadUrlRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    mimeType: string;
    sizeBytes?: number;
    variant?: 'portrait' | 'thumbnail';
  },
  string | { uploadUrl: string }
>('adminCatalog:generateAuthorPortraitUploadUrl');

const upsertAuthorPortraitRef = makeFunctionReference<
  'mutation',
  UpsertAuthorPortraitArgs & Record<string, unknown> & { operationGrant: string },
  {
    id: string;
    speakerId: AuthorSpeakerId;
    revision: number;
    updatedAt: number;
  }
>('adminCatalog:upsertAuthorPortrait');

const removeAuthorPortraitRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    speakerId: AuthorSpeakerId;
  },
  {
    removed: boolean;
    speakerId: AuthorSpeakerId;
    revision: number;
  }
>('adminCatalog:removeAuthorPortrait');

const listHomeHighlightsRef = makeFunctionReference<
  'query',
  { sessionToken: string },
  AdminHomeHighlightItem[]
>('adminHomeHighlights:listHomeHighlights');

const listAvailableHomeHighlightCandidatesRef = makeFunctionReference<
  'query',
  { sessionToken: string },
  AvailableHomeHighlightCandidates
>('adminHomeHighlights:listAvailableCandidates');

const addHomeHighlightRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    targetType: HomeHighlightTargetType;
    documentId?: string;
    newsId?: string;
    setAsFeatured?: boolean;
  },
  { id: string }
>('adminHomeHighlights:addHomeHighlight');

const reorderHomeHighlightsRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    orderedIds: string[];
  },
  { updated: number }
>('adminHomeHighlights:reorderHomeHighlights');

const setFeaturedHomeHighlightRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    highlightId: string;
    isFeatured: boolean;
  },
  { id: string; isFeatured: boolean }
>('adminHomeHighlights:setFeaturedHomeHighlight');

const removeHomeHighlightRef = makeFunctionReference<
  'mutation',
  {
    sessionToken: string;
    operationGrant: string;
    highlightId: string;
  },
  { removed: boolean }
>('adminHomeHighlights:removeHomeHighlight');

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
        typeof rec.versionLabel === 'string'
          ? rec.versionLabel
          : typeof rec.currentVersionLabel === 'string'
            ? rec.currentVersionLabel
            : undefined,
      matchedBy:
        typeof rec.matchedBy === 'string'
          ? rec.matchedBy
          : typeof rec.matchType === 'string'
            ? rec.matchType
            : matchedBy,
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

function extractUploadUrlResult(result: string | { uploadUrl: string }): string {
  if (typeof result === 'string' && result.trim()) {
    return result.trim();
  }
  if (result && typeof result === 'object' && typeof result.uploadUrl === 'string') {
    return result.uploadUrl.trim();
  }
  throw new Error('El servidor no devolvió una URL de subida válida.');
}

export function createConvexComunDocClient(
  deploymentUrl: string = CONVEX_DEPLOYMENT_URL
): ComunDocBackendClient {
  const client = new ConvexHttpClient(deploymentUrl);

  async function uploadBinaryFileImpl(
    uploadUrl: string,
    bytes: Uint8Array,
    contentType: string
  ): Promise<string> {
    const parsed = new URL(uploadUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      throw new Error('La URL de subida devuelta por el servidor no es segura.');
    }

    const bodyCopy = new Uint8Array(bytes.byteLength);
    bodyCopy.set(bytes);

    const response = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Type': contentType,
      },
      body: bodyCopy,
    });

    if (!response.ok) {
      throw new Error(`Falló la subida del archivo (HTTP ${response.status}).`);
    }

    const json = (await response.json()) as { storageId?: string };
    if (!json?.storageId || typeof json.storageId !== 'string') {
      throw new Error('La subida del archivo no devolvió un storageId válido.');
    }
    return json.storageId;
  }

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
      return extractUploadUrlResult(result);
    },

    async uploadSourceTextFile(uploadUrl, bytes) {
      return uploadBinaryFileImpl(uploadUrl, bytes, 'text/plain');
    },

    uploadBinaryFile: uploadBinaryFileImpl,

    async importDocumentWithSections(args) {
      return client.mutation(
        importDocumentWithSectionsRef,
        args as ImportDocumentArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async updateDocument(args) {
      return client.mutation(
        updateDocumentRef,
        args as UpdateDocumentArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async setDocumentStatus(args) {
      return client.mutation(setDocumentStatusRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        documentId: args.documentId,
        status: args.status,
      });
    },

    async addDocumentVersion(args) {
      return client.mutation(
        addDocumentVersionRef,
        args as AddDocumentVersionArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async upsertSection(args) {
      return client.mutation(
        upsertSectionRef,
        args as UpsertSectionArgs & Record<string, unknown> & { operationGrant: string }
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

    async listAuthorPortraits(args) {
      const result = await client.query(listAuthorPortraitsRef, {
        sessionToken: args.sessionToken,
      });
      return Array.isArray(result) ? result : [];
    },

    async generateAuthorPortraitUploadUrl(args) {
      const mutationArgs: {
        sessionToken: string;
        operationGrant: string;
        mimeType: string;
        sizeBytes?: number;
        variant?: 'portrait' | 'thumbnail';
      } = {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        mimeType: args.mimeType,
      };
      if (typeof args.sizeBytes === 'number' && Number.isFinite(args.sizeBytes)) {
        mutationArgs.sizeBytes = args.sizeBytes;
      }
      if (args.variant === 'portrait' || args.variant === 'thumbnail') {
        mutationArgs.variant = args.variant;
      }
      const result = await client.mutation(
        generateAuthorPortraitUploadUrlRef,
        mutationArgs
      );
      return extractUploadUrlResult(result);
    },

    async upsertAuthorPortrait(args) {
      return client.mutation(
        upsertAuthorPortraitRef,
        args as UpsertAuthorPortraitArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async removeAuthorPortrait(args) {
      return client.mutation(removeAuthorPortraitRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        speakerId: args.speakerId,
      });
    },

    async listHomeHighlights(args) {
      const result = await client.query(listHomeHighlightsRef, {
        sessionToken: args.sessionToken,
      });
      return Array.isArray(result) ? result : [];
    },

    async listAvailableHomeHighlightCandidates(args) {
      const result = await client.query(listAvailableHomeHighlightCandidatesRef, {
        sessionToken: args.sessionToken,
      });
      return {
        documents: Array.isArray(result?.documents) ? result.documents : [],
        news: Array.isArray(result?.news) ? result.news : [],
      };
    },

    async addHomeHighlight(args) {
      const mutationArgs: {
        sessionToken: string;
        operationGrant: string;
        targetType: HomeHighlightTargetType;
        documentId?: string;
        newsId?: string;
        setAsFeatured?: boolean;
      } = {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        targetType: args.targetType,
      };
      if (args.documentId) mutationArgs.documentId = args.documentId;
      if (args.newsId) mutationArgs.newsId = args.newsId;
      if (typeof args.setAsFeatured === 'boolean') {
        mutationArgs.setAsFeatured = args.setAsFeatured;
      }
      return client.mutation(addHomeHighlightRef, mutationArgs);
    },

    async reorderHomeHighlights(args) {
      return client.mutation(reorderHomeHighlightsRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        orderedIds: args.orderedIds,
      });
    },

    async setFeaturedHomeHighlight(args) {
      return client.mutation(setFeaturedHomeHighlightRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        highlightId: args.highlightId,
        isFeatured: args.isFeatured,
      });
    },

    async removeHomeHighlight(args) {
      return client.mutation(removeHomeHighlightRef, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        highlightId: args.highlightId,
      });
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

    async getEphemeridesSummary(args) {
      const ref = makeFunctionReference<
        'query',
        { sessionToken: string },
        EphemerisSummary
      >('adminEphemerides:getSummary');
      return client.query(ref, { sessionToken: args.sessionToken });
    },

    async listEphemerides(args) {
      const ref = makeFunctionReference<
        'query',
        {
          sessionToken: string;
          month?: number;
          day?: number;
          statusFilter?: EphemerisStatus;
          search?: string;
          limit?: number;
        },
        EphemerisListResult
      >('adminEphemerides:list');
      const queryArgs: {
        sessionToken: string;
        month?: number;
        day?: number;
        statusFilter?: EphemerisStatus;
        search?: string;
        limit?: number;
      } = { sessionToken: args.sessionToken };
      if (args.month !== undefined) queryArgs.month = args.month;
      if (args.day !== undefined) queryArgs.day = args.day;
      if (args.statusFilter) queryArgs.statusFilter = args.statusFilter;
      if (args.search && args.search.trim().length > 0) {
        queryArgs.search = args.search.trim();
      }
      if (args.limit !== undefined) queryArgs.limit = args.limit;
      const result = await client.query(ref, queryArgs);
      return {
        items: Array.isArray(result?.items) ? result.items : [],
        totalMatched:
          typeof result?.totalMatched === 'number' ? result.totalMatched : 0,
        dayCountsInMonth: result?.dayCountsInMonth ?? {},
      };
    },

    async previewEphemerisScopeCount(args) {
      const ref = makeFunctionReference<
        'query',
        {
          sessionToken: string;
          scope: 'month' | 'year';
          targetMonth?: number;
          targetYear?: number;
        },
        {
          scope: 'month' | 'year';
          targetMonth?: number;
          targetYear?: number;
          existingCount: number;
        }
      >('adminEphemerides:previewScopeCount');
      const queryArgs: {
        sessionToken: string;
        scope: 'month' | 'year';
        targetMonth?: number;
        targetYear?: number;
      } = {
        sessionToken: args.sessionToken,
        scope: args.scope,
      };
      if (args.targetMonth !== undefined) {
        queryArgs.targetMonth = args.targetMonth;
      }
      if (args.targetYear !== undefined) {
        queryArgs.targetYear = args.targetYear;
      }
      return client.query(ref, queryArgs);
    },

    async createEphemeris(args) {
      const ref = makeFunctionReference<
        'mutation',
        Record<string, unknown>,
        { id: string; revision: number }
      >('adminEphemerides:createEphemeris');
      return client.mutation(
        ref,
        args as CreateEphemerisArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async updateEphemeris(args) {
      const ref = makeFunctionReference<
        'mutation',
        Record<string, unknown>,
        { id: string; revision: number }
      >('adminEphemerides:updateEphemeris');
      return client.mutation(
        ref,
        args as UpdateEphemerisArgs & Record<string, unknown> & { operationGrant: string }
      );
    },

    async deleteEphemeris(args) {
      const ref = makeFunctionReference<
        'mutation',
        { sessionToken: string; operationGrant: string; ephemerisId: string },
        { removed: boolean; revision: number }
      >('adminEphemerides:deleteEphemeris');
      return client.mutation(ref, {
        sessionToken: args.sessionToken,
        operationGrant: args.operationGrant,
        ephemerisId: args.ephemerisId,
      });
    },

    async importEphemeridesBatch(args) {
      const ref = makeFunctionReference<
        'mutation',
        Record<string, unknown>,
        ImportEphemeridesBatchResult
      >('adminEphemerides:importEphemeridesBatch');
      return client.mutation(
        ref,
        args as ImportEphemeridesBatchArgs & Record<string, unknown> & { operationGrant: string }
      );
    },
  };
}
