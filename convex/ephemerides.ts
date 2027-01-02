import { ConvexError, v } from "convex/values";
import { query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import type { QueryCtx } from "./_generated/server";
import {
  compareEphemerides,
  EPHEMERIS_TIMEZONE,
  formatMonthDay,
  getHavanaCivilDate,
  isValidEphemerisDate,
  isValidEphemerisYear,
  resolveEphemerisDateForYear,
  type EphemerisKind,
  type EphemerisRecurrenceRule,
} from "./lib/ephemeridesRules";

export interface PublicEphemerisItem {
  _id: string;
  month: number;
  day: number;
  monthDay: string;
  year?: number;
  kind: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  isMovable?: boolean;
  effectiveYear?: number;
  title: string;
  text: string;
  source?: string;
  revision: number;
  updatedAt: number;
}

function toPublicEphemeris(
  row: Doc<"ephemerides">,
  targetYear: number,
): PublicEphemerisItem {
  const kind: EphemerisKind = row.kind ?? "ephemeris";
  const resolved = resolveEphemerisDateForYear(
    { month: row.month, day: row.day, recurrence: row.recurrence },
    targetYear,
  );
  return {
    _id: row._id,
    month: resolved.month,
    day: resolved.day,
    monthDay: resolved.monthDay,
    ...(row.year !== undefined ? { year: row.year } : {}),
    kind,
    ...(row.recurrence
      ? {
          recurrence: row.recurrence,
          isMovable: true,
          ...(resolved.effectiveYear !== undefined
            ? { effectiveYear: resolved.effectiveYear }
            : {}),
        }
      : {}),
    title: row.title,
    text: row.text,
    ...(row.source ? { source: row.source } : {}),
    revision: row.revision,
    updatedAt: row.updatedAt,
  };
}

async function readEphemerisMeta(ctx: QueryCtx): Promise<{
  revision: number;
  publishedCount: number;
  updatedAt: number;
}> {
  const meta = await ctx.db
    .query("ephemerisMeta")
    .withIndex("by_key", (q) => q.eq("key", "global"))
    .unique();
  if (!meta) {
    return { revision: 0, publishedCount: 0, updatedAt: 0 };
  }
  return {
    revision: meta.revision,
    publishedCount: meta.publishedCount,
    updatedAt: meta.updatedAt,
  };
}

async function readPublishedForDate(
  ctx: QueryCtx,
  month: number,
  day: number,
  targetYear: number,
): Promise<PublicEphemerisItem[]> {
  const monthDay = formatMonthDay(month, day);
  // Consultamos tanto los registros fijos del mes/día como los del mes (para resolver fechas móviles
  // que puedan caer en otro día dentro de ese mismo mes según `targetYear`).
  const monthRows = await ctx.db
    .query("ephemerides")
    .withIndex("by_month_status", (q) =>
      q.eq("month", month).eq("status", "publicado"),
    )
    .collect();

  const resolvedItems: PublicEphemerisItem[] = [];
  for (const row of monthRows) {
    const item = toPublicEphemeris(row, targetYear);
    if (item.monthDay === monthDay) {
      resolvedItems.push(item);
    }
  }
  return resolvedItems.sort(compareEphemerides);
}

/**
 * Metadato ligero para validar caché offline de efemérides y conmemoraciones en Android.
 */
export const getMeta = query({
  args: {},
  handler: async (ctx) => {
    const meta = await readEphemerisMeta(ctx);
    const today = getHavanaCivilDate();
    return {
      revision: meta.revision,
      publishedCount: meta.publishedCount,
      timeZone: EPHEMERIS_TIMEZONE,
      currentYearHavana: today.year,
      updatedAt: meta.updatedAt,
    };
  },
});

/**
 * Devuelve conmemoraciones nacionales (primero) y efemérides publicadas para la fecha civil
 * de HOY en America/Havana. Las fechas móviles se resuelven para el año civil vigente.
 */
export const getToday = query({
  args: {},
  handler: async (ctx) => {
    const today = getHavanaCivilDate();
    const [meta, items] = await Promise.all([
      readEphemerisMeta(ctx),
      readPublishedForDate(ctx, today.month, today.day, today.year),
    ]);

    return {
      date: today,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      items,
    };
  },
});

/**
 * Devuelve conmemoraciones nacionales (primero) y efemérides publicadas para un mes/día civil exacto
 * (acepta 29 de febrero). Si se especifica `year`, resuelve fechas móviles para ese año; por defecto
 * usa el año civil actual en America/Havana.
 */
export const getByDate = query({
  args: {
    month: v.number(),
    day: v.number(),
    year: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!isValidEphemerisDate(args.month, args.day)) {
      throw new ConvexError({
        code: "INVALID_DATE",
        message: `Fecha inválida (${args.day}/${args.month}). Mes 1–12 y día acorde al calendario (incluye 29 de febrero).`,
      });
    }
    const targetYear = args.year ?? getHavanaCivilDate().year;
    if (!isValidEphemerisYear(targetYear)) {
      throw new ConvexError({
        code: "INVALID_YEAR",
        message: `Año inválido (${args.year}).`,
      });
    }
    const monthDay = formatMonthDay(args.month, args.day);
    const [meta, items] = await Promise.all([
      readEphemerisMeta(ctx),
      readPublishedForDate(ctx, args.month, args.day, targetYear),
    ]);

    return {
      date: {
        year: targetYear,
        month: args.month,
        day: args.day,
        monthDay,
        timeZone: EPHEMERIS_TIMEZONE,
      },
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      items,
    };
  },
});

