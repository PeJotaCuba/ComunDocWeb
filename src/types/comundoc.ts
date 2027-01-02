export type DocumentStatus = 'borrador' | 'publicado' | 'archivado';

export type HierarchyLevel = 'title' | 'chapter' | 'section' | 'article' | 'paragraph';

export type ExtractionMethod = 'txt_utf8' | 'manual_txt';

export type LegislationStatus = 'vigente' | 'derogada' | 'proyecto';

export type VerificationStatus = 'verified' | 'pending_verification';

export type ReuseAuthorization =
  | 'authorized'
  | 'public_official_review_required'
  | 'pending_check';

export type CredentialType = 'auto' | 'pin' | 'password';
export type ConcreteCredentialType = 'pin' | 'password';

export const ALLOWED_CATEGORY_SLUGS = [
  'partido',
  'congresos_y_plenos',
  'discursos',
  'legislacion',
  'transformaciones_economicas_sociales',
  'materiales_de_estudio',
] as const;

export type KnownCategorySlug = (typeof ALLOWED_CATEGORY_SLUGS)[number];

export const LIMITS = {
  MAX_FILE_SIZE_BYTES: 20 * 1024 * 1024, // 20 MB
  MAX_FILES_PER_BATCH: 10,
  MAX_SECTIONS_PER_VERSION: 250,
  MAX_SECTION_BODY_BYTES: 60 * 1024, // 60 KB UTF-8
  MAX_HEADING_LENGTH: 180,
} as const;

