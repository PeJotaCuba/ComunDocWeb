import {
  ALLOWED_CATEGORY_SLUGS,
  type AuthorPortraitSummary,
  type AuthorSpeakerId,
  type EditableDocumentMetadata,
  type KnownCategorySlug,
  type LegislationStatus,
  type ParsedHeaderMetadata,
} from '../types/comundoc.ts';

export const LEGISLATION_SUBTYPES = [
  'Constitución',
  'Ley',
  'Decreto-Ley',
  'Decreto',
  'Resolución',
] as const;

export type LegislationSubtype = (typeof LEGISLATION_SUBTYPES)[number];

export const CONGRESS_PRESETS = [
  'I Congreso',
  'II Congreso',
  'III Congreso',
  'IV Congreso',
  'V Congreso',
  'VI Congreso',
  'VII Congreso',
  'VIII Congreso',
] as const;

export type CongressPreset = (typeof CONGRESS_PRESETS)[number];

export interface CanonicalSpeakerDefinition {
  speakerId: AuthorSpeakerId;
  displayName: string;
  tag: string;
}

export const CANONICAL_SPEAKERS: readonly CanonicalSpeakerDefinition[] = [
  {
    speakerId: 'fidel-castro-ruz',
    displayName: 'Fidel Castro Ruz',
    tag: 'orador:fidel-castro-ruz',
  },
  {
    speakerId: 'raul-castro-ruz',
    displayName: 'Raúl Castro Ruz',
    tag: 'orador:raul-castro-ruz',
  },
  {
    speakerId: 'miguel-diaz-canel-bermudez',
    displayName: 'Miguel Díaz-Canel Bermúdez',
    tag: 'orador:miguel-diaz-canel-bermudez',
  },
] as const;

export const CONSTITUTION_CANONICAL_TAG = 'tipo:constitucion';
export const TRANSFORMACIONES_CANONICAL_TAGS = [
  '23-ejes',
  '176-medidas',
  'transformaciones',
] as const;

export type StructuralProfile = 'constitution' | 'transformations' | 'generic';
export type ClassificationConfidence = 'unambiguous' | 'ambiguous' | 'none';

export interface EditorialClassificationResult {
  confidence: ClassificationConfidence;
  suggestedCategorySlug?: KnownCategorySlug;
  suggestedDocumentType?: string;
  suggestedAuthor?: string;
  suggestedSpeakerId?: AuthorSpeakerId;
  suggestedCongressOrPlenum?: string;
  suggestedTags: string[];
  structuralProfile: StructuralProfile;
  reason?: string;
  ambiguityWarning?: string;
  isConstitutionCandidate: boolean;
  isConstitutionReformLaw: boolean;
}

export interface MobileDestinationSummary {
  categoryLabel: string;
  primarySlot: string;
  detailLine: string;
  isConstitutionFeaturedCard: boolean;
  isTransformationsMaster: boolean;
  speakerId?: AuthorSpeakerId;
  hasSpeakerPortrait?: boolean;
  warnings: string[];
}

const CATEGORY_LABELS: Record<KnownCategorySlug, string> = {
  partido: 'Partido',
  congresos_y_plenos: 'Congresos y Plenos',
  discursos: 'Discursos',
  legislacion: 'Legislación',
  transformaciones_economicas_sociales: 'Transformaciones Económicas y Sociales',
  materiales_de_estudio: 'Materiales de Estudio',
};

export function normalizeEditorialText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function resolveCanonicalSpeakerFromText(
  raw?: string | null
): CanonicalSpeakerDefinition | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim().toLowerCase();
  for (const sp of CANONICAL_SPEAKERS) {
    if (trimmed === sp.speakerId || trimmed === sp.tag) {
      return sp;
    }
  }
  const normalized = normalizeEditorialText(raw)
    .replace(/[-.,;:/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.includes('fidel castro')) {
    return CANONICAL_SPEAKERS[0];
  }
  if (normalized.includes('raul castro')) {
    return CANONICAL_SPEAKERS[1];
  }
  if (normalized.includes('miguel diaz canel') || normalized.includes('diaz canel')) {
    return CANONICAL_SPEAKERS[2];
  }
  return null;
}

