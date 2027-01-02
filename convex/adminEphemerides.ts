import { ConvexError, v } from "convex/values";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  contentStatusValidator,
  ephemerisKindValidator,
  ephemerisRecurrenceValidator,
} from "./schema";
import { requireAdminSession, requirePrivilegedMutation } from "./lib/authGuard";
import {
  compareEphemerides,
  computeEphemerisContentHash,
  EPHEMERIS_TIMEZONE,
  formatMonthDay,
  getHavanaCivilDate,
  isValidEphemerisDate,
  isValidEphemerisYear,
  MAX_EPHEMERIS_IMPORT_BATCH,
  normalizeEphemerisKeyText,
  validateEphemerisInput,
  type EphemerisKind,
  type EphemerisRecurrenceRule,
  type EphemerisStatus,
} from "./lib/ephemeridesRules";

const ephemerisImportItemValidator = v.object({
  month: v.number(),
  day: v.number(),
  year: v.optional(v.number()),
  kind: v.optional(ephemerisKindValidator),
  recurrence: v.optional(ephemerisRecurrenceValidator),
  title: v.string(),
  text: v.string(),
  source: v.optional(v.string()),
  status: v.optional(contentStatusValidator),
});

async function recalcAndBumpMeta(ctx: MutationCtx, now: number): Promise<{
  revision: number;
  totalCount: number;
  publishedCount: number;
  updatedAt: number;
}> {
  const [existingMeta, allRows] = await Promise.all([
    ctx.db
      .query("ephemerisMeta")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique(),
    ctx.db.query("ephemerides").collect(),
  ]);

  const totalCount = allRows.length;
  const publishedCount = allRows.reduce(
    (acc, row) => acc + (row.status === "publicado" ? 1 : 0),
    0,
  );
  const nextRevision = (existingMeta?.revision ?? 0) + 1;

  if (existingMeta) {
    await ctx.db.patch(existingMeta._id, {
      revision: nextRevision,
      totalCount,
      publishedCount,
      updatedAt: now,
    });
  } else {
    await ctx.db.insert("ephemerisMeta", {
      key: "global",
      revision: nextRevision,
      totalCount,
      publishedCount,
      updatedAt: now,
    });
  }

  return {
    revision: nextRevision,
    totalCount,
    publishedCount,
    updatedAt: now,
  };
}

async function readAdminSummary(ctx: QueryCtx) {
  const [meta, allRows] = await Promise.all([
    ctx.db
      .query("ephemerisMeta")
      .withIndex("by_key", (q) => q.eq("key", "global"))
      .unique(),
    ctx.db.query("ephemerides").collect(),
  ]);

  const countsByMonth = Array.from({ length: 12 }, () => 0);
  const daysCovered = new Set<string>();
  let publishedCount = 0;
  let draftCount = 0;
  let archivedCount = 0;
  let commemorationCount = 0;
  let historicalCount = 0;

  for (const row of allRows) {
    if (row.month >= 1 && row.month <= 12) {
      countsByMonth[row.month - 1] = (countsByMonth[row.month - 1] ?? 0) + 1;
    }
    daysCovered.add(row.monthDay);
    if (row.status === "publicado") publishedCount += 1;
    else if (row.status === "borrador") draftCount += 1;
    else if (row.status === "archivado") archivedCount += 1;
    if (row.kind === "national_commemoration") commemorationCount += 1;
    else historicalCount += 1;
  }

  return {
    revision: meta?.revision ?? 0,
    totalCount: allRows.length,
    publishedCount,
    draftCount,
    archivedCount,
    commemorationCount,
    historicalCount,
    countsByMonth,
    daysCoveredCount: daysCovered.size,
    todayHavana: getHavanaCivilDate(),
    timeZone: EPHEMERIS_TIMEZONE,
    updatedAt: meta?.updatedAt ?? 0,
  };
}

/**
 * Resumen administrativo real del catálogo de efemérides.
 */
export const getSummary = query({
  args: { sessionToken: v.string() },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);
    return readAdminSummary(ctx);
  },
});

/**
 * Listado administrativo con filtros opcionales por mes, día, estado y búsqueda libre.
 */
