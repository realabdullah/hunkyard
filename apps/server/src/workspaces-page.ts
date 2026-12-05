// The token arrives in the URL fragment and is kept for this tab only, like the workspace UI.
export const workspacesScript = `
const params = new URLSearchParams(location.hash.slice(1));
let token = params.get('token') || sessionStorage.getItem('hunkyard.hub') || '';
if (token) sessionStorage.setItem('hunkyard.hub', token);
history.replaceState(null, '', location.pathname);
const $ = (id) => document.getElementById(id);
const fail = (message) => { $('error').textContent = message; };
const call = async (path, body) => {
  const response = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: { authorization: 'Bearer ' + token, 'x-hunkyard-csrf': '1', ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.title || 'Request failed');
  return data;
};
const submit = async (input, folder) => {
  fail('');
  $('go').disabled = true;
  try {
    const result = await call('/api/hub/open', { input, ...(folder ? { folder } : {}) });
    if (result.needsFolder) {
      $('folder-note').textContent = 'No local clone of ' + result.repository + ' yet. Where is it on this machine?';
      $('folder-row').hidden = false;
      $('folder').focus();
    } else location.assign(result.url);
  } catch (error) { fail(error.message); }
  $('go').disabled = false;
};
$('form').addEventListener('submit', (event) => {
  event.preventDefault();
  void submit($('input').value.trim(), $('folder-row').hidden ? '' : $('folder').value.trim());
});
if (!token) fail('Open the link Hunkyard printed in your terminal, which carries the connection token.');
else call('/api/hub/recent').then((items) => {
  if (!items.length) return;
  $('recent-section').hidden = false;
  for (const item of items) {
    const li = document.createElement('li');
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = item.name;
    const path = document.createElement('span');
    path.textContent = item.root;
    button.append(path);
    button.addEventListener('click', () => { $('input').value = item.root; void submit(item.root, ''); });
    li.append(button);
    $('recent').append(li);
  }
}).catch((error) => fail(error.message));
`;

export const workspacesStyles = `
:root { color-scheme: light dark; --bg: #f6f5f2; --ink: #1c1c1a; --mute: #6b6a66; --line: #d9d7d1; --card: #fff; }
@media (prefers-color-scheme: dark) { :root { --bg: #151514; --ink: #ecebe7; --mute: #9a9993; --line: #2e2e2b; --card: #1d1d1b; } }
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; background: var(--bg); color: var(--ink); font: 15px/1.5 ui-sans-serif, system-ui, sans-serif; display: grid; place-items: center; padding: 24px 16px; }
main { width: min(560px, 100%); }
h1 { font: 600 28px/1.2 ui-serif, Georgia, serif; margin: 0 0 4px; letter-spacing: -0.01em; }
h2 { font-size: 12px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; color: var(--mute); margin: 32px 0 8px; }
.lede, #folder-note { color: var(--mute); margin: 0 0 20px; }
#folder-note { margin: 12px 0 8px; }
form { display: grid; gap: 8px; }
input { width: 100%; padding: 12px 14px; font: inherit; color: var(--ink); background: var(--card); border: 1px solid var(--line); border-radius: 8px; }
input:focus-visible, button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
#go { justify-self: start; margin-top: 4px; padding: 10px 18px; font: inherit; font-weight: 600; color: var(--bg); background: var(--ink); border: 0; border-radius: 8px; cursor: pointer; }
#go:disabled { opacity: 0.5; cursor: default; }
#error { color: #b3402a; min-height: 1.5em; margin: 12px 0 0; }
ul { list-style: none; margin: 0; padding: 0; border: 1px solid var(--line); border-radius: 8px; background: var(--card); overflow: hidden; }
li + li { border-top: 1px solid var(--line); }
li button { display: grid; width: 100%; text-align: left; padding: 10px 14px; font: inherit; color: var(--ink); background: none; border: 0; cursor: pointer; }
li button:hover { background: var(--bg); }
li span { color: var(--mute); font-size: 13px; overflow-wrap: anywhere; }
[hidden] { display: none !important; }
`;

export const workspacesHtml =
	'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hunkyard</title><link rel="stylesheet" href="/hub.css"></head><body><main><h1>Hunkyard</h1><p class="lede">Paste a pull request link, or a repository folder.</p><form id="form"><input id="input" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repo/pull/123" aria-label="Pull request link or folder"><div id="folder-row" hidden><p id="folder-note"></p><input id="folder" autocomplete="off" spellcheck="false" placeholder="/path/to/your/clone" aria-label="Local clone folder"></div><button type="submit" id="go">Open</button></form><p id="error" role="alert"></p><section id="recent-section" hidden><h2>Recent</h2><ul id="recent"></ul></section></main><script src="/hub.js"></script></body></html>';

export const workspacesPolicy =
	"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
