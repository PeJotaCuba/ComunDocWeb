/**
 * Reglas puras y parser dual de efemérides cubanas para ComunDoc.
 * Compatible con Convex V8, navegador y Node.js (sin dependencias de plataforma).
 */

export const EPHEMERIS_TIMEZONE = "America/Havana";
export const EPHEMERIS_NO_YEAR_SORT_KEY = 999999;

export const MIN_EPHEMERIS_YEAR = 1;
export const MAX_EPHEMERIS_YEAR = 2100;
export const MIN_EPHEMERIS_TITLE_LENGTH = 3;
export const MAX_EPHEMERIS_TITLE_LENGTH = 180;
export const MIN_EPHEMERIS_TEXT_LENGTH = 3;
export const MAX_EPHEMERIS_TEXT_LENGTH = 2000;
export const MAX_EPHEMERIS_SOURCE_LENGTH = 240;
export const MAX_EPHEMERIS_IMPORT_BATCH = 1500;
export const MAX_EPHEMERIS_IMPORT_BYTES = 1_500_000;

export type EphemerisStatus = "borrador" | "publicado" | "archivado";
export type EphemerisKind = "ephemeris" | "national_commemoration";
export type EphemerisWeekday =
  | "sunday"
  | "monday"
  | "tuesday"
  | "wednesday"
  | "thursday"
  | "friday"
  | "saturday";

export interface EphemerisRecurrenceRule {
  type: "nth_weekday";
  month: number;
  ordinal: number; // 1..5
  weekday: EphemerisWeekday;
  referenceYear?: number;
}

export type EphemerisTxtFormat = "auto" | "calendar_es" | "blocks" | "pipe";
export type DetectedEphemerisTxtFormat = "calendar_es" | "blocks" | "pipe" | "empty";
export type EphemerisImportMode = "upsert" | "replace_month" | "replace_year";

export const SPANISH_MONTH_NAMES = [
  "Enero",
  "Febrero",
  "Marzo",
  "Abril",
  "Mayo",
  "Junio",
  "Julio",
  "Agosto",
  "Septiembre",
  "Octubre",
  "Noviembre",
  "Diciembre",
] as const;

const DAYS_IN_MONTH: Readonly<Record<number, number>> = {
  1: 31,
  2: 29, // Soporta 29 de febrero permanentemente
  3: 31,
  4: 30,
  5: 31,
  6: 30,
  7: 31,
  8: 31,
  9: 30,
  10: 31,
  11: 30,
  12: 31,
};

const SPANISH_MONTH_LOOKUP: Readonly<Record<string, number>> = {
  enero: 1,
  ene: 1,
  febrero: 2,
  feb: 2,
  marzo: 3,
  mar: 3,
  abril: 4,
  abr: 4,
  mayo: 5,
  may: 5,
  junio: 6,
  jun: 6,
  julio: 7,
  jul: 7,
  agosto: 8,
  ago: 8,
  septiembre: 9,
  setiembre: 9,
  sep: 9,
  sept: 9,
  octubre: 10,
  oct: 10,
  noviembre: 11,
  nov: 11,
  diciembre: 12,
  dic: 12,
};

export interface HavanaCivilDate {
  year: number;
  month: number;
  day: number;
  monthDay: string;
  isoDate: string;
  timeZone: typeof EPHEMERIS_TIMEZONE;
}

export interface EphemerisNormalizedInput {
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  status: EphemerisStatus;
}

export interface EphemerisValidationResult {
  ok: boolean;
  errors: string[];
  normalized?: EphemerisNormalizedInput & {
    monthDay: string;
    kind: EphemerisKind;
    stableKey: string;
    sortKeyYear: number;
  };
}

export interface EphemerisSortable {
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  sortKeyYear?: number;
  title: string;
  stableKey?: string;
  _id?: string;
  id?: string;
}

export interface ParsedEphemerisEntry {
  lineNumber: number;
  month: number;
  day: number;
  monthDay: string;
  year?: number;
  kind: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string;
  stableKey: string;
  sortKeyYear: number;
  status: EphemerisStatus;
}

export interface EphemerisParseIssue {
  line: number;
  code:
    | "INVALID_FORMAT"
    | "INVALID_DATE"
    | "HEADER_DATE_MISMATCH"
    | "INVALID_YEAR"
    | "MISSING_DATE"
    | "MISSING_TITLE"
    | "MISSING_TEXT"
    | "LENGTH_EXCEEDED"
    | "DUPLICATE_IN_FILE_IDENTICAL"
    | "DUPLICATE_IN_FILE_CONFLICT"
    | "BATCH_LIMIT_EXCEEDED";
  message: string;
  rawLine?: string;
}

export interface EphemerisParseResult {
  detectedFormat: DetectedEphemerisTxtFormat;
  items: ParsedEphemerisEntry[];
  errors: EphemerisParseIssue[];
  warnings: EphemerisParseIssue[];
  totalBlocksOrLines: number;
  skippedIdenticalInFile: number;
}

export function getMaxDaysInMonth(month: number): number {
  return DAYS_IN_MONTH[month] ?? 0;
}

export function isValidEphemerisDate(month: number, day: number): boolean {
  if (!Number.isInteger(month) || !Number.isInteger(day)) return false;
  const maxDay = DAYS_IN_MONTH[month];
  if (!maxDay) return false;
  return day >= 1 && day <= maxDay;
}

