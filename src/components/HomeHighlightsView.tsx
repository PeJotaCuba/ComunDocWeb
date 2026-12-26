import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Newspaper,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Star,
  Trash2,
  FileText,
} from 'lucide-react';
import type {
  AdminHomeHighlightItem,
  AvailableHomeHighlightCandidates,
  CategoryItem,
  HomeHighlightTargetType,
} from '../types/comundoc.ts';
import { getCategoryLabel, statusLabel } from '../lib/validation.ts';

const MAX_HOME_HIGHLIGHTS = 30;

interface HomeHighlightsViewProps {
  highlights: AdminHomeHighlightItem[];
  candidates: AvailableHomeHighlightCandidates;
  categories: CategoryItem[];
  loading: boolean;
  error?: string;
  onRefresh: () => void;
  onAddHighlight: (params: {
    targetType: HomeHighlightTargetType;
    targetId: string;
    setAsFeatured?: boolean;
  }) => Promise<void>;
  onReorderHighlights: (orderedIds: string[]) => Promise<void>;
  onToggleFeatured: (highlightId: string, isFeatured: boolean) => Promise<void>;
  onRemoveHighlight: (highlightId: string) => Promise<void>;
}

export function HomeHighlightsView({
  highlights,
  candidates,
  categories,
  loading,
  error,
  onRefresh,
  onAddHighlight,
  onReorderHighlights,
  onToggleFeatured,
  onRemoveHighlight,
}: HomeHighlightsViewProps) {
  const [candidateTab, setCandidateTab] = useState<'documents' | 'news'>('documents');
  const [categoryFilter, setCategoryFilter] = useState<string>('');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const sortedHighlights = useMemo(
    () => [...highlights].sort((a, b) => a.sortOrder - b.sortOrder),
    [highlights]
  );

  const visibleOnMobile = useMemo(
    () => sortedHighlights.filter((item) => item.isVisibleOnHome),
    [sortedHighlights]
  );

  const hiddenInMobileCount = sortedHighlights.length - visibleOnMobile.length;

  const featuredMobileItem = useMemo(
    () => visibleOnMobile.find((item) => item.isFeatured) ?? null,
    [visibleOnMobile]
  );

  const secondaryMobileItems = useMemo(
    () =>
      featuredMobileItem
        ? visibleOnMobile.filter((item) => item._id !== featuredMobileItem._id)
        : visibleOnMobile,
    [visibleOnMobile, featuredMobileItem]
  );

  const isAtLimit = sortedHighlights.length >= MAX_HOME_HIGHLIGHTS;

  const filteredDocuments = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return candidates.documents.filter((cand) => {
      if (categoryFilter && cand.categorySlug !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      const catLabel = getCategoryLabel(cand.categorySlug, categories).toLowerCase();
      return (
        cand.title.toLowerCase().includes(q) ||
        (cand.categorySlug || '').toLowerCase().includes(q) ||
        catLabel.includes(q) ||
        (cand.publishedDate || '').toLowerCase().includes(q)
      );
    });
  }, [candidates.documents, categoryFilter, searchTerm, categories]);

  const filteredNews = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return candidates.news.filter((cand) => {
      if (!q) return true;
      return (
        cand.title.toLowerCase().includes(q) ||
        (cand.sourceName || '').toLowerCase().includes(q) ||
        (cand.publishedDate || '').toLowerCase().includes(q)
      );
    });
  }, [candidates.news, searchTerm]);

  const runAction = async (key: string, fn: () => Promise<void>) => {
    setActionError(null);
    setBusyKey(key);
    try {
      await fn();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'No se pudo completar la operación.'
      );
    } finally {
      setBusyKey(null);
    }
  };

  const handleMove = (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= sortedHighlights.length) return;
    const nextOrder = [...sortedHighlights];
    const [moved] = nextOrder.splice(index, 1);
    nextOrder.splice(targetIndex, 0, moved);
    void runAction(`move:${moved._id}`, () =>
      onReorderHighlights(nextOrder.map((item) => item._id))
    );
  };

  const activeCandidates =
    candidateTab === 'documents' ? filteredDocuments : filteredNews;

  return (
    <div className="space-y-6">
      {/* Cabecera editorial */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD2] pb-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
            Curación móvil · ComunDoc Android Inicio
          </p>
          <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E]">
            Novedades de Inicio
          </h1>
          <p className="mt-1 text-sm text-[#4C586A]">
            Admite únicamente documentos publicados de cualquier apartado y noticias
            editoriales publicadas (máximo {MAX_HOME_HIGHLIGHTS}, 1 destacado principal).
            La actualidad automática Granma / Cubadebate se gestiona aparte.
          </p>
        </div>
        <div className="flex items-center gap-4">
          <div className="text-right text-xs text-[#4C586A] tabular-nums">
            <div>
              <strong className="font-semibold text-[#17202E]">
                {sortedHighlights.length} / {MAX_HOME_HIGHLIGHTS}
              </strong>{' '}
              en lista
            </div>
            <div>
              <strong className="font-semibold text-[#176A45]">
                {visibleOnMobile.length}
              </strong>{' '}
              visible(s) en móvil
            </div>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            disabled={loading || busyKey !== null}
            className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3.5 py-2 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          {error}
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="flex items-center justify-between gap-4 border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          <span>{actionError}</span>
          <button
            type="button"
            onClick={() => setActionError(null)}
            className="text-xs font-medium underline"
          >
            Ocultar
          </button>
        </div>
      )}

      {hiddenInMobileCount > 0 && (
        <div className="flex items-start gap-2.5 border border-[#8A5306]/30 bg-[#FDF7EC] px-4 py-3 text-xs text-[#8A5306]">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            Hay{' '}
            <strong className="tabular-nums">{hiddenInMobileCount}</strong>{' '}
            elemento(s) en esta lista cuyo documento o noticia ya no está publicado o fue
            retirado. ComunDoc Android los oculta automáticamente en Inicio; puedes
            quitarlos de Novedades sin afectar el catálogo original.
          </span>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Columna izquierda: Lista actual + Candidatos publicados */}
        <div className="space-y-6 lg:col-span-7">
          {/* Lista ordenada de Novedades */}
          <section className="border border-[#E2DDD2] bg-white">
            <div className="flex items-center justify-between border-b border-[#E2DDD2] px-5 py-3.5">
              <div>
                <h2 className="font-editorial text-base font-bold text-[#17202E]">
                  Elementos en Novedades ({sortedHighlights.length})
                </h2>
                <p className="text-xs text-[#667080]">
                  El orden aquí definido determina el orden exacto en el Inicio móvil.
                </p>
              </div>
              {featuredMobileItem && (
                <span className="text-xs font-medium text-[#0C3168]">
                  Destacado activo
                </span>
              )}
            </div>

            {loading && sortedHighlights.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[#525E70]">
                Cargando Novedades de Inicio...
              </div>
            ) : sortedHighlights.length === 0 ? (
              <div className="px-4 py-8 text-center text-sm text-[#525E70]">
                Aún no hay elementos en Novedades de Inicio. Añade documentos publicados o
                noticias editoriales desde el selector inferior.
              </div>
            ) : (
              <ul className="divide-y divide-[#E9E4DA]">
                {sortedHighlights.map((item, idx) => {
                  const isBusy = busyKey !== null;
                  const typeLabel =
                    item.targetType === 'document' ? 'Documento' : 'Noticia editorial';
                  const categoryOrSource =
                    item.targetType === 'document'
                      ? getCategoryLabel(item.categorySlug, categories)
                      : item.sourceName || 'Redacción';

                  return (
                    <li
                      key={item._id}
                      className={`px-4 py-3 ${
                        !item.isVisibleOnHome ? 'bg-[#FDFBF7]' : 'bg-white'
                      }`}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#6D7787]">
                            <span className="font-mono font-semibold text-[#17202E] tabular-nums">
                              #{idx + 1}
                            </span>
                            <span>·</span>
                            <span>{typeLabel}</span>
                            {categoryOrSource && (
                              <>
                                <span>·</span>
                                <span>{categoryOrSource}</span>
                              </>
                            )}
                            {item.publishedDate && (
                              <>
                                <span>·</span>
                                <span className="tabular-nums">{item.publishedDate}</span>
                              </>
                            )}
                            {item.isFeatured && item.isVisibleOnHome && (
                              <>
                                <span>·</span>
                                <span className="font-semibold text-[#0C3168]">
                                  Destacado principal
                                </span>
                              </>
                            )}
                          </div>

                          <p className="text-sm font-semibold text-[#17202E]">
                            {item.title || 'Sin título'}
                          </p>

                          {item.summary && (
                            <p className="line-clamp-2 text-xs text-[#525E70]">
                              {item.summary}
                            </p>
                          )}

                          {!item.isVisibleOnHome && (
                            <p className="text-xs font-medium text-[#8A5306]">
                              {!item.isTargetAvailable
                                ? 'Oculto en móvil: el contenido de origen ya no existe.'
                                : `Oculto en móvil: estado actual "${statusLabel(
                                    item.targetStatus || undefined
                                  )}".`}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <button
                            type="button"
                            title="Subir posición"
                            aria-label={`Subir ${item.title}`}
                            disabled={isBusy || idx === 0}
                            onClick={() => handleMove(idx, -1)}
                            className="inline-flex h-8 w-8 items-center justify-center border border-[#D8D2C5] bg-white text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-35"
                          >
                            <ArrowUp className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="Bajar posición"
                            aria-label={`Bajar ${item.title}`}
                            disabled={isBusy || idx === sortedHighlights.length - 1}
                            onClick={() => handleMove(idx, 1)}
                            className="inline-flex h-8 w-8 items-center justify-center border border-[#D8D2C5] bg-white text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-35"
                          >
                            <ArrowDown className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title={
                              !item.isVisibleOnHome
                                ? 'Solo se puede destacar contenido publicado'
                                : item.isFeatured
                                  ? 'Quitar destacado'
                                  : 'Marcar como único destacado'
                            }
                            aria-label={
                              item.isFeatured
                                ? `Quitar destacado a ${item.title}`
                                : `Destacar ${item.title}`
                            }
                            disabled={isBusy || (!item.isFeatured && !item.isVisibleOnHome)}
                            onClick={() =>
                              void runAction(`feat:${item._id}`, () =>
                                onToggleFeatured(item._id, !item.isFeatured)
                              )
                            }
                            className={`inline-flex h-8 items-center gap-1 border px-2.5 text-xs font-medium transition-colors disabled:opacity-35 ${
                              item.isFeatured
                                ? 'border-[#0C3168] bg-[#0C3168] text-white'
                                : 'border-[#D8D2C5] bg-white text-[#17202E] hover:bg-[#F3F0E9]'
                            }`}
                          >
                            <Star
                              className={`h-3.5 w-3.5 ${
                                item.isFeatured ? 'fill-current' : ''
                              }`}
                            />
                            <span>
                              {item.isFeatured ? 'Destacado' : 'Destacar'}
                            </span>
                          </button>
                          <button
                            type="button"
                            title="Quitar de Novedades"
                            aria-label={`Quitar ${item.title} de Novedades`}
                            disabled={isBusy}
                            onClick={() =>
                              void runAction(`rm:${item._id}`, () =>
                                onRemoveHighlight(item._id)
                              )
                            }
                            className="inline-flex h-8 w-8 items-center justify-center border border-[#C9363F]/30 bg-white text-[#C9363F] hover:bg-[#FCEEEF] disabled:opacity-35"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* Selector de candidatos publicados */}
          <section className="border border-[#E2DDD2] bg-white">
            <div className="border-b border-[#E2DDD2] px-5 py-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="font-editorial text-base font-bold text-[#17202E]">
                    Candidatos publicados disponibles
                  </h2>
                  <p className="text-xs text-[#667080]">
                    Solo aparecen documentos y noticias editoriales en estado publicado que
                    aún no figuran en Novedades.
                  </p>
                </div>
                {isAtLimit && (
                  <span className="text-xs font-medium text-[#8A5306]">
                    Límite de {MAX_HOME_HIGHLIGHTS} alcanzado
                  </span>
                )}
              </div>

              <div className="mt-3 flex flex-wrap items-center gap-4 border-b border-[#E9E4DA]">
                <button
                  type="button"
                  onClick={() => setCandidateTab('documents')}
                  className={`inline-flex items-center gap-1.5 border-b-2 pb-2 text-xs font-semibold transition-colors ${
                    candidateTab === 'documents'
                      ? 'border-[#0C3168] text-[#0C3168]'
                      : 'border-transparent text-[#525E70] hover:text-[#17202E]'
                  }`}
                >
                  <FileText className="h-3.5 w-3.5" />
                  Documentos publicados ({candidates.documents.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCandidateTab('news')}
                  className={`inline-flex items-center gap-1.5 border-b-2 pb-2 text-xs font-semibold transition-colors ${
                    candidateTab === 'news'
                      ? 'border-[#0C3168] text-[#0C3168]'
                      : 'border-transparent text-[#525E70] hover:text-[#17202E]'
                  }`}
                >
                  <Newspaper className="h-3.5 w-3.5" />
                  Noticias editoriales ({candidates.news.length})
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                <div className="relative min-w-[200px] flex-1">
                  <Search className="pointer-events-none absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#6D7787]" />
                  <input
                    type="search"
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    placeholder={
                      candidateTab === 'documents'
                        ? 'Buscar por título, categoría o fecha...'
                        : 'Buscar noticia editorial por título o fuente...'
                    }
                    className="w-full border border-[#C9C2B3] bg-white py-1.5 pr-3 pl-8 text-xs text-[#17202E] placeholder:text-[#8A94A3] focus:border-[#0C3168] focus:outline-none"
                  />
                </div>
                {candidateTab === 'documents' && (
                  <select
                    aria-label="Filtrar candidatos por categoría"
                    value={categoryFilter}
                    onChange={(e) => setCategoryFilter(e.target.value)}
                    className="border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs text-[#17202E] focus:border-[#0C3168] focus:outline-none"
                  >
                    <option value="">Todas las categorías</option>
                    {categories.map((cat) => (
                      <option key={cat.slug} value={cat.slug}>
                        {cat.title || cat.name || cat.slug}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            </div>

            {activeCandidates.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs text-[#525E70]">
                {candidateTab === 'documents'
                  ? 'No hay documentos publicados disponibles con el filtro actual.'
                  : 'No hay noticias editoriales publicadas disponibles con el filtro actual.'}
              </div>
            ) : (
              <ul className="max-h-[420px] divide-y divide-[#E9E4DA] overflow-y-auto">
                {activeCandidates.map((cand) => {
                  const isBusy = busyKey !== null;
                  const metaParts = [
                    cand.targetType === 'document'
                      ? getCategoryLabel(cand.categorySlug, categories)
                      : cand.sourceName || 'Noticia editorial',
                    cand.publishedDate || '',
                  ].filter(Boolean);

                  return (
                    <li
                      key={`${cand.targetType}:${cand.targetId}`}
                      className="flex flex-col gap-2.5 px-4 py-3 hover:bg-[#FAF8F4] sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-medium text-[#17202E] sm:truncate">
                          {cand.title}
                        </p>
                        {metaParts.length > 0 && (
                          <p className="text-xs text-[#6D7787] tabular-nums">
                            {metaParts.join(' · ')}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isBusy || isAtLimit}
                          onClick={() =>
                            void runAction(`add:${cand.targetId}`, () =>
                              onAddHighlight({
                                targetType: cand.targetType,
                                targetId: cand.targetId,
                                setAsFeatured: false,
                              })
                            )
                          }
                          className="inline-flex items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-40"
                        >
                          <Plus className="h-3.5 w-3.5" />
                          Añadir
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || isAtLimit}
                          title="Añadir y establecer como único destacado"
                          onClick={() =>
                            void runAction(`add-feat:${cand.targetId}`, () =>
                              onAddHighlight({
                                targetType: cand.targetType,
                                targetId: cand.targetId,
                                setAsFeatured: true,
                              })
                            )
                          }
                          className="inline-flex items-center gap-1 border border-[#0C3168] bg-white px-2.5 py-1 text-xs font-medium text-[#0C3168] hover:bg-[#EFF3F9] disabled:opacity-40"
                        >
                          <Star className="h-3 w-3" />
                          Destacar
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>

        {/* Columna derecha: Vista previa fiel al móvil */}
        <div className="lg:col-span-5">
          <section className="sticky top-20 border border-[#E2DDD2] bg-white">
            <div className="flex items-center justify-between border-b border-[#E2DDD2] px-5 py-3.5">
              <div className="flex items-center gap-2">
                <Smartphone className="h-4 w-4 text-[#0C3168]" />
                <h2 className="font-editorial text-base font-bold text-[#17202E]">
                  Vista previa móvil — Inicio
                </h2>
              </div>
              <span className="font-mono text-xs tabular-nums text-[#667080]">
                {visibleOnMobile.length} visible(s)
              </span>
            </div>

            <div className="bg-[#F4F1EA] p-4">
              <div className="mx-auto max-w-[360px] border border-[#D8D2C5] bg-[#FAF8F4] p-3.5">
                <div className="mb-3 flex items-baseline justify-between border-b border-[#E0DBD0] pb-2">
                  <div>
                    <p className="text-[11px] font-semibold tracking-wider text-[#0C3168] uppercase">
                      ComunDoc · Inicio
                    </p>
                    <h3 className="text-base font-bold text-[#17202E]">Novedades</h3>
                  </div>
                  <span className="text-[11px] text-[#6D7787] tabular-nums">
                    {visibleOnMobile.length} elementos
                  </span>
                </div>

                {visibleOnMobile.length === 0 ? (
                  <div className="border border-dashed border-[#C9C2B3] bg-white px-4 py-6 text-center text-xs text-[#525E70]">
                    Sin novedades visibles en el Inicio de Android. Añade contenido
                    publicado para mostrarlo aquí.
                  </div>
                ) : (
                  <div className="space-y-3">
                    {featuredMobileItem && (
                      <article className="border-2 border-[#0C3168] bg-white p-3.5">
                        <div className="mb-1 flex items-center justify-between gap-2 text-[11px]">
                          <span className="font-semibold tracking-wide text-[#0C3168] uppercase">
                            Destacado
                          </span>
                          <span className="text-[#6D7787]">
                            {featuredMobileItem.targetType === 'document'
                              ? getCategoryLabel(
                                  featuredMobileItem.categorySlug,
                                  categories
                                )
                              : featuredMobileItem.sourceName || 'Noticia'}
                          </span>
                        </div>
                        <h4 className="text-sm font-bold leading-snug text-[#17202E]">
                          {featuredMobileItem.title}
                        </h4>
                        {featuredMobileItem.summary && (
                          <p className="mt-1.5 line-clamp-3 text-xs leading-relaxed text-[#525E70]">
                            {featuredMobileItem.summary}
                          </p>
                        )}
                        {featuredMobileItem.publishedDate && (
                          <p className="mt-2 text-[11px] text-[#6D7787] tabular-nums">
                            {featuredMobileItem.publishedDate}
                          </p>
                        )}
                      </article>
                    )}

                    {secondaryMobileItems.length > 0 && (
                      <div className="divide-y divide-[#E9E4DA] border border-[#E0DBD0] bg-white">
                        {secondaryMobileItems.map((item) => (
                          <article key={item._id} className="p-3">
                            <p className="text-[11px] text-[#6D7787]">
                              {item.targetType === 'document'
                                ? getCategoryLabel(item.categorySlug, categories)
                                : item.sourceName || 'Noticia editorial'}
                              {item.publishedDate ? ` · ${item.publishedDate}` : ''}
                            </p>
                            <h4 className="mt-0.5 text-xs font-semibold leading-snug text-[#17202E]">
                              {item.title}
                            </h4>
                            {item.summary && (
                              <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-[#525E70]">
                                {item.summary}
                              </p>
                            )}
                          </article>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="mt-3 border-t border-[#E0DBD0] pt-2 text-[11px] text-[#6D7787]">
                  Actualidad (Granma / Cubadebate) aparece en su bloque automático aparte.
                </div>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
