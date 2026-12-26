import {
  LIMITS,
  type DocumentSectionInput,
  type HierarchyLevel,
  type ParsedSection,
  type ParserIssue,
} from '../types/comundoc.ts';
import { utf8ByteLength } from './validation.ts';

// ---------------------------------------------------------------------------
// 1. Limpieza respetuosa de texto (paridad con Android)
// ---------------------------------------------------------------------------

const STANDALONE_PAGE_MARKER_RE = /^\[\s*P[ÁA]G(?:INA|\.)?\s+(\d+)\s*\]$/i;
const INLINE_PAGE_MARKER_RE = /\s*\[\s*P[ÁA]G(?:INA|\.)?\s+(\d+)\s*\]\s*/gi;

const STRUCTURAL_START_RE =
  /^(?:#{1,3}\s+|PRE[ÁA]MBULO\b|T[ÍI]TULO\s+|CAP[ÍI]TULO\s+|SECCI[ÓO]N\s+|ART[ÍI]CULO\s+|DISPOSICI[ÓO]N(?:ES)?\s+|EJE(?:\s+TEM[ÁA]TICO)?\s+(?:N[°ºo.]?\s*)?\d+\b|TRANSFORMACI[ÓO]N\s+(?:N[°ºo.]?\s*)?\d+\b|ANEXO\s+|\d{1,3}\.\d{1,2}\s+|\d{1,3}[.)]\s+|[a-zñ]\)\s+|[-•–—*]\s+)/i;

export interface CleanedLineItem {
  text: string;
  pageNumber?: number;
  precededByPageBreak: boolean;
}

export interface CleanLinesResult {
  lines: CleanedLineItem[];
  maxPageNumber?: number;
  pageMarkersRemoved: number;
  mergedLineBreaks: number;
}

function normalizeHeadingCompare(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[:.\-–—\s]+/g, ' ')
    .trim();
}

/**
 * Elimina encabezados duplicados al inicio de un cuerpo de sección (exactos).
 */
export function stripDuplicatedHeadingFromBody(heading: string, body: string): string {
  const lines = body.split('\n');
  if (lines.length === 0) return body;
  const firstNonEmpty = lines.findIndex((l) => l.trim().length > 0);
  if (firstNonEmpty === -1) return body;

  const hNorm = normalizeHeadingCompare(heading);
  const firstNorm = normalizeHeadingCompare(lines[firstNonEmpty]);
  if (hNorm && firstNorm === hNorm) {
    const rest = lines.slice(firstNonEmpty + 1).join('\n').trim();
    return rest;
  }
  return body.trim();
}

/**
 * Une líneas partidas de forma inequívoca (por corte de página o guion de fin de línea)
 * preservando íntegramente palabras, signos y orden original.
 */
function shouldMergeWithPreviousLine(prev: string, next: string, crossedPageBreak: boolean): {
  merge: boolean;
  dehyphenate: boolean;
} {
  const prevTrim = prev.trim();
  const nextTrim = next.trim();
  if (!prevTrim || !nextTrim) return { merge: false, dehyphenate: false };
  if (STRUCTURAL_START_RE.test(nextTrim)) return { merge: false, dehyphenate: false };
  if (STRUCTURAL_START_RE.test(prevTrim) && prevTrim.length < 95 && !/[a-záéíóúñ,]$/.test(prevTrim)) {
    return { merge: false, dehyphenate: false };
  }

  // Caso 1: guion suave al final de línea seguido de continuación en minúscula (ej. "consti-\ntución")
  if (/[a-záéíóúñü]-$/i.test(prevTrim) && /^[a-záéíóúñü]/.test(nextTrim)) {
    return { merge: true, dehyphenate: true };
  }

  // Caso 2: frase partida inequívoca (especialmente tras [Página N])
  const endsTerminal = /[.!?…:»")]\s*$/.test(prevTrim);
  const startsLowerOrContinuation = /^[a-záéíóúñü,;)]/.test(nextTrim);
  const prevEndsConnector = /(?:,|\bde|\bdel|\bla|\bel|\blos|\blas|\by|\bo|\bque|\bpara|\bcon|\ben|\ba|\bsu|\bsus|\bpor|\bse|\bal|\buna|\bun)\s*$/i.test(
    prevTrim
  );

  if (!endsTerminal && startsLowerOrContinuation) {
    return { merge: true, dehyphenate: false };
  }
  if (crossedPageBreak && !endsTerminal && prevEndsConnector && !/^[A-ZÁÉÍÓÚÑ]{4,}/.test(nextTrim)) {
    return { merge: true, dehyphenate: false };
  }

  return { merge: false, dehyphenate: false };
}

/**
 * Limpia marcadores [Página N] y unifica frases partidas de forma conservadora.
 */