export function formatMonthDay(month: number, day: number): string {
  return `${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

export function formatSpanishDateLabel(month: number, day: number): string {
  const monthName = SPANISH_MONTH_NAMES[month - 1] ?? `Mes ${month}`;
  return `${day} de ${monthName.toLowerCase()}`;
}

export function isValidEphemerisYear(year: number | undefined): boolean {
  if (year === undefined) return true;
  return Number.isInteger(year) && year >= MIN_EPHEMERIS_YEAR && year <= MAX_EPHEMERIS_YEAR;
}

const WEEKDAY_INDEX_MAP: Readonly<Record<EphemerisWeekday, number>> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};

const WEEKDAY_LABEL_ES: Readonly<Record<EphemerisWeekday, string>> = {
  sunday: "domingo",
  monday: "lunes",
  tuesday: "martes",
  wednesday: "miércoles",
  thursday: "jueves",
  friday: "viernes",
  saturday: "sábado",
};

const ORDINAL_LABEL_ES: Readonly<Record<number, string>> = {
  1: "primer",
  2: "segundo",
  3: "tercer",
  4: "cuarto",
  5: "quinto",
};

export function isValidEphemerisRecurrence(
  rule: EphemerisRecurrenceRule | undefined,
): boolean {
  if (!rule) return true;
  if (rule.type !== "nth_weekday") return false;
  if (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12) return false;
  if (!Number.isInteger(rule.ordinal) || rule.ordinal < 1 || rule.ordinal > 5) return false;
  if (!(rule.weekday in WEEKDAY_INDEX_MAP)) return false;
  if (rule.referenceYear !== undefined && !isValidEphemerisYear(rule.referenceYear)) {
    return false;
  }
  return true;
}

/**
 * Calcula de forma determinista (UTC puro, sin desfases locales) el N-ésimo día de la semana de un mes/año.
 * Ej.: segundo domingo de abril 2027 -> 2027-04-11; 2028 -> 2028-04-09.
 */
export function resolveNthWeekdayDate(
  year: number,
  rule: Pick<EphemerisRecurrenceRule, "month" | "ordinal" | "weekday">,
): { year: number; month: number; day: number; monthDay: string } | null {
  if (!isValidEphemerisYear(year)) return null;
  if (!Number.isInteger(rule.month) || rule.month < 1 || rule.month > 12) return null;
  if (!Number.isInteger(rule.ordinal) || rule.ordinal < 1 || rule.ordinal > 5) return null;
  const targetWd = WEEKDAY_INDEX_MAP[rule.weekday];
  if (targetWd === undefined) return null;

  const firstWd = new Date(Date.UTC(year, rule.month - 1, 1)).getUTCDay();
  const offset = (targetWd - firstWd + 7) % 7;
  const day = 1 + offset + (rule.ordinal - 1) * 7;
  const maxDayInYearMonth = new Date(Date.UTC(year, rule.month, 0)).getUTCDate();
  if (day < 1 || day > maxDayInYearMonth) return null;

  return {
    year,
    month: rule.month,
    day,
    monthDay: formatMonthDay(rule.month, day),
  };
}

export function formatRecurrenceLabelEs(rule: EphemerisRecurrenceRule): string {
  const ord = ORDINAL_LABEL_ES[rule.ordinal] ?? `${rule.ordinal}.º`;
  const wd = WEEKDAY_LABEL_ES[rule.weekday] ?? rule.weekday;
  const monthName = (SPANISH_MONTH_NAMES[rule.month - 1] ?? `mes ${rule.month}`).toLowerCase();
  return `${ord} ${wd} de ${monthName}`;
}

export function resolveEphemerisDateForYear(
  record: { month: number; day: number; recurrence?: EphemerisRecurrenceRule },
  targetYear: number,
): {
  month: number;
  day: number;
  monthDay: string;
  isMovable: boolean;
  effectiveYear?: number;
} {
  if (!record.recurrence) {
    return {
      month: record.month,
      day: record.day,
      monthDay: formatMonthDay(record.month, record.day),
      isMovable: false,
    };
  }
  const resolved = resolveNthWeekdayDate(targetYear, record.recurrence);
  if (!resolved) {
    return {
      month: record.month,
      day: record.day,
      monthDay: formatMonthDay(record.month, record.day),
      isMovable: true,
    };
  }
  return {
    month: resolved.month,
    day: resolved.day,
    monthDay: resolved.monthDay,
    isMovable: true,
    effectiveYear: targetYear,
  };
}

export function ephemerisKindSortRank(kind: EphemerisKind | undefined): number {
  return kind === "national_commemoration" ? 0 : 1;
}

/**
 * Obtiene la fecha civil actual en Cuba (America/Havana), nunca por corte UTC.
 */
export function getHavanaCivilDate(nowMs: number = Date.now()): HavanaCivilDate {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: EPHEMERIS_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(new Date(nowMs));
  const year = Number(parts.find((p) => p.type === "year")?.value ?? "2026");
  const month = Number(parts.find((p) => p.type === "month")?.value ?? "1");
  const day = Number(parts.find((p) => p.type === "day")?.value ?? "1");
  const monthDay = formatMonthDay(month, day);
  return {
    year,
    month,
    day,
    monthDay,
    isoDate: `${String(year).padStart(4, "0")}-${monthDay}`,
    timeZone: EPHEMERIS_TIMEZONE,
  };
}

/**
 * Normaliza texto para claves estables y búsquedas insensibles a tildes/mayúsculas.
 */
export function normalizeEphemerisKeyText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function normalizeEphemerisTitle(value: string): string {
  return value.replace(/\r\n?/g, " ").replace(/\s+/g, " ").trim();
}

export function normalizeEphemerisBody(value: string): string {
  return value
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((line) => line.replace(/[ \t]+$/g, ""))
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const TITLE_ABBREVIATIONS = new Set([
  "no",
  "nro",
  "num",
  "sr",
  "sra",
  "dr",
  "dra",
  "ing",
  "lic",
  "gral",
  "cmdte",
  "prof",
  "st",
  "sta",
  "ee",
  "uu",
  "p",
  "pp",
  "etc",
  "vol",
  "cap",
  "art",
]);

/**
 * Deriva un título determinista (<= 180 caracteres) a partir del texto literal
 * sin inventar palabras ni truncar nunca el campo `text` original.
 */
export function deriveDeterministicEphemerisTitle(rawText: string): string {
  const clean = normalizeEphemerisTitle(rawText);
  if (clean.length <= MAX_EPHEMERIS_TITLE_LENGTH) {
    return clean;
  }

  // 1) Preferir la primera oración completa (evitando cortar tras abreviaturas como "No." o "J.")
  let bestSentenceEnd = -1;
  for (let i = 20; i < Math.min(clean.length, MAX_EPHEMERIS_TITLE_LENGTH); i += 1) {
    const ch = clean[i]!;
    if ((ch === "." || ch === "!" || ch === "?") && clean[i + 1] === " ") {
      const before = clean.slice(0, i);
      const lastWordMatch = before.match(/([A-Za-zÁÉÍÓÚáéíóúÑñ]+)$/);
      const lastWord = lastWordMatch ? lastWordMatch[1]!.toLowerCase() : "";
      if (ch === "." && (lastWord.length === 1 || TITLE_ABBREVIATIONS.has(lastWord))) {
        continue;
      }
      const nextChar = clean[i + 2] ?? "";
      if (/[A-ZÁÉÍÓÚÑ0-9]/.test(nextChar)) {
        bestSentenceEnd = i + 1;
        break;
      }
    }
  }
  if (bestSentenceEnd >= 20 && bestSentenceEnd <= MAX_EPHEMERIS_TITLE_LENGTH) {
    return clean.slice(0, bestSentenceEnd).trim();
  }

  // 2) Preferir cláusula inicial cerrada en ";" si es legible y cabe en 180 caracteres
  const semicolonIdx = clean.indexOf(";");
  if (semicolonIdx >= 40 && semicolonIdx <= MAX_EPHEMERIS_TITLE_LENGTH) {
    return clean.slice(0, semicolonIdx).trim();
  }

  // 3) Último recurso: corte limpio en límite de palabra <= 177 + "..."
  const maxPrefix = MAX_EPHEMERIS_TITLE_LENGTH - 3;
  const slice = clean.slice(0, maxPrefix);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= 40 ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:.\-–—\s]+$/, "").trim()}...`;
}

/**
 * Indica si conviene mostrar `title` separado de `text` en la interfaz.
 * Evita duplicación visual cuando el título es igual o un prefijo determinista del texto.
 */
export function shouldShowSeparateEphemerisTitle(title: string, text: string): boolean {
  const normTitle = normalizeEphemerisKeyText(title);
  const normText = normalizeEphemerisKeyText(text);
  if (!normTitle || normTitle === normText) return false;

  const trimmedTitle = normalizeEphemerisTitle(title);
  if (trimmedTitle.endsWith("...") || trimmedTitle.endsWith("…")) {
    const withoutEllipsis = normalizeEphemerisKeyText(
      trimmedTitle.replace(/(?:\.{3}|…)\s*$/, ""),
    );
    if (withoutEllipsis.length >= 20 && normText.startsWith(withoutEllipsis)) {
      return false;
    }
  }

  if (normTitle.length >= 40 && normText.startsWith(normTitle)) {
    return false;
  }

  return true;
}

