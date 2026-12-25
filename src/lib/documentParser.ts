import {
  ALLOWED_CATEGORY_SLUGS,
  LIMITS,
  type DocumentParseResult,
  type EditableDocumentMetadata,
  type HierarchyLevel,
  type KnownCategorySlug,
  type ParsedHeaderMetadata,
  type ParsedSection,
  type ParserIssue,
} from '../types/comundoc.ts';
import {
  isSafeHttpUrl,
  normalizeCategoryDisplayName,
  utf8ByteLength,
} from './validation.ts';

const PAGE_MARKER_RE = /^\[P[ÁA]GINA\s+(\d+)\s*\]$/i;
const MARKDOWN_HEADING_RE = /^(#{1,3})\s+(.+?)\s*$/;
const TITLE_RE =
  /^T[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|PRELIMINAR|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO)(?:[\s.:—–-].*)?$/i;
const CHAPTER_RE =
  /^CAP[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO)(?:[\s.:—–-].*)?$/i;
const SECTION_RE =
  /^(?:SECCI[ÓO]N|ANEXO|DISPOSICI[ÓO]N)\s+(?:[IVXLCDM]+|\d+|TRANSITORIA|FINAL|ADICIONAL|DEROGATORIA|[ÚU]NICA|PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|ESPECIAL)(?:[\s.:—–-].*)?$/i;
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
  const normalizedLines = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');

  let firstNonEmpty = -1;
  for (let i = 0; i < normalizedLines.length; i += 1) {
    if (normalizedLines[i].trim().length > 0) {
      firstNonEmpty = i;
      break;
    }
  }

  if (firstNonEmpty === -1 || normalizedLines[firstNonEmpty].trim().toUpperCase() !== 'COMUNDOC/1') {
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
            message: 'La URL indicada en la cabecera COMUNDOC/1 no usa http:// o https:// y fue omitida.',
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

function detectSuggestions(
  fileName: string,
  firstLines: string[],
  headerMetadata: ParsedHeaderMetadata
): {
  suggestedTitle: string;
  suggestedCategorySlug?: KnownCategorySlug;
  suggestedDocumentType?: string;
  suggestionReason?: string;
} {
  let suggestedTitle = headerMetadata.title?.trim() || '';
  if (!suggestedTitle) {
    for (const line of firstLines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (PAGE_MARKER_RE.test(trimmed)) continue;
      const mdMatch = trimmed.match(MARKDOWN_HEADING_RE);
      const candidate = (mdMatch ? mdMatch[2] : trimmed).trim();
      if (candidate.length >= 3) {
        suggestedTitle = candidate.slice(0, LIMITS.MAX_HEADING_LENGTH);
        break;
      }
    }
  }
  if (!suggestedTitle) {
    suggestedTitle = cleanFileNameToTitle(fileName) || 'Documento sin título';
  }

  if (
    headerMetadata.categorySlug &&
    (ALLOWED_CATEGORY_SLUGS as readonly string[]).includes(headerMetadata.categorySlug)
  ) {
    return {
      suggestedTitle,
      suggestedCategorySlug: headerMetadata.categorySlug as KnownCategorySlug,
      suggestedDocumentType: headerMetadata.documentType,
      suggestionReason: 'Definido en cabecera COMUNDOC/1',
    };
  }

  const probe = normalizeCategoryDisplayName(
    `${suggestedTitle} ${fileName}`
  ).replace(/_/g, ' ');

  if (/\b(constitucion|decreto|resolucion|codigo|reglamento)\b/.test(probe) || /\bley\s+\d+/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: headerMetadata.documentType || 'Normativa',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }
  if (/\b(congreso|pleno|comite central)\b/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'congresos_y_plenos',
      suggestedDocumentType: headerMetadata.documentType || 'Documento de congreso o pleno',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }
  if (/\b(discurso|intervencion|alocucion|palabras)\b/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'discursos',
      suggestedDocumentType: headerMetadata.documentType || 'Discurso',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }
  if (/\b(transformaciones|lineamientos|modelo economico|conceptualizacion)\b/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'transformaciones_economicas_sociales',
      suggestedDocumentType: headerMetadata.documentType || 'Documento programático',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }
  if (/\b(manual|guia|material de estudio|cartilla|cuaderno)\b/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'materiales_de_estudio',
      suggestedDocumentType: headerMetadata.documentType || 'Material de estudio',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }
  if (/\b(partido|estatutos|militante|pcc)\b/.test(probe)) {
    return {
      suggestedTitle,
      suggestedCategorySlug: 'partido',
      suggestedDocumentType: headerMetadata.documentType || 'Documento del partido',
      suggestionReason: 'Pista en el título o nombre de archivo',
    };
  }

  return {
    suggestedTitle,
    suggestedDocumentType: headerMetadata.documentType,
  };
}

interface RawSectionDraft {
  heading: string;
  paragraphs: string[];
  currentParagraphLines: string[];
  pageReference?: string;
  hierarchyLevel: HierarchyLevel;
  inlineBodyPresent?: boolean;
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

function detectStructuralLine(line: string): {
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

function splitParagraphsByMaxBytes(paragraphs: string[], maxBytes: number): {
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
    if (current.length > 0 && currentBytes + separatorBytes + paraBytes > maxBytes) {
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

export function parseDocumentText(rawText: string, fileName: string): DocumentParseResult {
  const headerResult = parseComundocHeader(rawText);
  const issues: ParserIssue[] = [...headerResult.issues];

  const normalizedContent = normalizeTextForHash(headerResult.bodyText);
  const lines = headerResult.bodyText.split('\n');

  let currentPageRef: string | undefined;
  let maxPageNumber: number | undefined = headerResult.headerMetadata.pageCount;

  const rawDrafts: RawSectionDraft[] = [];
  let activeDraft: RawSectionDraft | null = null;

  const pushActiveDraft = () => {
    if (!activeDraft) return;
    flushCurrentParagraph(activeDraft);
    rawDrafts.push(activeDraft);
    activeDraft = null;
  };

  const firstContentLines = lines.slice(0, 20);
  const suggestions = detectSuggestions(
    fileName,
    firstContentLines,
    headerResult.headerMetadata
  );

  for (let i = 0; i < lines.length; i += 1) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (activeDraft) {
        flushCurrentParagraph(activeDraft);
      }
      continue;
    }

    const pageMatch = trimmed.match(PAGE_MARKER_RE);
    if (pageMatch) {
      const pageNum = Number(pageMatch[1]);
      if (Number.isInteger(pageNum) && pageNum > 0) {
        currentPageRef = `Pág. ${pageNum}`;
        if (!maxPageNumber || pageNum > maxPageNumber) {
          maxPageNumber = pageNum;
        }
        if (activeDraft && !activeDraft.pageReference) {
          activeDraft.pageReference = currentPageRef;
        }
      }
      continue;
    }

    const structural = detectStructuralLine(rawLine);
    if (structural) {
      pushActiveDraft();
      activeDraft = {
        heading: structural.heading,
        paragraphs: [],
        currentParagraphLines: structural.inlineBody ? [structural.inlineBody] : [],
        pageReference: currentPageRef,
        hierarchyLevel: structural.hierarchyLevel,
        inlineBodyPresent: Boolean(structural.inlineBody),
      };
      continue;
    }

    if (!activeDraft) {
      activeDraft = {
        heading: suggestions.suggestedTitle || 'Inicio',
        paragraphs: [],
        currentParagraphLines: [trimmed],
        pageReference: currentPageRef,
        hierarchyLevel: 'paragraph',
      };
    } else {
      activeDraft.currentParagraphLines.push(trimmed);
    }
  }

  pushActiveDraft();

  // Convertir borradores en secciones respetando 60 KB UTF-8 y 180 chars de encabezado
  const sections: ParsedSection[] = [];
  let splitBlockCount = 0;

  for (const draft of rawDrafts) {
    const paragraphs =
      draft.paragraphs.length > 0 ? draft.paragraphs : [draft.heading];
    const fullBody = paragraphs.join('\n\n');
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

    // Dividir bloque grande por párrafos sin truncar
    const split = splitParagraphsByMaxBytes(
      paragraphs,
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

  if (sections.length === 0) {
    issues.push({
      level: 'error',
      code: 'EMPTY_DOCUMENT',
      message: 'El archivo no contiene texto aprovechable tras quitar marcadores y cabeceras.',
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

  if (!headerResult.hasHeader && !suggestions.suggestedCategorySlug) {
    issues.push({
      level: 'warning',
      code: 'CATEGORY_REQUIRED',
      message: 'No se pudo sugerir categoría con certeza; selecciónala manualmente antes de guardar.',
    });
  }

  return {
    hasComundocHeader: headerResult.hasHeader,
    headerMetadata: headerResult.headerMetadata,
    normalizedContent,
    sections,
    pageCount: maxPageNumber,
    totalBytes: utf8ByteLength(normalizedContent),
    issues,
    suggestedTitle: suggestions.suggestedTitle,
    suggestedCategorySlug: suggestions.suggestedCategorySlug,
    suggestedDocumentType: suggestions.suggestedDocumentType,
    suggestionReason: suggestions.suggestionReason,
  };
}

export function buildInitialMetadata(
  parseResult: DocumentParseResult
): EditableDocumentMetadata {
  const h = parseResult.headerMetadata;
  return {
    categorySlug: h.categorySlug || parseResult.suggestedCategorySlug || '',
    title: h.title || parseResult.suggestedTitle || '',
    subtitle: h.subtitle || '',
    summary: h.summary || '',
    author: h.author || '',
    topic: h.topic || '',
    documentCode: h.documentCode || '',
    documentType: h.documentType || parseResult.suggestedDocumentType || '',
    congressOrPlenum: h.congressOrPlenum || '',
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
    tagsText: h.tags ? h.tags.join(', ') : '',
    sortOrderText: '',
    pageCountText: parseResult.pageCount ? String(parseResult.pageCount) : '',
    extractionMethod: 'txt_utf8',
  };
}