export const list = query({
  args: {
    sessionToken: v.string(),
    month: v.optional(v.number()),
    day: v.optional(v.number()),
    statusFilter: v.optional(contentStatusValidator),
    search: v.optional(v.string()),
    limit: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);

    let rows;
    if (args.month !== undefined && args.day !== undefined) {
      if (!isValidEphemerisDate(args.month, args.day)) {
        return {
          items: [],
          totalMatched: 0,
          dayCountsInMonth: {} as Record<number, number>,
        };
      }
      const monthDay = formatMonthDay(args.month, args.day);
      rows = await ctx.db
        .query("ephemerides")
        .withIndex("by_month_day", (q) => q.eq("monthDay", monthDay))
        .collect();
    } else {
      rows = await ctx.db.query("ephemerides").collect();
    }

    const dayCountsInMonth: Record<number, number> = {};
    if (args.month !== undefined && args.month >= 1 && args.month <= 12) {
      const monthSource =
        args.day !== undefined
          ? await ctx.db.query("ephemerides").collect()
          : rows;
      for (const r of monthSource) {
        if (r.month === args.month) {
          dayCountsInMonth[r.day] = (dayCountsInMonth[r.day] ?? 0) + 1;
        }
      }
    }

    const normalizedSearch = args.search ? normalizeEphemerisKeyText(args.search) : "";
    const filtered = rows
      .filter((row) => {
        if (args.month !== undefined && row.month !== args.month) return false;
        if (args.day !== undefined && row.day !== args.day) return false;
        if (args.statusFilter !== undefined && row.status !== args.statusFilter) return false;
        if (normalizedSearch.length > 0) {
          const haystack = normalizeEphemerisKeyText(
            `${row.title} ${row.text} ${row.source ?? ""} ${row.year ?? ""} ${row.monthDay}`,
          );
          if (!haystack.includes(normalizedSearch)) return false;
        }
        return true;
      })
      .sort(compareEphemerides);

    const maxItems = Math.min(Math.max(args.limit ?? 500, 1), 1500);
    return {
      items: filtered.slice(0, maxItems),
      totalMatched: filtered.length,
      dayCountsInMonth,
    };
  },
});

/**
 * Devuelve cuántas efemérides existentes serían afectadas en un reemplazo explícito por mes o año histórico.
 */
export const previewScopeCount = query({
  args: {
    sessionToken: v.string(),
    scope: v.union(v.literal("month"), v.literal("year")),
    targetMonth: v.optional(v.number()),
    targetYear: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    await requireAdminSession(ctx, args.sessionToken);

    if (args.scope === "month") {
      if (
        args.targetMonth === undefined ||
        !Number.isInteger(args.targetMonth) ||
        args.targetMonth < 1 ||
        args.targetMonth > 12
      ) {
        throw new ConvexError({
          code: "INVALID_MONTH",
          message: "Selecciona un mes válido entre 1 y 12.",
        });
      }
      const allRows = await ctx.db.query("ephemerides").collect();
      const count = allRows.filter((row) => row.month === args.targetMonth).length;
      return { scope: "month" as const, targetMonth: args.targetMonth, existingCount: count };
    }

    if (args.targetYear === undefined || !isValidEphemerisYear(args.targetYear)) {
      throw new ConvexError({
        code: "INVALID_YEAR",
        message: "Indica un año histórico válido para calcular el ámbito.",
      });
    }
    const allRows = await ctx.db.query("ephemerides").collect();
    const count = allRows.filter((row) => row.year === args.targetYear).length;
    return { scope: "year" as const, targetYear: args.targetYear, existingCount: count };
  },
});

/**
 * Crea una efeméride individual protegida por DeviceAuth + operationGrant.
 */