export function buildEphemerisStableKey(params: {
  month: number;
  day: number;
  year?: number;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
}): string {
  const kind = params.kind ?? "ephemeris";
  const normTitle = normalizeEphemerisKeyText(params.title);
  if (kind === "national_commemoration") {
    if (params.recurrence) {
      const monthStr = String(params.recurrence.month).padStart(2, "0");
      return `nat|nth:${monthStr}:${params.recurrence.ordinal}:${params.recurrence.weekday}|${normTitle}`;
    }
    return `nat|${formatMonthDay(params.month, params.day)}|${normTitle}`;
  }
  const yearToken = params.year !== undefined ? String(params.year) : "";
  return `${formatMonthDay(params.month, params.day)}|${yearToken}|${normTitle}`;
}

export function serializeEphemerisContentCanonical(input: EphemerisNormalizedInput): string {
  const base: unknown[] = [
    formatMonthDay(input.month, input.day),
    input.year ?? null,
    normalizeEphemerisTitle(input.title),
    normalizeEphemerisBody(input.text),
    input.source ? normalizeEphemerisTitle(input.source) : null,
    input.status,
  ];
  const kind = input.kind ?? "ephemeris";
  // Conserva hash idéntico para registros históricos heredados (sin kind/recurrence)
  if (kind !== "ephemeris" || input.recurrence) {
    base.push(kind);
    base.push(
      input.recurrence
        ? [
            input.recurrence.type,
            input.recurrence.month,
            input.recurrence.ordinal,
            input.recurrence.weekday,
            input.recurrence.referenceYear ?? null,
          ]
        : null,
    );
  }
  return JSON.stringify(base);
}

/**
 * SHA-256 hexadecimal usando Web Crypto estándar (Convex V8, navegador y Node 20+).
 */
export async function computeEphemerisContentHash(
  input: EphemerisNormalizedInput,
): Promise<string> {
  const canonical = serializeEphemerisContentCanonical(input);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  const view = new Uint8Array(digest);
  let hex = "";
  for (let i = 0; i < view.length; i += 1) {
    hex += view[i]!.toString(16).padStart(2, "0");
  }
  return hex;
}

export function sortKeyForYear(year: number | undefined): number {
  return year !== undefined ? year : EPHEMERIS_NO_YEAR_SORT_KEY;
}

/**
 * Orden determinista: mes asc -> día asc -> conmemoración nacional SIEMPRE primero ->
 * año histórico asc (sin año al final) -> título -> clave -> id.
 */
export function compareEphemerides(a: EphemerisSortable, b: EphemerisSortable): number {
  if (a.month !== b.month) return a.month - b.month;
  if (a.day !== b.day) return a.day - b.day;
  const kindCmp = ephemerisKindSortRank(a.kind) - ephemerisKindSortRank(b.kind);
  if (kindCmp !== 0) return kindCmp;
  const yearA = a.sortKeyYear ?? sortKeyForYear(a.year);
  const yearB = b.sortKeyYear ?? sortKeyForYear(b.year);
  if (yearA !== yearB) return yearA - yearB;
  const titleCmp = normalizeEphemerisKeyText(a.title).localeCompare(
    normalizeEphemerisKeyText(b.title),
    "es",
  );
  if (titleCmp !== 0) return titleCmp;
  const keyA = a.stableKey ?? "";
  const keyB = b.stableKey ?? "";
  if (keyA !== keyB) return keyA.localeCompare(keyB);
  const idA = a._id ?? a.id ?? "";
  const idB = b._id ?? b.id ?? "";
  return idA.localeCompare(idB);
}

export function validateEphemerisInput(raw: {
  month: number;
  day: number;
  year?: number | null;
  kind?: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source?: string | null;
  status?: EphemerisStatus;
}): EphemerisValidationResult {
  const errors: string[] = [];
  const month = Number(raw.month);
  const day = Number(raw.day);
  const year =
    raw.year === undefined || raw.year === null ? undefined : Number(raw.year);
  const kind: EphemerisKind = raw.kind ?? "ephemeris";
  const recurrence = raw.recurrence;
  const title = normalizeEphemerisTitle(raw.title ?? "");
  const text = normalizeEphemerisBody(raw.text ?? "");
  const sourceClean = raw.source ? normalizeEphemerisTitle(raw.source) : undefined;
  const source = sourceClean && sourceClean.length > 0 ? sourceClean : undefined;
  const status: EphemerisStatus = raw.status ?? "publicado";

  if (!isValidEphemerisDate(month, day)) {
    errors.push(
      `Fecha inválida (${String(raw.day)}/${String(raw.month)}). Mes válido 1–12 y día acorde al calendario (incluye 29 de febrero).`,
    );
  }
  if (year !== undefined && !isValidEphemerisYear(year)) {
    errors.push(
      `Año histórico inválido (${String(raw.year)}). Debe ser un entero entre ${MIN_EPHEMERIS_YEAR} y ${MAX_EPHEMERIS_YEAR}.`,
    );
  }
  if (kind !== "ephemeris" && kind !== "national_commemoration") {
    errors.push("Tipo de registro inválido.");
  }
  if (recurrence !== undefined && !isValidEphemerisRecurrence(recurrence)) {
    errors.push("Regla de fecha móvil inválida.");
  }
  if (title.length < MIN_EPHEMERIS_TITLE_LENGTH) {
    errors.push(`El título debe tener al menos ${MIN_EPHEMERIS_TITLE_LENGTH} caracteres.`);
  } else if (title.length > MAX_EPHEMERIS_TITLE_LENGTH) {
    errors.push(`El título supera el máximo de ${MAX_EPHEMERIS_TITLE_LENGTH} caracteres.`);
  }
  if (text.length < MIN_EPHEMERIS_TEXT_LENGTH) {
    errors.push(`El texto debe tener al menos ${MIN_EPHEMERIS_TEXT_LENGTH} caracteres.`);
  } else if (text.length > MAX_EPHEMERIS_TEXT_LENGTH) {
    errors.push(`El texto supera el máximo de ${MAX_EPHEMERIS_TEXT_LENGTH} caracteres.`);
  }
  if (source && source.length > MAX_EPHEMERIS_SOURCE_LENGTH) {
    errors.push(`La fuente supera el máximo de ${MAX_EPHEMERIS_SOURCE_LENGTH} caracteres.`);
  }
  if (status !== "publicado" && status !== "borrador" && status !== "archivado") {
    errors.push("Estado editorial inválido.");
  }

  if (errors.length > 0) {
    return { ok: false, errors };
  }

  const normalized = {
    month,
    day,
    ...(year !== undefined ? { year } : {}),
    kind,
    ...(recurrence ? { recurrence } : {}),
    title,
    text,
    ...(source ? { source } : {}),
    status,
    monthDay: formatMonthDay(month, day),
    stableKey: buildEphemerisStableKey({ month, day, year, kind, recurrence, title }),
    sortKeyYear: sortKeyForYear(year),
  };
  return { ok: true, errors: [], normalized };
}

