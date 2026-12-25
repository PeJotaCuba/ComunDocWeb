import { useRef, useState, type DragEvent } from 'react';
import {
  FileJson,
  FileText,
  Trash2,
  Upload,
  AlertTriangle,
  ExternalLink,
  RotateCcw,
} from 'lucide-react';
import {
  LIMITS,
  type CategoryItem,
  type EditableDocumentMetadata,
  type ManifestEntry,
  type QueueItem,
} from '../types/comundoc.ts';
import {
  formatBytes,
  getCategoryLabel,
  isItemEligibleForSelection,
  isTransientBusy,
} from '../lib/validation.ts';
import { QueueItemDetail } from './QueueItemDetail.tsx';

interface UploadWorkspaceProps {
  username: string;
  sessionExpiresAt: number;
  categories: CategoryItem[];
  categoriesLoaded: boolean;
  categoriesError?: string;
  missingCategoryLabels: string[];
  onRetryCategories: () => void;
  onOpenInitializeCategories: () => void;
  onOpenChangePassword: () => void;
  queue: QueueItem[];
  manifestFileName?: string;
  manifestEntries: ManifestEntry[];
  manifestError?: string;
  batchBusy: boolean;
  onAddTextFiles: (files: File[]) => void;
  onAttachManifestFile: (file: File) => void;
  onClearManifest: () => void;
  onToggleItemSelection: (localId: string) => void;
  onToggleSelectAllValid: () => void;
  onRemoveItem: (localId: string) => void;
  onUpdateMetadata: (localId: string, patch: Partial<EditableDocumentMetadata>) => void;
  onRecheckDuplicate: (localId: string) => void;
  onRequestSaveDrafts: () => void;
  onRequestPublishSelected: () => void;
  onRetryItem: (localId: string) => void;
  onOpenExistingDocument: (documentId: string) => void;
}

function operationStatusText(item: QueueItem): {
  label: string;
  toneClass: string;
} {
  switch (item.operationStatus) {
    case 'analizando':
      return { label: 'Analizando...', toneClass: 'text-[#525E70]' };
    case 'duplicado':
      return { label: 'Duplicado bloqueado', toneClass: 'text-[#C9363F]' };
    case 'invalido':
      return {
        label: `Inválido (${item.validationErrors.length})`,
        toneClass: 'text-[#C9363F]',
      };
    case 'subiendo':
      return {
        label: item.progressLabel || 'Subiendo...',
        toneClass: 'text-[#0C3168]',
      };
    case 'importando':
      return {
        label: item.progressLabel || 'Importando...',
        toneClass: 'text-[#0C3168]',
      };
    case 'borrador_guardado':
      return {
        label: item.verifiedAfterWrite
          ? 'Borrador verificado'
          : 'Borrador guardado',
        toneClass: 'text-[#0C3168]',
      };
    case 'publicando':
      return {
        label: item.progressLabel || 'Publicando...',
        toneClass: 'text-[#0C3168]',
      };
    case 'publicado':
      return {
        label: item.verifiedAfterWrite
          ? 'Publicado y verificado'
          : 'Publicado',
        toneClass: 'text-[#176A45]',
      };
    case 'error':
      return { label: 'Error', toneClass: 'text-[#C9363F]' };
    default:
      if (item.duplicateCheckState === 'checking') {
        return { label: 'Verificando huella...', toneClass: 'text-[#525E70]' };
      }
      return { label: 'Listo para revisar', toneClass: 'text-[#176A45]' };
  }
}

function sourceBadgeText(item: QueueItem): string {
  switch (item.metadataSource) {
    case 'manifest':
      return 'Manifiesto JSON';
    case 'comundoc_header':
      return 'COMUNDOC/1';
    case 'auto_suggested':
      return 'Sugerencia';
    default:
      return 'Manual';
  }
}