const ENV_VITE_CONVEX_URL =
  typeof import.meta !== 'undefined'
    ? (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_CONVEX_URL
    : undefined;

export const CONVEX_DEPLOYMENT_URL =
  ENV_VITE_CONVEX_URL && ENV_VITE_CONVEX_URL.trim().startsWith('https://')
    ? ENV_VITE_CONVEX_URL.trim()
    : 'https://famous-emu-297.convex.cloud';

export const OFFICIAL_ICON_PATH = '/assets/aistudio/ComunDoc_Icono_Refinado_b8e595e5.png';

export interface UpsertCategoryArgs {
  sessionToken: string;
  operationGrant?: string;
  slug: KnownCategorySlug;
  title: string;
  description: string;
  sortOrder: number;
  status: 'publicado';
}

export type DeviceLimitValue = 1 | 2 | 3;

export interface DeviceSecurityStatus {
  configured: boolean;
  enforcementEnabled: boolean;
  allowedOriginConfigured?: boolean;
  recoveryKeyConfigured?: boolean;
  allowedOrigin?: string;
  deviceEnrolled?: boolean;
  activeDeviceCount?: number;
  maxActiveDevices?: DeviceLimitValue;
  mustChangePassword?: boolean;
}

export interface AuthorizedDeviceSummary {
  deviceId: string;
  label: string;
  allowedOrigin: string;
  status: 'active' | 'revoked';
  enrolledAt: number;
  lastUsedAt: number;
  revokedAt: number | null;
  revokedReason: string | null;
  isCurrent: boolean;
}

export interface AuthorizedDevicesListResult {
  maxActiveDevices: DeviceLimitValue;
  maxAllowedLimit: 3;
  activeDeviceCount: number;
  currentDeviceId: string;
  devices: AuthorizedDeviceSummary[];
}

export interface DeviceChallengeResult {
  challengeId: string;
  challenge: string;
  expiresAt: number;
  deviceId: string;
}

export interface OperationChallengeResult {
  challengeId: string;
  challenge: string;
  expiresAt: number;
}

export interface OperationGrantResult {
  operationGrant: string;
}

export interface AdminSession {
  sessionToken: string;
  username: string;
  mustChangePassword: boolean;
  expiresAt: number;
  passwordChangedAt?: number | null;
  deviceId: string;
  pinConfigured: boolean;
  passwordConfigured: boolean;
}

export interface DeviceSignInArgs {
  username: string;
  credential: string;
  credentialType: CredentialType;
  devicePublicKeyJwk: string;
  origin: string;
  challengeId: string;
  signature: string;
  confirmEnrollment: boolean;
}

export interface DeviceRecoverArgs {
  username: string;
  credential: string;
  credentialType: CredentialType;
  devicePublicKeyJwk: string;
  origin: string;
  challengeId: string;
  signature: string;
  recoveryKey: string;
}

export interface UpdateCredentialArgs {
  sessionToken: string;
  operationGrant: string;
  currentCredential: string;
  currentCredentialType: CredentialType;
  newCredential: string;
  newCredentialType: ConcreteCredentialType;
}

export interface SessionStatusResult {
  authenticated?: boolean;
  valid?: boolean;
  active?: boolean;
  username?: string;
  mustChangePassword?: boolean;
  expiresAt?: number;
  passwordChangedAt?: number | null;
  deviceId?: string | null;
  pinConfigured?: boolean;
  passwordConfigured?: boolean;
}

export interface CategoryItem {
  _id?: string;
  id?: string;
  slug: string;
  name?: string;
  title?: string;
  description?: string;
  sortOrder?: number;
  documentCount?: number;
}

export interface DocumentSectionInput {
  orderIndex: number;
  heading: string;
  body: string;
  pageReference?: string;
  hierarchyLevel?: HierarchyLevel;
}

export interface ParsedSection extends DocumentSectionInput {
  bodyBytes: number;
  headingLength: number;
  splitFromLargeBlock?: boolean;
  partLabel?: string;
}

export interface ParserIssue {
  level: 'error' | 'warning';
  code: string;
  message: string;
  sectionIndex?: number;
}

export interface ParsedHeaderMetadata {
  title?: string;
  categorySlug?: string;
  subtitle?: string;
  summary?: string;
  author?: string;
  topic?: string;
  documentCode?: string;
  documentType?: string;
  congressOrPlenum?: string;
  publishedDate?: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceReference?: string;
  versionLabel?: string;
  changeNote?: string;
  tags?: string[];
  pageCount?: number;
}

export interface DocumentParseResult {
  hasComundocHeader: boolean;
  headerMetadata: ParsedHeaderMetadata;
  normalizedContent: string;
  sections: ParsedSection[];
  pageCount?: number;
  totalBytes: number;
  issues: ParserIssue[];
  suggestedTitle: string;
  suggestedCategorySlug?: KnownCategorySlug;
  suggestedDocumentType?: string;
  suggestedAuthor?: string;
  suggestedSpeakerId?: AuthorSpeakerId;
  suggestedCongressOrPlenum?: string;
  suggestedTags?: string[];
  suggestionReason?: string;
  classificationConfidence?: 'unambiguous' | 'ambiguous' | 'none';
  ambiguityWarning?: string;
  structuralProfile?: 'constitution' | 'transformations' | 'generic';
  pageMarkersRemoved?: number;
  mergedLineBreaks?: number;
}

export type AuthorSpeakerId =
  | 'fidel-castro-ruz'
  | 'raul-castro-ruz'
  | 'miguel-diaz-canel-bermudez';

export interface AuthorPortraitSummary {
  speakerId: AuthorSpeakerId;
  displayName: string;
  hasPortrait: boolean;
  imageStorageId?: string;
  imageUrl?: string;
  thumbnailStorageId?: string;
  thumbnailUrl?: string;
  imageAlt?: string;
  imageCredit?: string;
  mimeType?: string;
  sizeBytes?: number;
  revision: number;
  updatedAt: number | null;
}

export type AuthorPortraitUploadVariant = 'portrait' | 'thumbnail';

export interface UpsertAuthorPortraitArgs {
  sessionToken: string;
  operationGrant?: string;
  speakerId: AuthorSpeakerId;
  imageStorageId?: string;
  imageUrl?: string;
  thumbnailStorageId?: string;
  thumbnailUrl?: string;
  clearPortrait?: boolean;
  clearThumbnail?: boolean;
  imageAlt?: string;
  imageCredit?: string;
  mimeType?: string;
  sizeBytes?: number;
}

export type HomeHighlightTargetType = 'document' | 'news';

export interface AdminHomeHighlightItem {
  _id: string;
  targetType: HomeHighlightTargetType;
  targetId: string;
  title: string;
  summary: string;
  categorySlug?: string;
  sourceName?: string;
  publishedDate?: string;
  targetStatus: DocumentStatus | null;
  isTargetAvailable: boolean;
  isVisibleOnHome: boolean;
  sortOrder: number;
  isFeatured: boolean;
  updatedAt: number;
}

export interface HomeHighlightCandidate {
  targetType: HomeHighlightTargetType;
  targetId: string;
  title: string;
  categorySlug?: string;
  sourceName?: string;
  publishedDate?: string;
}

export interface AvailableHomeHighlightCandidates {
  documents: HomeHighlightCandidate[];
  news: HomeHighlightCandidate[];
}

export interface EditableDocumentMetadata {
  categorySlug: string;
  title: string;
  subtitle: string;
  summary: string;
  author: string;
  topic: string;
  documentCode: string;
  documentType: string;
  congressOrPlenum: string;
  legislationStatus: '' | LegislationStatus;
  externalKey: string;
  verificationStatus: VerificationStatus;
  reuseAuthorization: ReuseAuthorization;
  sourceName: string;
  sourceUrl: string;
  sourceReference: string;
  publishedDate: string;
  versionLabel: string;
  changeNote: string;
  tagsText: string;
  sortOrderText: string;
  pageCountText: string;
  extractionMethod: ExtractionMethod;
}

export interface ManifestEntry {
  preparedTextFile: string;
  title?: string;
  subtitle?: string;
  summary?: string;
  categorySlug?: string;
  category?: string;
  author?: string;
  topic?: string;
  documentCode?: string;
  documentType?: string;
  congressOrPlenum?: string;
  legislationStatus?: string;
  externalKey?: string;
  verificationStatus?: string;
  reuseAuthorization?: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceReference?: string;
  publishedDate?: string;
  versionLabel?: string;
  changeNote?: string;
  tags?: string[] | string;
  sortOrder?: number;
  pageCount?: number;
}

export interface DuplicateMatch {
  documentId?: string;
  versionId?: string;
  title?: string;
  categorySlug?: string;
  status?: DocumentStatus | string;
  versionLabel?: string;
  matchedBy?: string;
}

export interface DuplicateCheckResult {
  isDuplicate: boolean;
  matches: DuplicateMatch[];
  raw?: unknown;
}

export interface ImportDocumentArgs {
  sessionToken: string;
  operationGrant?: string;
  targetDocumentId?: string;
  allowNewVersionOnDuplicate?: boolean;
  categorySlug: string;
  title: string;
  subtitle?: string;
  summary?: string;
  author?: string;
  topic?: string;
  documentCode?: string;
  documentType?: string;
  congressOrPlenum?: string;
  legislationStatus?: LegislationStatus;
  externalKey?: string;
  verificationStatus?: VerificationStatus;
  reuseAuthorization?: ReuseAuthorization;
  sourceName?: string;
  sourceUrl?: string;
  sourceReference?: string;
  sourceFileStorageId?: string;
  sourceFileName?: string;
  sourceMimeType?: string;
  sourceFileSizeBytes?: number;
  sourceFileSha256?: string;
  contentSha256?: string;
  extractionMethod: ExtractionMethod;
  pageCount?: number;
  publishedDate?: string;
  versionLabel: string;
  changeNote?: string;
  tags?: string[];
  sortOrder?: number;
  status: DocumentStatus;
  sections: DocumentSectionInput[];
}

export interface UpdateDocumentArgs {
  sessionToken: string;
  operationGrant?: string;
  documentId: string;
  categorySlug: string;
  title: string;
  subtitle?: string;
  summary?: string;
  author?: string;
  topic?: string;
  documentCode?: string;
  documentType?: string;
  congressOrPlenum?: string;
  legislationStatus?: LegislationStatus;
  externalKey?: string;
  verificationStatus?: VerificationStatus;
  reuseAuthorization?: ReuseAuthorization;
  sourceName?: string;
  sourceUrl?: string;
  sourceReference?: string;
  publishedDate?: string;
  tags?: string[];
  sortOrder?: number;
  status: DocumentStatus;
}

export interface AddDocumentVersionArgs {
  sessionToken: string;
  operationGrant?: string;
  documentId: string;
  versionLabel: string;
  effectiveDate: string;
  changeNote?: string;
  sourceReference?: string;
  status: DocumentStatus;
  setAsCurrent: boolean;
}

export interface UpsertSectionArgs {
  sessionToken: string;
  operationGrant?: string;
  sectionId?: string;
  documentId: string;
  versionId: string;
  orderIndex: number;
  heading: string;
  body: string;
  pageReference?: string;
  hierarchyLevel?: HierarchyLevel;
}

export interface ImportDocumentResult {
  documentId: string;
  versionId: string;
  sectionCount: number;
  isNewVersion: boolean;
}

export interface CatalogDocument {
  _id?: string;
  documentId?: string;
  id?: string;
  title: string;
  subtitle?: string;
  summary?: string;
  categorySlug?: string;
  status?: DocumentStatus | string;
  author?: string;
  topic?: string;
  documentCode?: string;
  documentType?: string;
  congressOrPlenum?: string;
  legislationStatus?: LegislationStatus;
  externalKey?: string;
  verificationStatus?: VerificationStatus;
  reuseAuthorization?: ReuseAuthorization;
  sourceName?: string;
  sourceUrl?: string;
  sourceReference?: string;
  publishedDate?: string;
  activeVersionId?: string;
  latestVersionId?: string;
  currentVersionId?: string;
  currentVersionLabel?: string;
  versionLabel?: string;
  versionCount?: number;
  sectionCount?: number;
  pageCount?: number;
  tags?: string[];
  sortOrder?: number;
  revision?: number;
  sourceFileSha256?: string;
  contentSha256?: string;
  updatedAt?: number;
  createdAt?: number;
}

export interface DocumentVersion {
  _id?: string;
  versionId?: string;
  id?: string;
  documentId?: string;
  versionLabel?: string;
  effectiveDate?: string;
  status?: DocumentStatus | string;
  sectionCount?: number;
  pageCount?: number;
  changeNote?: string;
  sourceReference?: string;
  sourceFileName?: string;
  sourceFileSha256?: string;
  contentSha256?: string;
  extractionMethod?: ExtractionMethod;
  isActive?: boolean;
  isCurrent?: boolean;
  publishedAt?: number;
  createdAt?: number;
  updatedAt?: number;
}

export interface StoredSection {
  _id?: string;
  orderIndex: number;
  heading: string;
  body: string;
  pageReference?: string;
  hierarchyLevel?: HierarchyLevel;
}

export type QueueItemOperationStatus =
  | 'analizando'
  | 'listo'
  | 'invalido'
  | 'duplicado'
  | 'subiendo'
  | 'importando'
  | 'borrador_guardado'
  | 'publicando'
  | 'publicado'
  | 'error';

export interface QueueItem {
  localId: string;
  fileName: string;
  fileSizeBytes: number;
  file?: File;
  rawBytes?: Uint8Array;
  parseResult?: DocumentParseResult;
  metadata: EditableDocumentMetadata;
  metadataSource: 'manual' | 'comundoc_header' | 'manifest' | 'auto_suggested';
  manifestMatched: boolean;
  sourceFileSha256?: string;
  contentSha256?: string;
  duplicateCheckState: 'idle' | 'checking' | 'checked' | 'error';
  duplicateResult?: DuplicateCheckResult;
  duplicateCheckError?: string;
  selected: boolean;
  structuralReviewConfirmed?: boolean;
  operationStatus: QueueItemOperationStatus;
  operationMessage?: string;
  progressLabel?: string;
  progressPercent?: number;
  savedDocumentId?: string;
  savedVersionId?: string;
  savedSectionCount?: number;
  verifiedAfterWrite?: boolean;
  validationErrors: string[];
  validationWarnings: string[];
}

export type EphemerisStatus = 'borrador' | 'publicado' | 'archivado';
export type EphemerisKind = 'ephemeris' | 'national_commemoration';
export type EphemerisWeekday =
  | 'sunday'
  | 'monday'
  | 'tuesday'
  | 'wednesday'
  | 'thursday'
  | 'friday'
  | 'saturday';

export interface EphemerisRecurrenceRule {
  type: 'nth_weekday';
  month: number;
  ordinal: number;
  weekday: EphemerisWeekday;
  referenceYear?: number;
}

export type EphemerisImportMode = 'upsert' | 'replace_month' | 'replace_year';

export interface EphemerisRecord {
  _id: string;
  month: number;
  day: number;
  monthDay: string;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  stableKey: string;
  contentHash: string;
  sortKeyYear: number;
  status: EphemerisStatus;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

export interface EphemerisSummary {
  revision: number;
  totalCount: number;
  publishedCount: number;
  draftCount: number;
  archivedCount: number;
  commemorationCount?: number;
  historicalCount?: number;
  countsByMonth: number[];
  daysCoveredCount: number;
  todayHavana: {
    year: number;
    month: number;
    day: number;
    monthDay: string;
    isoDate: string;
    timeZone: string;
  };
  timeZone: string;
  updatedAt: number;
}

export interface EphemerisListResult {
  items: EphemerisRecord[];
  totalMatched: number;
  dayCountsInMonth: Record<number, number>;
}

export interface CreateEphemerisArgs {
  sessionToken: string;
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  status?: EphemerisStatus;
}

export interface UpdateEphemerisArgs {
  sessionToken: string;
  ephemerisId: string;
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  status: EphemerisStatus;
}

export interface EphemerisImportItemInput {
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  status?: EphemerisStatus;
}

export interface ImportEphemeridesBatchArgs {
  sessionToken: string;
  mode: EphemerisImportMode;
  targetMonth?: number;
  targetYear?: number;
  expectedDeleteCount?: number;
  items: EphemerisImportItemInput[];
}

export interface ImportEphemeridesBatchResult {
  mode: EphemerisImportMode;
  created: number;
  updated: number;
  skipped: number;
  deleted: number;
  revision: number;
  totalCount: number;
  publishedCount: number;
}

