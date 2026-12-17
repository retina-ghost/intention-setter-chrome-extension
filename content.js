// Intention Gate - floating panel and lock screen injected into each page.
// The UI lives in a Shadow DOM so page styles cannot break it (and vice versa).
// State is shared across all tabs through chrome.storage.local.

(() => {
  function contextAlive() {
    try {
      return Boolean(chrome.runtime && chrome.runtime.id);
    } catch (e) {
      return false;
    }
  }

  // ---------- Sub-frames: only keep embedded media paused while locked ----------
  // (e.g. a YouTube player embedded in another site). The top frame decides
  // whether the tab is locked; the worker relays that to every frame.
  if (window.top !== window) {
    try {
      if (window.__intentionFrameGuard) window.__intentionFrameGuard.stop();
    } catch (e) {
      // Old copy from a dead context.
    }
    let gated = false;
    let known = false; // have we heard the tab's lock state yet?
    let asking = false;
    let alive = true;
    let timer = null;
    const pauseAll = () => {
      if (!alive || !gated) return;
      if (!contextAlive()) {
        stop();
        return;
      }
      document.querySelectorAll('video, audio').forEach((m) => {
        if (!m.paused) m.pause();
      });
    };
    // Only ask the worker when something actually plays, so pages full of
    // ad iframes don't wake it once per frame.
    const askState = () => {
      if (known || asking || !contextAlive()) return;
      asking = true;
      try {
        chrome.runtime.sendMessage({ type: 'gateState' }, (res) => {
          asking = false;
          if (chrome.runtime.lastError) return;
          if (res && res.ok && res.state && !known) setGated(res.state.gated);
        });
      } catch (e) {
        asking = false;
      }
    };
    const onPlay = (e) => {
      if (!alive) return;
      if (!known) {
        askState();
        return;
      }
      if (!gated) return;
      const target = e.composedPath()[0];
      if (target && typeof target.pause === 'function') target.pause();
    };
    const setGated = (value) => {
      known = true;
      gated = Boolean(value);
      clearInterval(timer);
      timer = gated ? setInterval(pauseAll, 1000) : null;
      pauseAll();
    };
    const onMessage = (msg) => {
      if (alive && msg && msg.type === 'media') setGated(msg.gated);
    };
    function stop() {
      alive = false;
      clearInterval(timer);
      document.removeEventListener('play', onPlay, true);
      try {
        chrome.runtime.onMessage.removeListener(onMessage);
      } catch (e) {
        // Context already gone.
      }
    }
    document.addEventListener('play', onPlay, true);
    chrome.runtime.onMessage.addListener(onMessage);
    window.__intentionFrameGuard = { stop };
    // Media that autoplayed before this script ran.
    if ([...document.querySelectorAll('video, audio')].some((m) => !m.paused)) askState();
    return;
  }

  // A previous copy of this script may already be here: either a live one (the
  // manifest injection and the install-time injection raced) or an orphan left
  // behind by an extension update, whose chrome.* APIs no longer work. Either
  // way, the newest copy takes over.
  try {
    if (window.__intentionSetter) window.__intentionSetter.teardown();
  } catch (e) {
    // The old instance belongs to a dead context; its DOM is removed below.
  }
  document.querySelectorAll('intention-setter-root').forEach((node) => node.remove());

  const { DEFAULT_SITES, normalizeSite, matchSite, checkIntention } = self.IntentionSites;

  const DEFAULTS = {
    panelVisible: true,
    minimized: false,
    position: null, // { left, top } in px, or null for default bottom-right
    intention: '',
    durationMin: 25,
    status: 'idle', // 'idle' | 'running' | 'checkin' | 'done'
    endTime: null,
    todos: [], // [{ id, text, done }]
    watchedSites: DEFAULT_SITES,
    showOnAllSites: true, // false = only pop up on watched sites (and for check-ins)
    gateMode: 'all', // lock pages without a running intention: 'all' | 'watched' | 'off'
    allowedSites: [] // never locked in 'all' mode
  };

  // How long to wait for the background service worker before telling the user.
  const RESPONSE_TIMEOUT_MS = 5000;
  const SERVICE_DOWN_MSG =
    'Timer service is not running. Open chrome://extensions, reload Intention Gate, then refresh this page.';
  const WATCHDOG_MS = 2000;
  // The lock screen's Start button waits this long, so the intention is a
  // decision rather than a reflex.
  const PAUSE_MS = 3000;

  let state = { ...DEFAULTS };
  let loaded = false;
  let tickTimer = null;
  let watchdog = null;
  let observer = null;
  let pending = false;
  let torndown = false;
  let gateSince = 0; // when the lock screen was last put in front of the user
  let pauseTimer = null;
  let mediaTimer = null;
  let reportedGate = null; // last lock state sent to the worker

  // Per-page (not shared) overrides. They reset on every page load, which is
  // what makes the panel pop up again each time a watched site is opened.
  const local = {
    hidden: false, // user closed the panel in this tab
    shown: false, // user opened the panel in this tab via the toolbar
    minimized: null, // null = follow the shared setting
    nudgeDismissed: false // "is this part of your intention?" answered
  };

  // ---------- Storage / messaging helpers ----------

  function save(partial) {
    if (!contextAlive()) return;
    Object.assign(state, partial);
    chrome.storage.local.set(partial);
  }

  function friendlyError(message) {
    const text = String(message || 'Unknown error');
    if (/Receiving end does not exist|Could not establish connection|message port closed/i.test(text)) {
      return SERVICE_DOWN_MSG;
    }
    return text;
  }

  // Sends a command to the background worker. On success the returned state is
  // applied and rendered right away; on any failure a visible error is shown.
  function send(message, { onSuccess, onFailure } = {}) {
    if (!contextAlive()) {
      showError('Extension was updated - please reload this page.');
      if (onFailure) onFailure();
      return;
    }
    if (pending) return;

    let settled = false;
    let timeoutId = null;
    const finish = (error, res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeoutId);
      setPending(false);
      if (error) {
        showError(friendlyError(error));
        if (onFailure) onFailure();
        return;
      }
      showError('');
      if (res && res.state) {
        Object.assign(state, res.state);
        render();
      }
      if (onSuccess) onSuccess();
    };

    setPending(true);
    timeoutId = setTimeout(() => finish(SERVICE_DOWN_MSG), RESPONSE_TIMEOUT_MS);
    try {
      chrome.runtime.sendMessage(message, (res) => {
        const err = chrome.runtime.lastError;
        if (err) finish(err.message);
        else if (!res) finish(SERVICE_DOWN_MSG);
        else if (!res.ok) finish(res.error);
        else finish(null, res);
      });
    } catch (e) {
      finish((e && e.message) || e);
    }
  }

  // Fire-and-forget command that doesn't touch the timer buttons.
  function sendSimple(message) {
    if (!contextAlive()) return;
    try {
      chrome.runtime.sendMessage(message, () => void chrome.runtime.lastError);
    } catch (e) {
      // Context went away; nothing useful to do.
    }
  }

  // ---------- DOM ----------

  // A custom element (not a <div>) so site rules that target divs - e.g. hiding
  // empty divs on YouTube/GitHub - never match the panel host. It is mounted on
  // <html> rather than <body> so apps that re-render or replace <body> can't
  // take it with them.
  const host = document.createElement('intention-setter-root');
  host.id = 'intention-setter-root';
  host.style.cssText = 'all: initial;';
  const shadow = host.attachShadow({ mode: 'open' });

  shadow.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
      .wrap.gated {
        position: fixed; inset: 0; display: flex; align-items: center; justify-content: center;
        background: rgba(31, 41, 55, .55);
        backdrop-filter: grayscale(1) blur(4px); -webkit-backdrop-filter: grayscale(1) blur(4px);
      }
      .gated .footer { display: none; }
      .gated .todo-list span { cursor: pointer; }
      .gated .todo-list span:hover { color: #4f46e5; }
      .lock-note { font-size: 12px; color: #6b7280; }
      .panel {
        width: 280px; background: #ffffff; color: #1f2937; border-radius: 12px;
        box-shadow: 0 10px 30px rgba(0,0,0,.25); font-size: 13px; line-height: 1.4;
        overflow: hidden; border: 1px solid #e5e7eb;
      }
      .gated .panel { width: 360px; }
      .panel.attention { animation: attention 1.2s ease-out 2; }
      @keyframes attention {
        0% { box-shadow: 0 0 0 0 rgba(79,70,229,.7), 0 10px 30px rgba(0,0,0,.25); }
        100% { box-shadow: 0 0 0 14px rgba(79,70,229,0), 0 10px 30px rgba(0,0,0,.25); }
      }
      .header {
        display: flex; align-items: center; gap: 6px; padding: 8px 10px;
        background: #4f46e5; color: #fff; cursor: move; user-select: none;
      }
      .gated .header { cursor: default; }
      .header .title { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
      .header button {
        background: transparent; border: 0; color: #fff; font-size: 16px; cursor: pointer;
        width: 22px; height: 22px; line-height: 1; border-radius: 4px; padding: 0;
      }
      .header button:hover { background: rgba(255,255,255,.2); }
      .body { padding: 10px; display: flex; flex-direction: column; gap: 10px; max-height: 70vh; overflow-y: auto; }
      .minimized .body { display: none; }
      .section-label { font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: #6b7280; font-weight: 600; }
      .row { display: flex; gap: 6px; align-items: center; }
      input[type="text"], input[type="number"] {
        flex: 1; min-width: 0; padding: 6px 8px; border: 1px solid #d1d5db; border-radius: 6px;
        font-size: 13px; color: #111827; background: #fff;
      }
      input[type="number"] { flex: 0 0 64px; }
      button.btn {
        padding: 6px 10px; border-radius: 6px; border: 1px solid #4f46e5; background: #4f46e5;
        color: #fff; font-size: 12px; cursor: pointer; white-space: nowrap;
      }
      button.btn.secondary { background: #fff; color: #4f46e5; }
      button.btn:hover { filter: brightness(1.08); }
      button.btn:disabled { opacity: .6; cursor: progress; }
      .intention-text { font-weight: 600; font-size: 14px; word-break: break-word; }
      .countdown { font-size: 28px; font-variant-numeric: tabular-nums; font-weight: 700; text-align: center; }
      .checkin { background: #fef3c7; border: 1px solid #f59e0b; border-radius: 8px; padding: 8px; }
      .done-msg { background: #dcfce7; border: 1px solid #22c55e; border-radius: 8px; padding: 8px; }
      .site-prompt, .nudge {
        background: #eef2ff; border: 1px solid #c7d2fe; border-radius: 8px; padding: 8px; color: #312e81;
      }
      .nudge .row { margin-top: 6px; }
      .error {
        color: #b91c1c; font-size: 12px; background: #fef2f2; border: 1px solid #fecaca;
        border-radius: 6px; padding: 6px 8px;
      }
      .error:empty { display: none; }
      ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
      li { display: flex; align-items: center; gap: 6px; }
      li span { flex: 1; word-break: break-word; }
      li.done span { text-decoration: line-through; color: #9ca3af; }
      li button { background: none; border: 0; color: #9ca3af; cursor: pointer; font-size: 14px; }
      li button:hover { color: #b91c1c; }
      .muted { color: #6b7280; font-size: 12px; }
      .link { background: none; border: 0; color: #4f46e5; cursor: pointer; font-size: 12px; padding: 0; text-align: left; }
      .link:hover { text-decoration: underline; }
      .footer { display: flex; justify-content: space-between; gap: 8px; border-top: 1px solid #f3f4f6; padding-top: 8px; }
      [hidden] { display: none !important; }
    </style>
    <div class="wrap">
      <div class="panel" part="panel">
        <div class="header">
          <span class="title">Intention Gate</span>
          <button class="min-btn" title="Minimize">&#8211;</button>
          <button class="close-btn" title="Hide (reopen from the toolbar icon)">&times;</button>
        </div>
        <div class="body">
          <div class="view-setup">
            <div class="done-msg" hidden></div>
            <div class="site-prompt" hidden></div>
            <div class="section-label setup-label">Set your intention</div>
            <div class="row" style="margin-top:6px">
              <input type="text" class="intention-input" maxlength="200" placeholder="What do you intend to do?" />
            </div>
            <div class="row" style="margin-top:6px">
              <input type="number" class="minutes-input" min="1" max="600" step="1" />
              <span class="muted">minutes</span>
              <span style="flex:1"></span>
              <button class="btn start-btn">Start</button>
            </div>
            <div class="lock-note" style="margin-top:6px" hidden></div>
          </div>

          <div class="view-running" hidden>
            <div class="nudge" hidden>
              <div class="nudge-text"></div>
              <div class="row">
                <button class="btn nudge-yes">Yes, continue</button>
                <button class="btn secondary nudge-close">Close tab</button>
              </div>
            </div>
            <div class="section-label">Current intention</div>
            <div class="intention-text running-intention"></div>
            <div class="countdown">00:00</div>
            <div class="row">
              <button class="btn complete-btn">Done early</button>
              <button class="btn secondary cancel-btn">Cancel</button>
            </div>
          </div>

          <div class="view-checkin checkin" hidden>
            <div><strong>Time's up!</strong> Did you complete your intention?</div>
            <div class="intention-text checkin-intention" style="margin:6px 0"></div>
            <div class="row" style="flex-wrap:wrap">
              <button class="btn yes-btn">Yes!</button>
              <button class="btn secondary extend-5">+5 min</button>
              <button class="btn secondary extend-15">+15 min</button>
              <button class="btn secondary end-btn">No, end</button>
            </div>
          </div>

          <div class="error" role="alert"></div>

          <div class="todos">
            <div class="section-label">To-do list</div>
            <div class="row" style="margin:6px 0">
              <input type="text" class="todo-input" maxlength="200" placeholder="Add a task" />
              <button class="btn add-todo">Add</button>
            </div>
            <ul class="todo-list"></ul>
            <div class="muted empty-todos">No tasks yet.</div>
            <button class="link clear-done" hidden>Clear completed</button>
          </div>

          <div class="footer">
            <button class="link watch-toggle"></button>
            <button class="link settings-link">Settings</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const $ = (sel) => shadow.querySelector(sel);
  const el = {
    wrap: $('.wrap'),
    panel: $('.panel'),
    header: $('.header'),
    title: $('.title'),
    minBtn: $('.min-btn'),
    closeBtn: $('.close-btn'),
    viewSetup: $('.view-setup'),
    viewRunning: $('.view-running'),
    viewCheckin: $('.view-checkin'),
    doneMsg: $('.done-msg'),
    sitePrompt: $('.site-prompt'),
    setupLabel: $('.setup-label'),
    intentionInput: $('.intention-input'),
    minutesInput: $('.minutes-input'),
    startBtn: $('.start-btn'),
    lockNote: $('.lock-note'),
    nudge: $('.nudge'),
    nudgeText: $('.nudge-text'),
    nudgeYes: $('.nudge-yes'),
    nudgeClose: $('.nudge-close'),
    runningIntention: $('.running-intention'),
    countdown: $('.countdown'),
    completeBtn: $('.complete-btn'),
    cancelBtn: $('.cancel-btn'),
    checkinIntention: $('.checkin-intention'),
    yesBtn: $('.yes-btn'),
    extend5: $('.extend-5'),
    extend15: $('.extend-15'),
    endBtn: $('.end-btn'),
    error: $('.error'),
    todoInput: $('.todo-input'),
    addTodo: $('.add-todo'),
    todoList: $('.todo-list'),
    emptyTodos: $('.empty-todos'),
    clearDone: $('.clear-done'),
    watchToggle: $('.watch-toggle'),
    settingsLink: $('.settings-link')
  };

  const timerButtons = [
    el.startBtn,
    el.completeBtn,
    el.cancelBtn,
    el.yesBtn,
    el.extend5,
    el.extend15,
    el.endBtn
  ];

  // Stop keystrokes inside the panel from triggering page shortcuts (e.g. YouTube, Gmail).
  ['keydown', 'keyup', 'keypress'].forEach((type) =>
    shadow.addEventListener(type, (e) => e.stopPropagation())
  );

  // ---------- Derived state ----------

  function watchedEntry() {
    return matchSite(location.hostname, state.watchedSites);
  }

  function siteLabel() {
    return location.hostname.replace(/^www\./, '');
  }

  // Does the lock screen apply to this site at all?
  function lockApplies() {
    if (state.gateMode === 'off') return false;
    if (state.gateMode === 'watched') return Boolean(watchedEntry());
    return !matchSite(location.hostname, state.allowedSites);
  }

  // Locked whenever no intention is running: before one is set, after it is
  // finished or cancelled, and at check-in until you extend or answer.
  function isGated() {
    return Boolean(loaded && lockApplies() && state.status !== 'running');
  }

  function isVisibleHere() {
    if (isGated()) return true; // can't be dismissed; set an intention or change settings
    if (local.hidden) return false;
    if (local.shown) return true;
    if (state.status === 'checkin') return true;
    if (watchedEntry()) return true;
    return Boolean(state.showOnAllSites && state.panelVisible);
  }

  function showNudge() {
    return Boolean(watchedEntry() && state.status === 'running' && !local.nudgeDismissed);
  }

  function isMinimized() {
    if (isGated() || showNudge() || state.status === 'checkin') return false;
    if (local.minimized !== null) return local.minimized;
    return Boolean(state.minimized);
  }

  // ---------- Rendering ----------

  function formatRemaining(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const h = Math.floor(total / 3600);
    const m = Math.floor((total % 3600) / 60);
    const s = total % 60;
    const pad = (n) => String(n).padStart(2, '0');
    return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
  }

  function showError(message) {
    el.error.textContent = message || '';
  }

  function setPending(value) {
    pending = value;
    timerButtons.forEach((btn) => {
      btn.disabled = value;
    });
    el.startBtn.textContent = value ? 'Starting…' : 'Start';
    if (!value) updateStartPause();
  }

  // On the lock screen, hold the Start button for a few seconds.
  function updateStartPause() {
    clearTimeout(pauseTimer);
    pauseTimer = null;
    if (pending) return;
    const left = isGated() ? gateSince + PAUSE_MS - Date.now() : 0;
    if (left > 0) {
      el.startBtn.disabled = true;
      el.startBtn.textContent = `Start (${Math.ceil(left / 1000)})`;
      pauseTimer = setTimeout(updateStartPause, Math.min(left, 250));
    } else {
      el.startBtn.disabled = false;
      el.startBtn.textContent = 'Start';
    }
  }

  function updateCountdown() {
    if (state.status !== 'running' || !state.endTime) return;
    const text = formatRemaining(state.endTime - Date.now());
    el.countdown.textContent = text;
    if (isMinimized()) el.title.textContent = `${text} - ${state.intention}`;
  }

  function setHostStyle(prop, value) {
    host.style.setProperty(prop, value, 'important');
  }

  function layoutHost(visible, gated) {
    // Always set explicit, !important values: clearing them lets page
    // stylesheets decide, and some sites (YouTube, GitHub) then hide the panel.
    setHostStyle('display', visible ? 'block' : 'none');
    setHostStyle('position', 'fixed');
    setHostStyle('z-index', '2147483647');
    if (gated) {
      ['left', 'top', 'right', 'bottom'].forEach((p) => setHostStyle(p, '0'));
    } else if (state.position) {
      const { left, top } = clampToViewport(state.position.left, state.position.top);
      setHostStyle('left', `${left}px`);
      setHostStyle('top', `${top}px`);
      setHostStyle('right', 'auto');
      setHostStyle('bottom', 'auto');
    } else {
      setHostStyle('left', 'auto');
      setHostStyle('top', 'auto');
      setHostStyle('right', '16px');
      setHostStyle('bottom', '16px');
    }
  }

  let wasVisible = false;

  function render() {
    if (torndown || !loaded) return;
    const visible = isVisibleHere();
    const gated = visible && isGated();
    const minimized = isMinimized();
    const watched = watchedEntry();
    const { status } = state;

    el.wrap.classList.toggle('gated', gated);
    layoutHost(visible, gated);
    applyLock(gated);

    // Draw the eye when the panel pops up on its own on a watched site.
    if (visible && !wasVisible && watched) {
      el.panel.classList.remove('attention');
      void el.panel.offsetWidth; // restart the animation
      el.panel.classList.add('attention');
    }
    wasVisible = visible;

    el.panel.classList.toggle('minimized', minimized);
    el.minBtn.hidden = gated;
    el.closeBtn.hidden = gated;
    el.minBtn.innerHTML = minimized ? '&#9634;' : '&#8211;';
    el.minBtn.title = minimized ? 'Expand' : 'Minimize';

    el.viewSetup.hidden = !(status === 'idle' || status === 'done');
    el.viewRunning.hidden = status !== 'running';
    el.viewCheckin.hidden = status !== 'checkin';

    el.doneMsg.hidden = status !== 'done';
    if (status === 'done') el.doneMsg.textContent = `✅ Completed: ${state.intention}`;

    el.sitePrompt.hidden = !(watched || gated);
    el.setupLabel.hidden = Boolean(watched || gated);
    if (gated) {
      el.sitePrompt.textContent = watched
        ? `You opened ${siteLabel()}. It stays locked until you say what you're actually here to do.`
        : "This page is locked until you say what you're actually doing right now.";
    } else if (watched) {
      el.sitePrompt.textContent = `You opened ${siteLabel()}. What's your intention for this visit?`;
    }
    el.lockNote.hidden = !gated;
    el.lockNote.textContent = state.todos.length
      ? 'Be concrete. Tip: click a task below to use it.'
      : 'Be concrete, e.g. "Reply to Sam\'s email" or "Watch lecture 4".';

    el.nudge.hidden = !showNudge();
    if (showNudge()) {
      el.nudgeText.textContent = `You're on ${siteLabel()}. Is this part of your intention?`;
    }

    el.runningIntention.textContent = state.intention;
    el.checkinIntention.textContent = state.intention;

    // Only fill inputs when the user isn't typing in them.
    if (shadow.activeElement !== el.minutesInput) el.minutesInput.value = state.durationMin;

    if (minimized) {
      el.title.textContent =
        status === 'running'
          ? `${formatRemaining(state.endTime - Date.now())} - ${state.intention}`
          : 'Intention Gate';
    } else {
      el.title.textContent = 'Intention Gate';
    }

    el.watchToggle.textContent = watched ? `Stop watching ${watched}` : `Watch ${siteLabel()}`;
    el.watchToggle.hidden = !normalizeSite(location.hostname);

    clearInterval(tickTimer);
    tickTimer = null;
    if (status === 'running' && visible && !document.hidden) {
      updateCountdown();
      tickTimer = setInterval(updateCountdown, 1000);
    }

    renderTodos();
    updateStartPause();
  }

  function renderTodos() {
    const todos = Array.isArray(state.todos) ? state.todos : [];
    el.todoList.replaceChildren(
      ...todos.map((todo) => {
        const li = document.createElement('li');
        li.className = todo.done ? 'done' : '';

        const box = document.createElement('input');
        box.type = 'checkbox';
        box.checked = Boolean(todo.done);
        box.addEventListener('change', () => toggleTodo(todo.id));

        const text = document.createElement('span');
        text.textContent = todo.text;
        text.title = 'Use as intention';
        text.addEventListener('click', () => {
          if (el.viewSetup.hidden || todo.done) return;
          el.intentionInput.value = todo.text;
          el.intentionInput.focus();
        });

        const del = document.createElement('button');
        del.textContent = '×';
        del.title = 'Delete task';
        del.addEventListener('click', () => deleteTodo(todo.id));

        li.append(box, text, del);
        return li;
      })
    );
    el.emptyTodos.hidden = todos.length > 0;
    el.clearDone.hidden = !todos.some((t) => t.done);
  }

  // ---------- Actions ----------

  function startIntention() {
    if (pending) return;
    const intention = el.intentionInput.value.trim().replace(/\s+/g, ' ');
    const durationMin = Number(el.minutesInput.value);
    const problem = checkIntention(intention);
    if (problem) {
      showError(problem);
      el.intentionInput.focus();
      return;
    }
    if (el.startBtn.disabled) return; // still in the lock screen's pause
    if (!Number.isFinite(durationMin) || durationMin < 1 || durationMin > 600) {
      showError('Minutes must be between 1 and 600.');
      el.minutesInput.focus();
      return;
    }
    // Keep the text until the timer has actually started, so nothing is lost on failure.
    send(
      { type: 'start', intention, durationMin },
      {
        onSuccess: () => {
          el.intentionInput.value = '';
          local.nudgeDismissed = true; // the intention was set right here
          render();
        }
      }
    );
  }

  function addTodo() {
    const text = el.todoInput.value.trim();
    if (!text) return;
    const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
    save({ todos: [...state.todos, { id, text, done: false }] });
    el.todoInput.value = '';
    renderTodos();
  }

  function toggleTodo(id) {
    save({ todos: state.todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) });
    renderTodos();
  }

  function deleteTodo(id) {
    save({ todos: state.todos.filter((t) => t.id !== id) });
    renderTodos();
  }

  function hideHere() {
    local.hidden = true;
    local.shown = false;
    // On ordinary sites closing the panel hides it everywhere, as before.
    // On watched sites it only hides it for this visit.
    if (!watchedEntry()) save({ panelVisible: false });
    render();
  }

  function showHere() {
    local.hidden = false;
    local.shown = true;
    local.minimized = false;
    save({ panelVisible: true });
    render();
  }

  function toggleWatch() {
    const entry = watchedEntry();
    const list = Array.isArray(state.watchedSites) ? state.watchedSites : [];
    if (entry) {
      save({ watchedSites: list.filter((s) => s !== entry) });
    } else {
      const site = normalizeSite(location.hostname);
      if (site) save({ watchedSites: [...list, site] });
    }
    render();
  }

  el.startBtn.addEventListener('click', startIntention);
  el.intentionInput.addEventListener('keydown', (e) => e.key === 'Enter' && startIntention());
  el.minutesInput.addEventListener('keydown', (e) => e.key === 'Enter' && startIntention());
  el.completeBtn.addEventListener('click', () => send({ type: 'complete' }));
  el.cancelBtn.addEventListener('click', () => send({ type: 'cancel' }));
  el.yesBtn.addEventListener('click', () => send({ type: 'complete' }));
  el.extend5.addEventListener('click', () => send({ type: 'extend', minutes: 5 }));
  el.extend15.addEventListener('click', () => send({ type: 'extend', minutes: 15 }));
  el.endBtn.addEventListener('click', () => send({ type: 'cancel' }));
  el.nudgeYes.addEventListener('click', () => {
    local.nudgeDismissed = true;
    render();
  });
  el.nudgeClose.addEventListener('click', () => sendSimple({ type: 'closeTab' }));
  el.addTodo.addEventListener('click', addTodo);
  el.todoInput.addEventListener('keydown', (e) => e.key === 'Enter' && addTodo());
  el.clearDone.addEventListener('click', () => {
    save({ todos: state.todos.filter((t) => !t.done) });
    renderTodos();
  });
  el.minBtn.addEventListener('click', () => {
    const next = !isMinimized();
    local.minimized = null;
    save({ minimized: next });
    render();
  });
  el.closeBtn.addEventListener('click', hideHere);
  el.watchToggle.addEventListener('click', toggleWatch);
  el.settingsLink.addEventListener('click', () => sendSimple({ type: 'openOptions' }));

  // ---------- Dragging ----------

  function clampToViewport(left, top) {
    const rect = host.getBoundingClientRect();
    const w = rect.width && rect.width < window.innerWidth ? rect.width : 280;
    const h = rect.height && rect.height < window.innerHeight ? rect.height : 40;
    const maxLeft = Math.max(0, window.innerWidth - w);
    const maxTop = Math.max(0, window.innerHeight - h);
    return {
      left: Math.min(Math.max(0, left), maxLeft),
      top: Math.min(Math.max(0, top), maxTop)
    };
  }

  let drag = null;
  el.header.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || e.target.closest('button') || isGated()) return;
    const rect = host.getBoundingClientRect();
    drag = { dx: e.clientX - rect.left, dy: e.clientY - rect.top };
    el.header.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  el.header.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const { left, top } = clampToViewport(e.clientX - drag.dx, e.clientY - drag.dy);
    setHostStyle('left', `${left}px`);
    setHostStyle('top', `${top}px`);
    setHostStyle('right', 'auto');
    setHostStyle('bottom', 'auto');
  });
  el.header.addEventListener('pointerup', (e) => {
    if (!drag) return;
    drag = null;
    el.header.releasePointerCapture(e.pointerId);
    const rect = host.getBoundingClientRect();
    save({ position: { left: Math.round(rect.left), top: Math.round(rect.top) } });
  });

  // ---------- Lock screen ----------

  function pauseMedia() {
    document.querySelectorAll('video, audio').forEach((m) => {
      try {
        if (!m.paused) m.pause();
      } catch (e) {
        // Ignore elements that refuse to pause.
      }
    });
  }

  function focusLock() {
    if (document.hidden || !isGated()) return;
    const target = state.status === 'checkin' ? el.yesBtn : el.intentionInput;
    if (shadow.activeElement !== target) target.focus({ preventScroll: true });
  }

  // Runs on every render; only acts when the lock turns on or off.
  function applyLock(gated) {
    if (gated) {
      if (!mediaTimer) {
        gateSince = Date.now();
        pauseMedia();
        mediaTimer = setInterval(pauseMedia, 1000);
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        setTimeout(focusLock, 0);
      }
    } else if (mediaTimer) {
      clearInterval(mediaTimer);
      mediaTimer = null;
    }
    if (reportedGate !== gated) {
      reportedGate = gated;
      sendSimple({ type: 'gate', gated }); // the worker mutes/unmutes the tab
    }
  }

  // Media started while locked (autoplay, a script, the next video) is paused.
  function onMediaPlay(e) {
    if (!isGated()) return;
    const target = e.composedPath()[0];
    if (target && typeof target.pause === 'function') target.pause();
  }

  const fromPanel = (e) => e.composedPath().includes(host);

  // Keep keyboard shortcuts (space to play, j/k to scroll...) away from the page.
  function onPageKey(e) {
    if (!isGated() || fromPanel(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.type === 'keydown') focusLock();
  }

  function onPageFocus(e) {
    // Deferred so a page that fights back for focus cannot recurse.
    if (isGated() && !fromPanel(e)) setTimeout(focusLock, 0);
  }

  // The overlay is fixed, so wheel/touch scrolling would reach the page.
  function onOverlayScroll(e) {
    if (!isGated()) return;
    if (e.composedPath().includes(el.panel)) return; // the panel itself may scroll
    e.preventDefault();
  }

  // Clicking the grey area must not pull focus out of the intention box.
  function onOverlayPointer(e) {
    if (!isGated() || e.composedPath().includes(el.panel)) return;
    e.preventDefault();
    focusLock();
  }

  const KEY_EVENTS = ['keydown', 'keyup', 'keypress'];

  function addLockListeners() {
    document.addEventListener('play', onMediaPlay, true);
    KEY_EVENTS.forEach((t) => window.addEventListener(t, onPageKey, true));
    window.addEventListener('focusin', onPageFocus, true);
    el.wrap.addEventListener('wheel', onOverlayScroll, { passive: false });
    el.wrap.addEventListener('touchmove', onOverlayScroll, { passive: false });
    el.wrap.addEventListener('mousedown', onOverlayPointer);
  }

  function removeLockListeners() {
    document.removeEventListener('play', onMediaPlay, true);
    KEY_EVENTS.forEach((t) => window.removeEventListener(t, onPageKey, true));
    window.removeEventListener('focusin', onPageFocus, true);
  }

  // ---------- Staying mounted ----------

  // Re-attach the panel if the page removes it (SPA re-renders, document.open,
  // scripts that "clean up" unknown nodes). If another instance's panel is in
  // the page, that newer instance has taken over and this one bows out.
  function ensureMounted() {
    if (torndown) return;
    if (!contextAlive()) {
      teardown(); // extension was updated/disabled; don't leave a dead panel
      return;
    }
    if (host.isConnected) return;
    if (document.querySelector('intention-setter-root')) {
      teardown();
      return;
    }
    const root = document.documentElement;
    if (!root) return;
    root.appendChild(host);
    observe();
    render();
  }

  function observe() {
    if (observer) observer.disconnect();
    observer = new MutationObserver(() => {
      if (!host.isConnected) ensureMounted();
    });
    observer.observe(document.documentElement, { childList: true });
  }

  // Background tabs get no timers and may miss storage events while frozen or
  // in the back/forward cache, so resync whenever the tab is shown again.
  function refresh() {
    if (torndown) return;
    if (!contextAlive()) {
      teardown();
      return;
    }
    ensureMounted();
    chrome.storage.local.get(DEFAULTS, (stored) => {
      if (torndown || chrome.runtime.lastError) return;
      state = { ...DEFAULTS, ...stored };
      loaded = true;
      render();
    });
  }

  function onVisibility() {
    if (document.hidden) {
      clearInterval(tickTimer);
      tickTimer = null;
    } else {
      gateSince = Date.now(); // restart the lock screen's pause when you look at it
      refresh();
    }
  }

  function onPageShow(e) {
    if (e.persisted) refresh();
  }

  function onResize() {
    if (state.position) render();
  }

  function onStorageChanged(changes, area) {
    if (area !== 'local' || torndown) return;
    if (!Object.keys(changes).some((key) => key in DEFAULTS)) return;
    const prevStatus = state.status;
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in DEFAULTS) state[key] = newValue === undefined ? DEFAULTS[key] : newValue;
    }
    if (state.status === 'checkin' && prevStatus !== 'checkin') {
      local.hidden = false; // time's up: always ask, even in tabs where it was closed
    }
    if (state.status === 'running' && prevStatus !== 'running') {
      local.nudgeDismissed = false; // new intention: ask again on watched sites
    }
    render();
  }

  function onMessage(msg, _sender, sendResponse) {
    if (torndown || !msg || msg.type !== 'toggle') return;
    if (isVisibleHere() && !isGated()) hideHere();
    else showHere();
    sendResponse({ ok: true });
  }

  function teardown() {
    if (torndown) return;
    torndown = true;
    clearInterval(tickTimer);
    clearInterval(watchdog);
    clearInterval(mediaTimer);
    clearTimeout(pauseTimer);
    if (observer) observer.disconnect();
    removeLockListeners();
    host.remove();
    document.removeEventListener('visibilitychange', onVisibility);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('resize', onResize);
    try {
      chrome.storage.onChanged.removeListener(onStorageChanged);
      chrome.runtime.onMessage.removeListener(onMessage);
    } catch (e) {
      // Context already invalidated.
    }
    if (window.__intentionSetter && window.__intentionSetter.teardown === teardown) {
      delete window.__intentionSetter;
    }
  }

  window.__intentionSetter = { teardown };

  // ---------- Init & sync across tabs ----------

  chrome.storage.onChanged.addListener(onStorageChanged);
  chrome.runtime.onMessage.addListener(onMessage);
  document.addEventListener('visibilitychange', onVisibility);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('resize', onResize);
  addLockListeners();

  chrome.storage.local.get(DEFAULTS, (stored) => {
    if (torndown) return;
    state = { ...DEFAULTS, ...stored };
    loaded = true;
    // Arriving on a watched site without a running intention: open the panel
    // fully and put the cursor in the intention box.
    const arriving = watchedEntry() && state.status !== 'running';
    if (arriving) local.minimized = false;
    ensureMounted();
    render();
    if (arriving && !document.hidden) {
      setTimeout(() => el.intentionInput.focus({ preventScroll: true }), 0);
    }
    watchdog = setInterval(ensureMounted, WATCHDOG_MS);
  });
})();
