import { describe, expect, it } from 'vitest';
import { mapWindow, MAP_WINDOW_PX, WHOLE_MAP_PIXELS, type MapWindow } from './minimapWindow';

const REACH = 300;

describe('the part of the hill the minimap is drawn from', () => {
  it('draws a small hill whole and never again', () => {
    const whole = { width: 1500, height: 1400 };
    const first = mapWindow(whole, null, 40, 1390, REACH);
    expect(first).toEqual({ x: 0, y: 0, width: 1500, height: 1400 });
    expect(mapWindow(whole, first, 1499, 3, REACH)).toBe(first);
  });

  it('shows all of a large hill in reach of the rider, wherever they go, in small pictures drawn seldom', () => {
    const whole = { width: 8679, height: 7474 };
    let held: MapWindow | null = null;
    let drawn = 0;
    const steps = 4000;
    for (let i = 0; i <= steps; i++) {
      // From one corner to the other, and past both edges of the hill.
      const x = -200 + (i / steps) * (whole.width + 400);
      const y = -200 + (i / steps) * (whole.height + 400);
      const next: MapWindow = mapWindow(whole, held, x, y, REACH);
      if (next !== held) drawn++;
      held = next;
      expect(next.width * next.height).toBeLessThan(WHOLE_MAP_PIXELS);
      expect(Number.isInteger(next.x) && Number.isInteger(next.y)).toBe(true);
      expect(next.x).toBeGreaterThanOrEqual(0);
      expect(next.x + next.width).toBeLessThanOrEqual(whole.width);
      expect(next.x).toBeLessThanOrEqual(Math.max(0, Math.min(x, whole.width) - REACH));
      expect(next.x + next.width).toBeGreaterThanOrEqual(Math.min(whole.width, Math.max(x, 0) + REACH));
      expect(next.y).toBeLessThanOrEqual(Math.max(0, Math.min(y, whole.height) - REACH));
      expect(next.y + next.height).toBeGreaterThanOrEqual(Math.min(whole.height, Math.max(y, 0) + REACH));
    }
    expect(drawn).toBeLessThan(60);
  });

  it('is never smaller than what the minimap shows', () => {
    const window = mapWindow({ width: 9000, height: 9000 }, null, 4500, 4500, MAP_WINDOW_PX);
    expect(window.width).toBeGreaterThanOrEqual(MAP_WINDOW_PX * 2);
  });
});
