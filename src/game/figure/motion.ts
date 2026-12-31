/**
 * The weight in the rider's movement: what the ride says, turned into a pose that always arrives with
 * its speed as well as its place (critically damped springs), legs that soak up a landing by how hard it
 * was, and somebody who stands still the way people do. Nothing here is random: the same ride moves the
 * same way again.
 *
 * The springs are Cold Smoke's `spring` (src/07_game.js, 671; src/08_skier.js `ez`), Copyright (c) 2026
 * Huisky, MIT licence: see NOTICE.md.
 */

import type { RiderPose } from '../rideRenderer';
import type { Gear, Pose } from './pose';
import { clamp, smooth } from './skeleton';

/** Values that follow what they are told on critically damped springs. */
export class Springs {
  private readonly state = new Map<string, { at: number; speed: number }>();

  /** Moves a value towards `to`, quicker with `rate`, over `dt` seconds; there at once when `dt` is 0. */
  to(name: string, to: number, rate: number, dt: number): number {
    let s = this.state.get(name);
    if (!s || dt <= 0) {
      s = { at: to, speed: 0 };
      this.state.set(name, s);
      return to;
    }
    const off = s.at - to;
    const e = Math.exp(-rate * dt);
    const b = (s.speed + rate * off) * dt;
    s.at = to + (off + b) * e;
    s.speed = (s.speed - rate * b) * e;
    return s.at;
  }
}

const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const pulse = (t: number, peak: number) => (t <= 0 ? 0 : (t / peak) * Math.exp(1 - t / peak));
/** The same number between 0 and 1 for the same whole number. */
const chance = (n: number) => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453;
  return s - Math.floor(s);
};

/** How far a landing folds the legs, `ago` seconds after meeting the snow at `impact` m/s: quickly down, slowly up. */
export function landing(impact: number, ago: number): number {
  const hard = clamp((impact - 0.8) / 9, 0, 1) ** 0.75;
  const peak = 0.11;
  return hard * pulse(ago < peak ? ago : peak + (ago - peak) * (0.62 - 0.2 * hard), peak);
}

export class Motion {
  private readonly springs = new Springs();
  private time = 0;
  /** Where the last push along the flat had got to: held there while the arms come back from it. */
  private stroke = 0;
  private facing: number | null = null;

