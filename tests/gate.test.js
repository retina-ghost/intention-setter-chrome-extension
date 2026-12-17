// End-to-end tests for the Intention Gate lock screen.
//
// Safe to run on a machine someone is using: the browser is headless (no
// window) and muted, every hostname resolves to the local test server in
// server.js (no real site is loaded), and the only "media" is a generated
// silent WAV.
//
// Usage (from tests/):  npm install && npm test
// Env:  CHROME_PATH  Chromium/Chrome binary to use (default: Playwright's Chromium)
// Takes about 2 minutes (one 1-minute timer has to run out).
const { chromium } = require('playwright-core');
const path = require('path');
const fs = require('fs');
const os = require('os');

const REPO = path.resolve(__dirname, '..');
const OUT = path.join(__dirname, '.output');
fs.mkdirSync(OUT, { recursive: true });

// Load a clean copy of the shipped files so tests/ (and its node_modules)
// never end up inside the extension under test.
function copyExtension() {
  const dest = fs.mkdtempSync(path.join(os.tmpdir(), 'intention-gate-ext-'));
  for (const name of fs.readdirSync(REPO)) {
    if (/\.(js|json|html)$/.test(name)) fs.copyFileSync(path.join(REPO, name), path.join(dest, name));
  }
  return dest;
}

function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  try {
    const p = chromium.executablePath();
    if (p && fs.existsSync(p)) return p;
  } catch (e) {
    // Fall through to scanning installed builds.
  }
  const root =
    process.platform === 'win32'
      ? path.join(process.env.LOCALAPPDATA || '', 'ms-playwright')
      : process.platform === 'darwin'
      ? path.join(os.homedir(), 'Library/Caches/ms-playwright')
      : path.join(os.homedir(), '.cache/ms-playwright');
  const builds = fs.existsSync(root) ? fs.readdirSync(root).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse() : [];
  for (const b of builds) {
    for (const rel of ['chrome-win64/chrome.exe', 'chrome-win/chrome.exe', 'chrome-linux64/chrome', 'chrome-linux/chrome', 'chrome-mac/Chromium.app/Contents/MacOS/Chromium']) {
      const p = path.join(root, b, rel);
      if (fs.existsSync(p)) return p;
    }
  }
  throw new Error('No Chromium found. Run "npx playwright install chromium" or set CHROME_PATH.');
}

