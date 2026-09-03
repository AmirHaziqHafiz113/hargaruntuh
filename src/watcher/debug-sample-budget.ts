/**
 * DebugSampleBudget — bounds how many filtered-out-candidate DEBUG log
 * samples one watcher invocation (one runDueDealWatchPages() tick, which
 * may process several due watch targets across different retailers) is
 * allowed to emit. Pure in-memory counter, no database, no persistence —
 * mirrors src/operations/retailers/scan-budget.ts's own "small, shared,
 * per-invocation counter" shape.
 *
 * Exists so a genuinely noisy tick (many filtered-out candidates) still
 * produces at most MAX_FILTER_REJECTION_SAMPLES_PER_TICK sample log lines,
 * never one per candidate — see process-watch-target.ts's own use of this
 * for the exact log shape.
 */

export const MAX_FILTER_REJECTION_SAMPLES_PER_TICK = 3;

export interface DebugSampleBudget {
  /** True if a sample may still be taken. Never mutates state. */
  canSample(): boolean;
  /** Records that a sample was taken. Idempotent posture not required — callers only call this once per sample they actually log. */
  recordSample(): void;
}

class DebugSampleBudgetTracker implements DebugSampleBudget {
  private taken = 0;

  constructor(private readonly max: number) {}

  canSample(): boolean {
    return this.taken < this.max;
  }

  recordSample(): void {
    this.taken += 1;
  }
}

export function createDebugSampleBudget(max: number = MAX_FILTER_REJECTION_SAMPLES_PER_TICK): DebugSampleBudget {
  return new DebugSampleBudgetTracker(max);
}
