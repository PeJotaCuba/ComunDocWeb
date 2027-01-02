import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  FileUp,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import {
  compareEphemerides,
  computeEphemerisImportPreview,
  downloadUtf8TxtFile,
  formatMonthDay,
  formatRecurrenceLabelEs,
  formatSpanishDateLabel,
  getHavanaCivilDate,
  getMaxDaysInMonth,
  isValidEphemerisYear,
  MAX_EPHEMERIS_SOURCE_LENGTH,
  MAX_EPHEMERIS_TEXT_LENGTH,
  MAX_EPHEMERIS_TITLE_LENGTH,
  parseEphemeridesTxt,
  resolveEphemerisDateForYear,
  SAMPLE_EPHEMERIDES_BLOCKS_TXT,
  SAMPLE_EPHEMERIDES_CALENDAR_ES_TXT,
  SAMPLE_EPHEMERIDES_PIPE_TXT,
  shouldShowSeparateEphemerisTitle,
  SPANISH_MONTH_NAMES,
  validateEphemerisInput,
  type EphemerisImportPreviewSummary,
  type EphemerisTxtFormat,
} from '../lib/ephemerides.ts';
import type {
  CreateEphemerisArgs,
  EphemerisImportMode,
  EphemerisKind,
  EphemerisRecord,
  EphemerisRecurrenceRule,
  EphemerisStatus,
  EphemerisSummary,
  ImportEphemeridesBatchArgs,
  ImportEphemeridesBatchResult,
  UpdateEphemerisArgs,
} from '../types/comundoc.ts';
import { ConfirmModal } from './ConfirmModal.tsx';

interface EphemeridesViewProps {
  records: EphemerisRecord[];
  summary: EphemerisSummary | null;
  loading: boolean;
  error?: string;
  onRefresh: () => void;
  onCreate: (args: Omit<CreateEphemerisArgs, 'sessionToken'>) => Promise<void>;
  onUpdate: (args: Omit<UpdateEphemerisArgs, 'sessionToken'>) => Promise<void>;
  onDelete: (ephemerisId: string) => Promise<void>;
  onPreviewScopeCount: (params: {
    scope: 'month' | 'year';
    targetMonth?: number;
    targetYear?: number;
  }) => Promise<number>;
  onImportBatch: (
    args: Omit<ImportEphemeridesBatchArgs, 'sessionToken'>
  ) => Promise<ImportEphemeridesBatchResult>;
}

interface EditorFormState {
  id?: string;
  month: number;
  day: number;
  yearText: string;
  kind: EphemerisKind;
  recurrence?: EphemerisRecurrenceRule;
  title: string;
  text: string;
  source: string;
  status: EphemerisStatus;
}

function statusBadgeLabel(status: EphemerisStatus): string {
  if (status === 'publicado') return 'Publicada';
  if (status === 'borrador') return 'Borrador';
  return 'Archivada';
}

function statusBadgeClass(status: EphemerisStatus): string {
  if (status === 'publicado') {
    return 'bg-[#ECF6F0] text-[#176A45] border-[#176A45]/25';
  }
  if (status === 'borrador') {
    return 'bg-[#FBF4E4] text-[#8A5B0A] border-[#8A5B0A]/25';
  }
  return 'bg-[#F3EFE7] text-[#4C586A] border-[#C9C2B3]';
}

