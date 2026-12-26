import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  RefreshCw,
} from 'lucide-react';
import {
  LIMITS,
  type AuthorPortraitSummary,
  type CategoryItem,
  type DocumentSectionInput,
  type EditableDocumentMetadata,
  type QueueItem,
} from '../types/comundoc.ts';
import {
  describeMobileDestination,
  resolveStructuralProfileForMetadata,
  type StructuralProfile,
} from '../lib/editorialClassifier.ts';
import {
  formatBytes,
  getStructuralWarningsForSections,
  isItemEligibleForPublish,
  isItemEligibleForSelection,
  parseTagsText,
  statusLabel,
} from '../lib/validation.ts';
import { ContextualMetadataForm } from './ContextualMetadataForm.tsx';
import { MobileStructurePreview } from './MobileStructurePreview.tsx';
import { SectionEditor } from './SectionEditor.tsx';

export type ImportWizardStep = 'upload' | 'classify' | 'structure' | 'publish';

interface QueueItemDetailProps {
  item: QueueItem;
  activeStep: Exclude<ImportWizardStep, 'upload'>;
  categories: CategoryItem[];
  portraits?: AuthorPortraitSummary[];
  batchBusy: boolean;
  onStepChange: (step: ImportWizardStep) => void;
  onUpdateMetadata: (
    localId: string,
    patch: Partial<EditableDocumentMetadata>
  ) => void;
  onUpdateSections: (
    localId: string,
    nextSections: DocumentSectionInput[]
  ) => void;
  onReparseWithProfile: (
    localId: string,
    profile: StructuralProfile
  ) => void;
  onToggleStructuralReview: (localId: string, confirmed: boolean) => void;
  onRecheckDuplicate: (localId: string) => void;
  onRequestSaveSingleDraft: (localId: string) => void;
  onRequestPublishSingle: (localId: string) => void;
  onOpenExistingDocument: (documentId: string) => void;
}

