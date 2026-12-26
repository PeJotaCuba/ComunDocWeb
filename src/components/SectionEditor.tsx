import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Merge,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  LIMITS,
  type DocumentSectionInput,
  type HierarchyLevel,
} from '../types/comundoc.ts';
import { stripDuplicatedHeadingFromBody } from '../lib/androidStructureParsers.ts';
import { formatBytes, utf8ByteLength } from '../lib/validation.ts';

interface SectionEditorProps {
  sections: DocumentSectionInput[];
  disabled?: boolean;
  onChange: (nextSections: DocumentSectionInput[]) => void;
}

const HIERARCHY_OPTIONS: Array<{ value: HierarchyLevel; label: string }> = [
  { value: 'title', label: 'Título / Eje' },
  { value: 'chapter', label: 'Capítulo' },
  { value: 'section', label: 'Sección' },
  { value: 'article', label: 'Artículo' },
  { value: 'paragraph', label: 'Párrafo' },
];

function reindex(list: DocumentSectionInput[]): DocumentSectionInput[] {
  return list.map((sec, idx) => ({
    ...sec,
    orderIndex: idx,
  }));
}

export function SectionEditor({
  sections,
  disabled = false,
  onChange,
}: SectionEditorProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);
  const [helperNotice, setHelperNotice] = useState<string | null>(null);

  const safeIdx =
    sections.length === 0
      ? -1
      : selectedIdx >= sections.length
        ? sections.length - 1
        : selectedIdx;
  const active = safeIdx >= 0 ? sections[safeIdx] : undefined;

  const updateActive = (patch: Partial<DocumentSectionInput>) => {
    if (safeIdx < 0 || disabled) return;
    const next = sections.map((sec, idx) =>
      idx === safeIdx ? { ...sec, ...patch } : sec
    );
    onChange(reindex(next));
  };

  const moveSection = (fromIdx: number, delta: -1 | 1) => {
    if (disabled) return;
    const toIdx = fromIdx + delta;
    if (toIdx < 0 || toIdx >= sections.length) return;
    const copy = [...sections];
    const [moved] = copy.splice(fromIdx, 1);
    copy.splice(toIdx, 0, moved);
    onChange(reindex(copy));
    setSelectedIdx(toIdx);
  };

  const addSectionAfter = () => {
    if (disabled) return;
    const insertAt = safeIdx >= 0 ? safeIdx + 1 : 0;
    const newSec: DocumentSectionInput = {
      orderIndex: insertAt,
      heading: `Nueva sección ${insertAt + 1}`,
      body: '',
      hierarchyLevel: 'section',
    };
    const copy = [...sections];
    copy.splice(insertAt, 0, newSec);
    onChange(reindex(copy));
    setSelectedIdx(insertAt);
    setHelperNotice(null);
  };

  const removeSection = (idx: number) => {
    if (disabled || sections.length <= 1) return;
    const copy = sections.filter((_, i) => i !== idx);
    onChange(reindex(copy));
    setSelectedIdx(Math.max(0, idx - 1));
    setHelperNotice(null);
  };

  const splitActiveSection = () => {
    if (disabled || !active || safeIdx < 0) return;
    const paragraphs = active.body
      .split(/\n{2,}/)
      .map((p) => p.trim())
      .filter(Boolean);
    if (paragraphs.length < 2) {
      setHelperNotice(
        'Para dividir esta sección agrega al menos una línea en blanco entre párrafos.'
      );
      return;
    }
    const mid = Math.ceil(paragraphs.length / 2);
    const firstBody = paragraphs.slice(0, mid).join('\n\n');
    const secondBody = paragraphs.slice(mid).join('\n\n');
    const copy = [...sections];
    copy.splice(
      safeIdx,
      1,
      { ...active, body: firstBody },
      {
        orderIndex: safeIdx + 1,
        heading: `${active.heading} (continuación)`.slice(
          0,
          LIMITS.MAX_HEADING_LENGTH
        ),
        body: secondBody,
        pageReference: active.pageReference,
        hierarchyLevel: active.hierarchyLevel,
      }
    );
    onChange(reindex(copy));
    setHelperNotice('Sección dividida por párrafo sin truncar contenido.');
  };

  const mergeWithNext = () => {
    if (disabled || !active || safeIdx < 0 || safeIdx >= sections.length - 1) {
      return;
    }
    const nextSec = sections[safeIdx + 1];
    const combinedBody = [active.body.trim(), nextSec.body.trim()]
      .filter(Boolean)
      .join('\n\n');
    const copy = [...sections];
    copy.splice(safeIdx, 2, {
      ...active,
      body: combinedBody,
    });
    onChange(reindex(copy));
    setHelperNotice(
      `Se unió la sección #${safeIdx + 2} al final de "${active.heading.slice(0, 40)}".`
    );
  };

  const cleanAllDuplicatedHeadings = () => {
    if (disabled) return;
    let cleanedCount = 0;
    const next = sections.map((sec) => {
      const cleanedBody = stripDuplicatedHeadingFromBody(sec.heading, sec.body);
      if (cleanedBody && cleanedBody !== sec.body.trim()) {
        cleanedCount += 1;
        return { ...sec, body: cleanedBody };
      }
      return sec;
    });
    if (cleanedCount > 0) {
      onChange(reindex(next));
      setHelperNotice(
        `Se eliminó el encabezado repetido al inicio del cuerpo en ${cleanedCount} sección(es).`
      );
    } else {
      setHelperNotice('No se encontraron encabezados duplicados al inicio de los cuerpos.');
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2.5 text-xs">
        <div className="flex flex-wrap items-center gap-3 text-[#525E70]">
          <span>
            Secciones:{' '}
            <strong
              className={`font-mono tabular-nums ${
                sections.length > LIMITS.MAX_SECTIONS_PER_VERSION
                  ? 'text-[#C9363F]'
                  : 'text-[#17202E]'
              }`}
            >
              {sections.length} / {LIMITS.MAX_SECTIONS_PER_VERSION}
            </strong>
          </span>
          <span aria-hidden="true">·</span>
          <span>Ordenadas por orderIndex para Convex / Android</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={disabled || sections.length === 0}
            onClick={cleanAllDuplicatedHeadings}
            className="inline-flex items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-45"
          >
            <Sparkles className="h-3.5 w-3.5 text-[#0C3168]" />
            Quitar encabezados duplicados
          </button>
          <button
            type="button"
            disabled={disabled || sections.length >= LIMITS.MAX_SECTIONS_PER_VERSION}
            onClick={addSectionAfter}
            className="inline-flex items-center gap-1 bg-[#0C3168] px-3 py-1 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-45"
          >
            <Plus className="h-3.5 w-3.5" />
            Nueva sección
          </button>
        </div>
      </div>

      {helperNotice && (
        <p className="border border-[#E0DBD0] bg-white px-4 py-2 text-xs text-[#525E70]">
          {helperNotice}
        </p>
      )}

      <div className="grid grid-cols-1 border border-[#E0DBD0] bg-white lg:grid-cols-12">
        <div className="max-h-[520px] overflow-y-auto border-b border-[#E0DBD0] lg:col-span-5 lg:border-r lg:border-b-0">
          {sections.length === 0 ? (
            <p className="p-5 text-xs text-[#525E70]">
              Sin secciones. Usa &quot;Nueva sección&quot; para añadir contenido.
            </p>
          ) : (
            <ul className="divide-y divide-[#E0DBD0]">
              {sections.map((sec, idx) => {
                const isSelected = idx === safeIdx;
                const headingLen = sec.heading.trim().length;
                const bytes = utf8ByteLength(sec.body);
                const hasError =
                  headingLen === 0 ||
                  headingLen > LIMITS.MAX_HEADING_LENGTH ||
                  sec.body.trim().length === 0 ||
                  bytes > LIMITS.MAX_SECTION_BODY_BYTES;

                return (
                  <li
                    key={`edit-sec-${idx}`}
                    className={`flex items-start justify-between gap-2 px-3 py-2.5 text-xs ${
                      isSelected ? 'bg-[#EDF2F8]' : 'hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedIdx(idx);
                        setHelperNotice(null);
                      }}
                      className="min-w-0 flex-1 text-left"
                    >
                      <div className="flex items-center gap-1.5">
                        <span className="font-mono text-[11px] tabular-nums text-[#6D7787]">
                          #{idx + 1}
                        </span>
                        <span
                          className={`truncate font-medium ${
                            hasError
                              ? 'text-[#C9363F]'
                              : isSelected
                                ? 'text-[#0C3168]'
                                : 'text-[#17202E]'
                          }`}
                        >
                          {sec.heading || '(Sin encabezado)'}
                        </span>
                      </div>
                      <p className="mt-0.5 font-mono text-[11px] tabular-nums text-[#6D7787]">
                        {formatBytes(bytes)}
                        {sec.pageReference ? ` · ${sec.pageReference}` : ''}
                        {hasError ? ' · Revisar' : ''}
                      </p>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={disabled || idx === 0}
                        onClick={() => moveSection(idx, -1)}
                        aria-label={`Subir sección ${idx + 1}`}
                        className="p-1 text-[#525E70] hover:bg-white hover:text-[#0C3168] disabled:opacity-30"
                      >
                        <ArrowUp className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled || idx === sections.length - 1}
                        onClick={() => moveSection(idx, 1)}
                        aria-label={`Bajar sección ${idx + 1}`}
                        className="p-1 text-[#525E70] hover:bg-white hover:text-[#0C3168] disabled:opacity-30"
                      >
                        <ArrowDown className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={disabled || sections.length <= 1}
                        onClick={() => removeSection(idx)}
                        aria-label={`Eliminar sección ${idx + 1}`}
                        className="p-1 text-[#525E70] hover:bg-white hover:text-[#C9363F] disabled:opacity-30"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="p-5 lg:col-span-7">
          {!active ? (
            <p className="text-xs text-[#525E70]">
              Selecciona una sección de la izquierda para editarla.
            </p>
          ) : (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E0DBD0] pb-2.5">
                <p className="text-xs font-semibold text-[#17202E]">
                  Editando sección{' '}
                  <span className="font-mono tabular-nums">#{safeIdx + 1}</span>
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={splitActiveSection}
                    className="inline-flex items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-45"
                  >
                    <Scissors className="h-3.5 w-3.5" />
                    Dividir por párrafos
                  </button>
                  <button
                    type="button"
                    disabled={disabled || safeIdx >= sections.length - 1}
                    onClick={mergeWithNext}
                    className="inline-flex items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-45"
                  >
                    <Merge className="h-3.5 w-3.5" />
                    Unir con siguiente
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <label
                    htmlFor="sec-editor-heading"
                    className="font-semibold text-[#17202E]"
                  >
                    Encabezado (heading) *
                  </label>
                  <span
                    className={`font-mono tabular-nums ${
                      active.heading.trim().length > LIMITS.MAX_HEADING_LENGTH ||
                      active.heading.trim().length === 0
                        ? 'font-semibold text-[#C9363F]'
                        : 'text-[#6D7787]'
                    }`}
                  >
                    {active.heading.trim().length} / {LIMITS.MAX_HEADING_LENGTH}{' '}
                    car.
                  </span>
                </div>
                <input
                  id="sec-editor-heading"
                  type="text"
                  value={active.heading}
                  disabled={disabled}
                  onChange={(e) => updateActive({ heading: e.target.value })}
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E] disabled:bg-[#F3F0E9]"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <label
                    htmlFor="sec-editor-level"
                    className="block text-xs font-medium text-[#17202E]"
                  >
                    Nivel jerárquico
                  </label>
                  <select
                    id="sec-editor-level"
                    value={active.hierarchyLevel || 'section'}
                    disabled={disabled}
                    onChange={(e) =>
                      updateActive({
                        hierarchyLevel: e.target.value as HierarchyLevel,
                      })
                    }
                    className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-xs text-[#17202E] disabled:bg-[#F3F0E9]"
                  >
                    {HIERARCHY_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="sec-editor-page"
                    className="block text-xs font-medium text-[#17202E]"
                  >
                    Referencia de página
                  </label>
                  <input
                    id="sec-editor-page"
                    type="text"
                    value={active.pageReference || ''}
                    disabled={disabled}
                    onChange={(e) =>
                      updateActive({
                        pageReference: e.target.value || undefined,
                      })
                    }
                    placeholder="Pág. 1"
                    className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-mono text-xs text-[#17202E] disabled:bg-[#F3F0E9]"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-baseline justify-between text-xs">
                  <label
                    htmlFor="sec-editor-body"
                    className="font-semibold text-[#17202E]"
                  >
                    Contenido de la sección (body) *
                  </label>
                  <span
                    className={`font-mono tabular-nums ${
                      utf8ByteLength(active.body) >
                        LIMITS.MAX_SECTION_BODY_BYTES ||
                      active.body.trim().length === 0
                        ? 'font-semibold text-[#C9363F]'
                        : 'text-[#6D7787]'
                    }`}
                  >
                    {formatBytes(utf8ByteLength(active.body))} / 60.0 KB UTF-8
                  </span>
                </div>
                <textarea
                  id="sec-editor-body"
                  rows={13}
                  value={active.body}
                  disabled={disabled}
                  onChange={(e) => updateActive({ body: e.target.value })}
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 font-sans text-sm leading-relaxed text-[#17202E] disabled:bg-[#F3F0E9]"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
