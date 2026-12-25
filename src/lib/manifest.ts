import type {
  EditableDocumentMetadata,
  LegislationStatus,
  ManifestEntry,
  ReuseAuthorization,
  VerificationStatus,
} from '../types/comundoc.ts';
import { isSafeHttpUrl } from './validation.ts';

function normalizeFileNameKey(name: string): string {
  const trimmed = name.trim().replace(/\\/g, '/');
  const lastSegment = trimmed.split('/').pop() || trimmed;
  return lastSegment.toLowerCase();
}

export function parseManifestJson(jsonText: string): {
  entries: ManifestEntry[];
  error?: string;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    return {
      entries: [],
      error: 'El archivo JSON del manifiesto no tiene sintaxis válida.',
    };
  }

  let candidateArray: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    candidateArray = parsed;
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.documents)) candidateArray = obj.documents;
    else if (Array.isArray(obj.items)) candidateArray = obj.items;
    else if (Array.isArray(obj.entries)) candidateArray = obj.entries;
  }

  if (!candidateArray) {
    return {
      entries: [],
      error:
        'El manifiesto JSON debe ser un arreglo o contener "documents", "items" o "entries".',
    };
  }

  const entries: ManifestEntry[] = [];
  for (const raw of candidateArray) {
    if (!raw || typeof raw !== 'object') continue;
    const rec = raw as Record<string, unknown>;
    const preparedTextFile =
      typeof rec.preparedTextFile === 'string' ? rec.preparedTextFile.trim() : '';
    if (!preparedTextFile) continue;

    entries.push({
      preparedTextFile,
      title: typeof rec.title === 'string' ? rec.title : undefined,
      subtitle: typeof rec.subtitle === 'string' ? rec.subtitle : undefined,
      summary: typeof rec.summary === 'string' ? rec.summary : undefined,
      categorySlug:
        typeof rec.categorySlug === 'string'
          ? rec.categorySlug
          : typeof rec.category === 'string'
            ? rec.category
            : undefined,
      author: typeof rec.author === 'string' ? rec.author : undefined,
      topic: typeof rec.topic === 'string' ? rec.topic : undefined,
      documentCode:
        typeof rec.documentCode === 'string' ? rec.documentCode : undefined,
      documentType:
        typeof rec.documentType === 'string' ? rec.documentType : undefined,
      congressOrPlenum:
        typeof rec.congressOrPlenum === 'string'
          ? rec.congressOrPlenum
          : undefined,
      legislationStatus:
        typeof rec.legislationStatus === 'string'
          ? rec.legislationStatus
          : undefined,
      externalKey:
        typeof rec.externalKey === 'string' ? rec.externalKey : undefined,
      verificationStatus:
        typeof rec.verificationStatus === 'string'
          ? rec.verificationStatus
          : undefined,
      reuseAuthorization:
        typeof rec.reuseAuthorization === 'string'
          ? rec.reuseAuthorization
          : undefined,
      sourceName:
        typeof rec.sourceName === 'string' ? rec.sourceName : undefined,
      sourceUrl: typeof rec.sourceUrl === 'string' ? rec.sourceUrl : undefined,
      sourceReference:
        typeof rec.sourceReference === 'string'
          ? rec.sourceReference
          : undefined,
      publishedDate:
        typeof rec.publishedDate === 'string' ? rec.publishedDate : undefined,
      versionLabel:
        typeof rec.versionLabel === 'string' ? rec.versionLabel : undefined,
      changeNote:
        typeof rec.changeNote === 'string' ? rec.changeNote : undefined,
      tags: Array.isArray(rec.tags)
        ? rec.tags.filter((x): x is string => typeof x === 'string')
        : typeof rec.tags === 'string'
          ? rec.tags
          : undefined,
      sortOrder: typeof rec.sortOrder === 'number' ? rec.sortOrder : undefined,
      pageCount: typeof rec.pageCount === 'number' ? rec.pageCount : undefined,
    });
  }

  if (entries.length === 0) {
    return {
      entries: [],
      error: 'El manifiesto JSON no contiene registros con el campo preparedTextFile.',
    };
  }

  return { entries };
}

