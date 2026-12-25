import type {
  EditableDocumentMetadata,
  ImportDocumentArgs,
  LegislationStatus,
  QueueItem,
} from '../types/comundoc.ts';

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

export function formatDateTime(timestamp?: number): string {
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

export function getCategoryLabel(slug: string | undefined, categories: Array<{ slug: string; name?: string; title?: string }>): string {
  if (!slug) return 'Sin categoría';
  const match = categories.find((cat) => cat.slug === slug);
  return match?.name || match?.title || slug;
}

export function statusLabel(status?: string): string {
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

export function validateMetadataAndParse(
  item: Pick<QueueItem, 'metadata' | 'parseResult' | 'fileSizeBytes'>,
  allowedCategorySlugs: string[],
  limits: { MAX_FILE_SIZE_BYTES: number }
): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const { metadata, parseResult } = item;

  if (item.fileSizeBytes > limits.MAX_FILE_SIZE_BYTES) {
    errors.push(
      `El archivo pesa ${formatBytes(item.fileSizeBytes)} y supera el límite máximo de ${formatBytes(limits.MAX_FILE_SIZE_BYTES)}.`
    );
  }

  if (!metadata.categorySlug.trim()) {
    errors.push('Selecciona una categoría válida del catálogo.');
  } else if (
    allowedCategorySlugs.length > 0 &&
    !allowedCategorySlugs.includes(metadata.categorySlug.trim())
  ) {
    errors.push(`La categoría "${metadata.categorySlug}" no existe en el catálogo actual del servidor.`);
  }

  if (!metadata.title.trim()) {
    errors.push('El título es obligatorio.');
  } else if (metadata.title.trim().length > 240) {
    errors.push('El título supera los 240 caracteres.');
  }

  if (!metadata.versionLabel.trim()) {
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

  if (parseResult) {
    if (parseResult.sections.length === 0) {
      errors.push('No se detectaron secciones válidas en el texto.');
    }
    for (const issue of parseResult.issues) {
      if (issue.level === 'error') {
        errors.push(issue.message);
      } else {
        warnings.push(issue.message);
      }
    }
  } else {
    errors.push('El archivo todavía no se ha analizado correctamente.');
  }

  return { errors, warnings };
}

/**
 * Construye el payload exacto para `adminCatalog:importDocumentWithSections`
 * omitiendo cualquier campo opcional vacío (jamás envía `null` ni `undefined`).
 */
export function buildImportPayload(params: {
  sessionToken: string;
  metadata: EditableDocumentMetadata;
  sections: ImportDocumentArgs['sections'];
  status: 'borrador' | 'publicado' | 'archivado';
  sourceFileStorageId?: string;
  sourceFileName: string;
  sourceFileSizeBytes: number;
  sourceFileSha256?: string;
  contentSha256?: string;
  detectedPageCount?: number;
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

  if (Number.isFinite(params.sourceFileSizeBytes) && params.sourceFileSizeBytes >= 0) {
    payload.sourceFileSizeBytes = params.sourceFileSizeBytes;
  }

  if (params.sourceFileSha256 && params.sourceFileSha256.trim()) {
    payload.sourceFileSha256 = params.sourceFileSha256.trim();
  }

  if (params.contentSha256 && params.contentSha256.trim()) {
    payload.contentSha256 = params.contentSha256.trim();
  }

  // Salvaguarda final: nunca enviar null ni undefined en ninguna propiedad
  for (const key of Object.keys(payload) as Array<keyof ImportDocumentArgs>) {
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

export function isTransientBusy(item: QueueItem): boolean {
  return (
    item.operationStatus === 'analizando' ||
    item.operationStatus === 'subiendo' ||
    item.operationStatus === 'importando' ||
    item.operationStatus === 'publicando'
  );
}
