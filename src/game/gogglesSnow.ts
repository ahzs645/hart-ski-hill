/**
 * Snow on the goggles: what a hard landing, a fall, a branch or the rider's own spray leaves on the lens, seen only
 * from the rider's own eyes. It sticks as lumps, melts from its edges, and runs down as water. `GogglesSnow` is where
 * each fleck is, as numbers; `GogglesPane` paints them over the picture, whichever renderer draws it.
 */

/** Most flecks on the lens at once. */
const MOST = 90;

export interface Fleck {
  /** Across and down the picture, 0 to 1. */
  x: number;
  y: number;
  /** Across, as a share of the picture's height. */
  size: number;
  /** 1 fresh, 0.35 water, 0 gone. */
  left: number;
  /** Seconds it takes to go. */
  life: number;
  /** Shares of the height a second it runs down once it is water. */
  runs: number;
  /** Which lump it looks like. */
  look: number;
}

const WATER = 0.35;

export class GogglesSnow {
  readonly flecks: Fleck[] = [];

  constructor(private readonly chance: () => number = Math.random) {}

  /** `hard` 0 to 1: a few specks to most of the lens. More of it lands low and to the sides, where the frame holds it. */
  hit(hard: number): void {
    const { chance } = this;
    const some = (from: number, to: number) => from + chance() * (to - from);
    for (let i = 0; i < 3 + 26 * hard; i++) {
      const large = chance() < 0.12 + 0.3 * hard;
      const aside = chance() * 2 - 1;
      // The middle keeps clearer: a rider who cannot see the way at all only feels cheated.
      const x = 0.5 + 0.54 * Math.sign(aside) * Math.abs(aside) ** 0.62;
      const y = 1.04 - some(0, 1) ** 1.25;
      this.put({ x, y, size: large ? some(0.045, 0.06 + 0.07 * hard) : some(0.008, 0.026), life: large ? some(2.6, 5.5) : some(1.2, 3.4) });
    }
  }

  private put({ x, y, size, life }: Pick<Fleck, 'x' | 'y' | 'size' | 'life'>): void {
    if (this.flecks.length >= MOST) this.flecks.shift();
    this.flecks.push({ x, y, size, life, left: 1, runs: (0.05 + 0.13 * this.chance()) * (0.6 + 9 * size), look: Math.floor(this.chance() * 4) });
  }

  /** Melts it all by `dt` seconds, faster the faster the wind goes by. */
  step(dt: number, speed: number): void {
    const { flecks } = this;
    for (let i = flecks.length - 1; i >= 0; i--) {
      const f = flecks[i];
      f.left -= (dt / f.life) * (1 + Math.min(1, speed / 25) * 0.6);
      if (f.left < WATER) f.y += f.runs * dt * (1 - f.left / WATER + 0.3);
      if (f.left <= 0 || f.y > 1.15) flecks.splice(i, 1);
    }
  }

  clear(): void {
    this.flecks.length = 0;
  }
}

const LUMPS = 4;
const LUMP_PX = 96;

/** Four lumps of snow, painted once: ragged, thick in the middle, thin at the edges. */
function lumps(): HTMLCanvasElement[] {
  return Array.from({ length: LUMPS }, (_, k) => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = LUMP_PX;
    const ctx = canvas.getContext('2d');
    if (!ctx) return canvas;
    const roll = (i: number) => {
      const s = Math.sin(i * 127.1 + k * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    for (let i = 0; i < 90; i++) {
      const round = roll(i) * Math.PI * 2;
      // Reaching further one way than another, so none is round.
      const far = 0.24 + 0.09 * Math.sin(round * 2 + k * 2) + 0.07 * Math.sin(round * 3 + k * 5);
      const out = Math.sqrt(roll(i + 100)) * far * LUMP_PX * (i % 9 ? 1 : 1.35);
      const r = (0.025 + 0.085 * roll(i + 200)) * LUMP_PX * (1.15 - (1.6 * out) / LUMP_PX);
      const [x, y] = [LUMP_PX / 2 + Math.cos(round) * out, LUMP_PX / 2 + Math.sin(round) * out];
      const soft = ctx.createRadialGradient(x, y, 0, x, y, r);
      const shade = Math.round(222 + 33 * roll(i + 300));
      soft.addColorStop(0, `rgba(${shade}, ${Math.min(255, shade + 4)}, 255, 0.8)`);
      soft.addColorStop(0.7, `rgba(${shade}, ${Math.min(255, shade + 4)}, 255, 0.55)`);
      soft.addColorStop(1, 'rgba(226, 235, 250, 0)');
      ctx.fillStyle = soft;
      ctx.fillRect(x - r, y - r, r * 2, r * 2);
    }
    return canvas;
  });
}

export class GogglesPane {
  readonly element = document.createElement('canvas');
  private readonly ctx = this.element.getContext('2d');
  private pictures: HTMLCanvasElement[] | null = null;
  private clean = true;

  constructor() {
    this.element.className = 'ride-goggles';
    this.element.setAttribute('aria-hidden', 'true');
    this.element.hidden = true;
  }

  /** Half the picture's size is enough: snow this near the eye is out of focus. */
  resize(width: number, height: number): void {
    this.element.width = Math.max(1, Math.round(width / 2));
    this.element.height = Math.max(1, Math.round(height / 2));
    this.clean = true;
  }

  /** `light` 0 to 1: by night the snow on the lens is nearly dark. */
  paint(flecks: readonly Fleck[], light: number): void {
    const { ctx, element } = this;
    if (!ctx || (this.clean && flecks.length === 0)) return;
    const { width, height } = element;
    ctx.clearRect(0, 0, width, height);
    this.clean = flecks.length === 0;
    element.hidden = this.clean;
    if (this.clean) return;
    this.pictures ??= lumps();
    element.style.filter = light < 0.98 ? `brightness(${(0.22 + 0.78 * light).toFixed(2)})` : '';
    for (const f of flecks) {
      const [x, y] = [f.x * width, f.y * height];
      const r = (f.size * height) / 2;
      if (f.left > WATER) {
        const snow = (f.left - WATER) / (1 - WATER);
        const across = r * (1.7 + 0.9 * Math.sqrt(snow));
        ctx.globalAlpha = Math.min(1, 0.25 + 1.1 * snow);
        ctx.drawImage(this.pictures[f.look % LUMPS], x - across, y - across, across * 2, across * 2);
      }
      // The water it leaves: a drop, dark above and bright below, as it turns the picture over.
      const wet = f.left > WATER ? 0.5 * (1 - (f.left - WATER) / (1 - WATER)) : f.left / WATER;
      if (wet <= 0.02) continue;
      const drop = r * (0.55 + 0.35 * wet);
      const shine = ctx.createLinearGradient(x, y - drop, x, y + drop);
      shine.addColorStop(0, 'rgba(40, 52, 78, 0.34)');
      shine.addColorStop(0.55, 'rgba(160, 180, 210, 0.08)');
      shine.addColorStop(1, 'rgba(255, 255, 255, 0.5)');
      ctx.globalAlpha = Math.min(1, wet);
      ctx.fillStyle = shine;
      ctx.beginPath();
      ctx.ellipse(x, y, drop * 0.82, drop * 1.12, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
}
