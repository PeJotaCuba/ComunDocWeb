import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import {
  authorSpeakerIdValidator,
  categorySlugValidator,
  contentStatusValidator,
  extractionMethodValidator,
  legislationStatusValidator,
  reuseAuthorizationValidator,
  sectionHierarchyLevelValidator,
  verificationStatusValidator,
} from "./schema";
import {
  assertSafeOptionalHttpsUrl,
  assertSafeOptionalUrl,
  requireAdminSession,
  requirePrivilegedMutation,
} from "./lib/authGuard";
import {
  AUTHOR_SPEAKER_IDS,
  CANONICAL_AUTHOR_SPEAKERS,
  isSafePublicHttpsImageUrl,
  isValidSha256Hex,
  MAX_SECTIONS_PER_VERSION,
  mergeUniqueIds,
  resolveCanonicalSpeakerId,
  sanitizeTags,
  validateImageVariantUploadMetadata,
  validateNewsImageAuthorization,
  validateSectionSize,
  validateUploadMetadata,
} from "./lib/securityRules";

// ---------------------------------------------------------------------------
// Categorías y orden editorial (solo administrador autenticado con clave cambiada)
// ---------------------------------------------------------------------------

export const listCategories = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const all = await ctx.db.query("categories").collect();
    return all.sort((a, b) => a.sortOrder - b.sortOrder);
  },
});

export const upsertCategory = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    slug: categorySlugValidator,
    title: v.string(),
    description: v.string(),
    sortOrder: v.number(),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:upsertCategory",
      args,
    });
    const title = args.title.trim();
    const description = args.description.trim();
    if (!title || !description) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "El título y la descripción de la categoría son obligatorios.",
      });
    }

    const now = Date.now();
    const existing = await ctx.db
      .query("categories")
      .withIndex("by_slug", (q) => q.eq("slug", args.slug))
      .unique();

    if (existing) {
      await ctx.db.patch(existing._id, {
        title,
        description,
        sortOrder: args.sortOrder,
        status: args.status,
        revision: existing.revision + 1,
        updatedAt: now,
      });
      return { id: existing._id, revision: existing.revision + 1 };
    }

    const id = await ctx.db.insert("categories", {
      slug: args.slug,
      title,
      description,
      sortOrder: args.sortOrder,
      status: args.status,
      revision: 1,
      updatedAt: now,
    });
    return { id, revision: 1 };
  },
});

/**
 * Actualiza atómicamente el orden editorial de las categorías registradas.
 */
export const reorderCategories = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    orderedSlugs: v.array(categorySlugValidator),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:reorderCategories",
      args,
    });
    const now = Date.now();
    const seen = new Set<string>();
    let updated = 0;

    for (let i = 0; i < args.orderedSlugs.length; i += 1) {
      const slug = args.orderedSlugs[i]!;
      if (seen.has(slug)) continue;
      seen.add(slug);
      const existing = await ctx.db
        .query("categories")
        .withIndex("by_slug", (q) => q.eq("slug", slug))
        .unique();
      if (existing) {
        await ctx.db.patch(existing._id, {
          sortOrder: i + 1,
          revision: existing.revision + 1,
          updatedAt: now,
        });
        updated += 1;
      }
    }
    return { updated };
  },
});

// ---------------------------------------------------------------------------
// Detección de duplicados por huella SHA-256 e importación documental (Fase 2)
// ---------------------------------------------------------------------------

export const checkDuplicateFingerprint = query({
  args: {
    sessionToken: v.string(),
    contentSha256: v.optional(v.string()),
    sourceFileSha256: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);

    const fileHash = args.sourceFileSha256?.trim().toLowerCase();
    if (fileHash && isValidSha256Hex(fileHash)) {
      const matchByFile = await ctx.db
        .query("documents")
        .withIndex("by_source_file_sha256", (q) => q.eq("sourceFileSha256", fileHash))
        .first();
      if (matchByFile) {
        return {
          duplicate: true as const,
          matchType: "file" as const,
          documentId: matchByFile._id,
          title: matchByFile.title,
          currentVersionLabel: matchByFile.currentVersionLabel,
          status: matchByFile.status,
        };
      }
    }

    const contentHash = args.contentSha256?.trim().toLowerCase();
    if (contentHash && isValidSha256Hex(contentHash)) {
      const matchByContent = await ctx.db
        .query("documents")
        .withIndex("by_content_sha256", (q) => q.eq("contentSha256", contentHash))
        .first();
      if (matchByContent) {
        return {
          duplicate: true as const,
          matchType: "content" as const,
          documentId: matchByContent._id,
          title: matchByContent.title,
          currentVersionLabel: matchByContent.currentVersionLabel,
          status: matchByContent.status,
        };
      }
    }

    return { duplicate: false as const };
  },
});

const sectionInputValidator = v.object({
  orderIndex: v.number(),
  heading: v.string(),
  body: v.string(),
  pageReference: v.optional(v.string()),
  hierarchyLevel: v.optional(sectionHierarchyLevelValidator),
});

/**
 * Importación transaccional de un documento revisado con sus secciones segmentadas
 * y metadatos de fuente/archivo original. Previene duplicados accidentales por huella
 * SHA-256 salvo que el administrador indique explícitamente crear nueva versión.
 */