export function cleanDocumentLinesForAndroid(rawBodyText: string): CleanLinesResult {
  const rawLines = rawBodyText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n');

  let currentPage: number | undefined;
  let maxPageNumber: number | undefined;
  let pageMarkersRemoved = 0;
  let mergedLineBreaks = 0;
  let pendingPageBreak = false;

  const cleaned: CleanedLineItem[] = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      // Si acabamos de cruzar un [Página N], aguardar la siguiente línea antes de emitir salto de párrafo
      // para poder reunificar frases partidas entre páginas.
      if (!pendingPageBreak) {
        cleaned.push({ text: '', pageNumber: currentPage, precededByPageBreak: false });
      }
      continue;
    }

    const standalonePage = trimmed.match(STANDALONE_PAGE_MARKER_RE);
    if (standalonePage) {
      const pageNum = Number(standalonePage[1]);
      if (Number.isInteger(pageNum) && pageNum > 0) {
        currentPage = pageNum;
        if (!maxPageNumber || pageNum > maxPageNumber) {
          maxPageNumber = pageNum;
        }
      }
      pageMarkersRemoved += 1;
      pendingPageBreak = true;
      continue;
    }

    // Limpiar marcadores [Página N] inline dentro de una línea si existieran
    let lineText = trimmed;
    let inlineMatches = 0;
    lineText = lineText.replace(INLINE_PAGE_MARKER_RE, (_m, numStr: string) => {
      inlineMatches += 1;
      const pageNum = Number(numStr);
      if (Number.isInteger(pageNum) && pageNum > 0) {
        currentPage = pageNum;
        if (!maxPageNumber || pageNum > maxPageNumber) {
          maxPageNumber = pageNum;
        }
      }
      return ' ';
    });
    if (inlineMatches > 0) {
      pageMarkersRemoved += inlineMatches;
      lineText = lineText.replace(/\s{2,}/g, ' ').trim();
    }
    if (!lineText) {
      pendingPageBreak = true;
      continue;
    }

    // Verificar si debe unirse con la línea anterior no vacía
    let lastIdx = cleaned.length - 1;
    // Si hay una línea vacía justo antes de un [Página N], revisar el párrafo anterior
    if (pendingPageBreak) {
      while (lastIdx >= 0 && cleaned[lastIdx].text === '') {
        lastIdx -= 1;
      }
    }

    if (lastIdx >= 0 && cleaned[lastIdx].text !== '') {
      const decision = shouldMergeWithPreviousLine(
        cleaned[lastIdx].text,
        lineText,
        pendingPageBreak
      );
      if (decision.merge) {
        // Quitar líneas vacías intermedias si era un corte de página dentro de la misma frase
        if (lastIdx < cleaned.length - 1) {
          cleaned.splice(lastIdx + 1);
        }
        cleaned[lastIdx].text = decision.dehyphenate
          ? `${cleaned[lastIdx].text.slice(0, -1)}${lineText}`
          : `${cleaned[lastIdx].text} ${lineText}`;
        mergedLineBreaks += 1;
        pendingPageBreak = false;
        continue;
      }
    }

    // Si cruzamos un corte de página pero NO se unió la frase, preservar separación de párrafo si había vacío previo
    if (pendingPageBreak && cleaned.length > 0 && cleaned[cleaned.length - 1].text !== '') {
      // No insertar línea vacía artificial si la anterior no terminó en punto; solo dejar la nueva línea
      if (/[.!?…:»")]\s*$/.test(cleaned[cleaned.length - 1].text) && STRUCTURAL_START_RE.test(lineText)) {
        cleaned.push({ text: '', pageNumber: currentPage, precededByPageBreak: false });
      }
    }

    cleaned.push({
      text: lineText,
      pageNumber: currentPage,
      precededByPageBreak: pendingPageBreak,
    });
    pendingPageBreak = false;
  }

  return {
    lines: cleaned,
    maxPageNumber,
    pageMarkersRemoved,
    mergedLineBreaks,
  };
}

// ---------------------------------------------------------------------------
// 2. Constitución — Reconstructor y Parser fiel a ConstitutionStructureParser
// ---------------------------------------------------------------------------

