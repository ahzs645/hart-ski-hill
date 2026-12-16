/**
 * How a run's snow is kept. Maps give a difficulty and rarely anything more, so the
 * width and firmness here are this game's reading of it, not survey. Moguls are
 * different: only a run whose data says it has them gets any.
 */

import type { RunInfo } from './types';

export interface Grooming {
  halfWidthM: number;
  /** 0 soft, 1 hard: hard snow runs faster and holds an edge less. */
  firm: number;
  moguls: boolean;
}

const BY_DIFFICULTY: Record<string, { halfWidthM: number; firm: number }> = {
  easy: { halfWidthM: 8, firm: 0.1 },
  intermediate: { halfWidthM: 7, firm: 0.4 },
  advanced: { halfWidthM: 5.5, firm: 0.75 },
  expert: { halfWidthM: 4.5, firm: 0.95 },
};

export function groomingOf(run: Pick<RunInfo, 'difficulty' | 'widthM' | 'moguls'>): Grooming {
  const usual = BY_DIFFICULTY[run.difficulty] ?? BY_DIFFICULTY.intermediate;
  return {
    halfWidthM: run.widthM ? run.widthM / 2 : usual.halfWidthM,
    firm: run.moguls ? 0.3 : usual.firm,
    moguls: run.moguls === true,
  };
}
