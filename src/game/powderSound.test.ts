import { describe, expect, it } from 'vitest';
import { airLevels, landing, windLevels } from './powderSound';
import type { SoundFrame } from './coldSmokeSound';

const glide: SoundFrame = {
  run: true, speed: 15, contact: true, lat: 0, skid: 0, load: 1, powder: 0,
  tuck: 0, lean: 0, edge: 0, ridge: 0, forest: 0, weatherWind: 1,
};

describe('dynamic wind', () => {
  it('leaves slow snow and lifts quiet, even in a gust', () => {
    for (const speed of [0, 3, 25 / 3.6]) {
      expect(windLevels({ ...glide, speed, wind: 18 }, 0)).toEqual({ breeze: 0, rush: 0 });
    }
    expect(windLevels({ ...glide, speed: 4, contact: false }, 0).rush).toBe(0);
    expect(windLevels({ ...glide, run: false, airborne: true }, 0).rush).toBe(0);
  });

  it('fades in, gives way to turns and braking, and follows relative airspeed', () => {
    const full = windLevels({ ...glide, wind: 16 }, 0);
    expect(full.breeze).toBeCloseTo(.4 * .3);
    expect(full.rush).toBeCloseTo(.4 * .12);
    expect(windLevels({ ...glide, wind: 16, speed: 37.5 / 3.6 }, 0).rush).toBeCloseTo(full.rush / 2);
    expect(windLevels({ ...glide, wind: 16 }, 1).breeze).toBeLessThan(full.breeze);
    expect(windLevels({ ...glide, wind: 16, skid: 1 }, 0).rush).toBeLessThan(full.rush);
    expect(windLevels({ ...glide, wind: 10 }, 0).rush).toBeLessThan(full.rush);
    expect(windLevels({ ...glide, wind: 16, contact: false, airborne: true }, 0).rush).toBeCloseTo(.65 * (.12 + .095));
  });
});

describe('the air of the hill', () => {
  it('is there standing still and on a lift, and gives way to speed', () => {
    const still = airLevels({ ...glide, run: false, speed: 0 });
    expect(still.open).toBeGreaterThan(.05);
    expect(airLevels({ ...glide, speed: 3, contact: false }).open).toBeCloseTo(still.open);
    expect(airLevels(glide).open).toBeLessThan(still.open * .4);
  });

  it('blows harder in worse weather, and trees keep it off and sigh', () => {
    const still = { ...glide, speed: 0 };
    expect(airLevels({ ...still, weatherWind: 1.9 }).open).toBeGreaterThan(1.5 * airLevels(still).open);
    const woods = airLevels({ ...still, forest: 1 });
    expect(woods.open).toBeLessThan(airLevels(still).open);
    expect(airLevels(still).trees).toBe(0);
    expect(woods.trees).toBeGreaterThan(.03);
    expect(windLevels({ ...glide, wind: 16, forest: 1 }, 0).rush).toBeLessThan(.7 * windLevels({ ...glide, wind: 16 }, 0).rush);
  });
});

describe('touchdown', () => {
  it('softens the impact as the slide grows and follows its direction', () => {
    const straight = landing(5, .7);
    expect(landing(5, .7, 1)).toEqual(straight);
    const skid = landing(5, .7, 6);
    const left = landing(5, .7, -14);
    expect(skid.slide).toBeGreaterThan(0);
    expect(left.slide).toBeGreaterThan(skid.slide);
    expect(left.weight).toBeLessThan(skid.weight);
    expect(skid.weight).toBeLessThan(straight.weight);
    expect(left.spray).toBeLessThan(straight.spray);
    expect(left.pan).toBeLessThan(0);
    expect(landing(5, .7, 14)).toEqual({ ...left, pan: -left.pan });
    expect(landing(5, .7, -30)).toEqual(left);
  });

  it('gives hard landings a deeper, louder crunch and keeps long soft landings light', () => {
    const hop = landing(1, .2);
    const soft = landing(1, .8);
    const hard = landing(5, .8);
    expect(soft.weight).toBe(hop.weight);
    expect(soft.spray).toBeGreaterThan(hop.spray);
    expect(hard.weight).toBeGreaterThan(soft.weight);
    expect(hard.rate).toBeLessThan(soft.rate);
    expect(landing(0, 2).spray).toBe(0);
    expect(landing(20, 2).weight).toBe(hard.weight);
  });
});
