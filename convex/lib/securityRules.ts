/**
 * Constantes y utilidades puras de seguridad y validación compartidas por Convex
 * y pruebas unitarias aisladas (sin dependencias de red ni credenciales fijas).
 */

export const INITIAL_ADMIN_USERNAME = "admin";
export const BOOTSTRAP_PASSWORD_ENV_NAME = "COMUNDOC_ADMIN_BOOTSTRAP_PASSWORD";
export const ALLOWED_ORIGIN_ENV_NAME = "COMUNDOC_ADMIN_ALLOWED_ORIGIN";
export const DEVICE_RECOVERY_KEY_ENV_NAME = "COMUNDOC_ADMIN_DEVICE_RECOVERY_KEY";
export const DEVICE_ENFORCEMENT_ENV_NAME = "COMUNDOC_ADMIN_DEVICE_ENFORCEMENT";

export const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 horas
export const DEVICE_CHALLENGE_TTL_MS = 2 * 60 * 1000; // 2 minutos
export const OPERATION_CHALLENGE_TTL_MS = 2 * 60 * 1000; // 2 minutos
export const OPERATION_GRANT_TTL_MS = 2 * 60 * 1000; // 2 minutos
export const LOGIN_ATTEMPT_WINDOW_MS = 15 * 60 * 1000; // 15 minutos
export const MAX_FAILED_LOGIN_ATTEMPTS = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutos de pausa temporal

export const MIN_ADMIN_PASSWORD_LENGTH = 12;
export const MAX_ADMIN_PASSWORD_LENGTH = 128;
export const PIN_MIN_LENGTH = 6;
export const PIN_MAX_LENGTH = 12;
export const RECOVERY_KEY_DIGITS = 22;

export type CredentialType = "auto" | "pin" | "password";
export type ConcreteCredentialType = "pin" | "password";
export type DeviceChallengePurpose = "login" | "recover";

// Límites seguros para importación documental y almacenamiento Convex (Fase 2)
export const MAX_UPLOAD_FILE_BYTES = 20 * 1024 * 1024; // 20 MB por archivo original
export const MAX_BATCH_IMPORT_SIZE = 10; // máximo 10 archivos por lote
export const MAX_SECTION_BODY_BYTES = 60 * 1024; // 60 KB por sección indexable
export const MAX_SECTIONS_PER_VERSION = 250;

export const ALLOWED_UPLOAD_MIME_TYPES = new Set([
  "application/pdf",
  "text/plain",
  "text/markdown",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
]);

export type ContentStatus = "borrador" | "publicado" | "archivado";

export const CATEGORY_SLUGS = [
  "partido",
  "congresos_y_plenos",
  "discursos",
  "legislacion",
  "transformaciones_economicas_sociales",
  "materiales_de_estudio",
] as const;

export type CategorySlug = (typeof CATEGORY_SLUGS)[number];

export type ExtractionMethod =
  | "txt_utf8"
  | "docx_xml"
  | "pdf_text"
  | "manual_txt"
  | "manual_entry";

export type SectionHierarchyLevel =
  | "chapter"
  | "title"
  | "section"
  | "article"
  | "paragraph";

export function normalizeUsername(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidHttpUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || rawUrl.trim().length === 0) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

export function isValidSha256Hex(raw: string | undefined): boolean {
  if (!raw) return false;
  return /^[a-f0-9]{64}$/i.test(raw.trim());
}

export function validateUploadMetadata(
  mimeType: string,
  sizeBytes?: number,
): { ok: true; normalizedMime: string } | { ok: false; code: string; message: string } {
  const normalizedMime = mimeType.trim().toLowerCase();
  if (!ALLOWED_UPLOAD_MIME_TYPES.has(normalizedMime)) {
    return {
      ok: false,
      code: "UNSUPPORTED_FILE_TYPE",
      message: "Solo se admiten archivos TXT UTF-8, Markdown, DOCX o PDF.",
    };
  }
  if (sizeBytes !== undefined) {
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      return {
        ok: false,
        code: "INVALID_FILE_SIZE",
        message: "El archivo está vacío o su tamaño no es válido.",
      };
    }
    if (sizeBytes > MAX_UPLOAD_FILE_BYTES) {
      return {
        ok: false,
        code: "FILE_TOO_LARGE",
        message: "El archivo supera el límite permitido de 20 MB.",
      };
    }
  }
  return { ok: true, normalizedMime };
}

export function validateSectionSize(
  body: string,
): { ok: true; byteLength: number } | { ok: false; code: string; message: string } {
  const byteLength = new TextEncoder().encode(body).byteLength;
  if (byteLength === 0) {
    return {
      ok: false,
      code: "EMPTY_SECTION",
      message: "La sección no puede estar vacía.",
    };
  }
  if (byteLength > MAX_SECTION_BODY_BYTES) {
    return {
      ok: false,
      code: "SECTION_TOO_LARGE",
      message: "Una sección supera el límite seguro de 60 KB para Convex.",
    };
  }
  return { ok: true, byteLength };
}

export function canPublicAccessSourceFile(doc: {
  status: ContentStatus;
  sourceFileStorageId?: string;
} | null): boolean {
  return doc !== null && doc.status === "publicado" && Boolean(doc.sourceFileStorageId);
}

