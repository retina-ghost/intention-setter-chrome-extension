// Intention Gate - options page: lock mode, always-allowed and watched sites.
const { DEFAULT_SITES, normalizeSite } = self.IntentionSites;

// One editable site list bound to a chrome.storage.local key.
function siteListEditor(section, key) {
  const form = section.querySelector('form');
  const input = form.querySelector('input');
  const list = section.querySelector('ul');
  const empty = section.querySelector('.empty');
  const msg = section.querySelector('.msg');
  const count = section.querySelector('.count');
  let sites = [];

  function say(text, kind = 'ok') {
    msg.textContent = text;
    msg.className = `msg ${kind}`;
  }

  function render() {
    list.replaceChildren(
      ...sites.map((site) => {
        const li = document.createElement('li');
        const name = document.createElement('span');
        name.textContent = site;
        const del = document.createElement('button');
        del.type = 'button';
        del.textContent = '×';
        del.title = `Remove ${site}`;
        del.setAttribute('aria-label', `Remove ${site}`);
        del.addEventListener('click', () => remove(site));
        li.append(name, del);
        return li;
      })
    );
    empty.hidden = sites.length > 0;
    if (count) count.textContent = `${sites.length} site${sites.length === 1 ? '' : 's'}`;
  }

  function save(next) {
    sites = next;
    render();
    return chrome.storage.local.set({ [key]: next });
  }

  async function add(raw) {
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
    if (added.length) await save(next);
    if (invalid.length) say(`Not a valid site: ${invalid.join(', ')}`, 'error');
    else if (added.length) say(`Added ${added.join(', ')}.`);
    else say('Already on the list.');
    if (!invalid.length) input.value = '';
  }

  async function remove(site) {
    await save(sites.filter((s) => s !== site));
    say(`Removed ${site}.`);
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    add(input.value);
  });

  return {
    get sites() {
      return sites;
    },
    set(next) {
      sites = Array.isArray(next) ? next : [];
      render();
    },
    save,
    say
  };
}

const allowed = siteListEditor(document.getElementById('allowed-section'), 'allowedSites');
const watched = siteListEditor(document.getElementById('watched-section'), 'watchedSites');
const showAll = document.getElementById('show-all');
const modeInputs = [...document.querySelectorAll('input[name="gate-mode"]')];

function showMode(mode) {
  modeInputs.forEach((input) => {
    input.checked = input.value === mode;
  });
  // The allow list only matters when every site is locked.
  document.getElementById('allowed-section').classList.toggle('dim', mode !== 'all');
}

modeInputs.forEach((input) =>
  input.addEventListener('change', () => {
    if (!input.checked) return;
    showMode(input.value);
    chrome.storage.local.set({ gateMode: input.value });
  })
);

document.getElementById('restore').addEventListener('click', async () => {
  const missing = DEFAULT_SITES.filter((s) => !watched.sites.includes(s));
  await watched.save([...watched.sites, ...missing]);
  watched.say(missing.length ? `Restored ${missing.length} default site(s).` : 'All default sites are already on the list.');
});

showAll.addEventListener('change', () => {
  chrome.storage.local.set({ showOnAllSites: showAll.checked, panelVisible: true });
});

// Stay in sync with changes made from the panel ("Watch this site") or other tabs.
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.watchedSites) watched.set(changes.watchedSites.newValue);
  if (changes.allowedSites) allowed.set(changes.allowedSites.newValue);
  if (changes.showOnAllSites) showAll.checked = changes.showOnAllSites.newValue !== false;
  if (changes.gateMode) showMode(changes.gateMode.newValue || 'all');
});

chrome.storage.local.get(
  { watchedSites: DEFAULT_SITES, allowedSites: [], showOnAllSites: true, gateMode: 'all' },
  (stored) => {
    watched.set(stored.watchedSites);
    allowed.set(stored.allowedSites);
    showAll.checked = stored.showOnAllSites !== false;
    showMode(stored.gateMode);
  }
);
