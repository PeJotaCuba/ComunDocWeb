import { useState } from 'react';
import { ImagePlus, RefreshCw, Trash2, User } from 'lucide-react';
import type {
  AuthorPortraitSummary,
  AuthorSpeakerId,
} from '../types/comundoc.ts';
import { CANONICAL_SPEAKERS } from '../lib/editorialClassifier.ts';
import { formatBytes, formatDateTime } from '../lib/validation.ts';

const ALLOWED_IMAGE_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
]);
const MAX_PORTRAIT_BYTES = 1 * 1024 * 1024;

interface SpeakerPortraitsPanelProps {
  portraits: AuthorPortraitSummary[];
  loading: boolean;
  error?: string;
  onRefresh: () => void;
  onUploadPortrait: (params: {
    speakerId: AuthorSpeakerId;
    file: File;
    imageAlt?: string;
    imageCredit?: string;
  }) => Promise<void>;
  onRemovePortrait: (speakerId: AuthorSpeakerId) => Promise<void>;
}

export function SpeakerPortraitsPanel({
  portraits,
  loading,
  error,
  onRefresh,
  onUploadPortrait,
  onRemovePortrait,
}: SpeakerPortraitsPanelProps) {
  const [busySpeaker, setBusySpeaker] = useState<AuthorSpeakerId | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const [localSuccess, setLocalSuccess] = useState<string | null>(null);
  const [credits, setCredits] = useState<Record<string, string>>({});
  const [alts, setAlts] = useState<Record<string, string>>({});

  const byId = new Map(portraits.map((p) => [p.speakerId, p]));

  const handleFileChange = async (
    speakerId: AuthorSpeakerId,
    displayName: string,
    file: File | undefined
  ) => {
    if (!file) return;
    setLocalError(null);
    setLocalSuccess(null);

    const mime = file.type.toLowerCase();
    if (!ALLOWED_IMAGE_MIME_TYPES.has(mime)) {
      setLocalError(
        'Formato no permitido. Usa únicamente imágenes JPEG, PNG o WebP.'
      );
      return;
    }
    if (file.size > MAX_PORTRAIT_BYTES) {
      setLocalError(
        `La imagen pesa ${formatBytes(file.size)} y supera el máximo permitido de 1 MB para retratos.`
      );
      return;
    }

    setBusySpeaker(speakerId);
    try {
      await onUploadPortrait({
        speakerId,
        file,
        imageAlt:
          alts[speakerId]?.trim() || `Retrato oficial de ${displayName}`,
        imageCredit: credits[speakerId]?.trim() || undefined,
      });
      setLocalSuccess(`Retrato actualizado para ${displayName}.`);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No se pudo subir el retrato del orador.'
      );
    } finally {
      setBusySpeaker(null);
    }
  };

  const handleRemove = async (
    speakerId: AuthorSpeakerId,
    displayName: string
  ) => {
    setLocalError(null);
    setLocalSuccess(null);
    setBusySpeaker(speakerId);
    try {
      await onRemovePortrait(speakerId);
      setLocalSuccess(`Retrato retirado para ${displayName}.`);
    } catch (err) {
      setLocalError(
        err instanceof Error
          ? err.message
          : 'No se pudo retirar el retrato del orador.'
      );
    } finally {
      setBusySpeaker(null);
    }
  };

  return (
    <section
      aria-label="Retratos oficiales de oradores de Discursos"
      className="border border-[#E2DDD2] bg-white"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E2DDD2] bg-[#FAF8F4] px-5 py-3.5">
        <div>
          <h2 className="font-editorial text-base font-bold text-[#17202E]">
            Retratos oficiales por orador (Discursos)
          </h2>
          <p className="mt-0.5 text-xs text-[#4C586A]">
            Sincronizados con la sección Discursos en ComunDoc Android mediante{' '}
            <span className="font-mono">authorPortraits</span> · Original 1:1 (JPEG, PNG o WebP ≤ 1 MB) + miniatura WebP automática (256 px).
          </p>
        </div>

        <button
          type="button"
          onClick={onRefresh}
          disabled={loading}
          className="inline-flex min-h-[38px] items-center gap-1.5 border border-[#C9C2B3] bg-white px-3 py-1.5 text-xs font-medium text-[#17202E] transition-colors hover:bg-[#F3EFE7] disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar retratos
        </button>
      </div>

      {(error || localError) && (
        <div
          role="alert"
          className="border-b border-[#C9363F]/25 bg-[#FCEEEF] px-5 py-2.5 text-xs text-[#8E1F27]"
        >
          {localError || error}
        </div>
      )}

      {localSuccess && (
        <div
          role="status"
          className="border-b border-[#176A45]/25 bg-[#ECF6F0] px-5 py-2.5 text-xs text-[#176A45]"
        >
          {localSuccess}
        </div>
      )}

      <div className="grid grid-cols-1 divide-y divide-[#E2DDD2] md:grid-cols-3 md:divide-x md:divide-y-0">
        {CANONICAL_SPEAKERS.map((speaker) => {
          const summary = byId.get(speaker.speakerId);
          const isBusy = busySpeaker === speaker.speakerId;
          const hasPortrait = Boolean(summary?.hasPortrait && summary.imageUrl);
          const inputId = `portrait-file-${speaker.speakerId}`;

          return (
            <div
              key={speaker.speakerId}
              className="flex flex-col justify-between space-y-4 p-5"
            >
              <div className="flex items-start gap-3.5">
                <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden border border-[#E2DDD2] bg-[#FAF8F4]">
                  {hasPortrait ? (
                    <img
                      src={summary!.thumbnailUrl || summary!.imageUrl}
                      alt={
                        summary?.imageAlt ||
                        `Retrato de ${speaker.displayName}`
                      }
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-6 w-6 text-[#667080]" />
                  )}
                </div>

                <div className="min-w-0 space-y-1">
                  <p className="text-sm font-semibold text-[#17202E]">
                    {speaker.displayName}
                  </p>
                  <p className="font-mono text-[11px] text-[#4C586A]">
                    {speaker.tag}
                  </p>
                  <p
                    className={`text-xs font-medium ${
                      hasPortrait ? 'text-[#176A45]' : 'text-[#8A5306]'
                    }`}
                  >
                    {hasPortrait ? 'Retrato activo' : 'Sin retrato cargado'}
                  </p>
                  {summary?.updatedAt && (
                    <p className="font-mono text-[11px] tabular-nums text-[#667080]">
                      Rev. {summary.revision} · {formatDateTime(summary.updatedAt)}
                    </p>
                  )}
                </div>
              </div>

              <div className="space-y-2">
                <input
                  type="text"
                  value={alts[speaker.speakerId] ?? summary?.imageAlt ?? ''}
                  disabled={isBusy}
                  onChange={(e) =>
                    setAlts((prev) => ({
                      ...prev,
                      [speaker.speakerId]: e.target.value,
                    }))
                  }
                  placeholder={`Texto alternativo (Retrato de ${speaker.displayName})`}
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-xs text-[#17202E]"
                />
                <input
                  type="text"
                  value={
                    credits[speaker.speakerId] ?? summary?.imageCredit ?? ''
                  }
                  disabled={isBusy}
                  onChange={(e) =>
                    setCredits((prev) => ({
                      ...prev,
                      [speaker.speakerId]: e.target.value,
                    }))
                  }
                  placeholder="Crédito / archivo fotográfico (opcional)"
                  className="w-full border border-[#C9C2B3] bg-white px-2.5 py-2 text-xs text-[#17202E]"
                />
              </div>

              <div className="flex flex-wrap items-center gap-2 pt-1">
                <label
                  htmlFor={inputId}
                  className={`inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 bg-[#0C3168] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#09244D] ${
                    isBusy ? 'pointer-events-none opacity-50' : ''
                  }`}
                >
                  <ImagePlus className="h-3.5 w-3.5" />
                  {isBusy
                    ? 'Procesando...'
                    : hasPortrait
                      ? 'Reemplazar'
                      : 'Subir retrato'}
                </label>
                <input
                  id={inputId}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  disabled={isBusy}
                  className="hidden"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    void handleFileChange(
                      speaker.speakerId,
                      speaker.displayName,
                      f
                    );
                    e.target.value = '';
                  }}
                />

                {hasPortrait && (
                  <button
                    type="button"
                    disabled={isBusy}
                    onClick={() =>
                      void handleRemove(speaker.speakerId, speaker.displayName)
                    }
                    className="inline-flex min-h-[38px] items-center gap-1 border border-[#C9C2B3] bg-white px-2.5 py-1.5 text-xs font-medium text-[#C9363F] transition-colors hover:bg-[#FCEEEF] disabled:opacity-45"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Quitar
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
