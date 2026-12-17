// Intention Gate - site and intention helpers shared by the service worker,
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

  // Phrases that describe browsing rather than a task.
  const VAGUE = [
    'nothing', 'idk', 'i dont know', 'dunno', 'whatever', 'bored', 'stuff', 'something',
    'random', 'random stuff', 'just looking', 'looking around', 'checking stuff',
    'chill', 'chilling', 'relax', 'relaxing', 'test', 'testing', 'asdf', 'none', 'na', 'n a'
  ];
  const BROWSING = /^(just )?(browse|browsing|scroll|scrolling|surf|surfing|look around|looking around|wander|wandering|kill time|killing time|waste time|wasting time)\b/;
  const KEY_RUNS = ['qwer', 'wert', 'erty', 'rtyu', 'tyui', 'yuio', 'uiop', 'asdf', 'sdfg', 'dfgh', 'fghj', 'ghjk', 'hjkl', 'zxcv', 'xcvb', 'cvbn', 'vbnm'];

  // "asdf", "sdfgh", "xkcdq": keyboard runs or vowel-less strings of letters.
  function looksMashed(word) {
    const w = word.toLowerCase();
    if (!/^\p{L}+$/u.test(w) || w.length < 3) return false;
    if (KEY_RUNS.some((run) => w.includes(run))) return true;
    return /^[a-z]+$/.test(w) && !/[aeiouy]/.test(w);
  }

  // Returns an error message if `text` isn't a concrete intention, else null.
  // Used by the lock screen (and the worker, as the final say) so the gate
  // can't be cleared with "asdf" or "browsing".
  function checkIntention(text) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    if (!t) return 'Please enter an intention.';
    const words = t.split(' ').filter((w) => /[\p{L}\p{N}]/u.test(w));
    if (t.length < 8 || words.length < 2) {
      return 'Be specific: what exactly will you do? Use at least two words.';
    }
    const lettersOnly = t.replace(/\s/g, '').toLowerCase();
    if (new Set(lettersOnly).size < 4) return "That doesn't look like a real task.";
    const plain = t.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, '').replace(/\s+/g, ' ').trim();
    if (VAGUE.includes(plain) || BROWSING.test(plain)) {
      return 'That sounds like browsing. Name the concrete thing you will do.';
    }
    const plainWords = plain.split(' ').filter(Boolean);
    const filler = plainWords.filter((w) => VAGUE.includes(w) || looksMashed(w));
    if (new Set(plainWords).size === 1 || filler.length * 2 >= plainWords.length) {
      return "That doesn't look like a real task.";
    }
    return null;
  }

  self.IntentionSites = { DEFAULT_SITES, normalizeSite, matchSite, checkIntention };
})();
