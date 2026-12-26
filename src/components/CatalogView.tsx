import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  FileText,
  FileUp,
  RefreshCw,
  Save,
  Scale,
  Search,
  Smartphone,
  TrendingUp,
  User,
  X,
} from 'lucide-react';
import type {
  AuthorPortraitSummary,
  AuthorSpeakerId,
  CatalogDocument,
  CategoryItem,
  DocumentSectionInput,
  DocumentStatus,
  DocumentVersion,
  EditableDocumentMetadata,
  StoredSection,
} from '../types/comundoc.ts';
import {
  CANONICAL_SPEAKERS,
  LEGISLATION_SUBTYPES,
  describeMobileDestination,
  isExactConstitutionDocument,
  isTransformationsMasterDocument,
  normalizeLegislationSubtype,
  resolveCanonicalSpeakerFromText,
  resolveStructuralProfileForMetadata,
} from '../lib/editorialClassifier.ts';
import {
  decodeUtf8Strict,
  parseDocumentText,
  recalculateParsedSections,
} from '../lib/documentParser.ts';
import {
  formatDateTime,
  getCategoryLabel,
  getDocumentId,
  getVersionId,
  isSafeHttpUrl,
  statusLabel,
  validateEditableMetadata,
} from '../lib/validation.ts';
import { ContextualMetadataForm } from './ContextualMetadataForm.tsx';
import { MobileStructurePreview } from './MobileStructurePreview.tsx';
import { SectionEditor } from './SectionEditor.tsx';
import { SpeakerPortraitsPanel } from './SpeakerPortraitsPanel.tsx';

interface CatalogViewProps {
  categories: CategoryItem[];
  categoriesLoaded: boolean;
  categoriesError?: string;
  missingCategoryLabels: string[];
  onOpenInitializeCategories: () => void;
  documents: CatalogDocument[];
  loading: boolean;
  error?: string;
  statusFilter: '' | DocumentStatus;
  categoryFilter: string;
  selectedDocumentId: string | null;
  versions: DocumentVersion[];
  versionsLoading: boolean;
  selectedVersionId: string | null;
  sections: StoredSection[];
  sectionsLoading: boolean;
  detailError?: string;
  portraits: AuthorPortraitSummary[];
  portraitsLoading: boolean;
  portraitsError?: string;
  onRefreshPortraits: () => void;
  onUploadPortrait: (params: {
    speakerId: AuthorSpeakerId;
    file: File;
    imageAlt?: string;
    imageCredit?: string;
  }) => Promise<void>;
  onRemovePortrait: (speakerId: AuthorSpeakerId) => Promise<void>;
  onStatusFilterChange: (status: '' | DocumentStatus) => void;
  onCategoryFilterChange: (categorySlug: string) => void;
  onRefresh: () => void;
  onSelectDocument: (documentId: string | null) => void;
  onSelectVersion: (documentId: string, versionId: string) => void;
  onRequestPublishDraft: (doc: CatalogDocument, version: DocumentVersion) => void;
  onUpdateDocumentMetadata: (params: {
    documentId: string;
    metadata: EditableDocumentMetadata;
    status: DocumentStatus;
  }) => Promise<void>;
  onRequestSetDocumentStatus: (
    doc: CatalogDocument,
    nextStatus: DocumentStatus
  ) => void;
  onSaveNewVersionDraft: (params: {
    documentId: string;
    versionLabel: string;
    effectiveDate: string;
    changeNote?: string;
    sourceReference?: string;
    sections: DocumentSectionInput[];
    onProgress?: (label: string) => void;
  }) => Promise<void>;
}

type CatalogDetailTab = 'overview' | 'edit_metadata' | 'edit_content';

const DESTINATION_HEADER_COPY: Record<
  string,
  { title: string; subtitle: string }
> = {
  '': {
    title: 'Biblioteca editorial',
    subtitle:
      'Explora los seis destinos oficiales de ComunDoc Android, edita metadatos sin duplicar y versiona el contenido con seguridad.',
  },
  partido: {
    title: 'Partido',
    subtitle:
      'Documentos rectores y vida interna del Partido con acceso directo en ComunDoc Android.',
  },
  congresos_y_plenos: {
    title: 'Congresos y Plenos',
    subtitle:
      'Agrupado por Congresos I–VIII del PCC y Plenos explícitos con período intercongreso.',
  },
  discursos: {
    title: 'Discursos',
    subtitle:
      'Organizado por los tres oradores canónicos con sus etiquetas y retratos oficiales sincronizados.',
  },
  legislacion: {
    title: 'Legislación',
    subtitle:
      'La Constitución encabeza el apartado como primera tarjeta, seguida de Leyes, Decretos-Leyes, Decretos y Resoluciones.',
  },
  transformaciones_economicas_sociales: {
    title: 'Transformaciones Económicas y Sociales',
    subtitle:
      'Documento maestro único con estructura verificada de 23 ejes temáticos y 176 medidas.',
  },
  materiales_de_estudio: {
    title: 'Materiales de Estudio',
    subtitle:
      'Guías, cuadernos y materiales formativos con acceso directo en Biblioteca móvil.',
  },
};

function statusToneClass(status?: string): string {
  switch (status) {
    case 'publicado':
      return 'text-[#176A45]';
    case 'borrador':
      return 'text-[#8A5306]';
    case 'archivado':
      return 'text-[#667080]';
    default:
      return 'text-[#4C586A]';
  }
}

function documentToEditableMetadata(
  doc: CatalogDocument
): EditableDocumentMetadata {
  return {
    categorySlug: doc.categorySlug || '',
    title: doc.title || '',
    subtitle: doc.subtitle || '',
    summary: doc.summary || '',
    author: doc.author || '',
    topic: doc.topic || '',
    documentCode: doc.documentCode || '',
    documentType: doc.documentType || '',
    congressOrPlenum: doc.congressOrPlenum || '',
    legislationStatus: doc.legislationStatus || '',
    externalKey: doc.externalKey || '',
    verificationStatus: doc.verificationStatus || 'pending_verification',
    reuseAuthorization: doc.reuseAuthorization || 'pending_check',
    sourceName: doc.sourceName || '',
    sourceUrl: doc.sourceUrl || '',
    sourceReference: doc.sourceReference || '',
    publishedDate: doc.publishedDate || '',
    versionLabel: doc.currentVersionLabel || doc.versionLabel || 'v1.0',
    changeNote: '',
    tagsText: Array.isArray(doc.tags) ? doc.tags.join(', ') : '',
    sortOrderText:
      typeof doc.sortOrder === 'number' ? String(doc.sortOrder) : '0',
    pageCountText:
      typeof doc.pageCount === 'number' ? String(doc.pageCount) : '',
    extractionMethod: 'txt_utf8',
  };
}