export function isDuplicateFingerprintMatch(
  existing: { contentSha256?: string; sourceFileSha256?: string },
  candidateContentSha256?: string,
  candidateFileSha256?: string,
): "content" | "file" | null {
  if (
    candidateFileSha256 &&
    existing.sourceFileSha256 &&
    existing.sourceFileSha256.toLowerCase() === candidateFileSha256.toLowerCase()
  ) {
    return "file";
  }
  if (
    candidateContentSha256 &&
    existing.contentSha256 &&
    existing.contentSha256.toLowerCase() === candidateContentSha256.toLowerCase()
  ) {
    return "content";
  }
  return null;
}

export function validateNewPasswordPolicy(
  newPassword: string,
  username: string,
): { ok: true } | { ok: false; code: string; message: string } {
  if (newPassword.length < MIN_ADMIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      code: "PASSWORD_TOO_SHORT",
      message: `La nueva contraseña debe tener al menos ${MIN_ADMIN_PASSWORD_LENGTH} caracteres.`,
    };
  }
  if (newPassword.length > MAX_ADMIN_PASSWORD_LENGTH) {
    return {
      ok: false,
      code: "PASSWORD_TOO_LONG",
      message: `La nueva contraseña no debe superar ${MAX_ADMIN_PASSWORD_LENGTH} caracteres.`,
    };
  }
  const hasUpper = /[A-Z]/.test(newPassword);
  const hasLower = /[a-z]/.test(newPassword);
  const hasDigit = /\d/.test(newPassword);
  if (!hasUpper || !hasLower || !hasDigit) {
    return {
      ok: false,
      code: "PASSWORD_TOO_WEAK",
      message: "Incluye al menos una mayúscula, una minúscula y un número.",
    };
  }
  if (newPassword.toLowerCase().includes(normalizeUsername(username))) {
    return {
      ok: false,
      code: "PASSWORD_CONTAINS_USERNAME",
      message: "La contraseña no debe contener el nombre de usuario.",
    };
  }
  return { ok: true };
}

export interface AttemptState {
  attemptCount: number;
  windowStartAt: number;
  lockedUntil?: number;
}

export function isLoginLocked(state: AttemptState | null, now: number): boolean {
  if (!state || !state.lockedUntil) return false;
  return state.lockedUntil > now;
}

export function computeNextFailedAttempt(
  current: AttemptState | null,
  now: number,
): AttemptState & { locked: boolean } {
  if (!current || now - current.windowStartAt > LOGIN_ATTEMPT_WINDOW_MS) {
    return {
      attemptCount: 1,
      windowStartAt: now,
      lockedUntil: undefined,
      locked: false,
    };
  }

  const nextCount = current.attemptCount + 1;
  const shouldLock = nextCount >= MAX_FAILED_LOGIN_ATTEMPTS;
  return {
    attemptCount: nextCount,
    windowStartAt: current.windowStartAt,
    lockedUntil: shouldLock ? now + LOGIN_LOCKOUT_MS : undefined,
    locked: shouldLock,
  };
}

export function isSessionActive(
  session: { expiresAt: number; revokedAt?: number } | null,
  now: number,
): boolean {
  if (!session) return false;
  if (session.revokedAt !== undefined && session.revokedAt !== null) return false;
  return session.expiresAt > now;
}

export function isPublishedRecord(record: { status: ContentStatus } | null): boolean {
  return record !== null && record.status === "publicado";
}

export type HomeHighlightTargetType = "document" | "news";

export const MAX_HOME_HIGHLIGHTS = 30;

export function isEligibleForHomeHighlight(
  target: { status: ContentStatus } | null,
): boolean {
  return target !== null && target.status === "publicado";
}

export function resolveHomeHighlightKey(entry: {
  targetType: HomeHighlightTargetType;
  documentId?: string;
  newsId?: string;
}): string | null {
  if (entry.targetType === "document" && entry.documentId) {
    return `document:${entry.documentId}`;
  }
  if (entry.targetType === "news" && entry.newsId) {
    return `news:${entry.newsId}`;
  }
  return null;
}

export function filterPublicHomeHighlights<
  T extends { targetStatus: ContentStatus | null; isFeatured: boolean; sortOrder: number },
>(records: T[]): { featured: T | null; items: T[] } {
  const valid = records
    .filter((item) => item.targetStatus === "publicado")
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const featured = valid.find((item) => item.isFeatured) ?? valid[0] ?? null;
  const items = featured ? valid.filter((item) => item !== featured) : [];
  return { featured, items };
}

export function sanitizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const cleaned: string[] = [];
  for (const raw of tags) {
    const item = raw.trim();
    if (item.length === 0) continue;
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item.slice(0, 48));
    if (cleaned.length >= 20) break;
  }
  return cleaned;
}

// ---------------------------------------------------------------------------
// Biblioteca, facetas, búsqueda contextual y paginación (Fase 3)
// ---------------------------------------------------------------------------

export const LEGISLATION_STATUSES = ["vigente", "derogada", "proyecto"] as const;
export type LegislationStatus = (typeof LEGISLATION_STATUSES)[number];

