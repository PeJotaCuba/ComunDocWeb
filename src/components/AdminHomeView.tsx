import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  CheckCircle2,
  FileText,
  FileUp,
  Flag,
  Landmark,
  Mic,
  RefreshCw,
  Scale,
  ShieldCheck,
  Star,
  TrendingUp,
} from 'lucide-react';
import {
  ALLOWED_CATEGORY_SLUGS,
  type AdminHomeHighlightItem,
  type AuthorPortraitSummary,
  type AuthorizedDevicesListResult,
  type CatalogDocument,
  type CategoryItem,
  type KnownCategorySlug,
  type QueueItem,
} from '../types/comundoc.ts';
import {
  CANONICAL_SPEAKERS,
  isExactConstitutionDocument,
  isTransformationsMasterDocument,
} from '../lib/editorialClassifier.ts';
import { getDocumentId } from '../lib/validation.ts';
import type { AppSection } from './AdminShell.tsx';

interface AdminHomeViewProps {
  username: string;
  categories: CategoryItem[];
  categoriesLoaded: boolean;
  missingCategoryLabels: string[];
  documents: CatalogDocument[];
  docsLoading: boolean;
  docsError?: string;
  portraits: AuthorPortraitSummary[];
  homeHighlights: AdminHomeHighlightItem[];
  highlightsLoading: boolean;
  devicesData: AuthorizedDevicesListResult | null;
  queue: QueueItem[];
  onRefreshAll: () => void;
  onOpenInitializeCategories: () => void;
  onOpenLibraryDestination: (categorySlug: string, statusFilter?: '' | 'borrador' | 'publicado' | 'archivado') => void;
  onOpenDocumentInLibrary: (documentId: string, categorySlug?: string) => void;
  onNavigateSection: (section: AppSection) => void;
}

interface DestinationMeta {
  slug: KnownCategorySlug;
  title: string;
  androidHint: string;
  icon: typeof Flag;
}

const DESTINATION_METADATA: readonly DestinationMeta[] = [
  {
    slug: 'partido',
    title: 'Partido',
    androidHint: 'Documentos rectores y vida interna · acceso directo',
    icon: Flag,
  },
  {
    slug: 'congresos_y_plenos',
    title: 'Congresos y Plenos',
    androidHint: 'Congresos I–VIII del PCC y Plenos con período',
    icon: Landmark,
  },
  {
    slug: 'discursos',
    title: 'Discursos',
    androidHint: '3 oradores canónicos con retratos oficiales',
    icon: Mic,
  },
  {
    slug: 'legislacion',
    title: 'Legislación',
    androidHint: 'Constitución 1.ª tarjeta · Ley, Decreto-Ley, Decreto y Resolución',
    icon: Scale,
  },
  {
    slug: 'transformaciones_economicas_sociales',
    title: 'Transformaciones Económicas y Sociales',
    androidHint: 'Documento maestro único de 23 ejes y 176 medidas',
    icon: TrendingUp,
  },
  {
    slug: 'materiales_de_estudio',
    title: 'Materiales de Estudio',
    androidHint: 'Guías, compilaciones y materiales formativos',
    icon: BookOpen,
  },
];

function formatShortDate(timestamp?: number, fallbackDate?: string): string {
  if (typeof timestamp === 'number' && Number.isFinite(timestamp)) {
    try {
      return new Intl.DateTimeFormat('es-CU', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      }).format(new Date(timestamp));
    } catch {
      return fallbackDate || '';
    }
  }
  return fallbackDate || '';
}

function statusDisplay(status?: string): { label: string; colorClass: string } {
  if (status === 'publicado') {
    return { label: 'Publicado', colorClass: 'text-[#176A45]' };
  }
  if (status === 'archivado') {
    return { label: 'Archivado', colorClass: 'text-[#667080]' };
  }
  return { label: 'Borrador', colorClass: 'text-[#8A5306]' };
}

