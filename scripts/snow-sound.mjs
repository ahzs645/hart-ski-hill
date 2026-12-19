import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Render stereo samples from the built game. Optionally compare a local Cold Smoke checkout. */
export async function checkSnowSound(page, check) {
  const license = await page.evaluate(() => window.hartRide.audio.snow.rig.license);
  check(license.includes('Copyright (c) 2026 Huisky') && license.includes('Permission is hereby granted'),
    'the built instrument carries the Cold Smoke licence');
  const powder = await page.evaluate(async () => {
    const rate = 48000;
    const ctx = new OfflineAudioContext(2, 7 * rate, rate);
    const snow = new window.hartRide.audio.snow.constructor(ctx, false);
    await snow.loadPowder();
    snow.update({ run: true, speed: 15, airborne: true });
    // Stop the offline clock between events and exercise the real controls.
    const actions = [
      [.8, () => snow.setWind(false)],
      [1.25, () => snow.update({ run: true, speed: 15, contact: true })],
      [2, () => snow.update({})],
      [3, () => snow.land(1, .2)],
      [4, () => snow.land(5, .8)],
      [5, () => snow.land(5, .8, -14)],
      [6, () => snow.land(5, .8, 14)],
    ];
    const stops = actions.map(([t]) => ctx.suspend(t));
    const rendered = ctx.startRendering();
    for (const [i, stop] of stops.entries()) {
      await stop;
      actions[i][1]();
      await ctx.resume();
    }
    const audio = await rendered;
    const rms = (start, end, channel = 0) => {
      const samples = audio.getChannelData(channel).subarray(Math.round(start * rate), Math.round(end * rate));
      return Math.sqrt(samples.reduce((sum, a) => sum + a * a, 0) / samples.length);
    };
    return {
      air: rms(.45, .75), off: rms(1, 1.2), snow: rms(1.6, 1.95), hop: rms(3, 3.4), drop: rms(4, 4.4),
      left: [rms(5, 5.4), rms(5, 5.4, 1)], right: [rms(6, 6.4), rms(6, 6.4, 1)],
    };
  });
  check(powder.air > .001 && powder.off < .000001, 'wind off silences the airborne rush');
  check(powder.snow > .01 && powder.hop > .001 && powder.drop > 2 * powder.hop,
    'with wind off the glide and hop stay audible and a hard landing hits louder');
  check(powder.left[0] > powder.right[0] && powder.right[1] > powder.left[1] && powder.left[0] > powder.hop,
    'a sideways landing with wind off slides toward the corresponding ear');
  const dir = process.env.COLD_SMOKE_DIR;
  if (dir) {
    const source = (file) => readFileSync(join(dir, 'src', file), 'utf8');
    await page.addScriptTag({
      content: `window.coldSmokeReference = (() => {
        ${source('00_util.js')}
        ${source('18_sound.js')}
        return Sound;
      })();`,
    });
  }
  const result = await page.evaluate(async () => {
    const rate = 48000;
    const render = async (reference) => {
      const ctx = new OfflineAudioContext(2, 3 * rate, rate);
      const rig = reference
        ? window.coldSmokeReference.build(ctx, { music: false })
        : new window.hartRide.audio.snow.constructor(ctx, false).rig;
      if (reference) rig.fade(window.coldSmokeReference.level, 0, 0.5);
      for (let i = 0; i < 180; i++) {
        const t = i / 60 + 0.012;
        const turn = i >= 48 && i < 90 ? 1 : i >= 90 && i < 132 ? -1 : 0;
        if (i === 90) rig.pole(t);
        if (i === 148) rig.land(3.5, t);
        rig.update({
          run: true, speed: 13, contact: i < 132 || i >= 148, lat: turn * 1.2,
          edge: turn * 0.74, lean: turn * 0.66, skid: Math.abs(turn) * 0.18,
          load: turn ? 1.7 : 1, powder: i >= 148 ? 1 : 0, tuck: 0,
          ridge: 0, forest: 0, wind: 13, weatherWind: 1,
        }, t);
      }
      return ctx.startRendering();
    };
    const audio = await render(false);
    const reference = window.coldSmokeReference && await render(true);
    let peak = 0, delta = 0;
    const energy = (channel, start, end) => {
      const data = audio.getChannelData(channel);
      let sum = 0;
      for (let i = start; i < end; i++) sum += data[i] ** 2;
      return sum / (end - start);
    };
    for (let channel = 0; channel < 2; channel++) {
      const data = audio.getChannelData(channel);
      const expected = reference?.getChannelData(channel);
      for (let i = 0; i < data.length; i++) {
        peak = Math.max(peak, Math.abs(data[i]));
        if (expected) delta = Math.max(delta, Math.abs(data[i] - expected[i]));
      }
    }
    const stereo = (start, end) => [0, 1].map((c) => energy(c, Math.round(start * rate), Math.round(end * rate)));
    return { peak, delta, glide: stereo(0.5, 0.79), right: stereo(1, 1.45), left: stereo(1.75, 2.15) };
  });
  const { peak, delta, glide, right, left } = result;
  check(peak > 0 && peak < 1, 'the stereo ride renders within full scale');
  check(right[0] > right[1] && left[1] > left[0], 'the audible scrape changes ears when the rider changes edges');
  check(right[0] > 2 * glide[0] && left[1] > 2 * glide[1], 'both turns swell above the straight glide');
  // Web Audio can sum nodes in different orders, even across two renders of the reference.
  if (dir) check(delta < 0.00001, `Cold Smoke matches within floating-point precision (peak difference ${delta})`);
}
