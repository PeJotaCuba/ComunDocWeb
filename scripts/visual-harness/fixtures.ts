import type {
  AdminHomeHighlightItem,
  AdminSession,
  AuthorPortraitSummary,
  AuthorizedDevicesListResult,
  AvailableHomeHighlightCandidates,
  CatalogDocument,
  CategoryItem,
  DocumentVersion,
  QueueItem,
  StoredSection,
} from '../../src/types/comundoc.ts';
import {
  buildInitialMetadata,
  parseDocumentText,
} from '../../src/lib/documentParser.ts';

function svgAvatar(initials: string, bg: string): string {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128" viewBox="0 0 128 128"><rect width="128" height="128" fill="${bg}"/><text x="64" y="74" font-family="Georgia,serif" font-size="40" font-weight="700" fill="#FAF8F4" text-anchor="middle">${initials}</text></svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

export const SYNTHETIC_SESSION: AdminSession = {
  sessionToken: 'synthetic-local-fixture-only',
  username: 'editorial.admin',
  mustChangePassword: false,
  expiresAt: Date.now() + 6 * 60 * 60 * 1000,
  passwordChangedAt: Date.now() - 10 * 24 * 60 * 60 * 1000,
  deviceId: '9f8e7d6c5b4a3210fedcba9876543210abcdef0123456789abcdef0123456789',
  pinConfigured: true,
  passwordConfigured: true,
};

export const SYNTHETIC_CATEGORIES: CategoryItem[] = [
  { _id: 'cat-1', slug: 'partido', title: 'Partido', sortOrder: 1 },
  {
    _id: 'cat-2',
    slug: 'congresos_y_plenos',
    title: 'Congresos y Plenos',
    sortOrder: 2,
  },
  { _id: 'cat-3', slug: 'discursos', title: 'Discursos', sortOrder: 3 },
  { _id: 'cat-4', slug: 'legislacion', title: 'Legislación', sortOrder: 4 },
  {
    _id: 'cat-5',
    slug: 'transformaciones_economicas_sociales',
    title: 'Transformaciones Económicas y Sociales',
    sortOrder: 5,
  },
  {
    _id: 'cat-6',
    slug: 'materiales_de_estudio',
    title: 'Materiales de Estudio',
    sortOrder: 6,
  },
];

export const SYNTHETIC_PORTRAITS: AuthorPortraitSummary[] = [
  {
    speakerId: 'fidel-castro-ruz',
    displayName: 'Fidel Castro Ruz',
    hasPortrait: true,
    imageUrl: svgAvatar('FC', '#0C3168'),
    imageAlt: 'Retrato sintético Fidel Castro Ruz',
    imageCredit: 'Archivo sintético local',
    revision: 2,
    updatedAt: Date.now() - 86400 * 1000 * 5,
  },
  {
    speakerId: 'raul-castro-ruz',
    displayName: 'Raúl Castro Ruz',
    hasPortrait: true,
    imageUrl: svgAvatar('RC', '#244A7E'),
    imageAlt: 'Retrato sintético Raúl Castro Ruz',
    imageCredit: 'Archivo sintético local',
    revision: 1,
    updatedAt: Date.now() - 86400 * 1000 * 12,
  },
  {
    speakerId: 'miguel-diaz-canel-bermudez',
    displayName: 'Miguel Díaz-Canel Bermúdez',
    hasPortrait: false,
    revision: 0,
    updatedAt: null,
  },
];

export const SYNTHETIC_DOCUMENTS: CatalogDocument[] = [
  {
    _id: 'doc-constitucion',
    title: 'Constitución de la República de Cuba',
    subtitle: 'Texto constitucional sintético de prueba visual',
    summary:
      'Carta Magna estructurada por Preámbulo, Títulos, Capítulos, Artículos e incisos y Disposiciones.',
    categorySlug: 'legislacion',
    documentType: 'Constitución',
    legislationStatus: 'vigente',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    versionCount: 2,
    tags: ['tipo:constitucion'],
    publishedDate: '2019-04-10',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 4,
  },
  {
    _id: 'doc-ley-156',
    title: 'Ley No. 156 Código de las Familias',
    categorySlug: 'legislacion',
    documentType: 'Ley',
    documentCode: 'Ley 156/2022',
    legislationStatus: 'vigente',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    versionCount: 1,
    tags: ['legislacion', 'familias'],
    publishedDate: '2022-09-27',
    sortOrder: 2,
    updatedAt: Date.now() - 3600 * 1000 * 24,
  },
  {
    _id: 'doc-decreto-ley-borrador',
    title: 'Decreto-Ley No. 81 de Normas Complementarias (Borrador)',
    categorySlug: 'legislacion',
    documentType: 'Decreto-Ley',
    documentCode: 'Decreto-Ley 81/2025',
    legislationStatus: 'proyecto',
    status: 'borrador',
    currentVersionLabel: 'v0.9',
    versionCount: 1,
    tags: ['reforma-normativa'],
    publishedDate: '2025-11-15',
    sortOrder: 3,
    updatedAt: Date.now() - 3600 * 1000 * 2,
  },
  {
    _id: 'doc-transformaciones',
    title: 'Transformaciones Económicas y Sociales (23 ejes y 176 medidas)',
    categorySlug: 'transformaciones_economicas_sociales',
    documentType: 'Documento maestro',
    status: 'publicado',
    currentVersionLabel: 'v2.0',
    versionCount: 2,
    tags: ['23-ejes', '176-medidas', 'transformaciones'],
    publishedDate: '2025-07-01',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 10,
  },
  {
    _id: 'doc-viii-congreso',
    title: 'Informe Central al VIII Congreso del Partido',
    categorySlug: 'congresos_y_plenos',
    documentType: 'Congreso',
    congressOrPlenum: 'VIII Congreso',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    versionCount: 1,
    publishedDate: '2021-04-16',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 48,
  },
  {
    _id: 'doc-x-pleno',
    title: 'Acuerdos del X Pleno del Comité Central',
    categorySlug: 'congresos_y_plenos',
    documentType: 'Pleno',
    congressOrPlenum: 'X Pleno · VIII Congreso (2025)',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    versionCount: 1,
    publishedDate: '2025-05-12',
    sortOrder: 2,
    updatedAt: Date.now() - 3600 * 1000 * 18,
  },
  {
    _id: 'doc-discurso-fidel',
    title: 'Discurso en la clausura del Congreso',
    categorySlug: 'discursos',
    documentType: 'Discurso',
    author: 'Fidel Castro Ruz',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    tags: ['orador:fidel-castro-ruz'],
    publishedDate: '1975-12-22',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 72,
  },
  {
    _id: 'doc-discurso-raul',
    title: 'Intervención en la sesión de clausura del VII Congreso',
    categorySlug: 'discursos',
    documentType: 'Discurso',
    author: 'Raúl Castro Ruz',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    tags: ['orador:raul-castro-ruz'],
    publishedDate: '2016-04-19',
    sortOrder: 2,
    updatedAt: Date.now() - 3600 * 1000 * 96,
  },
  {
    _id: 'doc-discurso-diaz-canel',
    title: 'Discurso en el acto central del 26 de Julio',
    categorySlug: 'discursos',
    documentType: 'Discurso',
    author: 'Miguel Díaz-Canel Bermúdez',
    status: 'borrador',
    currentVersionLabel: 'v1.0',
    tags: ['orador:miguel-diaz-canel-bermudez'],
    publishedDate: '2025-07-26',
    sortOrder: 3,
    updatedAt: Date.now() - 3600 * 1000 * 6,
  },
  {
    _id: 'doc-estatutos',
    title: 'Estatutos del Partido Comunista de Cuba',
    categorySlug: 'partido',
    documentType: 'Documento del Partido',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    publishedDate: '2021-04-19',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 120,
  },
  {
    _id: 'doc-guia-estudio',
    title: 'Guía de Estudio sobre Formación Política',
    categorySlug: 'materiales_de_estudio',
    documentType: 'Material de estudio',
    status: 'publicado',
    currentVersionLabel: 'v1.0',
    publishedDate: '2025-02-04',
    sortOrder: 1,
    updatedAt: Date.now() - 3600 * 1000 * 150,
  },
];

export const SYNTHETIC_CONSTITUTION_TXT = `Constitución de la República de Cuba

PREÁMBULO
Nosotros, el pueblo de Cuba, inspirados en el heroísmo y el patriotismo de quienes lucharon por una patria libre, independiente y soberana.

TÍTULO I
FUNDAMENTOS POLÍTICOS

CAPÍTULO I
PRINCIPIOS FUNDAMENTALES

ARTÍCULO 1. Cuba es un Estado socialista de derecho y justicia social, democrático, independiente y soberano.

ARTÍCULO 2. El nombre del Estado cubano es República de Cuba, el idioma oficial es el español y su capital es La Habana.

ARTÍCULO 3. En la República de Cuba la soberanía reside intransferiblemente en el pueblo, del cual dimana todo el poder del Estado.
a) Se ejerce directamente o por medio de las Asambleas del Poder Popular;
b) Garantiza la participación ciudadana en los asuntos públicos.

DISPOSICIONES TRANSITORIAS
PRIMERA. La Asamblea Nacional aprueba en el plazo previsto las leyes complementarias correspondientes.

DISPOSICIONES FINALES
PRIMERA. Esta Constitución entra en vigor a partir de su proclamación oficial.`;

export const SYNTHETIC_TRANSFORMATIONS_TXT = `Transformaciones Económicas y Sociales (23 ejes y 176 medidas)

Eje temático 1. Institucionalidad y macroeconomía
Transformación 1. Ordenamiento fiscal y control del déficit presupuestario.
a) Fortalecer la disciplina financiera territorial;
b) Actualizar los mecanismos de recaudación tributaria.
Transformación 2. Modernización del sistema bancario y pagos electrónicos.

Eje temático 2. Producción nacional de alimentos
Transformación 3. Incentivos directos a productores agropecuarios y encadenamientos locales.
11.1 Contratación directa con formas productivas territoriales.

Eje 5. Ciencia, tecnología e innovación
Transformación 4. Integración de universidades y centros de investigación con el sector productivo.`;

export const SYNTHETIC_CONSTITUTION_PARSE = parseDocumentText(
  SYNTHETIC_CONSTITUTION_TXT,
  'constitucion_republica_cuba.txt'
);

export const SYNTHETIC_TRANSFORMATIONS_PARSE = parseDocumentText(
  SYNTHETIC_TRANSFORMATIONS_TXT,
  'transformaciones_23_ejes.txt'
);

export const SYNTHETIC_VERSIONS: DocumentVersion[] = [
  {
    _id: 'ver-const-v2',
    documentId: 'doc-constitucion',
    versionLabel: 'v1.1',
    effectiveDate: '2025-11-20',
    status: 'borrador',
    changeNote: 'Revisión de incisos en Título I',
    isCurrent: false,
    createdAt: Date.now() - 3600 * 1000 * 4,
  },
  {
    _id: 'ver-const-v1',
    documentId: 'doc-constitucion',
    versionLabel: 'v1.0',
    effectiveDate: '2019-04-10',
    status: 'publicado',
    changeNote: 'Edición oficial inicial',
    isCurrent: true,
    isActive: true,
    publishedAt: Date.now() - 86400 * 1000 * 30,
  },
];

export const SYNTHETIC_CONSTITUTION_SECTIONS: StoredSection[] =
  SYNTHETIC_CONSTITUTION_PARSE.sections.map((s, idx) => ({
    _id: `sec-${idx}`,
    orderIndex: idx,
    heading: s.heading,
    body: s.body,
    hierarchyLevel: s.hierarchyLevel,
  }));

export const SYNTHETIC_QUEUE: QueueItem[] = [
  {
    localId: 'queue-const',
    fileName: 'constitucion_republica_cuba.txt',
    fileSizeBytes: 24580,
    parseResult: SYNTHETIC_CONSTITUTION_PARSE,
    metadata: buildInitialMetadata(SYNTHETIC_CONSTITUTION_PARSE),
    metadataSource: 'auto_suggested',
    manifestMatched: false,
    sourceFileSha256:
      'a3f28e1c4d90b7712e5f1a8c34098bd4f65c0a1234567890abcdef1234567890',
    contentSha256:
      '71e490bc2314af657890bcdef0123456789abcdef0123456789abcdef0123456',
    duplicateCheckState: 'checked',
    duplicateResult: { isDuplicate: false, matches: [] },
    selected: true,
    structuralReviewConfirmed: true,
    operationStatus: 'listo',
    validationErrors: [],
    validationWarnings: [],
  },
  {
    localId: 'queue-trans',
    fileName: 'transformaciones_23_ejes.txt',
    fileSizeBytes: 18420,
    parseResult: SYNTHETIC_TRANSFORMATIONS_PARSE,
    metadata: buildInitialMetadata(SYNTHETIC_TRANSFORMATIONS_PARSE),
    metadataSource: 'auto_suggested',
    manifestMatched: false,
    sourceFileSha256:
      'c8d7123a4b5c6d7e8f90123456789abcdef0123456789abcdef0123456789abc',
    contentSha256:
      '91f456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef0',
    duplicateCheckState: 'checked',
    duplicateResult: { isDuplicate: false, matches: [] },
    selected: false,
    structuralReviewConfirmed: false,
    operationStatus: 'listo',
    validationErrors: [],
    validationWarnings: [
      'Se detectaron 3 eje(s) en el documento maestro (se esperan 23 ejes en el texto completo).',
    ],
  },
];

export const SYNTHETIC_HIGHLIGHTS: AdminHomeHighlightItem[] = [
  {
    _id: 'hl-1',
    targetType: 'document',
    targetId: 'doc-transformaciones',
    title: 'Transformaciones Económicas y Sociales (23 ejes y 176 medidas)',
    summary:
      'Documento maestro completo con los 23 ejes temáticos y sus medidas organizadas para lectura offline.',
    categorySlug: 'transformaciones_economicas_sociales',
    publishedDate: '2025-07-01',
    targetStatus: 'publicado',
    isTargetAvailable: true,
    isVisibleOnHome: true,
    sortOrder: 0,
    isFeatured: true,
    updatedAt: Date.now() - 3600 * 1000 * 5,
  },
  {
    _id: 'hl-2',
    targetType: 'document',
    targetId: 'doc-constitucion',
    title: 'Constitución de la República de Cuba',
    summary:
      'Texto constitucional íntegro con navegación jerárquica por Títulos, Capítulos y Artículos.',
    categorySlug: 'legislacion',
    publishedDate: '2019-04-10',
    targetStatus: 'publicado',
    isTargetAvailable: true,
    isVisibleOnHome: true,
    sortOrder: 1,
    isFeatured: false,
    updatedAt: Date.now() - 3600 * 1000 * 12,
  },
  {
    _id: 'hl-3',
    targetType: 'news',
    targetId: 'news-editorial-1',
    title: 'Nota editorial: actualización del catálogo de Congresos y Plenos',
    summary:
      'Se incorporaron los acuerdos del X Pleno correspondientes al período del VIII Congreso.',
    sourceName: 'Redacción ComunDoc',
    publishedDate: '2025-05-14',
    targetStatus: 'publicado',
    isTargetAvailable: true,
    isVisibleOnHome: true,
    sortOrder: 2,
    isFeatured: false,
    updatedAt: Date.now() - 3600 * 1000 * 20,
  },
];

export const SYNTHETIC_CANDIDATES: AvailableHomeHighlightCandidates = {
  documents: [
    {
      targetType: 'document',
      targetId: 'doc-x-pleno',
      title: 'Acuerdos del X Pleno del Comité Central',
      categorySlug: 'congresos_y_plenos',
      publishedDate: '2025-05-12',
    },
    {
      targetType: 'document',
      targetId: 'doc-ley-156',
      title: 'Ley No. 156 Código de las Familias',
      categorySlug: 'legislacion',
      publishedDate: '2022-09-27',
    },
    {
      targetType: 'document',
      targetId: 'doc-estatutos',
      title: 'Estatutos del Partido Comunista de Cuba',
      categorySlug: 'partido',
      publishedDate: '2021-04-19',
    },
  ],
  news: [
    {
      targetType: 'news',
      targetId: 'news-editorial-2',
      title: 'Nueva guía de lectura para Materiales de Estudio',
      sourceName: 'Redacción ComunDoc',
      publishedDate: '2025-06-02',
    },
  ],
};

export const SYNTHETIC_DEVICES: AuthorizedDevicesListResult = {
  maxActiveDevices: 3,
  maxAllowedLimit: 3,
  activeDeviceCount: 2,
  currentDeviceId: SYNTHETIC_SESSION.deviceId,
  devices: [
    {
      deviceId: SYNTHETIC_SESSION.deviceId,
      label: 'Escritorio Redacción · Chrome',
      allowedOrigin: 'https://comundoc-admin.vercel.app',
      status: 'active',
      enrolledAt: Date.now() - 86400 * 1000 * 18,
      lastUsedAt: Date.now() - 120 * 1000,
      revokedAt: null,
      revokedReason: null,
      isCurrent: true,
    },
    {
      deviceId:
        '11223344556677889900aabbccddeeff00112233445566778899aabbccddeeff',
      label: 'Portátil Editorial · Edge',
      allowedOrigin: 'https://comundoc-admin.vercel.app',
      status: 'active',
      enrolledAt: Date.now() - 86400 * 1000 * 7,
      lastUsedAt: Date.now() - 3600 * 1000 * 6,
      revokedAt: null,
      revokedReason: null,
      isCurrent: false,
    },
  ],
};
