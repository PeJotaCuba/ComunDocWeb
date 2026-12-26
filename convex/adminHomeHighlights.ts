import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import { homeHighlightTargetValidator } from "./schema";
import { requireAdminSession, requirePrivilegedMutation } from "./lib/authGuard";
import {
  isEligibleForHomeHighlight,
  MAX_HOME_HIGHLIGHTS,
} from "./lib/securityRules";

/**
 * Listado administrativo de la selección editorial de Inicio (Novedades).
 * Devuelve el estado real del registro vinculado (incluido si fue archivado,
 * pasado a borrador o eliminado) para que el editor pueda retirarlo sin
 * dejar enlaces rotos en la portada pública.
 */
export const listHomeHighlights = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const all = await ctx.db
      .query("homeHighlights")
      .withIndex("by_sort_order")
      .collect();

    const results = [];
    for (const entry of all) {
      if (entry.targetType === "document" && entry.documentId) {
        const doc = await ctx.db.get(entry.documentId);
        results.push({
          _id: entry._id,
          targetType: "document" as const,
          targetId: entry.documentId,
          title: doc?.title ?? "Documento eliminado",
          summary: doc?.summary ?? doc?.subtitle ?? "",
          categorySlug: doc?.categorySlug ?? undefined,
          sourceName: doc?.sourceName ?? undefined,
          publishedDate: doc?.publishedDate ?? undefined,
          targetStatus: doc?.status ?? null,
          isTargetAvailable: doc !== null,
          isVisibleOnHome: doc !== null && doc.status === "publicado",
          sortOrder: entry.sortOrder,
          isFeatured: entry.isFeatured,
          updatedAt: entry.updatedAt,
        });
      } else if (entry.targetType === "news" && entry.newsId) {
        const item = await ctx.db.get(entry.newsId);
        results.push({
          _id: entry._id,
          targetType: "news" as const,
          targetId: entry.newsId,
          title: item?.title ?? "Nota informativa eliminada",
          summary: item?.summary ?? "",
          categorySlug: item?.categorySlug ?? undefined,
          sourceName: item?.sourceName ?? undefined,
          publishedDate: item?.publishedDate ?? undefined,
          targetStatus: item?.status ?? null,
          isTargetAvailable: item !== null,
          isVisibleOnHome: item !== null && item.status === "publicado",
          sortOrder: entry.sortOrder,
          isFeatured: entry.isFeatured,
          updatedAt: entry.updatedAt,
        });
      }
    }

    return results.sort((a, b) => a.sortOrder - b.sortOrder);
  },
});

/**
 * Lista documentos publicados y noticias publicadas aún no vinculados en portada
 * para que el administrador pueda seleccionarlos sin duplicar contenidos.
 */
export const listAvailableCandidates = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);

    const existing = await ctx.db.query("homeHighlights").collect();
    const linkedDocIds = new Set(existing.map((e) => e.documentId).filter(Boolean));
    const linkedNewsIds = new Set(existing.map((e) => e.newsId).filter(Boolean));

    const docs = await ctx.db
      .query("documents")
      .withIndex("by_status_updated", (q) => q.eq("status", "publicado"))
      .order("desc")
      .take(100);

    const news = await ctx.db
      .query("news")
      .withIndex("by_status_published", (q) => q.eq("status", "publicado"))
      .order("desc")
      .take(100);

    const docCandidates = docs
      .filter((doc) => !linkedDocIds.has(doc._id))
      .map((doc) => ({
        targetType: "document" as const,
        targetId: doc._id,
        title: doc.title,
        categorySlug: doc.categorySlug,
        sourceName: doc.sourceName,
        publishedDate: doc.publishedDate ?? new Date(doc.updatedAt).toISOString().slice(0, 10),
      }));

    const newsCandidates = news
      .filter((item) => !linkedNewsIds.has(item._id))
      .map((item) => ({
        targetType: "news" as const,
        targetId: item._id,
        title: item.title,
        categorySlug: item.categorySlug,
        sourceName: item.sourceName,
        publishedDate: item.publishedDate,
      }));

    return {
      documents: docCandidates,
      news: newsCandidates,
    };
  },
});

/**
 * Vincula un documento o noticia ya publicado a la selección editorial de Inicio.
 */
