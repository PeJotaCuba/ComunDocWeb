export const HOLD_REVEAL_DURATION_MS = 5000;

export interface HoldTimerAdapter {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
}

const defaultTimerAdapter: HoldTimerAdapter = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) =>
    globalThis.clearTimeout(handle as ReturnType<typeof globalThis.setTimeout>),
};

/**
 * Controlador determinista para el gesto discreto de 5 segundos.
 * NO constituye un mecanismo de autenticación real.
 */
export class HoldToRevealController {
  private timerHandle: unknown = null;
  private activeSource: 'pointer' | 'keyboard' | null = null;
  private readonly durationMs: number;
  private readonly onReveal: () => void;
  private readonly timers: HoldTimerAdapter;

  constructor(
    onReveal: () => void,
    durationMs: number = HOLD_REVEAL_DURATION_MS,
    timers: HoldTimerAdapter = defaultTimerAdapter
  ) {
    this.onReveal = onReveal;
    this.durationMs = durationMs;
    this.timers = timers;
  }

  start(source: 'pointer' | 'keyboard'): void {
    // Ignorar repeticiones de teclado o pulsaciones duplicadas del mismo origen
    if (this.timerHandle !== null && this.activeSource === source) {
      return;
    }
    this.cancel();
    this.activeSource = source;
    this.timerHandle = this.timers.setTimeout(() => {
      this.timerHandle = null;
      this.activeSource = null;
      this.onReveal();
    }, this.durationMs);
  }

  cancel(): void {
    if (this.timerHandle !== null) {
      this.timers.clearTimeout(this.timerHandle);
      this.timerHandle = null;
    }
    this.activeSource = null;
  }

  isHolding(): boolean {
    return this.timerHandle !== null;
  }

  getActiveSource(): 'pointer' | 'keyboard' | null {
    return this.activeSource;
  }
}

export function computeHoldProgress(
  elapsedMs: number,
  durationMs: number = HOLD_REVEAL_DURATION_MS
): { progressPercent: number; remainingSeconds: number } {
  const safeDuration = Math.max(1, durationMs);
  const clampedElapsed = Math.min(safeDuration, Math.max(0, elapsedMs));
  const remainingMs = Math.max(0, safeDuration - clampedElapsed);
  return {
    progressPercent: (clampedElapsed / safeDuration) * 100,
    remainingSeconds: Math.ceil(remainingMs / 1000),
  };
}

