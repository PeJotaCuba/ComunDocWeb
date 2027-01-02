import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

/**
 * Estados editoriales de ciclo de vida para categorías, documentos, versiones y noticias.
 * Los endpoints públicos solo devuelven registros con estado "publicado".
 */
export const contentStatusValidator = v.union(
  v.literal("borrador"),
  v.literal("publicado"),
  v.literal("archivado"),
);

export const categorySlugValidator = v.union(
  v.literal("partido"),
  v.literal("congresos_y_plenos"),
  v.literal("discursos"),
  v.literal("legislacion"),
  v.literal("transformaciones_economicas_sociales"),
  v.literal("materiales_de_estudio"),
);

export const extractionMethodValidator = v.union(
  v.literal("txt_utf8"),
  v.literal("docx_xml"),
  v.literal("pdf_text"),
  v.literal("manual_txt"),
  v.literal("manual_entry"),
);

export const sectionHierarchyLevelValidator = v.union(
  v.literal("chapter"),
  v.literal("title"),
  v.literal("section"),
  v.literal("article"),
  v.literal("paragraph"),
);

export const homeHighlightTargetValidator = v.union(
  v.literal("document"),
  v.literal("news"),
);

export const legislationStatusValidator = v.union(
  v.literal("vigente"),
  v.literal("derogada"),
  v.literal("proyecto"),
);

export const verificationStatusValidator = v.union(
  v.literal("verified"),
  v.literal("pending_verification"),
);

export const reuseAuthorizationValidator = v.union(
  v.literal("authorized"),
  v.literal("public_official_review_required"),
  v.literal("pending_check"),
);

export const authorSpeakerIdValidator = v.union(
  v.literal("fidel-castro-ruz"),
  v.literal("raul-castro-ruz"),
  v.literal("miguel-diaz-canel-bermudez"),
);

export const credentialTypeValidator = v.union(
  v.literal("auto"),
  v.literal("pin"),
  v.literal("password"),
);

export const concreteCredentialTypeValidator = v.union(
  v.literal("pin"),
  v.literal("password"),
);

export const deviceChallengePurposeValidator = v.union(
  v.literal("login"),
  v.literal("recover"),
);

export const ephemerisKindValidator = v.union(
  v.literal("ephemeris"),
  v.literal("national_commemoration"),
);

export const ephemerisWeekdayValidator = v.union(
  v.literal("sunday"),
  v.literal("monday"),
  v.literal("tuesday"),
  v.literal("wednesday"),
  v.literal("thursday"),
  v.literal("friday"),
  v.literal("saturday"),
);

export const ephemerisRecurrenceValidator = v.object({
  type: v.literal("nth_weekday"),
  month: v.number(),
  ordinal: v.number(),
  weekday: ephemerisWeekdayValidator,
  referenceYear: v.optional(v.number()),
});

/**
 * Esquema exclusivo de ComunDoc en Convex.
 * Privacidad por diseño: NO existen tablas ni campos para lectores, cuentas de usuario,
 * historial de lectura ni afiliación política.
 */