export function findManifestMatch(
  fileName: string,
  entries: ManifestEntry[]
): ManifestEntry | undefined {
  const key = normalizeFileNameKey(fileName);
  return entries.find((entry) => normalizeFileNameKey(entry.preparedTextFile) === key);
}

const LEG_VALUES = new Set<LegislationStatus>(['vigente', 'derogada', 'proyecto']);
const VER_VALUES = new Set<VerificationStatus>(['verified', 'pending_verification']);
const REUSE_VALUES = new Set<ReuseAuthorization>([
  'authorized',
  'public_official_review_required',
  'pending_check',
]);

export function applyManifestToMetadata(
  current: EditableDocumentMetadata,
  entry: ManifestEntry
): EditableDocumentMetadata {
  const next: EditableDocumentMetadata = { ...current };

  if (entry.categorySlug?.trim()) next.categorySlug = entry.categorySlug.trim();
  if (entry.title?.trim()) next.title = entry.title.trim();
  if (entry.subtitle?.trim()) next.subtitle = entry.subtitle.trim();
  if (entry.summary?.trim()) next.summary = entry.summary.trim();
  if (entry.author?.trim()) next.author = entry.author.trim();
  if (entry.topic?.trim()) next.topic = entry.topic.trim();
  if (entry.documentCode?.trim()) next.documentCode = entry.documentCode.trim();
  if (entry.documentType?.trim()) next.documentType = entry.documentType.trim();
  if (entry.congressOrPlenum?.trim()) {
    next.congressOrPlenum = entry.congressOrPlenum.trim();
  }
  if (
    entry.legislationStatus &&
    LEG_VALUES.has(entry.legislationStatus as LegislationStatus)
  ) {
    next.legislationStatus = entry.legislationStatus as LegislationStatus;
  }
  if (entry.externalKey?.trim()) next.externalKey = entry.externalKey.trim();
  if (
    entry.verificationStatus &&
    VER_VALUES.has(entry.verificationStatus as VerificationStatus)
  ) {
    next.verificationStatus = entry.verificationStatus as VerificationStatus;
  }
  if (
    entry.reuseAuthorization &&
    REUSE_VALUES.has(entry.reuseAuthorization as ReuseAuthorization)
  ) {
    next.reuseAuthorization = entry.reuseAuthorization as ReuseAuthorization;
  }
  if (entry.sourceName?.trim()) next.sourceName = entry.sourceName.trim();
  if (entry.sourceUrl?.trim() && isSafeHttpUrl(entry.sourceUrl)) {
    next.sourceUrl = entry.sourceUrl.trim();
  }
  if (entry.sourceReference?.trim()) {
    next.sourceReference = entry.sourceReference.trim();
  }
  if (entry.publishedDate?.trim()) next.publishedDate = entry.publishedDate.trim();
  if (entry.versionLabel?.trim()) next.versionLabel = entry.versionLabel.trim();
  if (entry.changeNote?.trim()) next.changeNote = entry.changeNote.trim();
  if (Array.isArray(entry.tags) && entry.tags.length > 0) {
    next.tagsText = entry.tags.join(', ');
  } else if (typeof entry.tags === 'string' && entry.tags.trim()) {
    next.tagsText = entry.tags.trim();
  }
  if (typeof entry.sortOrder === 'number' && Number.isInteger(entry.sortOrder)) {
    next.sortOrderText = String(entry.sortOrder);
  }
  if (
    typeof entry.pageCount === 'number' &&
    Number.isInteger(entry.pageCount) &&
    entry.pageCount > 0
  ) {
    next.pageCountText = String(entry.pageCount);
  }

  return next;
}
