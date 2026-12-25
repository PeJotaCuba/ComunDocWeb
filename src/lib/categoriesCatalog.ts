import type {
  CategoryItem,
  KnownCategorySlug,
  UpsertCategoryArgs,
} from '../types/comundoc.ts';

export interface StandardCategoryDefinition {
  slug: KnownCategorySlug;
  title: string;
  description: string;
  sortOrder: number;
  status: 'publicado';
}

export const STANDARD_COMUNDOC_CATEGORIES: readonly StandardCategoryDefinition[] = [
  {
    slug: 'partido',
    title: 'Partido',
    description:
      'Documentos rectores, estatutos, orientación política y vida interna del Partido.',
    sortOrder: 1,
    status: 'publicado',
  },
  {
    slug: 'congresos_y_plenos',
    title: 'Congresos y Plenos',
    description:
      'Resoluciones, informes centrales, acuerdos y memorias de Congresos y Plenos.',
    sortOrder: 2,
    status: 'publicado',
  },
  {
    slug: 'discursos',
    title: 'Discursos',
    description:
      'Intervenciones públicas, alocuciones y pronunciamientos históricos y actuales.',
    sortOrder: 3,
    status: 'publicado',
  },
  {
    slug: 'legislacion',
    title: 'Legislación',
    description:
      'Constitución, leyes, decretos-ley, decretos y disposiciones normativas vigentes.',
    sortOrder: 4,
    status: 'publicado',
  },
  {
    slug: 'transformaciones_economicas_sociales',
    title: 'Transformaciones Económicas y Sociales',
    description:
      'Lineamientos, programas sectoriales y documentos sobre transformaciones económicas y sociales.',
    sortOrder: 5,
    status: 'publicado',
  },
  {
    slug: 'materiales_de_estudio',
    title: 'Materiales de Estudio',
    description:
      'Manuales, guías, compilaciones formativas y bibliografía de apoyo.',
    sortOrder: 6,
    status: 'publicado',
  },
] as const;

export function computeMissingCategories(
  existingCategories: readonly CategoryItem[]
): StandardCategoryDefinition[] {
  const existingSlugs = new Set(
    existingCategories
      .map((c) => c.slug?.trim())
      .filter((slug): slug is string => Boolean(slug))
  );

  return STANDARD_COMUNDOC_CATEGORIES.filter(
    (def) => !existingSlugs.has(def.slug)
  );
}

export interface CategoryInitItemResult {
  slug: KnownCategorySlug;
  title: string;
  ok: boolean;
  error?: string;
}

export async function initializeMissingCategories(params: {
  existingCategories: readonly CategoryItem[];
  sessionToken: string;
  upsertCategory: (args: UpsertCategoryArgs) => Promise<unknown>;
  extractErrorMessage?: (err: unknown) => string;
  onItemStatus?: (
    slug: KnownCategorySlug,
    state: 'running' | 'ok' | 'error',
    errorMessage?: string
  ) => void;
}): Promise<CategoryInitItemResult[]> {
  const missing = computeMissingCategories(params.existingCategories);
  const results: CategoryInitItemResult[] = [];
  const formatErr =
    params.extractErrorMessage ??
    ((err: unknown) =>
      err instanceof Error ? err.message : 'Error al crear categoría.');

  for (const cat of missing) {
    params.onItemStatus?.(cat.slug, 'running');
    try {
      await params.upsertCategory({
        sessionToken: params.sessionToken,
        slug: cat.slug,
        title: cat.title,
        description: cat.description,
        sortOrder: cat.sortOrder,
        status: cat.status,
      });
      params.onItemStatus?.(cat.slug, 'ok');
      results.push({ slug: cat.slug, title: cat.title, ok: true });
    } catch (err) {
      const msg = formatErr(err);
      params.onItemStatus?.(cat.slug, 'error', msg);
      results.push({ slug: cat.slug, title: cat.title, ok: false, error: msg });
    }
  }

  return results;
}