export function isConstitutionReformText(probe: string): boolean {
  return (
    /\b(?:ley\s+de\s+reforma|reforma\s+constitucional|reforma\s+parcial\s+de\s+la\s+constitucion|enmienda\s+constitucional|modifica(?:cion|r)?\s+(?:de\s+la\s+)?constitucion|ley\s+(?:no\.?|n[uú]m\.?|numero)?\s*\d+[\w/-]*\s+(?:de\s+)?reforma|tribunal\s+constitucional|control\s+constitucional)\b/i.test(
      probe
    ) ||
    (/\b(?:ley|decreto[\s-]?ley|decreto|resolucion|reglamento)\b/i.test(probe) &&
      /\bconstitucion(?:al)?\b/i.test(probe))
  );
}

export function isExactConstitutionDocument(params: {
  categorySlug?: string;
  documentType?: string;
  title?: string;
  tags?: string[];
}): boolean {
  if (params.categorySlug && params.categorySlug !== 'legislacion') {
    return false;
  }
  const titleNorm = normalizeEditorialText(params.title || '');
  if (isConstitutionReformText(titleNorm)) {
    return false;
  }
  const typeNorm = normalizeEditorialText(params.documentType || '');
  const hasConstType = typeNorm === 'constitucion';
  const hasConstTag = (params.tags || []).some(
    (t) => t.trim().toLowerCase() === CONSTITUTION_CANONICAL_TAG
  );
  return hasConstType || hasConstTag;
}

export function isTransformationsMasterDocument(params: {
  categorySlug?: string;
  title?: string;
  tags?: string[];
}): boolean {
  if (params.categorySlug !== 'transformaciones_economicas_sociales') {
    return false;
  }
  const tagSet = new Set((params.tags || []).map((t) => t.trim().toLowerCase()));
  if (
    tagSet.has('23-ejes') ||
    tagSet.has('176-medidas') ||
    tagSet.has('transformaciones')
  ) {
    return true;
  }
  const titleNorm = normalizeEditorialText(params.title || '');
  return (
    titleNorm.includes('transformaciones') ||
    titleNorm.includes('23 ejes') ||
    titleNorm.includes('176 medidas')
  );
}

const ROMAN_CONGRESS_MAP: Record<string, CongressPreset> = {
  i: 'I Congreso',
  '1': 'I Congreso',
  primer: 'I Congreso',
  primero: 'I Congreso',
  ii: 'II Congreso',
  '2': 'II Congreso',
  segundo: 'II Congreso',
  iii: 'III Congreso',
  '3': 'III Congreso',
  tercer: 'III Congreso',
  tercero: 'III Congreso',
  iv: 'IV Congreso',
  '4': 'IV Congreso',
  cuarto: 'IV Congreso',
  v: 'V Congreso',
  '5': 'V Congreso',
  quinto: 'V Congreso',
  vi: 'VI Congreso',
  '6': 'VI Congreso',
  sexto: 'VI Congreso',
  vii: 'VII Congreso',
  '7': 'VII Congreso',
  septimo: 'VII Congreso',
  viii: 'VIII Congreso',
  '8': 'VIII Congreso',
  octavo: 'VIII Congreso',
};

export function extractCongressOrPlenum(
  rawText: string,
  publishedDate?: string
): string | undefined {
  const normalized = normalizeEditorialText(rawText);
  const yearMatch =
    rawText.match(/\b(19[6-9]\d|20[0-4]\d)\b/) ||
    (publishedDate ? publishedDate.match(/^(\d{4})/) : null);
  const year = yearMatch ? yearMatch[1] : undefined;

  // Buscar congreso explícito (I..VIII)
  const congressMatch = normalized.match(
    /\b(viii|vii|vi|iv|iii|ii|i|v|[1-8]|primer[oa]?|segundo|tercer[oa]?|cuarto|quinto|sexto|septimo|octavo)\s+congreso\b/i
  );
  const congressLabel = congressMatch
    ? ROMAN_CONGRESS_MAP[congressMatch[1].toLowerCase()]
    : undefined;

  // Buscar pleno explícito (ej. "X Pleno", "XI Pleno", "IX Pleno", "Pleno Extraordinario")
  const plenumNumMatch = rawText.match(
    /\b([IVXLCDM]{1,5}|\d{1,2}(?:[°º\.])?|Primer[oa]?|Segundo|Tercer[oa]?|Cuarto|Quinto|Sexto|S[eé]ptimo|Octavo|Noveno|D[eé]cimo|Und[eé]cimo|Duod[eé]cimo)\s+Pleno\b/i
  );
  const plenumSpecialMatch = rawText.match(
    /\bPleno\s+(Extraordinario|Ordinario|Ampliado)\b/i
  );

  if (plenumNumMatch || plenumSpecialMatch) {
    const rawPlenum = plenumNumMatch
      ? `${plenumNumMatch[1].replace(/[°º.]/g, '').toUpperCase()} Pleno`
      : `Pleno ${plenumSpecialMatch![1]}`;
    const parts = [rawPlenum];
    if (congressLabel) {
      parts.push(congressLabel);
    }
    const base = parts.join(' · ');
    return year ? `${base} (${year})` : base;
  }

  return congressLabel;
}

