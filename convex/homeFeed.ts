import { query } from "./_generated/server";
import { filterPublicHomeHighlights, type ContentStatus } from "./lib/securityRules";

interface PublicHomeHighlightItem {
  _id: string;
  targetType: "document" | "news";
  targetId: string;
  title: string;
  summary: string;
  categorySlug?: string;
  sourceName?: string;
  publishedDate?: string;
  sortOrder: number;
  isFeatured: boolean;
  targetStatus: ContentStatus;
}

/**
 * Consulta pública de la portada editorial (Inicio -> Novedades).
 *
 * Resuelve únicamente vínculos cuyo documento o noticia exista y continúe
 * en estado "publicado". Los borradores, archivados o registros eliminados
 * se omiten automáticamente para evitar fugas de datos o enlaces rotos.
 */
export const listPublished = query({
  args: {},
  handler: async (ctx) => {
    const rawHighlights = await ctx.db
      .query("homeHighlights")
      .withIndex("by_sort_order")
      .collect();

    const resolved: PublicHomeHighlightItem[] = [];

    for (const entry of rawHighlights) {
      if (entry.targetType === "document" && entry.documentId) {
        const doc = await ctx.db.get(entry.documentId);
        if (!doc || doc.status !== "publicado") continue;
        resolved.push({
          _id: entry._id,
          targetType: "document",
          targetId: doc._id,
          title: doc.title,
          summary: doc.summary ?? doc.subtitle ?? "",
          categorySlug: doc.categorySlug,
          sourceName: doc.sourceName,
          publishedDate: doc.publishedDate ?? new Date(doc.updatedAt).toISOString().slice(0, 10),
          sortOrder: entry.sortOrder,
          isFeatured: entry.isFeatured,
          targetStatus: doc.status,
        });
      } else if (entry.targetType === "news" && entry.newsId) {
        const item = await ctx.db.get(entry.newsId);
        if (!item || item.status !== "publicado") continue;
        resolved.push({
          _id: entry._id,
          targetType: "news",
          targetId: item._id,
          title: item.title,
          summary: item.summary,
          categorySlug: item.categorySlug,
          sourceName: item.sourceName,
          publishedDate: item.publishedDate,
          sortOrder: entry.sortOrder,
          isFeatured: entry.isFeatured,
          targetStatus: item.status,
        });
      }
    }

    const { featured, items } = filterPublicHomeHighlights(resolved);

    const stripInternalStatus = ({ targetStatus: _ignored, ...rest }: PublicHomeHighlightItem) => rest;
    return {
      featured: featured ? stripInternalStatus(featured) : null,
      items: items.map(stripInternalStatus),
    };
  },
});