export function UploadWorkspace({
  username,
  sessionExpiresAt,
  categories,
  categoriesLoaded,
  categoriesError,
  missingCategoryLabels,
  onRetryCategories,
  onOpenInitializeCategories,
  onOpenChangePassword,
  queue,
  manifestFileName,
  manifestEntries,
  manifestError,
  batchBusy,
  onAddTextFiles,
  onAttachManifestFile,
  onClearManifest,
  onToggleItemSelection,
  onToggleSelectAllValid,
  onRemoveItem,
  onUpdateMetadata,
  onRecheckDuplicate,
  onRequestSaveDrafts,
  onRequestPublishSelected,
  onRetryItem,
  onOpenExistingDocument,
}: UploadWorkspaceProps) {
  const [dragging, setDragging] = useState(false);
  const [activeItemId, setActiveItemId] = useState<string | null>(null);
  const [dropWarning, setDropWarning] = useState<string | null>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);
  const manifestInputRef = useRef<HTMLInputElement>(null);

  const eligibleItems = queue.filter(isItemEligibleForSelection);
  const selectedEligible = eligibleItems.filter((item) => item.selected);
  const allEligibleSelected =
    eligibleItems.length > 0 && selectedEligible.length === eligibleItems.length;

  const activeItem =
    queue.find((q) => q.localId === activeItemId) ||
    (queue.length > 0 && activeItemId !== '__none__' ? queue[0] : undefined);

  const expiryText = new Intl.DateTimeFormat('es-ES', {
    hour: '2-digit',
    minute: '2-digit',
    day: '2-digit',
    month: 'short',
  }).format(new Date(sessionExpiresAt));

  const handleIncomingFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    const jsonFiles = files.filter((f) =>
      f.name.toLowerCase().endsWith('.json')
    );
    const txtFiles = files.filter(
      (f) => !f.name.toLowerCase().endsWith('.json')
    );

    const warnings: string[] = [];
    if (jsonFiles.length > 0) {
      onAttachManifestFile(jsonFiles[0]);
      if (jsonFiles.length > 1) {
        warnings.push('Solo se cargó el primer archivo JSON como manifiesto.');
      }
    }

    if (txtFiles.length > 0) {
      const nonTxt = txtFiles.filter(
        (f) =>
          !f.name.toLowerCase().endsWith('.txt') &&
          f.type &&
          !f.type.startsWith('text/')
      );
      if (nonTxt.length > 0) {
        warnings.push(
          `Se omitieron ${nonTxt.length} archivo(s) que no parecen ser TXT UTF-8.`
        );
      }
      const validTxt = txtFiles.filter((f) => !nonTxt.includes(f));
      if (validTxt.length > 0) {
        const remaining = LIMITS.MAX_FILES_PER_BATCH - queue.length;
        if (remaining <= 0) {
          warnings.push(
            `La cola ya alcanzó el máximo de ${LIMITS.MAX_FILES_PER_BATCH} archivos por lote.`
          );
        } else {
          if (validTxt.length > remaining) {
            warnings.push(
              `Solo se agregaron ${remaining} archivo(s) para respetar el tope de ${LIMITS.MAX_FILES_PER_BATCH} por lote.`
            );
          }
          onAddTextFiles(validTxt.slice(0, remaining));
          setActiveItemId(null);
        }
      }
    }

    setDropWarning(warnings.length > 0 ? warnings.join(' ') : null);
  };

  const onDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    handleIncomingFiles(e.dataTransfer.files);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-baseline justify-between gap-4 border-b border-[#E0DBD0] pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-[#17202E]">
            Cargar documentos
          </h1>
          <p className="mt-1 text-sm text-[#525E70]">
            Máximo <span className="font-mono tabular-nums">10</span> archivos TXT
            UTF-8 por lote y <span className="font-mono tabular-nums">20 MB</span>{' '}
            cada uno. Nada se publica automáticamente.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-[#525E70]">
          <span>
            Sesión: <strong className="font-medium text-[#17202E]">{username}</strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Expira:{' '}
            <span className="font-mono tabular-nums">{expiryText}</span>
          </span>
          <span aria-hidden="true">·</span>
          <button
            type="button"
            onClick={onOpenChangePassword}
            className="font-medium text-[#0C3168] hover:underline"
          >
            Cambiar contraseña
          </button>
        </div>
      </div>

      {categoriesError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#C9363F]" />
            <span>{categoriesError}</span>
          </div>
          <button
            type="button"
            onClick={onRetryCategories}
            className="border border-[#C9363F] bg-white px-3 py-1 text-xs font-medium text-[#C9363F] hover:bg-[#FCEEEF]"
          >
            Reintentar lectura
          </button>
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
            <p className="text-xs leading-relaxed text-[#525E70]">
              Faltantes: {missingCategoryLabels.join(', ')}. No se crean
              automáticamente ni se sobrescriben las existentes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenInitializeCategories}
              className="bg-[#0C3168] px-3.5 py-1.5 text-xs font-medium text-white hover:bg-[#09244D]"
            >
              Inicializar categorías faltantes
            </button>
            <button
              type="button"
              onClick={onRetryCategories}
              className="border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9]"
            >
              Actualizar
            </button>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={onDrop}
          className={`flex min-h-[164px] flex-col items-center justify-center border border-dashed px-6 py-8 text-center transition-colors lg:col-span-9 ${
            dragging
              ? 'border-[#0C3168] bg-[#EDF2F8]'
              : 'border-[#C9C2B3] bg-white hover:border-[#0C3168]/70'
          }`}
        >
          <Upload className="mb-2.5 h-6 w-6 text-[#0C3168]" />
          <p className="text-sm font-medium text-[#17202E]">
            Arrastra y suelta aquí tus archivos TXT UTF-8
          </p>
          <p className="mt-1 text-xs text-[#525E70]">
            Acepta TXT normal o con cabecera{' '}
            <span className="font-mono">COMUNDOC/1</span> y separador{' '}
            <span className="font-mono">---CONTENIDO---</span>.
          </p>
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => txtInputRef.current?.click()}
              className="whitespace-nowrap bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-50"
            >
              Seleccionar archivos TXT
            </button>
            <span className="font-mono text-xs tabular-nums text-[#6D7787]">
              {queue.length} / {LIMITS.MAX_FILES_PER_BATCH} en cola
            </span>
          </div>
          <input
            ref={txtInputRef}
            type="file"
            multiple
            accept=".txt,text/plain"
            className="hidden"
            onChange={(e) => {
              handleIncomingFiles(e.target.files);
              e.target.value = '';
            }}
          />
        </div>

        <div className="flex flex-col justify-between border border-[#E0DBD0] bg-white p-5 lg:col-span-3">
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#17202E]">
              <FileJson className="h-4 w-4 text-[#0C3168]" />
              <span>Manifiesto JSON (opcional)</span>
            </div>
            <p className="text-xs leading-relaxed text-[#525E70]">
              Empareja metadatos automáticamente usando el campo{' '}
              <span className="font-mono">preparedTextFile</span>.
            </p>
            {manifestFileName && (
              <p className="text-xs text-[#176A45]">
                <span className="font-mono">{manifestFileName}</span> ·{' '}
                <span className="font-mono tabular-nums">
                  {manifestEntries.length}
                </span>{' '}
                registros
              </p>
            )}
            {manifestError && (
              <p className="text-xs text-[#C9363F]">{manifestError}</p>
            )}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={batchBusy}
              onClick={() => manifestInputRef.current?.click()}
              className="whitespace-nowrap border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-50"
            >
              {manifestFileName ? 'Cambiar JSON' : 'Adjuntar JSON'}
            </button>
            {manifestFileName && (
              <button
                type="button"
                onClick={onClearManifest}
                className="text-xs font-medium text-[#525E70] hover:text-[#C9363F] hover:underline"
              >
                Quitar
              </button>
            )}
          </div>
          <input
            ref={manifestInputRef}
            type="file"
            accept=".json,application/json"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) onAttachManifestFile(f);
              e.target.value = '';
            }}
          />
        </div>
      </div>

      {dropWarning && (
        <div className="border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-2.5 text-xs text-[#6B4105]">
          {dropWarning}
        </div>
      )}

      <div className="border border-[#E0DBD0] bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#E0DBD0] bg-[#FAF8F4] px-5 py-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#17202E]">
              <input
                type="checkbox"
                checked={allEligibleSelected}
                disabled={eligibleItems.length === 0 || batchBusy}
                onChange={onToggleSelectAllValid}
                className="h-4 w-4 accent-[#0C3168]"
              />
              <span>
                Seleccionar todos los válidos (
                <span className="font-mono tabular-nums">
                  {eligibleItems.length}
                </span>
                )
              </span>
            </label>
            <span className="text-xs text-[#525E70]">
              <span className="font-mono tabular-nums text-[#17202E]">
                {selectedEligible.length}
              </span>{' '}
              seleccionado(s)
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={
                selectedEligible.length === 0 ||
                batchBusy ||
                categories.length === 0
              }
              onClick={onRequestSaveDrafts}
              className="whitespace-nowrap border border-[#0C3168] bg-white px-4 py-2 text-xs font-medium text-[#0C3168] transition-colors hover:bg-[#EDF2F8] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Guardar borrador
            </button>

            <button
              type="button"
              disabled={
                selectedEligible.length === 0 ||
                batchBusy ||
                categories.length === 0
              }
              onClick={onRequestPublishSelected}
              className="whitespace-nowrap bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:cursor-not-allowed disabled:opacity-45"
            >
              Publicar seleccionados
            </button>
          </div>
        </div>

        {queue.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <FileText className="mb-2 h-6 w-6 text-[#6D7787]" />
            <p className="text-sm font-medium text-[#17202E]">
              La cola de carga está vacía
            </p>
            <p className="mt-1 text-xs text-[#525E70]">
              Agrega uno o varios archivos TXT UTF-8 para analizar sus secciones,
              calcular SHA-256 y verificar duplicados.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-[#E0DBD0] bg-white text-xs font-semibold text-[#525E70]">
                  <th className="w-10 px-4 py-3">
                    <span className="sr-only">Seleccionar</span>
                  </th>
                  <th className="px-3 py-3">Documento / archivo</th>
                  <th className="px-3 py-3">Categoría</th>
                  <th className="px-3 py-3 text-right">Secciones</th>
                  <th className="px-3 py-3 text-right">Tamaño</th>
                  <th className="px-3 py-3">Origen</th>
                  <th className="px-3 py-3">Estado</th>
                  <th className="px-4 py-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E0DBD0]">
                {queue.map((item) => {
                  const eligible = isItemEligibleForSelection(item);
                  const busy = isTransientBusy(item);
                  const status = operationStatusText(item);
                  const isActiveRow = activeItem?.localId === item.localId;

                  return (
                    <tr
                      key={item.localId}
                      className={`transition-colors ${
                        isActiveRow ? 'bg-[#EDF2F8]/60' : 'hover:bg-[#FAF8F4]'
                      }`}
                    >
                      <td className="px-4 py-3 align-top">
                        <input
                          type="checkbox"
                          aria-label={`Seleccionar ${item.fileName}`}
                          checked={item.selected && eligible}
                          disabled={!eligible || batchBusy || busy}
                          onChange={() => onToggleItemSelection(item.localId)}
                          className="mt-0.5 h-4 w-4 accent-[#0C3168] disabled:opacity-40"
                        />
                      </td>
                      <td className="max-w-[300px] px-3 py-3 align-top">
                        <button
                          type="button"
                          onClick={() => setActiveItemId(item.localId)}
                          className="block max-w-full truncate text-left font-medium text-[#17202E] hover:text-[#0C3168] hover:underline"
                        >
                          {item.metadata.title || item.fileName}
                        </button>
                        <p className="mt-0.5 truncate font-mono text-[11px] text-[#6D7787]">
                          {item.fileName} · {item.metadata.versionLabel || 'sin versión'}
                        </p>
                      </td>
                      <td className="px-3 py-3 align-top text-xs text-[#17202E]">
                        {item.metadata.categorySlug
                          ? getCategoryLabel(item.metadata.categorySlug, categories)
                          : 'Por seleccionar'}
                      </td>
                      <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums text-[#17202E]">
                        {item.parseResult ? (
                          <span>
                            {item.parseResult.sections.length}
                            {item.parseResult.pageCount
                              ? ` · ${item.parseResult.pageCount}p`
                              : ''}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-3 text-right align-top font-mono text-xs tabular-nums text-[#525E70]">
                        {formatBytes(item.fileSizeBytes)}
                      </td>
                      <td className="px-3 py-3 align-top text-xs text-[#525E70]">
                        {sourceBadgeText(item)}
                      </td>
                      <td className="max-w-[220px] px-3 py-3 align-top text-xs">
                        <span className={`font-medium ${status.toneClass}`}>
                          {status.label}
                        </span>
                        {item.validationWarnings.length > 0 &&
                          item.validationErrors.length === 0 &&
                          item.operationStatus === 'listo' && (
                            <p className="mt-0.5 text-[11px] text-[#8A5306]">
                              {item.validationWarnings.length} advertencia(s)
                            </p>
                          )}
                        {item.operationMessage && (
                          <p className="mt-0.5 text-[11px] leading-snug text-[#525E70]">
                            {item.operationMessage}
                          </p>
                        )}
                        {busy && typeof item.progressPercent === 'number' && (
                          <div className="mt-1.5 h-1.5 w-full bg-[#E0DBD0]">
                            <div
                              className="h-full bg-[#0C3168]"
                              style={{
                                width: `${Math.min(100, Math.max(8, item.progressPercent))}%`,
                              }}
                            />
                          </div>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-3 text-right align-top text-xs">
                        <div className="inline-flex items-center gap-2.5">
                          <button
                            type="button"
                            onClick={() => setActiveItemId(item.localId)}
                            className="font-medium text-[#0C3168] hover:underline"
                          >
                            Revisar
                          </button>

                          {item.operationStatus === 'duplicado' &&
                            item.duplicateResult?.matches[0]?.documentId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenExistingDocument(
                                    item.duplicateResult!.matches[0].documentId!
                                  )
                                }
                                className="inline-flex items-center gap-1 font-medium text-[#C9363F] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Ver
                              </button>
                            )}

                          {item.operationStatus === 'error' && (
                            <button
                              type="button"
                              disabled={batchBusy}
                              onClick={() => onRetryItem(item.localId)}
                              className="inline-flex items-center gap-1 font-medium text-[#0C3168] hover:underline disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reintentar
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => {
                              if (activeItemId === item.localId) {
                                setActiveItemId('__none__');
                              }
                              onRemoveItem(item.localId);
                            }}
                            aria-label={`Quitar ${item.fileName}`}
                            className="text-[#6D7787] hover:text-[#C9363F] disabled:opacity-40"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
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

      {activeItem && (
        <QueueItemDetail
          item={activeItem}
          categories={categories}
          onClose={() => setActiveItemId('__none__')}
          onUpdateMetadata={onUpdateMetadata}
          onRecheckDuplicate={onRecheckDuplicate}
          onOpenExistingDocument={onOpenExistingDocument}
        />
      )}
    </div>
  );
}
