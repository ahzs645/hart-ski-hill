/** Which run a ride opens on when nobody chose one. */
import type { Hill } from '../hill/loadHill';

type HillRun = Hill['runs'][number];

/** Metres down the line where a start must already be falling, and the least it falls, rise over run. */
const ROLLS = { at: [10, 40], by: 0.06 };

/** Whether a rider left alone at the top of `run` glides off it, rather than standing on the flat above it. */
export function rollsAway(hill: Hill, run: HillRun): boolean {
  const [top] = run.local;
  const height = hill.terrain.elevationAt(top.x, top.z);
  let walked = 0;
  let next = 0;
  for (let i = 1; i < run.local.length && next < ROLLS.at.length; i++) {
    const a = run.local[i - 1];
    const b = run.local[i];
    const length = Math.hypot(b.x - a.x, b.z - a.z);
    while (next < ROLLS.at.length && walked + length >= ROLLS.at[next]) {
      const t = (ROLLS.at[next] - walked) / length;
      const here = hill.terrain.elevationAt(a.x + (b.x - a.x) * t, a.z + (b.z - a.z) * t);
      if (height - here < ROLLS.by * ROLLS.at[next]) return false;
      next += 1;
    }
    walked += length;
  }
  return next === ROLLS.at.length;
}

/** The terrain park, else the longest easy run that starts on a slope, else the longest easy one, else the longest. */
export function firstRun(hill: Hill): HillRun | undefined {
  const park = hill.runs.find((r) => (r.name ?? '').toLowerCase() === 'terrain park');
  if (park) return park;
  const easy = hill.runs.filter((r) => r.difficulty === 'easy');
  const rolling = easy.filter((r) => rollsAway(hill, r));
  const pool = [rolling, easy, hill.runs].find((runs) => runs.length > 0) ?? [];
  return pool.reduce<HillRun | undefined>((best, r) => (best && best.lengthM >= r.lengthM ? best : r), undefined);
}