/**
 * Devuelve todas las conmemoraciones y efemérides publicadas de un mes en orden determinista.
 */
export const listByMonth = query({
  args: {
    month: v.number(),
    year: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.month) || args.month < 1 || args.month > 12) {
      throw new ConvexError({
        code: "INVALID_MONTH",
        message: "El mes debe ser un entero entre 1 y 12.",
      });
    }
    const targetYear = args.year ?? getHavanaCivilDate().year;
    if (!isValidEphemerisYear(targetYear)) {
      throw new ConvexError({
        code: "INVALID_YEAR",
        message: `Año inválido (${args.year}).`,
      });
    }
    const [meta, rows] = await Promise.all([
      readEphemerisMeta(ctx),
      ctx.db
        .query("ephemerides")
        .withIndex("by_month_status", (q) =>
          q.eq("month", args.month).eq("status", "publicado"),
        )
        .collect(),
    ]);

    const items = rows
      .map((row) => toPublicEphemeris(row, targetYear))
      .sort(compareEphemerides);
    return {
      month: args.month,
      year: targetYear,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      items,
    };
  },
});

/**
 * Sincronización compacta anual para caché offline en Android.
 * Incluye `kind` ("national_commemoration" | "ephemeris") y `recurrence` en fechas móviles
 * para que Android recalcule fechas móviles offline ante cambio de año sin red.
 * Si `sinceRevision` coincide con la revisión vigente devuelve lista vacía con `upToDate: true`.
 */
export const listAllPublishedCompact = query({
  args: {
    sinceRevision: v.optional(v.number()),
    year: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const today = getHavanaCivilDate();
    const targetYear = args.year ?? today.year;
    if (!isValidEphemerisYear(targetYear)) {
      throw new ConvexError({
        code: "INVALID_YEAR",
        message: `Año inválido (${args.year}).`,
      });
    }
    const meta = await readEphemerisMeta(ctx);
    if (args.sinceRevision !== undefined && args.sinceRevision === meta.revision) {
      return {
        upToDate: true,
        revision: meta.revision,
        updatedAt: meta.updatedAt,
        count: meta.publishedCount,
        timeZone: EPHEMERIS_TIMEZONE,
        currentYearHavana: today.year,
        resolvedYear: targetYear,
        items: [] as PublicEphemerisItem[],
      };
    }

    const rows = await ctx.db
      .query("ephemerides")
      .withIndex("by_status", (q) => q.eq("status", "publicado"))
      .collect();

    const items = rows
      .map((row) => toPublicEphemeris(row, targetYear))
      .sort(compareEphemerides);
    return {
      upToDate: false,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      timeZone: EPHEMERIS_TIMEZONE,
      currentYearHavana: today.year,
      resolvedYear: targetYear,
      items,
    };
  },
});