const EXT = copyExtension();
const CHROME = findChrome();
const server = require('child_process').fork(path.join(__dirname, 'server.js'));
const serverPort = new Promise((resolve, reject) => {
  server.once('message', (m) => resolve(m.port));
  server.once('exit', (code) => reject(new Error(`test server exited (${code})`)));
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, info) => {
  results.push({ name, ok: Boolean(ok) });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  ' + JSON.stringify(info) : ''}`);
};
const timeout = (pr, ms, what) =>
  Promise.race([pr, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout ' + what)), ms))]);

let ctx, dir;

async function sw() {
  const w = ctx.serviceWorkers().filter((x) => x.url().startsWith('chrome-extension://')).pop();
  return w || ctx.waitForEvent('serviceworker', { timeout: 10000 });
}
const swEval = async (fn, arg) => timeout((await sw()).evaluate(fn, arg), 8000, 'swEval');
const setStore = (obj) => swEval((o) => chrome.storage.local.set(o), obj);

async function tabMuted(page) {
  const url = page.url();
  return swEval(async (u) => {
    const tabs = await chrome.tabs.query({});
    const t = tabs.find((x) => x.url === u);
    return t ? Boolean(t.mutedInfo && t.mutedInfo.muted) : null;
  }, url);
}

async function lockInfo(page) {
  return timeout(
    page.evaluate(() => {
      const hosts = document.querySelectorAll('intention-setter-root');
      const host = hosts[hosts.length - 1];
      if (!host) return { hosts: 0 };
      const sr = host.shadowRoot;
      const r = host.getBoundingClientRect();
      const vis = (sel) => {
        const n = sr.querySelector(sel);
        return Boolean(n && !n.hidden && n.offsetParent !== null);
      };
      const player = document.getElementById('player');
      return {
        hosts: hosts.length,
        display: getComputedStyle(host).display,
        full: r.width >= innerWidth - 1 && r.height >= innerHeight - 1,
        gated: sr.querySelector('.wrap').classList.contains('gated'),
        closeVisible: vis('.close-btn'),
        minVisible: vis('.min-btn'),
        settingsVisible: vis('.settings-link'),
        setup: vis('.view-setup'),
        running: vis('.view-running'),
        checkin: vis('.view-checkin'),
        startDisabled: sr.querySelector('.start-btn').disabled,
        startText: sr.querySelector('.start-btn').textContent,
        error: sr.querySelector('.error').textContent,
        focused: sr.activeElement ? sr.activeElement.className : null,
        topAtCentre: document.elementFromPoint(innerWidth / 2, 20) === host,
        playerPaused: player ? player.paused : null
      };
    }),
    8000,
    'lockInfo'
  );
}

const panel = (page, src) =>
  timeout(
    page.evaluate((code) => {
      const hosts = document.querySelectorAll('intention-setter-root');
      const root = hosts[hosts.length - 1].shadowRoot;
      return new Function('root', code)(root);
    }, src),
    8000,
    'panel'
  );

async function frameAudioPaused(page) {
  const f = page.frames().find((fr) => fr.url().includes('videohost.test'));
  if (!f) return null;
  return f.evaluate(() => document.getElementById('player').paused).catch(() => null);
}

(async () => {
  const port = await serverPort;
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'intention-gate-profile-'));
  ctx = await chromium.launchPersistentContext(dir, {
    executablePath: CHROME,
    headless: true, // never show a window
    ignoreHTTPSErrors: true,
    viewport: { width: 1280, height: 800 },
    args: [
      `--disable-extensions-except=${EXT}`,
      `--load-extension=${EXT}`,
      '--mute-audio',
      '--autoplay-policy=no-user-gesture-required', // let the silent test audio "play"
      `--host-resolver-rules=MAP * 127.0.0.1:${port}`,
      '--ignore-certificate-errors'
    ]
  });
  await sw();
  await sleep(500);
  const settings = await swEval(() => chrome.storage.local.get(['gateMode', 'allowedSites']));
  check('default lock mode is every site', settings.gateMode === 'all', settings);

  // 1. Media page: locks, pauses top + iframe audio, mutes tab.
  const p = ctx.pages()[0];
  await p.goto('https://example.com/media', { waitUntil: 'load' });
  await sleep(2500);
  let info = await lockInfo(p);
  check('page is locked with a full-screen grey overlay', info.gated && info.full && info.topAtCentre, info);
  check('no close or minimise button while locked', !info.closeVisible && !info.minVisible, info);
  check('settings link hidden while locked', !info.settingsVisible);
  check('page audio paused', info.playerPaused === true);
  check('embedded (cross-origin iframe) audio paused', (await frameAudioPaused(p)) === true);
  check('tab muted', (await tabMuted(p)) === true);
  check('cursor is in the intention box', info.focused === 'intention-input', info.focused);

  // 2. Page tries to restart audio.
  await p.evaluate(() => window.tryPlay());
  await sleep(300);
  check('page cannot restart audio while locked', (await lockInfo(p)).playerPaused === true);
  const f = p.frames().find((fr) => fr.url().includes('videohost.test'));
  await f.evaluate(() => window.tryPlay());
  await sleep(300);
  check('iframe cannot restart audio while locked', (await frameAudioPaused(p)) === true);

  // 3. Clicks, keys and scrolling don't reach the page.
  await p.mouse.click(200, 300);
  await p.keyboard.type('hello');
  await p.mouse.wheel(0, 1500);
  await sleep(300);
  const pageState = await p.evaluate(() => ({
    scrollY,
    keysSeen: window.keysSeen,
    search: document.getElementById('page-search').value
  }));
  check('page did not scroll', pageState.scrollY === 0, pageState);
  check('page saw no keystrokes', pageState.keysSeen === 0 && pageState.search === '', pageState);
  const typed = await panel(p, `return root.querySelector('.intention-input').value`);
  check('typing went to the intention box instead', typed === 'hello', typed);

  // 4. Page script tries to focus its own input.
  await p.evaluate(() => document.getElementById('page-search').focus());
  await sleep(100);
  check('focus pulled back to the lock screen', (await lockInfo(p)).focused === 'intention-input');

  // 5. Vague intentions are rejected; a concrete one after the pause unlocks.
  for (const vague of ['browsing', 'asdf asdf', 'just scrolling reddit', 'idk', 'stuff', 'sdfg hjkl', 'test test']) {
    await panel(p, `const i=root.querySelector('.intention-input'); i.value=${JSON.stringify(vague)}; root.querySelector('.start-btn').disabled=false; root.querySelector('.start-btn').click();`);
    await sleep(150);
    const r = await lockInfo(p);
    check(`rejects "${vague}"`, r.gated && r.error, r.error);
  }
  // The worker refuses too, so the page can't be bypassed by messaging it directly.
  const workerRefusal = await swEval(() => IntentionSites.checkIntention('browsing'));
  check('worker validator refuses "browsing"', Boolean(workerRefusal), workerRefusal);

  // Start pause: reload to get a fresh lock and check the countdown.
  await p.reload({ waitUntil: 'load' });
  await sleep(400);
  info = await lockInfo(p);
  check('Start is held for a few seconds', info.startDisabled && /Start \(\d\)/.test(info.startText), info.startText);
  await sleep(3200);
  info = await lockInfo(p);
  check('Start becomes available after the pause', !info.startDisabled && info.startText === 'Start', info.startText);

  // Open more locked tabs before unlocking.
  const others = [];
  for (const u of ['https://www.reddit.com/media', 'https://github.com/', 'https://en.wikipedia.org/wiki/Focus']) {
    const q = await ctx.newPage();
    await q.goto(u, { waitUntil: 'load' });
    others.push(q);
  }
  await sleep(1500);
  const othersLocked = await Promise.all(others.map(lockInfo));
  check('other new tabs are locked too', othersLocked.every((x) => x.gated && x.full), othersLocked.map((x) => x.gated));
  check('other media tab is muted', (await tabMuted(others[0])) === true);

  await p.bringToFront();
  await panel(p, `root.querySelector('.intention-input').value='Write the project report'; root.querySelector('.minutes-input').value='1'; root.querySelector('.start-btn').click();`);
  await sleep(1500);
  info = await lockInfo(p);
  check('concrete intention unlocks the page', !info.gated && info.running && !info.full, info);
  check('tab unmuted after unlocking', (await tabMuted(p)) === false);
  check('media stays paused after unlocking (not auto-resumed)', info.playerPaused === true);
  const othersAfter = await Promise.all(others.map(lockInfo));
  check('all other tabs unlock', othersAfter.every((x) => !x.gated), othersAfter.map((x) => x.gated));
  check('other media tab unmuted', (await tabMuted(others[0])) === false);
  await p.evaluate(() => window.tryPlay());
  await sleep(300);
  check('media can play again once unlocked', (await lockInfo(p)).playerPaused === false);

  // 6. Timer runs out -> locked check-in; +5 min unlocks.
  const { endTime } = await swEval(() => chrome.storage.local.get('endTime'));
  const wait = Math.max(0, endTime - Date.now()) + 4000;
  console.log(`... waiting ${Math.round(wait / 1000)}s for the timer`);
  await sleep(wait);
  info = await lockInfo(p);
  check("time's up: page locks again with the check-in", info.gated && info.checkin && !info.closeVisible, info);
  check("time's up: media paused again", info.playerPaused === true);
  check("time's up: tab muted again", (await tabMuted(p)) === true);
  await panel(p, `root.querySelector('.extend-5').click();`);
  await sleep(1500);
  info = await lockInfo(p);
  check('+5 min unlocks', !info.gated && info.running, info);

  // 7. Cancel -> everything locks again.
  await panel(p, `root.querySelector('.cancel-btn').click();`);
  await sleep(1500);
  const relocked = await Promise.all([p, ...others].map(lockInfo));
  check('cancelling locks every tab again', relocked.every((x) => x.gated), relocked.map((x) => x.gated));

  // 8. Allow list and modes.
  await setStore({ allowedSites: ['example.org'] });
  const allowedPage = await ctx.newPage();
  await allowedPage.goto('https://docs.example.org/page', { waitUntil: 'load' });
  await sleep(1200);
  info = await lockInfo(allowedPage);
  check('always-allowed site (subdomain) is not locked', !info.gated, info.gated);

  await setStore({ gateMode: 'watched' });
  await sleep(800);
  const watchedMode = await Promise.all([p, others[0]].map(lockInfo));
  check('watched-only mode: example.com unlocked, reddit locked', !watchedMode[0].gated && watchedMode[1].gated, watchedMode.map((x) => x.gated));
  check('watched-only mode: example.com unmuted', (await tabMuted(p)) === false);

  await setStore({ gateMode: 'off' });
  await sleep(800);
  const offMode = await Promise.all([p, ...others].map(lockInfo));
  check('off mode: nothing locked', offMode.every((x) => !x.gated), offMode.map((x) => x.gated));
  check('off mode: close button is back', offMode[0].closeVisible);
  await setStore({ gateMode: 'all', allowedSites: [] });
  await sleep(800);

  // 9. Persistence while locked: page removes the overlay / re-renders.
  await others[1].bringToFront();
  await others[1].evaluate(() => document.querySelectorAll('intention-setter-root').forEach((n) => n.remove()));
  await sleep(400);
  info = await lockInfo(others[1]);
  check('overlay comes back if the page deletes it', info.hosts === 1 && info.gated && info.full, info);
  await others[1].evaluate(() => { document.body.innerHTML = '<p>rerendered</p>'; });
  await sleep(300);
  check('overlay survives a body re-render', (await lockInfo(others[1])).gated);

  // 10. Many tabs, rapid cycling, all locked with exactly one overlay.
  const many = [];
  const urls = ['https://example.com/media', 'https://www.youtube.com/media', 'https://x.com/', 'https://news.ycombinator.com/'];
  for (let i = 0; i < 16; i++) {
    const q = await ctx.newPage();
    await q.goto(urls[i % urls.length], { waitUntil: 'load' }).catch(() => {});
    many.push(q);
  }
  await sleep(2000);
  const all = [p, ...others, ...many];
  const failures = [];
  for (let round = 0; round < 3; round++) {
    for (const q of all) {
      await q.bringToFront();
      await sleep(40);
      const x = await lockInfo(q).catch((e) => ({ e: e.message }));
      if (x.hosts !== 1 || !x.gated || !x.full) failures.push({ round, url: q.url(), x });
    }
  }
  check(`${all.length} tabs x 3 rounds of cycling: every tab locked with one overlay`, failures.length === 0, failures.slice(0, 3));
  const mediaTabs = all.filter((q) => q.url().includes('/media'));
  const mutedStates = await Promise.all(mediaTabs.map(tabMuted));
  const pausedStates = await Promise.all(mediaTabs.map(async (q) => (await lockInfo(q)).playerPaused));
  check('every media tab muted and paused', mutedStates.every(Boolean) && pausedStates.every(Boolean), { mutedStates, pausedStates });

  // Screenshots for review.
  await p.bringToFront();
  await p.reload({ waitUntil: 'load' });
  await sleep(1200);
  await p.screenshot({ path: path.join(OUT, 'lock.png') });
  const id = (await sw()).url().split('/')[2];
  const opt = await ctx.newPage();
  await opt.goto(`chrome-extension://${id}/options.html`);
  await sleep(500);
  await opt.screenshot({ path: path.join(OUT, 'options.png'), fullPage: true });

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} passed (screenshots in tests/.output)`);
  await ctx.close();
  server.kill();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(EXT, { recursive: true, force: true });
  process.exit(failed.length ? 1 : 0);
})().catch(async (e) => {
  console.error('FATAL', e.message);
  server.kill();
  if (ctx) await ctx.close().catch(() => {});
  process.exit(2);
});
