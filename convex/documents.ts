import { v } from "convex/values";
import type { QueryCtx } from "./_generated/server";
import { query } from "./_generated/server";
import { categorySlugValidator, legislationStatusValidator } from "./schema";
import {
  AUTHOR_SPEAKER_IDS,
  CANONICAL_AUTHOR_SPEAKERS,
  MAX_SYNC_BATCH_IDS,
  buildSyncManifestEntry,
  canPublicAccessSourceFile,
  computeCategoryFacets,
  decodeOffsetCursor,
  encodeOffsetCursor,
  isSafePublicHttpsImageUrl,
  matchesDocumentFilters,
  resolveCanonicalSpeakerId,
  sanitizeSyncBatchIds,
  type AuthorSpeakerId,
  type LegislationStatus,
} from "./lib/securityRules";

function resolveSafeAuthorImageUrl(rawUrl: string | undefined): string | undefined {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return undefined;
  return isSafePublicHttpsImageUrl(trimmed) ? trimmed : undefined;
}

export interface ResolvedCanonicalPortrait {
  speakerId: AuthorSpeakerId;
  imageUrl?: string;
  thumbnailUrl?: string;
  revision: number;
  updatedAt: number;
}

export type CanonicalPortraitMap = Map<AuthorSpeakerId, ResolvedCanonicalPortrait>;

/**
 * Carga el mapa de retratos canónicos autorizados para los tres oradores de Discursos.
 * Incluye entradas retiradas (`imageUrl: undefined`) para impedir que un documento legado
 * resucite un retrato que el administrador ya eliminó.
 */
export async function loadCanonicalPortraitMap(
  ctx: QueryCtx,
): Promise<CanonicalPortraitMap> {
  const rows = await ctx.db.query("authorPortraits").collect();
  const map: CanonicalPortraitMap = new Map();

  for (const row of rows) {
    let resolvedUrl: string | undefined;
    if (row.imageStorageId) {
      const storageUrl = await ctx.storage.getUrl(row.imageStorageId);
      resolvedUrl = resolveSafeAuthorImageUrl(storageUrl ?? undefined);
    }
    if (!resolvedUrl) {
      resolvedUrl = resolveSafeAuthorImageUrl(row.imageUrl);
    }

    let resolvedThumbnailUrl: string | undefined;
    if (resolvedUrl) {
      if (row.thumbnailStorageId) {
        const thumbStorageUrl = await ctx.storage.getUrl(row.thumbnailStorageId);
        resolvedThumbnailUrl = resolveSafeAuthorImageUrl(thumbStorageUrl ?? undefined);
      }
      if (!resolvedThumbnailUrl) {
        resolvedThumbnailUrl = resolveSafeAuthorImageUrl(row.thumbnailUrl);
      }
    }

    map.set(row.speakerId, {
      speakerId: row.speakerId,
      imageUrl: resolvedUrl,
      thumbnailUrl: resolvedThumbnailUrl,
      revision: row.revision,
      updatedAt: row.updatedAt,
    });
  }

  return map;
}

export function resolveDocumentPortraitProjection(
  author: string | undefined,
  portraitMap?: CanonicalPortraitMap,
  options?: {
    categorySlug?: string;
    tags?: string[];
    legacyAuthorImageUrl?: string;
  },
) {
  const speakerId = resolveCanonicalSpeakerId(author, options?.tags);
  const legacySafeUrl = resolveSafeAuthorImageUrl(options?.legacyAuthorImageUrl);

  if (!speakerId) {
    return {
      authorSpeakerId: undefined,
      authorImageUrl: legacySafeUrl,
      authorThumbnailUrl: undefined,
      authorImageRevision: undefined,
      authorPortraitRevision: undefined,
      authorPortraitUpdatedAt: undefined,
    };
  }

  const hasAuthoritativeEntry = Boolean(portraitMap && portraitMap.has(speakerId));
  const entry = portraitMap?.get(speakerId);
  const effectiveImageUrl = hasAuthoritativeEntry
    ? entry?.imageUrl
    : legacySafeUrl;
  const effectiveThumbnailUrl = effectiveImageUrl
    ? entry?.thumbnailUrl
    : undefined;
  const effectiveRevision = entry?.revision ?? 0;

  return {
    authorSpeakerId: speakerId,
    authorImageUrl: effectiveImageUrl,
    authorThumbnailUrl: effectiveThumbnailUrl,
    authorImageRevision: entry ? entry.revision : undefined,
    authorPortraitRevision: effectiveRevision,
    authorPortraitUpdatedAt: entry?.updatedAt ?? null,
  };
}

