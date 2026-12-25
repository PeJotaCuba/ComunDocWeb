import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { OFFICIAL_ICON_PATH } from '../types/comundoc.ts';
import {
  computeHoldProgress,
  HOLD_REVEAL_DURATION_MS,
  HoldToRevealController,
} from '../lib/holdGesture.ts';

interface CoverScreenProps {
  onRevealAccess: () => void;
}

const TOTAL_HOLD_SECONDS = Math.ceil(HOLD_REVEAL_DURATION_MS / 1000);

/**
 * Portada visual discreta en modo claro.
 * En reposo muestra únicamente el icono oficial y el nombre "ComunDoc Admin".
 * Solo mientras se mantiene pulsado aparece debajo la barra de avance y el descontador de segundos.
 * El gesto de 5 segundos NO constituye autenticación real.
 */
export function CoverScreen({ onRevealAccess }: CoverScreenProps) {
  const onRevealRef = useRef(onRevealAccess);
  onRevealRef.current = onRevealAccess;

  const controllerRef = useRef<HoldToRevealController | null>(null);
  const capturedPointerIdRef = useRef<number | null>(null);
  const targetRef = useRef<HTMLButtonElement | null>(null);
  const rafRef = useRef<number | null>(null);
  const holdStartedAtRef = useRef<number | null>(null);

  const [holding, setHolding] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [remainingSeconds, setRemainingSeconds] = useState(TOTAL_HOLD_SECONDS);

  const stopProgressLoop = useCallback(() => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    holdStartedAtRef.current = null;
    setHolding(false);
    setProgressPercent(0);
    setRemainingSeconds(TOTAL_HOLD_SECONDS);
  }, []);

  const startProgressLoop = useCallback(() => {
    const tick = () => {
      if (holdStartedAtRef.current === null || !controllerRef.current?.isHolding()) {
        return;
      }
      const elapsed = performance.now() - holdStartedAtRef.current;
      const next = computeHoldProgress(elapsed, HOLD_REVEAL_DURATION_MS);
      setProgressPercent(next.progressPercent);
      setRemainingSeconds(next.remainingSeconds);

      if (elapsed < HOLD_REVEAL_DURATION_MS) {
        rafRef.current = window.requestAnimationFrame(tick);
      }
    };

    rafRef.current = window.requestAnimationFrame(tick);
  }, []);

  useEffect(() => {
    const controller = new HoldToRevealController(() => {
      stopProgressLoop();
      onRevealRef.current();
    }, HOLD_REVEAL_DURATION_MS);
    controllerRef.current = controller;

    const cancelAll = () => {
      controller.cancel();
      stopProgressLoop();
      if (
        capturedPointerIdRef.current !== null &&
        targetRef.current?.hasPointerCapture?.(capturedPointerIdRef.current)
      ) {
        try {
          targetRef.current.releasePointerCapture(capturedPointerIdRef.current);
        } catch {
          // Captura ya liberada por el navegador.
        }
      }
      capturedPointerIdRef.current = null;
    };

    const onVisibility = () => {
      if (document.visibilityState !== 'visible') {
        cancelAll();
      }
    };

    window.addEventListener('blur', cancelAll);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      cancelAll();
      window.removeEventListener('blur', cancelAll);
      document.removeEventListener('visibilitychange', onVisibility);
      controllerRef.current = null;
    };
  }, [stopProgressLoop]);

  const releaseCaptureIfNeeded = (element: HTMLButtonElement, pointerId: number) => {
    try {
      if (element.hasPointerCapture?.(pointerId)) {
        element.releasePointerCapture(pointerId);
      }
    } catch {
      // Ignorar si la captura ya no está activa.
    }
    if (capturedPointerIdRef.current === pointerId) {
      capturedPointerIdRef.current = null;
    }
  };

  const beginHold = (source: 'pointer' | 'keyboard') => {
    if (
      controllerRef.current?.isHolding() &&
      controllerRef.current.getActiveSource() === source
    ) {
      return;
    }
    stopProgressLoop();
    holdStartedAtRef.current = performance.now();
    setHolding(true);
    setProgressPercent(0);
    setRemainingSeconds(TOTAL_HOLD_SECONDS);
    controllerRef.current?.start(source);
    startProgressLoop();
  };

  const cancelHold = () => {
    controllerRef.current?.cancel();
    stopProgressLoop();
  };

  const handlePointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    capturedPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Compatibilidad con navegadores sin pointer capture.
    }
    beginHold('pointer');
  };

  const handlePointerEnd = (e: PointerEvent<HTMLButtonElement>) => {
    cancelHold();
    releaseCaptureIfNeeded(e.currentTarget, e.pointerId);
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (e.repeat) return;
      beginHold('keyboard');
    }
  };

  const handleKeyUp = (e: KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      cancelHold();
    }
  };

  return (
    <main className="flex min-h-screen w-full items-center justify-center bg-[#FAF8F4] px-6 select-none">
      <div className="flex flex-col items-center gap-6">
        <button
          ref={targetRef}
          type="button"
          aria-label="ComunDoc Admin"
          onPointerDown={handlePointerDown}
          onPointerUp={handlePointerEnd}
          onPointerCancel={handlePointerEnd}
          onPointerLeave={handlePointerEnd}
          onKeyDown={handleKeyDown}
          onKeyUp={handleKeyUp}
          onBlur={cancelHold}
          onContextMenu={(e) => e.preventDefault()}
          className="cursor-default touch-none rounded-[22px] p-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#0C3168]"
        >
          <img
            src={OFFICIAL_ICON_PATH}
            alt="ComunDoc"
            width={136}
            height={136}
            draggable={false}
            referrerPolicy="no-referrer"
            className="h-[136px] w-[136px] rounded-[22px] object-cover"
          />
        </button>

        <h1 className="text-2xl font-semibold tracking-tight text-[#0C3168]">
          ComunDoc Admin
        </h1>

        <div
          aria-hidden={!holding}
          className={`flex w-52 flex-col items-center gap-2 transition-opacity duration-150 ${
            holding ? 'opacity-100' : 'pointer-events-none opacity-0'
          }`}
        >
          <div
            role="progressbar"
            aria-label="Progreso de apertura"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(progressPercent)}
            className="h-1.5 w-full overflow-hidden bg-[#E0DBD0]"
          >
            <div
              className="h-full bg-[#0C3168]"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span
            aria-live={holding ? 'polite' : 'off'}
            className="font-mono text-xs tabular-nums text-[#525E70]"
          >
            {remainingSeconds} s
          </span>
        </div>
      </div>
    </main>
  );
}