export const createEphemeris = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    month: v.number(),
    day: v.number(),
    year: v.optional(v.number()),
    kind: v.optional(ephemerisKindValidator),
    recurrence: v.optional(ephemerisRecurrenceValidator),
    title: v.string(),
    text: v.string(),
    source: v.optional(v.string()),
    status: v.optional(contentStatusValidator),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminEphemerides:createEphemeris",
      args,
    });

    const validation = validateEphemerisInput({
      month: args.month,
      day: args.day,
      year: args.year,
      kind: args.kind,
      recurrence: args.recurrence,
      title: args.title,
      text: args.text,
      source: args.source,
      status: args.status ?? "publicado",
    });
    if (!validation.ok || !validation.normalized) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: validation.errors.join(" "),
      });
    }

    const entry = validation.normalized;
    const duplicate = await ctx.db
      .query("ephemerides")
      .withIndex("by_stable_key", (q) => q.eq("stableKey", entry.stableKey))
      .first();
    if (duplicate) {
      throw new ConvexError({
        code: "DUPLICATE_EPHEMERIS",
        message: "Ya existe una efeméride con la misma fecha, año y título normalizado.",
      });
    }

    const now = Date.now();
    const contentHash = await computeEphemerisContentHash(entry);
    const id = await ctx.db.insert("ephemerides", {
      month: entry.month,
      day: entry.day,
      monthDay: entry.monthDay,
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      ...(entry.kind !== "ephemeris" ? { kind: entry.kind } : {}),
      ...(entry.recurrence ? { recurrence: entry.recurrence } : {}),
      title: entry.title,
      text: entry.text,
      ...(entry.source ? { source: entry.source } : {}),
      stableKey: entry.stableKey,
      contentHash,
      sortKeyYear: entry.sortKeyYear,
      status: entry.status,
      revision: 1,
      createdAt: now,
      updatedAt: now,
    });

    const meta = await recalcAndBumpMeta(ctx, now);
    return { id, revision: meta.revision };
  },
});

/**
 * Actualiza una efeméride existente protegida por DeviceAuth + operationGrant.
 */
export const updateEphemeris = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    ephemerisId: v.id("ephemerides"),
    month: v.number(),
    day: v.number(),
    year: v.optional(v.number()),
    kind: v.optional(ephemerisKindValidator),
    recurrence: v.optional(ephemerisRecurrenceValidator),
    title: v.string(),
    text: v.string(),
    source: v.optional(v.string()),
    status: contentStatusValidator,
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminEphemerides:updateEphemeris",
      args,
    });

    const existing = await ctx.db.get(args.ephemerisId);
    if (!existing) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "La efeméride seleccionada ya no existe.",
      });
    }

    const validation = validateEphemerisInput({
      month: args.month,
      day: args.day,
      year: args.year,
      kind: args.kind ?? existing.kind,
      recurrence: args.recurrence,
      title: args.title,
      text: args.text,
      source: args.source,
      status: args.status,
    });
    if (!validation.ok || !validation.normalized) {
      throw new ConvexError({
        code: "INVALID_INPUT",
        message: validation.errors.join(" "),
      });
    }

    const entry = validation.normalized;
    const collision = await ctx.db
      .query("ephemerides")
      .withIndex("by_stable_key", (q) => q.eq("stableKey", entry.stableKey))
      .first();
    if (collision && collision._id !== existing._id) {
      throw new ConvexError({
        code: "DUPLICATE_EPHEMERIS",
        message: "Otra efeméride ya ocupa esa misma fecha, año y título normalizado.",
      });
    }

    const now = Date.now();
    const contentHash = await computeEphemerisContentHash(entry);
    await ctx.db.patch(existing._id, {
      month: entry.month,
      day: entry.day,
      monthDay: entry.monthDay,
      year: entry.year,
      kind: entry.kind !== "ephemeris" ? entry.kind : undefined,
      recurrence: entry.recurrence,
      title: entry.title,
      text: entry.text,
      source: entry.source,
      stableKey: entry.stableKey,
      contentHash,
      sortKeyYear: entry.sortKeyYear,
      status: entry.status,
      revision: existing.revision + 1,
      updatedAt: now,
    });

    const meta = await recalcAndBumpMeta(ctx, now);
    return { id: existing._id, revision: meta.revision };
  },
});

/**
 * Elimina una efeméride individual protegida por DeviceAuth + operationGrant.
 */
export const deleteEphemeris = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    ephemerisId: v.id("ephemerides"),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminEphemerides:deleteEphemeris",
      args,
    });

    const existing = await ctx.db.get(args.ephemerisId);
    if (!existing) {
      throw new ConvexError({
        code: "NOT_FOUND",
        message: "La efeméride indicada ya no existe.",
      });
    }

    await ctx.db.delete(args.ephemerisId);
    const meta = await recalcAndBumpMeta(ctx, Date.now());
    return { removed: true, revision: meta.revision };
  },
});