export function toPublicDocumentSummary(
  doc: {
    _id: string;
    categorySlug: string;
    title: string;
    subtitle?: string;
    summary?: string;
    author?: string;
    authorImageUrl?: string;
    topic?: string;
    documentCode?: string;
    documentType?: string;
    congressOrPlenum?: string;
    legislationStatus?: LegislationStatus;
    sourceName?: string;
    sourceUrl?: string;
    sourceFileStorageId?: string;
    publishedDate?: string;
    updatedAt: number;
    revision?: number;
    currentVersionId?: string;
    currentVersionLabel: string;
    versionCount: number;
    readingMinutes?: number;
    tags: string[];
  },
  portraitMap?: CanonicalPortraitMap,
) {
  const portrait = resolveDocumentPortraitProjection(doc.author, portraitMap, {
    categorySlug: doc.categorySlug,
    tags: doc.tags,
    legacyAuthorImageUrl: doc.authorImageUrl,
  });
  return {
    _id: doc._id,
    categorySlug: doc.categorySlug,
    title: doc.title,
    subtitle: doc.subtitle,
    summary: doc.summary,
    author: doc.author,
    authorSpeakerId: portrait.authorSpeakerId,
    authorImageUrl: portrait.authorImageUrl,
    authorThumbnailUrl: portrait.authorThumbnailUrl,
    authorImageRevision: portrait.authorImageRevision,
    authorPortraitRevision: portrait.authorPortraitRevision,
    authorPortraitUpdatedAt: portrait.authorPortraitUpdatedAt,
    topic: doc.topic,
    documentCode: doc.documentCode,
    documentType: doc.documentType,
    congressOrPlenum: doc.congressOrPlenum,
    legislationStatus: doc.legislationStatus,
    sourceName: doc.sourceName,
    sourceUrl: doc.sourceUrl,
    hasOriginalFile: Boolean(doc.sourceFileStorageId),
    publishedDate: doc.publishedDate,
    updatedDate: new Date(doc.updatedAt).toISOString().slice(0, 10),
    updatedAt: doc.updatedAt,
    revision: doc.revision ?? 1,
    currentVersionId: doc.currentVersionId ?? null,
    currentVersionLabel: doc.currentVersionLabel,
    versionCount: doc.versionCount,
    readingMinutes: doc.readingMinutes,
    tags: doc.tags,
  };
}

/**
 * Listado público de retratos editoriales canónicos de los tres oradores de Discursos.
 * Expone únicamente URLs HTTPS públicas seguras (Storage o enlace HTTPS autorizado).
 * Si un retrato fue eliminado (`imageUrl === null`), también anula `thumbnailUrl`,
 * `imageAlt` e `imageCredit` para evitar resurrecciones en clientes offline.
 */
export const listAuthorPortraits = query({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("authorPortraits").collect();
    const byId = new Map(rows.map((row) => [row.speakerId, row] as const));

    return Promise.all(
      AUTHOR_SPEAKER_IDS.map(async (speakerId) => {
        const meta = CANONICAL_AUTHOR_SPEAKERS[speakerId];
        const record = byId.get(speakerId);

        let imageUrl: string | undefined;
        if (record?.imageStorageId) {
          const storageUrl = await ctx.storage.getUrl(record.imageStorageId);
          imageUrl = resolveSafeAuthorImageUrl(storageUrl ?? undefined);
        }
        if (!imageUrl) {
          imageUrl = resolveSafeAuthorImageUrl(record?.imageUrl);
        }

        let thumbnailUrl: string | undefined;
        if (imageUrl) {
          if (record?.thumbnailStorageId) {
            const thumbStorageUrl = await ctx.storage.getUrl(record.thumbnailStorageId);
            thumbnailUrl = resolveSafeAuthorImageUrl(thumbStorageUrl ?? undefined);
          }
          if (!thumbnailUrl) {
            thumbnailUrl = resolveSafeAuthorImageUrl(record?.thumbnailUrl);
          }
        }

        const displayName = record?.displayName ?? meta.displayName;
        return {
          speakerId,
          speakerKey: speakerId,
          displayName,
          canonicalName: displayName,
          imageUrl: imageUrl ?? null,
          thumbnailUrl: thumbnailUrl ?? null,
          imageAlt: imageUrl ? (record?.imageAlt ?? null) : null,
          imageCredit: imageUrl ? (record?.imageCredit ?? null) : null,
          revision: record?.revision ?? 0,
          updatedAt: record?.updatedAt ?? null,
        };
      }),
    );
  },
});

