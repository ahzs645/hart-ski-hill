/**
 * Snow thrown up by the rider, as numbers: where each puff is, how big and how faint. `SnowSpray`
 * draws these in three.js; a host drawing the ride with an engine of its own reads them through
 * `live`. No three.js and no browser here.
 */

export const SPRAY_PUFFS = 420;

export class SprayPuffs {
  /** x, y, z of each puff, in the hill's frame. */
  readonly position = new Float32Array(SPRAY_PUFFS * 3);
  /** Size across in metres, then opacity 0 to 1, of each puff; both 0 for a puff not in the air. */
  readonly look = new Float32Array(SPRAY_PUFFS * 2);
  private readonly velocity = new Float64Array(SPRAY_PUFFS * 3);
  private readonly age = new Float64Array(SPRAY_PUFFS).fill(1);
  private readonly life = new Float64Array(SPRAY_PUFFS);
  private readonly size = new Float64Array(SPRAY_PUFFS);
  private next = 0;

  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, sizeM: number): void {
    const i = this.next;
    this.next = (this.next + 1) % SPRAY_PUFFS;
    this.velocity[i * 3] = vx;
    this.velocity[i * 3 + 1] = vy;
    this.velocity[i * 3 + 2] = vz;
    this.age[i] = 0;
    this.life[i] = 0.45 + Math.random() * 0.6;
    this.size[i] = sizeM * (0.6 + Math.random() * 0.8);
    this.position[i * 3] = x;
    this.position[i * 3 + 1] = y;
    this.position[i * 3 + 2] = z;
  }

  /** Moves the puffs on by `dt` seconds: drag, gravity, then each grows and fades over its life. */
  step(dt: number): void {
    const { position, velocity, look } = this;
    for (let i = 0; i < SPRAY_PUFFS; i++) {
      this.age[i] += dt;
      if (this.age[i] >= this.life[i]) {
        look[i * 2] = 0;
        look[i * 2 + 1] = 0;
        continue;
      }
      const drag = Math.exp(-2.4 * dt);
      velocity[i * 3] *= drag;
      velocity[i * 3 + 1] *= drag;
      velocity[i * 3 + 2] *= drag;
      velocity[i * 3 + 1] -= 4.2 * dt;
      position[i * 3] += velocity[i * 3] * dt;
      position[i * 3 + 1] += velocity[i * 3 + 1] * dt;
      position[i * 3 + 2] += velocity[i * 3 + 2] * dt;
      const t = this.age[i] / this.life[i];
      look[i * 2] = this.size[i] * (0.5 + 1.9 * t);
      look[i * 2 + 1] = 0.5 * (1 - t) * Math.min(1, t * 10);
    }
  }

  clear(): void {
    this.age.fill(0);
    this.life.fill(0);
    this.step(0);
  }

  /**
   * The puffs in the air, five numbers each: x, y, z, size across in metres, opacity. Written into
   * `out` when it is long enough, else into a new array; the count is `length / 5` of what is returned.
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