export const importDocumentWithSections = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    targetDocumentId: v.optional(v.id("documents")),
    allowNewVersionOnDuplicate: v.optional(v.boolean()),
    categorySlug: categorySlugValidator,
    title: v.string(),
    subtitle: v.optional(v.string()),
    summary: v.optional(v.string()),
    author: v.optional(v.string()),
    authorImageUrl: v.optional(v.string()),
    topic: v.optional(v.string()),
    documentCode: v.optional(v.string()),
    documentType: v.optional(v.string()),
    congressOrPlenum: v.optional(v.string()),
    legislationStatus: v.optional(legislationStatusValidator),
    externalKey: v.optional(v.string()),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    verificationStatus: v.optional(verificationStatusValidator),
    reuseAuthorization: v.optional(reuseAuthorizationValidator),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    sourceFileStorageId: v.optional(v.id("_storage")),
    sourceFileName: v.optional(v.string()),
    sourceMimeType: v.optional(v.string()),
    sourceFileSizeBytes: v.optional(v.number()),
    sourceFileSha256: v.optional(v.string()),
    contentSha256: v.optional(v.string()),
    extractionMethod: extractionMethodValidator,
    pageCount: v.optional(v.number()),
    publishedDate: v.optional(v.string()),
    versionLabel: v.string(),
    changeNote: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sortOrder: v.optional(v.number()),
    status: contentStatusValidator,
    sections: v.array(sectionInputValidator),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:importDocumentWithSections",
      args,
    });

    const title = args.title.trim();
    const versionLabel = args.versionLabel.trim() || "1.0";
    if (!title) {
      throw new ConvexError({ code: "INVALID_INPUT", message: "El título es obligatorio." });
    }
    assertSafeOptionalUrl(args.sourceUrl);
    assertSafeOptionalHttpsUrl(args.authorImageUrl);

    if (args.sections.length === 0) {
      throw new ConvexError({
        code: "EMPTY_SECTIONS",
        message: "El documento debe incluir al menos una sección de texto revisado.",
      });
    }
    if (args.sections.length > MAX_SECTIONS_PER_VERSION) {
      throw new ConvexError({
        code: "TOO_MANY_SECTIONS",
        message: `Supera el máximo seguro de ${MAX_SECTIONS_PER_VERSION} secciones por versión.`,
      });
    }

    for (const section of args.sections) {
      if (!section.heading.trim()) {
        throw new ConvexError({
          code: "INVALID_INPUT",
          message: "Cada sección requiere un encabezado.",
        });
      }
      const sizeCheck = validateSectionSize(section.body);
      if (!sizeCheck.ok) {
        throw new ConvexError({ code: sizeCheck.code, message: sizeCheck.message });
      }
    }

    if (args.sourceMimeType) {
      const fileCheck = validateUploadMetadata(args.sourceMimeType, args.sourceFileSizeBytes);
      if (!fileCheck.ok) {
        throw new ConvexError({ code: fileCheck.code, message: fileCheck.message });
      }
    }

    const normalizedFileHash = args.sourceFileSha256?.trim().toLowerCase();
    const normalizedContentHash = args.contentSha256?.trim().toLowerCase();

    if (normalizedFileHash && !isValidSha256Hex(normalizedFileHash)) {
      throw new ConvexError({ code: "INVALID_HASH", message: "Huella SHA-256 de archivo inválida." });
    }
    if (normalizedContentHash && !isValidSha256Hex(normalizedContentHash)) {
      throw new ConvexError({ code: "INVALID_HASH", message: "Huella SHA-256 de texto inválida." });
    }

    // Antiduplicado por huella cuando no es una nueva versión explícita
    if (!args.targetDocumentId && !args.allowNewVersionOnDuplicate) {
      if (normalizedFileHash) {
        const dupFile = await ctx.db
          .query("documents")
          .withIndex("by_source_file_sha256", (q) => q.eq("sourceFileSha256", normalizedFileHash))
          .first();
        if (dupFile) {
          throw new ConvexError({
            code: "DUPLICATE_FILE_HASH",
            message: `Ya existe un documento con este archivo original: ${dupFile.title}.`,
          });
        }
      }
      if (normalizedContentHash) {
        const dupContent = await ctx.db
          .query("documents")
          .withIndex("by_content_sha256", (q) => q.eq("contentSha256", normalizedContentHash))
          .first();
        if (dupContent) {
          throw new ConvexError({
            code: "DUPLICATE_CONTENT_HASH",
            message: `Ya existe un documento con el mismo contenido: ${dupContent.title}.`,
          });
        }
      }
    }

    const now = Date.now();
    const effectiveDate = args.publishedDate?.trim() || new Date(now).toISOString().slice(0, 10);
    const totalWords = args.sections.reduce(
      (sum, s) => sum + s.body.trim().split(/\s+/).filter(Boolean).length,
      0,
    );
    const readingMinutes = Math.max(1, Math.round(totalWords / 200));

    let documentId = args.targetDocumentId;

    if (documentId) {
      const existingDoc = await ctx.db.get(documentId);
      if (!existingDoc) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Documento destino no encontrado." });
      }
      const prevVersions = await ctx.db
        .query("documentVersions")
        .withIndex("by_document", (q) => q.eq("documentId", documentId!))
        .collect();
      for (const ver of prevVersions) {
        if (ver.isCurrent) {
          await ctx.db.patch(ver._id, { isCurrent: false, updatedAt: now });
        }
      }

      const versionId = await ctx.db.insert("documentVersions", {
        documentId,
        versionLabel,
        effectiveDate,
        changeNote: args.changeNote?.trim() || "Nueva versión importada",
        sourceReference: args.sourceReference?.trim() || undefined,
        sourceFileStorageId: args.sourceFileStorageId,
        sourceFileName: args.sourceFileName?.trim().slice(0, 160) || undefined,
        sourceMimeType: args.sourceMimeType?.trim().toLowerCase() || undefined,
        sourceFileSizeBytes: args.sourceFileSizeBytes,
        sourceFileSha256: normalizedFileHash,
        contentSha256: normalizedContentHash,
        extractionMethod: args.extractionMethod,
        sectionCount: args.sections.length,
        isCurrent: true,
        status: args.status,
        revision: 1,
        createdAt: now,
        updatedAt: now,
      });

      for (const sec of args.sections) {
        await ctx.db.insert("documentSections", {
          documentId,
          versionId,
          orderIndex: sec.orderIndex,
          heading: sec.heading.trim(),
          body: sec.body,
          pageReference: sec.pageReference?.trim() || undefined,
          hierarchyLevel: sec.hierarchyLevel ?? "section",
          revision: 1,
          updatedAt: now,
        });
      }

      await ctx.db.patch(documentId, {
        title,
        subtitle: args.subtitle?.trim() || existingDoc.subtitle,
        summary: args.summary?.trim() || existingDoc.summary,
        author: args.author?.trim() || existingDoc.author,
        authorImageUrl: args.authorImageUrl?.trim() || existingDoc.authorImageUrl,
        topic: args.topic?.trim() || existingDoc.topic,
        documentType: args.documentType?.trim() || existingDoc.documentType,
        congressOrPlenum: args.congressOrPlenum?.trim() || existingDoc.congressOrPlenum,
        legislationStatus: args.legislationStatus ?? existingDoc.legislationStatus,
        externalKey: args.externalKey?.trim() || existingDoc.externalKey,
        relatedDocumentIds: args.relatedDocumentIds
          ? mergeUniqueIds(undefined, args.relatedDocumentIds)
          : existingDoc.relatedDocumentIds,
        verificationStatus: args.verificationStatus ?? existingDoc.verificationStatus,
        reuseAuthorization: args.reuseAuthorization ?? existingDoc.reuseAuthorization,
        sourceName: args.sourceName?.trim() || existingDoc.sourceName,
        sourceUrl: args.sourceUrl?.trim() || existingDoc.sourceUrl,
        sourceReference: args.sourceReference?.trim() || existingDoc.sourceReference,
        sourceFileStorageId: args.sourceFileStorageId ?? existingDoc.sourceFileStorageId,
        sourceFileName: args.sourceFileName?.trim().slice(0, 160) || existingDoc.sourceFileName,
        sourceMimeType: args.sourceMimeType?.trim().toLowerCase() || existingDoc.sourceMimeType,
        sourceFileSizeBytes: args.sourceFileSizeBytes ?? existingDoc.sourceFileSizeBytes,
        sourceFileSha256: normalizedFileHash ?? existingDoc.sourceFileSha256,
        contentSha256: normalizedContentHash ?? existingDoc.contentSha256,
        extractionMethod: args.extractionMethod,
        pageCount: args.pageCount ?? existingDoc.pageCount,
        currentVersionLabel: versionLabel,
        currentVersionId: versionId,
        versionCount: existingDoc.versionCount + 1,
        readingMinutes,
        tags: args.tags ? sanitizeTags(args.tags) : existingDoc.tags,
        status: args.status,
        revision: existingDoc.revision + 1,
        updatedAt: now,
      });

      return { documentId, versionId, sectionCount: args.sections.length, isNewVersion: true };
    }

    documentId = await ctx.db.insert("documents", {
      categorySlug: args.categorySlug,
      title,
      subtitle: args.subtitle?.trim() || undefined,
      summary: args.summary?.trim() || undefined,
      author: args.author?.trim() || undefined,
      authorImageUrl: args.authorImageUrl?.trim() || undefined,
      topic: args.topic?.trim() || undefined,
      documentCode: args.documentCode?.trim() || undefined,
      documentType: args.documentType?.trim() || undefined,
      congressOrPlenum: args.congressOrPlenum?.trim() || undefined,
      legislationStatus: args.legislationStatus,
      externalKey: args.externalKey?.trim() || undefined,
      relatedDocumentIds: args.relatedDocumentIds
        ? mergeUniqueIds(undefined, args.relatedDocumentIds)
        : undefined,
      verificationStatus: args.verificationStatus,
      reuseAuthorization: args.reuseAuthorization,
      sourceName: args.sourceName?.trim() || undefined,
      sourceUrl: args.sourceUrl?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      sourceFileStorageId: args.sourceFileStorageId,
      sourceFileName: args.sourceFileName?.trim().slice(0, 160) || undefined,
      sourceMimeType: args.sourceMimeType?.trim().toLowerCase() || undefined,
      sourceFileSizeBytes: args.sourceFileSizeBytes,
      sourceFileSha256: normalizedFileHash,
      contentSha256: normalizedContentHash,
      extractionMethod: args.extractionMethod,
      pageCount: args.pageCount,
      publishedDate: effectiveDate,
      currentVersionLabel: versionLabel,
      versionCount: 1,
      readingMinutes,
      tags: sanitizeTags(args.tags ?? []),
      sortOrder: args.sortOrder ?? 0,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    const versionId = await ctx.db.insert("documentVersions", {
      documentId,
      versionLabel,
      effectiveDate,
      changeNote: args.changeNote?.trim() || "Importación inicial",
      sourceReference: args.sourceReference?.trim() || undefined,
      sourceFileStorageId: args.sourceFileStorageId,
      sourceFileName: args.sourceFileName?.trim().slice(0, 160) || undefined,
      sourceMimeType: args.sourceMimeType?.trim().toLowerCase() || undefined,
      sourceFileSizeBytes: args.sourceFileSizeBytes,
      sourceFileSha256: normalizedFileHash,
      contentSha256: normalizedContentHash,
      extractionMethod: args.extractionMethod,
      sectionCount: args.sections.length,
      isCurrent: true,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    for (const sec of args.sections) {
      await ctx.db.insert("documentSections", {
        documentId,
        versionId,
        orderIndex: sec.orderIndex,
        heading: sec.heading.trim(),
        body: sec.body,
        pageReference: sec.pageReference?.trim() || undefined,
        hierarchyLevel: sec.hierarchyLevel ?? "section",
        revision: 1,
        updatedAt: now,
      });
    }

    await ctx.db.patch(documentId, { currentVersionId: versionId });
    return { documentId, versionId, sectionCount: args.sections.length, isNewVersion: false };
  },
});

// ---------------------------------------------------------------------------
// Documentos, versiones y secciones
// ---------------------------------------------------------------------------

export const listDocuments = query({
  args: {
    sessionToken: v.string(),
    statusFilter: v.optional(contentStatusValidator),
    categorySlug: v.optional(categorySlugValidator),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const docs = args.categorySlug
      ? await ctx.db
          .query("documents")
          .withIndex("by_category_status_order", (q) =>
            args.statusFilter
              ? q.eq("categorySlug", args.categorySlug!).eq("status", args.statusFilter)
              : q.eq("categorySlug", args.categorySlug!),
          )
          .collect()
      : args.statusFilter
        ? await ctx.db
            .query("documents")
            .withIndex("by_status_updated", (q) => q.eq("status", args.statusFilter!))
            .collect()
        : await ctx.db.query("documents").collect();

    return docs.sort((a, b) => a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt);
  },
});

export const createDocument = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    categorySlug: categorySlugValidator,
    title: v.string(),
    subtitle: v.optional(v.string()),
    summary: v.optional(v.string()),
    author: v.optional(v.string()),
    authorImageUrl: v.optional(v.string()),
    topic: v.optional(v.string()),
    documentCode: v.optional(v.string()),
    documentType: v.optional(v.string()),
    congressOrPlenum: v.optional(v.string()),
    legislationStatus: v.optional(legislationStatusValidator),
    externalKey: v.optional(v.string()),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    verificationStatus: v.optional(verificationStatusValidator),
    reuseAuthorization: v.optional(reuseAuthorizationValidator),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    publishedDate: v.optional(v.string()),
    initialVersionLabel: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sortOrder: v.optional(v.number()),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:createDocument",
      args,
    });
    const title = args.title.trim();
    if (!title) {
      throw new ConvexError({ code: "INVALID_INPUT", message: "El título es obligatorio." });
    }
    assertSafeOptionalUrl(args.sourceUrl);
    assertSafeOptionalHttpsUrl(args.authorImageUrl);

    const now = Date.now();
    const versionLabel = args.initialVersionLabel?.trim() || "1.0";
    const documentId = await ctx.db.insert("documents", {
      categorySlug: args.categorySlug,
      title,
      subtitle: args.subtitle?.trim() || undefined,
      summary: args.summary?.trim() || undefined,
      author: args.author?.trim() || undefined,
      authorImageUrl: args.authorImageUrl?.trim() || undefined,
      topic: args.topic?.trim() || undefined,
      documentCode: args.documentCode?.trim() || undefined,
      documentType: args.documentType?.trim() || undefined,
      congressOrPlenum: args.congressOrPlenum?.trim() || undefined,
      legislationStatus: args.legislationStatus,
      externalKey: args.externalKey?.trim() || undefined,
      relatedDocumentIds: args.relatedDocumentIds
        ? mergeUniqueIds(undefined, args.relatedDocumentIds)
        : undefined,
      verificationStatus: args.verificationStatus,
      reuseAuthorization: args.reuseAuthorization,
      sourceName: args.sourceName?.trim() || undefined,
      sourceUrl: args.sourceUrl?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      publishedDate: args.publishedDate?.trim() || undefined,
      currentVersionLabel: versionLabel,
      versionCount: 1,
      tags: sanitizeTags(args.tags ?? []),
      sortOrder: args.sortOrder ?? 0,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    const versionId = await ctx.db.insert("documentVersions", {
      documentId,
      versionLabel,
      effectiveDate: args.publishedDate?.trim() || new Date(now).toISOString().slice(0, 10),
      changeNote: "Versión inicial",
      sourceReference: args.sourceReference?.trim() || undefined,
      isCurrent: true,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(documentId, { currentVersionId: versionId });
    return { documentId, versionId, revision: 1 };
  },
});

export const updateDocument = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
    categorySlug: categorySlugValidator,
    title: v.string(),
    subtitle: v.optional(v.string()),
    summary: v.optional(v.string()),
    author: v.optional(v.string()),
    authorImageUrl: v.optional(v.string()),
    topic: v.optional(v.string()),
    documentCode: v.optional(v.string()),
    documentType: v.optional(v.string()),
    congressOrPlenum: v.optional(v.string()),
    legislationStatus: v.optional(legislationStatusValidator),
    externalKey: v.optional(v.string()),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    verificationStatus: v.optional(verificationStatusValidator),
    reuseAuthorization: v.optional(reuseAuthorizationValidator),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    publishedDate: v.optional(v.string()),
    tags: v.optional(v.array(v.string())),
    sortOrder: v.optional(v.number()),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:updateDocument",
      args,
    });
    const existing = await ctx.db.get(args.documentId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Documento no encontrado." });
    }
    const title = args.title.trim();
    if (!title) {
      throw new ConvexError({ code: "INVALID_INPUT", message: "El título es obligatorio." });
    }
    assertSafeOptionalUrl(args.sourceUrl);
    assertSafeOptionalHttpsUrl(args.authorImageUrl);

    const now = Date.now();
    await ctx.db.patch(args.documentId, {
      categorySlug: args.categorySlug,
      title,
      subtitle: args.subtitle?.trim() || undefined,
      summary: args.summary?.trim() || undefined,
      author: args.author?.trim() || undefined,
      authorImageUrl:
        args.authorImageUrl !== undefined
          ? args.authorImageUrl.trim() || undefined
          : existing.authorImageUrl,
      topic: args.topic?.trim() || undefined,
      documentCode: args.documentCode?.trim() || undefined,
      documentType: args.documentType?.trim() || undefined,
      congressOrPlenum: args.congressOrPlenum?.trim() || undefined,
      legislationStatus: args.legislationStatus,
      externalKey: args.externalKey?.trim() || existing.externalKey,
      relatedDocumentIds: args.relatedDocumentIds
        ? mergeUniqueIds(undefined, args.relatedDocumentIds)
        : existing.relatedDocumentIds,
      verificationStatus: args.verificationStatus ?? existing.verificationStatus,
      reuseAuthorization: args.reuseAuthorization ?? existing.reuseAuthorization,
      sourceName: args.sourceName?.trim() || undefined,
      sourceUrl: args.sourceUrl?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      publishedDate: args.publishedDate?.trim() || undefined,
      tags: sanitizeTags(args.tags ?? existing.tags),
      sortOrder: args.sortOrder ?? existing.sortOrder,
      status: args.status,
      revision: existing.revision + 1,
      updatedAt: now,
    });

    if (existing.currentVersionId) {
      const currentVersion = await ctx.db.get(existing.currentVersionId);
      if (currentVersion && currentVersion.status !== args.status) {
        await ctx.db.patch(currentVersion._id, {
          status: args.status,
          revision: currentVersion.revision + 1,
          updatedAt: now,
        });
      }
    }

    if (args.status !== "publicado") {
      const linked = await ctx.db
        .query("homeHighlights")
        .withIndex("by_document", (q) => q.eq("documentId", args.documentId))
        .collect();
      for (const h of linked) {
        if (h.isFeatured) {
          await ctx.db.patch(h._id, { isFeatured: false, updatedAt: now });
        }
      }
    }

    return { id: args.documentId, revision: existing.revision + 1 };
  },
});