/**
 * Parsea una fecha civil de entrada ("29/02", "29-02", "28 de enero", "19/05/1895").
 */
export function parseEphemerisDateToken(raw: string): {
  month: number;
  day: number;
  embeddedYear?: number;
} | null {
  const cleaned = raw.trim().replace(/\.$/, "");
  if (!cleaned) return null;

  // DD/MM o DD-MM o DD/MM/YYYY
  const numeric = cleaned.match(/^(\d{1,2})\s*[/\-.]\s*(\d{1,2})(?:\s*[/\-.]\s*(\d{1,4}))?$/);
  if (numeric) {
    const day = Number(numeric[1]);
    const month = Number(numeric[2]);
    const embeddedYear = numeric[3] ? Number(numeric[3]) : undefined;
    if (!isValidEphemerisDate(month, day)) return null;
    if (embeddedYear !== undefined && !isValidEphemerisYear(embeddedYear)) return null;
    return { month, day, embeddedYear };
  }

  // "28 de enero" o "28 de enero de 1853"
  const spanish = cleaned
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .match(/^(\d{1,2})\s+de\s+([a-z]+)(?:\s+(?:de|del)\s+(\d{1,4}))?$/);
  if (spanish) {
    const day = Number(spanish[1]);
    const month = SPANISH_MONTH_LOOKUP[spanish[2]!];
    const embeddedYear = spanish[3] ? Number(spanish[3]) : undefined;
    if (!month || !isValidEphemerisDate(month, day)) return null;
    if (embeddedYear !== undefined && !isValidEphemerisYear(embeddedYear)) return null;
    return { month, day, embeddedYear };
  }

  return null;
}

function parseOptionalYearToken(raw: string): { ok: true; year?: number } | { ok: false } {
  const trimmed = raw.trim();
  if (
    !trimmed ||
    trimmed === "-" ||
    trimmed === "—" ||
    trimmed.toLowerCase() === "s/a" ||
    trimmed.toLowerCase() === "n/a" ||
    trimmed.toLowerCase() === "sin año" ||
    trimmed.toLowerCase() === "sin ano"
  ) {
    return { ok: true, year: undefined };
  }
  if (!/^\d{1,4}$/.test(trimmed)) return { ok: false };
  const year = Number(trimmed);
  if (!isValidEphemerisYear(year)) return { ok: false };
  return { ok: true, year };
}

function matchBlockField(
  line: string,
): { field: "date" | "year" | "title" | "text" | "source"; value: string } | null {
  const match = line.match(/^([A-Za-zÁÉÍÓÚáéíóúÑñ/ ]{2,18})\s*:\s*(.*)$/);
  if (!match) return null;
  const label = match[1]!
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  const value = match[2] ?? "";

  if (label === "dd/mm" || label === "fecha" || label === "dia/mes" || label === "dia") {
    return { field: "date", value };
  }
  if (label === "ano" || label === "year") {
    return { field: "year", value };
  }
  if (label === "titulo" || label === "title" || label === "hecho") {
    return { field: "title", value };
  }
  if (label === "texto" || label === "descripcion" || label === "detalle" || label === "text") {
    return { field: "text", value };
  }
  if (label === "fuente" || label === "source" || label === "referencia") {
    return { field: "source", value };
  }
  return null;
}

function splitPipeLineRespectingEscape(line: string): string[] {
  const cols: string[] = [];
  let current = "";
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i]!;
    if (ch === "\\" && line[i + 1] === "|") {
      current += "|";
      i += 1;
      continue;
    }
    if (ch === "|") {
      cols.push(current);
      current = "";
      continue;
    }
    current += ch;
  }
  cols.push(current);
  return cols;
}

function stripDiacriticsLower(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function matchCalendarMonthHeader(
  line: string,
): { matched: true; month: number | null; rawMonth: string } | null {
  const normalized = stripDiacriticsLower(line);
  const match = normalized.match(/^efemerides\s+de\s+([a-zñ]+)\s*:?$/);
  if (!match) return null;
  const rawMonth = match[1]!;
  const month = SPANISH_MONTH_LOOKUP[rawMonth] ?? null;
  return { matched: true, month, rawMonth };
}

function matchCalendarDayHeader(
  line: string,
): { matched: true; day: number; month: number | null; rawMonth: string } | null {
  const normalized = stripDiacriticsLower(line);
  const match = normalized.match(/^dia\s+(\d{1,2})\s+de\s+([a-zñ]+)\s*:?$/);
  if (!match) return null;
  const day = Number(match[1]);
  const rawMonth = match[2]!;
  const month = SPANISH_MONTH_LOOKUP[rawMonth] ?? null;
  return { matched: true, day, month, rawMonth };
}

const NATIONAL_COMMEMORATION_PREFIX_RE =
  /^conmemoraci(?:o|ó)n(?:es)?\s+nacional(?:es)?\s*:\s*(.*)$/i;

const ORDINAL_ES_LOOKUP: Readonly<Record<string, number>> = {
  primer: 1,
  primero: 1,
  primera: 1,
  segundo: 2,
  segunda: 2,
  tercer: 3,
  tercero: 3,
  tercera: 3,
  cuarto: 4,
  cuarta: 4,
  quinto: 5,
  quinta: 5,
};

const WEEKDAY_ES_LOOKUP: Readonly<Record<string, EphemerisWeekday>> = {
  domingo: "sunday",
  lunes: "monday",
  martes: "tuesday",
  miercoles: "wednesday",
  jueves: "thursday",
  viernes: "friday",
  sabado: "saturday",
};

/**
 * Extrae una regla de fecha móvil española (ej. "segundo domingo de abril; fecha de 2027").
 */
export function parseMovableDateRuleFromText(
  rawText: string,
): EphemerisRecurrenceRule | undefined {
  const normalized = stripDiacriticsLower(rawText);
  const match = normalized.match(
    /\b(primer|primero|primera|segundo|segunda|tercer|tercero|tercera|cuarto|cuarta|quinto|quinta)\s+(domingo|lunes|martes|miercoles|jueves|viernes|sabado)\s+de\s+([a-zñ]+)(?:\s*;\s*fecha\s+de\s+(\d{4}))?/,
  );
  if (!match) return undefined;
  const ordinal = ORDINAL_ES_LOOKUP[match[1]!];
  const weekday = WEEKDAY_ES_LOOKUP[match[2]!];
  const month = SPANISH_MONTH_LOOKUP[match[3]!];
  if (!ordinal || !weekday || !month) return undefined;
  const referenceYear = match[4] ? Number(match[4]) : undefined;
  if (referenceYear !== undefined && !isValidEphemerisYear(referenceYear)) {
    return undefined;
  }
  return {
    type: "nth_weekday",
    month,
    ordinal,
    weekday,
    ...(referenceYear !== undefined ? { referenceYear } : {}),
  };
}

function matchNationalCommemorationLine(line: string): { matched: true; body: string } | null {
  const match = line.match(NATIONAL_COMMEMORATION_PREFIX_RE);
  if (!match) return null;
  return { matched: true, body: (match[1] ?? "").trim() };
}

export function detectEphemeridesTxtFormat(rawText: string): DetectedEphemerisTxtFormat {
  const cleaned = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  let pipeHits = 0;
  let blockHits = 0;
  let calendarMonthHits = 0;
  let calendarDayHits = 0;
  let commemorationHits = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const monthHeader = matchCalendarMonthHeader(trimmed);
    if (monthHeader?.month) {
      calendarMonthHits += 1;
      continue;
    }
    const dayHeader = matchCalendarDayHeader(trimmed);
    if (dayHeader?.month) {
      calendarDayHits += 1;
      continue;
    }
    if (matchNationalCommemorationLine(trimmed)) {
      commemorationHits += 1;
      continue;
    }
    if (matchBlockField(trimmed)) {
      blockHits += 1;
    } else if (splitPipeLineRespectingEscape(trimmed).length >= 4) {
      pipeHits += 1;
    }
  }

  const calendarHits = calendarMonthHits + calendarDayHits + commemorationHits;
  if (
    (calendarDayHits > 0 || commemorationHits > 0) &&
    calendarHits >= blockHits &&
    calendarHits >= pipeHits
  ) {
    return "calendar_es";
  }
  if (calendarMonthHits > 0 && blockHits === 0 && pipeHits === 0) {
    return "calendar_es";
  }

  if (pipeHits === 0 && blockHits === 0) {
    const hasAnyContent = lines.some((l) => {
      const t = l.trim();
      return t.length > 0 && !t.startsWith("#") && !/^-{3,}$/.test(t);
    });
    return hasAnyContent ? "pipe" : "empty";
  }
  return blockHits >= pipeHits ? "blocks" : "pipe";
}

