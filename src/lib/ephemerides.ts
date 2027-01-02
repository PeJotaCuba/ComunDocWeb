import {
  computeEphemerisContentHash,
  type ParsedEphemerisEntry,
} from '../../convex/lib/ephemeridesRules.ts';
import type { EphemerisRecord } from '../types/comundoc.ts';

export * from '../../convex/lib/ephemeridesRules.ts';

export type EphemerisPreviewAction = 'create' | 'update' | 'skip_identical';

export interface EphemerisImportPreviewRow {
  entry: ParsedEphemerisEntry;
  action: EphemerisPreviewAction;
  existingId?: string;
  contentHash: string;
}

export interface EphemerisImportPreviewSummary {
  rows: EphemerisImportPreviewRow[];
  toCreate: number;
  toUpdate: number;
  toSkip: number;
}

/**
 * Compara registros parseados del TXT con los existentes en memoria (o por ámbito)
 * para mostrar exactamente cuántas efemérides se crearán, actualizarán u omitirán.
 */
export async function computeEphemerisImportPreview(params: {
  parsedItems: ParsedEphemerisEntry[];
  existingRecords: EphemerisRecord[];
  replaceScope?: boolean;
}): Promise<EphemerisImportPreviewSummary> {
  const { parsedItems, existingRecords, replaceScope = false } = params;
  const byStableKey = new Map<string, EphemerisRecord>();
  for (const rec of existingRecords) {
    byStableKey.set(rec.stableKey, rec);
  }

  const rows: EphemerisImportPreviewRow[] = [];
  let toCreate = 0;
  let toUpdate = 0;
  let toSkip = 0;

  for (const entry of parsedItems) {
    const contentHash = await computeEphemerisContentHash({
      month: entry.month,
      day: entry.day,
      year: entry.year,
      kind: entry.kind,
      recurrence: entry.recurrence,
      title: entry.title,
      text: entry.text,
      source: entry.source,
      status: entry.status,
    });

    if (replaceScope) {
      rows.push({ entry, action: 'create', contentHash });
      toCreate += 1;
      continue;
    }

    const existing = byStableKey.get(entry.stableKey);
    if (!existing) {
      rows.push({ entry, action: 'create', contentHash });
      toCreate += 1;
    } else if (existing.contentHash === contentHash) {
      rows.push({
        entry,
        action: 'skip_identical',
        existingId: existing._id,
        contentHash,
      });
      toSkip += 1;
    } else {
      rows.push({
        entry,
        action: 'update',
        existingId: existing._id,
        contentHash,
      });
      toUpdate += 1;
    }
  }

  return { rows, toCreate, toUpdate, toSkip };
}

/**
 * Descarga un archivo de texto plano UTF-8 de forma segura desde el navegador.
 */
export function downloadUtf8TxtFile(fileName: string, content: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