export const setDocumentStatus = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:setDocumentStatus",
      args,
    });
    const existing = await ctx.db.get(args.documentId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Documento no encontrado." });
    }
    const now = Date.now();
    await ctx.db.patch(args.documentId, {
      status: args.status,
      revision: existing.revision + 1,
      updatedAt: now,
    });
    if (existing.currentVersionId) {
      const ver = await ctx.db.get(existing.currentVersionId);
      if (ver) {
        await ctx.db.patch(ver._id, {
          status: args.status,
          revision: ver.revision + 1,
          updatedAt: now,
        });
      }
    }
    if (args.status !== "publicado") {
      const linked = await ctx.db
        .query("homeHighlights")
        .withIndex("by_document", (q) => q.eq("documentId", args.documentId))
        .collect();
      for (const h of linked) {
        if (h.isFeatured) {
          await ctx.db.patch(h._id, { isFeatured: false, updatedAt: now });
        }
      }
    }
    return { id: args.documentId, status: args.status };
  },
});

export const publishVersion = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
    versionId: v.id("documentVersions"),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:publishVersion",
      args,
    });
    const doc = await ctx.db.get(args.documentId);
    const target = await ctx.db.get(args.versionId);
    if (!doc || !target || target.documentId !== doc._id) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Versión no encontrada para este documento." });
    }
    const now = Date.now();
    const allVersions = await ctx.db
      .query("documentVersions")
      .withIndex("by_document", (q) => q.eq("documentId", doc._id))
      .collect();
    for (const ver of allVersions) {
      if (ver._id === target._id) {
        await ctx.db.patch(ver._id, {
          isCurrent: true,
          status: "publicado",
          revision: ver.revision + 1,
          updatedAt: now,
        });
      } else if (ver.isCurrent) {
        await ctx.db.patch(ver._id, { isCurrent: false, updatedAt: now });
      }
    }
    await ctx.db.patch(doc._id, {
      currentVersionId: target._id,
      currentVersionLabel: target.versionLabel,
      sourceFileStorageId: target.sourceFileStorageId ?? doc.sourceFileStorageId,
      sourceFileName: target.sourceFileName ?? doc.sourceFileName,
      sourceMimeType: target.sourceMimeType ?? doc.sourceMimeType,
      sourceFileSizeBytes: target.sourceFileSizeBytes ?? doc.sourceFileSizeBytes,
      sourceFileSha256: target.sourceFileSha256 ?? doc.sourceFileSha256,
      contentSha256: target.contentSha256 ?? doc.contentSha256,
      status: "publicado",
      revision: doc.revision + 1,
      updatedAt: now,
    });
    return { publishedVersionId: target._id, status: "publicado" };
  },
});

