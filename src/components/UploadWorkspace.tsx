import { useRef, useState, type DragEvent } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  FileJson,
  FileText,
  Plus,
  RotateCcw,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  LIMITS,
  type AuthorPortraitSummary,
  type CategoryItem,
  type DocumentSectionInput,
  type EditableDocumentMetadata,
  type ManifestEntry,
  type QueueItem,
} from '../types/comundoc.ts';
import type { StructuralProfile } from '../lib/editorialClassifier.ts';
import {
  formatBytes,
  getCategoryLabel,
  hasUnconfirmedStructuralWarnings,
  isItemEligibleForPublish,
  isItemEligibleForSelection,
  isTransientBusy,
} from '../lib/validation.ts';
import { QueueItemDetail, type ImportWizardStep } from './QueueItemDetail.tsx';

export type { ImportWizardStep };

interface UploadWorkspaceProps {
  categories: CategoryItem[];
  categoriesLoaded: boolean;
  categoriesError?: string;
  missingCategoryLabels: string[];
  portraits?: AuthorPortraitSummary[];
  onRetryCategories: () => void;
  onOpenInitializeCategories: () => void;
  queue: QueueItem[];
  activeItemId: string | null;
  activeStep: ImportWizardStep;
  onSelectActiveItem: (localId: string | null) => void;
  onSelectStep: (step: ImportWizardStep) => void;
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
  onUpdateMetadata: (
    localId: string,
    patch: Partial<EditableDocumentMetadata>
  ) => void;
  onUpdateSections: (
    localId: string,
    nextSections: DocumentSectionInput[]
  ) => void;
  onReparseWithProfile: (localId: string, profile: StructuralProfile) => void;
  onToggleStructuralReview: (localId: string, confirmed: boolean) => void;
  onRecheckDuplicate: (localId: string) => void;
  onRequestSaveDrafts: (itemIds?: string[]) => void;
  onRequestPublishSelected: (itemIds?: string[]) => void;
  onRetryItem: (localId: string) => void;
  onOpenExistingDocument: (documentId: string) => void;
}

const STEPS: readonly {
  id: ImportWizardStep;
  number: string;
  label: string;
  shortLabel: string;
}[] = [
  { id: 'upload', number: '1', label: 'Cargar TXT', shortLabel: 'Cargar' },
  {
    id: 'classify',
    number: '2',
    label: 'Clasificar y metadatos',
    shortLabel: 'Metadatos',
  },
  {
    id: 'structure',
    number: '3',
    label: 'Secciones y vista móvil',
    shortLabel: 'Vista móvil',
  },
  {
    id: 'publish',
    number: '4',
    label: 'Guardar o publicar',
    shortLabel: 'Confirmar',
  },
];

function operationStatusText(item: QueueItem): {
  label: string;
  toneClass: string;
} {
  switch (item.operationStatus) {
    case 'analizando':
      return { label: 'Analizando...', toneClass: 'text-[#4C586A]' };
    case 'duplicado':
      return { label: 'Duplicado bloqueado', toneClass: 'text-[#C9363F]' };
    case 'invalido':
      return {
        label: `Incompleto (${item.validationErrors.length})`,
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
        label: item.verifiedAfterWrite ? 'Publicado y verificado' : 'Publicado',
        toneClass: 'text-[#176A45]',
      };
    case 'error':
      return { label: 'Error', toneClass: 'text-[#C9363F]' };
    default:
      if (item.duplicateCheckState === 'checking') {
        return { label: 'Verificando huella...', toneClass: 'text-[#4C586A]' };
      }
      if (hasUnconfirmedStructuralWarnings(item)) {
        return {
          label: 'Revisar alertas',
          toneClass: 'text-[#8A5306]',
        };
      }
      return { label: 'Listo', toneClass: 'text-[#176A45]' };
  }
}

