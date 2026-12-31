/**
 * Browser smoke test for the built site (dist/).
 * Serves dist/ on an ephemeral local port, drives the app in Chromium and writes
 * screenshots to artifacts/. Run `npm run build` first (or use `npm run smoke:full`).
 *
 * Chrome lookup: CHROME_PATH env var, common install paths, Playwright cache.
 */

import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { checkHillSound } from './hill-sound.mjs';
import { checkSnowSound } from './snow-sound.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
const dist = join(root, 'dist');
const artifacts = join(root, 'artifacts');

if (!existsSync(join(dist, 'index.html'))) {
  console.error('dist/index.html is missing — run `npm run build` first.');
  process.exit(1);
}
mkdirSync(artifacts, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.bin': 'application/octet-stream',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.map': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon',
};

function startStaticServer() {
  const server = createServer((req, res) => {
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      let rel = decodeURIComponent(url.pathname);
      if (rel.endsWith('/')) rel += 'index.html';
      const file = normalize(join(dist, rel));
      if (!file.startsWith(dist) || !existsSync(file) || !statSync(file).isFile()) {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('not found');
        return;
      }
      res.writeHead(200, {
        'content-type': MIME[extname(file).toLowerCase()] ?? 'application/octet-stream',
        'cache-control': 'no-store',
      });
      res.end(readFileSync(file));
    } catch (error) {
      res.writeHead(500, { 'content-type': 'text/plain' });
      res.end(String(error));
    }
  });
  return new Promise((resolveServer, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolveServer({ server, port: typeof address === 'object' && address ? address.port : 0 });
    });
  });
}

function findChrome() {
  const candidates = [];
  if (process.env.CHROME_PATH) candidates.push(process.env.CHROME_PATH);
  candidates.push(
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  );
  const cacheRoot = join(process.env.HOME ?? '', 'Library/Caches/ms-playwright');
  if (existsSync(cacheRoot)) {
    for (const entry of readdirSync(cacheRoot)) {
      if (!entry.startsWith('chromium')) continue;
      const macBase = join(cacheRoot, entry, 'chrome-mac-arm64');
      const macBaseX64 = join(cacheRoot, entry, 'chrome-mac');
      const macBases = [macBase, macBaseX64, join(cacheRoot, entry, 'chrome-mac-x64')];
      for (const base of macBases) {
        if (!existsSync(base)) continue;
        for (const app of readdirSync(base)) {
          if (app.endsWith('.app')) {
            const bin = join(base, app, 'Contents/MacOS', app.replace(/\.app$/, ''));
            candidates.push(bin);
          }
        }
      }
      const linuxBase = join(cacheRoot, entry, 'chrome-linux');
      candidates.push(join(linuxBase, 'chrome'), join(cacheRoot, entry, 'chrome-linux64/chrome'));
    }
  }
  for (const candidate of candidates) {
    try {
      if (candidate && existsSync(candidate)) return candidate;
    } catch {
      // ignore
    }
  }
  return null;
}

const failures = [];
function check(condition, message) {
  if (condition) {
    console.log(`  ok  ${message}`);
  } else {
    failures.push(message);
    console.error(`FAIL  ${message}`);
  }
}

