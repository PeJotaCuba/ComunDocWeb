import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { categorySlugValidator } from "./schema";
import {
  computeNewsFacets,
  decodeOffsetCursor,
  encodeOffsetCursor,
  isSafePublicHttpsImageUrl,
  isValidHttpUrl,
  matchesNewsFilters,
  mergeUniqueIds,
} from "./lib/securityRules";

async function resolvePublicRelatedDocuments(ctx: QueryCtx, item: Doc<"news">) {
  const candidateIds = mergeUniqueIds<Id<"documents">>(
    item.relatedDocumentId,
    item.relatedDocumentIds,
  );
  const related = [];
  for (const docId of candidateIds) {
    const doc = await ctx.db.get(docId);
    if (!doc || doc.status !== "publicado") continue;
    related.push({
      _id: doc._id,
      title: doc.title,
      categorySlug: doc.categorySlug,
      currentVersionLabel: doc.currentVersionLabel,
      publishedDate: doc.publishedDate,
      documentType: doc.documentType,
      legislationStatus: doc.legislationStatus,
    });
  }
  return related;
}

async function resolvePublicNewsImageUrl(ctx: QueryCtx, item: Doc<"news">): Promise<string | undefined> {
  if (item.imageStorageId) {
    const storageUrl = await ctx.storage.getUrl(item.imageStorageId);
    if (storageUrl && isSafePublicHttpsImageUrl(storageUrl)) return storageUrl;
  }
  if (
    item.imageUrl &&
    item.imageUrl.trim().length > 0 &&
    isSafePublicHttpsImageUrl(item.imageUrl)
  ) {
    return item.imageUrl.trim();
  }
  return undefined;
}

async function resolvePublicNewsThumbnailUrl(
  ctx: QueryCtx,
  item: Doc<"news">,
): Promise<string | undefined> {
  if (item.thumbnailStorageId) {
    const storageUrl = await ctx.storage.getUrl(item.thumbnailStorageId);
    if (storageUrl && isSafePublicHttpsImageUrl(storageUrl)) return storageUrl;
  }
  if (
    item.thumbnailUrl &&
    item.thumbnailUrl.trim().length > 0 &&
    isSafePublicHttpsImageUrl(item.thumbnailUrl)
  ) {
    return item.thumbnailUrl.trim();
  }
  return undefined;
}

async function toPublicNewsDto(ctx: QueryCtx, item: Doc<"news">) {
  const relatedDocuments = await resolvePublicRelatedDocuments(ctx, item);
  const resolvedImageUrl = await resolvePublicNewsImageUrl(ctx, item);
  const resolvedThumbnailUrl = resolvedImageUrl
    ? await resolvePublicNewsThumbnailUrl(ctx, item)
    : undefined;
  const safeSourceUrl =
    item.sourceUrl && item.sourceUrl.trim().length > 0 && isValidHttpUrl(item.sourceUrl)
      ? item.sourceUrl.trim()
      : undefined;

  return {
    _id: item._id,
    title: item.title,
    summary: item.summary,
    body: item.body,
    publishedDate: item.publishedDate,
    sourceLabel: item.sourceName,
    sourceUrl: safeSourceUrl,
    categorySlug: item.categorySlug,
    imageUrl: resolvedImageUrl,
    thumbnailUrl: resolvedThumbnailUrl,
    imageAlt: resolvedImageUrl ? item.imageAlt : undefined,
    imageCredit: resolvedImageUrl ? item.imageCredit : undefined,
    revision: item.revision,
    relatedDocumentId: relatedDocuments[0]?._id,
    relatedDocumentIds: relatedDocuments.map((d) => d._id),
    relatedDocuments,
  };
}

/**
 * Listado público de noticias en estado publicado.
 */
export const listPublished = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const boundedLimit = Math.min(Math.max(args.limit ?? 20, 1), 50);
    const items = await ctx.db
      .query("news")
      .withIndex("by_status_published", (q) => q.eq("status", "publicado"))
      .order("desc")
      .take(boundedLimit);

    return Promise.all(items.map((item) => toPublicNewsDto(ctx, item)));
  },
});

/**
 * Listado público paginado y filtrado de noticias publicadas (Fase 4).
 * Nunca expone borradores, archivadas ni vínculos a documentos no publicados.
 */
export const listPublishedPaged = query({
  args: {
    categorySlug: v.optional(categorySlugValidator),
    year: v.optional(v.string()),
    hasRelatedDocument: v.optional(v.boolean()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const boundedLimit = Math.min(Math.max(args.limit ?? 15, 1), 50);
    const offset = decodeOffsetCursor(args.cursor);

    const published = await ctx.db
      .query("news")
      .withIndex("by_status_published", (q) => q.eq("status", "publicado"))
      .order("desc")
      .collect();

    const projected = await Promise.all(published.map((item) => toPublicNewsDto(ctx, item)));
    const filtered = projected.filter((dto, index) =>
      matchesNewsFilters(
        {
          status: published[index]!.status,
          categorySlug: dto.categorySlug,
          publishedDate: dto.publishedDate,
          hasPublishedRelatedDocument: dto.relatedDocuments.length > 0,
        },
        {
          categorySlug: args.categorySlug,
          year: args.year,
          hasRelatedDocument: args.hasRelatedDocument,
        },
      ),
    );

    const page = filtered.slice(offset, offset + boundedLimit);
    const nextOffset = offset + page.length;
    const hasMore = nextOffset < filtered.length;

    return {
      items: page,
      nextCursor: hasMore ? encodeOffsetCursor(nextOffset) : null,
      hasMore,
      totalCount: filtered.length,
    };
  },
});

/**
 * Facetas públicas de Actualidad calculadas estrictamente sobre notas publicadas.
 */
export const getNewsFacets = query({
  args: {},
  handler: async (ctx) => {
    const published = await ctx.db
      .query("news")
      .withIndex("by_status_published", (q) => q.eq("status", "publicado"))
      .collect();

    const filterable = await Promise.all(
      published.map(async (item) => {
        const related = await resolvePublicRelatedDocuments(ctx, item);
        return {
          status: item.status,
          categorySlug: item.categorySlug,
          publishedDate: item.publishedDate,
          hasPublishedRelatedDocument: related.length > 0,
        };
      }),
    );

    return computeNewsFacets(filterable);
  },
});

/**
 * Detalle público de una nota publicada; devuelve null si es borrador o archivada.
 */
export const getById = query({
  args: { newsId: v.id("news") },
  handler: async (ctx, args) => {
    const item = await ctx.db.get(args.newsId);
    if (!item || item.status !== "publicado") {
      return null;
    }

    return toPublicNewsDto(ctx, item);
  },
});
