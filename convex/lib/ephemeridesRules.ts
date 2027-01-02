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
export const MAX_EPHEMERIS_IMPORT_BATCH = 1000;
export const MAX_EPHEMERIS_IMPORT_BYTES = 1_500_000;

export type EphemerisStatus = "borrador" | "publicado" | "archivado";
export type EphemerisTxtFormat = "auto" | "blocks" | "pipe";
export type DetectedEphemerisTxtFormat = "blocks" | "pipe" | "empty";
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
    stableKey: string;
    sortKeyYear: number;
  };
}

export interface EphemerisSortable {
  month: number;
  day: number;
  year?: number;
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

export function buildEphemerisStableKey(params: {
  month: number;
  day: number;
  year?: number;
  title: string;
}): string {
  const yearToken = params.year !== undefined ? String(params.year) : "";
  return `${formatMonthDay(params.month, params.day)}|${yearToken}|${normalizeEphemerisKeyText(params.title)}`;
}

export function serializeEphemerisContentCanonical(input: EphemerisNormalizedInput): string {
  return JSON.stringify([
    formatMonthDay(input.month, input.day),
    input.year ?? null,
    normalizeEphemerisTitle(input.title),
    normalizeEphemerisBody(input.text),
    input.source ? normalizeEphemerisTitle(input.source) : null,
    input.status,
  ]);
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
 * Orden determinista: mes asc -> día asc -> año histórico asc (sin año al final) -> título -> clave -> id.
 */
export function compareEphemerides(a: EphemerisSortable, b: EphemerisSortable): number {
  if (a.month !== b.month) return a.month - b.month;
  if (a.day !== b.day) return a.day - b.day;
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
    title,
    text,
    ...(source ? { source } : {}),
    status,
    monthDay: formatMonthDay(month, day),
    stableKey: buildEphemerisStableKey({ month, day, year, title }),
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

export function detectEphemeridesTxtFormat(rawText: string): DetectedEphemerisTxtFormat {
  const cleaned = rawText.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const lines = cleaned.split("\n");
  let pipeHits = 0;
  let blockHits = 0;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (matchBlockField(trimmed)) {
      blockHits += 1;
    } else if (splitPipeLineRespectingEscape(trimmed).length >= 4) {
      pipeHits += 1;
    }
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
    detectedFormat === "blocks"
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
