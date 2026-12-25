import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  LIMITS,
  type CategoryItem,
  type EditableDocumentMetadata,
  type HierarchyLevel,
  type QueueItem,
} from '../types/comundoc.ts';
import { formatBytes, statusLabel } from '../lib/validation.ts';

interface QueueItemDetailProps {
  item: QueueItem;
  categories: CategoryItem[];
  onClose: () => void;
  onUpdateMetadata: (localId: string, patch: Partial<EditableDocumentMetadata>) => void;
  onRecheckDuplicate: (localId: string) => void;
  onOpenExistingDocument: (documentId: string) => void;
}

type DetailTab = 'metadata' | 'preview' | 'integrity';

function hierarchyLabel(level?: HierarchyLevel): string {
  switch (level) {
    case 'title':
      return 'Título';
    case 'chapter':
      return 'Capítulo';
    case 'section':
      return 'Sección';
    case 'article':
      return 'Artículo';
    default:
      return 'Párrafo';
  }
}

function hierarchyIndent(level?: HierarchyLevel): string {
  switch (level) {
    case 'title':
      return 'pl-3 font-semibold';
    case 'chapter':
      return 'pl-5 font-medium';
    case 'section':
      return 'pl-7';
    case 'article':
      return 'pl-9';
    default:
      return 'pl-5 text-[#525E70]';
  }
}

