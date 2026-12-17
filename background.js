// Intention Gate - background service worker.
// Owns the timer (chrome.alarms) so it keeps running across tabs, page reloads,
// and service-worker restarts. All UI state lives in chrome.storage.local.
//
// Keep top-level work to a minimum: Chrome aborts service-worker registration
// ("Service worker registration failed. Status code: 14" = startup took too long),
// which leaves the panel with nothing to talk to and the timer never starts.

importScripts('sites.js');

const ALARM_NAME = 'intention-timer';
const NOTIFICATION_ID = 'intention-checkin';
const MIN_MINUTES = 1;
const MAX_MINUTES = 600;

// Pre-rendered 48x48 PNG (indigo ring) used for notifications. Chrome requires an
// iconUrl; embedding it avoids canvas work at startup and binary files in the repo.
const ICON_URL =
  'data:image/png;base64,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';

function clampMinutes(value) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return 25;
  return Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, n));
}

async function startTimer(minutes, extra = {}) {
  const durationMin = clampMinutes(minutes);
  const endTime = Date.now() + durationMin * 60 * 1000;
  const update = { ...extra, status: 'running', endTime };
  await chrome.storage.local.set(update);
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.alarms.create(ALARM_NAME, { when: endTime });
  await chrome.notifications.clear(NOTIFICATION_ID);
  return update;
}

async function stopTimer(status) {
  const update = { status, endTime: null };
  await chrome.alarms.clear(ALARM_NAME);
  await chrome.notifications.clear(NOTIFICATION_ID);
  await chrome.storage.local.set(update);
  return update;
}

// The alarm and reconcile() can both notice an expired timer at the same
// moment (e.g. when the alarm is what woke the worker); only check in once.
let checkinInFlight = null;
function triggerCheckin() {
  if (!checkinInFlight) {
    checkinInFlight = doCheckin().finally(() => {
      checkinInFlight = null;
    });
  }
  return checkinInFlight;
}

async function doCheckin() {
  const { intention = '', status } = await chrome.storage.local.get(['intention', 'status']);
  if (status !== 'running') return;
  await chrome.storage.local.set({
    status: 'checkin',
    endTime: null,
    panelVisible: true,
    minimized: false
  });
  chrome.notifications.create(NOTIFICATION_ID, {
    type: 'basic',
    iconUrl: ICON_URL,
    title: "Time's up!",
    message: intention
      ? `Did you complete your intention: "${intention}"?`
      : 'Did you complete your intention?',
    buttons: [{ title: 'Yes, done' }, { title: 'Not yet (+5 min)' }],
    requireInteraction: true,
    priority: 2
  });
}

// Each handler resolves with the state it wrote, so the panel can update
// immediately instead of relying only on chrome.storage.onChanged.
async function handleMessage(msg, sender) {
  switch (msg && msg.type) {
    case 'start': {
      const intention = String(msg.intention || '').trim().replace(/\s+/g, ' ');
      const problem = IntentionSites.checkIntention(intention);
      if (problem) throw new Error(problem);
      return startTimer(msg.durationMin, {
        intention,
        durationMin: clampMinutes(msg.durationMin)
      });
    }
    case 'extend':
      return startTimer(msg.minutes);
    case 'complete':
      return stopTimer('done');
    case 'cancel':
      return stopTimer('idle');
    case 'openOptions':
      await chrome.runtime.openOptionsPage();
      return null;
    case 'gate':
      if (sender && sender.tab && sender.tab.id != null && sender.frameId === 0) {
        await setTabGated(sender.tab.id, Boolean(msg.gated));
      }
      return null;
    case 'gateState': {
      const tabId = sender && sender.tab && sender.tab.id;
      const { gatedTabs = {} } = await chrome.storage.local.get('gatedTabs');
      return { gated: Boolean(tabId != null && gatedTabs[tabId]) };
    }
    case 'closeTab':
      if (sender && sender.tab && sender.tab.id != null) await chrome.tabs.remove(sender.tab.id);
      return null;
    default:
      throw new Error(`Unknown message type: ${msg && msg.type}`);
  }
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  handleMessage(msg, sender).then(
    (state) => sendResponse({ ok: true, state }),
    (err) => sendResponse({ ok: false, error: String((err && err.message) || err) })
  );
  return true; // keep the channel open for the async response
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME) triggerCheckin();
});

chrome.notifications.onButtonClicked.addListener((id, buttonIndex) => {
  if (id !== NOTIFICATION_ID) return;
  if (buttonIndex === 0) stopTimer('done');
  else startTimer(5);
});

chrome.notifications.onClicked.addListener((id) => {
  if (id === NOTIFICATION_ID) chrome.notifications.clear(id);
});

// ---------- Lock screen: silence the tab while it is locked ----------
// The page pauses its own <video>/<audio>; muting the tab also catches Web
// Audio, detached Audio() objects and anything the page restarts. Frames
// (e.g. embedded YouTube players) are told to pause their media too.
// Kept in local storage (not session) so an extension update can't forget
// which tabs it muted; tab ids are reset at browser startup, so is this.