export function buildPlenumDisplayString(params: {
  plenumName: string;
  congress?: string;
  year?: string;
}): string {
  const cleanPlenum = params.plenumName.trim();
  const cleanCongress = params.congress?.trim();
  const cleanYear = params.year?.trim();
  if (!cleanPlenum) return cleanCongress || '';
  const base = cleanCongress ? `${cleanPlenum} · ${cleanCongress}` : cleanPlenum;
  return cleanYear ? `${base} (${cleanYear})` : base;
}

export function normalizeLegislationSubtype(raw?: string): LegislationSubtype | undefined {
  if (!raw || !raw.trim()) return undefined;
  const n = normalizeEditorialText(raw);
  if (n === 'constitucion') return 'Constitución';
  if (n === 'decreto-ley' || n === 'decreto ley') return 'Decreto-Ley';
  if (n === 'decreto') return 'Decreto';
  if (n === 'resolucion') return 'Resolución';
  if (n === 'ley') return 'Ley';
  return undefined;
}

function countAxisHeadingsInSample(sampleText: string): number {
  const matches = sampleText.match(
    /(?:^|\n)\s*(?:#{1,3}\s*)?eje(?:\s+tem[áa]tico)?\s+(?:n[°ºo.]?\s*)?\d{1,2}\b/gi
  );
  return matches ? matches.length : 0;
}

function countConstitutionStructureSignals(sampleText: string): number {
  let score = 0;
  if (/(?:^|\n)\s*(?:#{1,3}\s*)?pre[áa]mbulo\b/i.test(sampleText)) score += 2;
  if (/(?:^|\n)\s*(?:#{1,3}\s*)?t[íi]tulo\s+(?:i|ii|preliminar|primero)\b/i.test(sampleText)) score += 1;
  if (/(?:^|\n)\s*(?:#{1,3}\s*)?art[íi]culo\s+1\b/i.test(sampleText)) score += 1;
  if (/(?:^|\n)\s*(?:#{1,3}\s*)?disposiciones\s+(?:especiales|transitorias|finales)\b/i.test(sampleText)) {
    score += 2;
  }
  return score;
}

/**
 * Clasificador editorial con paridad estricta respecto a BibliotecaClassifier de ComunDoc Android.
 * Autoaplica únicamente cuando la detección es inequívoca; en casos ambiguos exige selección manual.
 */
export function classifyEditorialDocument(params: {
  title: string;
  fileName: string;
  sampleText: string;
  headerMetadata?: ParsedHeaderMetadata;
}): EditorialClassificationResult {
  const { title, fileName, sampleText, headerMetadata } = params;
  const titleAndFile = normalizeEditorialText(`${title} ${fileName}`);
  const fullProbe = normalizeEditorialText(`${title} ${fileName} ${sampleText.slice(0, 2500)}`);

  const headerCategory =
    headerMetadata?.categorySlug &&
    (ALLOWED_CATEGORY_SLUGS as readonly string[]).includes(headerMetadata.categorySlug)
      ? (headerMetadata.categorySlug as KnownCategorySlug)
      : undefined;

  const axisHeadingCount = countAxisHeadingsInSample(sampleText);
  const constitutionSignals = countConstitutionStructureSignals(sampleText);
  const reformLawDetected = isConstitutionReformText(titleAndFile);

  // 0. Si viene cabecera explícita COMUNDOC/1, respetarla y enriquecer tags/perfil
  if (headerCategory) {
    const speaker = resolveCanonicalSpeakerFromText(
      headerMetadata?.author || `${title} ${fileName}`
    );
    const normalizedLegType =
      headerCategory === 'legislacion'
        ? normalizeLegislationSubtype(headerMetadata?.documentType)
        : undefined;
    const headerSaysConst =
      headerCategory === 'legislacion' &&
      !reformLawDetected &&
      (normalizedLegType === 'Constitución' ||
        (headerMetadata?.tags || []).some(
          (t) => t.trim().toLowerCase() === CONSTITUTION_CANONICAL_TAG
        ));

    const tags = new Set<string>(headerMetadata?.tags || []);
    if (headerSaysConst) {
      tags.add(CONSTITUTION_CANONICAL_TAG);
    }
    if (headerCategory === 'transformaciones_economicas_sociales' && axisHeadingCount >= 2) {
      for (const t of TRANSFORMACIONES_CANONICAL_TAGS) tags.add(t);
    }
    if (headerCategory === 'discursos' && speaker) {
      tags.add(speaker.tag);
    }

    const structuralProfile: StructuralProfile = headerSaysConst
      ? 'constitution'
      : headerCategory === 'transformaciones_economicas_sociales' &&
          (axisHeadingCount >= 1 ||
            fullProbe.includes('23 ejes') ||
            fullProbe.includes('176 medidas') ||
            fullProbe.includes('eje tematico'))
        ? 'transformations'
        : 'generic';

    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: headerCategory,
      suggestedDocumentType:
        normalizedLegType || headerMetadata?.documentType || undefined,
      suggestedAuthor:
        headerCategory === 'discursos' && speaker
          ? speaker.displayName
          : headerMetadata?.author,
      suggestedSpeakerId: headerCategory === 'discursos' ? speaker?.speakerId : undefined,
      suggestedCongressOrPlenum:
        headerMetadata?.congressOrPlenum ||
        (headerCategory === 'congresos_y_plenos'
          ? extractCongressOrPlenum(`${title} ${sampleText.slice(0, 800)}`, headerMetadata?.publishedDate)
          : undefined),
      suggestedTags: Array.from(tags),
      structuralProfile,
      reason: 'Definido explícitamente en cabecera COMUNDOC/1',
      isConstitutionCandidate: headerSaysConst,
      isConstitutionReformLaw: reformLawDetected,
    };
  }

  // 1. Transformaciones Económicas y Sociales (documento maestro único de 23 ejes)
  const hasMasterTransformationsSignal =
    axisHeadingCount >= 3 ||
    (axisHeadingCount >= 1 &&
      /\b(transformaciones|23\s*ejes|176\s*medidas|ejes?\s+tematicos?)\b/i.test(fullProbe)) ||
    /\b(23\s*ejes|176\s*medidas)\b/i.test(titleAndFile) ||
    /\btransformaciones\s+economicas\s+y\s+sociales\b/i.test(titleAndFile);

  if (hasMasterTransformationsSignal) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'transformaciones_economicas_sociales',
      suggestedDocumentType: 'Documento maestro',
      suggestedTags: [...TRANSFORMACIONES_CANONICAL_TAGS],
      structuralProfile: 'transformations',
      reason:
        axisHeadingCount >= 3
          ? `Documento maestro detectado con ${axisHeadingCount} encabezados de eje temático`
          : 'Identificado como documento maestro de Transformaciones Económicas y Sociales',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // 2. Constitución vs. Leyes de reforma constitucional (desambiguación estricta)
  if (reformLawDetected) {
    if (/\bdecreto[\s-]?ley\b/i.test(titleAndFile)) {
      return {
        confidence: 'unambiguous',
        suggestedCategorySlug: 'legislacion',
        suggestedDocumentType: 'Decreto-Ley',
        suggestedTags: [],
        structuralProfile: 'generic',
        reason: 'Decreto-Ley detectado (no se clasifica como Constitución)',
        isConstitutionCandidate: false,
        isConstitutionReformLaw: true,
      };
    }
    if (/\bley\b/i.test(titleAndFile)) {
      return {
        confidence: 'unambiguous',
        suggestedCategorySlug: 'legislacion',
        suggestedDocumentType: 'Ley',
        suggestedTags: [],
        structuralProfile: 'generic',
        reason: 'Ley de reforma o desarrollo normativo (separada de la Constitución)',
        isConstitutionCandidate: false,
        isConstitutionReformLaw: true,
      };
    }
    return {
      confidence: 'ambiguous',
      suggestedTags: [],
      structuralProfile: 'generic',
      ambiguityWarning:
        'El documento menciona reforma o materia constitucional, pero no es la Constitución. Selecciona manualmente categoría y subtipo exacto.',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: true,
    };
  }

  const isConstitutionTitle =
    /\bconstitucion\s+de\s+la\s+republica\b/i.test(titleAndFile) ||
    (/\bconstitucion\b/i.test(titleAndFile) &&
      !/\b(discurso|estudio|guia|manual|congreso|pleno|sobre\s+la\s+constitucion|comentarios?\s+a\s+la\s+constitucion)\b/i.test(
        titleAndFile
      ));

  if (isConstitutionTitle || (constitutionSignals >= 4 && /\bconstitucion\b/i.test(fullProbe))) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: 'Constitución',
      suggestedTags: [CONSTITUTION_CANONICAL_TAG],
      structuralProfile: 'constitution',
      reason: 'Constitución detectada con estructura constitucional oficial',
      isConstitutionCandidate: true,
      isConstitutionReformLaw: false,
    };
  }

  // 3. Otras normas de Legislación (subtipos exactos, jamás "Normativa")
  if (/\bdecreto[\s-]?ley\b/i.test(titleAndFile)) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: 'Decreto-Ley',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Subtipo exacto Decreto-Ley detectado en título o nombre de archivo',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }
  if (/\bdecreto\s+(?:no\.?|n[uú]m\.?|numero|\d+)/i.test(titleAndFile) || /^decreto\b/i.test(titleAndFile)) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: 'Decreto',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Subtipo exacto Decreto detectado en título o nombre de archivo',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }
  if (
    /\bresolucion\s+(?:no\.?|n[uú]m\.?|numero|\d+|conjunta|ministerial)/i.test(titleAndFile) &&
    !/\b(congreso|pleno|comite central)\b/i.test(titleAndFile)
  ) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: 'Resolución',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Subtipo exacto Resolución detectado en título o nombre de archivo',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }
  if (/\bley\s+(?:no\.?|n[uú]m\.?|numero|\d+|de\s+|del\s+|general\s+|organica\s+)/i.test(titleAndFile)) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'legislacion',
      suggestedDocumentType: 'Ley',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Subtipo exacto Ley detectado en título o nombre de archivo',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // Evaluar posibles señales concurrentes para detectar ambigüedad entre Discursos y Congresos/Plenos
  const speakerInTitleOrIntro = resolveCanonicalSpeakerFromText(
    `${title} ${fileName} ${sampleText.slice(0, 600)}`
  );
  const speechSignal = /\b(discurso|intervencion|alocucion|palabras\s+de|clausura\s+pronunciada)\b/i.test(
    titleAndFile
  );
  const congressOrPlenumDetected = extractCongressOrPlenum(
    `${title} ${fileName} ${sampleText.slice(0, 600)}`
  );
  const congressSignal =
    Boolean(congressOrPlenumDetected) ||
    /\b(congreso\s+del\s+pcc|pleno\s+del\s+comite\s+central|informe\s+central|resolucion\s+del\s+.*congreso)\b/i.test(
      titleAndFile
    );

  // Si un discurso fue pronunciado en un congreso/pleno, diferenciar claramente o pedir selección si ambiguo
  if (speechSignal && congressSignal) {
    if (speakerInTitleOrIntro && /\b(discurso|palabras|intervencion|alocucion)\b/i.test(titleAndFile)) {
      return {
        confidence: 'ambiguous',
        suggestedAuthor: speakerInTitleOrIntro.displayName,
        suggestedSpeakerId: speakerInTitleOrIntro.speakerId,
        suggestedCongressOrPlenum: congressOrPlenumDetected,
        suggestedTags: [speakerInTitleOrIntro.tag],
        structuralProfile: 'generic',
        ambiguityWarning:
          'El texto combina señales de Discursos y de Congresos y Plenos. Selecciona manualmente la categoría de destino en el móvil.',
        isConstitutionCandidate: false,
        isConstitutionReformLaw: false,
      };
    }
  }

  // 4. Discursos (oradores canónicos exactos + slug de etiqueta)
  if (speechSignal) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'discursos',
      suggestedDocumentType: 'Discurso',
      suggestedAuthor: speakerInTitleOrIntro?.displayName,
      suggestedSpeakerId: speakerInTitleOrIntro?.speakerId,
      suggestedTags: speakerInTitleOrIntro ? [speakerInTitleOrIntro.tag] : [],
      structuralProfile: 'generic',
      reason: speakerInTitleOrIntro
        ? `Discurso detectado de ${speakerInTitleOrIntro.displayName}`
        : 'Discurso detectado por título o archivo',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // 5. Congresos y Plenos (I–VIII Congreso y Plenos explícitos)
  if (congressSignal) {
    const isPlenum = /\bpleno\b/i.test(titleAndFile) || Boolean(congressOrPlenumDetected?.includes('Pleno'));
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'congresos_y_plenos',
      suggestedDocumentType: isPlenum ? 'Pleno' : 'Congreso',
      suggestedCongressOrPlenum: congressOrPlenumDetected,
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: congressOrPlenumDetected
        ? `Congresos y Plenos detectado (${congressOrPlenumDetected})`
        : 'Documento de Congreso o Pleno detectado',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // 6. Partido (directo)
  if (/\b(estatutos\s+del\s+partido|reglamento\s+del\s+partido|partido\s+comunista\s+de\s+cuba|vida\s+interna\s+del\s+partido|pcc)\b/i.test(titleAndFile)) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'partido',
      suggestedDocumentType: 'Documento del Partido',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Documento rector o de vida interna del Partido detectado',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // 7. Materiales de Estudio (directo)
  if (/\b(material\s+de\s+estudio|manual\s+de|guia\s+de\s+estudio|cuaderno\s+de\s+estudio|cartilla\s+de|compilacion\s+formativa)\b/i.test(titleAndFile)) {
    return {
      confidence: 'unambiguous',
      suggestedCategorySlug: 'materiales_de_estudio',
      suggestedDocumentType: 'Material de estudio',
      suggestedTags: [],
      structuralProfile: 'generic',
      reason: 'Material formativo o guía de estudio detectado',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  // 8. Señal parcial / ambigua (por ejemplo, autor conocido sin palabra "discurso", o "código"/"reglamento" sin subtipo)
  if (speakerInTitleOrIntro) {
    return {
      confidence: 'ambiguous',
      suggestedAuthor: speakerInTitleOrIntro.displayName,
      suggestedSpeakerId: speakerInTitleOrIntro.speakerId,
      suggestedTags: [],
      structuralProfile: 'generic',
      ambiguityWarning: `Se detectó mención a ${speakerInTitleOrIntro.displayName}, pero sin confirmación inequívoca de categoría. Elige manualmente si corresponde a Discursos u otra sección.`,
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  if (/\b(codigo|reglamento|norma|gaceta|lineamientos)\b/i.test(titleAndFile)) {
    return {
      confidence: 'ambiguous',
      suggestedTags: [],
      structuralProfile: 'generic',
      ambiguityWarning:
        'Señal documental ambigua: selecciona explícitamente la categoría y el subtipo exacto antes de guardar.',
      isConstitutionCandidate: false,
      isConstitutionReformLaw: false,
    };
  }

  return {
    confidence: 'none',
    suggestedTags: [],
    structuralProfile: 'generic',
    ambiguityWarning:
      'No se detectó una categoría inequívoca; selecciónala manualmente antes de guardar.',
    isConstitutionCandidate: false,
    isConstitutionReformLaw: false,
  };
}

/**
 * Sincroniza etiquetas canónicas al cambiar categoría, subtipo o autor en formularios contextuales.
 */
export function syncCanonicalTagsForChange(params: {
  currentTagsText: string;
  categorySlug: string;
  documentType?: string;
  author?: string;
  applyMasterTransformationsTags?: boolean;
}): string {
  const existing = params.currentTagsText
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);

  const filtered = existing.filter((tag) => {
    const low = tag.toLowerCase();
    // Limpiar tipo:constitucion si dejó de ser Constitución
    if (
      low === CONSTITUTION_CANONICAL_TAG &&
      !(
        params.categorySlug === 'legislacion' &&
        normalizeEditorialText(params.documentType || '') === 'constitucion'
      )
    ) {
      return false;
    }
    // Limpiar tags orador:* previos para sincronizar con el orador actual en Discursos
    if (low.startsWith('orador:')) {
      return false;
    }
    return true;
  });

  const seen = new Set(filtered.map((t) => t.toLowerCase()));
  const pushUnique = (tag: string) => {
    const key = tag.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      filtered.push(tag);
    }
  };

  if (
    params.categorySlug === 'legislacion' &&
    normalizeEditorialText(params.documentType || '') === 'constitucion'
  ) {
    pushUnique(CONSTITUTION_CANONICAL_TAG);
  }

  if (params.categorySlug === 'discursos') {
    const sp = resolveCanonicalSpeakerFromText(params.author);
    if (sp) {
      pushUnique(sp.tag);
    }
  }

  if (
    params.categorySlug === 'transformaciones_economicas_sociales' &&
    params.applyMasterTransformationsTags
  ) {
    for (const t of TRANSFORMACIONES_CANONICAL_TAGS) {
      pushUnique(t);
    }
  }

  return filtered.join(', ');
}

export function resolveStructuralProfileForMetadata(
  metadata: Pick<EditableDocumentMetadata, 'categorySlug' | 'documentType' | 'title' | 'tagsText'>,
  detectedFallback?: StructuralProfile
): StructuralProfile {
  const tags = metadata.tagsText
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (
    isExactConstitutionDocument({
      categorySlug: metadata.categorySlug,
      documentType: metadata.documentType,
      title: metadata.title,
      tags,
    })
  ) {
    return 'constitution';
  }
  if (
    isTransformationsMasterDocument({
      categorySlug: metadata.categorySlug,
      title: metadata.title,
      tags,
    })
  ) {
    return 'transformations';
  }
  if (
    detectedFallback === 'transformations' &&
    metadata.categorySlug === 'transformaciones_economicas_sociales'
  ) {
    return 'transformations';
  }
  return 'generic';
}

/**
 * Describe con exactitud dónde y cómo aparecerá el documento en ComunDoc Android
 * (paridad con BibliotecaClassifier).
 */
export function describeMobileDestination(
  doc: {
    categorySlug?: string;
    title?: string;
    documentType?: string;
    congressOrPlenum?: string;
    legislationStatus?: LegislationStatus | '';
    author?: string;
    tags?: string[];
  },
  portraits?: readonly AuthorPortraitSummary[]
): MobileDestinationSummary {
  const slug = doc.categorySlug as KnownCategorySlug | undefined;
  const warnings: string[] = [];

  if (!slug || !(slug in CATEGORY_LABELS)) {
    return {
      categoryLabel: 'Sin categoría asignada',
      primarySlot: 'Sin ubicación en el móvil',
      detailLine: 'Asigna una de las 6 categorías canónicas para definir el destino.',
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: false,
      warnings: ['Falta asignar una categoría oficial.'],
    };
  }

  const categoryLabel = CATEGORY_LABELS[slug];
  const tags = doc.tags ?? [];
  const lowTags = new Set(tags.map((t) => t.trim().toLowerCase()));

  if (slug === 'legislacion') {
    const isConst = isExactConstitutionDocument({
      categorySlug: slug,
      documentType: doc.documentType,
      title: doc.title,
      tags,
    });
    if (isConst) {
      if (normalizeEditorialText(doc.documentType || '') !== 'constitucion') {
        warnings.push('Para la tarjeta de Constitución, el tipo exacto debe ser "Constitución".');
      }
      if (!lowTags.has(CONSTITUTION_CANONICAL_TAG)) {
        warnings.push('Falta la etiqueta canónica "tipo:constitucion".');
      }
      const statusText = doc.legislationStatus
        ? `Estado explícito: ${doc.legislationStatus}`
        : 'Sin estado legislativo explícito';
      return {
        categoryLabel,
        primarySlot: 'Legislación · 1.ª tarjeta destacada (Constitución)',
        detailLine: `Visor jerárquico constitucional (Preámbulo, Títulos, Artículos y Disposiciones) · ${statusText}`,
        isConstitutionFeaturedCard: true,
        isTransformationsMaster: false,
        warnings,
      };
    }

    const exactSubtype = normalizeLegislationSubtype(doc.documentType);
    if (!exactSubtype) {
      warnings.push(
        'Especifica un subtipo legislativo exacto: Ley, Decreto-Ley, Decreto o Resolución.'
      );
    }
    const statusText = doc.legislationStatus
      ? `Vigencia: ${doc.legislationStatus}`
      : 'Vigencia sin especificar';
    return {
      categoryLabel,
      primarySlot: `Legislación · ${exactSubtype || doc.documentType || 'Subtipo pendiente'}`,
      detailLine: `${statusText} · Listado normativo general`,
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: false,
      warnings,
    };
  }

  if (slug === 'transformaciones_economicas_sociales') {
    const missingCanonical = TRANSFORMACIONES_CANONICAL_TAGS.filter((t) => !lowTags.has(t));
    if (missingCanonical.length > 0) {
      warnings.push(
        `Etiquetas canónicas recomendadas faltantes: ${missingCanonical.join(', ')}.`
      );
    }
    return {
      categoryLabel,
      primarySlot: 'Transformaciones · Documento maestro (23 ejes)',
      detailLine: 'Visor de 23 ejes temáticos, transformaciones, subgrupos e incisos',
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: true,
      warnings,
    };
  }

  if (slug === 'congresos_y_plenos') {
    const slot = doc.congressOrPlenum?.trim();
    if (!slot) {
      warnings.push(
        'Define Congreso (I–VIII Congreso) o Pleno explícito con año/intercongreso (ej. X Pleno · VIII Congreso (2025)).'
      );
    }
    return {
      categoryLabel,
      primarySlot: slot
        ? `Congresos y Plenos · ${slot}`
        : 'Congresos y Plenos · Sin congreso/pleno asignado',
      detailLine: slot?.toLowerCase().includes('pleno')
        ? 'Agrupado por Pleno explícito y período intercongreso'
        : 'Agrupado por Congreso oficial del PCC',
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: false,
      warnings,
    };
  }

  if (slug === 'discursos') {
    const speaker = resolveCanonicalSpeakerFromText(doc.author);
    if (speaker) {
      if (doc.author?.trim() !== speaker.displayName) {
        warnings.push(`Usa el nombre canónico exacto: "${speaker.displayName}".`);
      }
      if (!lowTags.has(speaker.tag)) {
        warnings.push(`Falta la etiqueta canónica "${speaker.tag}".`);
      }
      const portrait = portraits?.find((p) => p.speakerId === speaker.speakerId);
      const hasPortrait = Boolean(portrait?.hasPortrait);
      return {
        categoryLabel,
        primarySlot: `Discursos · ${speaker.displayName}`,
        detailLine: portraits
          ? hasPortrait
            ? `Etiqueta ${speaker.tag} · Con retrato oficial sincronizado`
            : `Etiqueta ${speaker.tag} · Sin retrato cargado aún`
          : `Etiqueta ${speaker.tag} · Orador canónico reconocido`,
        isConstitutionFeaturedCard: false,
        isTransformationsMaster: false,
        speakerId: speaker.speakerId,
        hasSpeakerPortrait: hasPortrait,
        warnings,
      };
    }

    if (!doc.author?.trim()) {
      warnings.push('Indica el orador del discurso.');
    }
    return {
      categoryLabel,
      primarySlot: doc.author?.trim()
        ? `Discursos · ${doc.author.trim()}`
        : 'Discursos · Orador sin definir',
      detailLine: 'Listado de discursos por autor y fecha',
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: false,
      warnings,
    };
  }

  if (slug === 'partido') {
    return {
      categoryLabel,
      primarySlot: 'Partido · Acceso directo',
      detailLine: 'Listado editorial directo dentro de la sección Partido',
      isConstitutionFeaturedCard: false,
      isTransformationsMaster: false,
      warnings,
    };
  }

  return {
    categoryLabel,
    primarySlot: 'Materiales de Estudio · Acceso directo',
    detailLine: 'Listado formativo directo dentro de Materiales de Estudio',
    isConstitutionFeaturedCard: false,
    isTransformationsMaster: false,
    warnings,
  };
}