async function main() {
  const executablePath = findChrome();
  if (!executablePath) throw new Error('No Chrome/Chromium executable found (set CHROME_PATH).');
  console.log(`Chrome: ${executablePath}`);

  const { server, port } = await startStaticServer();
  const baseUrl = `http://127.0.0.1:${port}/`;
  console.log(`Serving dist at ${baseUrl}`);

  const browser = await chromium.launch({
    executablePath,
    headless: true,
    args: ['--ignore-gpu-blocklist', '--enable-webgl', '--enable-unsafe-swiftshader', '--use-angle=metal'],
  });

  const consoleErrors = [];
  const pageErrors = [];
  const badResponses = [];
  const failedRequests = [];

  try {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      acceptDownloads: true,
    });
    const page = await context.newPage();
    page.on('download', (download) => {
      void download.delete().catch(() => undefined);
    });
    page.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('response', (response) => {
      if (response.status() >= 400) badResponses.push(`${response.status()} ${response.url()}`);
    });
    page.on('requestfailed', (request) => {
      failedRequests.push(`${request.url()} — ${request.failure()?.errorText ?? 'failed'}`);
    });

    await page.goto(baseUrl + '?measure', { waitUntil: 'networkidle', timeout: 45_000 });

    // ---- Trail map mode ----
    console.log('\nTrail map');
    await page.waitForSelector('.map-canvas', { timeout: 20_000 });
    await page.waitForSelector('.route-result:not([hidden])', { timeout: 10_000 });
    await page.waitForTimeout(350);

    const title = await page.locator('.brand-title').innerText();
    check(title.includes('Hart Highlands'), `title shows "Hart Highlands" (${title})`);

    const mapCanvas = await page.evaluate(() => {
      const canvas = document.querySelector('.map-canvas');
      if (!canvas) return null;
      const rect = canvas.getBoundingClientRect();
      return { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height };
    });
    check(Boolean(mapCanvas && mapCanvas.width > 400 && mapCanvas.height > 400), 'trail map canvas has pixels');
    check(
      Boolean(mapCanvas && mapCanvas.cssWidth > 700 && mapCanvas.cssHeight > 400),
      `trail map fills the pane (${Math.round(mapCanvas?.cssWidth ?? 0)}x${Math.round(mapCanvas?.cssHeight ?? 0)})`,
    );

    const initialRoute = await page.locator('#route-result').innerText();
    check(/Route|Summit|Base|\d+:\d\d/.test(initialRoute), 'default route is planned on load');
    const stepCount = await page.locator('.route-step').count();
    check(stepCount > 0, `route has steps (${stepCount})`);
    const profileOk = await page.evaluate(() => {
      const canvas = document.querySelector('.route-profile');
      if (!(canvas instanceof HTMLCanvasElement)) return false;
      return canvas.width > 100 && canvas.height > 50;
    });
    check(profileOk, 'elevation profile canvas is drawn');

    const statsText = await page.locator('#hill-stats').innerText();
    check(statsText.includes('2.03 km'), 'piste length shown in hill stats');
    check(statsText.includes('49.6 m'), 'vertical drop shown in hill stats');
    const terrainText = await page.locator('#terrain-meta').innerText();
    check(terrainText.includes('300 × 278'), 'terrain grid metadata shown');
    check(terrainText.includes('UTM 10N'), 'UTM projection metadata shown');
    check((await page.locator('#runs-list .feature-item').count()) === 12, '12 runs listed');
    check((await page.locator('#lifts-list .feature-item').count()) === 3, '3 lifts listed');

    await page.screenshot({ path: join(artifacts, 'smoke-map.png') });

    // Feature selection from list.
    await page.locator('#runs-list .feature-item').first().click();
    await page.waitForSelector('#feature-detail:not([hidden])');
    const detailText = await page.locator('#feature-detail').innerText();
    check(detailText.includes('Ride this run in 3D'), 'run detail card appears with ride action');
    await page.screenshot({ path: join(artifacts, 'smoke-map-detail.png') });

    // Route planner: base -> summit should use a lift.
    await page.selectOption('#route-start', 'hill:base');
    await page.selectOption('#route-end', 'hill:summit');
    await page.waitForFunction(
      () => document.querySelector('.route-label')?.textContent?.includes('Base → Summit') ?? false,
      undefined,
      { timeout: 10_000 },
    );
    const liftStep = await page.locator('.route-step .step-icon').allInnerTexts();
    check(liftStep.includes('▲'), 'base → summit route uses a lift');
    const upRouteText = await page.locator('#route-result').innerText();
    check(/ascent/i.test(upRouteText), 'route metrics include ascent');

    // Pick-on-map flow.
    await page.locator('[data-pick="start"]').click();
    await page.waitForSelector('.map-pick-banner:not([hidden])');
    const stageBox = await page.locator('#map-stage').boundingBox();
    if (stageBox) {
      await page.mouse.click(stageBox.x + stageBox.width * 0.5, stageBox.y + stageBox.height * 0.62);
    }
    await page.waitForFunction(
      () => document.querySelector('#route-start')?.value === 'custom',
      undefined,
      { timeout: 10_000 },
    );
    check(await page.locator('.map-pick-banner').isHidden(), 'pick banner clears after map click');
    check((await page.locator('#route-start').inputValue()) === 'custom', 'start set from map pick');
    check(await page.locator('#route-result').isVisible(), 'route recomputed after map pick');

    // Swap and clear / find route.
    await page.locator('[data-action="swap"]').click();
    await page.waitForTimeout(150);
    await page.locator('[data-action="clear-route"]').click();
    check(await page.locator('#route-result').isHidden(), 'clear hides route result');
    check(await page.locator('#route-empty').isVisible(), 'clear shows empty route hint');
    await page.locator('[data-action="find-route"]').click();
    await page.waitForSelector('#route-result:not([hidden])');
    check(true, 'find route restores route result');

    // Reset to summit -> base.
    await page.selectOption('#route-start', 'hill:summit');
    await page.selectOption('#route-end', 'hill:base');
    await page.locator('[data-map-action="fit"]').click();
    await page.locator('[data-map-action="zoom-in"]').click();
    await page.locator('[data-map-action="zoom-out"]').click();
    await page.locator('[data-map-action="fit"]').click();

    // Layers.
    const runsToggle = page.locator('input[data-layer="showRuns"]');
    await runsToggle.uncheck();
    check(!(await runsToggle.isChecked()), 'runs layer can be toggled off');
    await runsToggle.check();
    const builtToggle = page.locator('input[data-layer="showBuilt"]');
    await builtToggle.uncheck();
    check(!(await builtToggle.isChecked()), 'buildings & roads layer can be toggled off');
    await builtToggle.check();
    const forestToggle = page.locator('input[data-layer="showForest"]');
    const mapColours = () =>
      page.evaluate(() => {
        const canvas = document.querySelector('.map-canvas');
        const { data } = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
        let green = 0;
        for (let i = 0; i < data.length; i += 16) if (data[i + 1] > data[i] + 20 && data[i + 1] < 130) green++;
        return green;
      });
    const treed = await mapColours();
    await forestToggle.uncheck();
    const bare = await mapColours();
    await forestToggle.check();
    check(treed > bare * 4 && treed > 2000, `trees are drawn on the winter map (${treed} against ${bare} without them)`);
    check((await page.locator('[data-bg]').count()) === 0, 'no choice of background without a ski map image');

    // ---- Ride 3D mode ----
    console.log('\nRide 3D');
    await page.locator('#tab-ride').click();
    await page.waitForSelector('.ride-root .ride-canvas', { timeout: 20_000 });
    await page.waitForTimeout(900);

    const rideCanvas = await page.evaluate(() => {
      const canvas = document.querySelector('.ride-canvas');
      if (!(canvas instanceof HTMLCanvasElement)) return null;
      const rect = canvas.getBoundingClientRect();
      return { width: canvas.width, height: canvas.height, cssWidth: rect.width, cssHeight: rect.height };
    });
    check(
      Boolean(rideCanvas && rideCanvas.width > 1000 && rideCanvas.height > 600),
      `3D canvas sized to viewport (${rideCanvas?.width}x${rideCanvas?.height})`,
    );
    check(await page.locator('.ride-root').isVisible(), 'ride view is visible');
    check(await page.locator('.sidebar').isHidden(), 'sidebar is hidden in ride mode');
    check(await page.locator('.topbar').isHidden(), 'page header is hidden in ride mode');
    check(await page.locator('.ability-btn[data-ability="suit"]').isHidden(), 'Suit stays hidden until it is used');

    // Ride School shows on first entry and can be skipped.
    check(await page.locator('.ride-school').isVisible(), 'Ride School tutorial appears on first ride');
    check((await page.locator('.school-progress-bar i').count()) === 3, 'Ride School shows its three steps');
    check((await page.locator('.school-title').innerText()).length > 0, 'Ride School shows an active prompt');
    const tip = await page.locator('.ride-school').boundingBox();
    check(tip.height <= 40, `Ride School stays one line (${Math.round(tip.height)}px tall)`);
    await page.screenshot({ path: join(artifacts, 'smoke-ride-school.png') });
    await page.locator('[data-ride-action="skip-school"]').click();
    await page.waitForTimeout(100);
    check(await page.locator('.ride-school').isHidden(), 'Ride School can be skipped');
    check(await page.locator('.ride-hud-run').isVisible(), 'run pill HUD is visible');
    check(await page.locator('.ride-hud-timer').isVisible(), 'top-centre timer is visible');
    check(await page.locator('.ride-hud-minimap').isVisible(), 'top-right minimap is visible');
    check(await page.locator('.hud-boost-ring').isVisible(), 'boost ring is visible');
    check(await page.locator('.ride-hud-attribution').isVisible(), 'attribution pill is visible');

    const hudBefore = await page.evaluate(() => ({
      speed: Number(document.querySelector('.hud-speed-value')?.textContent ?? '0'),
      timer: document.querySelector('.hud-timer-value')?.textContent ?? '',
      altitude: document.querySelector('.hud-alt-value')?.textContent ?? '',
      run: document.querySelector('.hud-run-value')?.textContent ?? '',
    }));
    console.log('  HUD at rest:', JSON.stringify(hudBefore));
    check(hudBefore.altitude.includes('m'), 'altitude HUD is populated');

    // Hold Space to wind up, release to jump, then grab in the air for a trick.
    await page.keyboard.down('Space');
    await page.waitForTimeout(500);
    const ring = page.locator('.jump-charge');
    check(await ring.isVisible() && Number(await ring.getAttribute('aria-valuenow')) > 50, 'Space fills the jump ring');
    await page.keyboard.up('Space');
    await page.waitForTimeout(120);
    check(await ring.isHidden(), 'release clears the jump ring');
    const jumpToast = await page.locator('.ride-toast').innerText();
    check(/Jump|Big air/.test(jumpToast), `hold-to-wind jump fires (${jumpToast})`);
    await page.keyboard.down('ShiftLeft');
    await page.waitForTimeout(450);
    await page.keyboard.up('ShiftLeft');
    await page.waitForTimeout(2000);
    const scoreAfter = Number(await page.locator('.hud-score-value').innerText());
    check(scoreAfter > 0, `air grab scores a trick (${scoreAfter})`);

    // Hold tuck to start sliding, then steer and jump.
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(2500);
    const hudMoving = await page.evaluate(() => ({
      speed: Number(document.querySelector('.hud-speed-value')?.textContent ?? '0'),
      timer: document.querySelector('.hud-timer-value')?.textContent ?? '',
      alt: document.querySelector('.hud-alt-value')?.textContent ?? '',
    }));
    console.log('  HUD while tucking:', JSON.stringify(hudMoving));
    check(hudMoving.speed > 0, `skier gains speed (${hudMoving.speed} km/h)`);
    check(hudMoving.timer !== '0:00', `ride timer runs (${hudMoving.timer})`);

    await page.keyboard.down('KeyD');
    await page.waitForTimeout(500);
    const scrape = await page.evaluate(() => {
      const { edge, glide } = window.hartRide.audio.snow.samples;
      return { edge: edge.gain.value, pan: edge.pan.value, glide: glide.gain.value };
    });
    check(scrape.glide > 0 && scrape.edge > 0.02 && scrape.pan < 0, 'a right turn adds the outside edge to the powder glide without braking');
    await page.keyboard.up('KeyD');
    await page.keyboard.press('Space');
    await page.waitForTimeout(350);
    await page.screenshot({ path: join(artifacts, 'smoke-ride.png') });
    await page.keyboard.up('KeyW');

    // Brake to a stop, turn into switch, change to skis and turn falls off.
    const speedNow = async () => Number(await page.locator('.hud-speed-value').innerText());
    const fast = await speedNow();
    await page.keyboard.down('KeyS');
    await page.waitForTimeout(3500);
    check((await speedNow()) === 0, `sliding sideways stops the board (${fast} → ${await speedNow()} km/h)`);
    await page.keyboard.up('KeyS');
    await page.keyboard.press('ShiftLeft', { delay: 80 });
    await page.waitForTimeout(80);
    check(/switch/.test(await page.locator('.ride-toast').innerText()), 'Shift on the snow turns the rider into switch');
    await page.keyboard.press('KeyZ');
    await page.waitForTimeout(80);
    const skiBrake = await page.locator('.help-brake').first().textContent();
    check(/snowplough/.test(skiBrake ?? ''), `skis brake differently from the board (${skiBrake})`);
    await page.keyboard.press('KeyZ');
    await page.keyboard.press('Escape');
    const falls = page.locator('[data-action="falls"]');
    await falls.click();
    check(/Off/.test(await falls.innerText()), 'falls can be turned off');
    await falls.click();
    check(/On/.test(await falls.innerText()), 'falls can be turned back on');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(120);

    const camBefore = await page.locator('.hud-camera-value').textContent();
    check(camBefore === 'Chase camera', 'ride HUD shows camera state');

    // Pause freezes the timer and opens the controls panel.
    await page.locator('.hud-pause-btn').click();
    await page.waitForTimeout(150);
    check(await page.locator('.ride-pause').isVisible(), 'pause button opens the pause panel');
    const timerPaused = await page.locator('.hud-timer-value').textContent();
    await page.waitForTimeout(450);
    check((await page.locator('.hud-timer-value').textContent()) === timerPaused, 'pause freezes the ride timer');
    const soundLevel = () => page.evaluate(() => window.hartRide.audio.snow.rig.level.value);
    check(await soundLevel() < 0.001, 'pause fades the ride to silence');
    await page.keyboard.press('KeyU');
    await page.keyboard.press('KeyU');
    await page.waitForTimeout(100);
    check(await soundLevel() < 0.001, 'unmuting during pause stays silent');
    await checkSnowSound(page, check);
    await checkHillSound(page, check);
    await page.locator('.ride-pause [data-action="pause"]').click();
    await page.waitForTimeout(150);
    check(await page.locator('.ride-pause').isHidden(), 'resume closes the pause panel');
    check(await soundLevel() > 0.1, 'resuming fades the ride back in');

    // Abilities, look back, lie down, HUD toggle, tuner, sound, replay and clip.
    await page.keyboard.press('KeyG');
    await page.waitForTimeout(120);
    check(
      await page.locator('.ability-btn[data-ability="wing"]').evaluate((el) => el.classList.contains('is-active')),
      'Wing ability activates with G',
    );
    const wing = page.locator('[data-ability="wing"]');
    await page.keyboard.down('KeyD');
    await page.waitForTimeout(400);
    check((await wing.locator('.ability-state').innerText()).trim().toLowerCase() === 'bank', 'steering banks the wing');
    await page.keyboard.up('KeyD');
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(80);
    check(
      await page.locator('.ability-btn[data-ability="suit"]').evaluate((el) => el.classList.contains('is-active')),
      'Suit ability activates with F',
    );
    check((await wing.getAttribute('aria-pressed')) === 'false', 'the suit replaces the wing');
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(80);
    check(
      await page.locator('.ability-btn[data-ability="drink"]').evaluate((el) => el.classList.contains('is-active')),
      'Drink ability activates with Q',
    );
    await page.keyboard.down('KeyV');
    await page.waitForTimeout(250);
    await page.keyboard.up('KeyV');
    await page.waitForTimeout(400);

    // Resting needs snow underfoot.
    await page.keyboard.press('KeyR');
    await page.keyboard.press('KeyX');
    await page.waitForTimeout(250);
    const restRun = await page.locator('.hud-run-value').innerText();
    check(/Resting/.test(restRun), `lie down pauses the rider (${restRun})`);
    await page.keyboard.press('KeyX');
    await page.waitForTimeout(150);
    check(!/Resting/.test(await page.locator('.hud-run-value').innerText()), 'rider stands back up');

    await page.keyboard.press('KeyH');
    await page.waitForTimeout(120);
    check(await page.locator('.ride-hud-run').isHidden(), 'HUD toggle hides the HUD');
    check(await page.locator('.ride-hud-hidden-hint').isVisible(), 'hidden-HUD hint is shown');
    await page.keyboard.press('KeyH');
    await page.waitForTimeout(120);
    check(await page.locator('.ride-hud-run').isVisible(), 'HUD toggle restores the HUD');

    await page.keyboard.press('KeyT');
    await page.waitForTimeout(120);
    check(await page.locator('.ride-tuner').isVisible(), 'tuner panel opens with T');
    await page.locator('input[data-tune="gravityScale"]').evaluate((el) => {
      if (!(el instanceof HTMLInputElement)) return;
      el.value = '1.4';
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
    check(
      (await page.locator('[data-tune-value="gravityScale"]').innerText()) === '1.40',
      'tuner slider updates the physics value',
    );
    await page.keyboard.press('KeyT');
    await page.waitForTimeout(100);
    check(await page.locator('.ride-tuner').isHidden(), 'tuner panel closes');

    await page.keyboard.press('KeyU');
    await page.waitForTimeout(100);
    check((await page.locator('.sound-label').textContent()) === 'Muted', 'sound can be muted');
    await page.keyboard.press('KeyU');
    await page.waitForTimeout(100);
    check((await page.locator('.sound-label').textContent()) === 'Sound', 'sound can be unmuted');

    await page.keyboard.press('KeyP');
    await page.waitForTimeout(180);
    check(await page.locator('.ride-replay-bar').isVisible(), 'replay mode starts with P');
    await page.keyboard.press('KeyP');
    await page.waitForTimeout(120);
    check(await page.locator('.ride-replay-bar').isHidden(), 'replay mode exits with P');

    await page.keyboard.press('KeyY');
    await page.waitForTimeout(300);
    check(await page.locator('.ride-rec-indicator').isVisible(), 'clip recording starts with Y');
    await page.keyboard.press('KeyY');
    await page.waitForTimeout(450);
    check(await page.locator('.ride-rec-indicator').isHidden(), 'clip recording stops with Y');

    // Camera cycle + lift + respawn + controls buttons.
    await page.keyboard.press('KeyC');
    await page.waitForTimeout(200);
    const camText = await page.locator('.hud-camera-value').textContent();
    check(camText !== 'Chase camera', `camera cycles (${camText})`);
    await page.locator('.hud-respawn-btn').click();
    await page.waitForTimeout(200);
    await page.keyboard.press('KeyL');
    await page.waitForTimeout(250);
    const liftRun = await page.locator('.hud-run-value').innerText();
    check(/lift/i.test(liftRun), `lift key starts a lift ride (${liftRun})`);
    await page.keyboard.press('KeyL');
    await page.waitForTimeout(120);
    await page.locator('.hud-map-btn').click();
    await page.waitForSelector('.map-canvas', { state: 'visible' });
    check(await page.locator('.sidebar').isVisible(), 'map button returns to the trail map with its sidebar');

    // Launch a planned route ride.
    await page.waitForSelector('#route-result:not([hidden])');
    await page.locator('[data-action="ride-route"]').click();
    await page.waitForSelector('.ride-root .ride-canvas', { state: 'visible' });
    await page.waitForTimeout(700);
    check(await page.locator('.ride-root').isVisible(), 'Ride this route opens 3D ride');
    await page.locator('.hud-map-btn').click();
    await page.waitForSelector('.map-canvas', { state: 'visible' });

    // The rider by themselves, until the player steers.
    await page.locator('[data-action="watch-route"]').click();
    await page.waitForFunction(() => window.hartRide.debugState.watching);
    check(await page.evaluate(() => {
      const ride = window.hartRide;
      ride.start({ runId: ride.hill.runs[0].id, watch: true });
      for (let i = 0; i < 480; i++) ride.update(1 / 60);
      return ride.debugState.watching && ride.debugState.speedKmh > 8;
    }), 'the rider goes down a run by themselves');
    check(await page.evaluate(() => {
      const ride = window.hartRide;
      ride.setCamera('first-person');
      ride.update(1 / 60);
      const { x, z } = ride.ride.pos;
      return Math.hypot(ride.eye.x - x, ride.eye.z - z) < 1 && ride.eye.y - ride.ride.y > 0.9;
    }), 'first person looks from the rider’s head');
    await page.keyboard.down('KeyA');
    await page.waitForFunction(() => !window.hartRide.debugState.watching);
    await page.keyboard.up('KeyA');
    check(true, 'steering takes over');
    await page.evaluate(() => window.hartRide.setCamera('chase'));
    await page.locator('.hud-map-btn').click();
    await page.waitForSelector('.map-canvas', { state: 'visible' });

    // ---- Mobile layout ----
    console.log('\nResponsive layout');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const mobile = await page.evaluate(() => {
      const sidebar = document.querySelector('.sidebar')?.getBoundingClientRect();
      const map = document.querySelector('#map-stage')?.getBoundingClientRect();
      return {
        overflow: document.documentElement.scrollWidth > window.innerWidth + 1,
        mapH: map?.height ?? 0,
        sidebarH: sidebar?.height ?? 0,
      };
    });
    check(!mobile.overflow, 'mobile layout has no horizontal overflow');
    check(mobile.mapH > 150, `map visible on mobile (${Math.round(mobile.mapH)}px tall)`);
    check(mobile.sidebarH > 200, 'sidebar scroll area below the map on mobile');
    await page.waitForTimeout(300);
    await page.locator('.sidebar').evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(200);
    await page.screenshot({ path: join(artifacts, 'smoke-mobile.png') });

    // Mobile ride mode.
    await page.locator('#tab-ride').click();
    await page.waitForTimeout(900);
    await page.screenshot({ path: join(artifacts, 'smoke-mobile-ride.png') });
    check(await page.locator('.ride-root').isVisible(), 'ride view opens on mobile');

    // ---- Riding by touch ----
    console.log('\nTouch');
    const phone = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const hand = await phone.newPage();
    hand.on('pageerror', (error) => pageErrors.push(String(error)));
    hand.on('console', (message) => {
      if (message.type() === 'error') consoleErrors.push(message.text());
    });
    await hand.goto(baseUrl, { waitUntil: 'networkidle', timeout: 45_000 });
    await hand.locator('#tab-ride').tap();
    await hand.waitForSelector('[data-touch="jump"]', { state: 'visible', timeout: 20_000 });
    await hand.waitForTimeout(900);
    check(await hand.locator('.hud-boost-ring').isHidden(), 'the key-driven boost ring gives way to the Boost button');
    check(/thumb/i.test(await hand.locator('.school-detail').innerText()), 'Ride School explains thumbs, not keys');

    const cdp = await phone.newCDPSession(hand);
    const touch = (type, id, x, y) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [{ id, x, y }] : [...fingers.values()] });
    const fingers = new Map();
    const press = (id, x, y) => {
      const type = fingers.has(id) ? 'touchMove' : 'touchStart';
      fingers.set(id, { id, x, y });
      return touch(type, id, x, y);
    };
    const lift = (id) => {
      const { x, y } = fingers.get(id);
      fingers.delete(id);
      return touch('touchEnd', id, x, y);
    };
    const middle = async (selector) => {
      const box = await hand.locator(selector).boundingBox();
      return [box.x + box.width / 2, box.y + box.height / 2];
    };
    // A system gesture can take a finger from a button. This must not count as a release.
    await press(2, ...(await middle('[data-touch="jump"]')));
    await hand.waitForTimeout(200);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    fingers.clear();
    await hand.waitForTimeout(220);
    check(!/Jump|Big air/.test(await hand.locator('.ride-toast').innerText()), 'a cancelled touch does not jump');
    const thumbSpeed = async () => Number(await hand.locator('.hud-speed-value').innerText());
    await press(1, 90, 640);
    await press(1, 90, 585);
    await hand.waitForTimeout(2500);
    const pushed = await thumbSpeed();
    check(pushed > 5, `pushing the stick up gets the rider going (${pushed} km/h)`);
    // Both thumbs at once: the left one stays on the stick.
    await press(2, ...(await middle('[data-touch="jump"]')));
    await hand.waitForTimeout(500);
    const charge = await hand.locator('[data-touch="jump"]').evaluate((button) => Number(button.style.getPropertyValue('--charge')));
    check(charge > 0.5 && await hand.locator('.jump-charge').isHidden(), 'the Jump button itself shows the charge by touch');
    await lift(2);
    await hand.waitForTimeout(90);
    check(/Jump|Big air/.test(await hand.locator('.ride-toast').innerText()), 'holding and releasing Jump jumps');
    check((await hand.locator('[data-touch="grab"]').innerText()) === 'Grab', 'Switch becomes Grab in the air');
    await press(3, ...(await middle('[data-touch="grab"]')));
    await hand.waitForTimeout(400);
    await hand.screenshot({ path: join(artifacts, 'smoke-touch.png') });
    await lift(3);
    await hand.waitForTimeout(1600);
    check(Number(await hand.locator('.hud-score-value').innerText()) >= 100, 'a grab by touch scores');
    await press(1, 90, 695);
    await hand.waitForTimeout(3000);
    check((await thumbSpeed()) === 0, 'pulling the stick down stops the rider');
    await lift(1);
    const touchWing = hand.locator('[data-ability="wing"]');
    await touchWing.tap();
    check((await touchWing.getAttribute('aria-pressed')) === 'true', 'a tap deploys the wing');
    await press(4, 90, 640);
    await press(4, 90, 695);
    await hand.waitForTimeout(400);
    check((await touchWing.locator('.ability-state').innerText()).trim().toLowerCase() === 'flare', 'pulling back flares the wing');
    const hint = await hand.locator('.ride-toast.is-flight').boundingBox();
    const buttons = await hand.locator('.touch-buttons').boundingBox();
    check(hint.y + hint.height < buttons.y, 'the flight hint stays above the touch controls');
    await hand.screenshot({ path: join(artifacts, 'smoke-touch-wing.png') });
    await lift(4);
    await touchWing.tap();
    check((await touchWing.getAttribute('aria-pressed')) === 'false', 'a second tap folds the wing');
    await hand.setViewportSize({ width: 844, height: 390 });
    await hand.waitForTimeout(400);
    const apart = await hand.evaluate(() => {
      const box = (selector) => document.querySelector(selector).getBoundingClientRect();
      const inside = [...document.querySelectorAll('.touch-buttons button, .touch-stick')].every((el) => {
        const r = el.getBoundingClientRect();
        return r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight;
      });
      const credit = box('.ride-hud-attribution');
      return inside && credit.left > box('.touch-stick').right && credit.right < box('[data-touch="boost"]').left;
    });
    check(apart, 'touch controls stay on screen and clear of the credits on its side');
    await hand.screenshot({ path: join(artifacts, 'smoke-touch-landscape.png') });
    await phone.close();

    // ---- Diagnostics ----
    check(consoleErrors.length === 0, `no console errors${consoleErrors.length ? `: ${consoleErrors.join(' | ')}` : ''}`);
    check(pageErrors.length === 0, `no page errors${pageErrors.length ? `: ${pageErrors.join(' | ')}` : ''}`);
    check(badResponses.length === 0, `no HTTP errors${badResponses.length ? `: ${badResponses.join(' | ')}` : ''}`);
    check(
      failedRequests.length === 0,
      `no failed requests${failedRequests.length ? `: ${failedRequests.join(' | ')}` : ''}`,
    );

    await context.close();
  } finally {
    await browser.close();
    server.close();
  }

  console.log(`\nScreenshots written to ${artifacts}`);
  if (failures.length > 0) {
    console.error(`\n${failures.length} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll smoke checks passed.');
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
