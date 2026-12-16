/** Labels, colours and small formatters shared by the map, router and ride UI. */

export interface DifficultyStyle {
  key: string;
  label: string;
  color: string;
  softColor: string;
  /** Planning speed along a run, metres per second. */
  speedMps: number;
  symbol: string;
}

/** The colours of Canadian trail signs, the same as on PGMaps' ski hill map: both diamonds are black. */
const DIFFICULTIES: Record<string, DifficultyStyle> = {
  easy: {
    key: 'easy',
    label: 'Easy',
    color: '#2f9e1b',
    softColor: '#a3d99a',
    speedMps: 7.2,
    symbol: '●',
  },
  intermediate: {
    key: 'intermediate',
    label: 'Intermediate',
    color: '#1272b6',
    softColor: '#8fc1e3',
    speedMps: 5.8,
    symbol: '■',
  },
  advanced: {
    key: 'advanced',
    label: 'Advanced',
    color: '#111111',
    softColor: '#9ca3af',
    speedMps: 4.9,
    symbol: '◆',
  },
  expert: {
    key: 'expert',
    label: 'Expert',
    color: '#111111',
    softColor: '#9ca3af',
    speedMps: 4.2,
    symbol: '◆◆',
  },
  unknown: {
    key: 'unknown',
    label: 'Unrated',
    color: '#64748b',
    softColor: '#cbd5e1',
    speedMps: 5.8,
    symbol: '·',
  },
};

export function difficultyStyle(difficulty: string | undefined | null): DifficultyStyle {
  if (!difficulty) return DIFFICULTIES.unknown;
  return DIFFICULTIES[difficulty] ?? {
    ...DIFFICULTIES.unknown,
    key: difficulty,
    label: titleCase(difficulty.replace(/_/g, ' ')),
  };
}

export function difficultyLabel(difficulty: string | undefined | null): string {
  return difficultyStyle(difficulty).label;
}

export const DIFFICULTY_ORDER = ['easy', 'intermediate', 'advanced', 'expert'] as const;

const AERIALWAY_LABELS: Record<string, string> = {
  drag_lift: 'Drag lift',
  t_bar: 'T-bar',
  platter: 'Platter lift',
  rope_tow: 'Rope tow',
  chair_lift: 'Chairlift',
  gondola: 'Gondola',
  mixed_lift: 'Mixed lift',
  magic_carpet: 'Magic carpet',
  cable_car: 'Cable car',
  funicular: 'Funicular',
};

export function aerialwayLabel(aerialway: string | undefined | null): string {
  if (!aerialway) return 'Lift';
  return AERIALWAY_LABELS[aerialway] ?? titleCase(aerialway.replace(/_/g, ' '));
}

export function titleCase(text: string): string {
  return text.replace(/\b\w/g, (c) => c.toUpperCase());
}

export function formatMeters(m: number, digits = 0): string {
  return `${m.toLocaleString('en-CA', { maximumFractionDigits: digits, minimumFractionDigits: digits })} m`;
}

export function formatDistance(m: number): string {
  if (m >= 1000) return `${(m / 1000).toFixed(2)} km`;
  return `${Math.round(m)} m`;
}

export function formatTime(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${mm}:${String(ss).padStart(2, '0')}`;
}