export const addDocumentVersion = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
    versionLabel: v.string(),
    effectiveDate: v.string(),
    changeNote: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    status: contentStatusValidator,
    setAsCurrent: v.boolean(),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:addDocumentVersion",
      args,
    });
    const doc = await ctx.db.get(args.documentId);
    if (!doc) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Documento no encontrado." });
    }
    const versionLabel = args.versionLabel.trim();
    if (!versionLabel) {
      throw new ConvexError({ code: "INVALID_INPUT", message: "Indica la etiqueta de versión." });
    }

    const now = Date.now();
    if (args.setAsCurrent) {
      const prevVersions = await ctx.db
        .query("documentVersions")
        .withIndex("by_document", (q) => q.eq("documentId", args.documentId))
        .collect();
      for (const ver of prevVersions) {
        if (ver.isCurrent) {
          await ctx.db.patch(ver._id, { isCurrent: false, updatedAt: now });
        }
      }
    }

    const versionId = await ctx.db.insert("documentVersions", {
      documentId: args.documentId,
      versionLabel,
      effectiveDate: args.effectiveDate.trim(),
      changeNote: args.changeNote?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      isCurrent: args.setAsCurrent,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    await ctx.db.patch(args.documentId, {
      versionCount: doc.versionCount + 1,
      currentVersionLabel: args.setAsCurrent ? versionLabel : doc.currentVersionLabel,
      currentVersionId: args.setAsCurrent ? versionId : doc.currentVersionId,
      revision: doc.revision + 1,
      updatedAt: now,
    });

    return { versionId };
  },
});

export const listVersionsByDocument = query({
  args: {
    sessionToken: v.string(),
    documentId: v.id("documents"),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const versions = await ctx.db
      .query("documentVersions")
      .withIndex("by_document", (q) => q.eq("documentId", args.documentId))
      .collect();
    return versions.sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate));
  },
});

export const listSectionsByVersion = query({
  args: {
    sessionToken: v.string(),
    documentId: v.id("documents"),
    versionId: v.id("documentVersions"),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const sections = await ctx.db
      .query("documentSections")
      .withIndex("by_document_version_order", (q) =>
        q.eq("documentId", args.documentId).eq("versionId", args.versionId),
      )
      .collect();
    return sections.sort((a, b) => a.orderIndex - b.orderIndex);
  },
});

