import { randomBytes } from "node:crypto";
import type { FindingsViewState, ViewFile, ViewFinding } from "./findings-model";

type RenderOptions = {
	cspSource: string;
	uiFontUri?: string;
	codeFontUri?: string;
	nonce?: string;
};

const escapeHtml = (value: string) =>
	value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char] ?? char);

const renderFinding = (finding: ViewFinding) => {
	const verified = finding.verified ? " · verified" : "";
	return `
		<div class="finding" data-tone="${finding.tone}">
			<button type="button" class="pin" data-toggle="${escapeHtml(finding.id)}" aria-expanded="false">
				<span class="dot" aria-hidden="true"></span>
				<span class="pin-title">${escapeHtml(finding.title)}</span>
				<small>L${finding.line}</small>
			</button>
			<div class="detail" data-detail="${escapeHtml(finding.id)}" hidden>
				<p class="by"><span class="model-tag">Model</span><span>${escapeHtml(finding.reviewers)} · ${escapeHtml(finding.model)}${verified}</span></p>
				<p class="desc">${escapeHtml(finding.explanation)}</p>
				<p class="rec">${escapeHtml(finding.recommendation)}</p>
				<div class="detail-foot">
					<span class="meta">Frozen snapshot · line ${finding.line} (${escapeHtml(finding.side)})</span>
					<button type="button" class="btn btn-primary" data-open="${escapeHtml(finding.id)}">Open frozen source</button>
				</div>
			</div>
		</div>`;
};

const renderFile = (file: ViewFile) => {
	const cells = file.cells.map((cell) => `<i data-c="${cell}"></i>`).join("");
	const body = file.findings.length > 0 ? `<div class="pins">${file.findings.map(renderFinding).join("")}</div>` : `<p class="quiet">No findings</p>`;
	return `
		<section class="card" aria-label="${escapeHtml(file.path)}">
			<div class="card-head">
				<span class="route-num">${file.order}</span>
				<span class="path" title="${escapeHtml(file.path)}"><span class="dir">${escapeHtml(file.dir)}</span><b>${escapeHtml(file.name)}</b></span>
				<span class="delta"><span class="add">+${file.added}</span> <span class="del">−${file.removed}</span></span>
			</div>
			<div class="print" aria-hidden="true">${cells}</div>
			${body}
		</section>`;
};

const renderBody = (state: FindingsViewState) => {
	if (state.busy) {
		return `<section class="empty" role="status" aria-live="polite"><p class="empty-title">Running Hunkyard…</p><p class="empty-desc">Waiting for the installed CLI. Nothing is edited or published.</p></section>`;
	}
	if (!state.session) {
		return `
			<section class="empty">
				<p class="empty-title">No review loaded</p>
				<p class="empty-desc">Run a staged review or open local review history. Hunkyard always asks before sending code.</p>
				<div class="empty-actions">
					<button type="button" class="btn btn-primary" data-action="review">Review staged</button>
					<button type="button" class="btn" data-action="history">Open history</button>
				</div>
			</section>`;
	}
	const { session } = state;
	const local = session.privacy === "local-only";
	const findingWord = session.totalFindings === 1 ? "1 finding" : `${session.totalFindings} findings`;
	const files = session.files.length > 0 ? session.files.map(renderFile).join("") : `<p class="quiet">No changed files in snapshot.</p>`;
	return `
		<header class="status">
			<div class="status-row">
				<span class="priv" data-local="${local}">${local ? "Local-only" : "Cloud allowed"} · ${escapeHtml(session.provider)}</span>
				<span class="meta">${escapeHtml(session.model)}</span>
			</div>
			<div class="status-row">
				<span class="summary">${escapeHtml(session.scope)} · ${findingWord}</span>
				<div class="actions">
					<button type="button" class="btn btn-primary" data-action="review">Review</button>
					<button type="button" class="btn" data-action="history">History</button>
					<button type="button" class="btn" data-action="clear">Clear</button>
				</div>
			</div>
		</header>
		<main class="list">${files}</main>`;
};

const fontCss = (uiFontUri?: string, codeFontUri?: string) => {
	const ui = uiFontUri
		? `@font-face{font-family:"Hanken Grotesk Variable";font-style:normal;font-weight:100 900;src:url("${uiFontUri}") format("woff2-variations");}`
		: "";
	const code = codeFontUri
		? `@font-face{font-family:"Red Hat Mono Variable";font-style:normal;font-weight:300 700;src:url("${codeFontUri}") format("woff2-variations");}`
		: "";
	return `${ui}${code}`;
};

