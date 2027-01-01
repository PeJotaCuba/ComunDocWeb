import { v } from "convex/values";
import { query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { categorySlugValidator } from "./schema";
import { loadCanonicalPortraitMap, toPublicDocumentSummary } from "./documents";
import {
  buildContextSnippet,
  decodeOffsetCursor,
  encodeOffsetCursor,
  isSectionPubliclyVisible,
  matchesDocumentMetadata,
  normalizeForSearch,
} from "./lib/securityRules";

/**
 * Búsqueda pública unificada sobre documentos y noticias publicados (compatibilidad).
 */
export const global = query({
  args: {
    query: v.string(),
    scope: v.optional(v.union(v.literal("all"), v.literal("documents"), v.literal("news"))),
    categorySlug: v.optional(categorySlugValidator),
  },
  handler: async (ctx, args) => {
    const trimmed = args.query.trim();
    if (!trimmed) {
      return { documents: [], news: [] };
    }

    const scope = args.scope ?? "all";
    const [documents, news] = await Promise.all([
      scope === "all" || scope === "documents"
        ? ctx.db
            .query("documents")
            .withSearchIndex("search_title_summary", (q) => {
              const filtered = q.search("title", trimmed).eq("status", "publicado");
              return args.categorySlug
                ? filtered.eq("categorySlug", args.categorySlug)
                : filtered;
            })
            .take(25)
        : Promise.resolve([]),
      scope === "all" || scope === "news"
        ? ctx.db
            .query("news")
            .withSearchIndex("search_news_title", (q) => {
              const filtered = q.search("title", trimmed).eq("status", "publicado");
              return args.categorySlug
                ? filtered.eq("categorySlug", args.categorySlug)
                : filtered;
            })
            .take(20)
        : Promise.resolve([]),
    ]);

    const hasSpeechDoc = documents.some((doc) => doc.categorySlug === "discursos");
    const portraitMap = hasSpeechDoc ? await loadCanonicalPortraitMap(ctx) : undefined;

    return {
      documents: documents.map((doc) => toPublicDocumentSummary(doc, portraitMap)),
      news: news.map((item) => ({
        _id: item._id,
        title: item.title,
        summary: item.summary,
        body: item.body,
        publishedDate: item.publishedDate,
        sourceLabel: item.sourceName,
        categorySlug: item.categorySlug,
        relatedDocumentId: item.relatedDocumentId,
      })),
    };
  },
});

/**
 * Búsqueda global paginada en título, resumen, metadatos y contenido por secciones.
 * Verifica estrictamente en servidor que cada coincidencia de sección pertenezca a un
 * documento y una versión en estado "publicado".
 */
export const globalPaged = query({
  args: {
    query: v.string(),
    scope: v.optional(v.union(v.literal("all"), v.literal("documents"), v.literal("news"))),
    categorySlug: v.optional(categorySlugValidator),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const trimmed = args.query.trim();
    if (!trimmed) {
      return {
        documents: [],
        sectionHits: [],
        news: [],
        nextCursor: null,
        hasMore: false,
        totalDocuments: 0,
        totalSectionHits: 0,
        totalNews: 0,
      };
    }

    const scope = args.scope ?? "all";
    const boundedLimit = Math.min(Math.max(args.limit ?? 15, 1), 30);
    const offset = decodeOffsetCursor(args.cursor);
    const normalizedQuery = normalizeForSearch(trimmed);

    const matchedDocsMap = new Map<string, ReturnType<typeof toPublicDocumentSummary>>();
    const sectionHits: Array<{
      document: ReturnType<typeof toPublicDocumentSummary>;
      versionId: string;
      versionLabel: string;
      sectionId: string;
      sectionHeading: string;
      pageReference?: string;
      hierarchyLevel?: string;
      snippet: string;
    }> = [];

    if (scope === "all" || scope === "documents") {
      const portraitMap =
        !args.categorySlug || args.categorySlug === "discursos"
          ? await loadCanonicalPortraitMap(ctx)
          : undefined;
      // 1. Búsqueda por índice en título y resumen (estrictamente publicados)
      const [byTitle, bySummary] = await Promise.all([
        ctx.db
          .query("documents")
          .withSearchIndex("search_title_summary", (q) => {
            const filtered = q.search("title", trimmed).eq("status", "publicado");
            return args.categorySlug
              ? filtered.eq("categorySlug", args.categorySlug)
              : filtered;
          })
          .take(40),
        ctx.db
          .query("documents")
          .withSearchIndex("search_summary", (q) => {
            const filtered = q.search("summary", trimmed).eq("status", "publicado");
            return args.categorySlug
              ? filtered.eq("categorySlug", args.categorySlug)
              : filtered;
          })
          .take(40),
      ]);

      for (const doc of [...byTitle, ...bySummary]) {
        if (doc.status === "publicado" && !matchedDocsMap.has(doc._id)) {
          matchedDocsMap.set(doc._id, toPublicDocumentSummary(doc, portraitMap));
        }
      }

      // 2. Coincidencia normalizada en metadatos (autor, tema, tipo, congreso/pleno, código, fuente, etiquetas)
      const candidateDocs = args.categorySlug
        ? await ctx.db
            .query("documents")
            .withIndex("by_category_status_order", (q) =>
              q.eq("categorySlug", args.categorySlug!).eq("status", "publicado"),
            )
            .take(150)
        : await ctx.db
            .query("documents")
            .withIndex("by_status_updated", (q) => q.eq("status", "publicado"))
            .order("desc")
            .take(150);

      for (const doc of candidateDocs) {
        if (
          doc.status === "publicado" &&
          !matchedDocsMap.has(doc._id) &&
          matchesDocumentMetadata(doc, normalizedQuery)
        ) {
          matchedDocsMap.set(doc._id, toPublicDocumentSummary(doc, portraitMap));
        }
      }

      // 3. Búsqueda en encabezados y cuerpo de secciones indexables
      const [headingHits, bodyHits] = await Promise.all([
        ctx.db
          .query("documentSections")
          .withSearchIndex("search_heading", (q) => q.search("heading", trimmed))
          .take(60),
        ctx.db
          .query("documentSections")
          .withSearchIndex("search_body", (q) => q.search("body", trimmed))
          .take(80),
      ]);

      const docCache = new Map<
        Id<"documents">,
        Awaited<ReturnType<typeof ctx.db.get<"documents">>>
      >();
      const versionCache = new Map<
        Id<"documentVersions">,
        Awaited<ReturnType<typeof ctx.db.get<"documentVersions">>>
      >();
      const seenSections = new Set<string>();

      for (const section of [...headingHits, ...bodyHits]) {
        if (seenSections.has(section._id)) continue;
        seenSections.add(section._id);

        let doc = docCache.get(section.documentId);
        if (doc === undefined) {
          doc = await ctx.db.get(section.documentId);
          docCache.set(section.documentId, doc);
        }
        if (!doc || doc.status !== "publicado") continue;
        if (args.categorySlug && doc.categorySlug !== args.categorySlug) continue;

        let version = versionCache.get(section.versionId);
        if (version === undefined) {
          version = await ctx.db.get(section.versionId);
          versionCache.set(section.versionId, version);
        }
        if (!isSectionPubliclyVisible(doc, version ?? null) || !version) continue;

        // Priorizar la versión vigente cuando exista
        if (doc.currentVersionId && version._id !== doc.currentVersionId) {
          continue;
        }

        const docSummary = toPublicDocumentSummary(doc, portraitMap);
        if (!matchedDocsMap.has(doc._id)) {
          matchedDocsMap.set(doc._id, docSummary);
        }

        const snippet = buildContextSnippet(section.body, trimmed, 210);
        sectionHits.push({
          document: docSummary,
          versionId: version._id,
          versionLabel: version.versionLabel,
          sectionId: section._id,
          sectionHeading: section.heading,
          pageReference: section.pageReference,
          hierarchyLevel: section.hierarchyLevel,
          snippet,
        });
      }
    }

    const newsMap = new Map<
      string,
      {
        _id: string;
        title: string;
        summary: string;
        body: string;
        publishedDate: string;
        sourceLabel?: string;
        categorySlug?: string;
        relatedDocumentId?: string;
      }
    >();

    if (scope === "all" || scope === "news") {
      const [newsByTitle, newsBySummary] = await Promise.all([
        ctx.db
          .query("news")
          .withSearchIndex("search_news_title", (q) => {
            const filtered = q.search("title", trimmed).eq("status", "publicado");
            return args.categorySlug
              ? filtered.eq("categorySlug", args.categorySlug)
              : filtered;
          })
          .take(30),
        ctx.db
          .query("news")
          .withSearchIndex("search_news_summary", (q) => {
            const filtered = q.search("summary", trimmed).eq("status", "publicado");
            return args.categorySlug
              ? filtered.eq("categorySlug", args.categorySlug)
              : filtered;
          })
          .take(30),
      ]);

      for (const item of [...newsByTitle, ...newsBySummary]) {
        if (item.status === "publicado" && !newsMap.has(item._id)) {
          newsMap.set(item._id, {
            _id: item._id,
            title: item.title,
            summary: item.summary,
            body: item.body,
            publishedDate: item.publishedDate,
            sourceLabel: item.sourceName,
            categorySlug: item.categorySlug,
            relatedDocumentId: item.relatedDocumentId,
          });
        }
      }
    }

    const allDocuments = Array.from(matchedDocsMap.values());
    const allNews = Array.from(newsMap.values());

    const documentsPage = allDocuments.slice(offset, offset + boundedLimit);
    const sectionHitsPage = sectionHits.slice(offset, offset + boundedLimit);
    const newsPage = allNews.slice(offset, offset + boundedLimit);

    const maxTotal = Math.max(allDocuments.length, sectionHits.length, allNews.length);
    const nextOffset = offset + boundedLimit;
    const hasMore = nextOffset < maxTotal;

    return {
      documents: documentsPage,
      sectionHits: sectionHitsPage,
      news: newsPage,
      nextCursor: hasMore ? encodeOffsetCursor(nextOffset) : null,
      hasMore,
      totalDocuments: allDocuments.length,
      totalSectionHits: sectionHits.length,
      totalNews: allNews.length,
    };
  },
});