function parseCalendarEsContent(
  lines: string[],
  defaultStatus: EphemerisStatus,
): Omit<EphemerisParseResult, "detectedFormat"> {
  const items: ParsedEphemerisEntry[] = [];
  const errors: EphemerisParseIssue[] = [];
  const warnings: EphemerisParseIssue[] = [];
  const seenKeys = new Map<string, string>();
  let totalBlocksOrLines = 0;
  let skippedIdenticalInFile = 0;

  let currentMonthHeader: number | null = null;
  let currentDayMonth: number | null = null;
  let currentDay: number | null = null;
  let dayValid = false;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = lines[idx]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // 1) Encabezado mensual: "Efemérides de Enero"
    const monthHeader = matchCalendarMonthHeader(trimmed);
    if (monthHeader) {
      if (!monthHeader.month) {
        currentMonthHeader = null;
        currentDayMonth = null;
        currentDay = null;
        dayValid = false;
        errors.push({
          line: lineNum,
          code: "INVALID_DATE",
          message: `Mes no reconocido en encabezado "${trimmed}".`,
          rawLine: trimmed.slice(0, 140),
        });
      } else {
        currentMonthHeader = monthHeader.month;
        currentDayMonth = null;
        currentDay = null;
        dayValid = false;
      }
      continue;
    }

    // 2) Encabezado diario: "Día 1 de enero:" (acepta 29 de febrero)
    const dayHeader = matchCalendarDayHeader(trimmed);
    if (dayHeader) {
      if (!dayHeader.month || !isValidEphemerisDate(dayHeader.month, dayHeader.day)) {
        dayValid = false;
        currentDayMonth = null;
        currentDay = null;
        errors.push({
          line: lineNum,
          code: "INVALID_DATE",
          message: `Fecha inválida en encabezado "${trimmed}". Verifica mes y día (incluye 29 de febrero).`,
          rawLine: trimmed.slice(0, 140),
        });
        continue;
      }

      if (currentMonthHeader !== null && dayHeader.month !== currentMonthHeader) {
        dayValid = false;
        currentDayMonth = null;
        currentDay = null;
        errors.push({
          line: lineNum,
          code: "HEADER_DATE_MISMATCH",
          message: `El encabezado "${trimmed}" no coincide con el mes activo (${SPANISH_MONTH_NAMES[currentMonthHeader - 1]}).`,
          rawLine: trimmed.slice(0, 140),
        });
        continue;
      }

      currentDayMonth = dayHeader.month;
      currentDay = dayHeader.day;
      dayValid = true;
      continue;
    }

    // 3) Línea de efeméride (requiere encabezado diario válido activo)
    if (!dayValid || currentDayMonth === null || currentDay === null) {
      errors.push({
        line: lineNum,
        code: "MISSING_DATE",
        message: `Entrada sin encabezado diario válido previo (esperado "Día N de mes:").`,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    totalBlocksOrLines += 1;

    let resolvedKind: EphemerisKind = "ephemeris";
    let resolvedRecurrence: EphemerisRecurrenceRule | undefined;
    let resolvedYear: number | undefined;
    let descriptionRaw = trimmed;

    // 3a) Prefijo explícito: "Conmemoraciones Nacionales: ..."
    const commMatch = matchNationalCommemorationLine(trimmed);
    if (commMatch) {
      if (!commMatch.body) {
        errors.push({
          line: lineNum,
          code: "MISSING_TEXT",
          message: `Falta el texto después de "Conmemoraciones Nacionales:".`,
          rawLine: trimmed.slice(0, 140),
        });
        continue;
      }
      resolvedKind = "national_commemoration";
      descriptionRaw = commMatch.body;
      const movableRule = parseMovableDateRuleFromText(descriptionRaw);
      if (movableRule) {
        if (movableRule.month !== currentDayMonth) {
          errors.push({
            line: lineNum,
            code: "HEADER_DATE_MISMATCH",
            message: `La regla de fecha móvil (${formatRecurrenceLabelEs(movableRule)}) no coincide con el encabezado del día (${formatSpanishDateLabel(currentDayMonth, currentDay)}).`,
            rawLine: trimmed.slice(0, 140),
          });
          continue;
        }
        if (movableRule.referenceYear !== undefined) {
          const checkDate = resolveNthWeekdayDate(movableRule.referenceYear, movableRule);
          if (!checkDate || checkDate.month !== currentDayMonth || checkDate.day !== currentDay) {
            errors.push({
              line: lineNum,
              code: "HEADER_DATE_MISMATCH",
              message: `La regla "${formatRecurrenceLabelEs(movableRule)}" en ${movableRule.referenceYear} cae el ${checkDate ? formatSpanishDateLabel(checkDate.month, checkDate.day) : "fecha inválida"}, no el ${formatSpanishDateLabel(currentDayMonth, currentDay)}.`,
              rawLine: trimmed.slice(0, 140),
            });
            continue;
          }
        }
        resolvedRecurrence = movableRule;
      }
    } else {
      // 3b) Efeméride histórica con año opcional ("AAAA: ...")
      const yearMatch = trimmed.match(/^(-?\d+)\s*:\s*(.*)$/);
      if (yearMatch) {
        const yearNum = Number(yearMatch[1]);
        const rest = (yearMatch[2] ?? "").trim();
        if (!isValidEphemerisYear(yearNum)) {
          errors.push({
            line: lineNum,
            code: "INVALID_YEAR",
            message: `Año histórico inválido "${yearMatch[1]}". Debe ser un entero entre ${MIN_EPHEMERIS_YEAR} y ${MAX_EPHEMERIS_YEAR}.`,
            rawLine: trimmed.slice(0, 140),
          });
          continue;
        }
        if (!rest) {
          errors.push({
            line: lineNum,
            code: "MISSING_TEXT",
            message: `Falta la descripción después del año "${yearMatch[1]}:".`,
            rawLine: trimmed.slice(0, 140),
          });
          continue;
        }
        resolvedYear = yearNum;
        descriptionRaw = rest;
      }
    }

    const derivedTitle = deriveDeterministicEphemerisTitle(descriptionRaw);
    const validation = validateEphemerisInput({
      month: currentDayMonth,
      day: currentDay,
      year: resolvedYear,
      kind: resolvedKind,
      recurrence: resolvedRecurrence,
      title: derivedTitle,
      text: descriptionRaw,
      status: defaultStatus,
    });

    if (!validation.ok || !validation.normalized) {
      const firstErr = validation.errors[0] ?? "Registro inválido.";
      errors.push({
        line: lineNum,
        code: firstErr.includes("texto")
          ? descriptionRaw.trim().length === 0
            ? "MISSING_TEXT"
            : "LENGTH_EXCEEDED"
          : firstErr.includes("título")
            ? "LENGTH_EXCEEDED"
            : "INVALID_FORMAT",
        message: firstErr,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    const entry = validation.normalized;
    const canonical = serializeEphemerisContentCanonical(entry);
    const prevCanonical = seenKeys.get(entry.stableKey);
    if (prevCanonical !== undefined) {
      if (prevCanonical === canonical) {
        skippedIdenticalInFile += 1;
        warnings.push({
          line: lineNum,
          code: "DUPLICATE_IN_FILE_IDENTICAL",
          message: `Registro idéntico duplicado en el archivo (${formatSpanishDateLabel(entry.month, entry.day)}${entry.year ? ` de ${entry.year}` : ""}): se omitirá.`,
        });
      } else {
        errors.push({
          line: lineNum,
          code: "DUPLICATE_IN_FILE_CONFLICT",
          message: `Clave duplicada con distinto contenido dentro del mismo TXT (${formatSpanishDateLabel(entry.month, entry.day)} · "${entry.title}"). Corrige el archivo antes de importar.`,
        });
      }
      continue;
    }

    seenKeys.set(entry.stableKey, canonical);
    items.push({
      lineNumber: lineNum,
      month: entry.month,
      day: entry.day,
      monthDay: entry.monthDay,
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      kind: entry.kind,
      ...(entry.recurrence ? { recurrence: entry.recurrence } : {}),
      title: entry.title,
      text: entry.text,
      ...(entry.source ? { source: entry.source } : {}),
      stableKey: entry.stableKey,
      sortKeyYear: entry.sortKeyYear,
      status: entry.status,
    });
  }

  return { items, errors, warnings, totalBlocksOrLines, skippedIdenticalInFile };
}

function parsePipeContent(
  lines: string[],
  defaultStatus: EphemerisStatus,
): Omit<EphemerisParseResult, "detectedFormat"> {
  const items: ParsedEphemerisEntry[] = [];
  const errors: EphemerisParseIssue[] = [];
  const warnings: EphemerisParseIssue[] = [];
  const seenKeys = new Map<string, string>();
  let totalBlocksOrLines = 0;
  let skippedIdenticalInFile = 0;

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = lines[idx]!;
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    // Ignora cabecera opcional de ejemplo
    if (
      totalBlocksOrLines === 0 &&
      /^dd\/mm\s*\|\s*a[nñ]o\s*\|\s*t[ií]tulo/i.test(trimmed)
    ) {
      continue;
    }

    totalBlocksOrLines += 1;
    const cols = splitPipeLineRespectingEscape(trimmed);
    if (cols.length < 4 || cols.length > 5) {
      errors.push({
        line: lineNum,
        code: "INVALID_FORMAT",
        message: `Se esperan 4 o 5 columnas separadas por "|" (DD/MM|AÑO|TÍTULO|TEXTO|FUENTE); se encontraron ${cols.length}.`,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    const parsedDate = parseEphemerisDateToken(cols[0]!);
    if (!parsedDate) {
      errors.push({
        line: lineNum,
        code: "INVALID_DATE",
        message: `Fecha inválida "${cols[0]!.trim()}". Usa DD/MM (ej. 19/05 o 29/02) o "28 de enero".`,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    const yearParsed = parseOptionalYearToken(cols[1]!);
    if (!yearParsed.ok) {
      errors.push({
        line: lineNum,
        code: "INVALID_YEAR",
        message: `Año histórico inválido "${cols[1]!.trim()}". Usa un entero entre ${MIN_EPHEMERIS_YEAR} y ${MAX_EPHEMERIS_YEAR} o déjalo vacío.`,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    const resolvedYear = yearParsed.year ?? parsedDate.embeddedYear;
    const titleRaw = cols[2]!;
    const textRaw = cols[3]!.replace(/\\n/g, "\n");
    const sourceRaw = cols[4] ?? "";

    const validation = validateEphemerisInput({
      month: parsedDate.month,
      day: parsedDate.day,
      year: resolvedYear,
      title: titleRaw,
      text: textRaw,
      source: sourceRaw,
      status: defaultStatus,
    });
    if (!validation.ok || !validation.normalized) {
      const firstErr = validation.errors[0] ?? "Registro inválido.";
      errors.push({
        line: lineNum,
        code: firstErr.includes("título")
          ? titleRaw.trim().length === 0
            ? "MISSING_TITLE"
            : "LENGTH_EXCEEDED"
          : firstErr.includes("texto")
            ? textRaw.trim().length === 0
              ? "MISSING_TEXT"
              : "LENGTH_EXCEEDED"
            : firstErr.includes("fuente")
              ? "LENGTH_EXCEEDED"
              : "INVALID_FORMAT",
        message: firstErr,
        rawLine: trimmed.slice(0, 140),
      });
      continue;
    }

    const entry = validation.normalized;
    const canonical = serializeEphemerisContentCanonical(entry);
    const prevCanonical = seenKeys.get(entry.stableKey);
    if (prevCanonical !== undefined) {
      if (prevCanonical === canonical) {
        skippedIdenticalInFile += 1;
        warnings.push({
          line: lineNum,
          code: "DUPLICATE_IN_FILE_IDENTICAL",
          message: `Efeméride idéntica duplicada en el archivo (${formatSpanishDateLabel(entry.month, entry.day)}${entry.year ? ` de ${entry.year}` : ""}): se omitirá.`,
        });
      } else {
        errors.push({
          line: lineNum,
          code: "DUPLICATE_IN_FILE_CONFLICT",
          message: `Clave duplicada con distinto contenido dentro del mismo TXT (${formatSpanishDateLabel(entry.month, entry.day)} · "${entry.title}"). Corrige el archivo antes de importar.`,
        });
      }
      continue;
    }

    seenKeys.set(entry.stableKey, canonical);
    items.push({
      lineNumber: lineNum,
      month: entry.month,
      day: entry.day,
      monthDay: entry.monthDay,
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      kind: entry.kind,
      title: entry.title,
      text: entry.text,
      ...(entry.source ? { source: entry.source } : {}),
      stableKey: entry.stableKey,
      sortKeyYear: entry.sortKeyYear,
      status: entry.status,
    });
  }

  return { items, errors, warnings, totalBlocksOrLines, skippedIdenticalInFile };
}

function parseBlockContent(
  lines: string[],
  defaultStatus: EphemerisStatus,
): Omit<EphemerisParseResult, "detectedFormat"> {
  interface DraftBlock {
    startLine: number;
    dateRaw?: string;
    yearRaw?: string;
    titleRaw?: string;
    textLines: string[];
    sourceRaw?: string;
    hasTextLabel: boolean;
    activeField: "date" | "year" | "title" | "text" | "source" | null;
    unexpectedLines: Array<{ line: number; text: string }>;
  }

  const blocks: DraftBlock[] = [];
  let current: DraftBlock | null = null;

  const flush = () => {
    if (!current) return;
    const hasAny =
      current.dateRaw !== undefined ||
      current.yearRaw !== undefined ||
      current.titleRaw !== undefined ||
      current.hasTextLabel ||
      current.sourceRaw !== undefined ||
      current.unexpectedLines.length > 0;
    if (hasAny) {
      blocks.push(current);
    }
    current = null;
  };

  for (let idx = 0; idx < lines.length; idx += 1) {
    const lineNum = idx + 1;
    const rawLine = lines[idx]!;
    const trimmed = rawLine.trim();

    if (/^-{3,}$/.test(trimmed)) {
      flush();
      continue;
    }

    if (!trimmed) {
      // Si el bloque ya tiene texto y solo viene una línea vacía antes de otro bloque
      if (current && current.hasTextLabel) {
        const nextNonEmpty = lines.slice(idx + 1).find((l) => l.trim().length > 0);
        if (nextNonEmpty && !matchBlockField(nextNonEmpty.trim())) {
          // Conserva párrafo interno si la siguiente línea es prosa continuación
          const looksLikeNewStart =
            /^(dd\/mm|fecha|d[ií]a\/mes|d[ií]a)\s*:/i.test(nextNonEmpty.trim()) ||
            /^-{3,}$/.test(nextNonEmpty.trim()) ||
            nextNonEmpty.trim().startsWith("#");
          if (!looksLikeNewStart) {
            current.textLines.push("");
            continue;
          }
        }
        flush();
      } else if (current) {
        flush();
      }
      continue;
    }

    if (trimmed.startsWith("#") && (!current || current.activeField !== "text")) {
      continue;
    }

    const fieldMatch = matchBlockField(trimmed);
    if (fieldMatch) {
      // Si aparece una nueva fecha dentro de un bloque que ya tenía fecha, abre bloque nuevo
      if (
        fieldMatch.field === "date" &&
        current &&
        current.dateRaw !== undefined
      ) {
        flush();
      }
      if (!current) {
        current = {
          startLine: lineNum,
          textLines: [],
          hasTextLabel: false,
          activeField: null,
          unexpectedLines: [],
        };
      }
      current.activeField = fieldMatch.field;
      if (fieldMatch.field === "date") current.dateRaw = fieldMatch.value;
      else if (fieldMatch.field === "year") current.yearRaw = fieldMatch.value;
      else if (fieldMatch.field === "title") current.titleRaw = fieldMatch.value;
      else if (fieldMatch.field === "source") current.sourceRaw = fieldMatch.value;
      else if (fieldMatch.field === "text") {
        current.hasTextLabel = true;
        if (fieldMatch.value.trim().length > 0) {
          current.textLines.push(fieldMatch.value);
        }
      }
      continue;
    }

    if (current && current.activeField === "text") {
      current.textLines.push(rawLine);
    } else if (current && current.activeField === "title" && current.titleRaw !== undefined) {
      current.titleRaw = `${current.titleRaw} ${trimmed}`.trim();
    } else {
      if (!current) {
        current = {
          startLine: lineNum,
          textLines: [],
          hasTextLabel: false,
          activeField: null,
          unexpectedLines: [],
        };
      }
      current.unexpectedLines.push({ line: lineNum, text: trimmed });
    }
  }
  flush();

  const items: ParsedEphemerisEntry[] = [];
  const errors: EphemerisParseIssue[] = [];
  const warnings: EphemerisParseIssue[] = [];
  const seenKeys = new Map<string, string>();
  let skippedIdenticalInFile = 0;

  for (const block of blocks) {
    if (block.unexpectedLines.length > 0 && !block.dateRaw && !block.titleRaw && !block.hasTextLabel) {
      errors.push({
        line: block.unexpectedLines[0]!.line,
        code: "INVALID_FORMAT",
        message: "Línea sin etiqueta reconocida. Usa DD/MM:, AÑO:, TÍTULO:, TEXTO: y opcionalmente FUENTE:.",
        rawLine: block.unexpectedLines[0]!.text.slice(0, 140),
      });
      continue;
    }

    if (!block.dateRaw || !block.dateRaw.trim()) {
      errors.push({
        line: block.startLine,
        code: "MISSING_DATE",
        message: "Falta la etiqueta DD/MM: o FECHA: en este bloque.",
      });
      continue;
    }

    const parsedDate = parseEphemerisDateToken(block.dateRaw);
    if (!parsedDate) {
      errors.push({
        line: block.startLine,
        code: "INVALID_DATE",
        message: `Fecha inválida "${block.dateRaw.trim()}". Usa DD/MM (ej. 19/05 o 29/02) o "28 de enero".`,
      });
      continue;
    }

    const yearParsed = parseOptionalYearToken(block.yearRaw ?? "");
    if (!yearParsed.ok) {
      errors.push({
        line: block.startLine,
        code: "INVALID_YEAR",
        message: `Año histórico inválido "${(block.yearRaw ?? "").trim()}". Usa un entero entre ${MIN_EPHEMERIS_YEAR} y ${MAX_EPHEMERIS_YEAR}.`,
      });
      continue;
    }

    const resolvedYear = yearParsed.year ?? parsedDate.embeddedYear;
    const titleRaw = block.titleRaw ?? "";
    const textRaw = block.textLines.join("\n");

    const validation = validateEphemerisInput({
      month: parsedDate.month,
      day: parsedDate.day,
      year: resolvedYear,
      title: titleRaw,
      text: textRaw,
      source: block.sourceRaw,
      status: defaultStatus,
    });
    if (!validation.ok || !validation.normalized) {
      for (const msg of validation.errors) {
        errors.push({
          line: block.startLine,
          code: msg.includes("título")
            ? titleRaw.trim().length === 0
              ? "MISSING_TITLE"
              : "LENGTH_EXCEEDED"
            : msg.includes("texto")
              ? textRaw.trim().length === 0
                ? "MISSING_TEXT"
                : "LENGTH_EXCEEDED"
              : msg.includes("fuente")
                ? "LENGTH_EXCEEDED"
                : "INVALID_FORMAT",
          message: msg,
        });
      }
      continue;
    }

    const entry = validation.normalized;
    const canonical = serializeEphemerisContentCanonical(entry);
    const prevCanonical = seenKeys.get(entry.stableKey);
    if (prevCanonical !== undefined) {
      if (prevCanonical === canonical) {
        skippedIdenticalInFile += 1;
        warnings.push({
          line: block.startLine,
          code: "DUPLICATE_IN_FILE_IDENTICAL",
          message: `Efeméride idéntica duplicada en el archivo (${formatSpanishDateLabel(entry.month, entry.day)}${entry.year ? ` de ${entry.year}` : ""}): se omitirá.`,
        });
      } else {
        errors.push({
          line: block.startLine,
          code: "DUPLICATE_IN_FILE_CONFLICT",
          message: `Clave duplicada con distinto contenido dentro del mismo TXT (${formatSpanishDateLabel(entry.month, entry.day)} · "${entry.title}"). Corrige el archivo antes de importar.`,
        });
      }
      continue;
    }

    seenKeys.set(entry.stableKey, canonical);
    items.push({
      lineNumber: block.startLine,
      month: entry.month,
      day: entry.day,
      monthDay: entry.monthDay,
      ...(entry.year !== undefined ? { year: entry.year } : {}),
      kind: entry.kind,
      title: entry.title,
      text: entry.text,
      ...(entry.source ? { source: entry.source } : {}),
      stableKey: entry.stableKey,
      sortKeyYear: entry.sortKeyYear,
      status: entry.status,
    });
  }

  return {
    items,
    errors,
    warnings,
    totalBlocksOrLines: blocks.length,
    skippedIdenticalInFile,
  };
}

/**
 * Parser principal de archivos TXT UTF-8 de efemérides cubanas.
 * Soporta autodetección entre formato de bloques etiquetados y líneas con "|".
 */
export function parseEphemeridesTxt(
  rawText: string,
  options: {
    format?: EphemerisTxtFormat;
    defaultStatus?: EphemerisStatus;
  } = {},
): EphemerisParseResult {
  const defaultStatus = options.defaultStatus ?? "publicado";
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength > MAX_EPHEMERIS_IMPORT_BYTES) {
    return {
      detectedFormat: "empty",
      items: [],
      errors: [
        {
          line: 1,
          code: "BATCH_LIMIT_EXCEEDED",
          message: `El archivo excede el tamaño máximo permitido (${Math.round(MAX_EPHEMERIS_IMPORT_BYTES / 1000)} KB UTF-8). Divide la carga por meses.`,
        },
      ],
      warnings: [],
      totalBlocksOrLines: 0,
      skippedIdenticalInFile: 0,
    };
  }

  const normalizedText = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const requested = options.format ?? "auto";
  const detectedFormat: DetectedEphemerisTxtFormat =
    requested === "auto" ? detectEphemeridesTxtFormat(normalizedText) : requested;

  if (detectedFormat === "empty") {
    return {
      detectedFormat: "empty",
      items: [],
      errors: [],
      warnings: [],
      totalBlocksOrLines: 0,
      skippedIdenticalInFile: 0,
    };
  }

  const lines = normalizedText.split("\n");
  const result =
    detectedFormat === "calendar_es"
      ? parseCalendarEsContent(lines, defaultStatus)
      : detectedFormat === "blocks"
        ? parseBlockContent(lines, defaultStatus)
        : parsePipeContent(lines, defaultStatus);

  if (result.items.length > MAX_EPHEMERIS_IMPORT_BATCH) {
    result.errors.push({
      line: 1,
      code: "BATCH_LIMIT_EXCEEDED",
      message: `Se detectaron ${result.items.length} efemérides válidas, superando el máximo de ${MAX_EPHEMERIS_IMPORT_BATCH} por carga atómica. Divide la importación por mes.`,
    });
  }

  result.items.sort(compareEphemerides);
  return {
    detectedFormat,
    ...result,
  };
}

/**
 * Plantillas descargables de referencia (NO se escriben automáticamente en la base de datos).
 */
export const SAMPLE_EPHEMERIDES_CALENDAR_ES_TXT = `# Muestra de formato CALENDARIO ANUAL en español (UTF-8)
# Encabezados de mes: "Efemérides de Enero".."Diciembre".
# Encabezados de día: "Día 1 de enero:" (acepta "29 de febrero").
# Conmemoración nacional prioritaria: "Conmemoraciones Nacionales: ..." (siempre va primero ese día).
# Fechas móviles reconocidas automáticamente: ej. "(segundo domingo de abril; fecha de 2027)".
# Entradas históricas con año ("1853: Descripción...") o sin año ("Conmemoración...").
# Reemplaza estos ejemplos ilustrativos por los datos reales antes de importar.

Efemérides de Enero

Día 28 de enero:
Conmemoraciones Nacionales: Ejemplo ilustrativo — Natalicio del Héroe Nacional José Martí.
1853: Ejemplo ilustrativo — Natalicio de José Martí en La Habana.
Conmemoración ilustrativa sin año histórico asignado (aparece al final del día).

Efemérides de Febrero

Día 29 de febrero:
Ejemplo ilustrativo para comprobar el soporte permanente del 29 de febrero sin año.

Efemérides de Abril

Día 11 de abril:
Conmemoraciones Nacionales: Ejemplo ilustrativo de fecha móvil (segundo domingo de abril; fecha de 2027).
1895: Ejemplo ilustrativo de efeméride histórica bajo la misma fecha.
`;

export const SAMPLE_EPHEMERIDES_BLOCKS_TXT = `# Muestra de formato en BLOQUES para efemérides cubanas (UTF-8)
# Etiquetas admitidas: DD/MM: (o FECHA:), AÑO: (opcional), TÍTULO:, TEXTO: (multilínea), FUENTE: (opcional).
# Separa cada efeméride con --- (o línea en blanco). Admite 29/02 y varias efemérides por fecha.
# Reemplaza estos ejemplos ilustrativos por los datos reales antes de importar.

DD/MM: 28/01
AÑO: 1853
TÍTULO: Ejemplo ilustrativo — Natalicio de José Martí
TEXTO: Descripción de ejemplo en formato de bloques.
Puedes continuar el texto en varias líneas conservando saltos de línea.
FUENTE: Fuente editorial (opcional)
---
DD/MM: 19/05
AÑO: 1895
TÍTULO: Ejemplo ilustrativo — Caída en combate de José Martí
TEXTO: Texto de muestra para comprobar múltiples fechas y orden cronológico ascendente.
---
DD/MM: 29/02
AÑO:
TÍTULO: Ejemplo ilustrativo — Día bisiesto sin año histórico
TEXTO: Las efemérides sin año se ubican al final de su fecha; el 29 de febrero se acepta siempre.
`;

export const SAMPLE_EPHEMERIDES_PIPE_TXT = `# Muestra de formato en LÍNEAS delimitadas por "|" para efemérides cubanas (UTF-8)
# Estructura: DD/MM|AÑO|TÍTULO|TEXTO|FUENTE (AÑO y FUENTE son opcionales; usa \\n para saltos de línea).
# Reemplaza estos ejemplos ilustrativos por los datos reales antes de importar.

DD/MM|AÑO|TÍTULO|TEXTO|FUENTE
28/01|1853|Ejemplo ilustrativo — Natalicio de José Martí|Texto de ejemplo en formato compacto de una línea.|Fuente editorial (opcional)
19/05|1895|Ejemplo ilustrativo — Caída en combate de José Martí|Segunda línea de ejemplo.\\nCon salto de línea explícito.|
29/02||Ejemplo ilustrativo — Día bisiesto sin año histórico|El campo AÑO puede quedar vacío; el registro aparece al final de la fecha.|
`;