const CONST_PREAMBLE_RE = /^(?:#{1,3}\s*)?PRE[ÁA]MBULO\b[:.\s—–-]*$/i;
const CONST_TITLE_RE =
  /^(?:#{1,3}\s*)?(T[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|PRELIMINAR|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO|UND[ÉE]CIMO)(?:[\s.:—–-].*)?)$/i;
const CONST_CHAPTER_RE =
  /^(?:#{1,3}\s*)?(CAP[ÍI]TULO\s+(?:[IVXLCDM]+|\d+|[ÚU]NICO|PRIMERO|SEGUNDO|TERCERO|CUARTO|QUINTO|SEXTO|S[ÉE]PTIMO|OCTAVO|NOVENO|D[ÉE]CIMO)(?:[\s.:—–-].*)?)$/i;
const CONST_SECTION_RE =
  /^(?:#{1,3}\s*)?(SECCI[ÓO]N\s+(?:[IVXLCDM]+|\d+|[ÚU]NICA|PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|S[ÉE]PTIMA|OCTAVA|NOVENA|D[ÉE]CIMA)(?:[\s.:—–-].*)?)$/i;
const CONST_ARTICLE_RE =
  /^(?:#{1,3}\s*)?(ART[ÍI]CULO\s+(\d+(?:\.\d+)?|[ÚU]NICO)\s*[.°º:\-–—]*)(?:\s+(.*))?$/i;
const CONST_DISP_GROUP_RE =
  /^(?:#{1,3}\s*)?(DISPOSICIONES\s+(ESPECIALES|TRANSITORIAS|FINALES|ADICIONALES|DEROGATORIAS)|DISPOSICI[ÓO]N\s+(ESPECIAL|TRANSITORIA|FINAL)(?:\s+[ÚU]NICA|\s+\w+)?)(?:[\s.:—–-].*)?$/i;
const CONST_DISP_ITEM_RE =
  /^(PRIMERA|SEGUNDA|TERCERA|CUARTA|QUINTA|SEXTA|S[ÉE]PTIMA|OCTAVA|NOVENA|D[ÉE]CIMA|UND[ÉE]CIMA|DUOD[ÉE]CIMA|DECIMOTERCERA|[ÚU]NICA)[.:\-–—]\s*(.*)$/i;
const INCISO_RE = /^([a-zñ]\)|\d+[.)]|[ivxlcdm]+\)|[-•–—])\s+(.+)$/i;

export interface ConstitutionInciso {
  marker: string;
  text: string;
}

export interface ConstitutionArticleNode {
  number?: number;
  label: string;
  body: string;
  incisos: ConstitutionInciso[];
  sectionOrderIndex: number;
}

export interface ConstitutionSubsectionNode {
  label: string;
  articles: ConstitutionArticleNode[];
  sectionOrderIndex: number;
}

export interface ConstitutionChapterNode {
  label: string;
  sections: ConstitutionSubsectionNode[];
  articles: ConstitutionArticleNode[];
  sectionOrderIndex: number;
}

export interface ConstitutionTitleNode {
  label: string;
  chapters: ConstitutionChapterNode[];
  articles: ConstitutionArticleNode[];
  sectionOrderIndex: number;
}

export interface ConstitutionDispositionItem {
  group: 'especiales' | 'transitorias' | 'finales';
  label: string;
  body: string;
  sectionOrderIndex: number;
}

export interface ConstitutionStructurePreview {
  hasPreamble: boolean;
  preambleBody: string;
  titles: ConstitutionTitleNode[];
  looseArticles: ConstitutionArticleNode[];
  allArticles: ConstitutionArticleNode[];
  dispositions: {
    especiales: ConstitutionDispositionItem[];
    transitorias: ConstitutionDispositionItem[];
    finales: ConstitutionDispositionItem[];
  };
  stats: {
    titleCount: number;
    chapterCount: number;
    subsectionCount: number;
    articleCount: number;
    incisoCount: number;
    dispositionCount: number;
  };
  anomalies: ParserIssue[];
}

function extractIncisosFromBody(body: string): ConstitutionInciso[] {
  const incisos: ConstitutionInciso[] = [];
  const lines = body.split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    const match = trimmed.match(INCISO_RE);
    if (match) {
      incisos.push({ marker: match[1], text: match[2].trim() });
    }
  }
  return incisos;
}

function classifyDispositionGroup(
  text: string
): 'especiales' | 'transitorias' | 'finales' | null {
  const low = text.toLowerCase();
  if (low.includes('especial')) return 'especiales';
  if (low.includes('transitori')) return 'transitorias';
  if (low.includes('final')) return 'finales';
  return null;
}

/**
 * Reconstruye el árbol completo de la Constitución a partir de las secciones
 * `heading`/`body` ordenadas por `orderIndex` (exactamente lo que consume Android).
 */
export function parseConstitutionFromSections(
  sections: readonly DocumentSectionInput[]
): ConstitutionStructurePreview {
  const ordered = [...sections].sort((a, b) => a.orderIndex - b.orderIndex);

  let hasPreamble = false;
  const preambleParts: string[] = [];
  const titles: ConstitutionTitleNode[] = [];
  const looseArticles: ConstitutionArticleNode[] = [];
  const allArticles: ConstitutionArticleNode[] = [];
  const dispositions: ConstitutionStructurePreview['dispositions'] = {
    especiales: [],
    transitorias: [],
    finales: [],
  };
  const anomalies: ParserIssue[] = [];

  let currentTitle: ConstitutionTitleNode | null = null;
  let currentChapter: ConstitutionChapterNode | null = null;
  let currentSub: ConstitutionSubsectionNode | null = null;
  let currentDispositionGroup: 'especiales' | 'transitorias' | 'finales' | null = null;
  let activeArticle: ConstitutionArticleNode | null = null;
  let activeDispItem: ConstitutionDispositionItem | null = null;

  const flushArticle = () => {
    if (!activeArticle) return;
    activeArticle.body = activeArticle.body.trim();
    activeArticle.incisos = extractIncisosFromBody(activeArticle.body);
    allArticles.push(activeArticle);
    if (currentSub) {
      currentSub.articles.push(activeArticle);
    } else if (currentChapter) {
      currentChapter.articles.push(activeArticle);
    } else if (currentTitle) {
      currentTitle.articles.push(activeArticle);
    } else {
      looseArticles.push(activeArticle);
    }
    activeArticle = null;
  };

  const flushDispItem = () => {
    if (!activeDispItem) return;
    activeDispItem.body = activeDispItem.body.trim();
    dispositions[activeDispItem.group].push(activeDispItem);
    activeDispItem = null;
  };

  const processLine = (rawLine: string, sectionOrderIndex: number, isHeading: boolean) => {
    const line = rawLine.trim();
    if (!line) return;

    if (CONST_PREAMBLE_RE.test(line)) {
      flushArticle();
      flushDispItem();
      hasPreamble = true;
      currentDispositionGroup = null;
      return;
    }

    const dispGroupMatch = line.match(CONST_DISP_GROUP_RE);
    if (dispGroupMatch) {
      flushArticle();
      flushDispItem();
      currentTitle = null;
      currentChapter = null;
      currentSub = null;
      currentDispositionGroup = classifyDispositionGroup(dispGroupMatch[1]) ?? 'finales';
      return;
    }

    const titleMatch = line.match(CONST_TITLE_RE);
    if (titleMatch) {
      flushArticle();
      flushDispItem();
      currentDispositionGroup = null;
      currentTitle = {
        label: titleMatch[1].trim(),
        chapters: [],
        articles: [],
        sectionOrderIndex,
      };
      titles.push(currentTitle);
      currentChapter = null;
      currentSub = null;
      return;
    }

    const chapterMatch = line.match(CONST_CHAPTER_RE);
    if (chapterMatch) {
      flushArticle();
      flushDispItem();
      currentDispositionGroup = null;
      if (!currentTitle) {
        currentTitle = {
          label: 'Título sin encabezado explícito',
          chapters: [],
          articles: [],
          sectionOrderIndex,
        };
        titles.push(currentTitle);
      }
      currentChapter = {
        label: chapterMatch[1].trim(),
        sections: [],
        articles: [],
        sectionOrderIndex,
      };
      currentTitle.chapters.push(currentChapter);
      currentSub = null;
      return;
    }

    const subMatch = line.match(CONST_SECTION_RE);
    if (subMatch) {
      flushArticle();
      flushDispItem();
      currentDispositionGroup = null;
      if (!currentChapter) {
        if (!currentTitle) {
          currentTitle = {
            label: 'Título sin encabezado explícito',
            chapters: [],
            articles: [],
            sectionOrderIndex,
          };
          titles.push(currentTitle);
        }
        currentChapter = {
          label: 'Capítulo general',
          sections: [],
          articles: [],
          sectionOrderIndex,
        };
        currentTitle.chapters.push(currentChapter);
      }
      currentSub = {
        label: subMatch[1].trim(),
        articles: [],
        sectionOrderIndex,
      };
      currentChapter.sections.push(currentSub);
      return;
    }

    const artMatch = line.match(CONST_ARTICLE_RE);
    if (artMatch) {
      flushArticle();
      flushDispItem();
      currentDispositionGroup = null;
      const numVal = Number.parseInt(artMatch[2], 10);
      activeArticle = {
        number: Number.isFinite(numVal) ? numVal : undefined,
        label: artMatch[1].replace(/[:\-–—]+$/, '').trim(),
        body: (artMatch[3] || '').trim(),
        incisos: [],
        sectionOrderIndex,
      };
      return;
    }

    if (currentDispositionGroup) {
      const dispItemMatch = line.match(CONST_DISP_ITEM_RE);
      if (dispItemMatch) {
        flushDispItem();
        activeDispItem = {
          group: currentDispositionGroup,
          label: dispItemMatch[1].trim(),
          body: (dispItemMatch[2] || '').trim(),
          sectionOrderIndex,
        };
        return;
      }
      if (!activeDispItem && !isHeading) {
        activeDispItem = {
          group: currentDispositionGroup,
          label: 'Disposición',
          body: line,
          sectionOrderIndex,
        };
      } else if (activeDispItem && !isHeading) {
        activeDispItem.body = activeDispItem.body
          ? `${activeDispItem.body}\n${line}`
          : line;
      }
      return;
    }

    if (activeArticle) {
      if (!isHeading) {
        activeArticle.body = activeArticle.body ? `${activeArticle.body}\n${line}` : line;
      }
      return;
    }

    if (hasPreamble && titles.length === 0 && !isHeading) {
      preambleParts.push(line);
    }
  };

  for (const sec of ordered) {
    // Detectar duplicación exacta de heading dentro de un cuerpo con contenido real
    const bodyLines = sec.body.split('\n');
    const nonEmptyBodyLines = bodyLines.filter((l) => l.trim().length > 0);
    const firstNonEmpty = nonEmptyBodyLines[0];
    if (
      nonEmptyBodyLines.length > 1 &&
      firstNonEmpty &&
      normalizeHeadingCompare(firstNonEmpty) === normalizeHeadingCompare(sec.heading)
    ) {
      anomalies.push({
        level: 'warning',
        code: 'DUPLICATED_HEADING_IN_BODY',
        sectionIndex: sec.orderIndex + 1,
        message: `La sección ${sec.orderIndex + 1} ("${sec.heading.slice(0, 50)}") repite su encabezado en la primera línea del cuerpo.`,
      });
    }

    processLine(sec.heading, sec.orderIndex, true);
    for (const line of bodyLines) {
      // Omitir si exactamente repite el heading ya procesado
      if (
        line.trim() &&
        normalizeHeadingCompare(line) === normalizeHeadingCompare(sec.heading)
      ) {
        continue;
      }
      processLine(line, sec.orderIndex, false);
    }
  }

  flushArticle();
  flushDispItem();

  // Auditoría de artículos (duplicados y saltos sin inventar artículos)
  const seenNumbers = new Map<number, number>();
  const numberedArticles: number[] = [];
  for (const art of allArticles) {
    if (typeof art.number === 'number') {
      numberedArticles.push(art.number);
      seenNumbers.set(art.number, (seenNumbers.get(art.number) ?? 0) + 1);
    }
  }

  const duplicates = Array.from(seenNumbers.entries())
    .filter(([, count]) => count > 1)
    .map(([num]) => num);
  if (duplicates.length > 0) {
    anomalies.push({
      level: 'warning',
      code: 'CONSTITUTION_DUPLICATE_ARTICLES',
      message: `Artículos con numeración repetida detectados: ${duplicates.slice(0, 10).join(', ')}.`,
    });
  }

  const gaps: string[] = [];
  for (let i = 1; i < numberedArticles.length; i += 1) {
    const prev = numberedArticles[i - 1];
    const curr = numberedArticles[i];
    if (curr > prev + 1) {
      gaps.push(curr - prev === 2 ? `Art. ${prev + 1}` : `Arts. ${prev + 1}–${curr - 1}`);
    } else if (curr < prev) {
      anomalies.push({
        level: 'warning',
        code: 'CONSTITUTION_OUT_OF_ORDER_ARTICLE',
        message: `Secuencia de artículos fuera de orden: Artículo ${curr} aparece después de Artículo ${prev}.`,
      });
    }
  }
  if (gaps.length > 0) {
    anomalies.push({
      level: 'warning',
      code: 'CONSTITUTION_ARTICLE_GAPS',
      message: `Saltos en la numeración de artículos (no se autocompletan): ${gaps.slice(0, 8).join(', ')}${gaps.length > 8 ? '…' : ''}.`,
    });
  }

  if (!hasPreamble) {
    anomalies.push({
      level: 'warning',
      code: 'CONSTITUTION_MISSING_PREAMBLE',
      message: 'No se detectó sección de Preámbulo en el documento constitucional.',
    });
  }
  if (titles.length === 0) {
    anomalies.push({
      level: 'warning',
      code: 'CONSTITUTION_MISSING_TITLES',
      message: 'No se detectaron Títulos (TÍTULO I, TÍTULO II...) en el texto constitucional.',
    });
  }
  if (allArticles.length === 0) {
    anomalies.push({
      level: 'warning',
      code: 'CONSTITUTION_NO_ARTICLES',
      message: 'No se detectaron artículos constitucionales (ARTÍCULO N.).',
    });
  }

  let chapterCount = 0;
  let subsectionCount = 0;
  for (const t of titles) {
    chapterCount += t.chapters.length;
    for (const c of t.chapters) {
      subsectionCount += c.sections.length;
    }
  }
  const incisoCount = allArticles.reduce((sum, a) => sum + a.incisos.length, 0);
  const dispositionCount =
    dispositions.especiales.length +
    dispositions.transitorias.length +
    dispositions.finales.length;

  return {
    hasPreamble,
    preambleBody: preambleParts.join('\n\n'),
    titles,
    looseArticles,
    allArticles,
    dispositions,
    stats: {
      titleCount: titles.length,
      chapterCount,
      subsectionCount,
      articleCount: allArticles.length,
      incisoCount,
      dispositionCount,
    },
    anomalies,
  };
}

// ---------------------------------------------------------------------------
// 3. Transformaciones (23 Ejes) — Reconstructor y Parser fiel a TransformationAxesParser
// ---------------------------------------------------------------------------

// Reconoce "Eje temático N", "Eje N" (incluido Eje 5), con separadores opcionales
const AXIS_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:EJE(?:\s+TEM[ÁA]TICO)?)\s+(?:N[°ºo.]?\s*)?(\d{1,2})\s*(?:[:.\-–—]\s*(.*))?$/i;

const TRANSFORMATION_HEADING_RE =
  /^(?:#{1,3}\s*)?(?:TRANSFORMACI[ÓO]N)\s+(?:N[°ºo.]?\s*)?(\d{1,3})\s*(?:[:.\-–—]\s*(.*))?$/i;

const NUMBERED_TRANSFORMATION_RE = /^(\d{1,3})\.\s+(.+)$/;

const SUBGROUP_HASH_RE = /^#\s*(.+)$/;
const SUBGROUP_DECIMAL_RE = /^(\d{1,2}\.\d{1,2})\s*(?:[:.\-–—]\s*)?(.+)$/;
const LETTER_INCISO_RE = /^([a-zñ]\)|[a-zñ]\.)\s+(.+)$/i;
const BULLET_ITEM_RE = /^([-•–—*])\s+(.+)$/;

export interface TransformationItemNode {
  number?: number;
  rawPrefix: string;
  text: string;
  subgroup?: string;
  incisos: Array<{ marker: string; text: string }>;
  bullets: string[];
  sectionOrderIndex: number;
}

export interface TransformationSubgroupNode {
  code?: string;
  title: string;
  itemsCount: number;
}

export interface TransformationAxisNode {
  number: number;
  title: string;
  rawHeading: string;
  sectionOrderIndex: number;
  subgroups: TransformationSubgroupNode[];
  transformations: TransformationItemNode[];
}

export interface TransformationAxesPreview {
  axes: TransformationAxisNode[];
  stats: {
    detectedAxesCount: number;
    expectedAxesCount: 23;
    missingAxisNumbers: number[];
    duplicateAxisNumbers: number[];
    totalTransformations: number;
    totalSubgroups: number;
    totalIncisos: number;
    totalBullets: number;
  };
  anomalies: ParserIssue[];
}

/**
 * Parsea el documento maestro de Transformaciones a partir de las secciones
 * `heading`/`body` ordenadas por `orderIndex` (paridad exacta con TransformationAxesParser Android).
 */
export function parseTransformationAxesFromSections(
  sections: readonly DocumentSectionInput[]
): TransformationAxesPreview {
  const ordered = [...sections].sort((a, b) => a.orderIndex - b.orderIndex);
  const axes: TransformationAxisNode[] = [];
  const anomalies: ParserIssue[] = [];

  let currentAxis: TransformationAxisNode | null = null;
  let currentSubgroupLabel: string | undefined;
  let currentTransformation: TransformationItemNode | null = null;

  const flushTransformation = () => {
    if (!currentTransformation || !currentAxis) {
      currentTransformation = null;
      return;
    }
    currentTransformation.text = currentTransformation.text.trim();
    currentAxis.transformations.push(currentTransformation);
    if (currentTransformation.subgroup) {
      const sg = currentAxis.subgroups.find(
        (s) => s.title === currentTransformation!.subgroup
      );
      if (sg) sg.itemsCount += 1;
    }
    currentTransformation = null;
  };

  const processLine = (rawLine: string, sectionOrderIndex: number, isHeading: boolean) => {
    const line = rawLine.trim();
    if (!line) return;

    // 1. Eje temático N o Eje N (incluido Eje 5)
    const axisMatch = line.match(AXIS_HEADING_RE);
    if (axisMatch) {
      const axisNum = Number.parseInt(axisMatch[1], 10);
      if (Number.isFinite(axisNum) && axisNum >= 1 && axisNum <= 30) {
        flushTransformation();
        currentSubgroupLabel = undefined;
        const axisTitle = (axisMatch[2] || '').trim();
        currentAxis = {
          number: axisNum,
          title: axisTitle || `Eje ${axisNum}`,
          rawHeading: line.replace(/^#{1,3}\s*/, '').trim(),
          sectionOrderIndex,
          subgroups: [],
          transformations: [],
        };
        axes.push(currentAxis);
        return;
      }
    }

    if (!currentAxis) {
      return;
    }

    // 2. Subgrupo tipo "# Título" (sin confundir con "## Eje" ya capturado arriba)
    const hashSubMatch = !isHeading ? line.match(SUBGROUP_HASH_RE) : null;
    if (hashSubMatch && !line.startsWith('##')) {
      flushTransformation();
      const sgTitle = hashSubMatch[1].trim();
      currentSubgroupLabel = sgTitle;
      currentAxis.subgroups.push({ code: '#', title: sgTitle, itemsCount: 0 });
      return;
    }

    // 3. Subgrupo decimal tipo "11.1 Fortalecimiento..."
    const decSubMatch = line.match(SUBGROUP_DECIMAL_RE);
    if (decSubMatch) {
      flushTransformation();
      const code = decSubMatch[1].trim();
      const title = decSubMatch[2].trim();
      const fullLabel = `${code} ${title}`;
      currentSubgroupLabel = fullLabel;
      currentAxis.subgroups.push({ code, title: fullLabel, itemsCount: 0 });
      return;
    }

    // 4. Transformación explícita: "Transformación N"
    const explicitTransMatch = line.match(TRANSFORMATION_HEADING_RE);
    if (explicitTransMatch) {
      flushTransformation();
      const num = Number.parseInt(explicitTransMatch[1], 10);
      const rest = (explicitTransMatch[2] || '').trim();
      currentTransformation = {
        number: Number.isFinite(num) ? num : undefined,
        rawPrefix: `Transformación ${explicitTransMatch[1]}`,
        text: rest,
        subgroup: currentSubgroupLabel,
        incisos: [],
        bullets: [],
        sectionOrderIndex,
      };
      return;
    }

    // 5. Transformación numerada: "N. Texto..."
    const numTransMatch = !isHeading ? line.match(NUMBERED_TRANSFORMATION_RE) : null;
    if (numTransMatch) {
      flushTransformation();
      const num = Number.parseInt(numTransMatch[1], 10);
      currentTransformation = {
        number: Number.isFinite(num) ? num : undefined,
        rawPrefix: `${numTransMatch[1]}.`,
        text: numTransMatch[2].trim(),
        subgroup: currentSubgroupLabel,
        incisos: [],
        bullets: [],
        sectionOrderIndex,
      };
      return;
    }

    // 6. Inciso por letra: "a) ..." o "a. ..."
    const letterMatch = !isHeading ? line.match(LETTER_INCISO_RE) : null;
    if (letterMatch && currentTransformation) {
      currentTransformation.incisos.push({
        marker: letterMatch[1],
        text: letterMatch[2].trim(),
      });
      return;
    }

    // 7. Viñeta: "- ...", "• ...", "– ..."
    const bulletMatch = !isHeading ? line.match(BULLET_ITEM_RE) : null;
    if (bulletMatch && currentTransformation) {
      currentTransformation.bullets.push(bulletMatch[2].trim());
      return;
    }

    // 8. Continuación de texto de la transformación activa (o subtítulo del eje si aún no hay transformaciones)
    if (!isHeading) {
      if (currentTransformation) {
        currentTransformation.text = currentTransformation.text
          ? `${currentTransformation.text}\n${line}`
          : line;
      } else if (
        currentAxis.title === `Eje ${currentAxis.number}` &&
        line.length <= 160
      ) {
        currentAxis.title = line;
      }
    }
  };

  for (const sec of ordered) {
    const bodyLines = sec.body.split('\n');
    const nonEmptyBodyLines = bodyLines.filter((l) => l.trim().length > 0);
    const firstNonEmpty = nonEmptyBodyLines[0];
    if (
      nonEmptyBodyLines.length > 1 &&
      firstNonEmpty &&
      normalizeHeadingCompare(firstNonEmpty) === normalizeHeadingCompare(sec.heading)
    ) {
      anomalies.push({
        level: 'warning',
        code: 'DUPLICATED_HEADING_IN_BODY',
        sectionIndex: sec.orderIndex + 1,
        message: `La sección ${sec.orderIndex + 1} ("${sec.heading.slice(0, 50)}") duplica el encabezado dentro del cuerpo.`,
      });
    }

    processLine(sec.heading, sec.orderIndex, true);
    for (const line of bodyLines) {
      if (
        line.trim() &&
        normalizeHeadingCompare(line) === normalizeHeadingCompare(sec.heading)
      ) {
        continue;
      }
      processLine(line, sec.orderIndex, false);
    }
  }

  flushTransformation();

  // Conteos reales y auditoría frente a los 23 ejes esperados (sin inventar ejes faltantes)
  const countsByNumber = new Map<number, number>();
  for (const axis of axes) {
    countsByNumber.set(axis.number, (countsByNumber.get(axis.number) ?? 0) + 1);
  }

  const missingAxisNumbers: number[] = [];
  for (let n = 1; n <= 23; n += 1) {
    if (!countsByNumber.has(n)) {
      missingAxisNumbers.push(n);
    }
  }

  const duplicateAxisNumbers = Array.from(countsByNumber.entries())
    .filter(([, c]) => c > 1)
    .map(([num]) => num)
    .sort((a, b) => a - b);

  if (missingAxisNumbers.length > 0) {
    anomalies.push({
      level: 'warning',
      code: 'TRANSFORMACIONES_MISSING_AXES',
      message: `Se detectaron ${axes.length} eje(s) de 23 esperados. Faltan los ejes: ${missingAxisNumbers.join(', ')} (no se inventan ejes faltantes).`,
    });
  }
  if (duplicateAxisNumbers.length > 0) {
    anomalies.push({
      level: 'warning',
      code: 'TRANSFORMACIONES_DUPLICATE_AXES',
      message: `Ejes con numeración duplicada: ${duplicateAxisNumbers.join(', ')}.`,
    });
  }

  const emptyAxes = axes.filter((a) => a.transformations.length === 0).map((a) => a.number);
  if (emptyAxes.length > 0) {
    anomalies.push({
      level: 'warning',
      code: 'TRANSFORMACIONES_EMPTY_AXES',
      message: `Los siguientes ejes no contienen transformaciones detectadas: ${emptyAxes.join(', ')}.`,
    });
  }

  let totalTransformations = 0;
  let totalSubgroups = 0;
  let totalIncisos = 0;
  let totalBullets = 0;
  for (const axis of axes) {
    totalTransformations += axis.transformations.length;
    totalSubgroups += axis.subgroups.length;
    for (const tr of axis.transformations) {
      totalIncisos += tr.incisos.length;
      totalBullets += tr.bullets.length;
    }
  }

  return {
    axes,
    stats: {
      detectedAxesCount: axes.length,
      expectedAxesCount: 23,
      missingAxisNumbers,
      duplicateAxisNumbers,
      totalTransformations,
      totalSubgroups,
      totalIncisos,
      totalBullets,
    },
    anomalies,
  };
}

// ---------------------------------------------------------------------------
// 4. Constructores de secciones Convex (respetando 250 secciones y 60 KB/sección)
// ---------------------------------------------------------------------------

interface DraftBlock {
  heading: string;
  bodyLines: string[];
  pageReference?: string;
  hierarchyLevel: HierarchyLevel;
}

function isEmptyDuplicateBlockHeading(
  active: DraftBlock | null,
  nextHeading: string
): boolean {
  if (!active) return false;
  if (active.bodyLines.some((l) => l.trim().length > 0)) return false;
  return (
    normalizeHeadingCompare(active.heading) ===
    normalizeHeadingCompare(nextHeading)
  );
}

function finalizeBlocksToParsedSections(
  blocks: DraftBlock[],
  issues: ParserIssue[]
): ParsedSection[] {
  const sections: ParsedSection[] = [];
  let splitBlockCount = 0;

  for (const block of blocks) {
    const cleanHeading = block.heading.trim();
    const rawBody = block.bodyLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    const dedupBody = stripDuplicatedHeadingFromBody(cleanHeading, rawBody);
    const fullBody = dedupBody || cleanHeading;
    const fullBodyBytes = utf8ByteLength(fullBody);

    if (cleanHeading.length > LIMITS.MAX_HEADING_LENGTH) {
      issues.push({
        level: 'error',
        code: 'HEADING_TOO_LONG',
        sectionIndex: sections.length + 1,
        message: `El encabezado de la sección ${sections.length + 1} tiene ${cleanHeading.length} caracteres y supera el límite de ${LIMITS.MAX_HEADING_LENGTH}. No se truncó: "${cleanHeading.slice(0, 72)}…"`,
      });
    }

    if (fullBodyBytes <= LIMITS.MAX_SECTION_BODY_BYTES) {
      sections.push({
        orderIndex: sections.length,
        heading: cleanHeading,
        body: fullBody,
        pageReference: block.pageReference,
        hierarchyLevel: block.hierarchyLevel,
        bodyBytes: fullBodyBytes,
        headingLength: cleanHeading.length,
      });
      continue;
    }

    // Dividir bloque grande por párrafos respetando 60 KB sin truncar
    const paragraphs = fullBody.split(/\n{2,}/).filter((p) => p.trim().length > 0);
    const chunks: string[] = [];
    let current: string[] = [];
    let currentBytes = 0;
    let oversizedParaBytes: number | undefined;

    for (const para of paragraphs) {
      const pBytes = utf8ByteLength(para);
      if (pBytes > LIMITS.MAX_SECTION_BODY_BYTES) {
        oversizedParaBytes = pBytes;
        break;
      }
      const sep = current.length > 0 ? 2 : 0;
      if (current.length > 0 && currentBytes + sep + pBytes > LIMITS.MAX_SECTION_BODY_BYTES) {
        chunks.push(current.join('\n\n'));
        current = [para];
        currentBytes = pBytes;
      } else {
        current.push(para);
        currentBytes += sep + pBytes;
      }
    }
    if (current.length > 0) chunks.push(current.join('\n\n'));

    if (oversizedParaBytes) {
      issues.push({
        level: 'error',
        code: 'SINGLE_PARAGRAPH_EXCEEDS_LIMIT',
        sectionIndex: sections.length + 1,
        message: `Un único párrafo en "${cleanHeading.slice(0, 60)}" ocupa ${Math.ceil(oversizedParaBytes / 1024)} KB UTF-8 y supera el límite de 60 KB por sección. Agrega líneas en blanco para dividirlo sin truncar.`,
      });
      sections.push({
        orderIndex: sections.length,
        heading: cleanHeading,
        body: fullBody,
        pageReference: block.pageReference,
        hierarchyLevel: block.hierarchyLevel,
        bodyBytes: fullBodyBytes,
        headingLength: cleanHeading.length,
      });
      continue;
    }

    splitBlockCount += 1;
    for (let i = 0; i < chunks.length; i += 1) {
      const partLabel = `Parte ${i + 1}/${chunks.length}`;
      const partHeading = `${cleanHeading} (${partLabel})`;
      if (partHeading.length > LIMITS.MAX_HEADING_LENGTH) {
        issues.push({
          level: 'error',
          code: 'SPLIT_HEADING_TOO_LONG',
          sectionIndex: sections.length + 1,
          message: `Al dividir "${cleanHeading.slice(0, 60)}" en ${partLabel}, el encabezado alcanza ${partHeading.length} caracteres (máximo ${LIMITS.MAX_HEADING_LENGTH}).`,
        });
      }
      const bodyPart = chunks[i];
      sections.push({
        orderIndex: sections.length,
        heading: partHeading,
        body: bodyPart,
        pageReference: block.pageReference,
        hierarchyLevel: block.hierarchyLevel,
        bodyBytes: utf8ByteLength(bodyPart),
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

/**
 * Construye secciones optimizadas para Constitución.
 * Si el texto tiene >240 unidades finas (típico en Constituciones completas), agrupa
 * artículos dentro de su Capítulo/Sección/Título para mantenerse por debajo del tope
 * duro de 250 secciones de Convex, conservando cada "ARTÍCULO N." intacto para Android.
 */
export function buildConstitutionSections(
  cleanedLines: readonly CleanedLineItem[],
  fallbackTitle: string,
  issues: ParserIssue[]
): ParsedSection[] {
  // Contar cuántas líneas estructurales finas existen
  let fineUnitCount = 0;
  for (const item of cleanedLines) {
    const t = item.text.trim();
    if (!t) continue;
    if (
      CONST_PREAMBLE_RE.test(t) ||
      CONST_TITLE_RE.test(t) ||
      CONST_CHAPTER_RE.test(t) ||
      CONST_SECTION_RE.test(t) ||
      CONST_ARTICLE_RE.test(t) ||
      CONST_DISP_GROUP_RE.test(t)
    ) {
      fineUnitCount += 1;
    }
  }

  const groupArticlesUnderContainers = fineUnitCount > LIMITS.MAX_SECTIONS_PER_VERSION;
  const blocks: DraftBlock[] = [];
  let active: DraftBlock | null = null;

  const pushActive = () => {
    if (!active) return;
    blocks.push(active);
    active = null;
  };

  for (let i = 0; i < cleanedLines.length; i += 1) {
    const item = cleanedLines[i];
    const t = item.text.trim();
    const pageRef = item.pageNumber ? `Pág. ${item.pageNumber}` : undefined;

    if (!t) {
      if (active && active.bodyLines.length > 0 && active.bodyLines[active.bodyLines.length - 1] !== '') {
        active.bodyLines.push('');
      }
      continue;
    }

    if (CONST_PREAMBLE_RE.test(t)) {
      if (isEmptyDuplicateBlockHeading(active, 'PREÁMBULO')) {
        continue;
      }
      pushActive();
      active = {
        heading: 'PREÁMBULO',
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
      continue;
    }

    const dispMatch = t.match(CONST_DISP_GROUP_RE);
    if (dispMatch) {
      const heading = dispMatch[0].replace(/^#{1,3}\s*/, '').trim();
      if (isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      active = {
        heading,
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
      continue;
    }

    const titleMatch = t.match(CONST_TITLE_RE);
    if (titleMatch) {
      let heading = titleMatch[1].trim();
      if (isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      // Si la línea siguiente es un subtítulo temático corto en mayúsculas sin ser otro encabezado, unirlo al título
      const next = cleanedLines[i + 1]?.text.trim();
      if (
        next &&
        next.length <= 90 &&
        !CONST_TITLE_RE.test(next) &&
        !CONST_CHAPTER_RE.test(next) &&
        !CONST_SECTION_RE.test(next) &&
        !CONST_ARTICLE_RE.test(next) &&
        !CONST_DISP_GROUP_RE.test(next) &&
        !/[.!?]$/.test(next) &&
        heading.length + next.length + 3 <= LIMITS.MAX_HEADING_LENGTH &&
        next === next.toUpperCase() &&
        /[A-ZÁÉÍÓÚÑ]/.test(next)
      ) {
        heading = `${heading} — ${next}`;
        i += 1;
      }
      active = {
        heading,
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'title',
      };
      continue;
    }

    const chapMatch = t.match(CONST_CHAPTER_RE);
    if (chapMatch) {
      let heading = chapMatch[1].trim();
      if (isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      const next = cleanedLines[i + 1]?.text.trim();
      if (
        next &&
        next.length <= 90 &&
        !CONST_CHAPTER_RE.test(next) &&
        !CONST_SECTION_RE.test(next) &&
        !CONST_ARTICLE_RE.test(next) &&
        !CONST_DISP_GROUP_RE.test(next) &&
        !/[.!?]$/.test(next) &&
        heading.length + next.length + 3 <= LIMITS.MAX_HEADING_LENGTH &&
        next === next.toUpperCase() &&
        /[A-ZÁÉÍÓÚÑ]/.test(next)
      ) {
        heading = `${heading} — ${next}`;
        i += 1;
      }
      active = {
        heading,
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'chapter',
      };
      continue;
    }

    const secMatch = t.match(CONST_SECTION_RE);
    if (secMatch) {
      const heading = secMatch[1].trim();
      if (isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      active = {
        heading,
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
      continue;
    }

    const artMatch = t.match(CONST_ARTICLE_RE);
    if (artMatch && !groupArticlesUnderContainers) {
      const heading = artMatch[1].trim();
      const inlineBody = artMatch[3]?.trim() || '';
      if (!inlineBody && isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      active = {
        heading,
        bodyLines: inlineBody ? [inlineBody] : [],
        pageReference: pageRef,
        hierarchyLevel: 'article',
      };
      continue;
    }

    if (!active) {
      active = {
        heading: fallbackTitle || 'Constitución',
        bodyLines: [t],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
    } else {
      if (artMatch && active.bodyLines.length > 0 && active.bodyLines[active.bodyLines.length - 1] !== '') {
        active.bodyLines.push('');
      }
      active.bodyLines.push(t);
      if (!active.pageReference && pageRef) {
        active.pageReference = pageRef;
      }
    }
  }

  pushActive();
  return finalizeBlocksToParsedSections(blocks, issues);
}

/**
 * Construye secciones optimizadas para el documento maestro de Transformaciones (23 ejes).
 * Preserva headings "Eje temático N ..." / "Eje N ..." y "Transformación N ..." reconocibles por Android
 * sin duplicar encabezados ni dividir en 23 documentos.
 */
export function buildTransformationSections(
  cleanedLines: readonly CleanedLineItem[],
  fallbackTitle: string,
  issues: ParserIssue[]
): ParsedSection[] {
  // Contar ejes + transformaciones para decidir si cada transformación va como subsección o agrupada por Eje
  let axisCount = 0;
  let explicitTransformCount = 0;
  for (const item of cleanedLines) {
    const t = item.text.trim();
    if (AXIS_HEADING_RE.test(t)) axisCount += 1;
    else if (TRANSFORMATION_HEADING_RE.test(t)) explicitTransformCount += 1;
  }

  const splitByTransformation =
    explicitTransformCount > 0 && axisCount + explicitTransformCount <= 220;

  const blocks: DraftBlock[] = [];
  let active: DraftBlock | null = null;

  const pushActive = () => {
    if (!active) return;
    blocks.push(active);
    active = null;
  };

  for (let i = 0; i < cleanedLines.length; i += 1) {
    const item = cleanedLines[i];
    const t = item.text.trim();
    const pageRef = item.pageNumber ? `Pág. ${item.pageNumber}` : undefined;

    if (!t) {
      if (active && active.bodyLines.length > 0 && active.bodyLines[active.bodyLines.length - 1] !== '') {
        active.bodyLines.push('');
      }
      continue;
    }

    const axisMatch = t.match(AXIS_HEADING_RE);
    if (axisMatch) {
      let heading = t.replace(/^#{1,3}\s*/, '').trim();
      if (isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      // Si el encabezado es solo "Eje temático 5" y la línea siguiente es el título del eje, integrarlo sin duplicarlo en el cuerpo
      const hasInlineTitle = Boolean(axisMatch[2]?.trim());
      const next = cleanedLines[i + 1]?.text.trim();
      if (
        !hasInlineTitle &&
        next &&
        !TRANSFORMATION_HEADING_RE.test(next) &&
        !NUMBERED_TRANSFORMATION_RE.test(next) &&
        !SUBGROUP_HASH_RE.test(next) &&
        !SUBGROUP_DECIMAL_RE.test(next) &&
        !AXIS_HEADING_RE.test(next) &&
        next.length <= 120 &&
        heading.length + next.length + 2 <= LIMITS.MAX_HEADING_LENGTH
      ) {
        heading = `${heading}: ${next}`;
        i += 1;
      }
      active = {
        heading,
        bodyLines: [],
        pageReference: pageRef,
        hierarchyLevel: 'title',
      };
      continue;
    }

    const transMatch = t.match(TRANSFORMATION_HEADING_RE);
    if (transMatch && splitByTransformation) {
      const heading = `Transformación ${transMatch[1]}`;
      const rest = (transMatch[2] || '').trim();
      if (!rest && isEmptyDuplicateBlockHeading(active, heading)) {
        continue;
      }
      pushActive();
      active = {
        heading,
        bodyLines: rest ? [rest] : [],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
      continue;
    }

    if (!active) {
      active = {
        heading: fallbackTitle || 'Introducción',
        bodyLines: [t],
        pageReference: pageRef,
        hierarchyLevel: 'section',
      };
    } else {
      if (
        (transMatch ||
          NUMBERED_TRANSFORMATION_RE.test(t) ||
          SUBGROUP_HASH_RE.test(t) ||
          SUBGROUP_DECIMAL_RE.test(t)) &&
        active.bodyLines.length > 0 &&
        active.bodyLines[active.bodyLines.length - 1] !== ''
      ) {
        active.bodyLines.push('');
      }
      active.bodyLines.push(t);
      if (!active.pageReference && pageRef) {
        active.pageReference = pageRef;
      }
    }
  }

  pushActive();
  return finalizeBlocksToParsedSections(blocks, issues);
}