export function normalizeForSearch(raw: string): string {
  return raw
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

export function extractPublishedYear(publishedDate?: string): string | null {
  if (!publishedDate) return null;
  const match = publishedDate.trim().match(/^(\d{4})/);
  return match ? match[1]! : null;
}

export interface DocumentFilterInput {
  author?: string;
  year?: string;
  documentType?: string;
  topic?: string;
  congressOrPlenum?: string;
  legislationStatus?: LegislationStatus;
  multiVersionOnly?: boolean;
}

export interface FilterableDocument {
  status: ContentStatus;
  author?: string;
  publishedDate?: string;
  documentType?: string;
  topic?: string;
  congressOrPlenum?: string;
  legislationStatus?: LegislationStatus;
  versionCount: number;
}

export function matchesDocumentFilters(
  doc: FilterableDocument,
  filters: DocumentFilterInput,
): boolean {
  if (doc.status !== "publicado") return false;

  if (filters.author?.trim()) {
    if (!doc.author || normalizeForSearch(doc.author) !== normalizeForSearch(filters.author)) {
      return false;
    }
  }

  if (filters.year?.trim()) {
    const docYear = extractPublishedYear(doc.publishedDate);
    if (!docYear || docYear !== filters.year.trim()) {
      return false;
    }
  }

  if (filters.documentType?.trim()) {
    if (
      !doc.documentType ||
      normalizeForSearch(doc.documentType) !== normalizeForSearch(filters.documentType)
    ) {
      return false;
    }
  }

  if (filters.topic?.trim()) {
    if (!doc.topic || normalizeForSearch(doc.topic) !== normalizeForSearch(filters.topic)) {
      return false;
    }
  }

  if (filters.congressOrPlenum?.trim()) {
    if (
      !doc.congressOrPlenum ||
      normalizeForSearch(doc.congressOrPlenum) !== normalizeForSearch(filters.congressOrPlenum)
    ) {
      return false;
    }
  }

  if (filters.legislationStatus) {
    // Nunca inferir estado de legislación: exigir coincidencia exacta explícita
    if (doc.legislationStatus !== filters.legislationStatus) {
      return false;
    }
  }

  if (filters.multiVersionOnly && doc.versionCount <= 1) {
    return false;
  }

  return true;
}

export interface CategoryFacetsResult {
  authors: string[];
  topics: string[];
  documentTypes: string[];
  congressesOrPlenums: string[];
  years: string[];
  legislationStatuses: LegislationStatus[];
}

export function computeCategoryFacets(docs: FilterableDocument[]): CategoryFacetsResult {
  const published = docs.filter((d) => d.status === "publicado");
  const authors = new Map<string, string>();
  const topics = new Map<string, string>();
  const documentTypes = new Map<string, string>();
  const congressesOrPlenums = new Map<string, string>();
  const years = new Set<string>();
  const legislationStatuses = new Set<LegislationStatus>();

  for (const doc of published) {
    if (doc.author?.trim()) {
      const key = normalizeForSearch(doc.author);
      if (!authors.has(key)) authors.set(key, doc.author.trim());
    }
    if (doc.topic?.trim()) {
      const key = normalizeForSearch(doc.topic);
      if (!topics.has(key)) topics.set(key, doc.topic.trim());
    }
    if (doc.documentType?.trim()) {
      const key = normalizeForSearch(doc.documentType);
      if (!documentTypes.has(key)) documentTypes.set(key, doc.documentType.trim());
    }
    if (doc.congressOrPlenum?.trim()) {
      const key = normalizeForSearch(doc.congressOrPlenum);
      if (!congressesOrPlenums.has(key)) {
        congressesOrPlenums.set(key, doc.congressOrPlenum.trim());
      }
    }
    const year = extractPublishedYear(doc.publishedDate);
    if (year) years.add(year);
    if (doc.legislationStatus && LEGISLATION_STATUSES.includes(doc.legislationStatus)) {
      legislationStatuses.add(doc.legislationStatus);
    }
  }

  const sortText = (values: Iterable<string>) =>
    Array.from(values).sort((a, b) => a.localeCompare(b, "es"));

  return {
    authors: sortText(authors.values()),
    topics: sortText(topics.values()),
    documentTypes: sortText(documentTypes.values()),
    congressesOrPlenums: sortText(congressesOrPlenums.values()),
    years: Array.from(years).sort((a, b) => b.localeCompare(a)),
    legislationStatuses: LEGISLATION_STATUSES.filter((s) => legislationStatuses.has(s)),
  };
}

export function isSectionPubliclyVisible(
  doc: { _id: string; status: ContentStatus } | null,
  version: { documentId: string; status: ContentStatus } | null,
): boolean {
  if (!doc || !version) return false;
  if (doc.status !== "publicado") return false;
  if (version.status !== "publicado") return false;
  return version.documentId === doc._id;
}

export function matchesDocumentMetadata(
  doc: {
    title: string;
    subtitle?: string;
    summary?: string;
    author?: string;
    topic?: string;
    documentType?: string;
    congressOrPlenum?: string;
    documentCode?: string;
    sourceName?: string;
    tags: string[];
  },
  query: string,
): boolean {
  const normalizedQuery = normalizeForSearch(query);
  if (!normalizedQuery) return false;

  const haystack = [
    doc.title,
    doc.subtitle ?? "",
    doc.summary ?? "",
    doc.author ?? "",
    doc.topic ?? "",
    doc.documentType ?? "",
    doc.congressOrPlenum ?? "",
    doc.documentCode ?? "",
    doc.sourceName ?? "",
    doc.tags.join(" "),
  ]
    .map(normalizeForSearch)
    .join(" ");

  if (haystack.includes(normalizedQuery)) return true;

  const tokens = normalizedQuery.split(" ").filter((t) => t.length >= 2);
  if (tokens.length > 1) {
    return tokens.every((token) => haystack.includes(token));
  }
  return false;
}

/**
 * Construye un fragmento plano contextualizado alrededor de la primera coincidencia
 * (insensible a mayúsculas y tildes). Nunca devuelve HTML.
 */
export function buildContextSnippet(text: string, query: string, maxLength = 200): string {
  const cleanText = text.replace(/\s+/g, " ").trim();
  if (!cleanText) return "";

  const normalizedQuery = normalizeForSearch(query);
  const normalizedText = normalizeForSearch(cleanText);

  let matchIndex = normalizedQuery ? normalizedText.indexOf(normalizedQuery) : -1;
  if (matchIndex < 0 && normalizedQuery) {
    const firstToken = normalizedQuery.split(" ").find((t) => t.length >= 2);
    if (firstToken) {
      matchIndex = normalizedText.indexOf(firstToken);
    }
  }

  if (cleanText.length <= maxLength) {
    return cleanText;
  }

  if (matchIndex < 0) {
    return `${cleanText.slice(0, maxLength).trimEnd()}…`;
  }

  const ratio = cleanText.length / Math.max(normalizedText.length, 1);
  const approxStart = Math.max(0, Math.floor(matchIndex * ratio) - Math.floor(maxLength * 0.35));
  const end = Math.min(cleanText.length, approxStart + maxLength);
  const start = end - approxStart < maxLength ? Math.max(0, end - maxLength) : approxStart;

  const slice = cleanText.slice(start, end).trim();
  const prefix = start > 0 ? "…" : "";
  const suffix = end < cleanText.length ? "…" : "";
  return `${prefix}${slice}${suffix}`;
}

export function decodeOffsetCursor(cursor?: string | null): number {
  if (!cursor) return 0;
  const trimmed = cursor.trim();
  if (!trimmed.startsWith("off:")) return 0;
  const parsed = Number.parseInt(trimmed.slice(4), 10);
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return parsed;
}

export function encodeOffsetCursor(offset: number): string {
  return `off:${Math.max(0, Math.floor(offset))}`;
}

// ---------------------------------------------------------------------------
// Actualidad, imágenes autorizadas, relaciones y manifiesto (Fase 4)
// ---------------------------------------------------------------------------

export const MAX_NEWS_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_AUTHOR_PORTRAIT_ORIGINAL_BYTES = 1 * 1024 * 1024; // 1 MB
export const MAX_IMAGE_THUMBNAIL_BYTES = 256 * 1024; // 256 KB
export const MAX_RELATED_DOCUMENTS = 12;

export type ImageUploadVariant = "news" | "portrait" | "thumbnail";

export const ALLOWED_IMAGE_MIME_TYPES = new Set([
  "image/jpeg",
  "image/png",
  "image/webp",
]);

export function isValidHttpsUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || rawUrl.trim().length === 0) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Valida que una URL de imagen externa sea estrictamente HTTPS sobre un dominio público
 * (rechaza http, credenciales embebidas, localhost, loopback, link-local y rangos privados).
 */
