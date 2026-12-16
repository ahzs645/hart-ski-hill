/** The standing trees the winter maps are drawn with: the trail map's own, and PGMaps' map of any hill. */

const TREE_WIDTH = 48;
const TREE_HEIGHT = 72;

/** Shaded side, lit side and snow of each kind. */
export const TREE_COLOURS: readonly (readonly [string, string, string])[] = [
  ['#3f6157', '#56796d', '#eef4f8'],
  ['#38584f', '#4d7064', '#e6eef4'],
  ['#4b6b5c', '#648573', '#f2f6f9'],
];

/** A conifer seen from the south and a little above: three skirts with snow on the lit side. */
export function standingTree(dark: string, light: string, snow: string, size = 1): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TREE_WIDTH * size;
  canvas.height = TREE_HEIGHT * size;
  const ctx = canvas.getContext('2d')!;
  ctx.scale(size, size);
  ctx.fillStyle = '#5b4a3f';
  ctx.fillRect(21.5, 60, 5, 11);
  for (const [top, bottom, half] of [[30, 64, 21], [15, 46, 16], [2, 29, 11]]) {
    ctx.fillStyle = dark;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 + half, bottom);
    ctx.quadraticCurveTo(24, bottom + 5, 24 - half, bottom);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = light;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 - half, bottom);
    ctx.quadraticCurveTo(24 - half * 0.4, bottom + 3.4, 23, bottom + 2.4);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = snow;
    ctx.beginPath();
    ctx.moveTo(24, top);
    ctx.lineTo(24 - half * 0.72, top + (bottom - top) * 0.72);
    ctx.lineTo(24 - half * 0.3, top + (bottom - top) * 0.6);
    ctx.lineTo(24 - half * 0.08, top + (bottom - top) * 0.78);
    ctx.lineTo(24 + half * 0.3, top + (bottom - top) * 0.42);
    ctx.closePath();
    ctx.fill();
  }
  return canvas;
}

/** Every kind side by side in one picture, for a map that draws them from a texture. */
export function standingTrees(size = 3): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = TREE_WIDTH * size * TREE_COLOURS.length;
  canvas.height = TREE_HEIGHT * size;
  const ctx = canvas.getContext('2d')!;
  TREE_COLOURS.forEach((colours, i) => ctx.drawImage(standingTree(...colours, size), i * TREE_WIDTH * size, 0));
  return canvas;
}