  /** What the figure does now. `facing`: the way the gear points off the way the rider goes, unwound. */
  step(gear: Gear, s: Omit<RiderPose, 'normal'>, dt: number): Pose {
    this.time += dt;
    const { springs } = this;
    const go = (name: string, to: number, rate: number) => springs.to(name, to, rate, dt);
    const back = s.backwards ? -1 : 1;
    const share = (on: boolean) => (on ? 1 : 0);
    const flying = s.wing || s.suit;
    const free = !s.grounded && !flying;

    // How fast the body is turning in the air.
    const facing = s.spin + (s.backwards ? Math.PI : 0);
    const turning = dt > 0 && this.facing !== null ? wrap(facing - this.facing) / dt : 0;
    this.facing = facing;
    const twirl = go('twirl', s.grounded ? 0 : clamp(turning / 5, -1, 1), 9);

    // Out of the snow on long legs, knees up, then long again to meet it.
    const airTime = s.airTime ?? 1;
    const airLeft = s.airLeft ?? 1;
    const leaving = free && !s.grabbing ? smooth(0.2, 0.06, airTime) : 0;
    const meeting = free ? smooth(0.34, 0.1, airLeft) * smooth(0.12, 0.3, airTime) : 0;
    const reach = go('reach', Math.max(leaving, meeting) + share(s.suit && !s.grounded), 20);
    const soaked = s.grounded ? landing(s.impact ?? 0, s.landed ?? 10) : 0;
    const pressed = s.grounded ? clamp((s.weight ?? 1) - 1, -0.6, 1.2) * (soaked > 0.05 ? 0.1 : 0.22) : 0;

    const slow = smooth(3, 0.4, s.speed);
    const resting = s.grounded && !s.onLift && !s.fallen && !s.lying && s.push === 0 && Math.abs(s.slide) < 0.2;
    const ease = go('ease', share(resting) * slow * (1 - s.tuck) * (1 - s.windup), 5);
    const working = 1 - ease;
    const seat = s.onLift ? (s.seat?.kind ?? 'tow') : null;
    const crouch = s.lying || s.onLift ? 0.08
      : flying && !s.grounded ? 0.12
        : !s.grounded ? (s.grabbing ? 1 : 0.62) * (1 - Math.max(leaving, meeting)) + 0.1 * Math.max(leaving, meeting)
          : 0.06 + 0.24 * working + s.tuck * (s.push > 0 ? 0.06 : 0.42) + Math.abs(s.lean) * 0.2 + Math.abs(s.slide) * 0.26 + s.plough * 0.14 + pressed;
    const chatter = s.grounded && !s.lying ? Math.sin(this.time * 23) * 0.014 * Math.min(1, s.speed / 18) : 0;

    // Standing: a breath every four seconds, the weight moved from one leg to the other, a look around.
    const breathing = Math.sin((this.time * Math.PI * 2) / 3.9);
    const turnNo = Math.floor(this.time / 6.5);
    const glance = chance(turnNo) < 0.6 ? (chance(turnNo + 0.5) * 2 - 1) * 0.95 * smooth(0, 0.2, (this.time / 6.5) % 1) * smooth(0.62, 0.5, (this.time / 6.5) % 1) : 0;
    const shift = [-0.8, 0.15, 0.9, -0.2, 0.7][Math.floor(this.time / 8.5) % 5];

    // The eyes are on where the run goes; in a spin they look ahead into it and find the landing first.
    const ahead = wrap(-facing - s.slide * 1.35);
    const into = Math.sign(twirl) * 1.15 * Math.abs(twirl);
    const seen = s.grounded ? 1 : 1 - smooth(1.35, 1.9, Math.abs(ahead));
    // Riding tail first, always over the same shoulder: the one a board's rider already has turned to it.
    const way = s.grounded && s.backwards ? -Math.PI + wrap(ahead + Math.PI) : ahead;
    const duck = smooth(0.5, 0.1, Math.abs((s.brushed ?? 9) - 0.12));
    const look = go('look', (way * seen + into * (1 - seen)) * (1 - ease * 0.4) + glance * ease, 9);

    if (s.push > 0) this.stroke = s.push;
    const poled = s.poled ?? 9;
    const own = share(s.fromHead ?? false);
    // Seen from the rider's own eyes the hand that touched the snow stays up longer, and falls back under the picture.
    const touching = poled < 0.32 ? 1 : own * smooth(0.75, 0.42, poled);
    const plant = gear === 'skis' && s.pole && touching ? s.pole * clamp(1.1 - s.speed / 40, 0.45, 1) * touching : 0;
    const downLeft = s.down ?? (s.fallen ? 1 : 0);
    return {
      lean: go('lean', s.lean * back, 16),
      bite: go('bite', (s.bite ?? s.lean) * back, 20),
      deep: go('deep', s.deep ?? 0, 9),
      skid: go('skid', s.slide * back, 26),
      plough: go('plough', s.plough, 14),
      tuck: go('tuck', s.tuck, 9),
      crouch: clamp(go('crouch', crouch, s.grounded ? 13 : 11) + 0.62 * soaked + chatter + 0.12 * duck, 0, 1.08),
      load: go('load', Math.max(s.windup * share(s.grounded), 0.35 * soaked), 14),
      reach,
      air: go('air', share(!s.grounded && !flying), 13),
      grab: go('grab', share(s.grabbing && !s.grounded), 10),
      twirl,
      look,
      switched: go('switched', share(s.backwards && s.grounded), 8),
      rail: go('rail', share(s.onRail ?? false), 10),
      push: go('push', share(s.push > 0), 10),
      stroke: this.stroke,
      plant: go('plant', plant, own ? 13 : 17),
      own,
      ease,
      breath: breathing * (0.3 + 0.7 * ease),
      shift: go('shift', shift, 2.4) * ease,
      lift: go('lift', share(seat === 'tow'), 7),
      sit: go('sit', share(seat === 'chair' || seat === 'cabin'), 8),
      wing: go('wing', share(s.wing && !s.grounded), 7),
      pitch: go('pitch', s.pitch ?? 0, 15),
      suit: go('suit', share(s.suit && !s.grounded && !s.wing), 7),
      lie: go('lie', share(s.lying), 5.5),
      fall: go('fall', share(s.fallen), s.fallen ? 12 : 7.5),
      rise: go('rise', share(s.fallen && downLeft < 0.55 && s.speed < 6), 9),
    };
  }
}
