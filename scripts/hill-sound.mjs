/** Renders what is heard besides the snow under the rider: the hill's air, the trees, a breath, ears full of snow. */
export async function checkHillSound(page, check) {
  const heard = await page.evaluate(async () => {
    const rate = 48000;
    /** `first` sets the sound up; each of `later` is a time in seconds and what happens then. */
    const render = async (seconds, first, later = []) => {
      const ctx = new OfflineAudioContext(2, seconds * rate, rate);
      const snow = new window.hartRide.audio.snow.constructor(ctx, false);
      await Promise.all([snow.loadPowder(), snow.loadBreath()]);
      first(snow);
      const stops = later.map(([t]) => ctx.suspend(t));
      const rendered = ctx.startRendering();
      for (const [i, stop] of stops.entries()) {
        await stop;
        later[i][1](snow);
        await ctx.resume();
      }
      const audio = await rendered;
      /** Loudness of a stretch, whole or only what is above about 2.5 kHz. */
      return (start, end, high = false, channel = 0) => {
        const x = audio.getChannelData(channel);
        let sum = 0;
        let low = 0;
        let lower = 0;
        const from = Math.round(start * rate);
        const to = Math.round(end * rate);
        for (let i = from; i < to; i++) {
          low += 0.28 * (x[i] - low);
          const above = x[i] - low;
          lower += 0.28 * (above - lower);
          sum += (high ? above - lower : x[i]) ** 2;
        }
        return Math.sqrt(sum / (to - from));
      };
    };
    const still = { run: true, speed: 0, contact: true, weatherWind: 1 };
    const ski = { run: true, speed: 14, contact: true, edge: 0.7, lat: 0.8, load: 1.5 };
    const calm = (state) => (snow) => {
      snow.setWind(false);
      snow.update(state);
    };
    const air = await render(7, (snow) => snow.update(still), [
      [2.5, (snow) => snow.update({ ...still, weatherWind: 1.9 })],
      [5, (snow) => snow.setWind(false)],
    ]);
    const open = await render(3, calm(ski));
    const woods = await render(3, calm({ ...ski, forest: 1 }));
    const deep = await render(4, calm(ski), [[1.5, (snow) => snow.muffle(1)]]);
    const events = await render(5, calm({}), [
      [1, (snow) => snow.breath('out', 0.6, 0.5)],
      [2.5, (snow) => snow.shed(-0.8, 0.8)],
    ]);
    return {
      still: air(1.5, 2.4), storm: air(4, 4.9), off: air(6, 6.9),
      open: open(1.2, 2.8), woods: woods(1.2, 2.8),
      clear: deep(1, 1.45, true), full: deep(1.65, 1.9, true), again: deep(3.6, 3.95, true),
      quiet: events(0.4, 0.9), breath: events(1.05, 1.9), shedLeft: events(2.55, 3.4), shedRight: events(2.55, 3.4, false, 1),
    };
  });
  if (process.env.SOUND_LEVELS) console.log(heard);
  check(heard.still > 0.0008 && heard.still < 0.3 * heard.open && heard.storm > 1.4 * heard.still && heard.off < 0.00001,
    'the hill has air standing still, more of it in a storm, and the wind button silences it');
  check(heard.woods > 1.01 * heard.open && heard.woods < 1.5 * heard.open, 'trees send a little of the skiing back');
  check(heard.full < 0.5 * heard.clear && heard.again > 0.8 * heard.clear, 'a deep landing dulls the snow, and it clears again');
  check(heard.breath > 0.002 && heard.quiet < 0.00001 && heard.shedLeft > 1.5 * heard.shedRight,
    'breaths are heard, and snow comes off a tree on its own side');
}