export function isSafePublicHttpsImageUrl(rawUrl: string | undefined): boolean {
  if (!rawUrl || rawUrl.trim().length === 0) return true;
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return false;
    const host = parsed.hostname.toLowerCase();
    if (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "0.0.0.0" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^169\.254\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[01])\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function validateImageUploadMetadata(
  mimeType: string,
  sizeBytes?: number,
  maxBytes: number = MAX_NEWS_IMAGE_BYTES,
): { ok: true; normalizedMime: string } | { ok: false; code: string; message: string } {
  const normalizedMime = mimeType.trim().toLowerCase();
  if (!ALLOWED_IMAGE_MIME_TYPES.has(normalizedMime)) {
    return {
      ok: false,
      code: "UNSUPPORTED_IMAGE_TYPE",
      message: "Solo se admiten imágenes autorizadas en formato JPEG, PNG o WebP.",
    };
  }
  if (sizeBytes !== undefined) {
    if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
      return {
        ok: false,
        code: "INVALID_IMAGE_SIZE",
        message: "La imagen está vacía o su tamaño no es válido.",
      };
    }
    if (sizeBytes > maxBytes) {
      const limitLabel =
        maxBytes >= 1024 * 1024
          ? `${Math.round(maxBytes / (1024 * 1024))} MB`
          : `${Math.round(maxBytes / 1024)} KB`;
      return {
        ok: false,
        code: "IMAGE_TOO_LARGE",
        message: `La imagen supera el límite seguro de ${limitLabel}.`,
      };
    }
  }
  return { ok: true, normalizedMime };
}

export function validateImageVariantUploadMetadata(
  mimeType: string,
  sizeBytes: number | undefined,
  variant: ImageUploadVariant,
): { ok: true; normalizedMime: string } | { ok: false; code: string; message: string } {
  const maxBytes =
    variant === "thumbnail"
      ? MAX_IMAGE_THUMBNAIL_BYTES
      : variant === "portrait"
        ? MAX_AUTHOR_PORTRAIT_ORIGINAL_BYTES
        : MAX_NEWS_IMAGE_BYTES;
  return validateImageUploadMetadata(mimeType, sizeBytes, maxBytes);
}

export function validateNewsImageAuthorization(
  hasImage: boolean,
  imageCredit?: string,
): { ok: true } | { ok: false; code: string; message: string } {
  if (hasImage && (!imageCredit || imageCredit.trim().length < 3)) {
    return {
      ok: false,
      code: "IMAGE_CREDIT_REQUIRED",
      message: "Toda imagen opcional debe indicar su fuente o autorización de uso.",
    };
  }
  return { ok: true };
}