export const renderFindingsHtml = (state: FindingsViewState, options: RenderOptions) => {
	const nonce = options.nonce ?? randomBytes(16).toString("base64");
	const csp = `default-src 'none'; style-src ${options.cspSource} 'nonce-${nonce}'; font-src ${options.cspSource}; script-src 'nonce-${nonce}'; img-src 'none'; connect-src 'none';`;
	return `<!doctype html>
<html lang="en">
<head>
	<meta charset="UTF-8" />
	<meta name="viewport" content="width=device-width, initial-scale=1" />
	<meta http-equiv="Content-Security-Policy" content="${csp}" />
	<title>Hunkyard Findings</title>
	<style nonce="${nonce}">
		${fontCss(options.uiFontUri, options.codeFontUri)}
		:root {
			--font-ui: "Hanken Grotesk Variable", var(--vscode-font-family, system-ui, sans-serif);
			--font-code: "Red Hat Mono Variable", var(--vscode-editor-font-family, ui-monospace, monospace);
			--surface: var(--vscode-sideBar-background, #1e1e1e);
			--card: var(--vscode-editor-background, #252526);
			--sunk: var(--vscode-input-background, rgba(127, 127, 127, 0.1));
			--hover: var(--vscode-list-hoverBackground, rgba(127, 127, 127, 0.12));
			--line: var(--vscode-panel-border, rgba(127, 127, 127, 0.22));
			--ink: var(--vscode-foreground, #d4d4d4);
			--ink-2: var(--vscode-descriptionForeground, #9e9e9e);
			--focus: var(--vscode-focusBorder, currentColor);
			--btn-bg: var(--vscode-button-background, var(--ink));
			--btn-fg: var(--vscode-button-foreground, var(--surface));
			--btn-sec-bg: var(--vscode-button-secondaryBackground, var(--sunk));
			--btn-sec-fg: var(--vscode-button-secondaryForeground, var(--ink));
			--high: oklch(0.7 0.17 27);
			--high-strong: oklch(0.77 0.14 27);
			--medium: oklch(0.8 0.12 75);
			--low: oklch(0.73 0.05 240);
			--add: oklch(0.76 0.13 155);
			--del: oklch(0.72 0.14 24);
			--private: oklch(0.77 0.1 172);
		}
		body.vscode-light {
			--high: oklch(0.57 0.19 27);
			--high-strong: oklch(0.5 0.19 27);
			--medium: oklch(0.66 0.13 68);
			--low: oklch(0.58 0.05 240);
			--add: oklch(0.52 0.13 155);
			--del: oklch(0.52 0.17 24);
			--private: oklch(0.48 0.1 172);
		}
		*, *::before, *::after { box-sizing: border-box; margin: 0; }
		body {
			background: var(--surface);
			color: var(--ink);
			font: 13px / 1.45 var(--font-ui);
			-webkit-font-smoothing: antialiased;
			padding: 10px;
			display: grid;
			gap: 10px;
		}
		button { font: inherit; color: inherit; background: none; border: 0; padding: 0; cursor: pointer; }
		button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; border-radius: 6px; }
		[hidden] { display: none; }
		.status { display: grid; gap: 8px; padding-bottom: 10px; border-bottom: 1px solid var(--line); }
		.status-row { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
		.priv { font-size: 12px; font-weight: 600; color: var(--high-strong); }
		.priv[data-local="true"] { color: var(--private); }
		.summary { font-size: 12px; color: var(--ink-2); }
		.meta { font-family: var(--font-code); font-size: 11px; color: var(--ink-2); font-variant-ligatures: none; }
		.actions, .empty-actions { display: flex; gap: 6px; flex-wrap: wrap; }
		.btn {
			height: 26px;
			padding: 0 9px;
			border-radius: 6px;
			font-size: 12px;
			font-weight: 500;
			background: var(--btn-sec-bg);
			color: var(--btn-sec-fg);
			box-shadow: inset 0 0 0 1px var(--line);
		}
		.btn-primary { background: var(--btn-bg); color: var(--btn-fg); box-shadow: none; font-weight: 600; }
		.list { display: grid; gap: 8px; }
		.card {
			border-radius: 10px;
			background: var(--card);
			box-shadow: inset 0 0 0 1px var(--line);
			padding: 9px 10px;
			display: grid;
			gap: 7px;
		}
		.card-head { display: flex; align-items: center; gap: 7px; min-width: 0; }
		.route-num {
			flex: none;
			display: grid;
			place-items: center;
			width: 19px;
			height: 19px;
			border-radius: 5px;
			font-size: 11px;
			font-weight: 600;
			font-variant-numeric: tabular-nums;
			background: var(--sunk);
			box-shadow: inset 0 0 0 1px var(--line);
		}
		.path { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--font-code); font-size: 12px; font-variant-ligatures: none; }
		.dir { color: var(--ink-2); }
		.delta { flex: none; white-space: nowrap; font-family: var(--font-code); font-size: 11px; font-variant-numeric: tabular-nums; }
		.add { color: var(--add); }
		.del { color: var(--del); }
		.print { display: flex; gap: 1px; height: 10px; align-items: stretch; }
		.print i { flex: 1; max-width: 7px; border-radius: 1px; background: var(--line); }
		.print i[data-c="a"] { background: color-mix(in oklch, var(--add) 60%, transparent); }
		.print i[data-c="d"] { background: color-mix(in oklch, var(--del) 60%, transparent); }
		.print i[data-c="h"] { background: var(--high); transform: scaleY(1.25); }
		.print i[data-c="m"] { background: var(--medium); transform: scaleY(1.25); }
		.print i[data-c="l"] { background: var(--low); transform: scaleY(1.25); }
		.pins { display: grid; gap: 4px; }
		.pin {
			display: grid;
			grid-template-columns: 9px minmax(0, 1fr) auto;
			align-items: center;
			gap: 7px;
			width: 100%;
			padding: 4px 6px;
			border-radius: 6px;
			text-align: left;
			font-weight: 500;
		}
		.pin:hover { background: var(--hover); }
		.dot { width: 8px; height: 8px; border-radius: 999px; background: var(--low); }
		.finding[data-tone="high"] .dot { background: var(--high); }
		.finding[data-tone="medium"] .dot { background: var(--medium); }
		.pin-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
		.pin small { font-family: var(--font-code); font-size: 11px; color: var(--ink-2); }
		.detail {
			margin-top: 4px;
			padding: 8px 9px;
			border-radius: 8px;
			background: var(--sunk);
			display: grid;
			gap: 6px;
			font-size: 12px;
		}
		.by { display: flex; align-items: center; gap: 6px; font-size: 11.5px; color: var(--ink-2); flex-wrap: wrap; }
		.model-tag {
			padding: 1px 5px;
			border-radius: 4px;
			font-size: 10px;
			font-weight: 700;
			letter-spacing: 0.05em;
			text-transform: uppercase;
			box-shadow: inset 0 0 0 1px var(--line);
		}
		.desc { color: var(--ink-2); }
		.rec { font-weight: 500; }
		.detail-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; padding-top: 2px; }
		.quiet { font-size: 12px; color: var(--ink-2); }
		.empty {
			border-radius: 10px;
			background: var(--card);
			box-shadow: inset 0 0 0 1px var(--line);
			padding: 14px;
			display: grid;
			gap: 8px;
		}
		.empty-title { font-size: 14px; font-weight: 600; }
		.empty-desc { font-size: 12.5px; color: var(--ink-2); }
		@media (forced-colors: active) {
			.card, .empty, .btn { border: 1px solid CanvasText; }
		}
	</style>
</head>
<body>
	${renderBody(state)}
	<script nonce="${nonce}">
		const vscode = acquireVsCodeApi();
		document.addEventListener("click", (event) => {
			const target = event.target instanceof Element ? event.target.closest("[data-action],[data-toggle],[data-open]") : null;
			if (!target) return;
			const action = target.getAttribute("data-action");
			if (action) return vscode.postMessage({ type: action });
			const openId = target.getAttribute("data-open");
			if (openId) return vscode.postMessage({ type: "openFinding", id: openId });
			const toggleId = target.getAttribute("data-toggle");
			if (!toggleId) return;
			const detail = document.querySelector('[data-detail="' + CSS.escape(toggleId) + '"]');
			if (!detail) return;
			const open = detail.hasAttribute("hidden");
			detail.toggleAttribute("hidden", !open);
			target.setAttribute("aria-expanded", String(open));
		});
	</script>
</body>
</html>`;
};
