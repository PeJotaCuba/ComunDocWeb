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
} from "./lib/ephemeridesRules";

export interface PublicEphemerisItem {
  _id: string;
  month: number;
  day: number;
  monthDay: string;
  year?: number;
  title: string;
  text: string;
  source?: string;
  revision: number;
  updatedAt: number;
}

function toPublicEphemeris(row: Doc<"ephemerides">): PublicEphemerisItem {
  return {
    _id: row._id,
    month: row.month,
    day: row.day,
    monthDay: row.monthDay,
    ...(row.year !== undefined ? { year: row.year } : {}),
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

/**
 * Metadato ligero para validar caché offline de efemérides en Android.
 */
export const getMeta = query({
  args: {},
  handler: async (ctx) => {
    const meta = await readEphemerisMeta(ctx);
    return {
      revision: meta.revision,
      publishedCount: meta.publishedCount,
      timeZone: EPHEMERIS_TIMEZONE,
      updatedAt: meta.updatedAt,
    };
  },
});

/**
 * Devuelve las efemérides publicadas para la fecha civil de HOY en America/Havana.
 * Nunca utiliza el corte UTC para evitar desfases nocturnos en Cuba.
 */
export const getToday = query({
  args: {},
  handler: async (ctx) => {
    const today = getHavanaCivilDate();
    const [meta, rows] = await Promise.all([
      readEphemerisMeta(ctx),
      ctx.db
        .query("ephemerides")
        .withIndex("by_month_day_status", (q) =>
          q.eq("monthDay", today.monthDay).eq("status", "publicado"),
        )
        .collect(),
    ]);

    const items = rows.sort(compareEphemerides).map(toPublicEphemeris);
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
 * Devuelve las efemérides publicadas para un mes/día civil exacto (acepta 29 de febrero).
 */
export const getByDate = query({
  args: {
    month: v.number(),
    day: v.number(),
  },
  handler: async (ctx, args) => {
    if (!isValidEphemerisDate(args.month, args.day)) {
      throw new ConvexError({
        code: "INVALID_DATE",
        message: `Fecha inválida (${args.day}/${args.month}). Mes 1–12 y día acorde al calendario (incluye 29 de febrero).`,
      });
    }
    const monthDay = formatMonthDay(args.month, args.day);
    const [meta, rows] = await Promise.all([
      readEphemerisMeta(ctx),
      ctx.db
        .query("ephemerides")
        .withIndex("by_month_day_status", (q) =>
          q.eq("monthDay", monthDay).eq("status", "publicado"),
        )
        .collect(),
    ]);

    const items = rows.sort(compareEphemerides).map(toPublicEphemeris);
    return {
      date: {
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
 * Devuelve todas las efemérides publicadas de un mes en orden determinista.
 */
export const listByMonth = query({
  args: {
    month: v.number(),
  },
  handler: async (ctx, args) => {
    if (!Number.isInteger(args.month) || args.month < 1 || args.month > 12) {
      throw new ConvexError({
        code: "INVALID_MONTH",
        message: "El mes debe ser un entero entre 1 y 12.",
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

    const items = rows.sort(compareEphemerides).map(toPublicEphemeris);
    return {
      month: args.month,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      items,
    };
  },
});

/**
 * Sincronización compacta anual para caché offline en Android.
 * Si `sinceRevision` coincide con la revisión vigente devuelve lista vacía con `upToDate: true`.
 */
export const listAllPublishedCompact = query({
  args: {
    sinceRevision: v.optional(v.number()),
  },
  handler: async (ctx, args) => {
    const meta = await readEphemerisMeta(ctx);
    if (args.sinceRevision !== undefined && args.sinceRevision === meta.revision) {
      return {
        upToDate: true,
        revision: meta.revision,
        updatedAt: meta.updatedAt,
        count: meta.publishedCount,
        timeZone: EPHEMERIS_TIMEZONE,
        items: [] as PublicEphemerisItem[],
      };
    }

    const rows = await ctx.db
      .query("ephemerides")
      .withIndex("by_status", (q) => q.eq("status", "publicado"))
      .collect();

    const items = rows.sort(compareEphemerides).map(toPublicEphemeris);
    return {
      upToDate: false,
      revision: meta.revision,
      updatedAt: meta.updatedAt,
      count: items.length,
      timeZone: EPHEMERIS_TIMEZONE,
      items,
    };
  },
});
