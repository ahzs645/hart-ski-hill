/**
 * Which part of the hill the minimap's picture covers. The map is drawn once and then only turned and moved
 * under the rider, and a small hill is drawn whole. A large hill drawn whole at the minimap's scale would be a
 * picture of 65 million pixels, which takes a phone ten seconds, so it is drawn in windows: one round the rider,
 * and the next when the rider nears its edge.
 */

export interface MapWindow {
  /** The corner of the picture and its size, in device pixels of the hill drawn whole. */
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A hill of this many pixels or fewer is drawn whole. Hart is about 2 million on a phone. */
export const WHOLE_MAP_PIXELS = 6_000_000;
/** The side of a larger hill's window. */
export const MAP_WINDOW_PX = 1024;

/**
 * The window to draw from: `held` as long as it shows everything within `reach` of (x, y), or a new one centred
 * there. All are in device pixels of the whole picture, whose size is `whole`; nothing past it is asked for.
 */
export function mapWindow(
  whole: { width: number; height: number },
  held: MapWindow | null,
  x: number,
  y: number,
  reach: number,
): MapWindow {
  if (whole.width * whole.height <= WHOLE_MAP_PIXELS) return held ?? { x: 0, y: 0, ...whole };
  const shows = (from: number, side: number, all: number, at: number) =>
    from <= Math.max(0, Math.min(at, all) - reach) && from + side >= Math.min(all, Math.max(at, 0) + reach);
  if (held && shows(held.x, held.width, whole.width, x) && shows(held.y, held.height, whole.height, y)) return held;
  const side = Math.max(MAP_WINDOW_PX, Math.ceil(reach * 2) + 2);
  const place = (at: number, all: number) => Math.round(Math.max(0, Math.min(at - side / 2, all - side)));
  return {
    x: place(x, whole.width),
    y: place(y, whole.height),
    width: Math.min(side, whole.width),
    height: Math.min(side, whole.height),
  };
}