export function mergeUniqueIds<T extends string>(
  primary?: T,
  list?: T[],
  maxCount = MAX_RELATED_DOCUMENTS,
): T[] {
  const seen = new Set<string>();
  const out: T[] = [];
  const push = (id?: T) => {
    if (!id || seen.has(id)) return;
    seen.add(id);
    out.push(id);
  };
  push(primary);
  if (list) {
    for (const id of list) {
      push(id);
      if (out.length >= maxCount) break;
    }
  }
  return out.slice(0, maxCount);
}

export interface NewsFilterInput {
  categorySlug?: CategorySlug;
  year?: string;
  hasRelatedDocument?: boolean;
}

export interface FilterableNewsItem {
  status: ContentStatus;
  categorySlug?: CategorySlug;
  publishedDate: string;
  hasPublishedRelatedDocument: boolean;
}

export function matchesNewsFilters(
  item: FilterableNewsItem,
  filters: NewsFilterInput,
): boolean {
  if (item.status !== "publicado") return false;
  if (filters.categorySlug && item.categorySlug !== filters.categorySlug) {
    return false;
  }
  if (filters.year?.trim()) {
    const year = extractPublishedYear(item.publishedDate);
    if (!year || year !== filters.year.trim()) {
      return false;
    }
  }
  if (filters.hasRelatedDocument && !item.hasPublishedRelatedDocument) {
    return false;
  }
  return true;
}

export interface NewsFacetsResult {
  categories: CategorySlug[];
  years: string[];
  hasLinkedDocuments: boolean;
}

export function computeNewsFacets(items: FilterableNewsItem[]): NewsFacetsResult {
  const published = items.filter((item) => item.status === "publicado");
  const categories = new Set<CategorySlug>();
  const years = new Set<string>();
  let hasLinkedDocuments = false;

  for (const item of published) {
    if (item.categorySlug && CATEGORY_SLUGS.includes(item.categorySlug)) {
      categories.add(item.categorySlug);
    }
    const year = extractPublishedYear(item.publishedDate);
    if (year) years.add(year);
    if (item.hasPublishedRelatedDocument) hasLinkedDocuments = true;
  }

  return {
    categories: CATEGORY_SLUGS.filter((slug) => categories.has(slug)),
    years: Array.from(years).sort((a, b) => b.localeCompare(a)),
    hasLinkedDocuments,
  };
}

export type ManifestReadiness = "ready_for_draft" | "pending_source";
export type VerificationStatus = "verified" | "pending_verification";
export type ReuseAuthorization =
  | "authorized"
  | "public_official_review_required"
  | "pending_check";

export interface CatalogManifestEntry {
  externalKey: string;
  readiness: ManifestReadiness;
  categorySlug: string;
  title: string;
  author?: string | null;
  publishedDate?: string | null;
  documentType?: string | null;
  topic?: string | null;
  congressOrPlenum?: string | null;
  documentCode?: string | null;
  legislationStatus?: string | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  sourceReference?: string | null;
  preparedTextFile?: string | null;
  versionLabel?: string | null;
  status: string;
  verificationStatus: string;
  reuseAuthorization: string;
  relatedExternalKeys?: string[];
  notes?: string | null;
  tags?: string[];
}

export interface ManifestValidationIssue {
  externalKey: string;
  code: string;
  message: string;
}

