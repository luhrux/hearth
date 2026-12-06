// The few pages Hearth shows to a browser before it is signed in. Scripts are separate files,
// because the pages forbid inline scripts.

const STYLE = `
:root { color-scheme: light dark; --bg: #f6f4f1; --panel: #ffffff; --text: #1d1b19; --dim: #6b655e; --line: #e2ddd6; --accent: #c2541b; --bad: #b3261e; }
@media (prefers-color-scheme: dark) { :root { --bg: #1b1a19; --panel: #252321; --text: #ece8e3; --dim: #a29a91; --line: #3a3633; --accent: #e8763a; --bad: #f2867d; } }
* { box-sizing: border-box; }
html, body { margin: 0; min-height: 100%; background: var(--bg); color: var(--text); font: 16px/1.5 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
main { min-height: 100dvh; display: grid; place-items: center; padding: max(24px, env(safe-area-inset-top)) 20px max(24px, env(safe-area-inset-bottom)); }
.card { width: 100%; max-width: 380px; background: var(--panel); border: 1px solid var(--line); border-radius: 16px; padding: 28px 24px; }
.mark { width: 48px; height: 48px; border-radius: 12px; display: block; margin-bottom: 16px; }
h1 { font-size: 22px; margin: 0 0 6px; } p { margin: 0 0 20px; color: var(--dim); font-size: 15px; }
label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 6px; }
input { width: 100%; font: inherit; font-size: 17px; padding: 12px 14px; border-radius: 10px; border: 1px solid var(--line); background: var(--bg); color: var(--text); }
input:focus { outline: 2px solid var(--accent); outline-offset: 1px; }
button, .button { display: block; width: 100%; margin-top: 16px; min-height: 48px; font: inherit; font-weight: 600; border: 0; border-radius: 10px; background: var(--accent); color: #fff; cursor: pointer; text-align: center; line-height: 48px; text-decoration: none; }
button:disabled { opacity: .6; cursor: default; }
.error { color: var(--bad); font-size: 14px; min-height: 21px; margin: 10px 0 0; }
`;

export const LOGIN_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="theme-color" content="#1b1a19">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icon.png">
<title>Sign in to Hearth</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<form class="card" id="form">
<img class="mark" src="/icon.png" alt="">
<h1>Hearth</h1>
<p>Sign in with the password you set on your PC under Settings, Remote access.</p>
<label for="password">Password</label>
<input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
<button id="go" type="submit">Sign in</button>
<div class="error" id="error" role="alert" aria-live="polite"></div>
</form>
</main>
<script src="/login.js"></script>
</body>
</html>
`;

export const LOGIN_JS = `(() => {
  const form = document.getElementById('form'); const error = document.getElementById('error'); const go = document.getElementById('go');
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  fetch('/api/me', { credentials: 'same-origin' }).then((r) => { if (r.ok) location.replace('/'); }).catch(() => undefined);
  form.addEventListener('submit', async (e) => {
    e.preventDefault(); go.disabled = true; error.textContent = '';
    try {
      const r = await fetch('/api/login', { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-hearth': '1' }, body: JSON.stringify({ password: form.password.value }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { location.replace('/'); return; }
      error.textContent = j.error || 'Signing in did not work.';
    } catch { error.textContent = 'Hearth cannot be reached. Is your PC on, and Hearth open?'; }
    go.disabled = false; form.password.select();
  });
})();
`;

export const OFFLINE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<title>Hearth is not reachable</title>
<style>${STYLE}</style>
</head>
<body>
<main>
<div class="card">
<img class="mark" src="/icon.png" alt="">
<h1>Hearth is not reachable</h1>
<p>Your PC may be off or asleep, Hearth may be closed, or this device has no connection. Your conversations are safe on the PC.</p>
<a class="button" href="/">Try again</a>
</div>
</main>
</body>
</html>
`;

/** Keeps only a page for when the PC cannot be reached. Everything else always comes from the PC, so nothing private is stored on the phone. */
export const SERVICE_WORKER = `const CACHE = 'hearth-offline-1';
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/offline.html', '/icon.png']))); self.skipWaiting(); });
self.addEventListener('activate', (e) => { e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((n) => n !== CACHE).map((n) => caches.delete(n)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', (e) => {
  if (e.request.mode !== 'navigate') return;
  e.respondWith(fetch(e.request).catch(() => caches.match('/offline.html')));
});
`;

export const MANIFEST = JSON.stringify({
  name: 'Hearth', short_name: 'Hearth', description: 'Your local AI assistant, from your own PC.', start_url: '/', scope: '/', display: 'standalone',
  background_color: '#1b1a19', theme_color: '#1b1a19', icons: [{ src: '/icon.png', sizes: '256x256', type: 'image/png', purpose: 'any' }],
});

/** The page of the app as a browser gets it: with a viewport for phones and the manifest, and without the policy of the desktop window, which the server sends instead. */
export function webIndex(html: string): string {
  return html.replace(/<meta http-equiv="Content-Security-Policy"[^>]*>\s*/i, '').replace(/<head>/i, `<head>
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
    <meta name="theme-color" content="#1b1a19">
    <meta name="apple-mobile-web-app-capable" content="yes">
    <meta name="mobile-web-app-capable" content="yes">
    <link rel="manifest" href="/manifest.webmanifest">
    <link rel="apple-touch-icon" href="/icon.png">`);
}
