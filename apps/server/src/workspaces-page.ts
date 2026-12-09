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
:root {
	color-scheme: light dark;
	--canvas: light-dark(oklch(0.962 0.004 230), oklch(0.172 0.006 235));
	--dots: light-dark(oklch(0.85 0.006 230), oklch(0.29 0.008 235));
	--card: light-dark(oklch(0.997 0.001 230), oklch(0.215 0.007 235));
	--sunk: light-dark(oklch(0.972 0.003 230), oklch(0.192 0.006 235));
	--hover: light-dark(oklch(0.948 0.005 230), oklch(0.255 0.008 235));
	--line: light-dark(oklch(0.912 0.005 230), oklch(0.28 0.008 235));
	--line-control: light-dark(oklch(0.66 0.01 235), oklch(0.52 0.01 235));
	--ink: light-dark(oklch(0.21 0.012 240), oklch(0.95 0.004 235));
	--ink-2: light-dark(oklch(0.4 0.012 240), oklch(0.79 0.006 235));
	--ink-3: light-dark(oklch(0.52 0.01 240), oklch(0.67 0.008 235));
	--ink-hover: light-dark(oklch(0.31 0.012 240), oklch(0.86 0.005 235));
	--on-ink: light-dark(oklch(0.99 0.002 230), oklch(0.18 0.006 235));
	--high-strong: light-dark(oklch(0.5 0.19 27), oklch(0.77 0.14 27));
	--focus-ring: color-mix(in oklch, var(--ink) 16%, transparent);
	--edge: light-dark(oklch(0.25 0.02 240 / 0.07), oklch(1 0 0 / 0.07));
	--e2: 0 0 0 1px var(--edge), 0 2px 4px light-dark(oklch(0.25 0.02 240 / 0.05), oklch(0 0 0 / 0.3)), 0 20px 48px -16px light-dark(oklch(0.25 0.03 240 / 0.28), oklch(0 0 0 / 0.75));
	--duration-fast: 140ms;
	--ease-out: cubic-bezier(0.22, 1, 0.36, 1);
}
@media (prefers-contrast: more) {
	:root {
		--ink-2: light-dark(oklch(0.32 0.012 240), oklch(0.88 0.005 235));
		--ink-3: light-dark(oklch(0.42 0.012 240), oklch(0.8 0.006 235));
		--line: light-dark(oklch(0.8 0.008 235), oklch(0.42 0.01 235));
		--line-control: light-dark(oklch(0.45 0.012 240), oklch(0.72 0.008 235));
		--edge: light-dark(oklch(0.25 0.02 240 / 0.38), oklch(1 0 0 / 0.32));
	}
}
@media (prefers-reduced-motion: reduce) {
	:root { --duration-fast: 0ms; }
}
*, *::before, *::after { box-sizing: border-box; margin: 0; }
body {
	min-height: 100dvh;
	display: grid;
	place-items: center;
	padding: 16px;
	background-color: var(--canvas);
	background-image: radial-gradient(var(--dots) 1px, transparent 1.2px);
	background-size: 22px 22px;
	background-attachment: fixed;
	color: var(--ink);
	font: 14px/1.43 system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
	-webkit-font-smoothing: antialiased;
}
main {
	display: grid;
	width: min(520px, 100%);
	padding: 26px 28px 22px;
	border-radius: 18px;
	background: var(--card);
	box-shadow: var(--e2);
}
.mark { display: block; }
h1 { margin: 16px 0 8px; font-size: 20px; font-weight: 600; line-height: 1.15; letter-spacing: -0.012em; }
h2 { font-size: 13px; font-weight: 600; color: var(--ink-2); margin: 0 0 8px; }
.lede, #folder-note { font-size: 14px; line-height: 1.55; color: var(--ink-2); }
#folder-note { margin: 8px 0 6px; }
form { display: grid; gap: 12px; margin-top: 20px; }
input {
	width: 100%;
	height: 36px;
	padding: 0 12px;
	font: inherit;
	color: var(--ink);
	background: var(--sunk);
	border: 0;
	border-radius: 9px;
	box-shadow: inset 0 0 0 1px var(--line-control);
	transition: box-shadow var(--duration-fast) var(--ease-out);
}
input:focus-visible { outline: none; box-shadow: inset 0 0 0 1.5px var(--ink), 0 0 0 3px var(--focus-ring); }
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 2px; }
#go {
	justify-self: start;
	height: 34px;
	padding: 0 14px;
	font: inherit;
	font-weight: 600;
	color: var(--on-ink);
	background: var(--ink);
	border: 0;
	border-radius: 9px;
	cursor: pointer;
	transition: background-color var(--duration-fast) var(--ease-out);
}
#go:hover:not(:disabled) { background: var(--ink-hover); }
#go:disabled { opacity: 0.45; cursor: not-allowed; }
#error { font-size: 13px; color: var(--high-strong); min-height: 1.4em; margin-top: 12px; }
#error:empty { display: none; }
#recent-section { margin-top: 20px; padding-top: 16px; border-top: 1px solid var(--line); }
ul { list-style: none; padding: 0; display: grid; gap: 2px; margin: 0 -8px; }
li button {
	display: grid;
	gap: 2px;
	width: 100%;
	text-align: left;
	padding: 8px;
	border-radius: 7px;
	font: inherit;
	font-weight: 500;
	color: var(--ink);
	background: none;
	border: 0;
	cursor: pointer;
	transition: background-color var(--duration-fast) var(--ease-out);
}
li button:hover { background: var(--hover); }
li span { color: var(--ink-3); font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 12px; font-weight: 400; overflow-wrap: anywhere; }
#folder-row[hidden], #recent-section[hidden] { display: none; }
@media (width <= 560px) {
	main { padding: 20px 16px 16px; }
	#go { justify-self: stretch; }
}
@media (forced-colors: active) {
	body { background-image: none; }
	main, input, #go { border: 1px solid CanvasText; }
}
`;

export const workspacesHtml =
	'<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Hunkyard</title><link rel="stylesheet" href="/hub.css"></head><body><main><svg class="mark" width="24" height="24" viewBox="0 0 16 16" aria-hidden="true"><rect width="16" height="16" rx="5" fill="var(--ink)"/><circle cx="4.8" cy="4.8" r="2" fill="var(--on-ink)"/><circle cx="11.2" cy="11.2" r="2" fill="var(--on-ink)"/></svg><h1>Open a repository</h1><p class="lede">Paste a pull request link or a local repository folder.</p><form id="form"><input id="input" autocomplete="off" spellcheck="false" placeholder="https://github.com/owner/repo/pull/123" aria-label="Pull request link or folder"><div id="folder-row" hidden><p id="folder-note"></p><input id="folder" autocomplete="off" spellcheck="false" placeholder="/path/to/your/clone" aria-label="Local clone folder"></div><button type="submit" id="go">Open</button></form><p id="error" role="alert"></p><section id="recent-section" hidden><h2>Recent repositories</h2><ul id="recent"></ul></section></main><script src="/hub.js"></script></body></html>';

export const workspacesPolicy =
	"default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'";
