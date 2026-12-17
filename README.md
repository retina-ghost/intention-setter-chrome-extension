# Intention Gate (Chrome Extension)

Stops aimless browsing. While you have no intention running, web pages are greyed out, their video and audio are paused, and the tab is muted. There is no close button: the only way through is to type what you're actually doing and start a focus timer. When the timer runs out, pages lock again until you extend it or set a new intention.

Intention Gate grew out of Intention Setter, the gentler floating-panel version.

## Features
- **Lock screen**
  - Greys out and blurs the page, and blocks clicks, scrolling and keyboard shortcuts.
  - No close or minimize button while locked.
  - Pauses every `<video>`/`<audio>` on the page, including players embedded in iframes (for example YouTube embeds), and keeps them paused if the page tries to restart them.
  - Mutes the tab, which also catches Web Audio. The tab is unmuted when you unlock it; media stays paused until you press play yourself.
  - Exits fullscreen video.
- **Concrete intentions only.** Vague or junk entries are refused: "browsing", "idk", "stuff", "just scrolling reddit", "asdf asdf", single words. The Start button is held for 3 seconds, so starting is a decision, not a reflex.
- **Pick from your to-do list.** On the lock screen, click a task to use it as your intention.
- **Lock modes** (Settings):
  - every site except an always-allowed list (default)
  - only watched sites
  - nowhere: gentle mode, the panel only pops up on watched sites
- **Focus timer** (1-600 minutes, default 25) that keeps running across tabs, page reloads and browser restarts.
- **Check-in when time is up.** The page locks again and asks *"Did you complete your intention?"* A desktop notification asks too.
  - **Yes** → marks the intention as completed and asks for the next one
  - **+5 min / +15 min** → extends the timer and unlocks
  - **No, end** → ends the session and asks for a new intention
- **Watched sites.** Social media (Facebook, Instagram, X/Twitter, TikTok, Reddit, YouTube, Snapchat, Pinterest, LinkedIn, Tumblr, Threads, Bluesky, Twitch, Discord) is watched out of the box. With a timer running, opening one asks *"Is this part of your intention?"* with **Yes, continue** or **Close tab**.
- **Stays put.** Re-attaches if a page's scripts remove it, resyncs when you switch back to a tab, and appears in already-open tabs right after install or update (no reload needed).

## Installation (load unpacked)
1. Clone or download this repository and check out this branch.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the repository folder (the one containing `manifest.json`).
5. Your open tabs lock right away. Type an intention to get started.

Don't keep Intention Setter enabled at the same time; the two panels would overlap.

## Usage
1. On the lock screen, type what you're about to do (or click a to-do item), choose the minutes, and press **Start** (or Enter).
2. Work. The panel shrinks to the corner, and watched sites ask whether they're part of your intention.
3. When the timer ends, answer the check-in.
4. Open **Settings** (link in the panel when unlocked, or right-click the toolbar icon > Options) to:
   - choose the lock mode
   - add always-allowed sites, such as your email or course site
   - edit the watched-site list

The settings page itself is never locked, so you can always change the mode there.

## Permissions
| Permission | Why it is needed |
|---|---|
| `storage` | Saves your intention, timer, to-do list, settings and panel position locally |
| `alarms` | Fires the timer even when no tab is open |
| `notifications` | Shows the "Time's up" check-in |
| `scripting` + host access to all sites | Adds the panel to tabs that were already open when the extension is installed or updated |
| Content script on `<all_urls>` (all frames) | Shows the panel and lock screen, and pauses media in embedded players |

Muting uses `chrome.tabs.update`, which needs no extra permission. All data stays in `chrome.storage.local` on your computer. Nothing is sent over the network.

## Known limitations
- Chrome doesn't let extensions run on `chrome://` pages, the Chrome Web Store or the New Tab page, so those are never locked.
- Media inside closed shadow roots, or players that ignore `pause()`, are only silenced by the tab mute.
- If you disable or remove the extension while a tab is locked, that tab stays muted until you unmute it (right-click the tab > Unmute site).
- A page's own modal dialog that opens after the lock covers it until the dialog closes.
- The vague-intention check is a heuristic. A determined person can always type something specific-sounding.

## Project structure
```
manifest.json   Extension manifest (Manifest V3)
background.js   Service worker: timer (chrome.alarms), check-in notification, tab muting, toolbar toggle, injection into open tabs
content.js      Panel and lock screen (Shadow DOM), media pausing, to-do list, watched-site prompts
sites.js        Default site list, URL matching and the intention check (shared)
options.html/js Settings page: lock mode, always-allowed and watched sites
tests/          Headless, muted, offline end-to-end tests (cd tests && npm install && npm test)
HANDOFF.md      Current state, design notes and open questions for the next person
LICENSE         MIT License
```

## License
Released under the [MIT License](LICENSE).