function suggestNextVersionLabel(currentLabel?: string): string {
  const clean = (currentLabel || 'v1.0').trim();
  const match = clean.match(/^(v?)(\d+)\.(\d+)$/i);
  if (match) {
    return `${match[1] || 'v'}${match[2]}.${Number(match[3]) + 1}`;
  }
  return `${clean}-rev`;
}

export function CatalogView({
  categories,
  categoriesLoaded,
  categoriesError,
  missingCategoryLabels,
  onOpenInitializeCategories,
  documents,
  loading,
  error,
  statusFilter,
  categoryFilter,
  selectedDocumentId,
  versions,
  versionsLoading,
  selectedVersionId,
  sections,
  sectionsLoading,
  detailError,
  portraits,
  portraitsLoading,
  portraitsError,
  onRefreshPortraits,
  onUploadPortrait,
  onRemovePortrait,
  onStatusFilterChange,
  onCategoryFilterChange,
  onRefresh,
  onSelectDocument,
  onSelectVersion,
  onRequestPublishDraft,
  onUpdateDocumentMetadata,
  onRequestSetDocumentStatus,
  onSaveNewVersionDraft,
}: CatalogViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [detailTab, setDetailTab] = useState<CatalogDetailTab>('overview');
  const [showPortraitsPanel, setShowPortraitsPanel] = useState(false);

  // Subfiltros contextuales coherentes con ComunDoc Android
  const [legislationSubtypeFilter, setLegislationSubtypeFilter] = useState('');
  const [congressKindFilter, setCongressKindFilter] = useState<
    '' | 'congreso' | 'pleno'
  >('');
  const [speakerFilter, setSpeakerFilter] = useState('');

  // Resetear subfiltros al cambiar de destino
  useEffect(() => {
    setLegislationSubtypeFilter('');
    setCongressKindFilter('');
    setSpeakerFilter('');
  }, [categoryFilter]);

  // Estado de edición de metadatos del documento existente
  const [editMeta, setEditMeta] = useState<EditableDocumentMetadata | null>(
    null
  );
  const [metaSaving, setMetaSaving] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);
  const [metaSuccess, setMetaSuccess] = useState<string | null>(null);

  // Estado del borrador local de contenido para crear una NUEVA versión
  const [draftSections, setDraftSections] = useState<DocumentSectionInput[]>(
    []
  );
  const [draftInitializedFor, setDraftInitializedFor] = useState<string | null>(
    null
  );
  const [newVersionLabel, setNewVersionLabel] = useState('');
  const [newEffectiveDate, setNewEffectiveDate] = useState(() =>
    new Date().toISOString().slice(0, 10)
  );
  const [newChangeNote, setNewChangeNote] = useState('');
  const [newSourceReference, setNewSourceReference] = useState('');
  const [showDraftMobilePreview, setShowDraftMobilePreview] = useState(false);
  const [versionSaving, setVersionSaving] = useState(false);
  const [versionProgress, setVersionProgress] = useState<string | null>(null);
  const [versionError, setVersionError] = useState<string | null>(null);
  const [versionSuccess, setVersionSuccess] = useState<string | null>(null);
  const txtReloadRef = useRef<HTMLInputElement>(null);

  const allowedCategorySlugs = useMemo(
    () => categories.map((c) => c.slug),
    [categories]
  );

  // Filtrado coherente con destino Android + Constitución primera en Legislación
  const filteredDocuments = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    const filtered = documents.filter((doc) => {
      if (categoryFilter && doc.categorySlug !== categoryFilter) {
        return false;
      }
      if (statusFilter && doc.status !== statusFilter) {
        return false;
      }

      if (categoryFilter === 'legislacion' && legislationSubtypeFilter) {
        if (legislationSubtypeFilter === 'Constitución') {
          if (
            !isExactConstitutionDocument({
              categorySlug: doc.categorySlug,
              documentType: doc.documentType,
              title: doc.title,
              tags: doc.tags,
            })
          ) {
            return false;
          }
        } else {
          const normSub = normalizeLegislationSubtype(doc.documentType);
          if (normSub !== legislationSubtypeFilter) {
            return false;
          }
        }
      }

      if (categoryFilter === 'congresos_y_plenos' && congressKindFilter) {
        const probe = `${doc.congressOrPlenum || ''} ${doc.documentType || ''} ${doc.title}`.toLowerCase();
        const isPlenum = probe.includes('pleno');
        if (congressKindFilter === 'pleno' && !isPlenum) return false;
        if (congressKindFilter === 'congreso' && isPlenum) return false;
      }

      if (categoryFilter === 'discursos' && speakerFilter) {
        const sp = resolveCanonicalSpeakerFromText(doc.author);
        if (sp?.speakerId !== speakerFilter) return false;
      }

      if (!query) return true;
      const hay = [
        doc.title,
        doc.subtitle,
        doc.author,
        doc.documentCode,
        doc.documentType,
        doc.congressOrPlenum,
        doc.sourceName,
        doc.categorySlug,
        ...(doc.tags ?? []),
        getDocumentId(doc),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });

    // Orden fiel a Android: Constitución siempre primera en Legislación; 23 ejes maestro primero en Transformaciones
    return [...filtered].sort((a, b) => {
      if (categoryFilter === 'legislacion' || categoryFilter === '') {
        const aConst = isExactConstitutionDocument({
          categorySlug: a.categorySlug,
          documentType: a.documentType,
          title: a.title,
          tags: a.tags,
        });
        const bConst = isExactConstitutionDocument({
          categorySlug: b.categorySlug,
          documentType: b.documentType,
          title: b.title,
          tags: b.tags,
        });
        if (categoryFilter === 'legislacion' && aConst !== bConst) {
          return aConst ? -1 : 1;
        }
      }
      if (categoryFilter === 'transformaciones_economicas_sociales') {
        const aMaster = isTransformationsMasterDocument({
          categorySlug: a.categorySlug,
          title: a.title,
          tags: a.tags,
        });
        const bMaster = isTransformationsMasterDocument({
          categorySlug: b.categorySlug,
          title: b.title,
          tags: b.tags,
        });
        if (aMaster !== bMaster) return aMaster ? -1 : 1;
      }
      const orderDiff = (a.sortOrder ?? 0) - (b.sortOrder ?? 0);
      if (orderDiff !== 0) return orderDiff;
      return (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0);
    });
  }, [
    documents,
    categoryFilter,
    statusFilter,
    legislationSubtypeFilter,
    congressKindFilter,
    speakerFilter,
    searchTerm,
  ]);

  const selectedDocument = useMemo(
    () =>
      selectedDocumentId
        ? documents.find((d) => getDocumentId(d) === selectedDocumentId)
        : undefined,
    [documents, selectedDocumentId]
  );

  // Sincronizar formulario de edición cuando cambia el documento seleccionado
  useEffect(() => {
    if (!selectedDocument) {
      setEditMeta(null);
      setMetaError(null);
      setMetaSuccess(null);
      setDraftSections([]);
      setDraftInitializedFor(null);
      setVersionError(null);
      setVersionSuccess(null);
      return;
    }
    setEditMeta(documentToEditableMetadata(selectedDocument));
    setMetaError(null);
    setMetaSuccess(null);
    setNewVersionLabel(
      suggestNextVersionLabel(
        selectedDocument.currentVersionLabel || selectedDocument.versionLabel
      )
    );
    setNewSourceReference(selectedDocument.sourceReference || '');
    setNewChangeNote('');
    setVersionError(null);
    setVersionSuccess(null);
    setDraftInitializedFor(null);
  }, [selectedDocument]);

  // Inicializar secciones locales del editor cuando se cargan las secciones de la versión activa
  useEffect(() => {
    if (!selectedDocumentId || !selectedVersionId || sectionsLoading) return;
    const key = `${selectedDocumentId}:${selectedVersionId}`;
    if (draftInitializedFor === key) return;
    setDraftSections(
      sections.map((s, idx) => ({
        orderIndex: idx,
        heading: s.heading,
        body: s.body,
        pageReference: s.pageReference,
        hierarchyLevel: s.hierarchyLevel || 'section',
      }))
    );
    setDraftInitializedFor(key);
  }, [
    selectedDocumentId,
    selectedVersionId,
    sections,
    sectionsLoading,
    draftInitializedFor,
  ]);

  const selectedDocDestination = useMemo(() => {
    if (!selectedDocument) return null;
    return describeMobileDestination(
      {
        categorySlug: selectedDocument.categorySlug,
        title: selectedDocument.title,
        documentType: selectedDocument.documentType,
        congressOrPlenum: selectedDocument.congressOrPlenum,
        legislationStatus: selectedDocument.legislationStatus,
        author: selectedDocument.author,
        tags: selectedDocument.tags,
      },
      portraits
    );
  }, [selectedDocument, portraits]);

  const selectedDocProfile = useMemo(() => {
    if (!selectedDocument) return 'generic' as const;
    return resolveStructuralProfileForMetadata({
      categorySlug: selectedDocument.categorySlug || '',
      documentType: selectedDocument.documentType || '',
      title: selectedDocument.title || '',
      tagsText: (selectedDocument.tags ?? []).join(', '),
    });
  }, [selectedDocument]);

  const draftRecalc = useMemo(
    () => recalculateParsedSections(draftSections, selectedDocProfile),
    [draftSections, selectedDocProfile]
  );

  const metaValidation = useMemo(() => {
    if (!editMeta) return { errors: [], warnings: [] };
    return validateEditableMetadata(editMeta, allowedCategorySlugs, {
      requireVersionLabel: false,
    });
  }, [editMeta, allowedCategorySlugs]);

  const headerCopy =
    DESTINATION_HEADER_COPY[categoryFilter] || DESTINATION_HEADER_COPY[''];

  const portraitsBySpeaker = useMemo(
    () => new Map(portraits.map((p) => [p.speakerId, p])),
    [portraits]
  );

  const handleSaveMetadata = async () => {
    if (!selectedDocumentId || !selectedDocument || !editMeta) return;
    if (metaValidation.errors.length > 0) {
      setMetaError(metaValidation.errors[0]);
      return;
    }
    setMetaSaving(true);
    setMetaError(null);
    setMetaSuccess(null);
    try {
      // Mantiene el estado vigente del documento para impedir despublicar por accidente
      const preservedStatus: DocumentStatus =
        selectedDocument.status === 'publicado' ||
        selectedDocument.status === 'archivado' ||
        selectedDocument.status === 'borrador'
          ? selectedDocument.status
          : 'borrador';
      await onUpdateDocumentMetadata({
        documentId: selectedDocumentId,
        metadata: editMeta,
        status: preservedStatus,
      });
      setMetaSuccess(
        'Metadatos actualizados en Convex sin duplicar el documento ni alterar su estado de publicación.'
      );
    } catch (err) {
      setMetaError(
        err instanceof Error
          ? err.message
          : 'No se pudieron actualizar los metadatos.'
      );
    } finally {
      setMetaSaving(false);
    }
  };

  const handleReloadTxtIntoDraft = async (file: File | undefined) => {
    if (!file) return;
    setVersionError(null);
    setVersionSuccess(null);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const rawText = decodeUtf8Strict(bytes);
      const parsed = parseDocumentText(rawText, file.name, {
        forcedProfile: selectedDocProfile,
      });
      setDraftSections(
        parsed.sections.map((s, idx) => ({
          orderIndex: idx,
          heading: s.heading,
          body: s.body,
          pageReference: s.pageReference,
          hierarchyLevel: s.hierarchyLevel,
        }))
      );
      setVersionSuccess(
        `Se cargaron ${parsed.sections.length} secciones en borrador local desde "${file.name}". Revisa antes de guardar la nueva versión.`
      );
    } catch (err) {
      setVersionError(
        err instanceof TypeError
          ? 'El archivo TXT no está codificado en UTF-8 válido.'
          : err instanceof Error
            ? err.message
            : 'No se pudo leer el archivo TXT.'
      );
    }
  };

  const handleSaveNewVersion = async () => {
    if (!selectedDocumentId) return;
    const label = newVersionLabel.trim();
    if (!label) {
      setVersionError('Indica una etiqueta para la nueva versión (ej. v1.1).');
      return;
    }
    const blockingErrors = draftRecalc.issues.filter((i) => i.level === 'error');
    if (blockingErrors.length > 0) {
      setVersionError(blockingErrors[0].message);
      return;
    }
    setVersionSaving(true);
    setVersionError(null);
    setVersionSuccess(null);
    setVersionProgress('Creando versión borrador...');
    try {
      await onSaveNewVersionDraft({
        documentId: selectedDocumentId,
        versionLabel: label,
        effectiveDate:
          newEffectiveDate.trim() || new Date().toISOString().slice(0, 10),
        changeNote: newChangeNote.trim() || undefined,
        sourceReference: newSourceReference.trim() || undefined,
        sections: draftRecalc.sections.map((s, idx) => ({
          orderIndex: idx,
          heading: s.heading.trim(),
          body: s.body,
          pageReference: s.pageReference,
          hierarchyLevel: s.hierarchyLevel,
        })),
        onProgress: (msg) => setVersionProgress(msg),
      });
      setVersionSuccess(
        `Nueva versión borrador "${label}" creada con ${draftRecalc.sections.length} sección(es). La versión publicada anterior permanece intacta hasta que decidas publicar esta.`
      );
      setNewVersionLabel(suggestNextVersionLabel(label));
      setNewChangeNote('');
    } catch (err) {
      setVersionError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la nueva versión.'
      );
    } finally {
      setVersionSaving(false);
      setVersionProgress(null);
    }
  };

  const hasSelectedDoc = Boolean(selectedDocumentId && selectedDocument);

  return (
    <div className="space-y-5">
      {/* Encabezado contextual por destino (oculto en móvil cuando el detalle está abierto a pantalla completa) */}
      <div
        className={`flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD2] pb-4 ${
          hasSelectedDoc ? 'hidden lg:flex' : 'flex'
        }`}
      >
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
            Biblioteca · ComunDoc Android
          </p>
          <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E]">
            {headerCopy.title}
          </h1>
          <p className="mt-1 text-sm text-[#4C586A]">{headerCopy.subtitle}</p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {categoryFilter === 'discursos' && (
            <button
              type="button"
              onClick={() => setShowPortraitsPanel((v) => !v)}
              className={`inline-flex min-h-[38px] items-center gap-1.5 border px-3.5 py-2 text-xs font-medium transition-colors ${
                showPortraitsPanel
                  ? 'border-[#0C3168] bg-[#EDF2F8] text-[#0C3168]'
                  : 'border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]'
              }`}
            >
              <User className="h-3.5 w-3.5" />
              {showPortraitsPanel
                ? 'Ocultar editor de retratos'
                : 'Gestionar retratos de oradores'}
            </button>
          )}

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3.5 py-2 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>
      </div>

      {/* Alertas de categorías o carga */}
      {categoriesError && (
        <div
          role="alert"
          className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          {categoriesError}
        </div>
      )}

      {!categoriesError && categoriesLoaded && missingCategoryLabels.length > 0 && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-3 text-sm text-[#6B4105]"
        >
          <div className="space-y-0.5">
            <p className="font-semibold text-[#17202E]">
              Faltan {missingCategoryLabels.length} categoría(s) oficial(es) en Convex
            </p>
            <p className="text-xs text-[#4C586A]">
              {missingCategoryLabels.join(', ')}.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenInitializeCategories}
            className="min-h-[36px] bg-[#0C3168] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#09244D]"
          >
            Inicializar categorías
          </button>
        </div>
      )}

      {error && (
        <div
          role="alert"
          className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          {error}
        </div>
      )}

      {/* Franja de oradores en Discursos (coherente con tarjetas Android) */}
      {categoryFilter === 'discursos' && !hasSelectedDoc && (
        <section
          aria-label="Oradores canónicos de Discursos"
          className="border border-[#E2DDD2] bg-white"
        >
          <div className="grid grid-cols-1 divide-y divide-[#E2DDD2] sm:grid-cols-3 sm:divide-x sm:divide-y-0">
            {CANONICAL_SPEAKERS.map((sp) => {
              const portrait = portraitsBySpeaker.get(sp.speakerId);
              const count = documents.filter(
                (d) =>
                  d.categorySlug === 'discursos' &&
                  resolveCanonicalSpeakerFromText(d.author)?.speakerId ===
                    sp.speakerId
              ).length;
              const isActive = speakerFilter === sp.speakerId;

              return (
                <button
                  key={sp.speakerId}
                  type="button"
                  onClick={() =>
                    setSpeakerFilter((cur) =>
                      cur === sp.speakerId ? '' : sp.speakerId
                    )
                  }
                  className={`flex items-center gap-3.5 px-4 py-3.5 text-left transition-colors ${
                    isActive ? 'bg-[#EDF2F8]' : 'hover:bg-[#FAF8F4]'
                  }`}
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden border border-[#E2DDD2] bg-[#FAF8F4]">
                    {portrait?.hasPortrait && portrait.imageUrl ? (
                      <img
                        src={portrait.imageUrl}
                        alt={portrait.imageAlt || `Retrato de ${sp.displayName}`}
                        referrerPolicy="no-referrer"
                        className="h-full w-full object-cover"
                      />
                    ) : (
                      <User className="h-5 w-5 text-[#667080]" />
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p
                      className={`truncate text-sm font-semibold ${
                        isActive ? 'text-[#0C3168]' : 'text-[#17202E]'
                      }`}
                    >
                      {sp.displayName}
                    </p>
                    <p className="mt-0.5 text-xs text-[#4C586A]">
                      <span className="font-mono tabular-nums">{count}</span>{' '}
                      discurso{count === 1 ? '' : 's'}
                      {' · '}
                      <span
                        className={
                          portrait?.hasPortrait
                            ? 'text-[#176A45]'
                            : 'text-[#8A5306]'
                        }
                      >
                        {portrait?.hasPortrait ? 'Con retrato' : 'Sin retrato'}
                      </span>
                    </p>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Panel editable de retratos (en Discursos si el usuario lo despliega) */}
      {categoryFilter === 'discursos' && showPortraitsPanel && (
        <SpeakerPortraitsPanel
          portraits={portraits}
          loading={portraitsLoading}
          error={portraitsError}
          onRefresh={onRefreshPortraits}
          onUploadPortrait={onUploadPortrait}
          onRemovePortrait={onRemovePortrait}
        />
      )}

      {/* Workspace Maestro-Detalle: lista a la izquierda + inspector amplio a la derecha en escritorio; detalle a pantalla completa en móvil */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        {/* COLUMNA MAESTRA: filtros + lista editorial */}
        <section
          aria-label="Listado editorial de documentos"
          className={`border border-[#E2DDD2] bg-white lg:col-span-5 ${
            hasSelectedDoc ? 'hidden lg:block' : 'block'
          }`}
        >
          {/* Barra de búsqueda y filtros */}
          <div className="space-y-3 border-b border-[#E2DDD2] bg-[#FAF8F4] p-4">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#667080]" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar título, autor, norma o etiqueta..."
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white py-2 pr-3 pl-9 text-sm text-[#17202E] placeholder:text-[#667080]"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Filtro de estado */}
              <div
                role="group"
                aria-label="Filtrar por estado"
                className="flex flex-wrap items-center gap-1 bg-[#F3EFE7] p-1"
              >
                {(
                  [
                    { value: '', label: 'Todos' },
                    { value: 'publicado', label: 'Publicados' },
                    { value: 'borrador', label: 'Borradores' },
                    { value: 'archivado', label: 'Archivados' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value || 'all'}
                    type="button"
                    onClick={() => onStatusFilterChange(opt.value)}
                    className={`min-h-[32px] whitespace-nowrap px-2.5 py-1 text-xs font-medium transition-colors ${
                      statusFilter === opt.value
                        ? 'bg-white text-[#0C3168]'
                        : 'text-[#4C586A] hover:text-[#17202E]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>

              {/* Selector de destino visible en pantallas estrechas o vista global */}
              <select
                aria-label="Filtrar por destino de Biblioteca"
                value={categoryFilter}
                onChange={(e) => onCategoryFilterChange(e.target.value)}
                className="min-h-[36px] border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs text-[#17202E] lg:hidden"
              >
                <option value="">Todos los destinos</option>
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name || cat.title || cat.slug}
                  </option>
                ))}
              </select>
            </div>

            {/* Subfiltros contextuales coherentes con Android */}
            {categoryFilter === 'legislacion' && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E2DDD2] pt-2.5">
                <button
                  type="button"
                  onClick={() => setLegislationSubtypeFilter('')}
                  className={`min-h-[30px] border px-2.5 py-1 text-[11px] font-medium ${
                    legislationSubtypeFilter === ''
                      ? 'border-[#0C3168] bg-[#EDF2F8] text-[#0C3168]'
                      : 'border-[#E2DDD2] bg-white text-[#4C586A] hover:text-[#17202E]'
                  }`}
                >
                  Todas las normas
                </button>
                {LEGISLATION_SUBTYPES.map((sub) => (
                  <button
                    key={sub}
                    type="button"
                    onClick={() =>
                      setLegislationSubtypeFilter((cur) =>
                        cur === sub ? '' : sub
                      )
                    }
                    className={`min-h-[30px] border px-2.5 py-1 text-[11px] font-medium ${
                      legislationSubtypeFilter === sub
                        ? 'border-[#0C3168] bg-[#EDF2F8] text-[#0C3168]'
                        : 'border-[#E2DDD2] bg-white text-[#4C586A] hover:text-[#17202E]'
                    }`}
                  >
                    {sub}
                  </button>
                ))}
              </div>
            )}

            {categoryFilter === 'congresos_y_plenos' && (
              <div className="flex flex-wrap items-center gap-1.5 border-t border-[#E2DDD2] pt-2.5">
                {(
                  [
                    { value: '', label: 'Todos' },
                    { value: 'congreso', label: 'Congresos I–VIII' },
                    { value: 'pleno', label: 'Plenos' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.value || 'all-cp'}
                    type="button"
                    onClick={() => setCongressKindFilter(opt.value)}
                    className={`min-h-[30px] border px-2.5 py-1 text-[11px] font-medium ${
                      congressKindFilter === opt.value
                        ? 'border-[#0C3168] bg-[#EDF2F8] text-[#0C3168]'
                        : 'border-[#E2DDD2] bg-white text-[#4C586A] hover:text-[#17202E]'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <div className="flex items-center justify-between text-[11px] text-[#667080]">
              <span className="font-mono tabular-nums">
                {filteredDocuments.length} documento
                {filteredDocuments.length === 1 ? '' : 's'}
              </span>
              {(searchTerm ||
                statusFilter ||
                legislationSubtypeFilter ||
                congressKindFilter ||
                speakerFilter) && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm('');
                    onStatusFilterChange('');
                    setLegislationSubtypeFilter('');
                    setCongressKindFilter('');
                    setSpeakerFilter('');
                  }}
                  className="font-medium text-[#0C3168] hover:underline"
                >
                  Limpiar filtros
                </button>
              )}
            </div>
          </div>

          {/* Lista scannable */}
          {loading && documents.length === 0 ? (
            <div className="divide-y divide-[#E2DDD2]" aria-busy="true">
              {[1, 2, 3, 4, 5].map((row) => (
                <div key={row} className="space-y-2 px-4 py-4">
                  <div className="h-4 w-3/4 bg-[#F3EFE7]" />
                  <div className="h-3 w-1/2 bg-[#F3EFE7]" />
                </div>
              ))}
            </div>
          ) : filteredDocuments.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <BookOpen className="mx-auto h-6 w-6 text-[#667080]" />
              <p className="mt-2 text-sm font-medium text-[#17202E]">
                No hay documentos con este filtro
              </p>
              <p className="mt-1 text-xs text-[#667080]">
                Ajusta el estado, la búsqueda o selecciona otro destino en la barra lateral.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2DDD2]">
              {filteredDocuments.map((doc) => {
                const id = getDocumentId(doc);
                const isSelected = id === selectedDocumentId;
                const isConst = isExactConstitutionDocument({
                  categorySlug: doc.categorySlug,
                  documentType: doc.documentType,
                  title: doc.title,
                  tags: doc.tags,
                });
                const isMaster23 = isTransformationsMasterDocument({
                  categorySlug: doc.categorySlug,
                  title: doc.title,
                  tags: doc.tags,
                });
                const dest = describeMobileDestination(
                  {
                    categorySlug: doc.categorySlug,
                    title: doc.title,
                    documentType: doc.documentType,
                    congressOrPlenum: doc.congressOrPlenum,
                    legislationStatus: doc.legislationStatus,
                    author: doc.author,
                    tags: doc.tags,
                  },
                  portraits
                );

                return (
                  <li key={id || doc.title}>
                    <button
                      type="button"
                      onClick={() => {
                        setDetailTab('overview');
                        onSelectDocument(id);
                      }}
                      className={`w-full px-4 py-3.5 text-left transition-colors ${
                        isSelected
                          ? 'bg-[#EDF2F8]'
                          : 'bg-white hover:bg-[#FAF8F4]'
                      }`}
                    >
                      {isConst && (
                        <p className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#C9363F]">
                          <Scale className="h-3 w-3" />
                          1.ª tarjeta de Legislación · Constitución
                        </p>
                      )}
                      {isMaster23 && (
                        <p className="mb-1 inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0C3168]">
                          <TrendingUp className="h-3 w-3" />
                          Documento maestro · 23 ejes temáticos
                        </p>
                      )}

                      <div className="flex items-start justify-between gap-3">
                        <p
                          className={`text-sm font-semibold leading-snug ${
                            isSelected ? 'text-[#0C3168]' : 'text-[#17202E]'
                          }`}
                        >
                          {doc.title}
                        </p>
                        <span
                          className={`shrink-0 text-xs font-semibold ${statusToneClass(doc.status)}`}
                        >
                          {statusLabel(doc.status)}
                        </span>
                      </div>

                      <p className="mt-1 truncate text-xs text-[#4C586A]">
                        <span>{dest.primarySlot}</span>
                        {(doc.currentVersionLabel || doc.versionLabel) && (
                          <span className="font-mono">
                            {' · '}
                            {doc.currentVersionLabel || doc.versionLabel}
                          </span>
                        )}
                      </p>

                      {(doc.author || doc.publishedDate) && (
                        <p className="mt-0.5 truncate text-[11px] text-[#667080]">
                          {[doc.author, doc.publishedDate]
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      )}

                      {dest.warnings.length > 0 && (
                        <p className="mt-1 flex items-center gap-1 text-[11px] font-medium text-[#8A5306]">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span className="truncate">{dest.warnings[0]}</span>
                        </p>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* COLUMNA INSPECTOR AMPLIO (escritorio) / DETALLE COMPLETO (móvil) */}
        <section
          aria-label="Inspector editorial del documento"
          className={`lg:col-span-7 ${
            hasSelectedDoc ? 'block' : 'hidden lg:block'
          }`}
        >
          {!hasSelectedDoc || !selectedDocument ? (
            <div className="flex min-h-[420px] flex-col items-center justify-center border border-[#E2DDD2] bg-white px-8 py-16 text-center">
              <FileText className="h-8 w-8 text-[#667080]" />
              <h2 className="font-editorial mt-3 text-lg font-bold text-[#17202E]">
                Selecciona un documento para inspeccionarlo
              </h2>
              <p className="mt-1.5 max-w-md text-sm text-[#4C586A]">
                Aquí verás su ubicación exacta en ComunDoc Android, el historial de versiones, la vista previa móvil fiel y los editores de metadatos y contenido.
              </p>
            </div>
          ) : (
            <div className="border border-[#E2DDD2] bg-white">
              {/* Botón de regreso visible en móvil/tablet */}
              <div className="flex items-center justify-between border-b border-[#E2DDD2] bg-[#FAF8F4] px-4 py-2.5 lg:hidden">
                <button
                  type="button"
                  onClick={() => onSelectDocument(null)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 text-xs font-semibold text-[#0C3168]"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Volver a Biblioteca
                </button>
                <span
                  className={`text-xs font-semibold ${statusToneClass(selectedDocument.status)}`}
                >
                  {statusLabel(selectedDocument.status)}
                </span>
              </div>

              {/* Cabecera del inspector */}
              <div className="space-y-4 border-b border-[#E2DDD2] px-5 py-4 sm:px-6">
                <div className="flex items-start justify-between gap-4">
                  <div className="min-w-0 space-y-1">
                    <h2 className="font-editorial text-xl font-bold leading-snug text-[#17202E]">
                      {selectedDocument.title}
                    </h2>
                    <p className="text-xs text-[#4C586A]">
                      <span>
                        {getCategoryLabel(
                          selectedDocument.categorySlug,
                          categories
                        )}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span
                        className={`font-semibold ${statusToneClass(selectedDocument.status)}`}
                      >
                        {statusLabel(selectedDocument.status)}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono">
                        {selectedDocument.currentVersionLabel ||
                          selectedDocument.versionLabel ||
                          'v1.0'}
                      </span>
                      <span aria-hidden="true"> · </span>
                      <span className="font-mono text-[11px] text-[#667080]">
                        Orden {selectedDocument.sortOrder ?? 0}
                      </span>
                    </p>
                    {selectedDocument.sourceUrl &&
                      isSafeHttpUrl(selectedDocument.sourceUrl) && (
                        <p className="pt-0.5 text-xs">
                          <a
                            href={selectedDocument.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="break-all text-[#0C3168] hover:underline"
                          >
                            {selectedDocument.sourceUrl}
                          </a>
                        </p>
                      )}
                  </div>

                  <button
                    type="button"
                    onClick={() => onSelectDocument(null)}
                    aria-label="Cerrar inspector"
                    className="hidden h-9 w-9 shrink-0 items-center justify-center border border-[#E2DDD2] text-[#4C586A] transition-colors hover:bg-[#F3EFE7] hover:text-[#17202E] lg:inline-flex"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Acciones de estado con confirmación explícita */}
                <div className="flex flex-wrap items-center gap-2">
                  {selectedDocument.status !== 'publicado' && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestSetDocumentStatus(selectedDocument, 'publicado')
                      }
                      className="min-h-[36px] bg-[#176A45] px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#125536]"
                    >
                      Publicar documento
                    </button>
                  )}
                  {selectedDocument.status === 'publicado' && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestSetDocumentStatus(selectedDocument, 'borrador')
                      }
                      className="min-h-[36px] border border-[#8A5306] bg-white px-3.5 py-1.5 text-xs font-medium text-[#8A5306] transition-colors hover:bg-[#FBF4E7]"
                    >
                      Pasar a borrador...
                    </button>
                  )}
                  {selectedDocument.status !== 'archivado' && (
                    <button
                      type="button"
                      onClick={() =>
                        onRequestSetDocumentStatus(selectedDocument, 'archivado')
                      }
                      className="min-h-[36px] border border-[#C9C2B3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#4C586A] transition-colors hover:bg-[#F3EFE7] hover:text-[#17202E]"
                    >
                      Archivar...
                    </button>
                  )}
                </div>
              </div>

              {detailError && (
                <div
                  role="alert"
                  className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-6 py-3 text-xs text-[#8E1F27]"
                >
                  {detailError}
                </div>
              )}

              {metaError && (
                <div
                  role="alert"
                  className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-6 py-3 text-xs text-[#8E1F27]"
                >
                  {metaError}
                </div>
              )}

              {metaSuccess && (
                <div
                  role="status"
                  className="border-b border-[#176A45]/25 bg-[#ECF6F0] px-6 py-3 text-xs text-[#176A45]"
                >
                  {metaSuccess}
                </div>
              )}

              {/* Pestañas internas del inspector */}
              <div
                role="tablist"
                aria-label="Secciones del inspector del documento"
                className="flex flex-nowrap items-center gap-4 overflow-x-auto border-b border-[#E2DDD2] bg-[#FAF8F4] px-4 sm:gap-5 sm:px-6"
              >
                {(
                  [
                    {
                      id: 'overview',
                      label: 'Versiones y vista móvil',
                      shortLabel: 'Versiones y móvil',
                    },
                    {
                      id: 'edit_metadata',
                      label: 'Metadatos y destino',
                      shortLabel: 'Metadatos',
                    },
                    {
                      id: 'edit_content',
                      label: 'Nueva versión de contenido',
                      shortLabel: 'Nueva versión',
                    },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={detailTab === t.id}
                    onClick={() => setDetailTab(t.id)}
                    className={`relative min-h-[44px] shrink-0 whitespace-nowrap py-3 text-xs font-semibold transition-colors sm:text-sm ${
                      detailTab === t.id
                        ? 'text-[#0C3168]'
                        : 'text-[#4C586A] hover:text-[#17202E]'
                    }`}
                  >
                    <span className="sm:hidden">{t.shortLabel}</span>
                    <span className="hidden sm:inline">{t.label}</span>
                    {detailTab === t.id && (
                      <span
                        aria-hidden="true"
                        className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0C3168]"
                      />
                    )}
                  </button>
                ))}
              </div>

              {/* TAB 1: Versiones y vista previa móvil */}
              {detailTab === 'overview' && (
                <div className="space-y-6 p-5 sm:p-6">
                  {selectedDocDestination && (
                    <div className="border border-[#E2DDD2] bg-[#FAF8F4] px-4 py-3.5 text-xs">
                      <p className="inline-flex items-center gap-1.5 font-semibold text-[#0C3168]">
                        <Smartphone className="h-3.5 w-3.5" />
                        Destino real en ComunDoc Android
                      </p>
                      <p className="mt-1 text-sm font-semibold text-[#17202E]">
                        {selectedDocDestination.primarySlot}
                      </p>
                      <p className="mt-0.5 text-[#4C586A]">
                        {selectedDocDestination.detailLine}
                      </p>
                      {selectedDocDestination.warnings.length > 0 && (
                        <ul className="mt-2 list-disc space-y-0.5 pl-4 text-[#8A5306]">
                          {selectedDocDestination.warnings.map((w, idx) => (
                            <li key={`dw-${idx}`}>{w}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}

                  <div>
                    <h3 className="mb-3 text-sm font-semibold text-[#17202E]">
                      Historial de versiones ({versions.length})
                    </h3>

                    {versionsLoading ? (
                      <p className="text-xs text-[#4C586A]">
                        Cargando versiones...
                      </p>
                    ) : versions.length === 0 ? (
                      <p className="text-xs text-[#4C586A]">
                        No se devolvieron versiones para este documento.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#E2DDD2] border border-[#E2DDD2]">
                        {versions.map((ver) => {
                          const vid = getVersionId(ver);
                          const isSelectedVer = vid === selectedVersionId;
                          const isActiveInMobile = Boolean(
                            ver.isCurrent || ver.isActive
                          );
                          const canPublish =
                            ver.status !== 'publicado' || !isActiveInMobile;

                          return (
                            <div
                              key={vid}
                              className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-xs ${
                                isSelectedVer
                                  ? 'bg-[#EDF2F8]/70'
                                  : 'bg-white hover:bg-[#FAF8F4]'
                              }`}
                            >
                              <div className="min-w-0 space-y-0.5">
                                <p className="font-mono font-semibold text-[#17202E]">
                                  {ver.versionLabel || vid}
                                  {isActiveInMobile && (
                                    <span className="ml-2 font-sans text-[11px] font-semibold text-[#176A45]">
                                      Activa en móvil
                                    </span>
                                  )}
                                </p>
                                <p className="text-[#4C586A]">
                                  <span
                                    className={`font-medium ${statusToneClass(ver.status)}`}
                                  >
                                    {statusLabel(ver.status)}
                                  </span>
                                  <span> · </span>
                                  <span className="font-mono tabular-nums">
                                    {ver.effectiveDate ||
                                      formatDateTime(
                                        ver.publishedAt ?? ver.createdAt
                                      )}
                                  </span>
                                  {ver.changeNote && (
                                    <span> · {ver.changeNote}</span>
                                  )}
                                </p>
                              </div>

                              <div className="flex items-center gap-2.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    onSelectVersion(selectedDocumentId!, vid)
                                  }
                                  className="min-h-[34px] px-2 text-xs font-medium text-[#0C3168] hover:underline"
                                >
                                  Ver secciones
                                </button>
                                {canPublish && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onRequestPublishDraft(
                                        selectedDocument,
                                        ver
                                      )
                                    }
                                    className="min-h-[34px] bg-[#0C3168] px-3 py-1 text-xs font-medium text-white hover:bg-[#09244D]"
                                  >
                                    Publicar versión
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="space-y-2.5">
                    <h3 className="text-sm font-semibold text-[#17202E]">
                      Vista previa móvil de la versión seleccionada
                    </h3>
                    {sectionsLoading ? (
                      <p className="text-xs text-[#4C586A]">
                        Cargando secciones...
                      </p>
                    ) : (
                      <MobileStructurePreview
                        title={selectedDocument.title}
                        sections={sections}
                        profile={selectedDocProfile}
                        mobileDestinationSlot={
                          selectedDocDestination?.primarySlot
                        }
                      />
                    )}
                  </div>
                </div>
              )}

              {/* TAB 2: Editar metadatos sin alterar publicación ni duplicar */}
              {detailTab === 'edit_metadata' && editMeta && (
                <div className="space-y-5 p-5 sm:p-6">
                  {metaValidation.errors.length > 0 && (
                    <div className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-xs text-[#8E1F27]">
                      <p className="font-semibold">
                        Corrige los siguientes errores antes de guardar:
                      </p>
                      <ul className="mt-1 list-disc space-y-0.5 pl-4">
                        {metaValidation.errors.map((e, idx) => (
                          <li key={`me-${idx}`}>{e}</li>
                        ))}
                      </ul>
                    </div>
                  )}

                  <ContextualMetadataForm
                    idPrefix={`cat-edit-${selectedDocumentId}`}
                    metadata={editMeta}
                    categories={categories}
                    portraits={portraits}
                    disabled={metaSaving}
                    showImportFields={false}
                    onChange={(patch) =>
                      setEditMeta((prev) =>
                        prev ? { ...prev, ...patch } : prev
                      )
                    }
                  />

                  <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DDD2] pt-4">
                    <p className="text-xs text-[#4C586A]">
                      Guardar metadatos actualiza este documento en sitio y conserva su estado actual (
                      <strong className="text-[#17202E]">
                        {statusLabel(selectedDocument.status)}
                      </strong>
                      ).
                    </p>

                    <button
                      type="button"
                      disabled={metaSaving || metaValidation.errors.length > 0}
                      onClick={() => void handleSaveMetadata()}
                      className="inline-flex min-h-[40px] items-center gap-1.5 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-45"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {metaSaving
                        ? 'Guardando cambios...'
                        : 'Guardar metadatos'}
                    </button>
                  </div>
                </div>
              )}

              {/* TAB 3: Nueva versión de contenido en borrador */}
              {detailTab === 'edit_content' && (
                <div className="space-y-5 p-5 sm:p-6">
                  <div className="border border-[#0C3168]/20 bg-[#EDF2F8] px-4 py-3 text-xs text-[#17202E]">
                    <p className="font-semibold text-[#0C3168]">
                      Versionado seguro: la versión publicada nunca se modifica en sitio
                    </p>
                    <p className="mt-0.5 text-[#4C586A]">
                      Al guardar se crea una <strong>nueva versión borrador</strong>{' '}
                      asociada a este documento. Solo pasará a producción cuando confirmes su publicación.
                    </p>
                  </div>

                  {versionError && (
                    <div
                      role="alert"
                      className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-xs text-[#8E1F27]"
                    >
                      {versionError}
                    </div>
                  )}

                  {versionSuccess && (
                    <div
                      role="status"
                      className="border border-[#176A45]/25 bg-[#ECF6F0] px-4 py-3 text-xs text-[#176A45]"
                    >
                      {versionSuccess}
                    </div>
                  )}

                  <div className="grid grid-cols-1 gap-3.5 border border-[#E2DDD2] bg-[#FAF8F4] p-4 sm:grid-cols-2">
                    <div className="space-y-1">
                      <label
                        htmlFor="new-ver-label"
                        className="block text-xs font-semibold text-[#17202E]"
                      >
                        Nueva etiqueta de versión *
                      </label>
                      <input
                        id="new-ver-label"
                        type="text"
                        value={newVersionLabel}
                        disabled={versionSaving}
                        onChange={(e) => setNewVersionLabel(e.target.value)}
                        placeholder="v1.1"
                        className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-1.5 font-mono text-xs text-[#17202E]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="new-ver-date"
                        className="block text-xs font-semibold text-[#17202E]"
                      >
                        Fecha efectiva *
                      </label>
                      <input
                        id="new-ver-date"
                        type="text"
                        value={newEffectiveDate}
                        disabled={versionSaving}
                        onChange={(e) => setNewEffectiveDate(e.target.value)}
                        placeholder="AAAA-MM-DD"
                        className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-1.5 font-mono text-xs text-[#17202E]"
                      />
                    </div>

                    <div className="space-y-1">
                      <label
                        htmlFor="new-ver-note"
                        className="block text-xs font-medium text-[#17202E]"
                      >
                        Nota de cambio
                      </label>
                      <input
                        id="new-ver-note"
                        type="text"
                        value={newChangeNote}
                        disabled={versionSaving}
                        onChange={(e) => setNewChangeNote(e.target.value)}
                        placeholder="Corrección de artículos o encabezados"
                        className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs text-[#17202E]"
                      />
                    </div>

                    <div className="flex items-end">
                      <button
                        type="button"
                        disabled={versionSaving}
                        onClick={() => txtReloadRef.current?.click()}
                        className="inline-flex min-h-[38px] w-full items-center justify-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7]"
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        Cargar TXT revisado
                      </button>
                      <input
                        ref={txtReloadRef}
                        type="file"
                        accept=".txt,text/plain"
                        className="hidden"
                        onChange={(e) => {
                          const f = e.target.files?.[0];
                          void handleReloadTxtIntoDraft(f);
                          e.target.value = '';
                        }}
                      />
                    </div>
                  </div>

                  {draftRecalc.issues.length > 0 && (
                    <div className="border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-3 text-xs text-[#6B4105]">
                      <div className="flex items-start gap-2">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8A5306]" />
                        <ul className="list-disc space-y-0.5 pl-4">
                          {draftRecalc.issues.map((iss, idx) => (
                            <li
                              key={`dr-${idx}`}
                              className={
                                iss.level === 'error'
                                  ? 'font-semibold text-[#8E1F27]'
                                  : ''
                              }
                            >
                              {iss.message}
                            </li>
                          ))}
                        </ul>
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setShowDraftMobilePreview(false)}
                        className={`min-h-[36px] border px-3 py-1.5 text-xs font-medium ${
                          !showDraftMobilePreview
                            ? 'border-[#0C3168] bg-[#0C3168] text-white'
                            : 'border-[#C9C2B3] bg-white text-[#17202E]'
                        }`}
                      >
                        Editor ({draftSections.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowDraftMobilePreview(true)}
                        className={`min-h-[36px] border px-3 py-1.5 text-xs font-medium ${
                          showDraftMobilePreview
                            ? 'border-[#0C3168] bg-[#0C3168] text-white'
                            : 'border-[#C9C2B3] bg-white text-[#17202E]'
                        }`}
                      >
                        Vista previa móvil
                      </button>
                    </div>

                    <button
                      type="button"
                      disabled={
                        versionSaving ||
                        draftSections.length === 0 ||
                        draftRecalc.issues.some((i) => i.level === 'error')
                      }
                      onClick={() => void handleSaveNewVersion()}
                      className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-45"
                    >
                      <Save className="h-3.5 w-3.5" />
                      {versionSaving
                        ? versionProgress || 'Guardando versión...'
                        : 'Guardar nueva versión borrador'}
                    </button>
                  </div>

                  {showDraftMobilePreview ? (
                    <MobileStructurePreview
                      title={selectedDocument.title}
                      sections={draftSections}
                      profile={selectedDocProfile}
                      mobileDestinationSlot={selectedDocDestination?.primarySlot}
                    />
                  ) : (
                    <SectionEditor
                      sections={draftSections}
                      disabled={versionSaving}
                      onChange={setDraftSections}
                    />
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