/**
 * Listado público de documentos publicados por categoría.
 */
export const listByCategory = query({
  args: { categorySlug: categorySlugValidator },
  handler: async (ctx, args) => {
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_category_status_order", (q) =>
        q.eq("categorySlug", args.categorySlug).eq("status", "publicado"),
      )
      .collect();

    const portraitMap =
      args.categorySlug === "discursos" ? await loadCanonicalPortraitMap(ctx) : undefined;

    return docs.map((doc) => toPublicDocumentSummary(doc, portraitMap));
  },
});

/**
 * Listado público paginado y filtrado de documentos publicados por categoría.
 * Todos los filtros son opcionales y nunca infieren estados de legislación.
 */
export const listByCategoryPaged = query({
  args: {
    categorySlug: categorySlugValidator,
    author: v.optional(v.string()),
    year: v.optional(v.string()),
    documentType: v.optional(v.string()),
    topic: v.optional(v.string()),
    congressOrPlenum: v.optional(v.string()),
    legislationStatus: v.optional(legislationStatusValidator),
    multiVersionOnly: v.optional(v.boolean()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const boundedLimit = Math.min(Math.max(args.limit ?? 20, 1), 50);
    const offset = decodeOffsetCursor(args.cursor);

    const docs = await ctx.db
      .query("documents")
      .withIndex("by_category_status_order", (q) =>
        q.eq("categorySlug", args.categorySlug).eq("status", "publicado"),
      )
      .collect();

    const portraitMap =
      args.categorySlug === "discursos" ? await loadCanonicalPortraitMap(ctx) : undefined;

    const filtered = docs
      .filter((doc) =>
        matchesDocumentFilters(doc, {
          author: args.author,
          year: args.year,
          documentType: args.documentType,
          topic: args.topic,
          congressOrPlenum: args.congressOrPlenum,
          legislationStatus: args.legislationStatus,
          multiVersionOnly: args.multiVersionOnly,
        }),
      )
      .sort((a, b) => a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt);

    const page = filtered.slice(offset, offset + boundedLimit);
    const nextOffset = offset + page.length;
    const hasMore = nextOffset < filtered.length;

    return {
      items: page.map((doc) => toPublicDocumentSummary(doc, portraitMap)),
      nextCursor: hasMore ? encodeOffsetCursor(nextOffset) : null,
      hasMore,
      totalCount: filtered.length,
    };
  },
});

/**
 * Facetas públicas de filtrado calculadas estrictamente sobre documentos publicados.
 */
export const getCategoryFacets = query({
  args: { categorySlug: categorySlugValidator },
  handler: async (ctx, args) => {
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_category_status_order", (q) =>
        q.eq("categorySlug", args.categorySlug).eq("status", "publicado"),
      )
      .collect();

    return computeCategoryFacets(docs);
  },
});

/**
 * Listado público de documentos publicados más recientes.
 */
export const listRecent = query({
  args: { limit: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const boundedLimit = Math.min(Math.max(args.limit ?? 6, 1), 30);
    const docs = await ctx.db
      .query("documents")
      .withIndex("by_status_updated", (q) => q.eq("status", "publicado"))
      .order("desc")
      .take(boundedLimit);

    const hasSpeechDoc = docs.some((doc) => doc.categorySlug === "discursos");
    const portraitMap = hasSpeechDoc ? await loadCanonicalPortraitMap(ctx) : undefined;

    return docs.map((doc) => toPublicDocumentSummary(doc, portraitMap));
  },
});

/**
 * Detalle público de un documento publicado, sus versiones publicadas y secciones.
 * Devuelve null si el documento no existe o no está publicado.
 */