export const upsertSection = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    sectionId: v.optional(v.id("documentSections")),
    documentId: v.id("documents"),
    versionId: v.id("documentVersions"),
    orderIndex: v.number(),
    heading: v.string(),
    body: v.string(),
    pageReference: v.optional(v.string()),
    hierarchyLevel: v.optional(sectionHierarchyLevelValidator),
    parentSectionId: v.optional(v.id("documentSections")),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:upsertSection",
      args,
    });
    const heading = args.heading.trim();
    if (!heading || !args.body.trim()) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "El encabezado y el texto de la sección son obligatorios.",
      });
    }
    const sizeCheck = validateSectionSize(args.body);
    if (!sizeCheck.ok) {
      throw new ConvexError({ code: sizeCheck.code, message: sizeCheck.message });
    }

    const doc = await ctx.db.get(args.documentId);
    const version = await ctx.db.get(args.versionId);
    if (!doc || !version || version.documentId !== doc._id) {
      throw new ConvexError({
        code: "INVALID_RELATION",
        message: "La versión seleccionada no corresponde al documento indicado.",
      });
    }

    const now = Date.now();
    if (args.sectionId) {
      const existing = await ctx.db.get(args.sectionId);
      if (!existing || existing.documentId !== doc._id || existing.versionId !== version._id) {
        throw new ConvexError({ code: "NOT_FOUND", message: "Sección no encontrada." });
      }
      await ctx.db.patch(args.sectionId, {
        orderIndex: args.orderIndex,
        heading,
        body: args.body,
        pageReference: args.pageReference?.trim() || undefined,
        hierarchyLevel: args.hierarchyLevel ?? existing.hierarchyLevel,
        parentSectionId: args.parentSectionId,
        revision: existing.revision + 1,
        updatedAt: now,
      });
      return { sectionId: args.sectionId };
    }

    const sectionId = await ctx.db.insert("documentSections", {
      documentId: args.documentId,
      versionId: args.versionId,
      orderIndex: args.orderIndex,
      heading,
      body: args.body,
      pageReference: args.pageReference?.trim() || undefined,
      hierarchyLevel: args.hierarchyLevel ?? "section",
      parentSectionId: args.parentSectionId,
      revision: 1,
      updatedAt: now,
    });
    return { sectionId };
  },
});

// ---------------------------------------------------------------------------
// Noticias (Actualidad)
// ---------------------------------------------------------------------------

/**
 * Resuelve claves externas de manifiesto a IDs internos de documentos (solo admin).
 */
export const resolveDocumentIdsByExternalKeys = query({
  args: {
    sessionToken: v.string(),
    externalKeys: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const out: Record<string, string> = {};
    for (const rawKey of args.externalKeys) {
      const key = rawKey.trim();
      if (!key) continue;
      const doc = await ctx.db
        .query("documents")
        .withIndex("by_external_key", (q) => q.eq("externalKey", key))
        .first();
      if (doc) out[key] = doc._id;
    }
    return out;
  },
});

/**
 * Permite al administrador subir una imagen opcional autorizada para Actualidad.
 */
export const generateNewsImageUploadUrl = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    mimeType: v.string(),
    sizeBytes: v.optional(v.number()),
    variant: v.optional(v.union(v.literal("original"), v.literal("thumbnail"))),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:generateNewsImageUploadUrl",
      args,
    });
    const variant = args.variant === "thumbnail" ? "thumbnail" : "news";
    const check = validateImageVariantUploadMetadata(args.mimeType, args.sizeBytes, variant);
    if (!check.ok) {
      throw new ConvexError({ code: check.code, message: check.message });
    }
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { uploadUrl };
  },
});

export const listNews = query({
  args: {
    sessionToken: v.string(),
    statusFilter: v.optional(contentStatusValidator),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const items = args.statusFilter
      ? await ctx.db
          .query("news")
          .withIndex("by_status_order", (q) => q.eq("status", args.statusFilter!))
          .collect()
      : await ctx.db.query("news").collect();

    const ordered = items.sort((a, b) => a.sortOrder - b.sortOrder || b.updatedAt - a.updatedAt);
    return Promise.all(
      ordered.map(async (item) => {
        const resolvedImageUrl = item.imageStorageId
          ? ((await ctx.storage.getUrl(item.imageStorageId)) ?? item.imageUrl)
          : item.imageUrl;
        const resolvedThumbnailUrl = resolvedImageUrl
          ? item.thumbnailStorageId
            ? ((await ctx.storage.getUrl(item.thumbnailStorageId)) ?? item.thumbnailUrl)
            : item.thumbnailUrl
          : undefined;
        const relatedIds = mergeUniqueIds(item.relatedDocumentId, item.relatedDocumentIds);
        return {
          ...item,
          imageUrl: resolvedImageUrl,
          thumbnailUrl: resolvedThumbnailUrl,
          relatedDocumentIds: relatedIds,
        };
      }),
    );
  },
});

export const createNews = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    title: v.string(),
    summary: v.string(),
    body: v.string(),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    categorySlug: v.optional(categorySlugValidator),
    relatedDocumentId: v.optional(v.id("documents")),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    imageUrl: v.optional(v.string()),
    imageStorageId: v.optional(v.id("_storage")),
    thumbnailUrl: v.optional(v.string()),
    thumbnailStorageId: v.optional(v.id("_storage")),
    imageAlt: v.optional(v.string()),
    imageCredit: v.optional(v.string()),
    publishedDate: v.string(),
    sortOrder: v.optional(v.number()),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:createNews",
      args,
    });
    if (!args.title.trim() || !args.summary.trim()) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "El título y el resumen son obligatorios.",
      });
    }
    assertSafeOptionalUrl(args.sourceUrl);
    assertSafeOptionalHttpsUrl(args.imageUrl);
    assertSafeOptionalHttpsUrl(args.thumbnailUrl);

    const systemApi = (ctx.db as unknown as {
      system?: { get: (id: unknown) => Promise<{ contentType?: string; size?: number } | null> };
    }).system;
    if (args.imageStorageId && systemApi) {
      const meta = await systemApi.get(args.imageStorageId);
      if (meta) {
        const check = validateImageVariantUploadMetadata(meta.contentType ?? "", meta.size, "news");
        if (!check.ok) {
          await ctx.storage.delete(args.imageStorageId);
          throw new ConvexError({ code: check.code, message: check.message });
        }
      }
    }
    if (args.thumbnailStorageId && systemApi) {
      const meta = await systemApi.get(args.thumbnailStorageId);
      if (meta) {
        const check = validateImageVariantUploadMetadata(meta.contentType ?? "", meta.size, "thumbnail");
        if (!check.ok) {
          await ctx.storage.delete(args.thumbnailStorageId);
          throw new ConvexError({ code: check.code, message: check.message });
        }
      }
    }

    const hasImage = Boolean(args.imageStorageId || args.imageUrl?.trim());
    const authCheck = validateNewsImageAuthorization(hasImage, args.imageCredit);
    if (!authCheck.ok) {
      throw new ConvexError({ code: authCheck.code, message: authCheck.message });
    }

    const mergedRelated = mergeUniqueIds(args.relatedDocumentId, args.relatedDocumentIds);
    for (const relId of mergedRelated) {
      const targetDoc = await ctx.db.get(relId);
      if (!targetDoc) {
        throw new ConvexError({
          code: "INVALID_RELATION",
          message: "Uno de los documentos relacionados no existe.",
        });
      }
    }

    const now = Date.now();
    const id = await ctx.db.insert("news", {
      title: args.title.trim(),
      summary: args.summary.trim(),
      body: args.body,
      sourceName: args.sourceName?.trim() || undefined,
      sourceUrl: args.sourceUrl?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      categorySlug: args.categorySlug,
      relatedDocumentId: mergedRelated[0],
      relatedDocumentIds: mergedRelated.length > 0 ? mergedRelated : undefined,
      imageUrl: args.imageUrl?.trim() || undefined,
      imageStorageId: args.imageStorageId,
      thumbnailUrl: hasImage ? args.thumbnailUrl?.trim() || undefined : undefined,
      thumbnailStorageId: hasImage ? args.thumbnailStorageId : undefined,
      imageAlt: hasImage ? args.imageAlt?.trim() || undefined : undefined,
      imageCredit: hasImage ? args.imageCredit?.trim() || undefined : undefined,
      publishedDate: args.publishedDate.trim() || new Date(now).toISOString().slice(0, 10),
      sortOrder: args.sortOrder ?? 0,
      status: args.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });
    return { id, revision: 1 };
  },
});

