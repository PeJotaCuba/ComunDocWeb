import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Smartphone,
  User,
} from 'lucide-react';
import type {
  AuthorPortraitSummary,
  CategoryItem,
  EditableDocumentMetadata,
} from '../types/comundoc.ts';
import {
  buildPlenumDisplayString,
  CANONICAL_SPEAKERS,
  CONGRESS_PRESETS,
  describeMobileDestination,
  LEGISLATION_SUBTYPES,
  normalizeLegislationSubtype,
  resolveCanonicalSpeakerFromText,
  syncCanonicalTagsForChange,
  TRANSFORMACIONES_CANONICAL_TAGS,
} from '../lib/editorialClassifier.ts';
import { isSafeHttpUrl, parseTagsText } from '../lib/validation.ts';

interface ContextualMetadataFormProps {
  idPrefix: string;
  metadata: EditableDocumentMetadata;
  categories: CategoryItem[];
  portraits?: readonly AuthorPortraitSummary[];
  disabled?: boolean;
  showImportFields?: boolean;
  onChange: (patch: Partial<EditableDocumentMetadata>) => void;
}

export function ContextualMetadataForm({
  idPrefix,
  metadata,
  categories,
  portraits,
  disabled = false,
  showImportFields = true,
  onChange,
}: ContextualMetadataFormProps) {
  const [plenumName, setPlenumName] = useState('');
  const [plenumCongress, setPlenumCongress] = useState('VIII Congreso');
  const [plenumYear, setPlenumYear] = useState('');

  // Auto-abrir avanzados si existe algún error de formato en campos avanzados
  const hasAdvancedFormatError =
    (Boolean(metadata.sourceUrl.trim()) &&
      !isSafeHttpUrl(metadata.sourceUrl.trim())) ||
    (Boolean(metadata.sortOrderText.trim()) &&
      !/^-?\d+$/.test(metadata.sortOrderText.trim())) ||
    (Boolean(metadata.pageCountText.trim()) &&
      !/^\d+$/.test(metadata.pageCountText.trim()));

  const [advancedOpen, setAdvancedOpen] = useState(hasAdvancedFormatError);
  const isAdvancedExpanded = advancedOpen || hasAdvancedFormatError;

  const tags = parseTagsText(metadata.tagsText);
  const destination = describeMobileDestination(
    {
      categorySlug: metadata.categorySlug,
      title: metadata.title,
      documentType: metadata.documentType,
      congressOrPlenum: metadata.congressOrPlenum,
      legislationStatus: metadata.legislationStatus,
      author: metadata.author,
      tags,
    },
    portraits
  );

  const activeCategory = metadata.categorySlug;
  const canonicalSpeaker = resolveCanonicalSpeakerFromText(metadata.author);
  const speakerPortrait = canonicalSpeaker
    ? portraits?.find((p) => p.speakerId === canonicalSpeaker.speakerId)
    : undefined;
  const normalizedLegType = normalizeLegislationSubtype(metadata.documentType);

  // Contar campos avanzados con valor para dar visibilidad transparente
  const filledAdvancedCount = [
    metadata.subtitle,
    metadata.summary,
    activeCategory !== 'discursos' ? metadata.author : '',
    activeCategory !== 'legislacion' && activeCategory !== 'congresos_y_plenos'
      ? metadata.documentType
      : '',
    metadata.topic,
    metadata.sourceName,
    metadata.sourceUrl,
    metadata.sourceReference,
    activeCategory !== 'legislacion' ? metadata.documentCode : '',
    metadata.externalKey,
    metadata.sortOrderText && metadata.sortOrderText !== '0'
      ? metadata.sortOrderText
      : '',
    showImportFields ? metadata.pageCountText : '',
    showImportFields ? metadata.changeNote : '',
  ].filter((v) => Boolean(v && v.trim())).length;

  const handleCategoryChange = (nextCategorySlug: string) => {
    const nextTags = syncCanonicalTagsForChange({
      currentTagsText: metadata.tagsText,
      categorySlug: nextCategorySlug,
      documentType:
        nextCategorySlug === 'legislacion' ? metadata.documentType : '',
      author: nextCategorySlug === 'discursos' ? metadata.author : undefined,
      applyMasterTransformationsTags:
        nextCategorySlug === 'transformaciones_economicas_sociales',
    });

    const patch: Partial<EditableDocumentMetadata> = {
      categorySlug: nextCategorySlug,
      tagsText: nextTags,
    };

    if (nextCategorySlug !== 'legislacion' && metadata.legislationStatus) {
      patch.legislationStatus = '';
    }
    if (
      nextCategorySlug === 'transformaciones_economicas_sociales' &&
      !metadata.documentType.trim()
    ) {
      patch.documentType = 'Documento maestro';
    }
    if (nextCategorySlug === 'discursos' && !metadata.documentType.trim()) {
      patch.documentType = 'Discurso';
    }
    onChange(patch);
  };

  const handleLegislationSubtypeChange = (nextSubtype: string) => {
    const nextTags = syncCanonicalTagsForChange({
      currentTagsText: metadata.tagsText,
      categorySlug: 'legislacion',
      documentType: nextSubtype,
    });
    onChange({
      documentType: nextSubtype,
      tagsText: nextTags,
    });
  };

  const handleSpeakerPresetChange = (speakerValue: string) => {
    if (speakerValue === '__custom__') {
      return;
    }
    const found = CANONICAL_SPEAKERS.find((s) => s.speakerId === speakerValue);
    if (!found) {
      const cleanedTags = syncCanonicalTagsForChange({
        currentTagsText: metadata.tagsText,
        categorySlug: 'discursos',
        author: '',
      });
      onChange({ author: '', tagsText: cleanedTags });
      return;
    }
    const nextTags = syncCanonicalTagsForChange({
      currentTagsText: metadata.tagsText,
      categorySlug: 'discursos',
      author: found.displayName,
    });
    onChange({
      author: found.displayName,
      tagsText: nextTags,
    });
  };

  const handleApplyTransformationsTags = () => {
    const nextTags = syncCanonicalTagsForChange({
      currentTagsText: metadata.tagsText,
      categorySlug: 'transformaciones_economicas_sociales',
      applyMasterTransformationsTags: true,
    });
    onChange({
      tagsText: nextTags,
      documentType: metadata.documentType.trim() || 'Documento maestro',
    });
  };

  const handleApplyPlenumBuilder = () => {
    const built = buildPlenumDisplayString({
      plenumName,
      congress: plenumCongress,
      year: plenumYear,
    });
    if (built) {
      onChange({
        congressOrPlenum: built,
        documentType: metadata.documentType.trim() || 'Pleno',
      });
    }
  };

  const lowTagSet = new Set(tags.map((t) => t.toLowerCase()));
  const missingTransTags = TRANSFORMACIONES_CANONICAL_TAGS.filter(
    (t) => !lowTagSet.has(t)
  );

  return (
    <div className="space-y-6">
      {/* Destino real en ComunDoc Android */}
      <div className="border border-[#E2DDD2] bg-[#FAF8F4] px-4 py-3.5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-0.5">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#0C3168]">
              <Smartphone className="h-3.5 w-3.5" />
              Destino real en ComunDoc Android
            </p>
            <p className="text-sm font-semibold text-[#17202E]">
              {destination.primarySlot}
            </p>
            <p className="text-xs text-[#4C586A]">{destination.detailLine}</p>
          </div>
          {destination.warnings.length === 0 ? (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#176A45]">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Alineado con Android
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#8A5306]">
              <AlertTriangle className="h-3.5 w-3.5" />
              {destination.warnings.length} ajuste(s) recomendado(s)
            </span>
          )}
        </div>
        {destination.warnings.length > 0 && (
          <ul className="mt-2 list-disc space-y-0.5 border-t border-[#E2DDD2] pt-2 pl-4 text-xs text-[#6B4105]">
            {destination.warnings.map((w, idx) => (
              <li key={`dest-warn-${idx}`}>{w}</li>
            ))}
          </ul>
        )}
      </div>

      {/* Metadatos básicos (siempre visibles) */}
      <div className="space-y-4">
        <h3 className="text-xs font-semibold tracking-wide text-[#4C586A]">
          Metadatos básicos
        </h3>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div className="space-y-1.5 md:col-span-2">
            <label
              htmlFor={`${idPrefix}-title`}
              className="block text-xs font-semibold text-[#17202E]"
            >
              Título del documento *
            </label>
            <input
              id={`${idPrefix}-title`}
              type="text"
              value={metadata.title}
              disabled={disabled}
              onChange={(e) => onChange({ title: e.target.value })}
              className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor={`${idPrefix}-category`}
              className="block text-xs font-semibold text-[#17202E]"
            >
              Destino en Biblioteca (6 canónicas) *
            </label>
            <select
              id={`${idPrefix}-category`}
              value={metadata.categorySlug}
              disabled={disabled || categories.length === 0}
              onChange={(e) => handleCategoryChange(e.target.value)}
              className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
            >
              <option value="">Selecciona categoría...</option>
              {categories.map((cat) => (
                <option key={cat.slug} value={cat.slug}>
                  {cat.name || cat.title || cat.slug}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {showImportFields && (
              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-version`}
                  className="block text-xs font-semibold text-[#17202E]"
                >
                  Etiqueta de versión *
                </label>
                <input
                  id={`${idPrefix}-version`}
                  type="text"
                  value={metadata.versionLabel}
                  disabled={disabled}
                  onChange={(e) => onChange({ versionLabel: e.target.value })}
                  placeholder="v1.0"
                  className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
                />
              </div>
            )}

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-date`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Fecha publicada
              </label>
              <input
                id={`${idPrefix}-date`}
                type="text"
                value={metadata.publishedDate}
                disabled={disabled}
                onChange={(e) => onChange({ publishedDate: e.target.value })}
                placeholder="AAAA-MM-DD"
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Campos contextuales según categoría */}
      {activeCategory === 'legislacion' && (
        <div className="space-y-4 border-t border-[#E2DDD2] pt-5">
          <div>
            <h3 className="text-sm font-semibold text-[#17202E]">
              Clasificación de Legislación
            </h3>
            <p className="mt-0.5 text-xs text-[#4C586A]">
              Elige el subtipo exacto. <strong>Constitución</strong> aplica la etiqueta{' '}
              <span className="font-mono">tipo:constitucion</span> para ubicarla como primera tarjeta en el móvil (nunca para leyes de reforma).
            </p>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-leg-type`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Tipo legislativo exacto *
              </label>
              <select
                id={`${idPrefix}-leg-type`}
                value={normalizedLegType || ''}
                disabled={disabled}
                onChange={(e) => handleLegislationSubtypeChange(e.target.value)}
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              >
                <option value="">Selecciona tipo exacto...</option>
                {LEGISLATION_SUBTYPES.map((st) => (
                  <option key={st} value={st}>
                    {st}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-leg-status`}
                className="block text-xs font-medium text-[#17202E]"
              >
                Estado (solo si es explícito)
              </label>
              <select
                id={`${idPrefix}-leg-status`}
                value={metadata.legislationStatus}
                disabled={disabled}
                onChange={(e) =>
                  onChange({
                    legislationStatus: e.target
                      .value as EditableDocumentMetadata['legislationStatus'],
                  })
                }
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              >
                <option value="">Sin especificar</option>
                <option value="vigente">Vigente</option>
                <option value="derogada">Derogada</option>
                <option value="proyecto">Proyecto</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-leg-code`}
                className="block text-xs font-medium text-[#17202E]"
              >
                Código / número de norma
              </label>
              <input
                id={`${idPrefix}-leg-code`}
                type="text"
                value={metadata.documentCode}
                disabled={disabled}
                onChange={(e) => onChange({ documentCode: e.target.value })}
                placeholder="Ej. Ley 156/2022"
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              />
            </div>
          </div>
        </div>
      )}

      {activeCategory === 'transformaciones_economicas_sociales' && (
        <div className="space-y-3 border-t border-[#E2DDD2] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#17202E]">
                Documento maestro de Transformaciones (23 ejes)
              </h3>
              <p className="mt-0.5 text-xs text-[#4C586A]">
                Un único documento maestro con encabezados{' '}
                <span className="font-mono">Eje temático N</span> /{' '}
                <span className="font-mono">Eje N</span> y{' '}
                <span className="font-mono">Transformación N</span>. Nunca 23 documentos separados.
              </p>
            </div>
            {missingTransTags.length > 0 && (
              <button
                type="button"
                disabled={disabled}
                onClick={handleApplyTransformationsTags}
                className="min-h-[38px] border border-[#0C3168] bg-white px-3 py-1.5 text-xs font-medium text-[#0C3168] hover:bg-[#EDF2F8] disabled:opacity-45"
              >
                Aplicar etiquetas canónicas (23-ejes, 176-medidas, transformaciones)
              </button>
            )}
          </div>
        </div>
      )}

      {activeCategory === 'congresos_y_plenos' && (
        <div className="space-y-4 border-t border-[#E2DDD2] pt-5">
          <div>
            <h3 className="text-sm font-semibold text-[#17202E]">
              Congreso o Pleno del PCC
            </h3>
            <p className="mt-0.5 text-xs text-[#4C586A]">
              Selecciona un Congreso (I–VIII Congreso) o construye un Pleno con período (ej.{' '}
              <span className="font-mono">X Pleno · VIII Congreso (2025)</span>).
            </p>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {CONGRESS_PRESETS.map((preset) => {
              const selected = metadata.congressOrPlenum.trim() === preset;
              return (
                <button
                  key={preset}
                  type="button"
                  disabled={disabled}
                  onClick={() =>
                    onChange({
                      congressOrPlenum: preset,
                      documentType: metadata.documentType.trim() || 'Congreso',
                    })
                  }
                  className={`min-h-[34px] border px-2.5 py-1 text-xs font-medium transition-colors disabled:opacity-45 ${
                    selected
                      ? 'border-[#0C3168] bg-[#0C3168] text-white'
                      : 'border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]'
                  }`}
                >
                  {preset}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-1 gap-3 border border-[#E2DDD2] bg-[#FAF8F4] p-3.5 md:grid-cols-12">
            <div className="space-y-1 md:col-span-4">
              <label
                htmlFor={`${idPrefix}-plenum-name`}
                className="block text-[11px] font-medium text-[#4C586A]"
              >
                Nombre de Pleno
              </label>
              <input
                id={`${idPrefix}-plenum-name`}
                type="text"
                value={plenumName}
                disabled={disabled}
                onChange={(e) => setPlenumName(e.target.value)}
                placeholder="Ej. X Pleno"
                className="min-h-[36px] w-full border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs text-[#17202E]"
              />
            </div>
            <div className="space-y-1 md:col-span-4">
              <label
                htmlFor={`${idPrefix}-plenum-cong`}
                className="block text-[11px] font-medium text-[#4C586A]"
              >
                Intercongreso (opcional)
              </label>
              <select
                id={`${idPrefix}-plenum-cong`}
                value={plenumCongress}
                disabled={disabled}
                onChange={(e) => setPlenumCongress(e.target.value)}
                className="min-h-[36px] w-full border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs text-[#17202E]"
              >
                <option value="">Sin congreso</option>
                {CONGRESS_PRESETS.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </div>
            <div className="space-y-1 md:col-span-2">
              <label
                htmlFor={`${idPrefix}-plenum-year`}
                className="block text-[11px] font-medium text-[#4C586A]"
              >
                Año
              </label>
              <input
                id={`${idPrefix}-plenum-year`}
                type="text"
                inputMode="numeric"
                value={plenumYear}
                disabled={disabled}
                onChange={(e) => setPlenumYear(e.target.value)}
                placeholder="2025"
                className="min-h-[36px] w-full border border-[#C9C2B3] bg-white px-2.5 py-1.5 font-mono text-xs text-[#17202E]"
              />
            </div>
            <div className="flex items-end md:col-span-2">
              <button
                type="button"
                disabled={disabled || !plenumName.trim()}
                onClick={handleApplyPlenumBuilder}
                className="min-h-[36px] w-full border border-[#0C3168] bg-white px-3 py-1.5 text-xs font-medium text-[#0C3168] hover:bg-[#EDF2F8] disabled:opacity-45"
              >
                Aplicar
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-congress-exact`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Valor exacto congressOrPlenum *
              </label>
              <input
                id={`${idPrefix}-congress-exact`}
                type="text"
                value={metadata.congressOrPlenum}
                disabled={disabled}
                onChange={(e) => onChange({ congressOrPlenum: e.target.value })}
                placeholder="Ej. VIII Congreso o X Pleno · VIII Congreso (2025)"
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              />
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-congress-type`}
                className="block text-xs font-medium text-[#17202E]"
              >
                Tipo de documento
              </label>
              <input
                id={`${idPrefix}-congress-type`}
                type="text"
                value={metadata.documentType}
                disabled={disabled}
                onChange={(e) => onChange({ documentType: e.target.value })}
                placeholder="Congreso, Pleno, Informe Central..."
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              />
            </div>
          </div>
        </div>
      )}

      {activeCategory === 'discursos' && (
        <div className="space-y-4 border-t border-[#E2DDD2] pt-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-[#17202E]">
                Orador oficial (Discursos)
              </h3>
              <p className="mt-0.5 text-xs text-[#4C586A]">
                Asigna el nombre exacto y la etiqueta{' '}
                <span className="font-mono">orador:&lt;slug&gt;</span> para vincular el retrato en Android.
              </p>
            </div>
            {canonicalSpeaker && (
              <div className="flex items-center gap-2.5 border border-[#E2DDD2] bg-[#FAF8F4] px-3 py-1.5">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden border border-[#E2DDD2] bg-white">
                  {speakerPortrait?.hasPortrait && speakerPortrait.imageUrl ? (
                    <img
                      src={speakerPortrait.imageUrl}
                      alt={speakerPortrait.imageAlt || canonicalSpeaker.displayName}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-4 w-4 text-[#667080]" />
                  )}
                </div>
                <span className="text-xs text-[#4C586A]">
                  {speakerPortrait?.hasPortrait
                    ? 'Retrato oficial activo'
                    : 'Sin retrato cargado'}
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-speaker-preset`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Orador canónico
              </label>
              <select
                id={`${idPrefix}-speaker-preset`}
                value={canonicalSpeaker ? canonicalSpeaker.speakerId : '__custom__'}
                disabled={disabled}
                onChange={(e) => handleSpeakerPresetChange(e.target.value)}
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              >
                <option value="">Sin seleccionar</option>
                {CANONICAL_SPEAKERS.map((sp) => (
                  <option key={sp.speakerId} value={sp.speakerId}>
                    {sp.displayName} ({sp.tag})
                  </option>
                ))}
                <option value="__custom__">Otro orador (texto libre)</option>
              </select>
            </div>
            <div className="space-y-1.5">
              <label
                htmlFor={`${idPrefix}-speaker-author`}
                className="block text-xs font-semibold text-[#17202E]"
              >
                Autor exacto *
              </label>
              <input
                id={`${idPrefix}-speaker-author`}
                type="text"
                value={metadata.author}
                disabled={disabled}
                onChange={(e) => {
                  const nextAuthor = e.target.value;
                  const sp = resolveCanonicalSpeakerFromText(nextAuthor);
                  onChange({
                    author: nextAuthor,
                    ...(sp
                      ? {
                          tagsText: syncCanonicalTagsForChange({
                            currentTagsText: metadata.tagsText,
                            categorySlug: 'discursos',
                            author: sp.displayName,
                          }),
                        }
                      : {}),
                  });
                }}
                placeholder="Fidel Castro Ruz / Raúl Castro Ruz / Miguel Díaz-Canel Bermúdez"
                className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
              />
            </div>
          </div>
        </div>
      )}

      {/* Etiquetas canónicas (siempre visibles por su impacto en Android) */}
      <div className="space-y-1.5 border-t border-[#E2DDD2] pt-5">
        <label
          htmlFor={`${idPrefix}-tags`}
          className="block text-xs font-semibold text-[#17202E]"
        >
          Etiquetas de clasificación (separadas por coma)
        </label>
        <input
          id={`${idPrefix}-tags`}
          type="text"
          value={metadata.tagsText}
          disabled={disabled}
          onChange={(e) => onChange({ tagsText: e.target.value })}
          placeholder="Ej. tipo:constitucion · 23-ejes, 176-medidas · orador:fidel-castro-ruz"
          className="min-h-[40px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-xs text-[#17202E] disabled:bg-[#F3EFE7]"
        />
      </div>

      {/* Divulgación progresiva: Metadatos avanzados y procedencia */}
      <div className="border border-[#E2DDD2] bg-[#FAF8F4]">
        <button
          type="button"
          aria-expanded={isAdvancedExpanded}
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F3EFE7]"
        >
          <div>
            <span className="text-xs font-semibold text-[#17202E]">
              Metadatos avanzados y procedencia
            </span>
            <span className="ml-2 font-mono text-[11px] tabular-nums text-[#667080]">
              {filledAdvancedCount > 0
                ? `${filledAdvancedCount} completado(s)`
                : 'Opcional'}
            </span>
          </div>
          {isAdvancedExpanded ? (
            <ChevronUp className="h-4 w-4 text-[#4C586A]" />
          ) : (
            <ChevronDown className="h-4 w-4 text-[#4C586A]" />
          )}
        </button>

        {isAdvancedExpanded && (
          <div className="space-y-4 border-t border-[#E2DDD2] bg-white p-4">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              <div className="space-y-1.5 md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-subtitle`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Subtítulo
                </label>
                <input
                  id={`${idPrefix}-subtitle`}
                  type="text"
                  value={metadata.subtitle}
                  disabled={disabled}
                  onChange={(e) => onChange({ subtitle: e.target.value })}
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-summary`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Resumen editorial
                </label>
                <textarea
                  id={`${idPrefix}-summary`}
                  rows={2}
                  value={metadata.summary}
                  disabled={disabled}
                  onChange={(e) => onChange({ summary: e.target.value })}
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7]"
                />
              </div>

              {activeCategory !== 'discursos' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${idPrefix}-author`}
                    className="block text-xs font-medium text-[#17202E]"
                  >
                    Autor / organismo
                  </label>
                  <input
                    id={`${idPrefix}-author`}
                    type="text"
                    value={metadata.author}
                    disabled={disabled}
                    onChange={(e) => onChange({ author: e.target.value })}
                    className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                  />
                </div>
              )}

              {activeCategory !== 'legislacion' &&
                activeCategory !== 'congresos_y_plenos' && (
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${idPrefix}-type`}
                      className="block text-xs font-medium text-[#17202E]"
                    >
                      Tipo de documento
                    </label>
                    <input
                      id={`${idPrefix}-type`}
                      type="text"
                      value={metadata.documentType}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange({ documentType: e.target.value })
                      }
                      className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                    />
                  </div>
                )}

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-topic`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Tema
                </label>
                <input
                  id={`${idPrefix}-topic`}
                  type="text"
                  value={metadata.topic}
                  disabled={disabled}
                  onChange={(e) => onChange({ topic: e.target.value })}
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-sort`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Orden numérico (sortOrder)
                </label>
                <input
                  id={`${idPrefix}-sort`}
                  type="text"
                  inputMode="numeric"
                  value={metadata.sortOrderText}
                  disabled={disabled}
                  onChange={(e) => onChange({ sortOrderText: e.target.value })}
                  placeholder="0"
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm tabular-nums disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-source`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Nombre de fuente
                </label>
                <input
                  id={`${idPrefix}-source`}
                  type="text"
                  value={metadata.sourceName}
                  disabled={disabled}
                  onChange={(e) => onChange({ sourceName: e.target.value })}
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-url`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  URL de fuente (http/https)
                </label>
                <input
                  id={`${idPrefix}-url`}
                  type="url"
                  value={metadata.sourceUrl}
                  disabled={disabled}
                  onChange={(e) => onChange({ sourceUrl: e.target.value })}
                  placeholder="https://"
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5 md:col-span-2">
                <label
                  htmlFor={`${idPrefix}-ref`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Referencia bibliográfica / edición
                </label>
                <input
                  id={`${idPrefix}-ref`}
                  type="text"
                  value={metadata.sourceReference}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({ sourceReference: e.target.value })
                  }
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                />
              </div>

              {activeCategory !== 'legislacion' && (
                <div className="space-y-1.5">
                  <label
                    htmlFor={`${idPrefix}-code`}
                    className="block text-xs font-medium text-[#17202E]"
                  >
                    Código documental
                  </label>
                  <input
                    id={`${idPrefix}-code`}
                    type="text"
                    value={metadata.documentCode}
                    disabled={disabled}
                    onChange={(e) => onChange({ documentCode: e.target.value })}
                    className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3EFE7]"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-extkey`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Clave externa
                </label>
                <input
                  id={`${idPrefix}-extkey`}
                  type="text"
                  value={metadata.externalKey}
                  disabled={disabled}
                  onChange={(e) => onChange({ externalKey: e.target.value })}
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3EFE7]"
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-verification`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Estado de verificación
                </label>
                <select
                  id={`${idPrefix}-verification`}
                  value={metadata.verificationStatus}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({
                      verificationStatus: e.target
                        .value as EditableDocumentMetadata['verificationStatus'],
                    })
                  }
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                >
                  <option value="pending_verification">
                    Pendiente de verificación
                  </option>
                  <option value="verified">Verificado</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor={`${idPrefix}-reuse`}
                  className="block text-xs font-medium text-[#17202E]"
                >
                  Autorización de reúso
                </label>
                <select
                  id={`${idPrefix}-reuse`}
                  value={metadata.reuseAuthorization}
                  disabled={disabled}
                  onChange={(e) =>
                    onChange({
                      reuseAuthorization: e.target
                        .value as EditableDocumentMetadata['reuseAuthorization'],
                    })
                  }
                  className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                >
                  <option value="pending_check">Pendiente de revisión</option>
                  <option value="public_official_review_required">
                    Oficial público (requiere revisión)
                  </option>
                  <option value="authorized">Autorizado</option>
                </select>
              </div>

              {showImportFields && (
                <>
                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${idPrefix}-method`}
                      className="block text-xs font-medium text-[#17202E]"
                    >
                      Método de extracción
                    </label>
                    <select
                      id={`${idPrefix}-method`}
                      value={metadata.extractionMethod}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange({
                          extractionMethod: e.target.value as
                            | 'txt_utf8'
                            | 'manual_txt',
                        })
                      }
                      className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm disabled:bg-[#F3EFE7]"
                    >
                      <option value="txt_utf8">txt_utf8</option>
                      <option value="manual_txt">manual_txt</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label
                      htmlFor={`${idPrefix}-pages`}
                      className="block text-xs font-medium text-[#17202E]"
                    >
                      Total de páginas
                    </label>
                    <input
                      id={`${idPrefix}-pages`}
                      type="text"
                      inputMode="numeric"
                      value={metadata.pageCountText}
                      disabled={disabled}
                      onChange={(e) =>
                        onChange({ pageCountText: e.target.value })
                      }
                      className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-sm tabular-nums disabled:bg-[#F3EFE7]"
                    />
                  </div>

                  <div className="space-y-1.5 md:col-span-2">
                    <label
                      htmlFor={`${idPrefix}-note`}
                      className="block text-xs font-medium text-[#17202E]"
                    >
                      Nota de cambio de versión
                    </label>
                    <input
                      id={`${idPrefix}-note`}
                      type="text"
                      value={metadata.changeNote}
                      disabled={disabled}
                      onChange={(e) => onChange({ changeNote: e.target.value })}
                      className="min-h-[38px] w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm disabled:bg-[#F3EFE7]"
                    />
                  </div>
                </>
              )}
            </div>

            <p className="text-[11px] text-[#667080]">
              Los campos opcionales vacíos se omiten al enviar a Convex (nunca se envía null).
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