export const getDetail = query({
  args: {
    documentId: v.id("documents"),
    versionId: v.optional(v.id("documentVersions")),
  },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (!doc || doc.status !== "publicado") {
      return null;
    }

    const publishedVersions = await ctx.db
      .query("documentVersions")
      .withIndex("by_document_status", (q) =>
        q.eq("documentId", doc._id).eq("status", "publicado"),
      )
      .collect();
    const portraitMap =
      doc.categorySlug === "discursos" ? await loadCanonicalPortraitMap(ctx) : undefined;

    const orderedVersions = publishedVersions.sort((a, b) =>
      b.effectiveDate.localeCompare(a.effectiveDate),
    );

    const activeVersion =
      (args.versionId ? orderedVersions.find((ver) => ver._id === args.versionId) : undefined) ??
      orderedVersions.find((ver) => ver.isCurrent) ??
      orderedVersions[0] ??
      null;

    const sections = activeVersion
      ? await ctx.db
          .query("documentSections")
          .withIndex("by_document_version_order", (q) =>
            q.eq("documentId", doc._id).eq("versionId", activeVersion._id),
          )
          .collect()
      : [];

    const publishedRelatedDocuments = [];
    if (doc.relatedDocumentIds && doc.relatedDocumentIds.length > 0) {
      for (const relId of doc.relatedDocumentIds) {
        if (relId === doc._id) continue;
        const relDoc = await ctx.db.get(relId);
        if (!relDoc || relDoc.status !== "publicado") continue;
        publishedRelatedDocuments.push({
          _id: relDoc._id,
          title: relDoc.title,
          categorySlug: relDoc.categorySlug,
          currentVersionLabel: relDoc.currentVersionLabel,
          publishedDate: relDoc.publishedDate,
          documentType: relDoc.documentType,
          legislationStatus: relDoc.legislationStatus,
        });
      }
    }

    return {
      document: {
        ...toPublicDocumentSummary(doc, portraitMap),
        relatedDocuments: publishedRelatedDocuments,
      },
      sections: sections
        .sort((a, b) => a.orderIndex - b.orderIndex)
        .map((s) => ({
          _id: s._id,
          documentId: s.documentId,
          orderIndex: s.orderIndex,
          heading: s.heading,
          body: s.body,
          pageReference: s.pageReference,
          hierarchyLevel: s.hierarchyLevel,
          parentSectionId: s.parentSectionId,
        })),
      versions: orderedVersions.map((ver) => ({
        _id: ver._id,
        documentId: ver.documentId,
        versionLabel: ver.versionLabel,
        effectiveDate: ver.effectiveDate,
        changeNote: ver.changeNote,
        isCurrent: ver.isCurrent,
      })),
    };
  },
});

/**
 * Entrega una URL temporal de descarga del archivo original únicamente si el
 * documento está en estado "publicado". Nunca expone borradores ni archivados.
 */
export const getPublishedSourceFileUrl = query({
  args: { documentId: v.id("documents") },
  handler: async (ctx, args) => {
    const doc = await ctx.db.get(args.documentId);
    if (!canPublicAccessSourceFile(doc) || !doc?.sourceFileStorageId) {
      return null;
    }
    const url = await ctx.storage.getUrl(doc.sourceFileStorageId);
    if (!url) return null;
    return {
      url,
      fileName: doc.sourceFileName ?? null,
      mimeType: doc.sourceMimeType ?? null,
    };
  },
});

/**
 * Consulta ligera de sincronización incremental por lote de IDs.
 * Devuelve únicamente estado de vigencia pública, revisión, fecha de actualización,
 * versión actual y retrato canónico del orador; jamás filtra borradores o archivados.
 */