export function QueueItemDetail({
  item,
  categories,
  onClose,
  onUpdateMetadata,
  onRecheckDuplicate,
  onOpenExistingDocument,
}: QueueItemDetailProps) {
  const [tab, setTab] = useState<DetailTab>('metadata');
  const [selectedSectionIdx, setSelectedSectionIdx] = useState(0);

  const sections = item.parseResult?.sections ?? [];
  const safeSectionIdx =
    selectedSectionIdx < sections.length ? selectedSectionIdx : 0;
  const activeSection = sections[safeSectionIdx];

  const isLocked =
    item.operationStatus === 'subiendo' ||
    item.operationStatus === 'importando' ||
    item.operationStatus === 'publicando' ||
    item.operationStatus === 'publicado';

  const metadataOriginText =
    item.metadataSource === 'manifest'
      ? 'Completado desde manifiesto JSON'
      : item.metadataSource === 'comundoc_header'
        ? 'Extraído de cabecera COMUNDOC/1 (excluida del cuerpo)'
        : item.metadataSource === 'auto_suggested'
          ? 'Sugerencia automática inicial (revisa antes de guardar)'
          : 'Edición manual';

  return (
    <section
      aria-label={`Revisión de ${item.fileName}`}
      className="border border-[#E0DBD0] bg-white"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-[#E0DBD0] px-6 py-4">
        <div className="min-w-0 space-y-1">
          <h2 className="truncate text-lg font-semibold text-[#17202E]">
            {item.metadata.title || item.fileName}
          </h2>
          <p className="text-xs text-[#525E70]">
            <span className="font-mono">{item.fileName}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              {formatBytes(item.fileSizeBytes)}
            </span>
            <span aria-hidden="true"> · </span>
            <span>{metadataOriginText}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar panel de revisión"
          className="inline-flex shrink-0 items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
        >
          <X className="h-3.5 w-3.5" />
          Cerrar
        </button>
      </div>

      {item.duplicateResult?.isDuplicate && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C9363F]/25 bg-[#FCEEEF] px-6 py-3 text-xs text-[#8E1F27]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C9363F]" />
            <div>
              <p className="font-semibold">
                Importación bloqueada: huella SHA-256 duplicada en Convex
              </p>
              <p className="mt-0.5">
                {item.duplicateResult.matches[0]?.title
                  ? `Coincide con "${item.duplicateResult.matches[0].title}" (${statusLabel(item.duplicateResult.matches[0].status)}). No se sobrescribirá.`
                  : 'Ya existe un documento o versión con esta huella. No se sobrescribirá.'}
              </p>
            </div>
          </div>
          {item.duplicateResult.matches[0]?.documentId && (
            <button
              type="button"
              onClick={() =>
                onOpenExistingDocument(
                  item.duplicateResult!.matches[0].documentId!
                )
              }
              className="inline-flex shrink-0 items-center gap-1.5 border border-[#C9363F] bg-white px-3 py-1.5 text-xs font-medium text-[#C9363F] hover:bg-[#FCEEEF]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Ver documento existente
            </button>
          )}
        </div>
      )}

      {item.validationErrors.length > 0 && (
        <div className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-6 py-3 text-xs text-[#8E1F27]">
          <p className="font-semibold">
            Errores bloqueantes ({item.validationErrors.length})
          </p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {item.validationErrors.map((err, idx) => (
              <li key={`${idx}-${err}`}>{err}</li>
            ))}
          </ul>
        </div>
      )}

      <div
        role="tablist"
        aria-label="Secciones de revisión documental"
        className="flex flex-wrap items-center gap-6 border-b border-[#E0DBD0] bg-[#FAF8F4] px-6"
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'metadata'}
          onClick={() => setTab('metadata')}
          className={`relative whitespace-nowrap py-3 text-sm font-medium transition-colors ${
            tab === 'metadata'
              ? 'text-[#0C3168]'
              : 'text-[#525E70] hover:text-[#17202E]'
          }`}
        >
          Metadatos
          {tab === 'metadata' && (
            <span
              aria-hidden="true"
              className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0C3168]"
            />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'preview'}
          onClick={() => setTab('preview')}
          className={`relative whitespace-nowrap py-3 text-sm font-medium transition-colors ${
            tab === 'preview'
              ? 'text-[#0C3168]'
              : 'text-[#525E70] hover:text-[#17202E]'
          }`}
        >
          Índice y lectura (
          <span className="font-mono tabular-nums">{sections.length}</span>)
          {tab === 'preview' && (
            <span
              aria-hidden="true"
              className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0C3168]"
            />
          )}
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={tab === 'integrity'}
          onClick={() => setTab('integrity')}
          className={`relative whitespace-nowrap py-3 text-sm font-medium transition-colors ${
            tab === 'integrity'
              ? 'text-[#0C3168]'
              : 'text-[#525E70] hover:text-[#17202E]'
          }`}
        >
          Huellas y controles
          {item.validationWarnings.length > 0 && (
            <span className="ml-1.5 font-mono text-xs tabular-nums text-[#8A5306]">
              ({item.validationWarnings.length})
            </span>
          )}
          {tab === 'integrity' && (
            <span
              aria-hidden="true"
              className="absolute right-0 bottom-0 left-0 h-[2px] bg-[#0C3168]"
            />
          )}
        </button>
      </div>

      {tab === 'metadata' && (
        <div className="space-y-6 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
            <div className="space-y-1.5 lg:col-span-2">
              <label
                htmlFor={`meta-title-${item.localId}`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Título *
              </label>
              <input
                id={`meta-title-${item.localId}`}
                type="text"
                value={item.metadata.title}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, { title: e.target.value })
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`meta-category-${item.localId}`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Categoría *
              </label>
              <select
                id={`meta-category-${item.localId}`}
                value={item.metadata.categorySlug}
                disabled={isLocked || categories.length === 0}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, {
                    categorySlug: e.target.value,
                  })
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              >
                <option value="">Selecciona categoría...</option>
                {categories.map((cat) => (
                  <option key={cat.slug} value={cat.slug}>
                    {cat.name || cat.title || cat.slug}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`meta-version-${item.localId}`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Versión *
              </label>
              <input
                id={`meta-version-${item.localId}`}
                type="text"
                value={item.metadata.versionLabel}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, {
                    versionLabel: e.target.value,
                  })
                }
                placeholder="v1.0"
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`meta-date-${item.localId}`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Fecha publicada
              </label>
              <input
                id={`meta-date-${item.localId}`}
                type="text"
                value={item.metadata.publishedDate}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, {
                    publishedDate: e.target.value,
                  })
                }
                placeholder="AAAA-MM-DD"
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`meta-method-${item.localId}`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Método de extracción *
              </label>
              <select
                id={`meta-method-${item.localId}`}
                value={item.metadata.extractionMethod}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, {
                    extractionMethod: e.target.value as 'txt_utf8' | 'manual_txt',
                  })
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              >
                <option value="txt_utf8">txt_utf8</option>
                <option value="manual_txt">manual_txt</option>
              </select>
            </div>

            <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
              <label
                htmlFor={`meta-subtitle-${item.localId}`}
                className="block text-xs font-medium text-[#17202E]"
              >
                Subtítulo
              </label>
              <input
                id={`meta-subtitle-${item.localId}`}
                type="text"
                value={item.metadata.subtitle}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, { subtitle: e.target.value })
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              />
            </div>

            <div className="space-y-1.5 md:col-span-2 lg:col-span-3">
              <label
                htmlFor={`meta-summary-${item.localId}`}
                className="block text-xs font-medium text-[#17202E]"
              >
                Resumen editorial
              </label>
              <textarea
                id={`meta-summary-${item.localId}`}
                rows={2}
                value={item.metadata.summary}
                disabled={isLocked}
                onChange={(e) =>
                  onUpdateMetadata(item.localId, { summary: e.target.value })
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
              />
            </div>
          </div>

          <div className="border-t border-[#E0DBD0] pt-5">
            <h3 className="mb-4 text-sm font-semibold text-[#17202E]">
              Datos bibliográficos y fuente (opcionales)
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-author-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Autor / organismo
                </label>
                <input
                  id={`meta-author-${item.localId}`}
                  type="text"
                  value={item.metadata.author}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, { author: e.target.value })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-topic-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Tema
                </label>
                <input
                  id={`meta-topic-${item.localId}`}
                  type="text"
                  value={item.metadata.topic}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, { topic: e.target.value })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-type-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Tipo de documento
                </label>
                <input
                  id={`meta-type-${item.localId}`}
                  type="text"
                  value={item.metadata.documentType}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      documentType: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-code-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Código documental
                </label>
                <input
                  id={`meta-code-${item.localId}`}
                  type="text"
                  value={item.metadata.documentCode}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      documentCode: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-congress-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Congreso o pleno
                </label>
                <input
                  id={`meta-congress-${item.localId}`}
                  type="text"
                  value={item.metadata.congressOrPlenum}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      congressOrPlenum: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-leg-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Vigencia legislativa
                </label>
                <select
                  id={`meta-leg-${item.localId}`}
                  value={item.metadata.legislationStatus}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      legislationStatus: e.target
                        .value as EditableDocumentMetadata['legislationStatus'],
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                >
                  <option value="">Sin especificar (no inferir)</option>
                  <option value="vigente">Vigente</option>
                  <option value="derogada">Derogada</option>
                  <option value="proyecto">Proyecto</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-source-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Nombre de fuente
                </label>
                <input
                  id={`meta-source-${item.localId}`}
                  type="text"
                  value={item.metadata.sourceName}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      sourceName: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5 lg:col-span-2">
                <label
                  htmlFor={`meta-url-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  URL de fuente (http/https)
                </label>
                <input
                  id={`meta-url-${item.localId}`}
                  type="url"
                  value={item.metadata.sourceUrl}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      sourceUrl: e.target.value,
                    })
                  }
                  placeholder="https://"
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5 lg:col-span-2">
                <label
                  htmlFor={`meta-ref-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Referencia bibliográfica / edición
                </label>
                <input
                  id={`meta-ref-${item.localId}`}
                  type="text"
                  value={item.metadata.sourceReference}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      sourceReference: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-extkey-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Clave externa
                </label>
                <input
                  id={`meta-extkey-${item.localId}`}
                  type="text"
                  value={item.metadata.externalKey}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      externalKey: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-verification-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Estado de verificación
                </label>
                <select
                  id={`meta-verification-${item.localId}`}
                  value={item.metadata.verificationStatus}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      verificationStatus: e.target
                        .value as EditableDocumentMetadata['verificationStatus'],
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                >
                  <option value="pending_verification">
                    Pendiente de verificación
                  </option>
                  <option value="verified">Verificado</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-reuse-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Autorización de reúso
                </label>
                <select
                  id={`meta-reuse-${item.localId}`}
                  value={item.metadata.reuseAuthorization}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      reuseAuthorization: e.target
                        .value as EditableDocumentMetadata['reuseAuthorization'],
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                >
                  <option value="pending_check">Pendiente de revisión</option>
                  <option value="public_official_review_required">
                    Oficial público (requiere revisión)
                  </option>
                  <option value="authorized">Autorizado</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-pages-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Total de páginas
                </label>
                <input
                  id={`meta-pages-${item.localId}`}
                  type="text"
                  inputMode="numeric"
                  value={item.metadata.pageCountText}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      pageCountText: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm tabular-nums disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-tags-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Etiquetas (separadas por coma)
                </label>
                <input
                  id={`meta-tags-${item.localId}`}
                  type="text"
                  value={item.metadata.tagsText}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      tagsText: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-sort-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Orden numérico
                </label>
                <input
                  id={`meta-sort-${item.localId}`}
                  type="text"
                  inputMode="numeric"
                  value={item.metadata.sortOrderText}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      sortOrderText: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm tabular-nums disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`meta-note-${item.localId}`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Nota de cambio
                </label>
                <input
                  id={`meta-note-${item.localId}`}
                  type="text"
                  value={item.metadata.changeNote}
                  disabled={isLocked}
                  onChange={(e) =>
                    onUpdateMetadata(item.localId, {
                      changeNote: e.target.value,
                    })
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3F0E9]"
                />
              </div>
            </div>
            <p className="mt-4 text-xs text-[#6D7787]">
              Los campos opcionales vacíos se omiten al enviar a Convex (nunca se
              envía null).
            </p>
          </div>
        </div>
      )}

      {tab === 'preview' && (
        <div className="grid grid-cols-1 divide-y divide-[#E0DBD0] lg:grid-cols-12 lg:divide-x lg:divide-y-0">
          <div className="max-h-[540px] overflow-y-auto lg:col-span-5">
            <div className="sticky top-0 flex items-center justify-between border-b border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2.5 text-xs text-[#525E70]">
              <span>
                Índice ({' '}
                <span className="font-mono tabular-nums text-[#17202E]">
                  {sections.length}
                </span>{' '}
                / {LIMITS.MAX_SECTIONS_PER_VERSION})
              </span>
              <span className="font-mono tabular-nums">
                {formatBytes(item.parseResult?.totalBytes ?? 0)}
              </span>
            </div>

            {sections.length === 0 ? (
              <p className="p-6 text-sm text-[#525E70]">
                Sin secciones detectadas.
              </p>
            ) : (
              <ul className="divide-y divide-[#E0DBD0]">
                {sections.map((section, idx) => {
                  const isActive = idx === safeSectionIdx;
                  const headingTooLong =
                    section.headingLength > LIMITS.MAX_HEADING_LENGTH;
                  const bodyTooLarge =
                    section.bodyBytes > LIMITS.MAX_SECTION_BODY_BYTES;
                  return (
                    <li key={`${section.orderIndex}-${idx}`}>
                      <button
                        type="button"
                        onClick={() => setSelectedSectionIdx(idx)}
                        className={`w-full py-2.5 pr-4 text-left text-xs transition-colors ${hierarchyIndent(section.hierarchyLevel)} ${
                          isActive
                            ? 'bg-[#EDF2F8] text-[#0C3168]'
                            : 'text-[#17202E] hover:bg-[#FAF8F4]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="break-words">{section.heading}</span>
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                            #{idx + 1}
                          </span>
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[11px] text-[#6D7787]">
                          <span>{hierarchyLabel(section.hierarchyLevel)}</span>
                          {section.pageReference && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {section.pageReference}
                              </span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span
                            className={`font-mono tabular-nums ${bodyTooLarge ? 'text-[#C9363F]' : ''}`}
                          >
                            {formatBytes(section.bodyBytes)}
                          </span>
                          {headingTooLong && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="font-medium text-[#C9363F]">
                                {section.headingLength} car.
                              </span>
                            </>
                          )}
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="max-h-[540px] overflow-y-auto p-6 lg:col-span-7">
            {activeSection ? (
              <article className="space-y-4">
                <div className="space-y-1 border-b border-[#E0DBD0] pb-3">
                  <p className="text-xs text-[#525E70]">
                    Sección{' '}
                    <span className="font-mono tabular-nums">
                      {activeSection.orderIndex + 1}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>{hierarchyLabel(activeSection.hierarchyLevel)}</span>
                    {activeSection.pageReference && (
                      <>
                        <span aria-hidden="true"> · </span>
                        <span className="font-mono tabular-nums">
                          {activeSection.pageReference}
                        </span>
                      </>
                    )}
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {activeSection.headingLength}/{LIMITS.MAX_HEADING_LENGTH}{' '}
                      car.
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span className="font-mono tabular-nums">
                      {formatBytes(activeSection.bodyBytes)}/60.0 KB
                    </span>
                  </p>
                  <h3 className="text-lg font-semibold leading-snug text-[#17202E]">
                    {activeSection.heading}
                  </h3>
                </div>

                <div className="max-w-[68ch] whitespace-pre-wrap text-[15px] leading-relaxed text-[#17202E]">
                  {activeSection.body}
                </div>
              </article>
            ) : (
              <p className="text-sm text-[#525E70]">
                Selecciona una sección del índice para leer su contenido.
              </p>
            )}
          </div>
        </div>
      )}

      {tab === 'integrity' && (
        <div className="space-y-6 p-6">
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="space-y-1.5 border border-[#E0DBD0] bg-[#FAF8F4] p-4">
              <p className="text-xs font-medium text-[#525E70]">
                SHA-256 archivo original TXT
              </p>
              <p className="break-all font-mono text-xs text-[#17202E]">
                {item.sourceFileSha256 || 'Calculando...'}
              </p>
            </div>
            <div className="space-y-1.5 border border-[#E0DBD0] bg-[#FAF8F4] p-4">
              <p className="text-xs font-medium text-[#525E70]">
                SHA-256 contenido normalizado
              </p>
              <p className="break-all font-mono text-xs text-[#17202E]">
                {item.contentSha256 || 'Calculando...'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 border border-[#E0DBD0] p-4">
            <div className="space-y-0.5 text-sm">
              <p className="font-medium text-[#17202E]">
                Consulta de duplicados en Convex
              </p>
              {item.duplicateCheckState === 'checking' && (
                <p className="text-xs text-[#525E70]">
                  Consultando <span className="font-mono">checkDuplicateFingerprint</span>...
                </p>
              )}
              {item.duplicateCheckState === 'checked' &&
                !item.duplicateResult?.isDuplicate && (
                  <p className="inline-flex items-center gap-1.5 text-xs text-[#176A45]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Sin coincidencias de huella en el catálogo.
                  </p>
                )}
              {item.duplicateCheckState === 'checked' &&
                item.duplicateResult?.isDuplicate && (
                  <p className="text-xs text-[#C9363F]">
                    Coincidencia encontrada: se bloquea la importación para evitar
                    sobrescrituras accidentales.
                  </p>
                )}
              {item.duplicateCheckState === 'error' && (
                <p className="text-xs text-[#C9363F]">
                  Error al consultar duplicados:{' '}
                  {item.duplicateCheckError || 'reintenta la consulta.'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onRecheckDuplicate(item.localId)}
              disabled={item.duplicateCheckState === 'checking'}
              className="inline-flex items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Volver a comprobar
            </button>
          </div>

          <div className="space-y-2 border-t border-[#E0DBD0] pt-4 text-xs">
            <p className="font-semibold text-[#17202E]">
              Resumen de límites técnicos
            </p>
            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <div className="border border-[#E0DBD0] p-3">
                <dt className="text-[#525E70]">Secciones detectadas</dt>
                <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-[#17202E]">
                  {sections.length} / {LIMITS.MAX_SECTIONS_PER_VERSION}
                </dd>
              </div>
              <div className="border border-[#E0DBD0] p-3">
                <dt className="text-[#525E70]">Tamaño archivo original</dt>
                <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-[#17202E]">
                  {formatBytes(item.fileSizeBytes)} / 20.00 MB
                </dd>
              </div>
              <div className="border border-[#E0DBD0] p-3">
                <dt className="text-[#525E70]">Páginas referenciadas</dt>
                <dd className="mt-1 font-mono text-sm font-medium tabular-nums text-[#17202E]">
                  {item.parseResult?.pageCount ?? '—'}
                </dd>
              </div>
            </dl>
          </div>

          {item.validationWarnings.length > 0 && (
            <div className="border border-[#8A5306]/25 bg-[#FBF4E7] p-4 text-xs text-[#6B4105]">
              <p className="font-semibold">
                Advertencias ({item.validationWarnings.length})
              </p>
              <ul className="mt-1.5 list-disc space-y-1 pl-4">
                {item.validationWarnings.map((warn, idx) => (
                  <li key={`${idx}-${warn}`}>{warn}</li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
