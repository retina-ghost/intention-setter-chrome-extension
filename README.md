# Intention Setter (Chrome Extension)

An intention setter that floats above your window while you browse. Set an intention, start a timer, keep a to-do list, and when the timer goes off it asks whether you completed your intention.

## Features
- **Floating panel** on every web page - drag it by its header, minimize it, or hide it.
- **Focus timer** (1-600 minutes, default 25) that keeps running across tabs, page reloads, and browser restarts.
- **Check-in when time is up** - the panel and a desktop notification ask *"Did you complete your intention?"*
  - **Yes** -> marks the intention as completed
  - **+5 min / +15 min** -> extends the timer
  - **No, end** -> ends the session
- **To-do list** - add, check off, delete, and clear completed tasks. Shared across all tabs.
- **Watched sites** - the panel pops up on distracting sites and asks for your intention. Social media (Facebook, Instagram, X/Twitter, TikTok, Reddit, YouTube, Snapchat, Pinterest, LinkedIn, Tumblr, Threads, Bluesky, Twitch, Discord) is watched out of the box.
  - No timer running: the panel opens fully with the cursor in the intention box, even if you minimized or hid it elsewhere.
  - Timer running: it asks *"Is this part of your intention?"* with **Yes, continue** or **Close tab**.
  - Optional: dim watched sites until you set an intention.
  - Edit the list in **Settings** (link at the bottom of the panel, or right-click the toolbar icon > Options), or use **Watch / Stop watching this site** in the panel.
- **Stays put** - re-attaches itself if a page's scripts remove it, resyncs when you switch back to a tab, and appears in already-open tabs right after install or update (no reload needed).
- Toolbar button shows/hides the panel in the current tab.

## Installation (load unpacked)
1. Clone or download this repository.
2. Open `chrome://extensions` in Chrome.
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked** and select the repository folder (the one containing `manifest.json`).
5. The panel appears in your open tabs automatically.

## Usage
1. Type your intention in the panel, choose the number of minutes, and press **Start** (or Enter).
2. Add tasks to the to-do list as you work.
3. When the timer ends, answer the check-in in the panel or in the notification.
4. Click the extension's toolbar icon to show or hide the panel.
5. Open **Settings** to add or remove watched sites (paste a full URL or just a domain; subdomains are included), restore the default social media list, show the panel only on watched sites, or turn on dimming.

## Permissions
| Permission | Why it is needed |
|---|---|
| `storage` | Saves your intention, timer, to-do list, and panel position locally |
| `alarms` | Fires the timer even when no tab is open |
| `notifications` | Shows the "Time's up" check-in |
| `scripting` + host access to all sites | Adds the panel to tabs that were already open when the extension is installed or updated |
| Content script on `<all_urls>` | Displays the floating panel on web pages and detects watched sites |

All data stays in `chrome.storage.local` on your computer. Nothing is sent over the network.

## Known limitations
- Chrome does not allow extensions to run on `chrome://` pages, the Chrome Web Store, or the New Tab page, so the panel will not appear there. The notification still appears.
- Tabs that Chrome has discarded to save memory get the panel when you return to them (they reload).
- A page's own full-screen modal dialog or full-screen video covers the panel until it closes.

## Project structure
```
manifest.json   Extension manifest (Manifest V3)
background.js   Service worker: timer (chrome.alarms), check-in notification, toolbar toggle, injection into open tabs
content.js      Floating panel UI (Shadow DOM), to-do list, drag and minimize, watched-site prompts
sites.js        Default watched-site list and URL matching (shared)
options.html/js Settings page: watched-site list and behaviour
LICENSE         MIT License
```

## License
Released under the [MIT License](LICENSE).
