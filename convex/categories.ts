import { query } from "./_generated/server";
import { CATEGORY_SLUGS } from "./lib/securityRules";

/**
 * Consulta pública de categorías publicadas con conteo exclusivo de documentos publicados.
 * Nunca expone borradores, archivados ni campos internos de administración.
 */
export const list = query({
  args: {},
  handler: async (ctx) => {
    const publishedCategories = await ctx.db
      .query("categories")
      .withIndex("by_status_order", (q) => q.eq("status", "publicado"))
      .collect();

    const bySlug = new Map(publishedCategories.map((c) => [c.slug, c]));
    const results = [];

    for (let i = 0; i < CATEGORY_SLUGS.length; i += 1) {
      const slug = CATEGORY_SLUGS[i]!;
      const cat = bySlug.get(slug);
      if (!cat) continue;

      const publishedDocs = await ctx.db
        .query("documents")
        .withIndex("by_category_status_order", (q) =>
          q.eq("categorySlug", slug).eq("status", "publicado"),
        )
        .collect();

      results.push({
        _id: cat._id,
        slug: cat.slug,
        title: cat.title,
        description: cat.description,
        sortOrder: cat.sortOrder,
        documentCount: publishedDocs.length,
      });
    }

    return results.sort((a, b) => a.sortOrder - b.sortOrder);
  },
});