export const updateNews = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    newsId: v.id("news"),
    title: v.string(),
    summary: v.string(),
    body: v.string(),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    categorySlug: v.optional(categorySlugValidator),
    relatedDocumentId: v.optional(v.id("documents")),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    imageUrl: v.optional(v.string()),
    imageStorageId: v.optional(v.id("_storage")),
    thumbnailUrl: v.optional(v.string()),
    thumbnailStorageId: v.optional(v.id("_storage")),
    clearImage: v.optional(v.boolean()),
    clearThumbnail: v.optional(v.boolean()),
    imageAlt: v.optional(v.string()),
    imageCredit: v.optional(v.string()),
    publishedDate: v.string(),
    sortOrder: v.optional(v.number()),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:updateNews",
      args,
    });
    const existing = await ctx.db.get(args.newsId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Nota informativa no encontrada." });
    }
    assertSafeOptionalUrl(args.sourceUrl);
    assertSafeOptionalHttpsUrl(args.imageUrl);
    assertSafeOptionalHttpsUrl(args.thumbnailUrl);

    const systemApi = (ctx.db as unknown as {
      system?: { get: (id: unknown) => Promise<{ contentType?: string; size?: number } | null> };
    }).system;
    if (!args.clearImage && args.imageStorageId && systemApi) {
      const meta = await systemApi.get(args.imageStorageId);
      if (meta) {
        const check = validateImageVariantUploadMetadata(meta.contentType ?? "", meta.size, "news");
        if (!check.ok) {
          await ctx.storage.delete(args.imageStorageId);
          throw new ConvexError({ code: check.code, message: check.message });
        }
      }
    }
    if (!args.clearImage && !args.clearThumbnail && args.thumbnailStorageId && systemApi) {
      const meta = await systemApi.get(args.thumbnailStorageId);
      if (meta) {
        const check = validateImageVariantUploadMetadata(meta.contentType ?? "", meta.size, "thumbnail");
        if (!check.ok) {
          await ctx.storage.delete(args.thumbnailStorageId);
          throw new ConvexError({ code: check.code, message: check.message });
        }
      }
    }

    const nextStorageId = args.clearImage ? undefined : (args.imageStorageId ?? existing.imageStorageId);
    const nextImageUrl = args.clearImage ? undefined : (args.imageUrl?.trim() || undefined);
    const hasImage = Boolean(nextStorageId || nextImageUrl);
    const replacingOriginal = Boolean(
      args.imageStorageId &&
        existing.imageStorageId &&
        args.imageStorageId !== existing.imageStorageId,
    );
    const clearThumb = Boolean(args.clearImage || args.clearThumbnail || !hasImage);
    const nextThumbnailStorageId = clearThumb
      ? undefined
      : (args.thumbnailStorageId ?? (replacingOriginal ? undefined : existing.thumbnailStorageId));
    const nextThumbnailUrl = clearThumb
      ? undefined
      : args.thumbnailUrl?.trim() ||
        (args.thumbnailStorageId || replacingOriginal ? undefined : existing.thumbnailUrl);
    const authCheck = validateNewsImageAuthorization(hasImage, args.imageCredit);
    if (!authCheck.ok) {
      throw new ConvexError({ code: authCheck.code, message: authCheck.message });
    }

    const mergedRelated = mergeUniqueIds(args.relatedDocumentId, args.relatedDocumentIds);
    for (const relId of mergedRelated) {
      const targetDoc = await ctx.db.get(relId);
      if (!targetDoc) {
        throw new ConvexError({
          code: "INVALID_RELATION",
          message: "Uno de los documentos relacionados no existe.",
        });
      }
    }

    if (
      existing.imageStorageId &&
      existing.imageStorageId !== nextStorageId &&
      existing.imageStorageId !== nextThumbnailStorageId
    ) {
      try {
        await ctx.storage.delete(existing.imageStorageId);
      } catch {
        // El blob anterior pudo haber sido eliminado previamente; continuar de forma segura
      }
    }
    if (
      existing.thumbnailStorageId &&
      existing.thumbnailStorageId !== nextThumbnailStorageId &&
      existing.thumbnailStorageId !== nextStorageId
    ) {
      try {
        await ctx.storage.delete(existing.thumbnailStorageId);
      } catch {
        // El blob anterior pudo haber sido eliminado previamente; continuar de forma segura
      }
    }

    const now = Date.now();
    await ctx.db.patch(args.newsId, {
      title: args.title.trim(),
      summary: args.summary.trim(),
      body: args.body,
      sourceName: args.sourceName?.trim() || undefined,
      sourceUrl: args.sourceUrl?.trim() || undefined,
      sourceReference: args.sourceReference?.trim() || undefined,
      categorySlug: args.categorySlug,
      relatedDocumentId: mergedRelated[0],
      relatedDocumentIds: mergedRelated.length > 0 ? mergedRelated : undefined,
      imageUrl: nextImageUrl,
      imageStorageId: nextStorageId,
      thumbnailUrl: nextThumbnailUrl,
      thumbnailStorageId: nextThumbnailStorageId,
      imageAlt: hasImage ? args.imageAlt?.trim() || undefined : undefined,
      imageCredit: hasImage ? args.imageCredit?.trim() || undefined : undefined,
      publishedDate: args.publishedDate.trim(),
      sortOrder: args.sortOrder ?? existing.sortOrder,
      status: args.status,
      revision: existing.revision + 1,
      updatedAt: now,
    });
    if (args.status !== "publicado") {
      const linked = await ctx.db
        .query("homeHighlights")
        .withIndex("by_news", (q) => q.eq("newsId", args.newsId))
        .collect();
      for (const h of linked) {
        if (h.isFeatured) {
          await ctx.db.patch(h._id, { isFeatured: false, updatedAt: now });
        }
      }
    }
    return { id: args.newsId, revision: existing.revision + 1 };
  },
});

export const setNewsStatus = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    newsId: v.id("news"),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:setNewsStatus",
      args,
    });
    const existing = await ctx.db.get(args.newsId);
    if (!existing) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Nota informativa no encontrada." });
    }
    const now = Date.now();
    await ctx.db.patch(args.newsId, {
      status: args.status,
      revision: existing.revision + 1,
      updatedAt: now,
    });
    if (args.status !== "publicado") {
      const linked = await ctx.db
        .query("homeHighlights")
        .withIndex("by_news", (q) => q.eq("newsId", args.newsId))
        .collect();
      for (const h of linked) {
        if (h.isFeatured) {
          await ctx.db.patch(h._id, { isFeatured: false, updatedAt: now });
        }
      }
    }
    return { id: args.newsId, status: args.status };
  },
});

// ---------------------------------------------------------------------------
// Gestión segura de archivos originales (Convex File Storage - Fase 2)
// ---------------------------------------------------------------------------

export const generateSourceUploadUrl = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    mimeType: v.string(),
    sizeBytes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:generateSourceUploadUrl",
      args,
    });
    const validation = validateUploadMetadata(args.mimeType, args.sizeBytes);
    if (!validation.ok) {
      throw new ConvexError({ code: validation.code, message: validation.message });
    }
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { uploadUrl };
  },
});

