import {
  ALLOWED_CATEGORY_SLUGS,
  LIMITS,
  type DocumentParseResult,
  type DocumentSectionInput,
  type EditableDocumentMetadata,
  type HierarchyLevel,
  type KnownCategorySlug,
  type ParsedHeaderMetadata,
  type ParsedSection,
  type ParserIssue,
} from '../types/comundoc.ts';
import {
  buildConstitutionSections,
  buildTransformationSections,
  cleanDocumentLinesForAndroid,
  parseConstitutionFromSections,
  parseTransformationAxesFromSections,
  stripDuplicatedHeadingFromBody,
  type CleanedLineItem,
} from './androidStructureParsers.ts';
import {
  classifyEditorialDocument,
  type StructuralProfile,
} from './editorialClassifier.ts';
import {
  isSafeHttpUrl,
  normalizeCategoryDisplayName,
  utf8ByteLength,
} from './validation.ts';

const PAGE_MARKER_RE = /^\[\s*P[ÁA]G(?:INA|\.)?\s+(\d+)\s*\]$/i;
const MARKDOWN_HEADING_RE = /^(#{1,3})\s+(.+?)\s*$/;
const TITLE_RE =
  /^T[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|PRELIMINAR|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO|UND[ÉE]CIMO)(?:[\s.:—–-].*)?$/i;
const CHAPTER_RE =
  /^CAP[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO)(?:[\s.:—–-].*)?$/i;
const SECTION_RE =
  /^(?:SECCI[ÓO]N|ANEXO|DISPOSICI[ÓO]N(?:ES)?)\s+(?:[IVXLCDM]+|\d+|TRANSITORIA(?:S)?|FINAL(?:ES)?|ADICIONAL(?:ES)?|DEROGATORIA(?:S)?|[ÚU]NICA|PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|ESPECIAL(?:ES)?)(?:[\s.:—–-].*)?$/i;
const ARTICLE_RE =
  /^(ART[ÍI]CULO\s+(?:\d+(?:\.\d+)*|[IVXLCDM]+|[ÚU]NICO)\s*(?:[.°º:\-–—]+)?)(?:\s+(.*))?$/i;

const CATEGORY_ALIAS_MAP: Record<string, KnownCategorySlug> = {
  partido: 'partido',
  pcc: 'partido',
  congresos_y_plenos: 'congresos_y_plenos',
  congresos: 'congresos_y_plenos',
  congreso: 'congresos_y_plenos',
  plenos: 'congresos_y_plenos',
  discursos: 'discursos',
  discurso: 'discursos',
  legislacion: 'legislacion',
  leyes: 'legislacion',
  ley: 'legislacion',
  transformaciones_economicas_sociales: 'transformaciones_economicas_sociales',
  transformaciones_economicas_y_sociales: 'transformaciones_economicas_sociales',
  transformaciones: 'transformaciones_economicas_sociales',
  materiales_de_estudio: 'materiales_de_estudio',
  materiales: 'materiales_de_estudio',
  estudio: 'materiales_de_estudio',
};

export function decodeUtf8Strict(bytes: Uint8Array): string {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  return decoder.decode(bytes);
}

export function normalizeTextForHash(text: string): string {
  return text
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((line) => line.replace(/[ \t]+$/g, ''))
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function resolveCategorySlug(raw: string): string | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const normalized = normalizeCategoryDisplayName(trimmed);
  if ((ALLOWED_CATEGORY_SLUGS as readonly string[]).includes(normalized)) {
    return normalized;
  }
  if (normalized in CATEGORY_ALIAS_MAP) {
    return CATEGORY_ALIAS_MAP[normalized];
  }
  return trimmed;
}

function parseComundocHeader(rawText: string): {
  hasHeader: boolean;
  headerMetadata: ParsedHeaderMetadata;
  bodyText: string;
  issues: ParserIssue[];
} {
  const issues: ParserIssue[] = [];
  const normalizedLines = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  let firstNonEmpty = -1;
  for (let i = 0; i < normalizedLines.length; i += 1) {
    if (normalizedLines[i].trim().length > 0) {
      firstNonEmpty = i;
      break;
    }
  }

  if (
    firstNonEmpty === -1 ||
    normalizedLines[firstNonEmpty].trim().toUpperCase() !== 'COMUNDOC/1'
  ) {
    return {
      hasHeader: false,
      headerMetadata: {},
      bodyText: normalizedLines.join('\n'),
      issues,
    };
  }

  let separatorIndex = -1;
  for (let i = firstNonEmpty + 1; i < normalizedLines.length; i += 1) {
    if (normalizedLines[i].trim() === '---CONTENIDO---') {
      separatorIndex = i;
      break;
    }
  }

  if (separatorIndex === -1) {
    issues.push({
      level: 'error',
      code: 'COMUNDOC_HEADER_MISSING_SEPARATOR',
      message:
        'Se detectó la cabecera COMUNDOC/1 pero falta el separador obligatorio ---CONTENIDO---.',
    });
    return {
      hasHeader: true,
      headerMetadata: {},
      bodyText: normalizedLines.slice(firstNonEmpty + 1).join('\n'),
      issues,
    };
  }

  const headerMetadata: ParsedHeaderMetadata = {};
  for (let i = firstNonEmpty + 1; i < separatorIndex; i += 1) {
    const line = normalizedLines[i].trim();
    if (!line || line.startsWith('#')) continue;
    const colonIdx = line.indexOf(':');
    if (colonIdx === -1) {
      issues.push({
        level: 'warning',
        code: 'COMUNDOC_HEADER_UNKNOWN_LINE',
        message: `Línea de cabecera ignorada (sin "Clave: Valor"): "${line.slice(0, 60)}"`,
      });
      continue;
    }
    const rawKey = line.slice(0, colonIdx).trim();
    const rawValue = line.slice(colonIdx + 1).trim();
    if (!rawValue) continue;

    const key = normalizeCategoryDisplayName(rawKey);
    switch (key) {
      case 'titulo':
      case 'title':
        headerMetadata.title = rawValue;
        break;
      case 'categoria':
      case 'category':
      case 'categoryslug':
        headerMetadata.categorySlug = resolveCategorySlug(rawValue);
        break;
      case 'subtitulo':
      case 'subtitle':
        headerMetadata.subtitle = rawValue;
        break;
      case 'resumen':
      case 'summary':
        headerMetadata.summary = rawValue;
        break;
      case 'autor':
      case 'author':
        headerMetadata.author = rawValue;
        break;
      case 'tema':
      case 'topic':
        headerMetadata.topic = rawValue;
        break;
      case 'codigo':
      case 'documentcode':
        headerMetadata.documentCode = rawValue;
        break;
      case 'tipo':
      case 'documenttype':
        headerMetadata.documentType = rawValue;
        break;
      case 'congreso':
      case 'pleno':
      case 'congreso_o_pleno':
      case 'congressorplenum':
        headerMetadata.congressOrPlenum = rawValue;
        break;
      case 'fecha':
      case 'publisheddate':
        headerMetadata.publishedDate = rawValue;
        break;
      case 'fuente':
      case 'sourcename':
        headerMetadata.sourceName = rawValue;
        break;
      case 'url':
      case 'sourceurl':
        if (isSafeHttpUrl(rawValue)) {
          headerMetadata.sourceUrl = rawValue;
        } else {
          issues.push({
            level: 'warning',
            code: 'COMUNDOC_HEADER_INVALID_URL',
            message:
              'La URL indicada en la cabecera COMUNDOC/1 no usa http:// o https:// y fue omitida.',
          });
        }
        break;
      case 'referencia':
      case 'sourcereference':
        headerMetadata.sourceReference = rawValue;
        break;
      case 'version':
      case 'versionlabel':
        headerMetadata.versionLabel = rawValue;
        break;
      case 'nota':
      case 'nota_de_cambio':
      case 'changenote':
        headerMetadata.changeNote = rawValue;
        break;
      case 'etiquetas':
      case 'tags':
        headerMetadata.tags = rawValue
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        break;
      case 'paginas':
      case 'pagecount': {
        const parsed = Number(rawValue);
        if (Number.isInteger(parsed) && parsed > 0) {
          headerMetadata.pageCount = parsed;
        }
        break;
      }
      default:
        issues.push({
          level: 'warning',
          code: 'COMUNDOC_HEADER_UNKNOWN_KEY',
          message: `Campo no reconocido en cabecera COMUNDOC/1: "${rawKey}".`,
        });
        break;
    }
  }

  return {
    hasHeader: true,
    headerMetadata,
    bodyText: normalizedLines.slice(separatorIndex + 1).join('\n'),
    issues,
  };
}

function cleanFileNameToTitle(fileName: string): string {
  return fileName
    .replace(/\.[^/.]+$/, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractSuggestedTitle(
  fileName: string,
  firstLines: string[],
  headerMetadata: ParsedHeaderMetadata
): string {
  const fromHeader = headerMetadata.title?.trim();
  if (fromHeader) return fromHeader;

  for (const line of firstLines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (PAGE_MARKER_RE.test(trimmed)) continue;
    const mdMatch = trimmed.match(MARKDOWN_HEADING_RE);
    const candidate = (mdMatch ? mdMatch[2] : trimmed).trim();
    if (candidate.length >= 3) {
      return candidate.slice(0, LIMITS.MAX_HEADING_LENGTH);
    }
  }

  return cleanFileNameToTitle(fileName) || 'Documento sin título';
}

interface RawSectionDraft {
  heading: string;
  paragraphs: string[];
  currentParagraphLines: string[];
  pageReference?: string;
  hierarchyLevel: HierarchyLevel;
}

function flushCurrentParagraph(draft: RawSectionDraft) {
  if (draft.currentParagraphLines.length > 0) {
    const joined = draft.currentParagraphLines.join('\n').trim();
    if (joined) {
      draft.paragraphs.push(joined);
    }
    draft.currentParagraphLines = [];
  }
}

function detectGenericStructuralLine(line: string): {
  heading: string;
  inlineBody?: string;
  hierarchyLevel: HierarchyLevel;
} | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const mdMatch = trimmed.match(MARKDOWN_HEADING_RE);
  if (mdMatch) {
    return {
      heading: mdMatch[2].trim(),
      hierarchyLevel: 'section',
    };
  }

  const articleMatch = trimmed.match(ARTICLE_RE);
  if (articleMatch) {
    const heading = articleMatch[1].trim();
    const inlineBody = (articleMatch[2] || '').trim();
    return {
      heading,
      inlineBody: inlineBody || undefined,
      hierarchyLevel: 'article',
    };
  }

  if (TITLE_RE.test(trimmed)) {
    return {
      heading: trimmed,
      hierarchyLevel: 'title',
    };
  }

  if (CHAPTER_RE.test(trimmed)) {
    return {
      heading: trimmed,
      hierarchyLevel: 'chapter',
    };
  }

  if (SECTION_RE.test(trimmed)) {
    return {
      heading: trimmed,
      hierarchyLevel: 'section',
    };
  }

  return null;
}

function splitParagraphsByMaxBytes(
  paragraphs: string[],
  maxBytes: number
): {
  chunks: string[];
  oversizedSingleParagraphBytes?: number;
} {
  const chunks: string[] = [];
  let current: string[] = [];
  let currentBytes = 0;

  for (const para of paragraphs) {
    const paraBytes = utf8ByteLength(para);
    if (paraBytes > maxBytes) {
      return {
        chunks: [],
        oversizedSingleParagraphBytes: paraBytes,
      };
    }

    const separatorBytes = current.length > 0 ? 2 : 0; // "\n\n"
    if (
      current.length > 0 &&
      currentBytes + separatorBytes + paraBytes > maxBytes
    ) {
      chunks.push(current.join('\n\n'));
      current = [para];
      currentBytes = paraBytes;
    } else {
      current.push(para);
      currentBytes += separatorBytes + paraBytes;
    }
  }

  if (current.length > 0) {
    chunks.push(current.join('\n\n'));
  }

  return { chunks };
}

function buildGenericSections(
  cleanedLines: readonly CleanedLineItem[],
  fallbackTitle: string,
  issues: ParserIssue[]
): ParsedSection[] {
  const rawDrafts: RawSectionDraft[] = [];
  let activeDraft: RawSectionDraft | null = null;

  const pushActiveDraft = () => {
    if (!activeDraft) return;
    flushCurrentParagraph(activeDraft);
    rawDrafts.push(activeDraft);
    activeDraft = null;
  };

  for (const item of cleanedLines) {
    const trimmed = item.text.trim();
    const pageRef = item.pageNumber ? `Pág. ${item.pageNumber}` : undefined;

    if (!trimmed) {
      if (activeDraft) {
        flushCurrentParagraph(activeDraft);
      }
      continue;
    }

    const structural = detectGenericStructuralLine(trimmed);
    if (structural) {
      pushActiveDraft();
      activeDraft = {
        heading: structural.heading,
        paragraphs: [],
        currentParagraphLines: structural.inlineBody
          ? [structural.inlineBody]
          : [],
        pageReference: pageRef,
        hierarchyLevel: structural.hierarchyLevel,
      };
      continue;
    }

    if (!activeDraft) {
      activeDraft = {
        heading: fallbackTitle || 'Inicio',
        paragraphs: [],
        currentParagraphLines: [trimmed],
        pageReference: pageRef,
        hierarchyLevel: 'paragraph',
      };
    } else {
      activeDraft.currentParagraphLines.push(trimmed);
      if (!activeDraft.pageReference && pageRef) {
        activeDraft.pageReference = pageRef;
      }
    }
  }

  pushActiveDraft();

  const sections: ParsedSection[] = [];
  let splitBlockCount = 0;

  for (const draft of rawDrafts) {
    const rawBody =
      draft.paragraphs.length > 0 ? draft.paragraphs.join('\n\n') : '';
    const dedupBody = stripDuplicatedHeadingFromBody(draft.heading, rawBody);
    const effectiveParagraphs = dedupBody
      ? dedupBody.split(/\n{2,}/).filter((p) => p.trim().length > 0)
      : [draft.heading];
    const fullBody = effectiveParagraphs.join('\n\n');
    const fullBodyBytes = utf8ByteLength(fullBody);

    if (draft.heading.length > LIMITS.MAX_HEADING_LENGTH) {
      issues.push({
        level: 'error',
        code: 'HEADING_TOO_LONG',
        sectionIndex: sections.length + 1,
        message: `El encabezado de la sección ${sections.length + 1} tiene ${draft.heading.length} caracteres y supera el límite de ${LIMITS.MAX_HEADING_LENGTH}. No se truncó: "${draft.heading.slice(0, 72)}…"`,
      });
    }

    if (fullBodyBytes <= LIMITS.MAX_SECTION_BODY_BYTES) {
      sections.push({
        orderIndex: sections.length,
        heading: draft.heading,
        body: fullBody,
        pageReference: draft.pageReference,
        hierarchyLevel: draft.hierarchyLevel,
        bodyBytes: fullBodyBytes,
        headingLength: draft.heading.length,
      });
      continue;
    }

    const split = splitParagraphsByMaxBytes(
      effectiveParagraphs,
      LIMITS.MAX_SECTION_BODY_BYTES
    );

    if (split.oversizedSingleParagraphBytes) {
      issues.push({
        level: 'error',
        code: 'SINGLE_PARAGRAPH_EXCEEDS_LIMIT',
        sectionIndex: sections.length + 1,
        message: `Un único párrafo en "${draft.heading.slice(0, 60)}" ocupa ${Math.ceil(split.oversizedSingleParagraphBytes / 1024)} KB UTF-8 y supera el límite de 60 KB por sección. Agrega líneas en blanco para dividirlo sin truncar.`,
      });
      sections.push({
        orderIndex: sections.length,
        heading: draft.heading,
        body: fullBody,
        pageReference: draft.pageReference,
        hierarchyLevel: draft.hierarchyLevel,
        bodyBytes: fullBodyBytes,
        headingLength: draft.heading.length,
      });
      continue;
    }

    splitBlockCount += 1;
    const totalParts = split.chunks.length;
    for (let partIdx = 0; partIdx < totalParts; partIdx += 1) {
      const partLabel = `Parte ${partIdx + 1}/${totalParts}`;
      const suffix = ` (${partLabel})`;
      const partHeading = `${draft.heading}${suffix}`;
      if (partHeading.length > LIMITS.MAX_HEADING_LENGTH) {
        issues.push({
          level: 'error',
          code: 'SPLIT_HEADING_TOO_LONG',
          sectionIndex: sections.length + 1,
          message: `Al dividir "${draft.heading.slice(0, 60)}" en ${partLabel}, el encabezado alcanza ${partHeading.length} caracteres (máximo ${LIMITS.MAX_HEADING_LENGTH}). Acorta el encabezado en el archivo origen.`,
        });
      }
      const chunkBody = split.chunks[partIdx];
      sections.push({
        orderIndex: sections.length,
        heading: partHeading,
        body: chunkBody,
        pageReference: draft.pageReference,
        hierarchyLevel: draft.hierarchyLevel,
        bodyBytes: utf8ByteLength(chunkBody),
        headingLength: partHeading.length,
        splitFromLargeBlock: true,
        partLabel,
      });
    }
  }

  if (splitBlockCount > 0) {
    issues.push({
      level: 'warning',
      code: 'LARGE_BLOCKS_SPLIT',
      message: `Se dividieron ${splitBlockCount} bloque(s) mayor(es) a 60 KB por límites de párrafo sin truncar contenido.`,
    });
  }

  return sections;
}

export interface ParseDocumentOptions {
  forcedProfile?: StructuralProfile;
}

export function parseDocumentText(
  rawText: string,
  fileName: string,
  options?: ParseDocumentOptions
): DocumentParseResult {
  const headerResult = parseComundocHeader(rawText);
  const issues: ParserIssue[] = [...headerResult.issues];

  const normalizedContent = normalizeTextForHash(headerResult.bodyText);
  const cleaned = cleanDocumentLinesForAndroid(headerResult.bodyText);

  const firstContentLines = cleaned.lines
    .map((l) => l.text)
    .filter(Boolean)
    .slice(0, 25);
  const suggestedTitle = extractSuggestedTitle(
    fileName,
    firstContentLines,
    headerResult.headerMetadata
  );

  const sampleText = cleaned.lines
    .map((l) => l.text)
    .join('\n')
    .slice(0, 12000);

  const classification = classifyEditorialDocument({
    title: suggestedTitle,
    fileName,
    sampleText,
    headerMetadata: headerResult.headerMetadata,
  });

  const effectiveProfile: StructuralProfile =
    options?.forcedProfile ?? classification.structuralProfile;

  const sections =
    effectiveProfile === 'constitution'
      ? buildConstitutionSections(cleaned.lines, suggestedTitle, issues)
      : effectiveProfile === 'transformations'
        ? buildTransformationSections(cleaned.lines, suggestedTitle, issues)
        : buildGenericSections(cleaned.lines, suggestedTitle, issues);

  if (sections.length === 0) {
    issues.push({
      level: 'error',
      code: 'EMPTY_DOCUMENT',
      message:
        'El archivo no contiene texto aprovechable tras quitar marcadores y cabeceras.',
    });
  }

  if (sections.length > LIMITS.MAX_SECTIONS_PER_VERSION) {
    issues.push({
      level: 'error',
      code: 'TOO_MANY_SECTIONS',
      message: `El documento generó ${sections.length} secciones y supera el máximo permitido de ${LIMITS.MAX_SECTIONS_PER_VERSION} secciones por versión. No se truncó ningún contenido.`,
    });
  } else if (sections.length >= 230) {
    issues.push({
      level: 'warning',
      code: 'NEAR_SECTION_LIMIT',
      message: `El documento tiene ${sections.length} de ${LIMITS.MAX_SECTIONS_PER_VERSION} secciones permitidas por versión.`,
    });
  }

  if (classification.ambiguityWarning) {
    issues.push({
      level: 'warning',
      code:
        classification.confidence === 'ambiguous'
          ? 'CLASSIFICATION_AMBIGUOUS'
          : 'CATEGORY_REQUIRED',
      message: classification.ambiguityWarning,
    });
  }

  // Auditoría estructural específica según perfil detectado (alertas, nunca inventa contenido)
  if (effectiveProfile === 'constitution' && sections.length > 0) {
    const preview = parseConstitutionFromSections(sections);
    for (const anomaly of preview.anomalies) {
      issues.push(anomaly);
    }
  } else if (effectiveProfile === 'transformations' && sections.length > 0) {
    const preview = parseTransformationAxesFromSections(sections);
    for (const anomaly of preview.anomalies) {
      issues.push(anomaly);
    }
  }

  const maxPageNumber =
    headerResult.headerMetadata.pageCount ?? cleaned.maxPageNumber;

  return {
    hasComundocHeader: headerResult.hasHeader,
    headerMetadata: headerResult.headerMetadata,
    normalizedContent,
    sections,
    pageCount: maxPageNumber,
    totalBytes: utf8ByteLength(normalizedContent),
    issues,
    suggestedTitle,
    suggestedCategorySlug:
      classification.confidence === 'unambiguous'
        ? classification.suggestedCategorySlug
        : undefined,
    suggestedDocumentType: classification.suggestedDocumentType,
    suggestedAuthor: classification.suggestedAuthor,
    suggestedSpeakerId: classification.suggestedSpeakerId,
    suggestedCongressOrPlenum: classification.suggestedCongressOrPlenum,
    suggestedTags: classification.suggestedTags,
    suggestionReason: classification.reason,
    classificationConfidence: classification.confidence,
    ambiguityWarning: classification.ambiguityWarning,
    structuralProfile: effectiveProfile,
    pageMarkersRemoved: cleaned.pageMarkersRemoved,
    mergedLineBreaks: cleaned.mergedLineBreaks,
  };
}

/**
 * Recalcula índices, tamaños UTF-8, validaciones técnicas y auditoría estructural
 * tras editar/reordenar secciones manualmente en el editor.
 */
export function recalculateParsedSections(
  sectionsInput: readonly DocumentSectionInput[],
  structuralProfile: StructuralProfile = 'generic'
): {
  sections: ParsedSection[];
  issues: ParserIssue[];
  normalizedContent: string;
  totalBytes: number;
} {
  const issues: ParserIssue[] = [];
  const sections: ParsedSection[] = sectionsInput.map((raw, idx) => {
    const heading = raw.heading;
    const body = raw.body;
    const headingLength = heading.trim().length;
    const bodyBytes = utf8ByteLength(body);

    if (!heading.trim()) {
      issues.push({
        level: 'error',
        code: 'EMPTY_SECTION_HEADING',
        sectionIndex: idx + 1,
        message: `La sección ${idx + 1} tiene el encabezado vacío.`,
      });
    } else if (headingLength > LIMITS.MAX_HEADING_LENGTH) {
      issues.push({
        level: 'error',
        code: 'HEADING_TOO_LONG',
        sectionIndex: idx + 1,
        message: `El encabezado de la sección ${idx + 1} tiene ${headingLength} caracteres y supera el máximo de ${LIMITS.MAX_HEADING_LENGTH}.`,
      });
    }

    if (!body.trim()) {
      issues.push({
        level: 'error',
        code: 'EMPTY_SECTION_BODY',
        sectionIndex: idx + 1,
        message: `La sección ${idx + 1} ("${heading.slice(0, 48)}") tiene el cuerpo vacío.`,
      });
    } else if (bodyBytes > LIMITS.MAX_SECTION_BODY_BYTES) {
      issues.push({
        level: 'error',
        code: 'SECTION_BODY_TOO_LARGE',
        sectionIndex: idx + 1,
        message: `La sección ${idx + 1} ("${heading.slice(0, 48)}") ocupa ${Math.ceil(bodyBytes / 1024)} KB UTF-8 y supera el límite de 60 KB. Divídela en dos secciones sin truncar.`,
      });
    }

    return {
      orderIndex: idx,
      heading,
      body,
      pageReference: raw.pageReference?.trim() || undefined,
      hierarchyLevel: raw.hierarchyLevel || 'section',
      bodyBytes,
      headingLength,
    };
  });

  if (sections.length === 0) {
    issues.push({
      level: 'error',
      code: 'EMPTY_DOCUMENT',
      message: 'El documento debe tener al menos una sección con contenido.',
    });
  } else if (sections.length > LIMITS.MAX_SECTIONS_PER_VERSION) {
    issues.push({
      level: 'error',
      code: 'TOO_MANY_SECTIONS',
      message: `El documento tiene ${sections.length} secciones y supera el límite de ${LIMITS.MAX_SECTIONS_PER_VERSION} secciones por versión.`,
    });
  } else if (sections.length >= 230) {
    issues.push({
      level: 'warning',
      code: 'NEAR_SECTION_LIMIT',
      message: `El documento tiene ${sections.length} de ${LIMITS.MAX_SECTIONS_PER_VERSION} secciones permitidas.`,
    });
  }

  if (structuralProfile === 'constitution' && sections.length > 0) {
    const preview = parseConstitutionFromSections(sections);
    issues.push(...preview.anomalies);
  } else if (structuralProfile === 'transformations' && sections.length > 0) {
    const preview = parseTransformationAxesFromSections(sections);
    issues.push(...preview.anomalies);
  }

  const normalizedContent = normalizeTextForHash(
    sections.map((s) => `${s.heading.trim()}\n${s.body.trim()}`).join('\n\n')
  );

  return {
    sections,
    issues,
    normalizedContent,
    totalBytes: utf8ByteLength(normalizedContent),
  };
}

export function buildInitialMetadata(
  parseResult: DocumentParseResult
): EditableDocumentMetadata {
  const h = parseResult.headerMetadata;
  const isUnambiguous =
    Boolean(h.categorySlug) ||
    parseResult.classificationConfidence === 'unambiguous';

  const mergedTags: string[] = [];
  const seen = new Set<string>();
  const pushTag = (t: string) => {
    const clean = t.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    mergedTags.push(clean);
  };

  for (const t of h.tags ?? []) pushTag(t);
  if (isUnambiguous) {
    for (const t of parseResult.suggestedTags ?? []) pushTag(t);
  }

  return {
    categorySlug: h.categorySlug || (isUnambiguous ? parseResult.suggestedCategorySlug || '' : ''),
    title: h.title || parseResult.suggestedTitle || '',
    subtitle: h.subtitle || '',
    summary: h.summary || '',
    author: h.author || (isUnambiguous ? parseResult.suggestedAuthor || '' : ''),
    topic: h.topic || '',
    documentCode: h.documentCode || '',
    documentType:
      h.documentType || (isUnambiguous ? parseResult.suggestedDocumentType || '' : ''),
    congressOrPlenum:
      h.congressOrPlenum ||
      (isUnambiguous ? parseResult.suggestedCongressOrPlenum || '' : ''),
    legislationStatus: '', // Nunca inferir vigencia legislativa
    externalKey: '',
    verificationStatus: 'pending_verification',
    reuseAuthorization: 'pending_check',
    sourceName: h.sourceName || '',
    sourceUrl: h.sourceUrl || '',
    sourceReference: h.sourceReference || '',
    publishedDate: h.publishedDate || '',
    versionLabel: h.versionLabel || 'v1.0',
    changeNote: h.changeNote || '',
    tagsText: mergedTags.join(', '),
    sortOrderText: '',
    pageCountText: parseResult.pageCount ? String(parseResult.pageCount) : '',
    extractionMethod: 'txt_utf8',
  };
}