export const getSyncManifestBatch = query({
  args: {
    documentIds: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const uniqueIds = sanitizeSyncBatchIds(args.documentIds, MAX_SYNC_BATCH_IDS);
    const portraitMap = await loadCanonicalPortraitMap(ctx);
    const entries = [];
    for (const rawId of uniqueIds) {
      const normalizedId = ctx.db.normalizeId("documents", rawId);
      if (!normalizedId) {
        entries.push({
          ...buildSyncManifestEntry(rawId, null),
          authorImageUrl: null,
          authorThumbnailUrl: null,
          authorImageRevision: null,
          authorPortraitRevision: null,
        });
        continue;
      }
      const doc = await ctx.db.get(normalizedId);
      if (!doc || doc.status !== "publicado") {
        entries.push({
          ...buildSyncManifestEntry(rawId, null),
          authorImageUrl: null,
          authorThumbnailUrl: null,
          authorImageRevision: null,
          authorPortraitRevision: null,
        });
        continue;
      }
      const speakerId = resolveCanonicalSpeakerId(doc.author, doc.tags);
      const portrait = speakerId ? portraitMap.get(speakerId) : undefined;
      const effectiveRevision = (doc.revision ?? 1) + (portrait?.revision ?? 0);
      const effectiveUpdatedAt = Math.max(doc.updatedAt, portrait?.updatedAt ?? 0);
      entries.push({
        ...buildSyncManifestEntry(rawId, {
          _id: doc._id,
          status: doc.status,
          revision: effectiveRevision,
          updatedAt: effectiveUpdatedAt,
          currentVersionId: doc.currentVersionId,
          currentVersionLabel: doc.currentVersionLabel,
        }),
        authorImageUrl: portrait?.imageUrl ?? null,
        authorThumbnailUrl: portrait?.imageUrl ? (portrait.thumbnailUrl ?? null) : null,
        authorImageRevision: portrait?.revision ?? null,
        authorPortraitRevision: portrait?.revision ?? null,
      });
    }
    return {
      checkedAtMs: Date.now(),
      entries,
    };
  },
});

/**
 * Consulta paginada ligera de documentos publicados actualizados desde `sinceUpdatedAt`.
 * Incluye también cambios en retratos canónicos de oradores desde `sinceUpdatedAt`.
 */
export const listPublishedUpdatesPaged = query({
  args: {
    sinceUpdatedAt: v.optional(v.number()),
    cursor: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const boundedLimit = Math.min(Math.max(args.limit ?? 25, 1), 50);
    const offset = decodeOffsetCursor(args.cursor);
    const since = args.sinceUpdatedAt ?? 0;

    const portraitMap = await loadCanonicalPortraitMap(ctx);
    const updatedPortraitSpeakers = new Set<AuthorSpeakerId>();
    for (const [speakerId, portrait] of portraitMap.entries()) {
      if (since > 0 && portrait.updatedAt > since) {
        updatedPortraitSpeakers.add(speakerId);
      }
    }

    const docs =
      since > 0 && updatedPortraitSpeakers.size === 0
        ? await ctx.db
            .query("documents")
            .withIndex("by_status_updated", (q) =>
              q.eq("status", "publicado").gt("updatedAt", since),
            )
            .order("desc")
            .collect()
        : await ctx.db
            .query("documents")
            .withIndex("by_status_updated", (q) => q.eq("status", "publicado"))
            .order("desc")
            .collect();

    const projected = docs
      .map((doc) => {
        const speakerId = resolveCanonicalSpeakerId(doc.author, doc.tags);
        const portrait = speakerId ? portraitMap.get(speakerId) : undefined;
        const effectiveUpdatedAt = Math.max(doc.updatedAt, portrait?.updatedAt ?? 0);
        const effectiveRevision = (doc.revision ?? 1) + (portrait?.revision ?? 0);
        return {
          documentId: doc._id,
          categorySlug: doc.categorySlug,
          revision: effectiveRevision,
          updatedAt: effectiveUpdatedAt,
          currentVersionId: doc.currentVersionId ?? null,
          currentVersionLabel: doc.currentVersionLabel,
          authorImageUrl: portrait?.imageUrl ?? null,
          authorThumbnailUrl: portrait?.imageUrl ? (portrait.thumbnailUrl ?? null) : null,
          authorImageRevision: portrait?.revision ?? null,
          authorPortraitRevision: portrait?.revision ?? null,
        };
      })
      .filter((item) => (since > 0 ? item.updatedAt > since : true))
      .sort((a, b) => b.updatedAt - a.updatedAt);

    const page = projected.slice(offset, offset + boundedLimit);
    const nextOffset = offset + page.length;
    const hasMore = nextOffset < projected.length;

    return {
      checkedAtMs: Date.now(),
      items: page,
      nextCursor: hasMore ? encodeOffsetCursor(nextOffset) : null,
      hasMore,
      totalCount: projected.length,
    };
  },
});