export function UploadWorkspace({
  categories,
  categoriesLoaded,
  categoriesError,
  missingCategoryLabels,
  portraits,
  onRetryCategories,
  onOpenInitializeCategories,
  queue,
  activeItemId,
  activeStep,
  onSelectActiveItem,
  onSelectStep,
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
  onUpdateSections,
  onReparseWithProfile,
  onToggleStructuralReview,
  onRecheckDuplicate,
  onRequestSaveDrafts,
  onRequestPublishSelected,
  onRetryItem,
  onOpenExistingDocument,
}: UploadWorkspaceProps) {
  const [dragging, setDragging] = useState(false);
  const [dropWarning, setDropWarning] = useState<string | null>(null);
  const txtInputRef = useRef<HTMLInputElement>(null);
  const manifestInputRef = useRef<HTMLInputElement>(null);

  const eligibleItems = queue.filter(isItemEligibleForSelection);
  const selectedEligible = eligibleItems.filter((item) => item.selected);
  const selectedNeedingStructuralReview = selectedEligible.filter(
    (item) => !isItemEligibleForPublish(item)
  );
  const allEligibleSelected =
    eligibleItems.length > 0 && selectedEligible.length === eligibleItems.length;

  const activeItem =
    queue.find((q) => q.localId === activeItemId) ||
    (queue.length > 0 ? queue[0] : undefined);

  const effectiveStep: ImportWizardStep =
    queue.length === 0 ? 'upload' : activeStep;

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
          const wasEmpty = queue.length === 0;
          onAddTextFiles(validTxt.slice(0, remaining));
          if (wasEmpty) {
            onSelectStep('classify');
          }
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
    <div className="space-y-5">
      {/* Encabezado editorial */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD2] pb-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
            Flujo editorial guiado · TXT UTF-8
          </p>
          <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E]">
            Importar documentos TXT
          </h1>
          <p className="mt-1 text-sm text-[#4C586A]">
            Carga individual o por lotes (hasta{' '}
            <span className="font-mono tabular-nums">10</span> archivos ·{' '}
            <span className="font-mono tabular-nums">20 MB</span> c/u) sin JSON
            obligatorio. Tus cambios se conservan al cambiar de apartado.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={batchBusy || queue.length >= LIMITS.MAX_FILES_PER_BATCH}
            onClick={() => txtInputRef.current?.click()}
            className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#0C3168] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            Añadir TXT ({queue.length}/{LIMITS.MAX_FILES_PER_BATCH})
          </button>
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
      </div>

      {/* Alertas de categorías */}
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
            className="min-h-[34px] border border-[#C9363F] bg-white px-3 py-1 text-xs font-medium text-[#C9363F] hover:bg-[#FCEEEF]"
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

      {dropWarning && (
        <div className="border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-2.5 text-xs text-[#6B4105]">
          {dropWarning}
        </div>
      )}

      {/* Barra guiada de 4 pasos */}
      <nav
        aria-label="Pasos del flujo de importación TXT"
        className="grid grid-cols-2 divide-y divide-[#E2DDD2] border border-[#E2DDD2] bg-white sm:grid-cols-4 sm:divide-x sm:divide-y-0"
      >
        {STEPS.map((step) => {
          const isCurrent = effectiveStep === step.id;
          const isDisabled = step.id !== 'upload' && queue.length === 0;
          return (
            <button
              key={step.id}
              type="button"
              disabled={isDisabled}
              aria-current={isCurrent ? 'step' : undefined}
              onClick={() => onSelectStep(step.id)}
              className={`flex min-h-[48px] items-center gap-2.5 px-4 py-3 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                isCurrent
                  ? 'bg-[#EDF2F8] text-[#0C3168]'
                  : 'bg-white text-[#4C586A] hover:bg-[#FAF8F4] hover:text-[#17202E]'
              }`}
            >
              <span
                className={`flex h-6 w-6 shrink-0 items-center justify-center font-mono text-xs font-bold tabular-nums ${
                  isCurrent
                    ? 'bg-[#0C3168] text-white'
                    : 'border border-[#C9C2B3] bg-[#FAF8F4] text-[#4C586A]'
                }`}
              >
                {step.number}
              </span>
              <span className="truncate text-xs font-semibold sm:text-[13px]">
                <span className="hidden md:inline">{step.label}</span>
                <span className="md:hidden">{step.shortLabel}</span>
              </span>
            </button>
          );
        })}
      </nav>

      {/* Si la cola está vacía, mostrar Paso 1 a ancho completo */}
      {queue.length === 0 ? (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={`flex min-h-[240px] flex-col items-center justify-center border border-dashed px-6 py-10 text-center transition-colors lg:col-span-8 ${
              dragging
                ? 'border-[#0C3168] bg-[#EDF2F8]'
                : 'border-[#C9C2B3] bg-white hover:border-[#0C3168]/70'
            }`}
          >
            <Upload className="mb-3 h-7 w-7 text-[#0C3168]" />
            <h2 className="font-editorial text-lg font-bold text-[#17202E]">
              Arrastra tus archivos TXT UTF-8 aquí
            </h2>
            <p className="mt-1.5 max-w-lg text-xs leading-relaxed text-[#4C586A]">
              Detecta automáticamente Constitución, documento maestro de 23 Ejes, Legislación, Congresos/Plenos y Discursos sin requerir manifiesto JSON. Cabecera{' '}
              <span className="font-mono">COMUNDOC/1</span> opcional.
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                disabled={batchBusy}
                onClick={() => txtInputRef.current?.click()}
                className="min-h-[40px] bg-[#0C3168] px-5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:opacity-50"
              >
                Seleccionar archivos TXT
              </button>
            </div>
          </div>

          <div className="flex flex-col justify-between border border-[#E2DDD2] bg-white p-5 lg:col-span-4">
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-[#17202E]">
                <FileJson className="h-4 w-4 text-[#0C3168]" />
                <span>Manifiesto JSON (opcional)</span>
              </div>
              <p className="text-xs leading-relaxed text-[#4C586A]">
                Útil solo si importas lotes con metadatos predefinidos por{' '}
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
                className="min-h-[38px] border border-[#C9C2B3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7] disabled:opacity-50"
              >
                {manifestFileName ? 'Cambiar JSON' : 'Adjuntar JSON opcional'}
              </button>
              {manifestFileName && (
                <button
                  type="button"
                  onClick={onClearManifest}
                  className="text-xs font-medium text-[#4C586A] hover:text-[#C9363F] hover:underline"
                >
                  Quitar
                </button>
              )}
            </div>
          </div>
        </div>
      ) : (
        /* Con cola activa: Cola lateral persistente (4 cols) + Espacio de paso activo (8 cols) */
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
          {/* COLA LATERAL PERSISTENTE */}
          <aside
            aria-label="Cola de importación local"
            className="border border-[#E2DDD2] bg-white lg:col-span-4"
          >
            <div className="flex items-center justify-between gap-2 border-b border-[#E2DDD2] bg-[#FAF8F4] px-4 py-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-[#17202E]">
                <input
                  type="checkbox"
                  checked={allEligibleSelected}
                  disabled={eligibleItems.length === 0 || batchBusy}
                  onChange={onToggleSelectAllValid}
                  className="h-4 w-4 accent-[#0C3168]"
                />
                <span>
                  Cola ({queue.length}/{LIMITS.MAX_FILES_PER_BATCH})
                </span>
              </label>

              <button
                type="button"
                onClick={() => onSelectStep('upload')}
                className="text-xs font-semibold text-[#0C3168] hover:underline"
              >
                + Añadir / JSON
              </button>
            </div>

            <ul className="divide-y divide-[#E2DDD2]">
              {queue.map((item) => {
                const eligible = isItemEligibleForSelection(item);
                const busy = isTransientBusy(item);
                const status = operationStatusText(item);
                const isActive = activeItem?.localId === item.localId;

                return (
                  <li
                    key={item.localId}
                    className={`p-3.5 transition-colors ${
                      isActive ? 'bg-[#EDF2F8]' : 'bg-white hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        aria-label={`Seleccionar ${item.fileName}`}
                        checked={item.selected && eligible}
                        disabled={!eligible || batchBusy || busy}
                        onChange={() => onToggleItemSelection(item.localId)}
                        className="mt-1 h-4 w-4 shrink-0 accent-[#0C3168] disabled:opacity-40"
                      />

                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectActiveItem(item.localId);
                            if (effectiveStep === 'upload') {
                              onSelectStep('classify');
                            }
                          }}
                          className="block w-full text-left"
                        >
                          <p
                            className={`truncate text-sm font-semibold ${
                              isActive ? 'text-[#0C3168]' : 'text-[#17202E]'
                            }`}
                          >
                            {item.metadata.title || item.fileName}
                          </p>
                          <p className="mt-0.5 truncate text-xs text-[#4C586A]">
                            <span>
                              {item.metadata.categorySlug
                                ? getCategoryLabel(
                                    item.metadata.categorySlug,
                                    categories
                                  )
                                : 'Categoría por elegir'}
                            </span>
                            {item.parseResult && (
                              <span className="font-mono">
                                {' · '}
                                {item.parseResult.sections.length} sec.
                              </span>
                            )}
                          </p>
                          <p
                            className={`mt-1 text-xs font-semibold ${status.toneClass}`}
                          >
                            {status.label}
                          </p>
                        </button>

                        {busy && typeof item.progressPercent === 'number' && (
                          <div className="mt-2 h-1.5 w-full bg-[#E2DDD2]">
                            <div
                              className="h-full bg-[#0C3168]"
                              style={{
                                width: `${Math.min(100, Math.max(8, item.progressPercent))}%`,
                              }}
                            />
                          </div>
                        )}

                        <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px]">
                          {item.operationStatus === 'duplicado' &&
                            item.duplicateResult?.matches[0]?.documentId && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenExistingDocument(
                                    item.duplicateResult!.matches[0].documentId!
                                  )
                                }
                                className="inline-flex items-center gap-1 font-semibold text-[#C9363F] hover:underline"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Ver existente
                              </button>
                            )}

                          {item.operationStatus === 'error' && (
                            <button
                              type="button"
                              disabled={batchBusy}
                              onClick={() => onRetryItem(item.localId)}
                              className="inline-flex items-center gap-1 font-semibold text-[#0C3168] hover:underline disabled:opacity-50"
                            >
                              <RotateCcw className="h-3 w-3" />
                              Reintentar
                            </button>
                          )}

                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => onRemoveItem(item.localId)}
                            className="inline-flex items-center gap-1 text-[#667080] hover:text-[#C9363F] disabled:opacity-40"
                          >
                            <Trash2 className="h-3 w-3" />
                            Quitar
                          </button>
                        </div>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Acciones por lote en el pie de la cola */}
            <div className="space-y-2.5 border-t border-[#E2DDD2] bg-[#FAF8F4] p-4">
              <div className="flex items-center justify-between text-xs text-[#4C586A]">
                <span>Acciones por lote</span>
                <span className="font-mono tabular-nums text-[#17202E]">
                  {selectedEligible.length} seleccionado(s)
                </span>
              </div>

              {selectedNeedingStructuralReview.length > 0 && (
                <p className="text-[11px] text-[#8A5306]">
                  {selectedNeedingStructuralReview.length} seleccionado(s) requieren confirmar revisión estructural antes de publicar.
                </p>
              )}

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  disabled={
                    selectedEligible.length === 0 ||
                    batchBusy ||
                    categories.length === 0
                  }
                  onClick={() => onRequestSaveDrafts()}
                  className="min-h-[38px] border border-[#0C3168] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0C3168] transition-colors hover:bg-[#EDF2F8] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Guardar lote
                </button>
                <button
                  type="button"
                  disabled={
                    selectedEligible.length === 0 ||
                    selectedNeedingStructuralReview.length > 0 ||
                    batchBusy ||
                    categories.length === 0
                  }
                  onClick={() => onRequestPublishSelected()}
                  className="min-h-[38px] bg-[#0C3168] px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  Publicar lote
                </button>
              </div>
            </div>
          </aside>

          {/* ÁREA PRINCIPAL DEL PASO ACTIVO */}
          <div className="lg:col-span-8">
            {effectiveStep === 'upload' ? (
              <section className="space-y-4 border border-[#E2DDD2] bg-white p-5 sm:p-6">
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={onDrop}
                  className={`flex min-h-[176px] flex-col items-center justify-center border border-dashed px-6 py-8 text-center transition-colors ${
                    dragging
                      ? 'border-[#0C3168] bg-[#EDF2F8]'
                      : 'border-[#C9C2B3] bg-[#FAF8F4] hover:border-[#0C3168]/70'
                  }`}
                >
                  <Upload className="mb-2.5 h-6 w-6 text-[#0C3168]" />
                  <p className="text-sm font-semibold text-[#17202E]">
                    Añade más archivos TXT UTF-8 a este lote
                  </p>
                  <p className="mt-1 text-xs text-[#4C586A]">
                    Capacidad restante:{' '}
                    <span className="font-mono tabular-nums">
                      {LIMITS.MAX_FILES_PER_BATCH - queue.length}
                    </span>{' '}
                    archivo(s)
                  </p>
                  <button
                    type="button"
                    disabled={
                      batchBusy || queue.length >= LIMITS.MAX_FILES_PER_BATCH
                    }
                    onClick={() => txtInputRef.current?.click()}
                    className="mt-4 min-h-[38px] bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-45"
                  >
                    Seleccionar TXT
                  </button>
                </div>

                {/* Manifiesto JSON opcional */}
                <div className="flex flex-wrap items-center justify-between gap-3 border border-[#E2DDD2] bg-[#FAF8F4] p-4">
                  <div className="space-y-0.5 text-xs">
                    <p className="inline-flex items-center gap-1.5 font-semibold text-[#17202E]">
                      <FileJson className="h-4 w-4 text-[#0C3168]" />
                      Manifiesto JSON (opcional)
                    </p>
                    <p className="text-[#4C586A]">
                      {manifestFileName
                        ? `${manifestFileName} (${manifestEntries.length} registros emparejados)`
                        : 'Empareja metadatos por lotes con preparedTextFile.'}
                    </p>
                    {manifestError && (
                      <p className="text-[#C9363F]">{manifestError}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={batchBusy}
                      onClick={() => manifestInputRef.current?.click()}
                      className="min-h-[36px] border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7]"
                    >
                      {manifestFileName ? 'Cambiar JSON' : 'Adjuntar JSON'}
                    </button>
                    {manifestFileName && (
                      <button
                        type="button"
                        onClick={onClearManifest}
                        className="text-xs font-medium text-[#4C586A] hover:text-[#C9363F] hover:underline"
                      >
                        Quitar
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-[#E2DDD2] pt-4">
                  <p className="text-xs text-[#4C586A]">
                    <FileText className="mr-1.5 inline h-3.5 w-3.5 text-[#0C3168]" />
                    {queue.length} archivo(s) en cola ·{' '}
                    {formatBytes(
                      queue.reduce((acc, q) => acc + q.fileSizeBytes, 0)
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => onSelectStep('classify')}
                    className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#0C3168] px-4 py-1.5 text-xs font-medium text-white hover:bg-[#09244D]"
                  >
                    Continuar: Clasificar y metadatos
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </section>
            ) : activeItem ? (
              <QueueItemDetail
                item={activeItem}
                activeStep={effectiveStep}
                categories={categories}
                portraits={portraits}
                batchBusy={batchBusy}
                onStepChange={onSelectStep}
                onUpdateMetadata={onUpdateMetadata}
                onUpdateSections={onUpdateSections}
                onReparseWithProfile={onReparseWithProfile}
                onToggleStructuralReview={onToggleStructuralReview}
                onRecheckDuplicate={onRecheckDuplicate}
                onRequestSaveSingleDraft={(id) => onRequestSaveDrafts([id])}
                onRequestPublishSingle={(id) => onRequestPublishSelected([id])}
                onOpenExistingDocument={onOpenExistingDocument}
              />
            ) : null}
          </div>
        </div>
      )}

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
  );
}
