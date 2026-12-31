/**
 * Snow in the air, as numbers: where each bit is, how big and how faint. `SnowSpray` draws these in three.js; a host
 * drawing the ride with an engine of its own reads them through `live`. No three.js and no browser here.
 *
 * Thrown snow is three things at once, after Cold Smoke's account of it (MIT, NOTICE.md): the fine part, which the air
 * stops within a metre or two and which then hangs as a cloud; grains heavy enough to fly on in an arc; and flat
 * crystals that settle slowly and flash as they turn. Lumps go with them off soft snow: broken pieces that keep their
 * arc whatever the air does. The air itself is not still: it rolls, so a cloud billows instead of drifting evenly.
 */

export const SPRAY_PUFFS = 2600;

export type SnowKind = 'mist' | 'grain' | 'glint' | 'lump';

type Place = { x: number; y: number; z: number };
/** A line of sight to keep open: from the eye to what must be seen. */
export type Sight = { eye: Place; to: Place };

/** How the air holds each: how fast it takes up the air's own speed (1/s), the speed it falls at in the end (m/s), life (s). */
const FLIGHT: Record<SnowKind, { drag: number; sinks: number; life: [number, number] }> = {
  mist: { drag: 3.4, sinks: 0.5, life: [0.8, 2.1] },
  grain: { drag: 0.75, sinks: 12.5, life: [0.45, 1.1] },
  glint: { drag: 2.1, sinks: 0.75, life: [0.9, 2.4] },
  lump: { drag: 0.22, sinks: 24, life: [0.6, 1.4] },
};
const KINDS: readonly SnowKind[] = ['mist', 'grain', 'glint', 'lump'];
const MIST = 0;
const STILL = { x: 0, z: 0 };
const GLINT = 2;
/** How fast the air rolls inside thrown snow, metres a second, and over what lengths, metres. */
const ROLL = { fast: 1.15, big: 1.5, small: 0.62 };

/**
 * The rolling of the air at a place and time, metres a second, into `out`. Eddies of two sizes that turn over as they
 * go. Air neither gathers nor thins: each part of the speed leaves out the direction it is along.
 */
export function rolls(x: number, y: number, z: number, t: number, out: Float64Array): void {
  const a = (Math.PI * 2) / ROLL.big;
  const b = (Math.PI * 2) / ROLL.small;
  const [slow, quick] = [t * 1.3, t * 2.9];
  out[0] = ROLL.fast * (0.62 * Math.sin(a * y + slow) * Math.cos(a * z - 0.7 * slow) + 0.38 * Math.sin(b * z + quick + 1.7));
  out[1] = ROLL.fast * (0.62 * Math.sin(a * z + 1.3 * slow + 2.1) * Math.cos(a * x + slow) + 0.38 * Math.sin(b * x - quick + 0.4));
  out[2] = ROLL.fast * (0.62 * Math.sin(a * x - slow + 4.2) * Math.cos(a * y + 0.8 * slow) + 0.38 * Math.sin(b * y + 1.2 * quick));
}

