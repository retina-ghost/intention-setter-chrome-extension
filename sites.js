// Intention Setter - watched-site helpers shared by the service worker,
// the content script and the options page.

(() => {
  // Social media sites watched out of the box. Users can edit this list in
  // the options page; it is stored as `watchedSites` in chrome.storage.local.
  const DEFAULT_SITES = [
    'facebook.com',
    'instagram.com',
    'x.com',
    'twitter.com',
    'tiktok.com',
    'reddit.com',
    'youtube.com',
    'snapchat.com',
    'pinterest.com',
    'linkedin.com',
    'tumblr.com',
    'threads.net',
    'threads.com',
    'bsky.app',
    'twitch.tv',
    'discord.com'
  ];

  // Turns "https://www.Reddit.com/r/foo", "*.reddit.com" or "reddit.com" into
  // "reddit.com". Returns null for anything that isn't a usable hostname.
  function normalizeSite(input) {
    let text = String(input || '').trim().toLowerCase();
    if (!text) return null;
    text = text.replace(/^\*\./, '');
    if (!/^[a-z][a-z0-9+.-]*:\/\//.test(text)) text = `http://${text}`;
    let host;
    try {
      host = new URL(text).hostname;
    } catch (e) {
      return null;
    }
    host = host.replace(/^www\./, '').replace(/\.$/, '');
    if (!host || !(host.includes('.') || host === 'localhost')) return null;
    if (!/^[a-z0-9.-]+$/.test(host)) return null;
    return host;
  }

  // Returns the list entry that matches `hostname` (the site itself or any
  // subdomain of it), or null.
  function matchSite(hostname, list) {
    const host = String(hostname || '').toLowerCase().replace(/^www\./, '');
    if (!host || !Array.isArray(list)) return null;
    return list.find((site) => host === site || host.endsWith(`.${site}`)) || null;
  }

  self.IntentionSites = { DEFAULT_SITES, normalizeSite, matchSite };
})();
