import {
  LIMITS,
  type DocumentSectionInput,
  type DocumentStatus,
  type EditableDocumentMetadata,
  type ImportDocumentArgs,
  type LegislationStatus,
  type QueueItem,
  type UpdateDocumentArgs,
} from '../types/comundoc.ts';
import {
  parseConstitutionFromSections,
  parseTransformationAxesFromSections,
} from './androidStructureParsers.ts';
import {
  CONSTITUTION_CANONICAL_TAG,
  describeMobileDestination,
  isConstitutionReformText,
  normalizeEditorialText,
  resolveStructuralProfileForMetadata,
} from './editorialClassifier.ts';

const VALID_LEGISLATION_STATUS = new Set<LegislationStatus>([
  'vigente',
  'derogada',
  'proyecto',
]);

export function utf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

export function isSafeHttpUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function normalizeCategoryDisplayName(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDateTime(timestamp?: number | null): string {
  if (!timestamp || !Number.isFinite(timestamp)) return '—';
  try {
    return new Intl.DateTimeFormat('es-ES', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(timestamp));
  } catch {
    return '—';
  }
}

export function getDocumentId(doc: {
  _id?: string;
  documentId?: string;
  id?: string;
}): string {
  return doc.documentId ?? doc._id ?? doc.id ?? '';
}

export function getVersionId(version: {
  _id?: string;
  versionId?: string;
  id?: string;
}): string {
  return version.versionId ?? version._id ?? version.id ?? '';
}

export function getCategoryLabel(
  slug: string | undefined,
  categories: Array<{ slug: string; name?: string; title?: string }>
): string {
  if (!slug) return 'Sin categoría';
  const match = categories.find((cat) => cat.slug === slug);
  return match?.name || match?.title || slug;
}

export function statusLabel(status?: string | null): string {
  switch (status) {
    case 'borrador':
      return 'Borrador';
    case 'publicado':
      return 'Publicado';
    case 'archivado':
      return 'Archivado';
    default:
      return status || 'Sin estado';
  }
}

export function parseTagsText(tagsText: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of tagsText.split(',')) {
    const cleaned = part.trim();
    if (!cleaned) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

const STRUCTURAL_ANOMALY_CODES = new Set([
  'CONSTITUTION_DUPLICATE_ARTICLES',
  'CONSTITUTION_OUT_OF_ORDER_ARTICLE',
  'CONSTITUTION_ARTICLE_GAPS',
  'CONSTITUTION_MISSING_PREAMBLE',
  'CONSTITUTION_MISSING_TITLES',
  'CONSTITUTION_NO_ARTICLES',
  'TRANSFORMACIONES_MISSING_AXES',
  'TRANSFORMACIONES_DUPLICATE_AXES',
  'TRANSFORMACIONES_EMPTY_AXES',
  'DUPLICATED_HEADING_IN_BODY',
]);

export function getStructuralWarningsForSections(
  sections: readonly DocumentSectionInput[],
  metadata: Pick<
    EditableDocumentMetadata,
    'categorySlug' | 'documentType' | 'title' | 'tagsText'
  >,
  detectedProfile?: 'constitution' | 'transformations' | 'generic'
): string[] {
  const profile = resolveStructuralProfileForMetadata(metadata, detectedProfile);
  if (sections.length === 0) return [];
  if (profile === 'constitution') {
    return parseConstitutionFromSections(sections).anomalies.map((a) => a.message);
  }
  if (profile === 'transformations') {
    return parseTransformationAxesFromSections(sections).anomalies.map(
      (a) => a.message
    );
  }
  return [];
}

/**
 * Valida metadatos editables tanto en importación como al editar un documento existente.
 */
export function validateEditableMetadata(
  metadata: EditableDocumentMetadata,
  allowedCategorySlugs: string[],
  options?: { requireVersionLabel?: boolean }
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!metadata.categorySlug.trim()) {
    errors.push('Selecciona una categoría válida del catálogo.');
  } else if (
    allowedCategorySlugs.length > 0 &&
    !allowedCategorySlugs.includes(metadata.categorySlug.trim())
  ) {
    errors.push(
      `La categoría "${metadata.categorySlug}" no existe en el catálogo actual del servidor.`
    );
  }

  if (!metadata.title.trim()) {
    errors.push('El título es obligatorio.');
  } else if (metadata.title.trim().length > 240) {
    errors.push('El título supera los 240 caracteres.');
  }

  if (options?.requireVersionLabel !== false && !metadata.versionLabel.trim()) {
    errors.push('La etiqueta de versión es obligatoria (por ejemplo, v1.0).');
  }

  if (metadata.sourceUrl.trim() && !isSafeHttpUrl(metadata.sourceUrl)) {
    errors.push('La URL de fuente debe comenzar con http:// o https://.');
  }

  if (
    metadata.legislationStatus &&
    !VALID_LEGISLATION_STATUS.has(metadata.legislationStatus)
  ) {
    errors.push('El estado de legislación debe ser vigente, derogada o proyecto.');
  }

  if (metadata.sortOrderText.trim()) {
    const n = Number(metadata.sortOrderText.trim());
    if (!Number.isFinite(n) || !Number.isInteger(n)) {
      errors.push('El orden debe ser un número entero.');
    }
  }

  if (metadata.pageCountText.trim()) {
    const p = Number(metadata.pageCountText.trim());
    if (!Number.isFinite(p) || !Number.isInteger(p) || p <= 0) {
      errors.push('El número de páginas debe ser un entero positivo.');
    }
  }

  // Bloqueo de incompatibilidad: una ley de reforma constitucional jamás debe clasificarse como Constitución
  const tags = parseTagsText(metadata.tagsText);
  const hasConstTag = tags.some(
    (t) => t.toLowerCase() === CONSTITUTION_CANONICAL_TAG
  );
  const isConstType =
    normalizeEditorialText(metadata.documentType) === 'constitucion';
  if (
    metadata.categorySlug === 'legislacion' &&
    isConstitutionReformText(metadata.title) &&
    (isConstType || hasConstTag)
  ) {
    errors.push(
      'Una ley o disposición de reforma constitucional no debe clasificarse como Constitución ni llevar la etiqueta tipo:constitucion. Usa el subtipo exacto Ley o Decreto-Ley.'
    );
  }

  // Advertencias de paridad con el destino móvil (no bloquean guardar borrador)
  const destination = describeMobileDestination({
    categorySlug: metadata.categorySlug,
    title: metadata.title,
    documentType: metadata.documentType,
    congressOrPlenum: metadata.congressOrPlenum,
    legislationStatus: metadata.legislationStatus,
    author: metadata.author,
    tags,
  });
  for (const w of destination.warnings) {
    if (!warnings.includes(w)) {
      warnings.push(w);
    }
  }

  return { errors, warnings };
}

export function validateMetadataAndParse(
  item: Pick<QueueItem, 'metadata' | 'parseResult' | 'fileSizeBytes'>,
  allowedCategorySlugs: string[],
  limits: { MAX_FILE_SIZE_BYTES: number }
): { errors: string[]; warnings: string[]; structuralWarnings: string[] } {
  const { metadata, parseResult } = item;
  const metaCheck = validateEditableMetadata(metadata, allowedCategorySlugs, {
    requireVersionLabel: true,
  });

  const errors: string[] = [...metaCheck.errors];
  const warnings: string[] = [...metaCheck.warnings];
  const structuralWarnings: string[] = [];

  if (item.fileSizeBytes > limits.MAX_FILE_SIZE_BYTES) {
    errors.push(
      `El archivo pesa ${formatBytes(item.fileSizeBytes)} y supera el límite máximo de ${formatBytes(limits.MAX_FILE_SIZE_BYTES)}.`
    );
  }

  if (parseResult) {
    if (parseResult.sections.length === 0) {
      errors.push('No se detectaron secciones válidas en el texto.');
    } else if (parseResult.sections.length > LIMITS.MAX_SECTIONS_PER_VERSION) {
      const alreadyHasTooMany = parseResult.issues.some(
        (i) => i.code === 'TOO_MANY_SECTIONS'
      );
      if (!alreadyHasTooMany) {
        errors.push(
          `El documento tiene ${parseResult.sections.length} secciones y supera el límite de ${LIMITS.MAX_SECTIONS_PER_VERSION}.`
        );
      }
    }

    for (const issue of parseResult.issues) {
      if (issue.level === 'error') {
        if (!errors.includes(issue.message)) errors.push(issue.message);
      } else {
        if (!warnings.includes(issue.message)) warnings.push(issue.message);
        if (
          STRUCTURAL_ANOMALY_CODES.has(issue.code) &&
          !structuralWarnings.includes(issue.message)
        ) {
          structuralWarnings.push(issue.message);
        }
      }
    }

    // Recalcular advertencias estructurales si el perfil activo según metadatos cambió respecto al parseo inicial
    const liveStructural = getStructuralWarningsForSections(
      parseResult.sections,
      metadata,
      parseResult.structuralProfile
    );
    for (const msg of liveStructural) {
      if (!warnings.includes(msg)) warnings.push(msg);
      if (!structuralWarnings.includes(msg)) structuralWarnings.push(msg);
    }
  } else {
    errors.push('El archivo todavía no se ha analizado correctamente.');
  }

  return { errors, warnings, structuralWarnings };
}

/**
 * Indica si un elemento tiene anomalías estructurales pendientes de confirmación explícita
 * antes de poder publicarse (guardar como borrador sigue permitido).
 */
export function hasUnconfirmedStructuralWarnings(
  item: Pick<QueueItem, 'parseResult' | 'metadata' | 'structuralReviewConfirmed'>
): boolean {
  if (!item.parseResult) return false;
  if (item.structuralReviewConfirmed) return false;
  const fromIssues = item.parseResult.issues.some(
    (i) => i.level === 'warning' && STRUCTURAL_ANOMALY_CODES.has(i.code)
  );
  if (fromIssues) return true;
  const live = getStructuralWarningsForSections(
    item.parseResult.sections,
    item.metadata,
    item.parseResult.structuralProfile
  );
  return live.length > 0;
}

/**
 * Construye el payload exacto para `adminCatalog:importDocumentWithSections`
 * omitiendo cualquier campo opcional vacío (jamás envía `null` ni `undefined`).
 */
export function buildImportPayload(params: {
  sessionToken: string;
  metadata: EditableDocumentMetadata;
  sections: ImportDocumentArgs['sections'];
  status: DocumentStatus;
  sourceFileStorageId?: string;
  sourceFileName: string;
  sourceFileSizeBytes: number;
  sourceFileSha256?: string;
  contentSha256?: string;
  detectedPageCount?: number;
  targetDocumentId?: string;
  allowNewVersionOnDuplicate?: boolean;
}): ImportDocumentArgs {
  const { metadata } = params;

  const payload: ImportDocumentArgs = {
    sessionToken: params.sessionToken,
    categorySlug: metadata.categorySlug.trim(),
    title: metadata.title.trim(),
    extractionMethod: metadata.extractionMethod,
    versionLabel: metadata.versionLabel.trim(),
    status: params.status,
    sections: params.sections.map((section) => {
      const cleanSection: ImportDocumentArgs['sections'][number] = {
        orderIndex: section.orderIndex,
        heading: section.heading,
        body: section.body,
      };
      if (section.pageReference && section.pageReference.trim()) {
        cleanSection.pageReference = section.pageReference.trim();
      }
      if (section.hierarchyLevel) {
        cleanSection.hierarchyLevel = section.hierarchyLevel;
      }
      return cleanSection;
    }),
  };

  if (params.targetDocumentId && params.targetDocumentId.trim()) {
    payload.targetDocumentId = params.targetDocumentId.trim();
  }
  if (params.allowNewVersionOnDuplicate === true) {
    payload.allowNewVersionOnDuplicate = true;
  }

  const setIfPresent = (
    key: keyof ImportDocumentArgs,
    value: string | undefined
  ) => {
    if (value && value.trim()) {
      (payload as unknown as Record<string, unknown>)[key] = value.trim();
    }
  };

  setIfPresent('subtitle', metadata.subtitle);
  setIfPresent('summary', metadata.summary);
  setIfPresent('author', metadata.author);
  setIfPresent('topic', metadata.topic);
  setIfPresent('documentCode', metadata.documentCode);
  setIfPresent('documentType', metadata.documentType);
  setIfPresent('congressOrPlenum', metadata.congressOrPlenum);
  setIfPresent('externalKey', metadata.externalKey);
  setIfPresent('sourceName', metadata.sourceName);
  setIfPresent('sourceReference', metadata.sourceReference);
  setIfPresent('publishedDate', metadata.publishedDate);
  setIfPresent('changeNote', metadata.changeNote);

  if (metadata.sourceUrl.trim() && isSafeHttpUrl(metadata.sourceUrl)) {
    payload.sourceUrl = metadata.sourceUrl.trim();
  }

  if (
    metadata.legislationStatus &&
    VALID_LEGISLATION_STATUS.has(metadata.legislationStatus)
  ) {
    payload.legislationStatus = metadata.legislationStatus;
  }

  if (metadata.verificationStatus) {
    payload.verificationStatus = metadata.verificationStatus;
  }

  if (metadata.reuseAuthorization) {
    payload.reuseAuthorization = metadata.reuseAuthorization;
  }

  const tags = parseTagsText(metadata.tagsText);
  if (tags.length > 0) {
    payload.tags = tags;
  }

  if (metadata.sortOrderText.trim()) {
    const sortNum = Number(metadata.sortOrderText.trim());
    if (Number.isInteger(sortNum)) {
      payload.sortOrder = sortNum;
    }
  }

  if (metadata.pageCountText.trim()) {
    const pageNum = Number(metadata.pageCountText.trim());
    if (Number.isInteger(pageNum) && pageNum > 0) {
      payload.pageCount = pageNum;
    }
  } else if (
    params.detectedPageCount &&
    Number.isInteger(params.detectedPageCount) &&
    params.detectedPageCount > 0
  ) {
    payload.pageCount = params.detectedPageCount;
  }

  if (params.sourceFileStorageId && params.sourceFileStorageId.trim()) {
    payload.sourceFileStorageId = params.sourceFileStorageId.trim();
  }

  if (params.sourceFileName.trim()) {
    payload.sourceFileName = params.sourceFileName.trim();
    payload.sourceMimeType = 'text/plain';
  }

  if (
    Number.isFinite(params.sourceFileSizeBytes) &&
    params.sourceFileSizeBytes >= 0
  ) {
    payload.sourceFileSizeBytes = params.sourceFileSizeBytes;
  }

  if (params.sourceFileSha256 && params.sourceFileSha256.trim()) {
    payload.sourceFileSha256 = params.sourceFileSha256.trim();
  }

  if (params.contentSha256 && params.contentSha256.trim()) {
    payload.contentSha256 = params.contentSha256.trim();
  }

  for (const key of Object.keys(payload) as Array<keyof ImportDocumentArgs>) {
    if (payload[key] === null || payload[key] === undefined) {
      delete payload[key];
    }
  }

  return payload;
}

/**
 * Construye el payload exacto para `adminCatalog:updateDocument` sin duplicar el documento.
 */
export function buildUpdateDocumentPayload(params: {
  sessionToken: string;
  documentId: string;
  metadata: EditableDocumentMetadata;
  status: DocumentStatus;
}): UpdateDocumentArgs {
  const { metadata } = params;
  const payload: UpdateDocumentArgs = {
    sessionToken: params.sessionToken,
    documentId: params.documentId,
    categorySlug: metadata.categorySlug.trim(),
    title: metadata.title.trim(),
    status: params.status,
    tags: parseTagsText(metadata.tagsText),
  };

  const setIfPresent = (
    key: keyof UpdateDocumentArgs,
    value: string | undefined
  ) => {
    if (value && value.trim()) {
      (payload as unknown as Record<string, unknown>)[key] = value.trim();
    }
  };

  setIfPresent('subtitle', metadata.subtitle);
  setIfPresent('summary', metadata.summary);
  setIfPresent('author', metadata.author);
  setIfPresent('topic', metadata.topic);
  setIfPresent('documentCode', metadata.documentCode);
  setIfPresent('documentType', metadata.documentType);
  setIfPresent('congressOrPlenum', metadata.congressOrPlenum);
  setIfPresent('externalKey', metadata.externalKey);
  setIfPresent('sourceName', metadata.sourceName);
  setIfPresent('sourceReference', metadata.sourceReference);
  setIfPresent('publishedDate', metadata.publishedDate);

  if (metadata.sourceUrl.trim() && isSafeHttpUrl(metadata.sourceUrl)) {
    payload.sourceUrl = metadata.sourceUrl.trim();
  }

  if (
    metadata.legislationStatus &&
    VALID_LEGISLATION_STATUS.has(metadata.legislationStatus)
  ) {
    payload.legislationStatus = metadata.legislationStatus;
  }

  if (metadata.verificationStatus) {
    payload.verificationStatus = metadata.verificationStatus;
  }

  if (metadata.reuseAuthorization) {
    payload.reuseAuthorization = metadata.reuseAuthorization;
  }

  if (metadata.sortOrderText.trim()) {
    const sortNum = Number(metadata.sortOrderText.trim());
    if (Number.isInteger(sortNum)) {
      payload.sortOrder = sortNum;
    }
  }

  for (const key of Object.keys(payload) as Array<keyof UpdateDocumentArgs>) {
    if (payload[key] === null || payload[key] === undefined) {
      delete payload[key];
    }
  }

  return payload;
}

export function isItemEligibleForSelection(item: QueueItem): boolean {
  if (item.operationStatus === 'analizando') return false;
  if (item.operationStatus === 'duplicado') return false;
  if (item.duplicateResult?.isDuplicate) return false;
  if (item.operationStatus === 'invalido') return false;
  if (item.operationStatus === 'publicado') return false;
  if (item.validationErrors.length > 0) return false;
  return true;
}

export function isItemEligibleForPublish(item: QueueItem): boolean {
  if (!isItemEligibleForSelection(item)) return false;
  if (hasUnconfirmedStructuralWarnings(item)) return false;
  return true;
}

export function isTransientBusy(item: QueueItem): boolean {
  return (
    item.operationStatus === 'analizando' ||
    item.operationStatus === 'subiendo' ||
    item.operationStatus === 'importando' ||
    item.operationStatus === 'publicando'
  );
}