export function validateCatalogManifest(raw: unknown): {
  ok: boolean;
  readyCount: number;
  pendingCount: number;
  issues: ManifestValidationIssue[];
} {
  const issues: ManifestValidationIssue[] = [];
  if (!raw || typeof raw !== "object") {
    return {
      ok: false,
      readyCount: 0,
      pendingCount: 0,
      issues: [{ externalKey: "manifest", code: "INVALID_JSON", message: "El manifiesto debe ser un objeto JSON." }],
    };
  }

  const manifest = raw as { manifestVersion?: unknown; entries?: unknown };
  if (typeof manifest.manifestVersion !== "number" || manifest.manifestVersion < 1) {
    issues.push({
      externalKey: "manifest",
      code: "INVALID_VERSION",
      message: "manifestVersion debe ser un número entero mayor o igual a 1.",
    });
  }
  if (!Array.isArray(manifest.entries)) {
    return {
      ok: false,
      readyCount: 0,
      pendingCount: 0,
      issues: [
        ...issues,
        { externalKey: "manifest", code: "INVALID_ENTRIES", message: "entries debe ser un arreglo." },
      ],
    };
  }

  const seenKeys = new Set<string>();
  const allKeys = new Set<string>();
  for (const item of manifest.entries) {
    if (item && typeof item === "object" && typeof (item as { externalKey?: unknown }).externalKey === "string") {
      const k = (item as { externalKey: string }).externalKey.trim();
      if (k) allKeys.add(k);
    }
  }

  let readyCount = 0;
  let pendingCount = 0;

  for (const rawEntry of manifest.entries) {
    if (!rawEntry || typeof rawEntry !== "object") {
      issues.push({
        externalKey: "desconocida",
        code: "INVALID_ENTRY",
        message: "Cada entrada debe ser un objeto JSON.",
      });
      continue;
    }

    const entry = rawEntry as Partial<CatalogManifestEntry>;
    const key = typeof entry.externalKey === "string" ? entry.externalKey.trim() : "";
    if (!key) {
      issues.push({ externalKey: "sin_clave", code: "MISSING_KEY", message: "Falta externalKey." });
      continue;
    }
    if (seenKeys.has(key)) {
      issues.push({ externalKey: key, code: "DUPLICATE_KEY", message: `externalKey duplicada: ${key}.` });
      continue;
    }
    seenKeys.add(key);

    if (!entry.title || typeof entry.title !== "string" || !entry.title.trim()) {
      issues.push({ externalKey: key, code: "MISSING_TITLE", message: "El título es obligatorio." });
    }
    if (!CATEGORY_SLUGS.includes(entry.categorySlug as CategorySlug)) {
      issues.push({
        externalKey: key,
        code: "INVALID_CATEGORY",
        message: `Categoría inválida: ${String(entry.categorySlug)}.`,
      });
    }
    if (entry.status !== "borrador") {
      issues.push({
        externalKey: key,
        code: "MUST_BE_DRAFT",
        message: "Las entradas del manifiesto inicial deben mantenerse estrictamente en estado 'borrador'.",
      });
    }
    if (
      entry.legislationStatus !== undefined &&
      entry.legislationStatus !== null &&
      !LEGISLATION_STATUSES.includes(entry.legislationStatus as LegislationStatus)
    ) {
      issues.push({
        externalKey: key,
        code: "INVALID_LEGISLATION_STATUS",
        message: `Estado legislativo inválido: ${String(entry.legislationStatus)}.`,
      });
    }
    if (entry.sourceUrl && !isValidHttpUrl(entry.sourceUrl)) {
      issues.push({
        externalKey: key,
        code: "INVALID_SOURCE_URL",
        message: "sourceUrl debe iniciar con http:// o https://.",
      });
    }
    if (entry.readiness !== "ready_for_draft" && entry.readiness !== "pending_source") {
      issues.push({
        externalKey: key,
        code: "INVALID_READINESS",
        message: "readiness debe ser 'ready_for_draft' o 'pending_source'.",
      });
    } else if (entry.readiness === "ready_for_draft") {
      readyCount += 1;
      if (!entry.preparedTextFile?.trim()) {
        issues.push({
          externalKey: key,
          code: "MISSING_PREPARED_TEXT",
          message: "Una entrada ready_for_draft requiere preparedTextFile.",
        });
      }
      if (!entry.author?.trim() || !entry.publishedDate?.trim() || !entry.sourceName?.trim() || !entry.sourceUrl?.trim()) {
        issues.push({
          externalKey: key,
          code: "INCOMPLETE_READY_METADATA",
          message: "ready_for_draft exige author, publishedDate, sourceName y sourceUrl.",
        });
      }
      if (entry.verificationStatus !== "verified" || entry.reuseAuthorization !== "authorized") {
        issues.push({
          externalKey: key,
          code: "UNVERIFIED_OR_UNAUTHORIZED",
          message: "ready_for_draft exige verificationStatus='verified' y reuseAuthorization='authorized'.",
        });
      }
    } else {
      pendingCount += 1;
      if (entry.preparedTextFile?.trim()) {
        issues.push({
          externalKey: key,
          code: "PENDING_WITH_FILE",
          message: "Una entrada pending_source no debe referenciar texto preparado.",
        });
      }
    }

    if (entry.relatedExternalKeys) {
      for (const relKey of entry.relatedExternalKeys) {
        if (relKey === key || !allKeys.has(relKey)) {
          issues.push({
            externalKey: key,
            code: "INVALID_RELATION_KEY",
            message: `Relación inválida o inexistente: ${relKey}.`,
          });
        }
      }
    }
  }

  return {
    ok: issues.length === 0,
    readyCount,
    pendingCount,
    issues,
  };
}

// ---------------------------------------------------------------------------
// Sincronización incremental y estado offline (Fase 5)
// ---------------------------------------------------------------------------

export const MAX_SYNC_BATCH_IDS = 50;

export interface SyncManifestRecordInput {
  _id: string;
  status: ContentStatus;
  revision: number;
  updatedAt: number;
  currentVersionId?: string;
  currentVersionLabel: string;
}

export interface SyncManifestEntry {
  documentId: string;
  existsAndPublished: boolean;
  revision: number | null;
  updatedAt: number | null;
  currentVersionId: string | null;
  currentVersionLabel: string | null;
}

/**
 * Construye una entrada segura del manifiesto de sincronización.
 * Jamás expone metadatos, revisión, fecha ni etiquetas de documentos en borrador,
 * archivados o inexistentes.
 */
export function buildSyncManifestEntry(
  requestedId: string,
  doc: SyncManifestRecordInput | null,
): SyncManifestEntry {
  if (!doc || doc.status !== "publicado") {
    return {
      documentId: requestedId,
      existsAndPublished: false,
      revision: null,
      updatedAt: null,
      currentVersionId: null,
      currentVersionLabel: null,
    };
  }
  return {
    documentId: doc._id,
    existsAndPublished: true,
    revision: doc.revision,
    updatedAt: doc.updatedAt,
    currentVersionId: doc.currentVersionId ?? null,
    currentVersionLabel: doc.currentVersionLabel,
  };
}

export function sanitizeSyncBatchIds(ids: string[], maxSize = MAX_SYNC_BATCH_IDS): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of ids) {
    const trimmed = raw.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
    if (out.length >= maxSize) break;
  }
  return out;
}