export function EphemeridesView({
  records,
  summary,
  loading,
  error,
  onRefresh,
  onCreate,
  onUpdate,
  onDelete,
  onPreviewScopeCount,
  onImportBatch,
}: EphemeridesViewProps) {
  const havanaToday = useMemo(
    () => summary?.todayHavana ?? getHavanaCivilDate(),
    [summary?.todayHavana]
  );

  const [tab, setTab] = useState<'browse' | 'import'>('browse');
  const [viewYear, setViewYear] = useState<number>(havanaToday.year);
  const [selectedMonth, setSelectedMonth] = useState<number>(havanaToday.month);
  const [selectedDay, setSelectedDay] = useState<number | 'all'>(havanaToday.day);
  const [statusFilter, setStatusFilter] = useState<EphemerisStatus | ''>('');
  const [searchQuery, setSearchQuery] = useState('');
  const [previewSlideIndex, setPreviewSlideIndex] = useState(0);

  // Estado del formulario individual (crear / editar)
  const [editorOpen, setEditorOpen] = useState(false);
  const [editorForm, setEditorForm] = useState<EditorFormState>(() => ({
    month: havanaToday.month,
    day: havanaToday.day,
    yearText: '',
    kind: 'ephemeris',
    title: '',
    text: '',
    source: '',
    status: 'publicado',
  }));
  const [editorError, setEditorError] = useState<string | null>(null);
  const [editorBusy, setEditorBusy] = useState(false);

  // Confirmación de borrado individual
  const [pendingDelete, setPendingDelete] = useState<EphemerisRecord | null>(null);
  const [deleteBusy, setDeleteBusy] = useState(false);

  // Estado del importador TXT
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [txtFileName, setTxtFileName] = useState<string | null>(null);
  const [rawTxt, setRawTxt] = useState('');
  const [formatHint, setFormatHint] = useState<EphemerisTxtFormat>('auto');
  const [importDefaultStatus, setImportDefaultStatus] =
    useState<EphemerisStatus>('publicado');
  const [importMode, setImportMode] = useState<EphemerisImportMode>('upsert');
  const [replaceMonth, setReplaceMonth] = useState<number>(havanaToday.month);
  const [replaceYearText, setReplaceYearText] = useState<string>('');
  const [scopeExistingCount, setScopeExistingCount] = useState<number | null>(
    null
  );
  const [scopeCountError, setScopeCountError] = useState<string | null>(null);
  const [confirmReplaceChecked, setConfirmReplaceChecked] = useState(false);
  const [previewSummary, setPreviewSummary] =
    useState<EphemerisImportPreviewSummary | null>(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importResult, setImportResult] =
    useState<ImportEphemeridesBatchResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [pendingReplaceConfirm, setPendingReplaceConfirm] = useState(false);

  const yearOptions = useMemo(
    () => [
      havanaToday.year,
      havanaToday.year + 1,
      havanaToday.year + 2,
      havanaToday.year + 3,
    ],
    [havanaToday.year]
  );

  // Resolver fechas móviles para el año civil seleccionado (sin mutar el registro original)
  const resolvedEntries = useMemo(
    () =>
      records.map((rec) => {
        const resolved = resolveEphemerisDateForYear(rec, viewYear);
        return {
          rec,
          resolved,
          sortKey: {
            ...rec,
            month: resolved.month,
            day: resolved.day,
          },
        };
      }),
    [records, viewYear]
  );

  // Cobertura por día dentro del mes seleccionado
  const dayCountsInMonth = useMemo(() => {
    const map: Record<number, number> = {};
    for (const entry of resolvedEntries) {
      if (entry.resolved.month === selectedMonth) {
        map[entry.resolved.day] = (map[entry.resolved.day] ?? 0) + 1;
      }
    }
    return map;
  }, [resolvedEntries, selectedMonth]);

  const maxDaysSelectedMonth = getMaxDaysInMonth(selectedMonth);

  // Ajustar día si cambia el mes a uno con menos días
  useEffect(() => {
    if (selectedDay !== 'all' && selectedDay > maxDaysSelectedMonth) {
      setSelectedDay(maxDaysSelectedMonth);
    }
  }, [selectedDay, maxDaysSelectedMonth]);

  // Filtrado determinista (conmemoraciones nacionales primero; luego año ascendente, sin año al final)
  const filteredEntries = useMemo(() => {
    const q = searchQuery
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .trim();

    return resolvedEntries
      .filter(({ rec, resolved }) => {
        if (q.length === 0) {
          if (resolved.month !== selectedMonth) return false;
          if (selectedDay !== 'all' && resolved.day !== selectedDay) return false;
        }
        if (statusFilter && rec.status !== statusFilter) return false;
        if (q.length > 0) {
          const kindLabel =
            rec.kind === 'national_commemoration'
              ? 'conmemoracion nacional conmemoraciones'
              : 'efemeride historica';
          const recurrenceLabel = rec.recurrence
            ? formatRecurrenceLabelEs(rec.recurrence)
            : '';
          const hay = `${rec.title} ${rec.text} ${rec.source ?? ''} ${rec.year ?? ''} ${resolved.monthDay} ${kindLabel} ${recurrenceLabel}`
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      })
      .sort((a, b) => compareEphemerides(a.sortKey, b.sortKey));
  }, [resolvedEntries, selectedMonth, selectedDay, statusFilter, searchQuery]);

  // Registros publicados visibles en la vista previa móvil del día seleccionado
  const previewDay = selectedDay === 'all' ? havanaToday.day : selectedDay;
  const previewMonth = selectedDay === 'all' ? havanaToday.month : selectedMonth;
  const previewEntries = useMemo(() => {
    const safeDay = Math.min(previewDay, getMaxDaysInMonth(previewMonth));
    return resolvedEntries
      .filter(
        ({ rec, resolved }) =>
          rec.status === 'publicado' &&
          resolved.month === previewMonth &&
          resolved.day === safeDay
      )
      .sort((a, b) => compareEphemerides(a.sortKey, b.sortKey));
  }, [resolvedEntries, previewMonth, previewDay]);

  useEffect(() => {
    setPreviewSlideIndex(0);
  }, [previewMonth, previewDay, viewYear, previewEntries.length]);

  const activePreviewEntry =
    previewEntries[
      Math.min(previewSlideIndex, Math.max(previewEntries.length - 1, 0))
    ] ?? null;

  const commemorationCount = useMemo(
    () =>
      summary?.commemorationCount ??
      records.filter((r) => r.kind === 'national_commemoration').length,
    [summary?.commemorationCount, records]
  );

  // Parseo reactivo del TXT
  const parseResult = useMemo(
    () =>
      rawTxt.trim().length > 0
        ? parseEphemeridesTxt(rawTxt, {
            format: formatHint,
            defaultStatus: importDefaultStatus,
          })
        : null,
    [rawTxt, formatHint, importDefaultStatus]
  );

  // Filtrar items aplicables al ámbito seleccionado en reemplazo
  const scopeValidationError = useMemo(() => {
    if (!parseResult || importMode === 'upsert') return null;
    if (importMode === 'replace_month') {
      const outside = parseResult.items.filter((i) => i.month !== replaceMonth);
      if (outside.length > 0) {
        return `${outside.length} registro(s) del TXT no pertenecen a ${SPANISH_MONTH_NAMES[replaceMonth - 1]}. Corrige el archivo o usa Agregar/actualizar.`;
      }
    }
    if (importMode === 'replace_year') {
      const yearNum = Number(replaceYearText.trim());
      if (!replaceYearText.trim() || !isValidEphemerisYear(yearNum)) {
        return 'Indica un año histórico válido para el ámbito de reemplazo.';
      }
      const outside = parseResult.items.filter((i) => i.year !== yearNum);
      if (outside.length > 0) {
        return `${outside.length} registro(s) del TXT no pertenecen al año histórico ${yearNum}.`;
      }
    }
    return null;
  }, [parseResult, importMode, replaceMonth, replaceYearText]);

  // Calcular conteo real del ámbito en Convex cuando se selecciona reemplazo
  useEffect(() => {
    if (tab !== 'import' || importMode === 'upsert') {
      setScopeExistingCount(null);
      setScopeCountError(null);
      setConfirmReplaceChecked(false);
      return;
    }

    let cancelled = false;
    setScopeCountError(null);
    setConfirmReplaceChecked(false);

    const run = async () => {
      try {
        if (importMode === 'replace_month') {
          const count = await onPreviewScopeCount({
            scope: 'month',
            targetMonth: replaceMonth,
          });
          if (!cancelled) setScopeExistingCount(count);
        } else {
          const parsedYear = Number(replaceYearText.trim());
          if (!replaceYearText.trim() || !isValidEphemerisYear(parsedYear)) {
            if (!cancelled) setScopeExistingCount(null);
            return;
          }
          const count = await onPreviewScopeCount({
            scope: 'year',
            targetYear: parsedYear,
          });
          if (!cancelled) setScopeExistingCount(count);
        }
      } catch (err) {
        if (!cancelled) {
          setScopeExistingCount(null);
          setScopeCountError(
            err instanceof Error
              ? err.message
              : 'No se pudo consultar el ámbito en el servidor.'
          );
        }
      }
    };

    void run();
    return () => {
      cancelled = true;
    };
  }, [tab, importMode, replaceMonth, replaceYearText, records.length, onPreviewScopeCount]);

  // Previsualización de diferencias (crear / actualizar / omitir)
  useEffect(() => {
    if (!parseResult || parseResult.items.length === 0) {
      setPreviewSummary(null);
      return;
    }
    let cancelled = false;
    void computeEphemerisImportPreview({
      parsedItems: parseResult.items,
      existingRecords: records,
      replaceScope: importMode !== 'upsert',
    }).then((res) => {
      if (!cancelled) setPreviewSummary(res);
    });
    return () => {
      cancelled = true;
    };
  }, [parseResult, records, importMode]);

  const openCreateModal = () => {
    setEditorError(null);
    setEditorForm({
      month: selectedMonth,
      day: selectedDay === 'all' ? havanaToday.day : selectedDay,
      yearText: '',
      kind: 'ephemeris',
      recurrence: undefined,
      title: '',
      text: '',
      source: '',
      status: 'publicado',
    });
    setEditorOpen(true);
  };

  const openEditModal = (record: EphemerisRecord) => {
    setEditorError(null);
    setEditorForm({
      id: record._id,
      month: record.month,
      day: record.day,
      yearText: record.year !== undefined ? String(record.year) : '',
      kind: record.kind ?? 'ephemeris',
      recurrence: record.recurrence,
      title: record.title,
      text: record.text,
      source: record.source ?? '',
      status: record.status,
    });
    setEditorOpen(true);
  };

  const handleSaveEditor = async (e: React.FormEvent) => {
    e.preventDefault();
    setEditorError(null);

    const yearTrimmed = editorForm.yearText.trim();
    const parsedYear =
      editorForm.kind === 'national_commemoration' || yearTrimmed.length === 0
        ? undefined
        : Number(yearTrimmed);
    if (
      editorForm.kind !== 'national_commemoration' &&
      yearTrimmed.length > 0 &&
      (!/^\d{1,4}$/.test(yearTrimmed) || !isValidEphemerisYear(parsedYear))
    ) {
      setEditorError('El año histórico debe ser un entero entre 1 y 2100 o estar vacío.');
      return;
    }

    const validation = validateEphemerisInput({
      month: editorForm.month,
      day: editorForm.day,
      year: parsedYear,
      kind: editorForm.kind,
      recurrence: editorForm.recurrence,
      title: editorForm.title,
      text: editorForm.text,
      source: editorForm.source,
      status: editorForm.status,
    });
    if (!validation.ok || !validation.normalized) {
      setEditorError(validation.errors.join(' '));
      return;
    }

    setEditorBusy(true);
    try {
      const normalized = validation.normalized;
      if (editorForm.id) {
        await onUpdate({
          ephemerisId: editorForm.id,
          month: normalized.month,
          day: normalized.day,
          ...(normalized.year !== undefined ? { year: normalized.year } : {}),
          kind: normalized.kind,
          ...(normalized.recurrence ? { recurrence: normalized.recurrence } : {}),
          title: normalized.title,
          text: normalized.text,
          ...(normalized.source ? { source: normalized.source } : {}),
          status: normalized.status,
        });
      } else {
        await onCreate({
          month: normalized.month,
          day: normalized.day,
          ...(normalized.year !== undefined ? { year: normalized.year } : {}),
          kind: normalized.kind,
          ...(normalized.recurrence ? { recurrence: normalized.recurrence } : {}),
          title: normalized.title,
          text: normalized.text,
          ...(normalized.source ? { source: normalized.source } : {}),
          status: normalized.status,
        });
      }
      setEditorOpen(false);
    } catch (err) {
      setEditorError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la efeméride.'
      );
    } finally {
      setEditorBusy(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!pendingDelete) return;
    setDeleteBusy(true);
    try {
      await onDelete(pendingDelete._id);
      setPendingDelete(null);
    } finally {
      setDeleteBusy(false);
    }
  };

  const handleTxtFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportResult(null);
    try {
      const buffer = await file.arrayBuffer();
      const decoder = new TextDecoder('utf-8', { fatal: true });
      const text = decoder.decode(buffer);
      setTxtFileName(file.name);
      setRawTxt(text);
    } catch {
      setImportError(
        'El archivo seleccionado no está codificado en UTF-8 válido. Guárdalo como TXT UTF-8 e inténtalo nuevamente.'
      );
    } finally {
      event.target.value = '';
    }
  };

  const executeImport = async () => {
    if (!parseResult || parseResult.items.length === 0) return;
    setImportError(null);
    setImportResult(null);
    setImportBusy(true);
    try {
      const batchArgs: Omit<ImportEphemeridesBatchArgs, 'sessionToken'> = {
        mode: importMode,
        items: parseResult.items.map((item) => ({
          month: item.month,
          day: item.day,
          ...(item.year !== undefined ? { year: item.year } : {}),
          kind: item.kind,
          ...(item.recurrence ? { recurrence: item.recurrence } : {}),
          title: item.title,
          text: item.text,
          ...(item.source ? { source: item.source } : {}),
          status: item.status,
        })),
      };
      if (importMode === 'replace_month') {
        batchArgs.targetMonth = replaceMonth;
        batchArgs.expectedDeleteCount = scopeExistingCount ?? 0;
      } else if (importMode === 'replace_year') {
        batchArgs.targetYear = Number(replaceYearText.trim());
        batchArgs.expectedDeleteCount = scopeExistingCount ?? 0;
      }

      const res = await onImportBatch(batchArgs);
      setImportResult(res);
      setPendingReplaceConfirm(false);
      setConfirmReplaceChecked(false);
    } catch (err) {
      setImportError(
        err instanceof Error
          ? err.message
          : 'No se pudo completar la importación de efemérides.'
      );
      setPendingReplaceConfirm(false);
    } finally {
      setImportBusy(false);
    }
  };

  const canRunImport = Boolean(
    parseResult &&
      parseResult.items.length > 0 &&
      parseResult.errors.length === 0 &&
      !scopeValidationError &&
      !importBusy &&
      (importMode === 'upsert' ||
        (scopeExistingCount !== null && confirmReplaceChecked))
  );

  return (
    <div className="space-y-6">
      {/* Cabecera editorial */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E2DDD2] pb-4">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold tracking-wide text-[#0C3168]">
            Carrusel diario · Inicio de ComunDoc Android ({havanaToday.timeZone})
          </p>
          <h1 className="font-editorial mt-1 text-2xl font-bold tracking-tight text-[#17202E]">
            Efemérides y Conmemoraciones
          </h1>
          <p className="mt-1 text-sm text-[#4C586A]">
            Gestiona conmemoraciones nacionales y hechos históricos por fecha civil de Cuba
            (incluye 29 de febrero y fechas móviles). Las conmemoraciones nacionales se
            muestran siempre antes de cualquier efeméride histórica de ese día. Hoy en La
            Habana:{' '}
            <strong className="font-semibold text-[#17202E]">
              {formatSpanishDateLabel(havanaToday.month, havanaToday.day)} de{' '}
              {havanaToday.year}
            </strong>
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div className="text-right text-xs tabular-nums text-[#4C586A]">
            <div>
              <strong className="font-semibold text-[#17202E]">
                {summary?.totalCount ?? records.length}
              </strong>{' '}
              registro(s) ·{' '}
              <strong className="font-semibold text-[#C9363F]">
                {commemorationCount}
              </strong>{' '}
              conmemoraciones nacionales
            </div>
            <div>
              <strong className="font-semibold text-[#176A45]">
                {summary?.publishedCount ??
                  records.filter((r) => r.status === 'publicado').length}
              </strong>{' '}
              publicada(s) ·{' '}
              <strong className="font-semibold text-[#17202E]">
                {summary?.daysCoveredCount ?? 0}
              </strong>{' '}
              día(s) · rev. {summary?.revision ?? 0}
            </div>
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-2 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>

          <button
            type="button"
            onClick={openCreateModal}
            className="inline-flex min-h-[38px] items-center gap-1.5 bg-[#0C3168] px-3.5 py-2 text-xs font-medium text-white transition-colors hover:bg-[#09244D]"
          >
            <Plus className="h-3.5 w-3.5" />
            Nuevo registro
          </button>
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="flex items-start gap-2.5 border border-[#C9363F]/30 bg-[#FCEEEF] px-4 py-3 text-sm text-[#8E1F27]"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Selector de modo: Gestión por fecha vs Importar TXT */}
      <div className="flex flex-wrap items-center gap-2 border-b border-[#E2DDD2] pb-3">
        <button
          type="button"
          onClick={() => setTab('browse')}
          className={`inline-flex min-h-[38px] items-center gap-2 border px-4 py-1.5 text-xs font-semibold transition-colors ${
            tab === 'browse'
              ? 'border-[#0C3168] bg-[#0C3168] text-white'
              : 'border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]'
          }`}
        >
          <CalendarDays className="h-3.5 w-3.5" />
          Calendario y edición
        </button>
        <button
          type="button"
          onClick={() => setTab('import')}
          className={`inline-flex min-h-[38px] items-center gap-2 border px-4 py-1.5 text-xs font-semibold transition-colors ${
            tab === 'import'
              ? 'border-[#0C3168] bg-[#0C3168] text-white'
              : 'border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]'
          }`}
        >
          <FileUp className="h-3.5 w-3.5" />
          Cargar / recargar TXT UTF-8
        </button>
      </div>

      {tab === 'browse' && (
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
          <div className="space-y-4">
            {/* Barra de filtros */}
            <div className="border border-[#E2DDD2] bg-white p-4">
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
                <div>
                  <label
                    htmlFor="eph-year-view"
                    className="mb-1 block text-xs font-semibold text-[#4C586A]"
                  >
                    Año civil (móviles)
                  </label>
                  <select
                    id="eph-year-view"
                    value={viewYear}
                    onChange={(e) => setViewYear(Number(e.target.value))}
                    className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm tabular-nums text-[#17202E]"
                  >
                    {yearOptions.map((y) => (
                      <option key={y} value={y}>
                        {y}
                        {y === havanaToday.year ? ' (actual)' : ''}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="eph-month"
                    className="mb-1 block text-xs font-semibold text-[#4C586A]"
                  >
                    Mes
                  </label>
                  <select
                    id="eph-month"
                    value={selectedMonth}
                    onChange={(e) => setSelectedMonth(Number(e.target.value))}
                    className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E]"
                  >
                    {SPANISH_MONTH_NAMES.map((name, idx) => (
                      <option key={name} value={idx + 1}>
                        {String(idx + 1).padStart(2, '0')} · {name} (
                        {summary?.countsByMonth[idx] ?? 0})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="eph-day"
                    className="mb-1 block text-xs font-semibold text-[#4C586A]"
                  >
                    Día
                  </label>
                  <select
                    id="eph-day"
                    value={selectedDay === 'all' ? 'all' : String(selectedDay)}
                    onChange={(e) =>
                      setSelectedDay(
                        e.target.value === 'all' ? 'all' : Number(e.target.value)
                      )
                    }
                    className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E]"
                  >
                    <option value="all">Todo el mes</option>
                    {Array.from({ length: maxDaysSelectedMonth }, (_, idx) => {
                      const d = idx + 1;
                      const cnt = dayCountsInMonth[d] ?? 0;
                      return (
                        <option key={d} value={d}>
                          Día {d} {cnt > 0 ? `(${cnt})` : ''}
                        </option>
                      );
                    })}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="eph-status"
                    className="mb-1 block text-xs font-semibold text-[#4C586A]"
                  >
                    Estado
                  </label>
                  <select
                    id="eph-status"
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as EphemerisStatus | '')
                    }
                    className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E]"
                  >
                    <option value="">Todos</option>
                    <option value="publicado">Publicadas</option>
                    <option value="borrador">Borradores</option>
                    <option value="archivado">Archivadas</option>
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="eph-search"
                    className="mb-1 block text-xs font-semibold text-[#4C586A]"
                  >
                    Buscar en todo el año
                  </label>
                  <div className="relative">
                    <Search className="pointer-events-none absolute top-2.5 left-2.5 h-4 w-4 text-[#667080]" />
                    <input
                      id="eph-search"
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Título, texto, año..."
                      className="w-full border border-[#C9C2B3] bg-white py-2 pr-2.5 pl-8 text-sm text-[#17202E]"
                    />
                  </div>
                </div>
              </div>

              {/* Cuadrícula compacta de cobertura del mes */}
              <div className="mt-4 border-t border-[#E2DDD2] pt-3">
                <div className="mb-2 flex items-center justify-between text-[11px] text-[#667080]">
                  <span>
                    Cobertura de {SPANISH_MONTH_NAMES[selectedMonth - 1]} (haz clic en un
                    día)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setViewYear(havanaToday.year);
                      setSelectedMonth(havanaToday.month);
                      setSelectedDay(havanaToday.day);
                      setSearchQuery('');
                    }}
                    className="font-semibold text-[#0C3168] hover:underline"
                  >
                    Ir a hoy ({formatMonthDay(havanaToday.month, havanaToday.day)})
                  </button>
                </div>
                <div className="grid grid-cols-7 gap-1 sm:grid-cols-11">
                  {Array.from({ length: maxDaysSelectedMonth }, (_, idx) => {
                    const dayNum = idx + 1;
                    const count = dayCountsInMonth[dayNum] ?? 0;
                    const isSelected = selectedDay === dayNum && !searchQuery.trim();
                    const isToday =
                      selectedMonth === havanaToday.month &&
                      dayNum === havanaToday.day;
                    return (
                      <button
                        key={dayNum}
                        type="button"
                        onClick={() => {
                          setSearchQuery('');
                          setSelectedDay(dayNum);
                        }}
                        className={`flex min-h-[34px] flex-col items-center justify-center border px-1 py-1 text-[11px] tabular-nums transition-colors ${
                          isSelected
                            ? 'border-[#0C3168] bg-[#0C3168] font-semibold text-white'
                            : count > 0
                              ? 'border-[#0C3168]/30 bg-[#EDF2F8] font-medium text-[#0C3168] hover:border-[#0C3168]'
                              : 'border-[#E2DDD2] bg-[#FAF8F4] text-[#667080] hover:bg-[#F3EFE7]'
                        } ${isToday && !isSelected ? 'ring-1 ring-[#C9363F]' : ''}`}
                      >
                        <span>{dayNum}</span>
                        <span
                          className={`text-[9px] leading-none ${
                            isSelected ? 'text-white/80' : 'text-[#667080]'
                          }`}
                        >
                          {count > 0 ? count : '·'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Lista de efemérides */}
            <div className="border border-[#E2DDD2] bg-white">
              <div className="flex items-center justify-between border-b border-[#E2DDD2] px-4 py-3">
                <h2 className="text-sm font-semibold text-[#17202E]">
                  {searchQuery.trim()
                    ? `Resultados para "${searchQuery.trim()}"`
                    : selectedDay === 'all'
                      ? `${SPANISH_MONTH_NAMES[selectedMonth - 1]} completo`
                      : formatSpanishDateLabel(selectedMonth, selectedDay)}
                </h2>
                <span className="font-mono text-xs tabular-nums text-[#667080]">
                  {filteredEntries.length} elemento(s) · {viewYear}
                </span>
              </div>

              {filteredEntries.length === 0 ? (
                <div className="px-6 py-10 text-center">
                  <p className="text-sm font-medium text-[#17202E]">
                    {records.length === 0
                      ? 'Todavía no hay efemérides ni conmemoraciones cargadas en el catálogo.'
                      : 'No hay registros para el filtro seleccionado.'}
                  </p>
                  <p className="mx-auto mt-1 max-w-md text-xs text-[#667080]">
                    {records.length === 0
                      ? 'Puedes añadir registros individuales o cargar tu archivo TXT UTF-8 desde la pestaña "Cargar / recargar TXT UTF-8".'
                      : 'Prueba seleccionando otro día/mes, borrando la búsqueda o añadiendo un registro para esta fecha.'}
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-2">
                    <button
                      type="button"
                      onClick={openCreateModal}
                      className="inline-flex min-h-[36px] items-center gap-1.5 bg-[#0C3168] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#09244D]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Añadir en esta fecha
                    </button>
                    {records.length === 0 && (
                      <button
                        type="button"
                        onClick={() => setTab('import')}
                        className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7]"
                      >
                        <FileUp className="h-3.5 w-3.5" />
                        Ir a importar TXT
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <ul className="divide-y divide-[#E2DDD2]">
                  {filteredEntries.map(({ rec: item, resolved }) => {
                    const isCommemoration = item.kind === 'national_commemoration';
                    return (
                      <li
                        key={item._id}
                        className={`flex flex-col gap-3 px-4 py-3.5 sm:flex-row sm:items-start sm:justify-between ${
                          isCommemoration
                            ? 'border-l-2 border-l-[#C9363F] bg-[#FDF9F8]'
                            : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-2 text-xs">
                            <span
                              className={`font-mono font-semibold ${
                                isCommemoration ? 'text-[#C9363F]' : 'text-[#0C3168]'
                              }`}
                            >
                              {String(resolved.day).padStart(2, '0')}/
                              {String(resolved.month).padStart(2, '0')}
                            </span>
                            {isCommemoration ? (
                              <span className="border border-[#C9363F]/30 bg-[#FCEEEF] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#8E1F27] uppercase">
                                Conmemoración nacional
                              </span>
                            ) : (
                              <span className="font-mono text-[#4C586A]">
                                {item.year !== undefined ? item.year : 'Sin año'}
                              </span>
                            )}
                            <span
                              className={`border px-1.5 py-0.5 text-[10px] font-semibold ${statusBadgeClass(
                                item.status
                              )}`}
                            >
                              {statusBadgeLabel(item.status)}
                            </span>
                          </div>
                          {item.recurrence && (
                            <p className="text-[11px] font-medium text-[#8E1F27]">
                              Fecha móvil · {formatRecurrenceLabelEs(item.recurrence)} (
                              {viewYear}: {formatSpanishDateLabel(resolved.month, resolved.day)})
                            </p>
                          )}
                          {shouldShowSeparateEphemerisTitle(item.title, item.text) ? (
                            <>
                              <h3 className="font-editorial text-base font-bold text-[#17202E]">
                                {item.title}
                              </h3>
                              <p className="whitespace-pre-line text-sm leading-relaxed text-[#4C586A]">
                                {item.text}
                              </p>
                            </>
                          ) : (
                            <p className="whitespace-pre-line text-sm leading-relaxed text-[#17202E]">
                              {item.text}
                            </p>
                          )}
                          {item.source && (
                            <p className="text-xs text-[#667080]">
                              Fuente: {item.source}
                            </p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditModal(item)}
                            className="inline-flex min-h-[34px] items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7]"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                            Editar
                          </button>
                          <button
                            type="button"
                            onClick={() => setPendingDelete(item)}
                            aria-label={`Eliminar ${item.title}`}
                            className="inline-flex min-h-[34px] items-center gap-1 border border-[#C9363F]/30 bg-white px-2.5 py-1 text-xs font-medium text-[#8E1F27] hover:bg-[#FCEEEF]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>

          {/* Vista previa móvil fiel al carrusel de Inicio en Android */}
          <aside className="space-y-4">
            <div className="border border-[#E2DDD2] bg-white p-4">
              <div className="mb-3 flex items-center gap-2 text-xs font-semibold text-[#0C3168]">
                <Smartphone className="h-4 w-4" />
                <span>Efemérides y Conmemoraciones · Vista móvil</span>
              </div>
              <p className="mb-3 text-[11px] leading-relaxed text-[#667080]">
                Carrusel de Inicio en Android justo antes de Destacada y Novedades para{' '}
                <strong className="text-[#17202E]">
                  {formatSpanishDateLabel(
                    previewMonth,
                    Math.min(previewDay, getMaxDaysInMonth(previewMonth))
                  )}{' '}
                  de {viewYear}
                </strong>
                . Las conmemoraciones nacionales aparecen primero. Solo se muestran
                registros publicados.
              </p>

              <div className="border border-[#D7D1C5] bg-[#FAF8F4] p-3">
                {activePreviewEntry ? (
                  <div
                    className={`space-y-2 border bg-white p-3.5 ${
                      activePreviewEntry.rec.kind === 'national_commemoration'
                        ? 'border-[#C9363F]/35 border-l-2 border-l-[#C9363F]'
                        : 'border-[#0C3168]/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className={`text-[10px] font-bold tracking-wider uppercase ${
                          activePreviewEntry.rec.kind === 'national_commemoration'
                            ? 'text-[#C9363F]'
                            : 'text-[#0C3168]'
                        }`}
                      >
                        {activePreviewEntry.rec.kind === 'national_commemoration'
                          ? 'Conmemoración nacional'
                          : 'Efeméride'}{' '}
                        · {activePreviewEntry.resolved.day}{' '}
                        {SPANISH_MONTH_NAMES[activePreviewEntry.resolved.month - 1]?.slice(
                          0,
                          3
                        )}
                      </span>
                      {activePreviewEntry.rec.kind !== 'national_commemoration' &&
                        activePreviewEntry.rec.year !== undefined && (
                          <span className="font-mono text-[11px] font-bold text-[#0C3168]">
                            {activePreviewEntry.rec.year}
                          </span>
                        )}
                    </div>
                    {activePreviewEntry.rec.recurrence && (
                      <p className="text-[10px] font-medium text-[#8E1F27]">
                        Fecha móvil ·{' '}
                        {formatRecurrenceLabelEs(activePreviewEntry.rec.recurrence)} (
                        {viewYear})
                      </p>
                    )}
                    {shouldShowSeparateEphemerisTitle(
                      activePreviewEntry.rec.title,
                      activePreviewEntry.rec.text
                    ) ? (
                      <>
                        <h4 className="font-editorial text-sm font-bold leading-snug text-[#17202E]">
                          {activePreviewEntry.rec.title}
                        </h4>
                        <p className="whitespace-pre-line text-xs leading-relaxed text-[#4C586A]">
                          {activePreviewEntry.rec.text}
                        </p>
                      </>
                    ) : (
                      <p className="whitespace-pre-line text-xs leading-relaxed text-[#17202E]">
                        {activePreviewEntry.rec.text}
                      </p>
                    )}
                    {activePreviewEntry.rec.source && (
                      <p className="border-t border-[#E2DDD2] pt-2 text-[10px] text-[#667080]">
                        {activePreviewEntry.rec.source}
                      </p>
                    )}

                    {previewEntries.length > 1 && (
                      <div className="flex items-center justify-between border-t border-[#E2DDD2] pt-2">
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewSlideIndex((prev) =>
                              prev === 0 ? previewEntries.length - 1 : prev - 1
                            )
                          }
                          aria-label="Tarjeta anterior"
                          className="inline-flex h-7 w-7 items-center justify-center border border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]"
                        >
                          <ChevronLeft className="h-4 w-4" />
                        </button>
                        <span className="font-mono text-[10px] tabular-nums text-[#667080]">
                          {previewSlideIndex + 1} / {previewEntries.length}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewSlideIndex((prev) =>
                              prev + 1 >= previewEntries.length ? 0 : prev + 1
                            )
                          }
                          aria-label="Siguiente tarjeta"
                          className="inline-flex h-7 w-7 items-center justify-center border border-[#C9C2B3] bg-white text-[#17202E] hover:bg-[#F3EFE7]"
                        >
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="border border-dashed border-[#C9C2B3] bg-white/60 p-4 text-center text-[11px] text-[#667080]">
                    Sin efemérides ni conmemoraciones publicadas para esta fecha. En
                    Android el carrusel se oculta automáticamente y muestra Destacada y
                    Novedades.
                  </div>
                )}

                <div className="mt-3 space-y-1.5 opacity-60">
                  <div className="h-3 w-20 bg-[#D7D1C5]" />
                  <div className="border border-[#E2DDD2] bg-white p-2.5 text-[10px] text-[#667080]">
                    Publicación destacada (homeFeed sin cambios)
                  </div>
                  <div className="border border-[#E2DDD2] bg-white p-2 text-[10px] text-[#667080]">
                    Novedades editoriales
                  </div>
                </div>
              </div>
            </div>
          </aside>
        </div>
      )}

      {tab === 'import' && (
        <div className="space-y-6">
          {/* Guía y muestras descargables */}
          <div className="grid gap-4 lg:grid-cols-3">
            <div className="border border-[#E2DDD2] bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#17202E]">
                    Calendario anual (español)
                  </h2>
                  <p className="mt-1 text-xs text-[#4C586A]">
                    Nativo para listados anuales con encabezados{' '}
                    <code>Efemérides de Mes</code>, <code>Día N de mes:</code> y{' '}
                    <code>Conmemoraciones Nacionales:</code> (incluye fechas móviles).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadUtf8TxtFile(
                      'muestra-efemerides-y-conmemoraciones.txt',
                      SAMPLE_EPHEMERIDES_CALENDAR_ES_TXT
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0C3168] hover:bg-[#EDF2F8]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Muestra
                </button>
              </div>
              <pre className="mt-3 overflow-x-auto border border-[#E2DDD2] bg-[#FAF8F4] p-3 font-mono text-[11px] leading-relaxed text-[#17202E]">
{`Efemérides de Enero

Día 28 de enero:
Conmemoraciones Nacionales: Conmemoración fija de ejemplo.
1853: Natalicio de ejemplo.`}
              </pre>
            </div>

            <div className="border border-[#E2DDD2] bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#17202E]">
                    Bloques etiquetados
                  </h2>
                  <p className="mt-1 text-xs text-[#4C586A]">
                    Ideal para textos largos o con varios párrafos. Separa cada registro
                    con <code>---</code> o línea en blanco.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadUtf8TxtFile(
                      'muestra-efemerides-bloques.txt',
                      SAMPLE_EPHEMERIDES_BLOCKS_TXT
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0C3168] hover:bg-[#EDF2F8]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Muestra
                </button>
              </div>
              <pre className="mt-3 overflow-x-auto border border-[#E2DDD2] bg-[#FAF8F4] p-3 font-mono text-[11px] leading-relaxed text-[#17202E]">
{`DD/MM: 19/05
AÑO: 1895
TÍTULO: Ejemplo ilustrativo
TEXTO: Descripción en una o varias líneas.
FUENTE: Opcional
---`}
              </pre>
            </div>

            <div className="border border-[#E2DDD2] bg-white p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-[#17202E]">
                    Líneas delimitadas por <code>|</code>
                  </h2>
                  <p className="mt-1 text-xs text-[#4C586A]">
                    Compacto para listados tabulares. <code>AÑO</code> y{' '}
                    <code>FUENTE</code> son opcionales; usa <code>\n</code> para saltos
                    de línea.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    downloadUtf8TxtFile(
                      'muestra-efemerides-lineas.txt',
                      SAMPLE_EPHEMERIDES_PIPE_TXT
                    )
                  }
                  className="inline-flex shrink-0 items-center gap-1.5 border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#0C3168] hover:bg-[#EDF2F8]"
                >
                  <Download className="h-3.5 w-3.5" />
                  Muestra
                </button>
              </div>
              <pre className="mt-3 overflow-x-auto border border-[#E2DDD2] bg-[#FAF8F4] p-3 font-mono text-[11px] leading-relaxed text-[#17202E]">
{`DD/MM|AÑO|TÍTULO|TEXTO|FUENTE
29/02||Ejemplo bisiesto|Texto sin año.|
19/05|1895|Ejemplo|Línea 1\\nLínea 2.|Fuente`}
              </pre>
            </div>
          </div>

          {/* Carga de archivo / editor de texto */}
          <div className="border border-[#E2DDD2] bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#17202E]">
                  Contenido TXT UTF-8
                </h2>
                <p className="text-xs text-[#667080]">
                  {txtFileName
                    ? `Archivo cargado: ${txtFileName}`
                    : 'Sube un archivo .txt UTF-8 o pega el contenido directamente. No se guarda nada hasta confirmar.'}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,text/plain"
                  onChange={(e) => void handleTxtFileChange(e)}
                  className="sr-only"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 border border-[#0C3168] bg-white px-3 py-1.5 text-xs font-semibold text-[#0C3168] hover:bg-[#EDF2F8]"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Seleccionar archivo TXT
                </button>
                {rawTxt && (
                  <button
                    type="button"
                    onClick={() => {
                      setRawTxt('');
                      setTxtFileName(null);
                      setImportResult(null);
                      setImportError(null);
                    }}
                    className="inline-flex min-h-[36px] items-center gap-1 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#4C586A] hover:bg-[#F3EFE7]"
                  >
                    <X className="h-3.5 w-3.5" />
                    Limpiar
                  </button>
                )}
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label
                  htmlFor="eph-format"
                  className="mb-1 block text-xs font-semibold text-[#4C586A]"
                >
                  Detección de formato
                </label>
                <select
                  id="eph-format"
                  value={formatHint}
                  onChange={(e) =>
                    setFormatHint(e.target.value as EphemerisTxtFormat)
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-xs text-[#17202E]"
                >
                  <option value="auto">
                    Autodetectar
                    {parseResult && parseResult.detectedFormat !== 'empty'
                      ? ` (${
                          parseResult.detectedFormat === 'calendar_es'
                            ? 'Calendario anual'
                            : parseResult.detectedFormat === 'blocks'
                              ? 'Bloques'
                              : 'Líneas |'
                        })`
                      : ''}
                  </option>
                  <option value="calendar_es">Forzar calendario anual (español)</option>
                  <option value="blocks">Forzar bloques etiquetados</option>
                  <option value="pipe">Forzar líneas con |</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="eph-default-status"
                  className="mb-1 block text-xs font-semibold text-[#4C586A]"
                >
                  Estado asignado
                </label>
                <select
                  id="eph-default-status"
                  value={importDefaultStatus}
                  onChange={(e) =>
                    setImportDefaultStatus(e.target.value as EphemerisStatus)
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-xs text-[#17202E]"
                >
                  <option value="publicado">Publicado (visible en Android)</option>
                  <option value="borrador">Borrador (solo panel)</option>
                </select>
              </div>

              <div className="sm:col-span-2">
                <label
                  htmlFor="eph-import-mode"
                  className="mb-1 block text-xs font-semibold text-[#4C586A]"
                >
                  Modo de importación
                </label>
                <select
                  id="eph-import-mode"
                  value={importMode}
                  onChange={(e) => {
                    setImportMode(e.target.value as EphemerisImportMode);
                    setImportResult(null);
                    setImportError(null);
                  }}
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-xs text-[#17202E]"
                >
                  <option value="upsert">
                    Agregar / actualizar (predeterminado — conserva fechas ajenas)
                  </option>
                  <option value="replace_month">
                    Reemplazar un mes completo (requiere confirmación)
                  </option>
                  <option value="replace_year">
                    Reemplazar un año histórico (requiere confirmación)
                  </option>
                </select>
              </div>
            </div>

            {importMode === 'replace_month' && (
              <div className="border border-[#C9363F]/30 bg-[#FCEEEF] p-3.5 text-xs text-[#8E1F27] space-y-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor="eph-replace-month" className="font-semibold">
                    Mes a reemplazar:
                  </label>
                  <select
                    id="eph-replace-month"
                    value={replaceMonth}
                    onChange={(e) => setReplaceMonth(Number(e.target.value))}
                    className="border border-[#C9363F]/40 bg-white px-2 py-1 text-xs text-[#17202E]"
                  >
                    {SPANISH_MONTH_NAMES.map((m, idx) => (
                      <option key={m} value={idx + 1}>
                        {String(idx + 1).padStart(2, '0')} · {m}
                      </option>
                    ))}
                  </select>
                  <span className="font-mono">
                    {scopeExistingCount !== null
                      ? `Registros actuales en este mes: ${scopeExistingCount}`
                      : scopeCountError || 'Consultando ámbito...'}
                  </span>
                </div>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmReplaceChecked}
                    onChange={(e) => setConfirmReplaceChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Confirmo reemplazar{' '}
                    <strong>{scopeExistingCount ?? '—'}</strong> efeméride(s) de{' '}
                    <strong>{SPANISH_MONTH_NAMES[replaceMonth - 1]}</strong>. Las demás
                    fechas y documentos no serán alterados.
                  </span>
                </label>
              </div>
            )}

            {importMode === 'replace_year' && (
              <div className="border border-[#C9363F]/30 bg-[#FCEEEF] p-3.5 text-xs text-[#8E1F27] space-y-2.5">
                <div className="flex flex-wrap items-center gap-3">
                  <label htmlFor="eph-replace-year" className="font-semibold">
                    Año histórico a reemplazar:
                  </label>
                  <input
                    id="eph-replace-year"
                    type="number"
                    min={1}
                    max={2100}
                    value={replaceYearText}
                    onChange={(e) => setReplaceYearText(e.target.value)}
                    placeholder="ej. 1895"
                    className="w-28 border border-[#C9363F]/40 bg-white px-2 py-1 text-xs text-[#17202E]"
                  />
                  <span className="font-mono">
                    {scopeExistingCount !== null
                      ? `Registros actuales de ese año: ${scopeExistingCount}`
                      : scopeCountError || 'Indica un año válido'}
                  </span>
                </div>
                <label className="flex items-start gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={confirmReplaceChecked}
                    onChange={(e) => setConfirmReplaceChecked(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    Confirmo reemplazar{' '}
                    <strong>{scopeExistingCount ?? '—'}</strong> efeméride(s) del año
                    histórico <strong>{replaceYearText || '—'}</strong>. Los demás años y
                    documentos no serán alterados.
                  </span>
                </label>
              </div>
            )}

            <textarea
              value={rawTxt}
              onChange={(e) => {
                setRawTxt(e.target.value);
                setImportResult(null);
                setImportError(null);
              }}
              rows={9}
              placeholder="Pega aquí tu TXT UTF-8 en formato calendario anual (Efemérides de Mes), bloques etiquetados o líneas delimitadas por |..."
              className="w-full border border-[#C9C2B3] bg-[#FAF8F4] p-3 font-mono text-xs leading-relaxed text-[#17202E]"
            />

            {/* Resumen y errores por línea */}
            {parseResult && (
              <div className="space-y-4 border-t border-[#E2DDD2] pt-4">
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                  <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-2.5 text-center">
                    <div className="font-mono text-lg font-bold text-[#176A45]">
                      {previewSummary?.toCreate ?? 0}
                    </div>
                    <div className="text-[11px] text-[#4C586A]">Crear</div>
                  </div>
                  <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-2.5 text-center">
                    <div className="font-mono text-lg font-bold text-[#0C3168]">
                      {previewSummary?.toUpdate ?? 0}
                    </div>
                    <div className="text-[11px] text-[#4C586A]">Actualizar</div>
                  </div>
                  <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-2.5 text-center">
                    <div className="font-mono text-lg font-bold text-[#667080]">
                      {(previewSummary?.toSkip ?? 0) +
                        parseResult.skippedIdenticalInFile}
                    </div>
                    <div className="text-[11px] text-[#4C586A]">Omitir (idénticas)</div>
                  </div>
                  <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-2.5 text-center">
                    <div className="font-mono text-lg font-bold text-[#8A5B0A]">
                      {parseResult.warnings.length}
                    </div>
                    <div className="text-[11px] text-[#4C586A]">Advertencias</div>
                  </div>
                  <div className="border border-[#E2DDD2] bg-[#FAF8F4] p-2.5 text-center">
                    <div className="font-mono text-lg font-bold text-[#C9363F]">
                      {parseResult.errors.length + (scopeValidationError ? 1 : 0)}
                    </div>
                    <div className="text-[11px] text-[#4C586A]">Errores</div>
                  </div>
                </div>

                {parseResult.items.length > 0 && (() => {
                  const commTotal = parseResult.items.filter(
                    (i) => i.kind === 'national_commemoration'
                  ).length;
                  const movableTotal = parseResult.items.filter(
                    (i) => i.recurrence !== undefined
                  ).length;
                  const withYearTotal = parseResult.items.filter(
                    (i) => i.kind !== 'national_commemoration' && i.year !== undefined
                  ).length;
                  const noYearTotal =
                    parseResult.items.length - commTotal - withYearTotal;
                  return (
                    <p className="text-xs text-[#4C586A]">
                      Total validado:{' '}
                      <strong className="font-semibold text-[#17202E]">
                        {parseResult.items.length}
                      </strong>{' '}
                      registro(s) —{' '}
                      <strong className="font-semibold text-[#8E1F27]">
                        {commTotal}
                      </strong>{' '}
                      conmemoraciones nacionales
                      {movableTotal > 0 ? ` (${movableTotal} móvil/es)` : ''},{' '}
                      <strong className="font-semibold text-[#17202E]">
                        {withYearTotal}
                      </strong>{' '}
                      efemérides con año y{' '}
                      <strong className="font-semibold text-[#17202E]">
                        {noYearTotal}
                      </strong>{' '}
                      sin año.
                    </p>
                  );
                })()}

                {scopeValidationError && (
                  <div className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]">
                    {scopeValidationError}
                  </div>
                )}

                {parseResult.errors.length > 0 && (
                  <div className="border border-[#C9363F]/30 bg-[#FCEEEF] p-3">
                    <p className="mb-1.5 text-xs font-semibold text-[#8E1F27]">
                      Errores detectados (corrige antes de importar):
                    </p>
                    <ul className="max-h-40 space-y-1 overflow-y-auto text-xs text-[#8E1F27]">
                      {parseResult.errors.map((err, i) => (
                        <li key={`${err.line}-${err.code}-${i}`}>
                          <span className="font-mono font-semibold">
                            Línea {err.line}:
                          </span>{' '}
                          {err.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {parseResult.warnings.length > 0 && (
                  <div className="border border-[#8A5B0A]/25 bg-[#FBF4E4] p-3">
                    <p className="mb-1 text-xs font-semibold text-[#8A5B0A]">
                      Advertencias:
                    </p>
                    <ul className="max-h-32 space-y-1 overflow-y-auto text-xs text-[#8A5B0A]">
                      {parseResult.warnings.map((w, i) => (
                        <li key={`${w.line}-${w.code}-${i}`}>
                          <span className="font-mono font-semibold">
                            Línea {w.line}:
                          </span>{' '}
                          {w.message}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {previewSummary && previewSummary.rows.length > 0 && (
                  <div className="max-h-72 overflow-auto border border-[#E2DDD2]">
                    <table className="w-full text-left text-xs">
                      <thead className="sticky top-0 border-b border-[#E2DDD2] bg-[#FAF8F4] text-[#4C586A]">
                        <tr>
                          <th className="px-3 py-2 font-semibold">Acción</th>
                          <th className="px-3 py-2 font-semibold">Fecha</th>
                          <th className="px-3 py-2 font-semibold">Año</th>
                          <th className="px-3 py-2 font-semibold">Descripción / Título</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2DDD2]">
                        {previewSummary.rows.slice(0, 120).map((row) => {
                          const isComm = row.entry.kind === 'national_commemoration';
                          return (
                            <tr
                              key={row.entry.stableKey}
                              className={isComm ? 'bg-[#FDF9F8]' : undefined}
                            >
                              <td className="px-3 py-2 whitespace-nowrap font-semibold">
                                {row.action === 'create' ? (
                                  <span className="text-[#176A45]">Crear</span>
                                ) : row.action === 'update' ? (
                                  <span className="text-[#0C3168]">Actualizar</span>
                                ) : (
                                  <span className="text-[#667080]">Omitir</span>
                                )}
                              </td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {String(row.entry.day).padStart(2, '0')}/
                                {String(row.entry.month).padStart(2, '0')}
                              </td>
                              <td className="px-3 py-2 font-mono whitespace-nowrap">
                                {isComm ? (
                                  <span className="text-[#8E1F27]">
                                    {row.entry.recurrence ? 'Móvil' : 'Nac.'}
                                  </span>
                                ) : (
                                  row.entry.year ?? '—'
                                )}
                              </td>
                              <td className="px-3 py-2 text-[#17202E]">
                                {isComm && (
                                  <span className="mr-1.5 border border-[#C9363F]/30 bg-[#FCEEEF] px-1 py-0.5 text-[10px] font-bold text-[#8E1F27] uppercase">
                                    Conmemoración
                                  </span>
                                )}
                                {shouldShowSeparateEphemerisTitle(
                                  row.entry.title,
                                  row.entry.text
                                )
                                  ? row.entry.title
                                  : row.entry.text}
                                {row.entry.recurrence && (
                                  <span className="ml-1.5 text-[11px] text-[#8E1F27]">
                                    ({formatRecurrenceLabelEs(row.entry.recurrence)})
                                  </span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                    {previewSummary.rows.length > 120 && (
                      <div className="border-t border-[#E2DDD2] bg-[#FAF8F4] px-3 py-2 text-[11px] text-[#667080]">
                        Mostrando 120 de {previewSummary.rows.length} registros.
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {importError && (
              <div
                role="alert"
                className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3.5 py-2.5 text-xs text-[#8E1F27]"
              >
                {importError}
              </div>
            )}

            {importResult && (
              <div
                role="status"
                className="flex items-start gap-2 border border-[#176A45]/25 bg-[#ECF6F0] px-3.5 py-2.5 text-xs text-[#176A45]"
              >
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Importación completada (rev. {importResult.revision}):{' '}
                  <strong>{importResult.created}</strong> creada(s),{' '}
                  <strong>{importResult.updated}</strong> actualizada(s),{' '}
                  <strong>{importResult.skipped}</strong> omitida(s)
                  {importResult.deleted > 0
                    ? `, ${importResult.deleted} reemplazada(s)`
                    : ''}
                  . Total en catálogo: {importResult.totalCount}.
                </span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#E2DDD2] pt-4">
              <button
                type="button"
                disabled={!canRunImport}
                onClick={() => {
                  if (importMode === 'upsert') {
                    void executeImport();
                  } else {
                    setPendingReplaceConfirm(true);
                  }
                }}
                className={`inline-flex min-h-[40px] items-center gap-2 px-5 py-2 text-xs font-semibold text-white transition-colors disabled:opacity-45 ${
                  importMode === 'upsert'
                    ? 'bg-[#0C3168] hover:bg-[#09244D]'
                    : 'bg-[#C9363F] hover:bg-[#A62831]'
                }`}
              >
                <FileUp className="h-4 w-4" />
                {importBusy
                  ? 'Importando...'
                  : importMode === 'upsert'
                    ? 'Importar efemérides'
                    : 'Revisar y reemplazar ámbito'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de creación/edición individual */}
      {editorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#17202E]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-label={editorForm.id ? 'Editar registro' : 'Nuevo registro'}
        >
          <form
            onSubmit={(e) => void handleSaveEditor(e)}
            className="w-full max-w-lg border border-[#E2DDD2] bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-[#E2DDD2] pb-3">
              <h2 className="font-editorial text-lg font-bold text-[#17202E]">
                {editorForm.id ? 'Editar registro' : 'Nuevo registro'}
              </h2>
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                aria-label="Cerrar"
                className="p-1 text-[#667080] hover:text-[#17202E]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                Tipo
              </label>
              <select
                value={editorForm.kind}
                onChange={(e) => {
                  const nextKind = e.target.value as EphemerisKind;
                  setEditorForm((prev) => ({
                    ...prev,
                    kind: nextKind,
                    yearText:
                      nextKind === 'national_commemoration' ? '' : prev.yearText,
                    recurrence:
                      nextKind === 'national_commemoration'
                        ? prev.recurrence
                        : undefined,
                  }));
                }}
                className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E]"
              >
                <option value="ephemeris">Efeméride histórica</option>
                <option value="national_commemoration">
                  Conmemoración nacional (se muestra primero)
                </option>
              </select>
            </div>

            {editorForm.recurrence && (
              <div className="border border-[#C9363F]/25 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]">
                Fecha móvil conservada:{' '}
                <strong>{formatRecurrenceLabelEs(editorForm.recurrence)}</strong>. Se
                recalcula automáticamente para cada año civil en Cuba.
              </div>
            )}

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                  Mes
                </label>
                <select
                  value={editorForm.month}
                  disabled={Boolean(editorForm.recurrence)}
                  onChange={(e) => {
                    const nextMonth = Number(e.target.value);
                    const maxD = getMaxDaysInMonth(nextMonth);
                    setEditorForm((prev) => ({
                      ...prev,
                      month: nextMonth,
                      day: Math.min(prev.day, maxD),
                    }));
                  }}
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7] disabled:text-[#667080]"
                >
                  {SPANISH_MONTH_NAMES.map((m, i) => (
                    <option key={m} value={i + 1}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                  Día
                </label>
                <select
                  value={editorForm.day}
                  disabled={Boolean(editorForm.recurrence)}
                  onChange={(e) =>
                    setEditorForm((prev) => ({
                      ...prev,
                      day: Number(e.target.value),
                    }))
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7] disabled:text-[#667080]"
                >
                  {Array.from(
                    { length: getMaxDaysInMonth(editorForm.month) },
                    (_, i) => (
                      <option key={i + 1} value={i + 1}>
                        {i + 1}
                      </option>
                    )
                  )}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                  Año (opcional)
                </label>
                <input
                  type="number"
                  min={1}
                  max={2100}
                  disabled={editorForm.kind === 'national_commemoration'}
                  value={editorForm.yearText}
                  onChange={(e) =>
                    setEditorForm((prev) => ({
                      ...prev,
                      yearText: e.target.value,
                    }))
                  }
                  placeholder={
                    editorForm.kind === 'national_commemoration' ? 'No aplica' : '1895'
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-sm text-[#17202E] disabled:bg-[#F3EFE7] disabled:text-[#667080]"
                />
              </div>
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                Título ({editorForm.title.length}/{MAX_EPHEMERIS_TITLE_LENGTH})
              </label>
              <input
                type="text"
                required
                maxLength={MAX_EPHEMERIS_TITLE_LENGTH}
                value={editorForm.title}
                onChange={(e) =>
                  setEditorForm((prev) => ({ ...prev, title: e.target.value }))
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E]"
              />
            </div>

            <div>
              <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                Texto ({editorForm.text.length}/{MAX_EPHEMERIS_TEXT_LENGTH})
              </label>
              <textarea
                required
                rows={4}
                maxLength={MAX_EPHEMERIS_TEXT_LENGTH}
                value={editorForm.text}
                onChange={(e) =>
                  setEditorForm((prev) => ({ ...prev, text: e.target.value }))
                }
                className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm leading-relaxed text-[#17202E]"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                  Fuente (opcional)
                </label>
                <input
                  type="text"
                  maxLength={MAX_EPHEMERIS_SOURCE_LENGTH}
                  value={editorForm.source}
                  onChange={(e) =>
                    setEditorForm((prev) => ({
                      ...prev,
                      source: e.target.value,
                    }))
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#4C586A]">
                  Estado
                </label>
                <select
                  value={editorForm.status}
                  onChange={(e) =>
                    setEditorForm((prev) => ({
                      ...prev,
                      status: e.target.value as EphemerisStatus,
                    }))
                  }
                  className="w-full border border-[#C9C2B3] bg-white px-3 py-2 text-sm text-[#17202E]"
                >
                  <option value="publicado">Publicada</option>
                  <option value="borrador">Borrador</option>
                  <option value="archivado">Archivada</option>
                </select>
              </div>
            </div>

            {editorError && (
              <div
                role="alert"
                className="border border-[#C9363F]/30 bg-[#FCEEEF] px-3 py-2 text-xs text-[#8E1F27]"
              >
                {editorError}
              </div>
            )}

            <div className="flex justify-end gap-2 border-t border-[#E2DDD2] pt-3">
              <button
                type="button"
                onClick={() => setEditorOpen(false)}
                className="border border-[#C9C2B3] bg-white px-4 py-2 text-xs font-medium text-[#17202E] hover:bg-[#F3EFE7]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={editorBusy}
                className="bg-[#0C3168] px-4 py-2 text-xs font-semibold text-white hover:bg-[#09244D] disabled:opacity-50"
              >
                {editorBusy ? 'Guardando...' : 'Guardar registro'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de confirmación para eliminar registro individual */}
      <ConfirmModal
        open={pendingDelete !== null}
        title={
          pendingDelete?.kind === 'national_commemoration'
            ? 'Eliminar conmemoración nacional'
            : 'Eliminar efeméride'
        }
        description={
          pendingDelete
            ? `¿Deseas eliminar "${pendingDelete.title}" (${formatSpanishDateLabel(
                pendingDelete.month,
                pendingDelete.day
              )}${pendingDelete.year ? ` de ${pendingDelete.year}` : ''})?`
            : ''
        }
        warningNote="El cambio se sincroniza de inmediato y aumenta la revisión global para la caché offline de Android."
        confirmLabel="Eliminar registro"
        tone="danger"
        busy={deleteBusy}
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => void handleConfirmDelete()}
      />

      {/* Modal de confirmación para reemplazo explícito de mes o año */}
      <ConfirmModal
        open={pendingReplaceConfirm}
        title={
          importMode === 'replace_month'
            ? `Reemplazar ${SPANISH_MONTH_NAMES[replaceMonth - 1]}`
            : `Reemplazar año histórico ${replaceYearText}`
        }
        description={`Se eliminarán ${scopeExistingCount ?? 0} efeméride(s) existentes dentro de este ámbito y se insertarán ${parseResult?.items.length ?? 0} registro(s) validados del archivo TXT.`}
        warningNote="Operación atómica verificada en el servidor. No se modificarán otras fechas, meses, años ni documentos del catálogo."
        confirmLabel="Confirmar reemplazo"
        tone="danger"
        busy={importBusy}
        onCancel={() => setPendingReplaceConfirm(false)}
        onConfirm={() => void executeImport()}
      />
    </div>
  );
}