/**
 * Importación atómica de efemérides desde TXT ya validado en el panel.
 * - Modo "upsert" (predeterminado): crea nuevas, actualiza modificadas, omite idénticas; nunca borra fechas ajenas.
 * - Modo "replace_month" / "replace_year": exige expectedDeleteCount exacto verificado server-side
 *   y solo reemplaza registros dentro de ese ámbito explícito.
 */
export const importEphemeridesBatch = mutation({
  args: {
    sessionToken: v.string(),
    operationGrant: v.optional(v.string()),
    mode: v.union(
      v.literal("upsert"),
      v.literal("replace_month"),
      v.literal("replace_year"),
    ),
    targetMonth: v.optional(v.number()),
    targetYear: v.optional(v.number()),
    expectedDeleteCount: v.optional(v.number()),
    items: v.array(ephemerisImportItemValidator),
  },
  handler: async (ctx, args) => {
    await requirePrivilegedMutation(ctx, {
      sessionToken: args.sessionToken,
      operationGrant: args.operationGrant,
      operation: "adminEphemerides:importEphemeridesBatch",
      args,
    });

    if (args.items.length === 0) {
      throw new ConvexError({
        code: "EMPTY_BATCH",
        message: "No hay efemérides válidas para importar.",
      });
    }
    if (args.items.length > MAX_EPHEMERIS_IMPORT_BATCH) {
      throw new ConvexError({
        code: "BATCH_LIMIT_EXCEEDED",
        message: `Máximo ${MAX_EPHEMERIS_IMPORT_BATCH} efemérides por importación atómica.`,
      });
    }

    if (args.mode === "replace_month") {
      if (
        args.targetMonth === undefined ||
        !Number.isInteger(args.targetMonth) ||
        args.targetMonth < 1 ||
        args.targetMonth > 12
      ) {
        throw new ConvexError({
          code: "INVALID_MONTH",
          message: "Debes indicar un mes válido (1–12) para reemplazar.",
        });
      }
      if (args.expectedDeleteCount === undefined || !Number.isInteger(args.expectedDeleteCount)) {
        throw new ConvexError({
          code: "CONFIRMATION_REQUIRED",
          message: "Confirma la cantidad exacta de efemérides del mes que serán reemplazadas.",
        });
      }
    }

    if (args.mode === "replace_year") {
      if (args.targetYear === undefined || !isValidEphemerisYear(args.targetYear)) {
        throw new ConvexError({
          code: "INVALID_YEAR",
          message: "Debes indicar un año histórico válido para reemplazar.",
        });
      }
      if (args.expectedDeleteCount === undefined || !Number.isInteger(args.expectedDeleteCount)) {
        throw new ConvexError({
          code: "CONFIRMATION_REQUIRED",
          message: "Confirma la cantidad exacta de efemérides del año que serán reemplazadas.",
        });
      }
    }

    // Validación completa previa antes de escribir nada (atomicidad garantizada)
    const normalizedItems: Array<{
      month: number;
      day: number;
      monthDay: string;
      year?: number;
      kind: EphemerisKind;
      recurrence?: EphemerisRecurrenceRule;
      title: string;
      text: string;
      source?: string;
      status: EphemerisStatus;
      stableKey: string;
      sortKeyYear: number;
      contentHash: string;
    }> = [];
    const seenBatchKeys = new Map<string, string>();

    for (let i = 0; i < args.items.length; i += 1) {
      const raw = args.items[i]!;
      const validation = validateEphemerisInput({
        month: raw.month,
        day: raw.day,
        year: raw.year,
        kind: raw.kind,
        recurrence: raw.recurrence,
        title: raw.title,
        text: raw.text,
        source: raw.source,
        status: raw.status ?? "publicado",
      });
      if (!validation.ok || !validation.normalized) {
        throw new ConvexError({
          code: "INVALID_INPUT",
          message: `Registro #${i + 1}: ${validation.errors.join(" ")}`,
        });
      }

      const entry = validation.normalized;
      if (args.mode === "replace_month" && entry.month !== args.targetMonth) {
        throw new ConvexError({
          code: "SCOPE_ITEM_MISMATCH",
          message: `El registro #${i + 1} (${entry.monthDay}) no pertenece al mes seleccionado (${args.targetMonth}).`,
        });
      }
      if (args.mode === "replace_year" && entry.year !== args.targetYear) {
        throw new ConvexError({
          code: "SCOPE_ITEM_MISMATCH",
          message: `El registro #${i + 1} (${entry.monthDay}) no pertenece al año histórico seleccionado (${args.targetYear}).`,
        });
      }

      const contentHash = await computeEphemerisContentHash(entry);
      const prevHash = seenBatchKeys.get(entry.stableKey);
      if (prevHash !== undefined) {
        if (prevHash === contentHash) continue; // Idempotencia ante duplicado exacto
        throw new ConvexError({
          code: "DUPLICATE_IN_BATCH",
          message: `Clave duplicada con distinto contenido dentro del lote (${entry.monthDay} · "${entry.title}").`,
        });
      }
      seenBatchKeys.set(entry.stableKey, contentHash);
      normalizedItems.push({ ...entry, contentHash });
    }

    const now = Date.now();
    let created = 0;
    let updated = 0;
    let skipped = 0;
    let deleted = 0;

    if (args.mode === "replace_month" || args.mode === "replace_year") {
      const allRows = await ctx.db.query("ephemerides").collect();
      const scopeRows = allRows.filter((row) =>
        args.mode === "replace_month"
          ? row.month === args.targetMonth
          : row.year === args.targetYear,
      );

      if (scopeRows.length !== args.expectedDeleteCount) {
        throw new ConvexError({
          code: "SCOPE_COUNT_MISMATCH",
          message: `El ámbito cambió (había ${args.expectedDeleteCount} y ahora hay ${scopeRows.length}). Actualiza la vista previa y confirma de nuevo.`,
        });
      }

      for (const row of scopeRows) {
        await ctx.db.delete(row._id);
        deleted += 1;
      }

      for (const item of normalizedItems) {
        await ctx.db.insert("ephemerides", {
          month: item.month,
          day: item.day,
          monthDay: item.monthDay,
          ...(item.year !== undefined ? { year: item.year } : {}),
          ...(item.kind !== "ephemeris" ? { kind: item.kind } : {}),
          ...(item.recurrence ? { recurrence: item.recurrence } : {}),
          title: item.title,
          text: item.text,
          ...(item.source ? { source: item.source } : {}),
          stableKey: item.stableKey,
          contentHash: item.contentHash,
          sortKeyYear: item.sortKeyYear,
          status: item.status,
          revision: 1,
          createdAt: now,
          updatedAt: now,
        });
        created += 1;
      }
    } else {
      for (const item of normalizedItems) {
        const existing = await ctx.db
          .query("ephemerides")
          .withIndex("by_stable_key", (q) => q.eq("stableKey", item.stableKey))
          .first();
        if (!existing) {
          await ctx.db.insert("ephemerides", {
            month: item.month,
            day: item.day,
            monthDay: item.monthDay,
            ...(item.year !== undefined ? { year: item.year } : {}),
            ...(item.kind !== "ephemeris" ? { kind: item.kind } : {}),
            ...(item.recurrence ? { recurrence: item.recurrence } : {}),
            title: item.title,
            text: item.text,
            ...(item.source ? { source: item.source } : {}),
            stableKey: item.stableKey,
            contentHash: item.contentHash,
            sortKeyYear: item.sortKeyYear,
            status: item.status,
            revision: 1,
            createdAt: now,
            updatedAt: now,
          });
          created += 1;
        } else if (existing.contentHash === item.contentHash) {
          skipped += 1;
        } else {
          await ctx.db.patch(existing._id, {
            month: item.month,
            day: item.day,
            monthDay: item.monthDay,
            year: item.year,
            kind: item.kind !== "ephemeris" ? item.kind : undefined,
            recurrence: item.recurrence,
            title: item.title,
            text: item.text,
            source: item.source,
            stableKey: item.stableKey,
            contentHash: item.contentHash,
            sortKeyYear: item.sortKeyYear,
            status: item.status,
            revision: existing.revision + 1,
            updatedAt: now,
          });
          updated += 1;
        }
      }
    }

    const meta =
      created > 0 || updated > 0 || deleted > 0
        ? await recalcAndBumpMeta(ctx, now)
        : await readAdminSummary(ctx);

    return {
      mode: args.mode,
      created,
      updated,
      skipped,
      deleted,
      revision: meta.revision,
      totalCount: meta.totalCount,
      publishedCount: meta.publishedCount,
    };
  },
});
