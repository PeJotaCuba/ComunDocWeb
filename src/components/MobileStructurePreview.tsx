import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Smartphone,
} from 'lucide-react';
import type { DocumentSectionInput, HierarchyLevel } from '../types/comundoc.ts';
import {
  parseConstitutionFromSections,
  parseTransformationAxesFromSections,
  type ConstitutionArticleNode,
  type ConstitutionDispositionItem,
} from '../lib/androidStructureParsers.ts';
import type { StructuralProfile } from '../lib/editorialClassifier.ts';
import { formatBytes, utf8ByteLength } from '../lib/validation.ts';

interface MobileStructurePreviewProps {
  title: string;
  sections: readonly DocumentSectionInput[];
  profile: StructuralProfile;
  mobileDestinationSlot?: string;
}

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

type ConstitutionFocus =
  | { kind: 'preamble' }
  | { kind: 'article'; article: ConstitutionArticleNode }
  | { kind: 'disposition'; item: ConstitutionDispositionItem };

function ConstitutionMobilePreview({
  title,
  sections,
}: {
  title: string;
  sections: readonly DocumentSectionInput[];
}) {
  const parsed = useMemo(
    () => parseConstitutionFromSections(sections),
    [sections]
  );
  const [collapsedTitles, setCollapsedTitles] = useState<Record<number, boolean>>(
    {}
  );
  const [focus, setFocus] = useState<ConstitutionFocus | null>(null);

  const effectiveFocus: ConstitutionFocus | null = useMemo(() => {
    if (focus) return focus;
    if (parsed.hasPreamble) return { kind: 'preamble' };
    if (parsed.allArticles[0]) {
      return { kind: 'article', article: parsed.allArticles[0] };
    }
    const firstDisp =
      parsed.dispositions.especiales[0] ||
      parsed.dispositions.transitorias[0] ||
      parsed.dispositions.finales[0];
    if (firstDisp) return { kind: 'disposition', item: firstDisp };
    return null;
  }, [focus, parsed]);

  const toggleTitle = (idx: number) => {
    setCollapsedTitles((prev) => ({ ...prev, [idx]: !prev[idx] }));
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 border border-[#E0DBD0] bg-[#FAF8F4] p-3 text-xs sm:grid-cols-6">
        <div>
          <p className="text-[#525E70]">Preámbulo</p>
          <p className="mt-0.5 font-mono font-semibold text-[#17202E]">
            {parsed.hasPreamble ? 'Detectado' : 'No detectado'}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Títulos</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.titleCount}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Capítulos</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.chapterCount}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Secciones</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.subsectionCount}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Artículos</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.articleCount}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Incisos · Disp.</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.incisoCount} · {parsed.stats.dispositionCount}
          </p>
        </div>
      </div>

      {parsed.anomalies.length > 0 && (
        <div className="border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-3 text-xs text-[#6B4105]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8A5306]" />
            <div className="space-y-1">
              <p className="font-semibold">
                Anomalías estructurales detectadas ({parsed.anomalies.length})
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {parsed.anomalies.map((a, idx) => (
                  <li key={`${a.code}-${idx}`}>{a.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 border border-[#E0DBD0] lg:grid-cols-12">
        <div className="max-h-[480px] overflow-y-auto border-b border-[#E0DBD0] bg-white lg:col-span-5 lg:border-r lg:border-b-0">
          <div className="sticky top-0 border-b border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2.5 text-xs font-semibold text-[#17202E]">
            Árbol constitucional (paridad Android)
          </div>

          <div className="divide-y divide-[#E0DBD0] text-xs">
            {parsed.hasPreamble && (
              <button
                type="button"
                onClick={() => setFocus({ kind: 'preamble' })}
                className={`block w-full px-4 py-2.5 text-left font-semibold transition-colors ${
                  effectiveFocus?.kind === 'preamble'
                    ? 'bg-[#EDF2F8] text-[#0C3168]'
                    : 'text-[#17202E] hover:bg-[#FAF8F4]'
                }`}
              >
                PREÁMBULO
              </button>
            )}

            {parsed.titles.map((t, tIdx) => {
              const isCollapsed = Boolean(collapsedTitles[tIdx]);
              return (
                <div key={`${t.label}-${tIdx}`}>
                  <button
                    type="button"
                    onClick={() => toggleTitle(tIdx)}
                    className="flex w-full items-start gap-1.5 bg-[#FAF8F4]/70 px-3 py-2 text-left font-semibold text-[#17202E] hover:bg-[#F3F0E9]"
                  >
                    {isCollapsed ? (
                      <ChevronRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#525E70]" />
                    ) : (
                      <ChevronDown className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#525E70]" />
                    )}
                    <span className="break-words">{t.label}</span>
                  </button>

                  {!isCollapsed && (
                    <div className="divide-y divide-[#E0DBD0]/60">
                      {t.articles.map((art, aIdx) => (
                        <button
                          key={`t-${tIdx}-a-${aIdx}`}
                          type="button"
                          onClick={() =>
                            setFocus({ kind: 'article', article: art })
                          }
                          className={`flex w-full items-center justify-between py-2 pr-4 pl-7 text-left ${
                            effectiveFocus?.kind === 'article' &&
                            effectiveFocus.article === art
                              ? 'bg-[#EDF2F8] font-medium text-[#0C3168]'
                              : 'text-[#17202E] hover:bg-[#FAF8F4]'
                          }`}
                        >
                          <span className="truncate">{art.label}</span>
                          {art.incisos.length > 0 && (
                            <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                              {art.incisos.length} inc.
                            </span>
                          )}
                        </button>
                      ))}

                      {t.chapters.map((ch, cIdx) => (
                        <div key={`t-${tIdx}-c-${cIdx}`}>
                          <p className="bg-[#FAF8F4]/40 py-1.5 pr-4 pl-6 font-medium text-[#525E70]">
                            {ch.label}
                          </p>
                          {ch.articles.map((art, aIdx) => (
                            <button
                              key={`c-${cIdx}-a-${aIdx}`}
                              type="button"
                              onClick={() =>
                                setFocus({ kind: 'article', article: art })
                              }
                              className={`flex w-full items-center justify-between py-2 pr-4 pl-9 text-left ${
                                effectiveFocus?.kind === 'article' &&
                                effectiveFocus.article === art
                                  ? 'bg-[#EDF2F8] font-medium text-[#0C3168]'
                                  : 'text-[#17202E] hover:bg-[#FAF8F4]'
                              }`}
                            >
                              <span className="truncate">{art.label}</span>
                              {art.incisos.length > 0 && (
                                <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                                  {art.incisos.length} inc.
                                </span>
                              )}
                            </button>
                          ))}
                          {ch.sections.map((sub, sIdx) => (
                            <div key={`c-${cIdx}-s-${sIdx}`}>
                              <p className="py-1.5 pr-4 pl-8 text-[11px] font-medium text-[#6D7787]">
                                {sub.label}
                              </p>
                              {sub.articles.map((art, aIdx) => (
                                <button
                                  key={`s-${sIdx}-a-${aIdx}`}
                                  type="button"
                                  onClick={() =>
                                    setFocus({ kind: 'article', article: art })
                                  }
                                  className={`flex w-full items-center justify-between py-2 pr-4 pl-11 text-left ${
                                    effectiveFocus?.kind === 'article' &&
                                    effectiveFocus.article === art
                                      ? 'bg-[#EDF2F8] font-medium text-[#0C3168]'
                                      : 'text-[#17202E] hover:bg-[#FAF8F4]'
                                  }`}
                                >
                                  <span className="truncate">{art.label}</span>
                                  {art.incisos.length > 0 && (
                                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                                      {art.incisos.length} inc.
                                    </span>
                                  )}
                                </button>
                              ))}
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}

            {parsed.looseArticles.length > 0 && (
              <div>
                <p className="bg-[#FAF8F4] px-4 py-2 font-semibold text-[#525E70]">
                  Artículos sin título asignado ({parsed.looseArticles.length})
                </p>
                {parsed.looseArticles.map((art, idx) => (
                  <button
                    key={`loose-${idx}`}
                    type="button"
                    onClick={() => setFocus({ kind: 'article', article: art })}
                    className={`flex w-full items-center justify-between py-2 pr-4 pl-6 text-left ${
                      effectiveFocus?.kind === 'article' &&
                      effectiveFocus.article === art
                        ? 'bg-[#EDF2F8] font-medium text-[#0C3168]'
                        : 'text-[#17202E] hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <span>{art.label}</span>
                  </button>
                ))}
              </div>
            )}

            {(
              [
                ['especiales', 'Disposiciones Especiales'],
                ['transitorias', 'Disposiciones Transitorias'],
                ['finales', 'Disposiciones Finales'],
              ] as const
            ).map(([groupKey, groupLabel]) => {
              const list = parsed.dispositions[groupKey];
              if (list.length === 0) return null;
              return (
                <div key={groupKey}>
                  <p className="bg-[#FAF8F4] px-4 py-2 font-semibold text-[#17202E]">
                    {groupLabel} ({list.length})
                  </p>
                  {list.map((d, dIdx) => (
                    <button
                      key={`${groupKey}-${dIdx}`}
                      type="button"
                      onClick={() => setFocus({ kind: 'disposition', item: d })}
                      className={`block w-full py-2 pr-4 pl-7 text-left ${
                        effectiveFocus?.kind === 'disposition' &&
                        effectiveFocus.item === d
                          ? 'bg-[#EDF2F8] font-medium text-[#0C3168]'
                          : 'text-[#17202E] hover:bg-[#FAF8F4]'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              );
            })}
          </div>
        </div>

        <div className="max-h-[480px] overflow-y-auto bg-[#FAF8F4] p-5 lg:col-span-7">
          <div className="mx-auto max-w-[440px] border border-[#E0DBD0] bg-white p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[#E0DBD0] pb-2.5 text-[11px] text-[#525E70]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0C3168]">
                <Smartphone className="h-3.5 w-3.5" />
                Vista lector Android · Constitución
              </span>
              <span className="truncate pl-2">{title}</span>
            </div>

            {!effectiveFocus ? (
              <p className="text-xs text-[#525E70]">
                No se detectaron nodos constitucionales para mostrar en la vista
                previa. Revisa las secciones o edita los encabezados.
              </p>
            ) : effectiveFocus.kind === 'preamble' ? (
              <div className="space-y-3">
                <h4 className="text-base font-semibold text-[#0C3168]">
                  PREÁMBULO
                </h4>
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#17202E]">
                  {parsed.preambleBody || 'Sin cuerpo en Preámbulo.'}
                </div>
              </div>
            ) : effectiveFocus.kind === 'article' ? (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <h4 className="text-base font-semibold text-[#0C3168]">
                    {effectiveFocus.article.label}
                  </h4>
                  <span className="font-mono text-[11px] tabular-nums text-[#6D7787]">
                    Sección #{effectiveFocus.article.sectionOrderIndex + 1}
                  </span>
                </div>
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#17202E]">
                  {effectiveFocus.article.body}
                </div>
                {effectiveFocus.article.incisos.length > 0 && (
                  <div className="border-t border-[#E0DBD0] pt-3">
                    <p className="mb-1.5 text-[11px] font-semibold text-[#525E70]">
                      Incisos reconocidos ({effectiveFocus.article.incisos.length})
                    </p>
                    <ul className="space-y-1.5 text-xs text-[#17202E]">
                      {effectiveFocus.article.incisos.map((inc, idx) => (
                        <li key={`${inc.marker}-${idx}`} className="flex gap-2">
                          <span className="shrink-0 font-mono font-semibold text-[#0C3168]">
                            {inc.marker}
                          </span>
                          <span>{inc.text}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-[#525E70]">
                  Disposición {effectiveFocus.item.group}
                </p>
                <h4 className="text-base font-semibold text-[#0C3168]">
                  {effectiveFocus.item.label}
                </h4>
                <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#17202E]">
                  {effectiveFocus.item.body}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function TransformationsMobilePreview({
  title,
  sections,
}: {
  title: string;
  sections: readonly DocumentSectionInput[];
}) {
  const parsed = useMemo(
    () => parseTransformationAxesFromSections(sections),
    [sections]
  );
  const [selectedAxisIndex, setSelectedAxisIndex] = useState(0);

  const safeIdx =
    selectedAxisIndex < parsed.axes.length ? selectedAxisIndex : 0;
  const activeAxis = parsed.axes[safeIdx];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-2 border border-[#E0DBD0] bg-[#FAF8F4] p-3 text-xs sm:grid-cols-5">
        <div>
          <p className="text-[#525E70]">Ejes detectados</p>
          <p
            className={`mt-0.5 font-mono font-semibold tabular-nums ${
              parsed.stats.missingAxisNumbers.length === 0
                ? 'text-[#176A45]'
                : 'text-[#8A5306]'
            }`}
          >
            {parsed.stats.detectedAxesCount} / {parsed.stats.expectedAxesCount}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Transformaciones</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.totalTransformations}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Subgrupos (#/11.1)</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.totalSubgroups}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Incisos (letras)</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.totalIncisos}
          </p>
        </div>
        <div>
          <p className="text-[#525E70]">Viñetas</p>
          <p className="mt-0.5 font-mono font-semibold tabular-nums text-[#17202E]">
            {parsed.stats.totalBullets}
          </p>
        </div>
      </div>

      {parsed.anomalies.length > 0 && (
        <div className="border border-[#8A5306]/30 bg-[#FBF4E7] px-4 py-3 text-xs text-[#6B4105]">
          <div className="flex items-start gap-2">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#8A5306]" />
            <div className="space-y-1">
              <p className="font-semibold">
                Alertas del documento maestro ({parsed.anomalies.length})
              </p>
              <ul className="list-disc space-y-0.5 pl-4">
                {parsed.anomalies.map((a, idx) => (
                  <li key={`${a.code}-${idx}`}>{a.message}</li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 border border-[#E0DBD0] lg:grid-cols-12">
        <div className="max-h-[480px] overflow-y-auto border-b border-[#E0DBD0] bg-white lg:col-span-5 lg:border-r lg:border-b-0">
          <div className="sticky top-0 border-b border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2.5 text-xs font-semibold text-[#17202E]">
            Ejes temáticos reconocidos (documento maestro único)
          </div>

          {parsed.axes.length === 0 ? (
            <p className="p-4 text-xs text-[#525E70]">
              No se detectaron encabezados &quot;Eje temático N&quot; ni &quot;Eje
              N&quot;. Edita las secciones para que Android los reconozca.
            </p>
          ) : (
            <ul className="divide-y divide-[#E0DBD0] text-xs">
              {parsed.axes.map((axis, idx) => (
                <li key={`${axis.number}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => setSelectedAxisIndex(idx)}
                    className={`w-full px-4 py-2.5 text-left transition-colors ${
                      idx === safeIdx
                        ? 'bg-[#EDF2F8] text-[#0C3168]'
                        : 'text-[#17202E] hover:bg-[#FAF8F4]'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-semibold">
                        Eje {axis.number}: {axis.title}
                      </span>
                      <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#525E70]">
                        {axis.transformations.length} tr.
                      </span>
                    </div>
                    {axis.subgroups.length > 0 && (
                      <p className="mt-0.5 text-[11px] text-[#6D7787]">
                        {axis.subgroups.length} subgrupo(s)
                      </p>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="max-h-[480px] overflow-y-auto bg-[#FAF8F4] p-5 lg:col-span-7">
          <div className="mx-auto max-w-[460px] border border-[#E0DBD0] bg-white p-5">
            <div className="mb-3 flex items-center justify-between border-b border-[#E0DBD0] pb-2.5 text-[11px] text-[#525E70]">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#0C3168]">
                <Smartphone className="h-3.5 w-3.5" />
                Vista móvil · 23 Ejes
              </span>
              <span className="truncate pl-2">{title}</span>
            </div>

            {!activeAxis ? (
              <p className="text-xs text-[#525E70]">
                Selecciona un eje para inspeccionar sus subgrupos,
                transformaciones, incisos y viñetas.
              </p>
            ) : (
              <div className="space-y-4">
                <div className="border-b border-[#E0DBD0] pb-2.5">
                  <p className="font-mono text-[11px] text-[#525E70]">
                    Eje {activeAxis.number} ·{' '}
                    <span className="tabular-nums">
                      {activeAxis.transformations.length}
                    </span>{' '}
                    transformación(es)
                    {activeAxis.subgroups.length > 0
                      ? ` · ${activeAxis.subgroups.length} subgrupo(s)`
                      : ''}
                  </p>
                  <h4 className="mt-1 text-base font-semibold text-[#17202E]">
                    {activeAxis.rawHeading}
                  </h4>
                </div>

                {activeAxis.transformations.length === 0 ? (
                  <p className="text-xs text-[#8A5306]">
                    No se detectaron transformaciones numeradas (&quot;Transformación
                    N&quot; o &quot;N.&quot;) dentro de este eje.
                  </p>
                ) : (
                  <div className="space-y-3">
                    {activeAxis.transformations.map((tr, tIdx) => {
                      const prevSubgroup =
                        tIdx > 0
                          ? activeAxis.transformations[tIdx - 1].subgroup
                          : undefined;
                      const showSubgroupHeader =
                        tr.subgroup && tr.subgroup !== prevSubgroup;
                      return (
                        <div key={`${tr.rawPrefix}-${tIdx}`} className="space-y-2">
                          {showSubgroupHeader && (
                            <p className="border-l-2 border-[#0C3168] bg-[#FAF8F4] px-2.5 py-1 text-xs font-semibold text-[#0C3168]">
                              {tr.subgroup}
                            </p>
                          )}
                          <div className="border-b border-[#E0DBD0]/70 pb-2.5 text-xs">
                            <p className="leading-relaxed text-[#17202E]">
                              <span className="mr-1.5 font-mono font-semibold text-[#0C3168]">
                                {tr.rawPrefix}
                              </span>
                              <span className="whitespace-pre-wrap">
                                {tr.text}
                              </span>
                            </p>
                            {tr.incisos.length > 0 && (
                              <ul className="mt-2 space-y-1 pl-4 text-[#17202E]">
                                {tr.incisos.map((inc, iIdx) => (
                                  <li key={`${inc.marker}-${iIdx}`} className="flex gap-1.5">
                                    <span className="shrink-0 font-mono font-semibold text-[#525E70]">
                                      {inc.marker}
                                    </span>
                                    <span>{inc.text}</span>
                                  </li>
                                ))}
                              </ul>
                            )}
                            {tr.bullets.length > 0 && (
                              <ul className="mt-2 list-disc space-y-1 pl-5 text-[#525E70]">
                                {tr.bullets.map((b, bIdx) => (
                                  <li key={`b-${bIdx}`}>{b}</li>
                                ))}
                              </ul>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export function MobileStructurePreview({
  title,
  sections,
  profile,
  mobileDestinationSlot,
}: MobileStructurePreviewProps) {
  const [selectedIdx, setSelectedIdx] = useState(0);

  if (profile === 'constitution') {
    return <ConstitutionMobilePreview title={title} sections={sections} />;
  }

  if (profile === 'transformations') {
    return <TransformationsMobilePreview title={title} sections={sections} />;
  }

  const ordered = [...sections].sort((a, b) => a.orderIndex - b.orderIndex);
  const safeIdx = selectedIdx < ordered.length ? selectedIdx : 0;
  const active = ordered[safeIdx];

  return (
    <div className="grid grid-cols-1 border border-[#E0DBD0] lg:grid-cols-12">
      <div className="max-h-[460px] overflow-y-auto border-b border-[#E0DBD0] bg-white lg:col-span-5 lg:border-r lg:border-b-0">
        <div className="sticky top-0 flex items-center justify-between border-b border-[#E0DBD0] bg-[#FAF8F4] px-4 py-2.5 text-xs font-semibold text-[#17202E]">
          <span>
            Índice de lectura (
            <span className="font-mono tabular-nums">{ordered.length}</span>)
          </span>
          {mobileDestinationSlot && (
            <span className="truncate pl-2 font-normal text-[#525E70]">
              {mobileDestinationSlot}
            </span>
          )}
        </div>
        {ordered.length === 0 ? (
          <p className="p-4 text-xs text-[#525E70]">Sin secciones.</p>
        ) : (
          <ul className="divide-y divide-[#E0DBD0] text-xs">
            {ordered.map((sec, idx) => (
              <li key={`${sec.orderIndex}-${idx}`}>
                <button
                  type="button"
                  onClick={() => setSelectedIdx(idx)}
                  className={`w-full px-4 py-2.5 text-left transition-colors ${
                    idx === safeIdx
                      ? 'bg-[#EDF2F8] text-[#0C3168]'
                      : 'text-[#17202E] hover:bg-[#FAF8F4]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium break-words">
                      {sec.heading}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-[#6D7787]">
                      #{idx + 1}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#6D7787]">
                    {hierarchyLabel(sec.hierarchyLevel)}
                    {sec.pageReference ? ` · ${sec.pageReference}` : ''}
                    {' · '}
                    <span className="font-mono tabular-nums">
                      {formatBytes(utf8ByteLength(sec.body))}
                    </span>
                  </p>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="max-h-[460px] overflow-y-auto bg-[#FAF8F4] p-5 lg:col-span-7">
        <div className="mx-auto max-w-[460px] border border-[#E0DBD0] bg-white p-5">
          <div className="mb-3 flex items-center justify-between border-b border-[#E0DBD0] pb-2.5 text-[11px] text-[#525E70]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#0C3168]">
              <Smartphone className="h-3.5 w-3.5" />
              Vista lector Android
            </span>
            <span className="truncate pl-2">{title}</span>
          </div>

          {active ? (
            <article className="space-y-3">
              <div className="border-b border-[#E0DBD0] pb-2">
                <p className="text-[11px] text-[#525E70]">
                  Sección{' '}
                  <span className="font-mono tabular-nums">
                    {active.orderIndex + 1}
                  </span>{' '}
                  · {hierarchyLabel(active.hierarchyLevel)}
                  {active.pageReference ? ` · ${active.pageReference}` : ''}
                </p>
                <h4 className="mt-1 text-base font-semibold leading-snug text-[#17202E]">
                  {active.heading}
                </h4>
              </div>
              <div className="whitespace-pre-wrap text-sm leading-relaxed text-[#17202E]">
                {active.body}
              </div>
            </article>
          ) : (
            <p className="text-xs text-[#525E70]">
              Selecciona una sección para previsualizarla.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