export const addHomeHighlight = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    targetType: homeHighlightTargetValidator,
    documentId: v.optional(v.id("documents")),
    newsId: v.optional(v.id("news")),
    setAsFeatured: v.optional(v.boolean()),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminHomeHighlights:addHomeHighlight",
      args,
    });

    const existing = await ctx.db.query("homeHighlights").collect();
    if (existing.length >= MAX_HOME_HIGHLIGHTS) {
      throw new ConvexError({
        code: "HOME_HIGHLIGHTS_LIMIT",
        message: `Se alcanzó el límite de ${MAX_HOME_HIGHLIGHTS} elementos en portada.`,
      });
    }

    if (args.targetType === "document") {
      if (!args.documentId) {
        throw new ConvexError({
          code: "INVALID_INPUT",
          message: "Selecciona un documento válido.",
        });
      }
      const doc = await ctx.db.get(args.documentId);
      if (!isEligibleForHomeHighlight(doc)) {
        throw new ConvexError({
          code: "TARGET_NOT_PUBLISHED",
          message: "Solo se pueden incluir documentos publicados en Novedades.",
        });
      }
      const dup = await ctx.db
        .query("homeHighlights")
        .withIndex("by_document", (q) => q.eq("documentId", args.documentId))
        .first();
      if (dup) {
        throw new ConvexError({
          code: "DUPLICATE_HIGHLIGHT",
          message: "Este documento ya forma parte de Novedades.",
        });
      }
    } else {
      if (!args.newsId) {
        throw new ConvexError({
          code: "INVALID_INPUT",
          message: "Selecciona una noticia válida.",
        });
      }
      const item = await ctx.db.get(args.newsId);
      if (!isEligibleForHomeHighlight(item)) {
        throw new ConvexError({
          code: "TARGET_NOT_PUBLISHED",
          message: "Solo se pueden incluir noticias publicadas en Novedades.",
        });
      }
      const dup = await ctx.db
        .query("homeHighlights")
        .withIndex("by_news", (q) => q.eq("newsId", args.newsId))
        .first();
      if (dup) {
        throw new ConvexError({
          code: "DUPLICATE_HIGHLIGHT",
          message: "Esta noticia ya forma parte de Novedades.",
        });
      }
    }

    const now = Date.now();
    const shouldFeature = Boolean(args.setAsFeatured);
    if (shouldFeature) {
      for (const item of existing) {
        if (item.isFeatured) {
          await ctx.db.patch(item._id, { isFeatured: false, updatedAt: now });
        }
      }
    }

    const maxOrder = existing.reduce((max, item) => Math.max(max, item.sortOrder), 0);
    const id = await ctx.db.insert("homeHighlights", {
      targetType: args.targetType,
      documentId: args.targetType === "document" ? args.documentId : undefined,
      newsId: args.targetType === "news" ? args.newsId : undefined,
      sortOrder: maxOrder + 1,
      isFeatured: shouldFeature,
      createdAt: now,
      updatedAt: now,
    });

    return { id };
  },
});

/**
 * Reordena atómicamente los vínculos de portada según la secuencia enviada.
 */
export const reorderHomeHighlights = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    orderedIds: v.array(v.id("homeHighlights")),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminHomeHighlights:reorderHomeHighlights",
      args,
    });
    const now = Date.now();
    const seen = new Set<string>();
    let updated = 0;

    for (let i = 0; i < args.orderedIds.length; i += 1) {
      const id = args.orderedIds[i]!;
      if (seen.has(id)) continue;
      seen.add(id);
      const record = await ctx.db.get(id);
      if (record) {
        await ctx.db.patch(id, { sortOrder: i + 1, updatedAt: now });
        updated += 1;
      }
    }

    return { updated };
  },
});

/**
 * Marca o desmarca el destacado principal de Inicio.
 * Garantiza que exista como máximo un elemento destacado simultáneamente.
 */
export const setFeaturedHomeHighlight = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    highlightId: v.id("homeHighlights"),
    isFeatured: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminHomeHighlights:setFeaturedHomeHighlight",
      args,
    });
    const target = await ctx.db.get(args.highlightId);
    if (!target) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "El elemento seleccionado no existe en Novedades.",
      });
    }

    if (args.isFeatured) {
      const underlying =
        target.targetType === "document" && target.documentId
          ? await ctx.db.get(target.documentId)
          : target.targetType === "news" && target.newsId
            ? await ctx.db.get(target.newsId)
            : null;
      if (!isEligibleForHomeHighlight(underlying)) {
        throw new ConvexError({
          code: "TARGET_NOT_PUBLISHED",
          message: "No se puede destacar un registro que no esté publicado.",
        });
      }
    }

    const now = Date.now();
    if (args.isFeatured) {
      const allFeatured = await ctx.db
        .query("homeHighlights")
        .withIndex("by_featured", (q) => q.eq("isFeatured", true))
        .collect();
      for (const prev of allFeatured) {
        if (prev._id !== args.highlightId) {
          await ctx.db.patch(prev._id, { isFeatured: false, updatedAt: now });
        }
      }
    }

    await ctx.db.patch(args.highlightId, {
      isFeatured: args.isFeatured,
      updatedAt: now,
    });
    return { id: args.highlightId, isFeatured: args.isFeatured };
  },
});

/**
 * Retira un elemento de la portada editorial sin eliminar el documento ni la noticia original.
 */
export const removeHomeHighlight = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    highlightId: v.id("homeHighlights"),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminHomeHighlights:removeHomeHighlight",
      args,
    });
    const target = await ctx.db.get(args.highlightId);
    if (!target) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "El elemento indicado ya no está en Novedades.",
      });
    }
    await ctx.db.delete(args.highlightId);
    return { removed: true };
  },
});