export const attachSourceFileToDocument = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
    storageId: v.id("_storage"),
    fileName: v.string(),
    mimeType: v.string(),
    sizeBytes: v.optional(v.number()),
    fileSha256: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:attachSourceFileToDocument",
      args,
    });
    const doc = await ctx.db.get(args.documentId);
    if (!doc) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Documento no encontrado." });
    }
    const validation = validateUploadMetadata(args.mimeType, args.sizeBytes);
    if (!validation.ok) {
      throw new ConvexError({ code: validation.code, message: validation.message });
    }
    const normalizedHash = args.fileSha256?.trim().toLowerCase();
    if (normalizedHash && !isValidSha256Hex(normalizedHash)) {
      throw new ConvexError({ code: "INVALID_HASH", message: "Huella SHA-256 inválida." });
    }
    await ctx.db.patch(args.documentId, {
      sourceFileStorageId: args.storageId,
      sourceFileName: args.fileName.trim().slice(0, 160),
      sourceMimeType: validation.normalizedMime,
      sourceFileSizeBytes: args.sizeBytes,
      sourceFileSha256: normalizedHash ?? doc.sourceFileSha256,
      revision: doc.revision + 1,
      updatedAt: Date.now(),
    });
    return { attached: true };
  },
});

/**
 * Permite al administrador autenticado consultar el original de cualquier documento
 * (incluidos borradores y archivados).
 */
export const getAdminSourceFileUrl = query({
  args: {
    sessionToken: v.string(),
    documentId: v.id("documents"),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const doc = await ctx.db.get(args.documentId);
    if (!doc || !doc.sourceFileStorageId) return null;
    const url = await ctx.storage.getUrl(doc.sourceFileStorageId);
    if (!url) return null;
    return {
      url,
      fileName: doc.sourceFileName ?? null,
      mimeType: doc.sourceMimeType ?? null,
      sizeBytes: doc.sourceFileSizeBytes ?? null,
    };
  },
});

export const deleteSourceFile = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    documentId: v.id("documents"),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:deleteSourceFile",
      args,
    });
    const doc = await ctx.db.get(args.documentId);
    if (!doc || !doc.sourceFileStorageId) {
      throw new ConvexError({ code: "NOT_FOUND", message: "No existe archivo asociado." });
    }
    await ctx.storage.delete(doc.sourceFileStorageId);
    await ctx.db.patch(args.documentId, {
      sourceFileStorageId: undefined,
      sourceFileName: undefined,
      sourceMimeType: undefined,
      sourceFileSizeBytes: undefined,
      sourceFileSha256: undefined,
      revision: doc.revision + 1,
      updatedAt: Date.now(),
    });
    return { deleted: true };
  },
});

// ---------------------------------------------------------------------------
// Retratos canónicos de oradores oficiales (paridad backend Android/Web)
// ---------------------------------------------------------------------------

export const listAuthorPortraits = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    const stored = await ctx.db.query("authorPortraits").collect();
    const byId = new Map(stored.map((row) => [row.speakerId, row]));

    return Promise.all(
      AUTHOR_SPEAKER_IDS.map(async (speakerId) => {
        const meta = CANONICAL_AUTHOR_SPEAKERS[speakerId];
        const row = byId.get(speakerId);
        let resolvedUrl: string | undefined;
        if (row?.imageStorageId) {
          const storageUrl = await ctx.storage.getUrl(row.imageStorageId);
          if (storageUrl && isSafePublicHttpsImageUrl(storageUrl)) {
            resolvedUrl = storageUrl;
          }
        }
        if (!resolvedUrl && row?.imageUrl && isSafePublicHttpsImageUrl(row.imageUrl)) {
          resolvedUrl = row.imageUrl.trim();
        }
        let resolvedThumbnailUrl: string | undefined;
        if (resolvedUrl) {
          if (row?.thumbnailStorageId) {
            const thumbStorageUrl = await ctx.storage.getUrl(row.thumbnailStorageId);
            if (thumbStorageUrl && isSafePublicHttpsImageUrl(thumbStorageUrl)) {
              resolvedThumbnailUrl = thumbStorageUrl;
            }
          }
          if (
            !resolvedThumbnailUrl &&
            row?.thumbnailUrl &&
            isSafePublicHttpsImageUrl(row.thumbnailUrl)
          ) {
            resolvedThumbnailUrl = row.thumbnailUrl.trim();
          }
        }
        return {
          speakerId,
          displayName: meta.displayName,
          hasPortrait: Boolean(resolvedUrl),
          imageStorageId: row?.imageStorageId ?? undefined,
          imageUrl: resolvedUrl,
          thumbnailStorageId: resolvedUrl ? (row?.thumbnailStorageId ?? undefined) : undefined,
          thumbnailUrl: resolvedThumbnailUrl,
          imageAlt: resolvedUrl ? row?.imageAlt : undefined,
          imageCredit: resolvedUrl ? row?.imageCredit : undefined,
          mimeType: row?.mimeType ?? undefined,
          sizeBytes: row?.sizeBytes ?? undefined,
          revision: row?.revision ?? 0,
          updatedAt: row?.updatedAt ?? null,
        };
      }),
    );
  },
});

export const generateAuthorPortraitUploadUrl = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    mimeType: v.string(),
    sizeBytes: v.optional(v.number()),
    variant: v.optional(v.union(v.literal("portrait"), v.literal("thumbnail"))),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:generateAuthorPortraitUploadUrl",
      args,
    });
    const variant = args.variant === "thumbnail" ? "thumbnail" : "portrait";
    const check = validateImageVariantUploadMetadata(args.mimeType, args.sizeBytes, variant);
    if (!check.ok) {
      throw new ConvexError({ code: check.code, message: check.message });
    }
    const uploadUrl = await ctx.storage.generateUploadUrl();
    return { uploadUrl };
  },
});