export function AdminHomeView({
  username,
  categories,
  categoriesLoaded,
  missingCategoryLabels,
  documents,
  docsLoading,
  docsError,
  portraits,
  homeHighlights,
  highlightsLoading,
  devicesData,
  queue,
  onRefreshAll,
  onOpenInitializeCategories,
  onOpenLibraryDestination,
  onOpenDocumentInLibrary,
  onNavigateSection,
}: AdminHomeViewProps) {
  const publishedDocs = documents.filter((d) => d.status === 'publicado');
  const draftDocs = documents.filter((d) => d.status === 'borrador');
  const archivedDocs = documents.filter((d) => d.status === 'archivado');

  const visibleHighlights = homeHighlights.filter((h) => h.isVisibleOnHome);
  const unavailableHighlights = homeHighlights.filter((h) => !h.isVisibleOnHome);
  const featuredHighlight = visibleHighlights.find((h) => h.isFeatured) ?? null;

  const portraitsReadyCount = CANONICAL_SPEAKERS.filter((sp) =>
    portraits.some((p) => p.speakerId === sp.speakerId && p.hasPortrait)
  ).length;
  const missingPortraitsCount = CANONICAL_SPEAKERS.length - portraitsReadyCount;

  const queueNeedsAttentionCount = queue.filter(
    (q) =>
      q.operationStatus === 'invalido' ||
      q.operationStatus === 'error' ||
      (q.validationWarnings.length > 0 && !q.structuralReviewConfirmed)
  ).length;

  const categoryTitleMap = new Map<string, string>();
  for (const dest of DESTINATION_METADATA) {
    categoryTitleMap.set(dest.slug, dest.title);
  }
  for (const cat of categories) {
    categoryTitleMap.set(cat.slug, cat.title || cat.name || cat.slug);
  }

  // Bandeja de atención con alertas reales únicamente
  interface AttentionItem {
    id: string;
    tone: 'danger' | 'warning' | 'info';
    title: string;
    detail: string;
    actionLabel: string;
    onAction: () => void;
  }

  const attentionItems: AttentionItem[] = [];

  if (categoriesLoaded && missingCategoryLabels.length > 0) {
    attentionItems.push({
      id: 'missing-categories',
      tone: 'danger',
      title: `Faltan ${missingCategoryLabels.length} categoría(s) oficial(es) en Convex`,
      detail: `Requeridas para sincronización con Android: ${missingCategoryLabels.join(', ')}.`,
      actionLabel: 'Inicializar categorías',
      onAction: onOpenInitializeCategories,
    });
  }

  if (unavailableHighlights.length > 0) {
    attentionItems.push({
      id: 'hidden-highlights',
      tone: 'warning',
      title: `${unavailableHighlights.length} elemento(s) en Novedades no están visibles en el móvil`,
      detail:
        'Su documento o noticia ya no está publicado o disponible. Revisa la lista para retirarlo o reemplazarlo.',
      actionLabel: 'Revisar Novedades',
      onAction: () => onNavigateSection('highlights'),
    });
  }

  if (draftDocs.length > 0) {
    attentionItems.push({
      id: 'pending-drafts',
      tone: 'warning',
      title: `${draftDocs.length} documento(s) en borrador sin publicar`,
      detail:
        'Los borradores no se distribuyen en la sincronización offline de ComunDoc Android hasta su publicación.',
      actionLabel: 'Ver borradores',
      onAction: () => onOpenLibraryDestination('', 'borrador'),
    });
  }

  if (portraits.length > 0 && missingPortraitsCount > 0) {
    attentionItems.push({
      id: 'missing-portraits',
      tone: 'info',
      title: `${missingPortraitsCount} de 3 oradores canónicos sin retrato cargado`,
      detail:
        'Los retratos se sincronizan con la sección Discursos de la app móvil.',
      actionLabel: 'Gestionar retratos',
      onAction: () => onOpenLibraryDestination('discursos', ''),
    });
  }

  if (queue.length > 0) {
    attentionItems.push({
      id: 'active-queue',
      tone: queueNeedsAttentionCount > 0 ? 'warning' : 'info',
      title:
        queueNeedsAttentionCount > 0
          ? `Cola local de importación: ${queue.length} archivo(s), ${queueNeedsAttentionCount} con revisión pendiente`
          : `Cola local de importación en curso: ${queue.length} archivo(s) listos`,
      detail:
        'Tu trabajo en Importar TXT se conserva mientras navegas por el panel.',
      actionLabel: 'Continuar importación',
      onAction: () => onNavigateSection('upload'),
    });
  }

  const recentDocuments = [...documents]
    .sort((a, b) => (b.updatedAt ?? b.createdAt ?? 0) - (a.updatedAt ?? a.createdAt ?? 0))
    .slice(0, 6);

  return (
    <div className="space-y-6">
      {/* Encabezado editorial */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD2] pb-5">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
            Panel de administración · {username}
          </p>
          <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E] sm:text-3xl">
            Inicio del panel editorial
          </h1>
          <p className="mt-1.5 text-sm text-[#4C586A]">
            Estado real del catálogo en producción, pendientes de revisión y acceso directo a los seis destinos de ComunDoc Android.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={onRefreshAll}
            disabled={docsLoading || highlightsLoading}
            className="inline-flex min-h-[40px] items-center gap-2 border border-[#C9C2B3] bg-white px-3.5 py-2 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7] disabled:opacity-50"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${docsLoading || highlightsLoading ? 'animate-spin' : ''}`}
            />
            Actualizar datos
          </button>
          <button
            type="button"
            onClick={() => onNavigateSection('upload')}
            className="inline-flex min-h-[40px] items-center gap-2 bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D]"
          >
            <FileUp className="h-3.5 w-3.5" />
            Importar TXT
          </button>
        </div>
      </div>

      {docsError && (
        <div
          role="alert"
          className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          {docsError}
        </div>
      )}

      {/* Franja de indicadores reales (superficie plana única, sin tarjetas anidadas) */}
      <section
        aria-label="Resumen real del catálogo"
        className="grid grid-cols-2 divide-y divide-[#E2DDD2] border border-[#E2DDD2] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        <button
          type="button"
          onClick={() => onOpenLibraryDestination('', 'publicado')}
          className="p-5 text-left transition-colors hover:bg-[#FAF8F4]"
        >
          <p className="text-xs font-medium text-[#4C586A]">Publicados</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#176A45]">
            {docsLoading ? '—' : publishedDocs.length}
          </p>
          <p className="mt-1 text-xs text-[#667080]">
            de {documents.length} en catálogo
          </p>
        </button>

        <button
          type="button"
          onClick={() => onOpenLibraryDestination('', 'borrador')}
          className="border-l border-[#E2DDD2] p-5 text-left transition-colors hover:bg-[#FAF8F4] sm:border-l-0"
        >
          <p className="text-xs font-medium text-[#4C586A]">Borradores</p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#8A5306]">
            {docsLoading ? '—' : draftDocs.length}
          </p>
          <p className="mt-1 text-xs text-[#667080]">
            {archivedDocs.length > 0
              ? `${archivedDocs.length} archivado(s)`
              : 'Sin archivados'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection('highlights')}
          className="p-5 text-left transition-colors hover:bg-[#FAF8F4]"
        >
          <p className="text-xs font-medium text-[#4C586A]">
            Novedades en móvil
          </p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#0C3168]">
            {highlightsLoading ? '—' : visibleHighlights.length}
          </p>
          <p className="mt-1 truncate text-xs text-[#667080]">
            {featuredHighlight
              ? `Destacado: ${featuredHighlight.title}`
              : 'Sin destacado principal'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateSection('security')}
          className="border-l border-[#E2DDD2] p-5 text-left transition-colors hover:bg-[#FAF8F4] sm:border-l-0"
        >
          <p className="text-xs font-medium text-[#4C586A]">
            Navegadores activos
          </p>
          <p className="mt-2 font-mono text-2xl font-bold tabular-nums text-[#17202E]">
            {devicesData
              ? `${devicesData.activeDeviceCount}/${devicesData.maxActiveDevices}`
              : '—'}
          </p>
          <p className="mt-1 text-xs text-[#667080]">
            {queue.length > 0
              ? `${queue.length} TXT en cola local`
              : 'Límite configurable hasta 3'}
          </p>
        </button>
      </section>

      {/* Bandeja de atención editorial (solo alertas reales) */}
      <section
        aria-label="Atención editorial y pendientes"
        className="border border-[#E2DDD2] bg-white"
      >
        <div className="flex items-center justify-between border-b border-[#E2DDD2] px-5 py-3.5">
          <h2 className="font-editorial text-base font-bold text-[#17202E]">
            Atención editorial
          </h2>
          <span className="font-mono text-xs tabular-nums text-[#667080]">
            {attentionItems.length === 0
              ? 'Sin alertas'
              : `${attentionItems.length} pendiente(s)`}
          </span>
        </div>

        {attentionItems.length === 0 ? (
          <div className="flex items-center gap-3 px-5 py-4 text-sm text-[#176A45]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>
              No hay alertas editoriales pendientes. Las categorías, documentos publicados y Novedades están en orden.
            </span>
          </div>
        ) : (
          <ul className="divide-y divide-[#E2DDD2]">
            {attentionItems.map((item) => (
              <li
                key={item.id}
                className="flex flex-wrap items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="flex min-w-0 items-start gap-3">
                  <AlertTriangle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${
                      item.tone === 'danger'
                        ? 'text-[#C9363F]'
                        : item.tone === 'warning'
                          ? 'text-[#8A5306]'
                          : 'text-[#0C3168]'
                    }`}
                  />
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-[#17202E]">
                      {item.title}
                    </p>
                    <p className="mt-0.5 text-xs text-[#4C586A]">{item.detail}</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={item.onAction}
                  className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7]"
                >
                  {item.actionLabel}
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {/* Biblioteca: seis destinos coherentes con ComunDoc Android */}
      <section aria-label="Destinos de la Biblioteca en ComunDoc Android">
        <div className="mb-3 flex flex-wrap items-baseline justify-between gap-2">
          <div>
            <h2 className="font-editorial text-lg font-bold text-[#17202E]">
              Biblioteca · seis destinos en el móvil
            </h2>
            <p className="text-xs text-[#4C586A]">
              Correspondencia directa con las tarjetas de Biblioteca en ComunDoc Android.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenLibraryDestination('', '')}
            className="inline-flex items-center gap-1 text-xs font-semibold text-[#0C3168] hover:underline"
          >
            Ver todo el catálogo
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DESTINATION_METADATA.map((dest) => {
            const Icon = dest.icon;
            const catDocs = documents.filter((d) => d.categorySlug === dest.slug);
            const pubCount = catDocs.filter((d) => d.status === 'publicado').length;
            const draftCount = catDocs.filter((d) => d.status === 'borrador').length;

            let contextFact: string | null = null;
            if (dest.slug === 'legislacion') {
              const hasConst = catDocs.some((d) =>
                isExactConstitutionDocument({
                  categorySlug: d.categorySlug,
                  documentType: d.documentType,
                  title: d.title,
                  tags: d.tags,
                })
              );
              contextFact = hasConst
                ? 'Constitución presente como 1.ª tarjeta'
                : 'Constitución pendiente de cargar';
            } else if (dest.slug === 'discursos') {
              contextFact = `Retratos oficiales: ${portraitsReadyCount} de 3 oradores`;
            } else if (dest.slug === 'transformaciones_economicas_sociales') {
              const hasMaster = catDocs.some((d) =>
                isTransformationsMasterDocument({
                  categorySlug: d.categorySlug,
                  title: d.title,
                  tags: d.tags,
                })
              );
              contextFact = hasMaster
                ? 'Documento maestro de 23 ejes activo'
                : 'Sin documento maestro cargado';
            }

            const isMissingInConvex =
              categoriesLoaded &&
              !categories.some((c) => c.slug === dest.slug) &&
              (ALLOWED_CATEGORY_SLUGS as readonly string[]).includes(dest.slug);

            return (
              <button
                key={dest.slug}
                type="button"
                onClick={() => onOpenLibraryDestination(dest.slug, '')}
                className="group flex flex-col justify-between border border-[#E2DDD2] bg-white p-4 text-left transition-colors hover:border-[#0C3168]"
              >
                <div>
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-2.5">
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center bg-[#EDF2F8] text-[#0C3168]">
                        <Icon className="h-4 w-4" />
                      </span>
                      <h3 className="text-sm font-semibold text-[#17202E] group-hover:text-[#0C3168]">
                        {dest.title}
                      </h3>
                    </div>
                    <span className="font-mono text-sm font-bold tabular-nums text-[#17202E]">
                      {catDocs.length}
                    </span>
                  </div>

                  <p className="mt-2.5 text-xs leading-relaxed text-[#4C586A]">
                    {dest.androidHint}
                  </p>
                </div>

                <div className="mt-4 space-y-1 border-t border-[#E2DDD2] pt-3 text-xs">
                  <div className="flex items-center justify-between text-[#4C586A]">
                    <span className="tabular-nums">
                      <span className="font-semibold text-[#176A45]">
                        {pubCount} publicado{pubCount === 1 ? '' : 's'}
                      </span>
                      {draftCount > 0 && (
                        <>
                          {' · '}
                          <span className="font-semibold text-[#8A5306]">
                            {draftCount} borrador{draftCount === 1 ? '' : 'es'}
                          </span>
                        </>
                      )}
                    </span>
                    <ArrowRight className="h-3.5 w-3.5 text-[#667080] transition-transform group-hover:translate-x-0.5 group-hover:text-[#0C3168]" />
                  </div>
                  {contextFact && (
                    <p className="text-[11px] text-[#667080]">{contextFact}</p>
                  )}
                  {isMissingInConvex && (
                    <p className="text-[11px] font-semibold text-[#C9363F]">
                      Categoría pendiente de inicializar en Convex
                    </p>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Actividad reciente y acciones rápidas del administrador */}
      <section className="grid gap-6 lg:grid-cols-12">
        <div className="border border-[#E2DDD2] bg-white lg:col-span-7">
          <div className="flex items-center justify-between border-b border-[#E2DDD2] px-5 py-3.5">
            <h2 className="font-editorial text-base font-bold text-[#17202E]">
              Documentos recientes
            </h2>
            <button
              type="button"
              onClick={() => onOpenLibraryDestination('', '')}
              className="text-xs font-semibold text-[#0C3168] hover:underline"
            >
              Abrir Biblioteca
            </button>
          </div>

          {docsLoading && recentDocuments.length === 0 ? (
            <p className="px-5 py-6 text-sm text-[#667080]">
              Cargando documentos del catálogo...
            </p>
          ) : recentDocuments.length === 0 ? (
            <div className="px-5 py-8 text-center">
              <FileText className="mx-auto h-6 w-6 text-[#667080]" />
              <p className="mt-2 text-sm font-medium text-[#17202E]">
                Aún no hay documentos en el catálogo
              </p>
              <p className="mt-1 text-xs text-[#667080]">
                Comienza importando uno o varios archivos TXT desde el flujo guiado.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E2DDD2]">
              {recentDocuments.map((doc) => {
                const docId = getDocumentId(doc);
                const st = statusDisplay(doc.status);
                const catLabel = doc.categorySlug
                  ? categoryTitleMap.get(doc.categorySlug) || doc.categorySlug
                  : 'Sin categoría';
                const dateStr = formatShortDate(
                  doc.updatedAt ?? doc.createdAt,
                  doc.publishedDate
                );
                return (
                  <li key={docId}>
                    <button
                      type="button"
                      onClick={() =>
                        onOpenDocumentInLibrary(docId, doc.categorySlug || '')
                      }
                      className="flex w-full items-center justify-between gap-4 px-5 py-3.5 text-left transition-colors hover:bg-[#FAF8F4]"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-[#17202E]">
                          {doc.title}
                        </p>
                        <p className="mt-0.5 truncate text-xs text-[#4C586A]">
                          <span>{catLabel}</span>
                          {doc.documentType && <span> · {doc.documentType}</span>}
                          {(doc.currentVersionLabel || doc.versionLabel) && (
                            <span className="font-mono">
                              {' · '}
                              {doc.currentVersionLabel || doc.versionLabel}
                            </span>
                          )}
                          {dateStr && <span> · {dateStr}</span>}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-semibold ${st.colorClass}`}
                      >
                        {st.label}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {/* Acciones operativas */}
        <div className="border border-[#E2DDD2] bg-white lg:col-span-5">
          <div className="border-b border-[#E2DDD2] px-5 py-3.5">
            <h2 className="font-editorial text-base font-bold text-[#17202E]">
              Acciones editoriales
            </h2>
          </div>

          <div className="divide-y divide-[#E2DDD2]">
            <button
              type="button"
              onClick={() => onNavigateSection('upload')}
              className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-[#FAF8F4]"
            >
              <FileUp className="mt-0.5 h-4 w-4 shrink-0 text-[#0C3168]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#17202E]">
                  Importar y estructurar TXT
                </p>
                <p className="mt-0.5 text-xs text-[#4C586A]">
                  Carga individual o por lotes con vista móvil fiel para Constitución, 23 ejes y normas.
                </p>
              </div>
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[#667080]" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateSection('highlights')}
              className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-[#FAF8F4]"
            >
              <Star className="mt-0.5 h-4 w-4 shrink-0 text-[#C9363F]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#17202E]">
                  Curar Novedades de Inicio móvil
                </p>
                <p className="mt-0.5 text-xs text-[#4C586A]">
                  Ordena contenidos publicados y elige el destacado visible al abrir ComunDoc Android.
                </p>
              </div>
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[#667080]" />
            </button>

            <button
              type="button"
              onClick={() => onOpenLibraryDestination('discursos', '')}
              className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-[#FAF8F4]"
            >
              <Mic className="mt-0.5 h-4 w-4 shrink-0 text-[#0C3168]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#17202E]">
                  Discursos y retratos de oradores
                </p>
                <p className="mt-0.5 text-xs text-[#4C586A]">
                  Verifica autores canónicos y actualiza las fotografías oficiales sincronizadas.
                </p>
              </div>
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[#667080]" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateSection('security')}
              className="flex w-full items-start gap-3.5 px-5 py-4 text-left transition-colors hover:bg-[#FAF8F4]"
            >
              <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#176A45]" />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-[#17202E]">
                  Seguridad y navegadores autorizados
                </p>
                <p className="mt-0.5 text-xs text-[#4C586A]">
                  Controla el límite de hasta 3 navegadores, revoca accesos y actualiza PIN o contraseña.
                </p>
              </div>
              <ArrowRight className="mt-0.5 h-4 w-4 shrink-0 text-[#667080]" />
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