export class SprayPuffs {
  /** x, y, z of each puff, in the hill's frame. */
  readonly position = new Float32Array(SPRAY_PUFFS * 3);
  /** Size across in metres, then opacity 0 to 1, of each puff; both 0 for a puff not in the air. */
  readonly look = new Float32Array(SPRAY_PUFFS * 2);
  private readonly velocity = new Float64Array(SPRAY_PUFFS * 3);
  private readonly age = new Float64Array(SPRAY_PUFFS).fill(1);
  private readonly life = new Float64Array(SPRAY_PUFFS);
  private readonly size = new Float64Array(SPRAY_PUFFS);
  private readonly kind = new Uint8Array(SPRAY_PUFFS);
  private readonly turn = new Float64Array(SPRAY_PUFFS);
  private next = 0;
  private clock = 0;
  private readonly air = new Float64Array(3);

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number, kind: SnowKind = 'mist'): void {
    const i = this.next;
    this.next = (this.next + 1) % SPRAY_PUFFS;
    const [least, most] = FLIGHT[kind].life;
    this.velocity[i * 3] = vx;
    this.velocity[i * 3 + 1] = vy;
    this.velocity[i * 3 + 2] = vz;
    this.kind[i] = KINDS.indexOf(kind);
    this.turn[i] = Math.random() * Math.PI * 2;
    this.age[i] = 0;
    this.life[i] = least + Math.random() * (most - least);
    this.size[i] = sizeM * (0.6 + Math.random() * 0.8);
    this.position[i * 3] = x;
    this.position[i * 3 + 1] = y;
    this.position[i * 3 + 2] = z;
  }

  /** How much of the mist at puff `i` shows: little on the way from the eye to the rider, or a cloud would hide the ride. */
  private clearOf({ eye, to }: Sight, i: number): number {
    const { position } = this;
    const [dx, dy, dz] = [to.x - eye.x, to.y - eye.y, to.z - eye.z];
    const [px, py, pz] = [position[i * 3] - eye.x, position[i * 3 + 1] - eye.y, position[i * 3 + 2] - eye.z];
    const t = (px * dx + py * dy + pz * dz) / Math.max(1e-6, dx * dx + dy * dy + dz * dz);
    if (t < 0 || t > 1.05) return 1;
    // The width kept open narrows to the eye, as the rider does in the picture.
    const off = Math.hypot(px - dx * t, py - dy * t, pz - dz * t) / (0.35 + 1.25 * t);
    const k = Math.min(1, Math.max(0, (off - 0.35) / 0.9));
    return 0.1 + 0.9 * k * k * (3 - 2 * k);
  }

  /**
   * Moves it all on by `dt` seconds: each bit takes up the speed of the air and its own fall, and mist spreads as it
   * fades. Mist keeps clear of `sight`, and what is light enough drifts with the `wind`, metres a second.
   */
  step(dt: number, sight?: Sight, wind: { x: number; z: number } = STILL): void {
    const { position, velocity, look, air } = this;
    this.clock += dt;
    for (let i = 0; i < SPRAY_PUFFS; i++) {
      if (this.age[i] >= this.life[i]) {
        look[i * 2] = look[i * 2 + 1] = 0;
        continue;
      }
      this.age[i] += dt;
      const t = this.age[i] / this.life[i];
      if (t >= 1) {
        look[i * 2] = look[i * 2 + 1] = 0;
        continue;
      }
      const { drag, sinks } = FLIGHT[KINDS[this.kind[i]]];
      const held = 1 - Math.exp(-drag * dt);
      // The fine part goes where the air goes; the rest is too heavy for it to matter. It rolls less as it spreads.
      if (this.kind[i] === MIST) {
        rolls(position[i * 3], position[i * 3 + 1], position[i * 3 + 2], this.clock, air);
        const calmer = 1 - 0.55 * t;
        for (let k = 0; k < 3; k++) air[k] *= calmer;
      } else air.fill(0);
      velocity[i * 3] += (wind.x + air[0] - velocity[i * 3]) * held;
      velocity[i * 3 + 1] += (air[1] - sinks - velocity[i * 3 + 1]) * held;
      velocity[i * 3 + 2] += (wind.z + air[2] - velocity[i * 3 + 2]) * held;
      position[i * 3] += velocity[i * 3] * dt;
      position[i * 3 + 1] += velocity[i * 3 + 1] * dt;
      position[i * 3 + 2] += velocity[i * 3 + 2] * dt;
      if (this.kind[i] === MIST) {
        look[i * 2] = this.size[i] * (0.7 + 2.3 * Math.sqrt(t));
        look[i * 2 + 1] = 0.36 * (1 - t) ** 1.3 * Math.min(1, t * 30) * (sight ? this.clearOf(sight, i) : 1);
      } else {
        look[i * 2] = this.size[i];
        // A crystal is faint until a face of it turns the sun to the eye.
        const shows = this.kind[i] === GLINT ? 0.22 + 0.78 * Math.max(0, Math.sin(this.turn[i] + this.age[i] * 11)) ** 8 : 0.9;
        look[i * 2 + 1] = shows * Math.min(1, (1 - t) * 4);
      }
    }
  }

  clear(): void {
    this.age.fill(0);
    this.life.fill(0);
    this.step(0);
  }

  /**
   * What is in the air, five numbers each: x, y, z, size across in metres, opacity. Written into `out` when it is long
   * enough, else into a new array; the count is `length / 5` of what is returned.
   */
  live(out?: Float32Array): Float32Array {
    let count = 0;
    for (let i = 0; i < SPRAY_PUFFS; i++) if (this.look[i * 2 + 1] > 0) count++;
    const into = out && out.length >= count * 5 ? out.subarray(0, count * 5) : new Float32Array(count * 5);
    let k = 0;
    for (let i = 0; i < SPRAY_PUFFS; i++) {
      if (!(this.look[i * 2 + 1] > 0)) continue;
      into[k++] = this.position[i * 3];
      into[k++] = this.position[i * 3 + 1];
      into[k++] = this.position[i * 3 + 2];
      into[k++] = this.look[i * 2];
      into[k++] = this.look[i * 2 + 1];
    }
    return into;
  }
}