export default defineSchema({
  categories: defineTable({
    slug: categorySlugValidator,
    title: v.string(),
    description: v.string(),
    sortOrder: v.number(),
    status: contentStatusValidator,
    revision: v.number(),
    updatedAt: v.number(),
  })
    .index("by_slug", ["slug"])
    .index("by_status_order", ["status", "sortOrder"]),

  documents: defineTable({
    categorySlug: categorySlugValidator,
    title: v.string(),
    subtitle: v.optional(v.string()),
    summary: v.optional(v.string()),
    author: v.optional(v.string()),
    authorImageUrl: v.optional(v.string()),
    topic: v.optional(v.string()),
    documentCode: v.optional(v.string()),
    // Metadatos editoriales explícitos para filtros y ficha (Fase 3)
    documentType: v.optional(v.string()),
    congressOrPlenum: v.optional(v.string()),
    legislationStatus: v.optional(legislationStatusValidator),
    // Trazabilidad de manifiesto, verificación y relaciones normativas (Fase 4)
    externalKey: v.optional(v.string()),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    verificationStatus: v.optional(verificationStatusValidator),
    reuseAuthorization: v.optional(reuseAuthorizationValidator),
    // Metadatos de fuente, trazabilidad e importación documental (Fase 2)
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    sourceFileStorageId: v.optional(v.id("_storage")),
    sourceFileName: v.optional(v.string()),
    sourceMimeType: v.optional(v.string()),
    sourceFileSizeBytes: v.optional(v.number()),
    sourceFileSha256: v.optional(v.string()),
    contentSha256: v.optional(v.string()),
    extractionMethod: v.optional(extractionMethodValidator),
    pageCount: v.optional(v.number()),
    publishedDate: v.optional(v.string()),
    currentVersionLabel: v.string(),
    currentVersionId: v.optional(v.id("documentVersions")),
    versionCount: v.number(),
    readingMinutes: v.optional(v.number()),
    tags: v.array(v.string()),
    sortOrder: v.number(),
    status: contentStatusValidator,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_category_status_order", ["categorySlug", "status", "sortOrder"])
    .index("by_status_updated", ["status", "updatedAt"])
    .index("by_document_code", ["documentCode"])
    .index("by_external_key", ["externalKey"])
    .index("by_content_sha256", ["contentSha256"])
    .index("by_source_file_sha256", ["sourceFileSha256"])
    .searchIndex("search_title_summary", {
      searchField: "title",
      filterFields: ["categorySlug", "status"],
    })
    .searchIndex("search_summary", {
      searchField: "summary",
      filterFields: ["categorySlug", "status"],
    }),

  documentVersions: defineTable({
    documentId: v.id("documents"),
    versionLabel: v.string(),
    effectiveDate: v.string(),
    changeNote: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    sourceFileStorageId: v.optional(v.id("_storage")),
    sourceFileName: v.optional(v.string()),
    sourceMimeType: v.optional(v.string()),
    sourceFileSizeBytes: v.optional(v.number()),
    sourceFileSha256: v.optional(v.string()),
    contentSha256: v.optional(v.string()),
    extractionMethod: v.optional(extractionMethodValidator),
    sectionCount: v.optional(v.number()),
    isCurrent: v.boolean(),
    status: contentStatusValidator,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_document", ["documentId"])
    .index("by_document_status", ["documentId", "status"])
    .index("by_document_effective", ["documentId", "effectiveDate"])
    .index("by_content_sha256", ["contentSha256"])
    .index("by_source_file_sha256", ["sourceFileSha256"]),

  documentSections: defineTable({
    documentId: v.id("documents"),
    versionId: v.id("documentVersions"),
    orderIndex: v.number(),
    heading: v.string(),
    body: v.string(),
    pageReference: v.optional(v.string()),
    hierarchyLevel: v.optional(sectionHierarchyLevelValidator),
    parentSectionId: v.optional(v.id("documentSections")),
    revision: v.number(),
    updatedAt: v.number(),
  })
    .index("by_document_version_order", ["documentId", "versionId", "orderIndex"])
    .index("by_version", ["versionId"])
    .searchIndex("search_heading", {
      searchField: "heading",
      filterFields: ["documentId", "versionId"],
    })
    .searchIndex("search_body", {
      searchField: "body",
      filterFields: ["documentId", "versionId"],
    }),

  news: defineTable({
    title: v.string(),
    summary: v.string(),
    body: v.string(),
    sourceName: v.optional(v.string()),
    sourceUrl: v.optional(v.string()),
    sourceReference: v.optional(v.string()),
    categorySlug: v.optional(categorySlugValidator),
    relatedDocumentId: v.optional(v.id("documents")),
    relatedDocumentIds: v.optional(v.array(v.id("documents"))),
    // Imagen opcional autorizada con atribución obligatoria (Fase 4)
    imageUrl: v.optional(v.string()),
    imageStorageId: v.optional(v.id("_storage")),
    thumbnailUrl: v.optional(v.string()),
    thumbnailStorageId: v.optional(v.id("_storage")),
    imageAlt: v.optional(v.string()),
    imageCredit: v.optional(v.string()),
    publishedDate: v.string(),
    sortOrder: v.number(),
    status: contentStatusValidator,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_status_published", ["status", "publishedDate"])
    .index("by_status_order", ["status", "sortOrder"])
    .searchIndex("search_news_title", {
      searchField: "title",
      filterFields: ["status", "categorySlug"],
    })
    .searchIndex("search_news_summary", {
      searchField: "summary",
      filterFields: ["status", "categorySlug"],
    }),

  // Selección editorial de portada (Inicio -> Novedades).
  // Vincula registros existentes por referencia tipada sin duplicar contenido.
  homeHighlights: defineTable({
    targetType: homeHighlightTargetValidator,
    documentId: v.optional(v.id("documents")),
    newsId: v.optional(v.id("news")),
    sortOrder: v.number(),
    isFeatured: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_sort_order", ["sortOrder"])
    .index("by_featured", ["isFeatured"])
    .index("by_document", ["documentId"])
    .index("by_news", ["newsId"]),

  // Retratos canónicos de oradores oficiales para ficha documental y sincronización móvil.
  authorPortraits: defineTable({
    speakerId: authorSpeakerIdValidator,
    displayName: v.string(),
    imageStorageId: v.optional(v.id("_storage")),
    imageUrl: v.optional(v.string()),
    thumbnailStorageId: v.optional(v.id("_storage")),
    thumbnailUrl: v.optional(v.string()),
    imageAlt: v.optional(v.string()),
    imageCredit: v.optional(v.string()),
    mimeType: v.optional(v.string()),
    sizeBytes: v.optional(v.number()),
    revision: v.number(),
    updatedAt: v.number(),
  })
    .index("by_speaker_id", ["speakerId"])
    .index("by_updated_at", ["updatedAt"]),

  // Efemérides y Conmemoraciones cubanas diarias (carrusel de Inicio / Novedades en Android).
  // Fecha civil independiente de zona horaria UTC (selección en America/Havana).
  // Campos `kind` y `recurrence` son opcionales para compatibilidad total con datos/APKs previos.
  ephemerides: defineTable({
    month: v.number(),
    day: v.number(),
    monthDay: v.string(),
    year: v.optional(v.number()),
    kind: v.optional(ephemerisKindValidator),
    recurrence: v.optional(ephemerisRecurrenceValidator),
    title: v.string(),
    text: v.string(),
    source: v.optional(v.string()),
    stableKey: v.string(),
    contentHash: v.string(),
    sortKeyYear: v.number(),
    status: contentStatusValidator,
    revision: v.number(),
    createdAt: v.number(),
    updatedAt: v.number(),
  })
    .index("by_month_day", ["monthDay"])
    .index("by_month_day_status", ["monthDay", "status"])
    .index("by_month_status", ["month", "status"])
    .index("by_status", ["status"])
    .index("by_stable_key", ["stableKey"])
    .searchIndex("search_title", {
      searchField: "title",
      filterFields: ["month", "status"],
    }),

  // Metadato global de revisión para invalidación de caché offline en Android.
  ephemerisMeta: defineTable({
    key: v.literal("global"),
    revision: v.number(),
    totalCount: v.number(),
    publishedCount: v.number(),
    updatedAt: v.number(),
  }).index("by_key", ["key"]),

  // Tablas exclusivamente administrativas (nunca expuestas en endpoints públicos)
  adminUsers: defineTable({
    username: v.string(),
    passwordHash: v.string(),
    passwordSalt: v.string(),
    hashAlgorithm: v.literal("scrypt-v1"),
    mustChangePassword: v.boolean(),
    bootstrapConsumedAt: v.optional(v.number()),
    passwordChangedAt: v.optional(v.number()),
    pinHash: v.optional(v.string()),
    pinSalt: v.optional(v.string()),
    pinHashAlgorithm: v.optional(v.literal("scrypt-v1")),
    pinChangedAt: v.optional(v.number()),
    maxActiveDevices: v.optional(v.number()),
    role: v.literal("admin"),
    isActive: v.boolean(),
    createdAt: v.number(),
    updatedAt: v.number(),
  }).index("by_username", ["username"]),

  adminSessions: defineTable({
    adminId: v.id("adminUsers"),
    tokenHash: v.string(),
    deviceId: v.optional(v.string()),
    origin: v.optional(v.string()),
    createdAt: v.number(),
    expiresAt: v.number(),
    revokedAt: v.optional(v.number()),
    lastSeenAt: v.number(),
  })
    .index("by_token_hash", ["tokenHash"])
    .index("by_admin_active", ["adminId", "revokedAt"]),

  adminDevices: defineTable({
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    label: v.optional(v.string()),
    allowedOrigin: v.string(),
    status: v.union(v.literal("active"), v.literal("revoked")),
    enrolledAt: v.number(),
    lastUsedAt: v.number(),
    revokedAt: v.optional(v.number()),
    revokedReason: v.optional(v.string()),
  })
    .index("by_admin_status", ["adminId", "status"])
    .index("by_device_id", ["deviceId"]),

  adminDeviceChallenges: defineTable({
    username: v.string(),
    deviceId: v.string(),
    publicKeyJwk: v.string(),
    origin: v.string(),
    purpose: deviceChallengePurposeValidator,
    challenge: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_expires_at", ["expiresAt"]),

  adminOperationChallenges: defineTable({
    sessionId: v.id("adminSessions"),
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    origin: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    challenge: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_session", ["sessionId"])
    .index("by_expires_at", ["expiresAt"]),

  adminOperationGrants: defineTable({
    grantHash: v.string(),
    sessionId: v.id("adminSessions"),
    adminId: v.id("adminUsers"),
    deviceId: v.string(),
    origin: v.string(),
    operation: v.string(),
    argsHash: v.string(),
    expiresAt: v.number(),
    usedAt: v.optional(v.number()),
    createdAt: v.number(),
  })
    .index("by_grant_hash", ["grantHash"])
    .index("by_session", ["sessionId"])
    .index("by_expires_at", ["expiresAt"]),

  adminLoginAttempts: defineTable({
    username: v.string(),
    attemptCount: v.number(),
    windowStartAt: v.number(),
    lockedUntil: v.optional(v.number()),
    updatedAt: v.number(),
  }).index("by_username", ["username"]),
});