export const upsertAuthorPortrait = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    speakerId: authorSpeakerIdValidator,
    imageStorageId: v.optional(v.id("_storage")),
    imageUrl: v.optional(v.string()),
    thumbnailStorageId: v.optional(v.id("_storage")),
    thumbnailUrl: v.optional(v.string()),
    clearPortrait: v.optional(v.boolean()),
    clearThumbnail: v.optional(v.boolean()),
    imageAlt: v.optional(v.string()),
    imageCredit: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:upsertAuthorPortrait",
      args,
    });

    const cleanUrl = args.imageUrl?.trim() || undefined;
    const cleanThumbUrl = args.thumbnailUrl?.trim() || undefined;
    if (!args.clearPortrait && !args.imageStorageId && !cleanUrl) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: "Debes proporcionar una imagen en Storage, una URL HTTPS válida o activar clearPortrait.",
      });
    }
    if (!args.clearPortrait && cleanUrl) {
      assertSafeOptionalHttpsUrl(cleanUrl);
    }
    if (!args.clearPortrait && !args.clearThumbnail && cleanThumbUrl) {
      assertSafeOptionalHttpsUrl(cleanThumbUrl);
    }

    if (!args.clearPortrait) {
      if (args.mimeType) {
        const check = validateImageVariantUploadMetadata(args.mimeType, args.sizeBytes, "portrait");
        if (!check.ok) {
          throw new ConvexError({ code: check.code, message: check.message });
        }
      } else if (args.sizeBytes !== undefined) {
        const check = validateImageVariantUploadMetadata("image/jpeg", args.sizeBytes, "portrait");
        if (!check.ok) {
          throw new ConvexError({ code: check.code, message: check.message });
        }
      }
    }

    // Preferir Storage sobre URL externa; si se activa clearPortrait se retira original y miniatura
    const nextStorageId = args.clearPortrait ? undefined : args.imageStorageId;
    const nextImageUrl = args.clearPortrait
      ? undefined
      : nextStorageId
        ? undefined
        : cleanUrl;
    const nextThumbnailStorageId =
      args.clearPortrait || args.clearThumbnail ? undefined : args.thumbnailStorageId;
    const nextThumbnailUrl =
      args.clearPortrait || args.clearThumbnail
        ? undefined
        : nextThumbnailStorageId
          ? undefined
          : cleanThumbUrl;

    const systemApi = (ctx.db as unknown as {
      system?: { get: (id: unknown) => Promise<{ contentType?: string; size?: number } | null> };
    }).system;
    if (nextStorageId) {
      if (systemApi) {
        const meta = await systemApi.get(nextStorageId);
        if (meta) {
          const check = validateImageVariantUploadMetadata(
            meta.contentType ?? "",
            meta.size,
            "portrait",
          );
          if (!check.ok) {
            await ctx.storage.delete(nextStorageId);
            throw new ConvexError({ code: check.code, message: check.message });
          }
        }
      }
      const resolvedStorageUrl = await ctx.storage.getUrl(nextStorageId);
      if (!resolvedStorageUrl || !isSafePublicHttpsImageUrl(resolvedStorageUrl)) {
        await ctx.storage.delete(nextStorageId);
        throw new ConvexError({
          code: "INVALID_STORAGE_IMAGE",
          message: "No se pudo verificar una URL HTTPS válida para el retrato cargado en Storage.",
        });
      }
    }

    if (nextThumbnailStorageId) {
      if (systemApi) {
        const meta = await systemApi.get(nextThumbnailStorageId);
        if (meta) {
          const check = validateImageVariantUploadMetadata(
            meta.contentType ?? "",
            meta.size,
            "thumbnail",
          );
          if (!check.ok) {
            await ctx.storage.delete(nextThumbnailStorageId);
            throw new ConvexError({ code: check.code, message: check.message });
          }
        }
      }
      const resolvedThumbUrl = await ctx.storage.getUrl(nextThumbnailStorageId);
      if (!resolvedThumbUrl || !isSafePublicHttpsImageUrl(resolvedThumbUrl)) {
        await ctx.storage.delete(nextThumbnailStorageId);
        throw new ConvexError({
          code: "INVALID_STORAGE_THUMBNAIL",
          message: "No se pudo verificar una URL HTTPS válida para la miniatura cargada en Storage.",
        });
      }
    }

    const now = Date.now();
    const displayName = CANONICAL_AUTHOR_SPEAKERS[args.speakerId].displayName;
    const existing = await ctx.db
      .query("authorPortraits")
      .withIndex("by_speaker_id", (q) => q.eq("speakerId", args.speakerId))
      .unique();

    if (
      existing?.imageStorageId &&
      existing.imageStorageId !== nextStorageId &&
      existing.imageStorageId !== nextThumbnailStorageId
    ) {
      try {
        await ctx.storage.delete(existing.imageStorageId);
      } catch {
        // El blob anterior pudo haber sido eliminado previamente; continuar de forma segura
      }
    }
    if (
      existing?.thumbnailStorageId &&
      existing.thumbnailStorageId !== nextThumbnailStorageId &&
      existing.thumbnailStorageId !== nextStorageId
    ) {
      try {
        await ctx.storage.delete(existing.thumbnailStorageId);
      } catch {
        // El blob anterior pudo haber sido eliminado previamente; continuar de forma segura
      }
    }

    const hasPortrait = Boolean(nextStorageId || nextImageUrl);
    const nextAlt = hasPortrait
      ? args.imageAlt?.trim() || `Retrato oficial de ${displayName}`
      : undefined;
    const nextCredit = hasPortrait ? args.imageCredit?.trim() || undefined : undefined;

    let id;
    let nextRevision: number;
    if (existing) {
      nextRevision = existing.revision + 1;
      await ctx.db.patch(existing._id, {
        displayName,
        imageStorageId: nextStorageId,
        imageUrl: nextImageUrl,
        thumbnailStorageId: nextThumbnailStorageId,
        thumbnailUrl: nextThumbnailUrl,
        imageAlt: nextAlt,
        imageCredit: nextCredit,
        mimeType: hasPortrait ? args.mimeType?.trim().toLowerCase() || undefined : undefined,
        sizeBytes: hasPortrait ? args.sizeBytes : undefined,
        revision: nextRevision,
        updatedAt: now,
      });
      id = existing._id;
    } else {
      nextRevision = 1;
      id = await ctx.db.insert("authorPortraits", {
        speakerId: args.speakerId,
        displayName,
        imageStorageId: nextStorageId,
        imageUrl: nextImageUrl,
        thumbnailStorageId: nextThumbnailStorageId,
        thumbnailUrl: nextThumbnailUrl,
        imageAlt: nextAlt,
        imageCredit: nextCredit,
        mimeType: hasPortrait ? args.mimeType?.trim().toLowerCase() || undefined : undefined,
        sizeBytes: hasPortrait ? args.sizeBytes : undefined,
        revision: 1,
        updatedAt: now,
      });
    }

    // Incrementar revision y updatedAt en los discursos de este orador para sincronización offline en Android
    const speechDocs = await ctx.db
      .query("documents")
      .withIndex("by_category_status_order", (q) => q.eq("categorySlug", "discursos"))
      .collect();

    let affectedDocuments = 0;
    for (const doc of speechDocs) {
      if (resolveCanonicalSpeakerId(doc.author, doc.tags) === args.speakerId) {
        await ctx.db.patch(doc._id, {
          revision: doc.revision + 1,
          updatedAt: now,
        });
        affectedDocuments += 1;
      }
    }

    return {
      id,
      speakerId: args.speakerId,
      revision: nextRevision,
      updatedAt: now,
      affectedDocuments,
    };
  },
});

export const removeAuthorPortrait = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    speakerId: authorSpeakerIdValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminCatalog:removeAuthorPortrait",
      args,
    });

    const existing = await ctx.db
      .query("authorPortraits")
      .withIndex("by_speaker_id", (q) => q.eq("speakerId", args.speakerId))
      .unique();

    if (!existing) {
      return { removed: true, speakerId: args.speakerId, revision: 0, affectedDocuments: 0 };
    }

    if (existing.imageStorageId) {
      try {
        await ctx.storage.delete(existing.imageStorageId);
      } catch {
        // Ignorar si ya no existía en Storage
      }
    }
    if (existing.thumbnailStorageId) {
      try {
        await ctx.storage.delete(existing.thumbnailStorageId);
      } catch {
        // Ignorar si ya no existía en Storage
      }
    }

    const now = Date.now();
    const nextRevision = existing.revision + 1;
    await ctx.db.patch(existing._id, {
      imageStorageId: undefined,
      imageUrl: undefined,
      thumbnailStorageId: undefined,
      thumbnailUrl: undefined,
      imageAlt: undefined,
      imageCredit: undefined,
      mimeType: undefined,
      sizeBytes: undefined,
      revision: nextRevision,
      updatedAt: now,
    });

    // Incrementar revision y updatedAt en los discursos de este orador para evitar resurrección en Android
    const speechDocs = await ctx.db
      .query("documents")
      .withIndex("by_category_status_order", (q) => q.eq("categorySlug", "discursos"))
      .collect();

    let affectedDocuments = 0;
    for (const doc of speechDocs) {
      if (resolveCanonicalSpeakerId(doc.author, doc.tags) === args.speakerId) {
        await ctx.db.patch(doc._id, {
          revision: doc.revision + 1,
          updatedAt: now,
        });
        affectedDocuments += 1;
      }
    }

    return {
      removed: true,
      speakerId: args.speakerId,
      revision: nextRevision,
      updatedAt: now,
      affectedDocuments,
    };
  },
});
