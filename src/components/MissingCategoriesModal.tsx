import type { StandardCategoryDefinition } from '../lib/categoriesCatalog.ts';
import type { CategoryItem, KnownCategorySlug } from '../types/comundoc.ts';

export type CategoryInitRowState = 'pending' | 'running' | 'ok' | 'error';

export interface CategoryInitProgressEntry {
  state: CategoryInitRowState;
  error?: string;
}

interface MissingCategoriesModalProps {
  open: boolean;
  existingCategories: CategoryItem[];
  missingCategories: StandardCategoryDefinition[];
  busy: boolean;
  completed: boolean;
  progressBySlug: Partial<Record<KnownCategorySlug, CategoryInitProgressEntry>>;
  onConfirm: () => void;
  onClose: () => void;
}

export function MissingCategoriesModal({
  open,
  existingCategories,
  missingCategories,
  busy,
  completed,
  progressBySlug,
  onConfirm,
  onClose,
}: MissingCategoriesModalProps) {
  if (!open) return null;

  const failedCount = Object.values(progressBySlug).filter(
    (entry) => entry?.state === 'error'
  ).length;
  const createdCount = Object.values(progressBySlug).filter(
    (entry) => entry?.state === 'ok'
  ).length;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#17202E]/45 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="missing-categories-modal-title"
    >
      <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto border border-[#C9C2B3] bg-white p-6">
        <div className="space-y-1.5 border-b border-[#E0DBD0] pb-4">
          <h2
            id="missing-categories-modal-title"
            className="text-lg font-semibold text-[#17202E]"
          >
            Inicializar categorías faltantes
          </h2>
          <p className="text-xs leading-relaxed text-[#525E70]">
            Se crearán únicamente las categorías oficiales faltantes mediante{' '}
            <span className="font-mono">adminCatalog:upsertCategory</span>{' '}
            firmado con <span className="font-mono">operationGrant</span> de un solo
            uso y estado <span className="font-mono">publicado</span>. Las{' '}
            <span className="font-mono tabular-nums">
              {existingCategories.length}
            </span>{' '}
            categorías existentes no se modificarán ni sobrescribirán.
          </p>
        </div>

        <div className="mt-4 space-y-3">
          {missingCategories.length === 0 && !completed ? (
            <div className="border border-[#176A45]/25 bg-[#ECF6F0] px-4 py-3 text-xs text-[#176A45]">
              Todas las categorías oficiales ya existen en Convex.
            </div>
          ) : (
            <div className="border border-[#E0DBD0]">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#E0DBD0] bg-[#FAF8F4] font-semibold text-[#525E70]">
                    <th className="px-3 py-2">Orden</th>
                    <th className="px-3 py-2">Slug / Título</th>
                    <th className="px-3 py-2">Descripción</th>
                    <th className="px-3 py-2 text-right">Estado</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E0DBD0]">
                  {missingCategories.map((cat) => {
                    const prog = progressBySlug[cat.slug] ?? { state: 'pending' };
                    return (
                      <tr key={cat.slug} className="align-top">
                        <td className="px-3 py-2.5 font-mono tabular-nums text-[#525E70]">
                          {cat.sortOrder}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-[#17202E]">{cat.title}</p>
                          <p className="mt-0.5 font-mono text-[11px] text-[#6D7787]">
                            {cat.slug}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 leading-snug text-[#525E70]">
                          {cat.description}
                        </td>
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          {prog.state === 'pending' && (
                            <span className="text-[#6D7787]">Por crear</span>
                          )}
                          {prog.state === 'running' && (
                            <span className="font-medium text-[#0C3168]">
                              Firmando y creando...
                            </span>
                          )}
                          {prog.state === 'ok' && (
                            <span className="font-medium text-[#176A45]">
                              Creada
                            </span>
                          )}
                          {prog.state === 'error' && (
                            <div className="max-w-[180px] text-right">
                              <span className="font-medium text-[#C9363F]">
                                Error
                              </span>
                              {prog.error && (
                                <p className="mt-0.5 whitespace-normal text-[11px] leading-snug text-[#8E1F27]">
                                  {prog.error}
                                </p>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {completed && (
            <div
              role={failedCount > 0 ? 'alert' : 'status'}
              className={`border px-3.5 py-2.5 text-xs ${
                failedCount > 0
                  ? 'border-[#C9363F]/30 bg-[#FCEEEF] text-[#8E1F27]'
                  : 'border-[#176A45]/25 bg-[#ECF6F0] text-[#176A45]'
              }`}
            >
              Resultado: {createdCount} categoría(s) creada(s), {failedCount} con
              error.
            </div>
          )}
        </div>

        <div className="mt-6 flex flex-wrap items-center justify-end gap-3 border-t border-[#E0DBD0] pt-4">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3F0E9] disabled:opacity-50"
          >
            {completed ? 'Cerrar' : 'Cancelar'}
          </button>

          {missingCategories.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={onConfirm}
              className="bg-[#0C3168] px-4 py-2 text-xs font-medium text-white hover:bg-[#09244D] disabled:opacity-60"
            >
              {busy
                ? 'Creando categorías...'
                : completed && failedCount > 0
                  ? `Reintentar faltantes (${missingCategories.length})`
                  : `Confirmar y crear (${missingCategories.length})`}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