export function hasDocumentVersionChanged(
  local: {
    serverRevision: number;
    serverUpdatedAtMs: number;
    currentVersionId?: string | null;
  },
  remote: SyncManifestEntry,
): boolean {
  if (!remote.existsAndPublished) return false;
  if (remote.revision !== null && remote.revision > local.serverRevision) return true;
  if (remote.updatedAt !== null && remote.updatedAt > local.serverUpdatedAtMs) return true;
  if (
    remote.currentVersionId &&
    local.currentVersionId &&
    remote.currentVersionId !== local.currentVersionId
  ) {
    return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Seguridad criptográfica de único navegador (DeviceAuth) y retratos canónicos
// ---------------------------------------------------------------------------

export function isStrictDeviceEnforcementEnabled(rawValue?: string | null): boolean {
  if (!rawValue) return false;
  const normalized = rawValue.trim().toLowerCase();
  return (
    normalized === "strict" ||
    normalized === "true" ||
    normalized === "1" ||
    normalized === "enabled"
  );
}

export function isEphemeralPreviewOrLocalHost(origin: string): boolean {
  try {
    const parsed = new URL(origin);
    if (parsed.protocol !== "https:") return true;
    const hostname = parsed.hostname.toLowerCase();
    return (
      hostname === "localhost" ||
      hostname === "127.0.0.1" ||
      hostname === "0.0.0.0" ||
      hostname === "[::1]" ||
      hostname === "::1" ||
      hostname.endsWith(".local") ||
      hostname.endsWith(".run.app")
    );
  } catch {
    return true;
  }
}

export function normalizeAllowedAdminOrigin(rawOrigin?: string | null): string | null {
  if (!rawOrigin || typeof rawOrigin !== "string") return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.pathname !== "/" && parsed.pathname !== "") return null;
    if (parsed.search || parsed.hash) return null;
    if (isEphemeralPreviewOrLocalHost(parsed.origin)) return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

export function isValidRecoveryKey(rawKey?: string | null): boolean {
  if (!rawKey || typeof rawKey !== "string") return false;
  const trimmed = rawKey.trim();
  return /^\d{22}$/.test(trimmed);
}

export const MIN_ADMIN_ACTIVE_DEVICES = 1;
export const MAX_ADMIN_ACTIVE_DEVICES = 3;
export const DEFAULT_ADMIN_ACTIVE_DEVICES = 3;
export const MAX_DEVICE_LABEL_LENGTH = 48;

export function resolveMaxActiveDevices(rawValue?: number | null): 1 | 2 | 3 {
  if (typeof rawValue !== "number" || !Number.isInteger(rawValue)) {
    return DEFAULT_ADMIN_ACTIVE_DEVICES;
  }
  if (rawValue <= 1) return 1;
  if (rawValue === 2) return 2;
  return 3;
}

export function validateMaxActiveDevices(
  rawValue: unknown,
): { ok: true; limit: 1 | 2 | 3 } | { ok: false; code: string; message: string } {
  if (
    typeof rawValue !== "number" ||
    !Number.isInteger(rawValue) ||
    rawValue < MIN_ADMIN_ACTIVE_DEVICES ||
    rawValue > MAX_ADMIN_ACTIVE_DEVICES
  ) {
    return {
      ok: false,
      code: "INVALID_DEVICE_LIMIT",
      message: "El límite de dispositivos autorizados debe ser 1, 2 o 3 navegadores.",
    };
  }
  return { ok: true, limit: rawValue as 1 | 2 | 3 };
}

export function sanitizeDeviceLabel(rawLabel?: string | null): string | undefined {
  if (typeof rawLabel !== "string") return undefined;
  const cleaned = rawLabel.replace(/\s+/g, " ").trim().slice(0, MAX_DEVICE_LABEL_LENGTH);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function normalizePinInput(rawPin: string): string {
  return rawPin.trim();
}

export function validatePinPolicy(
  rawPin: string,
): { ok: true; pin: string } | { ok: false; code: string; message: string } {
  const pin = normalizePinInput(rawPin);
  if (!/^\d+$/.test(pin)) {
    return {
      ok: false,
      code: "INVALID_PIN_FORMAT",
      message: "El PIN debe contener únicamente dígitos numéricos.",
    };
  }
  if (pin.length < PIN_MIN_LENGTH || pin.length > PIN_MAX_LENGTH) {
    return {
      ok: false,
      code: "INVALID_PIN_LENGTH",
      message: `El PIN debe tener entre ${PIN_MIN_LENGTH} y ${PIN_MAX_LENGTH} dígitos.`,
    };
  }
  return { ok: true, pin };
}

const EXCLUDED_CANONICAL_KEYS = new Set(["sessionToken", "operationGrant"]);

function canonicalizeValue(value: unknown): unknown {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      throw new Error("No se puede canonicalizar un número no finito en argsHash.");
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => (item === undefined ? null : canonicalizeValue(item)));
  }
  if (typeof value === "object") {
    const source = value as Record<string, unknown>;
    const sortedKeys = Object.keys(source).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
    const sorted: Record<string, unknown> = {};
    for (const key of sortedKeys) {
      const entry = source[key];
      if (entry === undefined) continue;
      sorted[key] = canonicalizeValue(entry);
    }
    return sorted;
  }
  throw new Error(`Tipo no soportado en JSON canónico: ${typeof value}`);
}

/**
 * Serialización JSON canónica recursiva idéntica al cliente WebCrypto.
 * Excluye `sessionToken` y `operationGrant` en nivel superior.
 */
export function canonicalizeOperationArgs(args: Record<string, unknown>): string {
  const filtered: Record<string, unknown> = {};
  for (const key of Object.keys(args)) {
    if (EXCLUDED_CANONICAL_KEYS.has(key)) continue;
    if (args[key] === undefined) continue;
    filtered[key] = args[key];
  }
  return JSON.stringify(canonicalizeValue(filtered));
}

export function buildUpdateCredentialHashableArgs(params: {
  currentCredentialType: CredentialType;
  newCredentialType: ConcreteCredentialType;
}): Record<string, unknown> {
  return {
    currentCredentialType: params.currentCredentialType,
    newCredentialType: params.newCredentialType,
  };
}

export async function computeOperationArgsHashWeb(
  args: Record<string, unknown>,
): Promise<string> {
  const canonicalJson = canonicalizeOperationArgs(args);
  const bytes = new TextEncoder().encode(canonicalJson);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export const AUTHOR_SPEAKER_IDS = [
  "fidel-castro-ruz",
  "raul-castro-ruz",
  "miguel-diaz-canel-bermudez",
] as const;

export type AuthorSpeakerId = (typeof AUTHOR_SPEAKER_IDS)[number];

export interface CanonicalSpeakerMeta {
  speakerId: AuthorSpeakerId;
  displayName: string;
}

export const CANONICAL_AUTHOR_SPEAKERS: Record<AuthorSpeakerId, CanonicalSpeakerMeta> = {
  "fidel-castro-ruz": {
    speakerId: "fidel-castro-ruz",
    displayName: "Fidel Castro Ruz",
  },
  "raul-castro-ruz": {
    speakerId: "raul-castro-ruz",
    displayName: "Raúl Castro Ruz",
  },
  "miguel-diaz-canel-bermudez": {
    speakerId: "miguel-diaz-canel-bermudez",
    displayName: "Miguel Díaz-Canel Bermúdez",
  },
};

export const MAX_AUTHOR_PORTRAIT_BYTES = MAX_AUTHOR_PORTRAIT_ORIGINAL_BYTES; // 1 MB

export function validateAuthorPortraitUploadMetadata(
  mimeType: string,
  sizeBytes?: number,
  variant: "portrait" | "thumbnail" = "portrait",
) {
  return validateImageVariantUploadMetadata(mimeType, sizeBytes, variant);
}

/**
 * Resuelve el identificador canónico de orador a partir de `author` (o su ID)
 * y opcionalmente de etiquetas `orador:`/`autor:`/`speaker:`.
 * Acepta variaciones de tildes, cargos previos o guiones sin interferir con otros autores.
 */
export function resolveCanonicalSpeakerId(
  author?: string | null,
  tags?: string[] | null,
): AuthorSpeakerId | null {
  const matchFromString = (raw: string): AuthorSpeakerId | null => {
    const trimmed = raw.trim().toLowerCase();
    if (
      trimmed === "fidel-castro-ruz" ||
      trimmed === "raul-castro-ruz" ||
      trimmed === "miguel-diaz-canel-bermudez"
    ) {
      return trimmed;
    }

    const normalized = normalizeForSearch(raw)
      .replace(/[-.,;:/]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (normalized.includes("fidel castro")) {
      return "fidel-castro-ruz";
    }
    if (normalized.includes("raul castro")) {
      return "raul-castro-ruz";
    }
    if (normalized.includes("miguel diaz canel") || normalized.includes("diaz canel")) {
      return "miguel-diaz-canel-bermudez";
    }
    return null;
  };

  if (author && author.trim()) {
    const fromAuthor = matchFromString(author);
    if (fromAuthor) return fromAuthor;
  }

  if (tags && tags.length > 0) {
    for (const rawTag of tags) {
      const cleaned = rawTag
        .trim()
        .toLowerCase()
        .replace(/^(?:orador|autor|speaker):/, "")
        .trim();
      if (!cleaned) continue;
      const fromTag = matchFromString(cleaned);
      if (fromTag) return fromTag;
    }
  }

  return null;
}

/**
 * Resuelve la URL HTTPS segura efectiva del retrato de autor para un documento público.
 * Prioriza el retrato canónico de `authorPortraits` para `discursos`, evita resucitar
 * URLs legadas cuando el administrador retiró explícitamente el retrato (`null`/`undefined`
 * en el mapa canónico) y descarta URLs no HTTPS o privadas/locales.
 */
export function resolveEffectiveAuthorImageUrl(
  doc: {
    categorySlug: string;
    author?: string;
    authorImageUrl?: string;
    tags?: string[];
  },
  portraitMap?: ReadonlyMap<AuthorSpeakerId, string | null | undefined>,
): string | undefined {
  if (doc.categorySlug === "discursos" && portraitMap && portraitMap.size > 0) {
    const speakerId = resolveCanonicalSpeakerId(doc.author, doc.tags);
    if (speakerId && portraitMap.has(speakerId)) {
      const canonicalPortrait = portraitMap.get(speakerId)?.trim();
      if (canonicalPortrait && isSafePublicHttpsImageUrl(canonicalPortrait)) {
        return canonicalPortrait;
      }
      // Si existe entrada canónica explícitamente vacía (retirada), NO caer al legado.
      return undefined;
    }
  }
  const fallback = doc.authorImageUrl?.trim();
  if (fallback && isSafePublicHttpsImageUrl(fallback)) {
    return fallback;
  }
  return undefined;
}
