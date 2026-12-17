/** Words and numbers as the ride writes them. */

/** A time with tenths: `1:04.2`. */
export function formatTimer(seconds: number): string {
  // To the tenth first, so 59.97 is 1:00.0 and not 0:60.0.
  const tenths = Math.round(Math.max(0, seconds) * 10);
  const whole = Math.floor(tenths / 10);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}.${tenths % 10}`;
}

/** A gap to the best: `+1.2` behind, `−0.4` ahead. */
export function formatGap(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  return `${tenths > 0 ? '+' : tenths < 0 ? '−' : '±'}${(Math.abs(tenths) / 10).toFixed(1)}`;
}

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