let gateQueue = Promise.resolve();
function setTabGated(tabId, gated) {
  // Serialise per-worker so quick lock/unlock flips can't interleave.
  gateQueue = gateQueue.then(() => applyGate(tabId, gated)).catch(() => {});
  return gateQueue;
}

async function applyGate(tabId, gated) {
  const { gatedTabs = {}, mutedByUs = {} } = await chrome.storage.local.get(['gatedTabs', 'mutedByUs']);
  // Every page load reports its state; skip the write when nothing changes.
  if (!gated && !gatedTabs[tabId] && !mutedByUs[tabId]) return;
  if (gated) {
    gatedTabs[tabId] = true;
    try {
      const tab = await chrome.tabs.get(tabId);
      if (!(tab.mutedInfo && tab.mutedInfo.muted)) {
        await chrome.tabs.update(tabId, { muted: true });
        mutedByUs[tabId] = true;
      }
    } catch (e) {
      // Tab closed meanwhile.
    }
  } else {
    delete gatedTabs[tabId];
    if (mutedByUs[tabId]) {
      delete mutedByUs[tabId];
      await chrome.tabs.update(tabId, { muted: false }).catch(() => {});
    }
  }
  await chrome.storage.local.set({ gatedTabs, mutedByUs });
  // Every frame in the tab gets this; the top frame ignores it.
  chrome.tabs.sendMessage(tabId, { type: 'media', gated }).catch(() => {});
}

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const { gatedTabs = {}, mutedByUs = {} } = await chrome.storage.local.get(['gatedTabs', 'mutedByUs']);
  if (!(tabId in gatedTabs) && !(tabId in mutedByUs)) return;
  delete gatedTabs[tabId];
  delete mutedByUs[tabId];
  await chrome.storage.local.set({ gatedTabs, mutedByUs });
});

// Toolbar button shows/hides the panel in the current tab (the panel decides
// whether that also applies to other tabs). Pages the content script can't run
// on (chrome://, the Web Store) fall back to the global on/off switch.
chrome.action.onClicked.addListener(async (tab) => {
  try {
    if (tab && tab.id != null) {
      const res = await chrome.tabs.sendMessage(tab.id, { type: 'toggle' });
      if (res && res.ok) return;
    }
  } catch (e) {
    // No panel in this tab; fall through.
  }
  const { panelVisible = true } = await chrome.storage.local.get('panelVisible');
  await chrome.storage.local.set({ panelVisible: !panelVisible, minimized: false });
});

// If the browser was closed or asleep while a timer was running, reconcile.
async function reconcile() {
  const { status, endTime } = await chrome.storage.local.get(['status', 'endTime']);
  if (status !== 'running') return;
  if (!endTime || endTime <= Date.now()) {
    await triggerCheckin();
    return;
  }
  const existing = await chrome.alarms.get(ALARM_NAME);
  if (!existing) await chrome.alarms.create(ALARM_NAME, { when: endTime });
}

// Fill in settings that don't exist yet (first install, or an update from a
// version without the watched-site list).
async function ensureSettings() {
  const stored = await chrome.storage.local.get(['watchedSites', 'showOnAllSites', 'gateMode', 'allowedSites']);
  const update = {};
  if (!Array.isArray(stored.watchedSites)) update.watchedSites = [...IntentionSites.DEFAULT_SITES];
  if (!Array.isArray(stored.allowedSites)) update.allowedSites = [];
  if (typeof stored.showOnAllSites !== 'boolean') update.showOnAllSites = true;
  if (!['all', 'watched', 'off'].includes(stored.gateMode)) update.gateMode = 'all';
  if (Object.keys(update).length) await chrome.storage.local.set(update);
}

// Content scripts declared in the manifest only reach pages loaded after
// install. Inject into tabs that were already open (or whose panel was
// orphaned by an update) so the panel shows up without a manual reload.
async function injectIntoOpenTabs() {
  const tabs = await chrome.tabs.query({});
  await Promise.all(
    tabs.map((tab) =>
      tab.id == null || tab.discarded
        ? null
        : chrome.scripting
            .executeScript({ target: { tabId: tab.id, allFrames: true }, files: ['sites.js', 'content.js'] })
            .catch(() => {}) // chrome:// pages, the Web Store, error pages, etc.
    )
  );
}

chrome.runtime.onInstalled.addListener(async () => {
  await ensureSettings();
  await reconcile();
  await injectIntoOpenTabs();
});
chrome.runtime.onStartup.addListener(async () => {
  await chrome.storage.local.set({ gatedTabs: {}, mutedByUs: {} });
  await reconcile();
});
// The worker also wakes for alarms and messages; a cheap check each time keeps
// the timer honest if an alarm was lost (e.g. the machine slept through it).
reconcile();
