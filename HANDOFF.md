# Handoff: Intention Gate

Notes for whoever (or whichever session) picks this up next. Last updated 2026-12-17.

## Where things stand
| | |
|---|---|
| Branch | `feature/intention-gate` (cut from `main` after PR #3 was merged) |
| PR | [#4 Intention Gate: lock pages until a concrete intention is set](https://github.com/retina-ghost/intention-setter-chrome-extension/pull/4), open and ready for review, not merged |
| Version | `2.0.0`, renamed **Intention Gate** in `manifest.json` |
| `main` | Intention Setter v1.1.0: the gentle panel, watched-site list and persistence fixes (PRs #2 and #3) |
| Tests | `tests/`: 46 end-to-end checks, all passing (see "Testing" below) |
| Not done | No hands-on run in a regular Chrome profile on real sites (YouTube, X…) |

## Goal (from the user)
Stop aimless browsing, not just remind. When no intention is running:
- pause anything playing
- grey the screen
- offer no close button, until the user submits something they are actually doing

The user said this will "probably be a different extension altogether", which is why it is on its own branch and renamed.

## How it works
- **`content.js`** runs in every frame (`all_frames`, `match_about_blank`).
  - **Top frame:** the panel and lock screen, in a Shadow DOM, mounted on `<html>`.
    - Locked = `lockApplies() && status !== 'running'` (see `isGated()`). Locked pages get:
      - the full-viewport grey overlay
      - no close, minimize or settings link
      - key, wheel, touch, focus and mousedown blocking (see `addLockListeners()`)
      - media paused via `pauseMedia()`, a 1s interval and a capture listener for `play`
      - fullscreen exited
      - a 3s hold on Start (`PAUSE_MS`, `updateStartPause()`)
    - The top frame reports lock changes to the worker (`{type:'gate'}`).
  - **Sub-frames:** only a media guard. Each one asks the worker `gateState` lazily, the first time its media plays, so ad-heavy pages don't wake the worker once per iframe.
- **`background.js`**
  - Timer (`chrome.alarms`) and the "Time's up" check-in.
  - Lock handling (`applyGate()`): mutes the tab, unmutes only tabs it muted itself, and broadcasts `{type:'media'}` to all frames. Bookkeeping (`gatedTabs`, `mutedByUs`) is kept in `storage.local` so an update can't strand a muted tab; it is cleared `onStartup`.
  - On install or update it injects into already-open tabs.
  - Enforces `checkIntention()` on `start`.
- **`sites.js`** (shared by the worker, the page script and the options page):
  - `DEFAULT_SITES`: 16 social sites
  - `normalizeSite()`, `matchSite()`: subdomains match, `www.` is ignored
  - `checkIntention()`: heuristic refusal of vague or junk intentions
- **`options.html` / `options.js`**: lock mode (`gateMode`: `all` (default) / `watched` / `off`), the always-allowed list (`allowedSites`) and the watched list (`watchedSites`). Extension pages are never locked, so Settings is always reachable as the escape hatch.

### Storage keys (`chrome.storage.local`)
- **Panel and timer:** `panelVisible`, `minimized`, `position`, `intention`, `durationMin`, `status` (`idle|running|checkin|done`), `endTime`, `todos`
- **Settings:** `watchedSites`, `allowedSites`, `showOnAllSites`, `gateMode`
- **Lock bookkeeping (worker only):** `gatedTabs`, `mutedByUs`

Defaults are filled in by `ensureSettings()` in the worker and `DEFAULTS` in `content.js`; keep the two in sync.

## Testing
```
cd tests
npm install
npm test        # about 2 minutes: one 1-minute timer has to run out
```
- **How it runs:** headless Chromium with `--mute-audio`.
- **No real sites:** `--host-resolver-rules` maps every hostname to `tests/server.js`, a local HTTPS server with a self-signed certificate it creates via `openssl` (Git for Windows ships one).
- **No real media:** pages under `/media` play a generated **silent** WAV and embed a cross-origin iframe that does the same.
- **Extension copy:** the harness loads a copy of the root `*.js|*.json|*.html` files, so `tests/node_modules` never ends up inside the extension.
- **Browser:** uses Playwright's Chromium (`npx playwright install chromium`) or `CHROME_PATH`.
- **Output:** screenshots go to `tests/.output/` (gitignored).

**Important: the user was working on this machine while tests ran. Don't open visible browser windows or real sites that autoplay video or sound** (an earlier run in this session loaded YouTube, X and others in a visible window, and they asked for it to stop). Keep tests headless, muted and offline, as the harness already does.

Known harness limitation: `chrome.runtime.reload()` unloads a command-line-loaded extension entirely, so an extension *update* can't be tested end to end here. Re-injection into open tabs was tested by calling `chrome.scripting.executeScript` directly.

## Open questions for the user
1. **Separate extension or replacement?** PR #4 targets `main` and renames the extension. If both should exist, this should live in its own folder or repo, with Intention Setter kept on `main`.
2. **Default lock mode is "every site"** and the always-allowed list starts empty, so the first thing anyone sees after installing is a locked page. Should some sites be allowed by default (email, course site, `localhost`), or should the default be "watched sites only"?
3. **How strict should the escape hatch be?** Right now Settings (and `chrome://extensions`) are always reachable. Options include a delay before switching the mode to "off", or a typed confirmation.

## Ideas not yet built
- **Mode-change friction:** a cool-down or typed confirmation when turning the lock off (see question 3).
- **Daily summary:** intentions set, completed and extended, and time spent on watched sites.
- **Per-site time budgets** (e.g. 10 minutes of reddit per day), then lock.
- **Timer at the lock screen:** require the timer length to be chosen deliberately rather than defaulting to 25.
- **Keyboard shortcut** (`commands`) to open the panel.
- **Store-ready build:** real PNG icons (there are none yet; the notification uses an embedded data URL), plus a privacy note.

## Known limitations
- `chrome://` pages, the Web Store and the New Tab page can't be locked; Chrome doesn't allow it.
- Media inside closed shadow roots is silenced only by the tab mute.
- Disabling or removing the extension while a tab is locked leaves that tab muted (right-click the tab > Unmute site).
- A page's own modal `<dialog>` opened after the lock appears above it, because of the browser's top layer.
- `checkIntention()` is a heuristic; anything specific-sounding passes.
- `todos` are saved as a whole array, so editing them in two tabs at the same moment can lose one edit.
