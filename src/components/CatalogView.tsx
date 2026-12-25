import { useMemo, useState } from 'react';
import { RefreshCw, Search, X } from 'lucide-react';
import type {
  CatalogDocument,
  CategoryItem,
  DocumentStatus,
  DocumentVersion,
  StoredSection,
} from '../types/comundoc.ts';
import {
  formatDateTime,
  getCategoryLabel,
  getDocumentId,
  getVersionId,
  isSafeHttpUrl,
  statusLabel,
} from '../lib/validation.ts';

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
  onStatusFilterChange: (status: '' | DocumentStatus) => void;
  onCategoryFilterChange: (categorySlug: string) => void;
  onRefresh: () => void;
  onSelectDocument: (documentId: string | null) => void;
  onSelectVersion: (documentId: string, versionId: string) => void;
  onRequestPublishDraft: (doc: CatalogDocument, version: DocumentVersion) => void;
}

function statusToneClass(status?: string): string {
  switch (status) {
    case 'publicado':
      return 'text-[#176A45]';
    case 'borrador':
      return 'text-[#0C3168]';
    case 'archivado':
      return 'text-[#6D7787]';
    default:
      return 'text-[#525E70]';
  }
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
  onStatusFilterChange,
  onCategoryFilterChange,
  onRefresh,
  onSelectDocument,
  onSelectVersion,
  onRequestPublishDraft,
}: CatalogViewProps) {
  const [searchTerm, setSearchTerm] = useState('');
  const [activeSectionIndex, setActiveSectionIndex] = useState(0);

  const filteredDocuments = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    if (!query) return documents;
    return documents.filter((doc) => {
      const hay = [
        doc.title,
        doc.subtitle,
        doc.author,
        doc.documentCode,
        doc.sourceName,
        doc.categorySlug,
        getDocumentId(doc),
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(query);
    });
  }, [documents, searchTerm]);

  const selectedDocument = useMemo(
    () =>
      selectedDocumentId
        ? documents.find((d) => getDocumentId(d) === selectedDocumentId)
        : undefined,
    [documents, selectedDocumentId]
  );

  const safeSectionIdx =
    activeSectionIndex < sections.length ? activeSectionIndex : 0;
  const activeSection = sections[safeSectionIdx];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#E0DBD0] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17202E]">
            Borradores y publicados
          </h1>
          <p className="mt-1 text-sm text-[#525E70]">
            Revisa documentos existentes en Convex, inspecciona sus versiones y
            publica borradores ya importados.
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex items-center gap-1.5 border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-50"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Actualizar lista
        </button>
      </div>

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
            <p className="font-medium text-[#17202E]">
              Faltan {missingCategoryLabels.length} categoría(s) oficial(es) en Convex
            </p>
            <p className="text-xs text-[#525E70]">
              Faltantes: {missingCategoryLabels.join(', ')}.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenInitializeCategories}
            className="bg-[#0C3168] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#09244D]"
          >
            Inicializar categorías faltantes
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

      <div className="border border-[#E0DBD0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0DBD0] bg-[#FAF8F4] px-5 py-3">
          <div className="flex flex-wrap items-center gap-1 bg-[#F3F0E9] p-1">
            {(
              [
                { value: '', label: 'Todos' },
                { value: 'borrador', label: 'Borradores' },
                { value: 'publicado', label: 'Publicados' },
                { value: 'archivado', label: 'Archivados' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.value || 'all'}
                type="button"
                onClick={() => onStatusFilterChange(opt.value)}
                className={`whitespace-nowrap px-3 py-1.5 text-xs font-medium transition-colors ${
                  statusFilter === opt.value
                    ? 'bg-white text-[#0C3168]'
                    : 'text-[#525E70] hover:text-[#17202E]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              aria-label="Filtrar por categoría"
              value={categoryFilter}
              onChange={(e) => onCategoryFilterChange(e.target.value)}
              className="border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs text-[#17202E]"
            >
              <option value="">Todas las categorías</option>
              {categories.map((cat) => (
                <option key={cat.slug} value={cat.slug}>
                  {cat.name || cat.title || cat.slug}
                </option>
              ))}
            </select>

            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 text-[#6D7787]" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar título o código..."
                className="w-56 border border-[#C9C2B3] bg-white py-1.5 pr-3 pl-8 text-xs text-[#17202E] placeholder:text-[#6D7787]"
              />
            </div>
          </div>
        </div>

        {loading ? (
          <div className="divide-y divide-[#E0DBD0]" aria-busy="true">
            {[1, 2, 3, 4].map((row) => (
              <div
                key={row}
                className="flex items-center justify-between gap-4 px-5 py-3.5"
              >
                <div className="h-4 w-2/5 bg-[#F3F0E9]" />
                <div className="h-4 w-28 bg-[#F3F0E9]" />
                <div className="h-4 w-20 bg-[#F3F0E9]" />
              </div>
            ))}
          </div>
        ) : filteredDocuments.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-medium text-[#17202E]">
              No hay documentos que coincidan con el filtro actual
            </p>
            <p className="mt-1 text-xs text-[#525E70]">
              Prueba cambiando el estado, la categoría o el texto de búsqueda.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E0DBD0] bg-white text-xs font-semibold text-[#525E70]">
                  <th className="px-5 py-3">Título</th>
                  <th className="px-3 py-3">Categoría</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-3 py-3">Versión</th>
                  <th className="px-3 py-3 text-right">Secciones</th>
                  <th className="px-3 py-3">Actualizado</th>
                  <th className="px-5 py-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E0DBD0]">
                {filteredDocuments.map((doc) => {
                  const id = getDocumentId(doc);
                  const isSelected = id === selectedDocumentId;
                  return (
                    <tr
                      key={id || doc.title}
                      className={`transition-colors ${
                        isSelected ? 'bg-[#EDF2F8]/60' : 'hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <td className="max-w-[340px] px-5 py-3 align-top">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSectionIndex(0);
                            onSelectDocument(id);
                          }}
                          className="block max-w-full truncate text-left font-medium text-[#17202E] hover:text-[#0C3168] hover:underline"
                        >
                          {doc.title}
                        </button>
                        {(doc.author || doc.publishedDate) && (
                          <p className="mt-0.5 truncate text-xs text-[#6D7787]">
                            {[doc.author, doc.publishedDate]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top text-xs text-[#17202E]">
                        {getCategoryLabel(doc.categorySlug, categories)}
                      </td>
                      <td
                        className={`px-3 py-3 align-top text-xs font-medium ${statusToneClass(doc.status)}`}
                      >
                        {statusLabel(doc.status)}
                      </td>
                      <td className="px-3 py-3 align-top font-mono text-xs text-[#525E70]">
                        {doc.versionLabel || '—'}
                      </td>
                      <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums text-[#17202E]">
                        {typeof doc.sectionCount === 'number'
                          ? doc.sectionCount
                          : '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-3 align-top font-mono text-xs tabular-nums text-[#525E70]">
                        {formatDateTime(doc.updatedAt ?? doc.createdAt)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right align-top text-xs">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSectionIndex(0);
                            onSelectDocument(id);
                          }}
                          className="font-medium text-[#0C3168] hover:underline"
                        >
                          Abrir
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {selectedDocumentId && (
        <section
          aria-label="Detalle de documento seleccionado"
          className="border border-[#E0DBD0] bg-white"
        >
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E0DBD0] px-6 py-4">
            <div className="min-w-0 space-y-1">
              <h2 className="text-lg font-semibold text-[#17202E]">
                {selectedDocument?.title || 'Documento'}
              </h2>
              <p className="text-xs text-[#525E70]">
                {selectedDocument?.categorySlug && (
                  <>
                    <span>
                      {getCategoryLabel(selectedDocument.categorySlug, categories)}
                    </span>
                    <span aria-hidden="true"> · </span>
                  </>
                )}
                <span className="font-medium">
                  {statusLabel(selectedDocument?.status)}
                </span>
                <span aria-hidden="true"> · </span>
                <span className="font-mono">{selectedDocumentId}</span>
              </p>
              {selectedDocument?.sourceUrl &&
                isSafeHttpUrl(selectedDocument.sourceUrl) && (
                  <p className="pt-0.5 text-xs">
                    <a
                      href={selectedDocument.sourceUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="text-[#0C3168] hover:underline"
                    >
                      {selectedDocument.sourceUrl}
                    </a>
                  </p>
                )}
            </div>

            <button
              type="button"
              onClick={() => onSelectDocument(null)}
              className="inline-flex items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
            >
              <X className="h-3.5 w-3.5" />
              Cerrar detalle
            </button>
          </div>

          {detailError && (
            <div
              role="alert"
              className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-6 py-3 text-xs text-[#8E1F27]"
            >
              {detailError}
            </div>
          )}

          <div className="border-b border-[#E0DBD0] px-6 py-4">
            <h3 className="mb-3 text-sm font-semibold text-[#17202E]">
              Versiones del documento
            </h3>

            {versionsLoading ? (
              <p className="text-xs text-[#525E70]">Cargando versiones...</p>
            ) : versions.length === 0 ? (
              <p className="text-xs text-[#525E70]">
                No se devolvieron versiones para este documento.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#E0DBD0] text-[#525E70]">
                      <th className="py-2 pr-3 font-semibold">Versión</th>
                      <th className="py-2 pr-3 font-semibold">Estado</th>
                      <th className="py-2 pr-3 text-right font-semibold">
                        Secciones
                      </th>
                      <th className="py-2 pr-3 font-semibold">Fecha</th>
                      <th className="py-2 text-right font-semibold">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E0DBD0]">
                    {versions.map((ver) => {
                      const vid = getVersionId(ver);
                      const isCurrentVer = vid === selectedVersionId;
                      const isDraft = ver.status === 'borrador';
                      return (
                        <tr
                          key={vid}
                          className={
                            isCurrentVer ? 'bg-[#EDF2F8]/60' : 'hover:bg-[#FAF8F4]'
                          }
                        >
                          <td className="py-2.5 pr-3 font-mono text-[#17202E]">
                            {ver.versionLabel || vid}
                            {ver.isActive && (
                              <span className="ml-2 font-sans text-[11px] font-medium text-[#176A45]">
                                Activa en móvil
                              </span>
                            )}
                          </td>
                          <td
                            className={`py-2.5 pr-3 font-medium ${statusToneClass(ver.status)}`}
                          >
                            {statusLabel(ver.status)}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums text-[#17202E]">
                            {typeof ver.sectionCount === 'number'
                              ? ver.sectionCount
                              : '—'}
                          </td>
                          <td className="py-2.5 pr-3 font-mono tabular-nums text-[#525E70]">
                            {formatDateTime(ver.publishedAt ?? ver.createdAt)}
                          </td>
                          <td className="py-2.5 text-right">
                            <div className="inline-flex items-center gap-3">
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveSectionIndex(0);
                                  onSelectVersion(selectedDocumentId, vid);
                                }}
                                className="font-medium text-[#0C3168] hover:underline"
                              >
                                Ver secciones
                              </button>

                              {isDraft && selectedDocument && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onRequestPublishDraft(selectedDocument, ver)
                                  }
                                  className="bg-[#0C3168] px-3 py-1 font-medium text-white hover:bg-[#09244D]"
                                >
                                  Publicar borrador
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 divide-y divide-[#E0DBD0] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
            <div className="max-h-[420px] overflow-y-auto lg:col-span-5">
              <div className="sticky top-0 border-b border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2 text-xs text-[#525E70]">
                Secciones ({' '}
                <span className="font-mono tabular-nums text-[#17202E]">
                  {sections.length}
                </span>{' '}
                )
              </div>

              {sectionsLoading ? (
                <p className="p-5 text-xs text-[#525E70]">
                  Cargando secciones...
                </p>
              ) : sections.length === 0 ? (
                <p className="p-5 text-xs text-[#525E70]">
                  Selecciona una versión para leer sus secciones.
                </p>
              ) : (
                <ul className="divide-y divide-[#E0DBD0]">
                  {sections.map((section, idx) => (
                    <li key={section._id || `${section.orderIndex}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => setActiveSectionIndex(idx)}
                        className={`w-full px-4 py-2.5 text-left text-xs transition-colors ${
                          idx === safeSectionIdx
                            ? 'bg-[#EDF2F8] text-[#0C3168]'
                            : 'text-[#17202E] hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="font-medium">{section.heading}</span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                            #{idx + 1}
                          </span>
                        </div>
                        {section.pageReference && (
                          <span className="mt-0.5 block font-mono text-[11px] text-[#6D7787]">
                            {section.pageReference}
                          </span>
                        )}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="max-h-[420px] overflow-y-auto p-6 lg:col-span-7">
              {activeSection ? (
                <article className="space-y-3">
                  <div className="border-b border-[#E0DBD0] pb-2.5">
                    <p className="text-xs text-[#525E70]">
                      Sección{' '}
                      <span className="font-mono tabular-nums">
                        {activeSection.orderIndex + 1}
                      </span>
                      {activeSection.pageReference && (
                        <>
                          <span aria-hidden="true"> · </span>
                          <span className="font-mono">
                            {activeSection.pageReference}
                          </span>
                        </>
                      )}
                    </p>
                    <h4 className="mt-1 text-base font-semibold text-[#17202E]">
                      {activeSection.heading}
                    </h4>
                  </div>
                  <div className="max-w-[68ch] whitespace-pre-wrap text-[15px] leading-relaxed text-[#17202E]">
                    {activeSection.body}
                  </div>
                </article>
              ) : (
                <p className="text-xs text-[#525E70]">
                  Sin sección seleccionada.
                </p>
              )}
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
