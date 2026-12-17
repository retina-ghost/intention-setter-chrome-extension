// Silent local HTTPS test server. Every hostname is mapped here by the test
// browser (--host-resolver-rules), so no real site is ever loaded. It serves
// the same static page for every host; "/media" pages play a generated silent
// WAV and embed a cross-origin iframe ("/frame") that does the same.
//
// Run as a child process: it reports { port } to its parent once listening.
const https = require('https');
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const OUT = path.join(__dirname, '.output');
const KEY = path.join(OUT, 'key.pem');
const CERT = path.join(OUT, 'cert.pem');

// Throwaway self-signed certificate (the browser runs with
// --ignore-certificate-errors). Needs openssl on PATH; Git for Windows has it.
function ensureCert() {
  if (fs.existsSync(KEY) && fs.existsSync(CERT)) return;
  fs.mkdirSync(OUT, { recursive: true });
  try {
    execFileSync(
      'openssl',
      ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', KEY, '-out', CERT, '-days', '30', '-subj', '/CN=intention-gate-test'],
      { stdio: 'ignore', env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*' } }
    );
  } catch (e) {
    throw new Error('Could not create a test certificate: install openssl (e.g. Git for Windows) and retry.');
  }
}

const silentAudio = `
<script>
function silentWavUrl() {
  const rate = 8000, n = rate; // 1 second of silence
  const buf = new ArrayBuffer(44 + n);
  const v = new DataView(buf);
  const w = (o, s) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  w(0, 'RIFF'); v.setUint32(4, 36 + n, true); w(8, 'WAVE'); w(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  w(36, 'data'); v.setUint32(40, n, true);
  for (let i = 0; i < n; i++) v.setUint8(44 + i, 128);
  return URL.createObjectURL(new Blob([buf], { type: 'audio/wav' }));
}
const a = document.createElement('audio');
a.id = 'player'; a.loop = true; a.src = silentWavUrl();
document.body.appendChild(a);
a.play().catch(() => {});
window.tryPlay = () => a.play().then(() => 'played', (e) => 'rejected ' + e.name);
</script>`;

const page = (host, urlPath) => {
  const media = urlPath.startsWith('/media') || urlPath.startsWith('/frame');
  const iframe = urlPath.startsWith('/media')
    ? '<iframe id="embed" src="https://embed.videohost.test/frame" width="300" height="80"></iframe>'
    : '';
  return `<!doctype html><html><head><title>${host}</title></head><body>
<h1>${host}${urlPath}</h1><p>Static test page. Silent.</p>
<nav><a href="/feed">Feed</a> <a href="/profile/123">Profile</a></nav>
<input id="page-search" placeholder="page search">
${iframe}
<main id="app">${'<p>filler</p>'.repeat(80)}</main>
${media ? silentAudio : ''}
<script>
window.keysSeen = 0;
document.addEventListener('keydown', () => window.keysSeen++);
// Minimal SPA: links use pushState and re-render <body>, like many social sites.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[href^="/"]');
  if (!a) return;
  e.preventDefault();
  history.pushState({}, '', a.getAttribute('href'));
  document.body.innerHTML = '<h1>' + location.hostname + location.pathname + '</h1><main>' + '<p>rerendered</p>'.repeat(30) + '</main>';
});
</script></body></html>`;
};

ensureCert();
const server = https.createServer({ key: fs.readFileSync(KEY), cert: fs.readFileSync(CERT) }, (req, res) => {
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(page(String(req.headers.host).split(':')[0], req.url));
});
server.listen(Number(process.env.PORT) || 0, '127.0.0.1', () => {
  const { port } = server.address();
  if (process.send) process.send({ port });
  else console.log(`listening on https://127.0.0.1:${port}`);
});
