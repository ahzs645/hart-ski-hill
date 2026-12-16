/**
 * What the page's address asks for: `?view=ride` starts in the ride, and `?run=<OpenStreetMap
 * way>` at the top of that run.
 */

export interface OpenAt {
  ride: boolean;
  runWayId: number | null;
}

export function openAtOf(search: string): OpenAt {
  const params = new URLSearchParams(search);
  const way = Number(params.get('run'));
  const runWayId = Number.isSafeInteger(way) && way > 0 ? way : null;
  return { ride: params.get('view') === 'ride' || runWayId !== null, runWayId };
}
