// Intention Setter - options page: edit the watched-site list and behaviour.
const { DEFAULT_SITES, normalizeSite } = self.IntentionSites;

const ui = {
  form: document.getElementById('add-form'),
  input: document.getElementById('site-input'),
  list: document.getElementById('site-list'),
  empty: document.getElementById('empty'),
  msg: document.getElementById('msg'),
  count: document.getElementById('count'),
  restore: document.getElementById('restore'),
  showAll: document.getElementById('show-all'),
  gate: document.getElementById('gate')
};

let sites = [];

function say(text, kind = 'ok') {
  ui.msg.textContent = text;
  ui.msg.className = `msg ${kind}`;
}

function renderSites() {
  ui.list.replaceChildren(
    ...sites.map((site) => {
      const li = document.createElement('li');
      const name = document.createElement('span');
      name.textContent = site;
      const del = document.createElement('button');
      del.type = 'button';
      del.textContent = '×';
      del.title = `Remove ${site}`;
      del.setAttribute('aria-label', `Remove ${site}`);
      del.addEventListener('click', () => removeSite(site));
      li.append(name, del);
      return li;
    })
  );
  ui.empty.hidden = sites.length > 0;
  ui.count.textContent = `${sites.length} site${sites.length === 1 ? '' : 's'}`;
}

function saveSites(next) {
  sites = next;
  renderSites();
  return chrome.storage.local.set({ watchedSites: next });
}

async function addSites(raw) {
  // Accept several entries at once, separated by commas, spaces or new lines.
  const entries = raw.split(/[\s,]+/).filter(Boolean);
  if (!entries.length) return;
  const added = [];
  const invalid = [];
  const next = [...sites];
  for (const entry of entries) {
    const site = normalizeSite(entry);
    if (!site) invalid.push(entry);
    else if (!next.includes(site)) {
      next.push(site);
      added.push(site);
    }
  }
  if (added.length) await saveSites(next);
  if (invalid.length) say(`Not a valid site: ${invalid.join(', ')}`, 'error');
  else if (added.length) say(`Added ${added.join(', ')}.`);
  else say('Already on the list.');
  if (!invalid.length) ui.input.value = '';
}

async function removeSite(site) {
  await saveSites(sites.filter((s) => s !== site));
  say(`Removed ${site}.`);
}

ui.form.addEventListener('submit', (e) => {
  e.preventDefault();
  addSites(ui.input.value);
});

ui.restore.addEventListener('click', async () => {
  const missing = DEFAULT_SITES.filter((s) => !sites.includes(s));
  await saveSites([...sites, ...missing]);
  say(missing.length ? `Restored ${missing.length} default site(s).` : 'All default sites are already on the list.');
});

ui.showAll.addEventListener('change', () => {
  chrome.storage.local.set({ showOnAllSites: ui.showAll.checked, panelVisible: true });
});

ui.gate.addEventListener('change', () => {
  chrome.storage.local.set({ gateWatched: ui.gate.checked });
});

// Stay in sync with changes made from the panel ("Watch this site") or other tabs.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.watchedSites) {
    sites = Array.isArray(changes.watchedSites.newValue) ? changes.watchedSites.newValue : [];
    renderSites();
  }
  if (changes.showOnAllSites) ui.showAll.checked = changes.showOnAllSites.newValue !== false;
  if (changes.gateWatched) ui.gate.checked = Boolean(changes.gateWatched.newValue);
});

chrome.storage.local.get(
  { watchedSites: DEFAULT_SITES, showOnAllSites: true, gateWatched: false },
  (stored) => {
    sites = Array.isArray(stored.watchedSites) ? stored.watchedSites : [...DEFAULT_SITES];
    ui.showAll.checked = stored.showOnAllSites !== false;
    ui.gate.checked = Boolean(stored.gateWatched);
    renderSites();
  }
);