export function QueueItemDetail({
  item,
  activeStep,
  categories,
  portraits,
  batchBusy,
  onStepChange,
  onUpdateMetadata,
  onUpdateSections,
  onReparseWithProfile,
  onToggleStructuralReview,
  onRecheckDuplicate,
  onRequestSaveSingleDraft,
  onRequestPublishSingle,
  onOpenExistingDocument,
}: QueueItemDetailProps) {
  const [structureMode, setStructureMode] = useState<'preview' | 'editor'>(
    'preview'
  );

  const sections = item.parseResult?.sections ?? [];
  const activeProfile = resolveStructuralProfileForMetadata(
    item.metadata,
    item.parseResult?.structuralProfile
  );

  const destination = useMemo(
    () =>
      describeMobileDestination(
        {
          categorySlug: item.metadata.categorySlug,
          title: item.metadata.title,
          documentType: item.metadata.documentType,
          congressOrPlenum: item.metadata.congressOrPlenum,
          legislationStatus: item.metadata.legislationStatus,
          author: item.metadata.author,
          tags: parseTagsText(item.metadata.tagsText),
        },
        portraits
      ),
    [item.metadata, portraits]
  );

  const structuralWarnings = useMemo(
    () =>
      getStructuralWarningsForSections(
        sections,
        item.metadata,
        item.parseResult?.structuralProfile
      ),
    [sections, item.metadata, item.parseResult?.structuralProfile]
  );

  const isLocked =
    item.operationStatus === 'subiendo' ||
    item.operationStatus === 'importando' ||
    item.operationStatus === 'publicando' ||
    item.operationStatus === 'publicado';

  const canSaveDraft =
    isItemEligibleForSelection(item) && !batchBusy && categories.length > 0;
  const canPublish =
    isItemEligibleForPublish(item) && !batchBusy && categories.length > 0;

  const metadataOriginText =
    item.metadataSource === 'manifest'
      ? 'Manifiesto JSON'
      : item.metadataSource === 'comundoc_header'
        ? 'Cabecera COMUNDOC/1'
        : item.metadataSource === 'auto_suggested'
          ? item.parseResult?.suggestionReason || 'Detección automática editable'
          : item.parseResult?.classificationConfidence === 'ambiguous'
            ? 'Ambiguo · selección manual requerida'
            : 'Edición manual';

  return (
    <section
      aria-label={`Revisión editorial de ${item.fileName}`}
      className="border border-[#E2DDD2] bg-white"
    >
      {/* Cabecera del documento activo */}
      <div className="border-b border-[#E2DDD2] px-5 py-4 sm:px-6">
        <div className="min-w-0 space-y-1">
          <h2 className="font-editorial truncate text-xl font-bold text-[#17202E]">
            {item.metadata.title || item.fileName}
          </h2>
          <p className="text-xs text-[#4C586A]">
            <span className="font-mono">{item.fileName}</span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              {formatBytes(item.fileSizeBytes)}
            </span>
            <span aria-hidden="true"> · </span>
            <span className="font-mono tabular-nums">
              {sections.length} secciones
            </span>
            <span aria-hidden="true"> · </span>
            <span>{metadataOriginText}</span>
          </p>
        </div>
      </div>

      {/* Alertas bloqueantes / duplicados / advertencias estructurales */}
      {item.duplicateResult?.isDuplicate && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C9363F]/25 bg-[#FCEEEF] px-5 py-3 text-xs text-[#8E1F27] sm:px-6">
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
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 border border-[#C9363F] bg-white px-3 py-1.5 text-xs font-medium text-[#C9363F] hover:bg-[#FCEEEF]"
            >
              <ExternalLink className="h-3.5 w-3.5" />
              Abrir existente
            </button>
          )}
        </div>
      )}

      {item.validationErrors.length > 0 && (
        <div className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-5 py-3 text-xs text-[#8E1F27] sm:px-6">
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

      {structuralWarnings.length > 0 && (
        <div className="border-b border-[#8A5306]/30 bg-[#FBF4E7] px-5 py-3 text-xs text-[#6B4105] sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="space-y-1">
              <p className="font-semibold">
                Alertas estructurales ({structuralWarnings.length}) — puedes guardar borrador; confirma revisión antes de publicar
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {structuralWarnings.map((w, idx) => (
                  <li key={`sw-${idx}`}>{w}</li>
                ))}
              </ul>
            </div>

            <label className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 border border-[#8A5306]/40 bg-white px-3 py-2 text-xs font-medium text-[#17202E]">
              <input
                type="checkbox"
                checked={Boolean(item.structuralReviewConfirmed)}
                disabled={isLocked}
                onChange={(e) =>
                  onToggleStructuralReview(item.localId, e.target.checked)
                }
                className="h-4 w-4 accent-[#0C3168]"
              />
              <span>Confirmo revisión estructural</span>
            </label>
          </div>
        </div>
      )}

      {/* PASO 2: Clasificar y metadatos */}
      {activeStep === 'classify' && (
        <div className="p-5 sm:p-6">
          <ContextualMetadataForm
            idPrefix={`meta-${item.localId}`}
            metadata={item.metadata}
            categories={categories}
            portraits={portraits}
            disabled={isLocked}
            showImportFields
            onChange={(patch) => onUpdateMetadata(item.localId, patch)}
          />
        </div>
      )}

      {/* PASO 3: Secciones y vista previa móvil */}
      {activeStep === 'structure' && (
        <div className="space-y-5 p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DDD2] pb-4">
            <div
              role="group"
              aria-label="Modo de revisión de contenido"
              className="flex items-center gap-1 bg-[#F3EFE7] p-1"
            >
              <button
                type="button"
                onClick={() => setStructureMode('preview')}
                className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                  structureMode === 'preview'
                    ? 'bg-white text-[#0C3168]'
                    : 'text-[#4C586A] hover:text-[#17202E]'
                }`}
              >
                Vista previa móvil fiel
              </button>
              <button
                type="button"
                onClick={() => setStructureMode('editor')}
                className={`min-h-[34px] px-3 py-1.5 text-xs font-semibold transition-colors ${
                  structureMode === 'editor'
                    ? 'bg-white text-[#0C3168]'
                    : 'text-[#4C586A] hover:text-[#17202E]'
                }`}
              >
                Editor de secciones ({sections.length})
              </button>
            </div>

            {item.rawBytes && !isLocked && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-[#667080]">Reconstruir perfil:</span>
                {(
                  [
                    { id: 'constitution', label: 'Constitución' },
                    { id: 'transformations', label: '23 Ejes' },
                    { id: 'generic', label: 'Estándar' },
                  ] as const
                ).map((prof) => {
                  const isCurrent =
                    (item.parseResult?.structuralProfile ?? 'generic') ===
                    prof.id;
                  return (
                    <button
                      key={prof.id}
                      type="button"
                      onClick={() => onReparseWithProfile(item.localId, prof.id)}
                      className={`min-h-[32px] border px-2.5 py-1 text-xs font-medium ${
                        isCurrent
                          ? 'border-[#0C3168] bg-[#EDF2F8] text-[#0C3168]'
                          : 'border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]'
                      }`}
                    >
                      {prof.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {structureMode === 'preview' ? (
            <MobileStructurePreview
              title={item.metadata.title || item.fileName}
              sections={sections}
              profile={activeProfile}
              mobileDestinationSlot={destination.primarySlot}
            />
          ) : (
            <SectionEditor
              sections={sections}
              disabled={isLocked}
              onChange={(nextSections) =>
                onUpdateSections(item.localId, nextSections)
              }
            />
          )}
        </div>
      )}

      {/* PASO 4: Integridad, huellas y confirmación final */}
      {activeStep === 'publish' && (
        <div className="space-y-6 p-5 sm:p-6">
          <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-4">
            <p className="text-xs font-semibold text-[#0C3168]">
              Resumen antes de escribir en Convex
            </p>
            <dl className="mt-3 grid grid-cols-1 gap-3 text-xs sm:grid-cols-2">
              <div>
                <dt className="text-[#667080]">Destino en ComunDoc Android</dt>
                <dd className="mt-0.5 font-semibold text-[#17202E]">
                  {destination.primarySlot}
                </dd>
              </div>
              <div>
                <dt className="text-[#667080]">Versión y estructura</dt>
                <dd className="mt-0.5 font-mono text-[#17202E]">
                  {item.metadata.versionLabel || 'v1.0'} · {sections.length}{' '}
                  secciones ({formatBytes(item.fileSizeBytes)})
                </dd>
              </div>
              <div>
                <dt className="text-[#667080]">Marcadores [Página N] limpios</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-[#17202E]">
                  {item.parseResult?.pageMarkersRemoved ?? 0} limpiados ·{' '}
                  {item.parseResult?.mergedLineBreaks ?? 0} cortes de línea unidos
                </dd>
              </div>
              <div>
                <dt className="text-[#667080]">Capacidad técnica</dt>
                <dd className="mt-0.5 font-mono tabular-nums text-[#17202E]">
                  {sections.length} / {LIMITS.MAX_SECTIONS_PER_VERSION} secciones
                </dd>
              </div>
            </dl>
          </div>

          {/* Control de duplicados y huellas */}
          <div className="flex flex-wrap items-center justify-between gap-3 border border-[#E2DDD2] p-4">
            <div className="space-y-0.5 text-sm">
              <p className="font-semibold text-[#17202E]">
                Verificación de duplicados SHA-256
              </p>
              {item.duplicateCheckState === 'checking' && (
                <p className="text-xs text-[#4C586A]">
                  Consultando <span className="font-mono">checkDuplicateFingerprint</span>...
                </p>
              )}
              {item.duplicateCheckState === 'checked' &&
                !item.duplicateResult?.isDuplicate && (
                  <p className="inline-flex items-center gap-1.5 text-xs text-[#176A45]">
                    <CheckCircle2 className="h-3.5 w-3.5" />
                    Sin coincidencias previas en Convex.
                  </p>
                )}
              {item.duplicateCheckState === 'checked' &&
                item.duplicateResult?.isDuplicate && (
                  <p className="text-xs text-[#C9363F]">
                    Duplicado detectado: bloqueado para proteger el catálogo.
                  </p>
                )}
              {item.duplicateCheckState === 'error' && (
                <p className="text-xs text-[#C9363F]">
                  {item.duplicateCheckError || 'Error al comprobar huella.'}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onRecheckDuplicate(item.localId)}
              disabled={item.duplicateCheckState === 'checking'}
              className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7] disabled:opacity-50"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Recomprobar
            </button>
          </div>

          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div className="space-y-1 border border-[#E2DDD2] bg-[#FAF8F4] p-3.5">
              <p className="text-[11px] font-semibold text-[#4C586A]">
                SHA-256 archivo original TXT
              </p>
              <p className="break-all font-mono text-[11px] text-[#17202E]">
                {item.sourceFileSha256 || 'Calculando...'}
              </p>
            </div>
            <div className="space-y-1 border border-[#E2DDD2] bg-[#FAF8F4] p-3.5">
              <p className="text-[11px] font-semibold text-[#4C586A]">
                SHA-256 contenido normalizado
              </p>
              <p className="break-all font-mono text-[11px] text-[#17202E]">
                {item.contentSha256 || 'Calculando...'}
              </p>
            </div>
          </div>

          {/* Acciones explícitas con modal de confirmación */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#E2DDD2] pt-4">
            <p className="max-w-md text-xs text-[#4C586A]">
              Ningún cambio se guarda ni publica sin confirmar en el diálogo firmado con este navegador.
            </p>
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!canSaveDraft}
                onClick={() => onRequestSaveSingleDraft(item.localId)}
                className="min-h-[40px] border border-[#0C3168] bg-white px-4 py-2 text-xs font-medium text-[#0C3168] transition-colors hover:bg-[#EDF2F8] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Guardar borrador...
              </button>
              <button
                type="button"
                disabled={!canPublish}
                onClick={() => onRequestPublishSingle(item.localId)}
                className="min-h-[40px] bg-[#0C3168] px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D] disabled:cursor-not-allowed disabled:opacity-45"
              >
                Publicar en producción...
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pie de navegación entre pasos */}
      <div className="flex items-center justify-between border-t border-[#E2DDD2] bg-[#FAF8F4] px-5 py-3 sm:px-6">
        <button
          type="button"
          onClick={() =>
            onStepChange(
              activeStep === 'classify'
                ? 'upload'
                : activeStep === 'structure'
                  ? 'classify'
                  : 'structure'
            )
          }
          className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3.5 py-1.5 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7]"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
          Paso anterior
        </button>

        {activeStep !== 'publish' && (
          <button
            type="button"
            onClick={() =>
              onStepChange(
                activeStep === 'classify' ? 'structure' : 'publish'
              )
            }
            className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#0C3168] px-4 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#09244D]"
          >
            {activeStep === 'classify'
              ? 'Siguiente: Secciones y vista móvil'
              : 'Siguiente: Revisar y guardar'}
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </section>
  );
}
