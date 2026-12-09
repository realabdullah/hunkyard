import { $ } from "./dom";

type Severity = "high" | "medium" | "low";
type Reviewer = "correctness" | "security" | "frontend" | "architecture" | "testing";
type Finding = {
	id: string;
	file: string;
	dir: string;
	name: string;
	relation: string;
	added: number;
	removed: number;
	cells: string[];
	reviewer: Reviewer;
	agree: number;
	severity: Severity;
	title: string;
	explanation: string;
	line: number;
	code: { line: number; text: string; kind?: "add" | "del"; flagged?: boolean }[];
	rule: string;
	patch: string[];
	extraHunk?: string;
};

const scopes = [
	{ label: "staged changes", github: false },
	{ label: "branch feature/limits", github: false },
	{ label: "pull request #123", github: true },
] as const;

const presets = [
	{ label: "3 reviewers + verifier", reviewers: ["correctness", "security", "frontend"] as Reviewer[] },
	{ label: "5 reviewers + verifier", reviewers: ["correctness", "security", "frontend", "architecture", "testing"] as Reviewer[] },
	{ label: "1 reviewer (quick)", reviewers: ["correctness"] as Reviewer[] },
] as const;

const models = [
	{ label: "qwen3-coder · Ollama", short: "qwen3-coder", dest: "127.0.0.1:11434 · Ollama", local: true },
	{ label: "LM Studio · local", short: "LM Studio", dest: "127.0.0.1:1234 · LM Studio", local: true },
	{ label: "deepseek-chat · DeepSeek", short: "deepseek-chat", dest: "api.deepseek.com · DeepSeek", local: false },
] as const;

const findings: Finding[] = [
	{
		id: "f1",
		file: "src/middleware/limit.ts",
		dir: "src/middleware/",
		name: "limit.ts",
		relation: "called by app.ts",
		added: 12,
		removed: 3,
		cells: ["a", "h", "a", "d", "n", "a", "n", "a"],
		reviewer: "security",
		agree: 3,
		severity: "high",
		title: "Rate-limit key trusts X-Forwarded-For",
		explanation: "Clients can spoof X-Forwarded-For to bypass per-IP throttling unless trusted proxy hops are verified.",
		line: 42,
		code: [
			{ line: 41, text: "export const keyFor = (req: Request) =>" },
			{ line: 42, text: '  req.headers["x-forwarded-for"] ?? req.ip;', kind: "add", flagged: true },
			{ line: 43, text: "" },
		],
		rule: "AGENTS.md › Never trust client IP headers",
		patch: ['-  req.headers["x-forwarded-for"] ?? req.ip;', "+  req.ip; // trust proxy is set in app.ts"],
		extraHunk: "1 hunk outside this finding left out",
	},
	{
		id: "f2",
		file: "src/queue/worker.ts",
		dir: "src/queue/",
		name: "worker.ts",
		relation: "uses backoff.ts",
		added: 18,
		removed: 4,
		cells: ["a", "a", "m", "d", "n", "a", "a"],
		reviewer: "correctness",
		agree: 2,
		severity: "medium",
		title: "Retry loop never resets its attempt counter",
		explanation: "A later transient error inherits previous attempts and exhausts retries on the first failure.",
		line: 118,
		code: [
			{ line: 117, text: "if (ok) {" },
			{ line: 118, text: "  queue.ack(job);", kind: "add", flagged: true },
			{ line: 119, text: "}" },
		],
		rule: "Reviewer default › retries",
		patch: ["   queue.ack(job);", "+  attempts = 0;"],
	},
	{
		id: "f3",
		file: "web/Toolbar.tsx",
		dir: "web/",
		name: "Toolbar.tsx",
		relation: "standalone",
		added: 9,
		removed: 2,
		cells: ["a", "n", "l", "d", "n", "a"],
		reviewer: "frontend",
		agree: 2,
		severity: "low",
		title: "Icon-only button has no accessible name",
		explanation: "Screen readers announce this control only as 'button' without an aria-label.",
		line: 31,
		code: [
			{ line: 30, text: "<button onClick={onClose}>" },
			{ line: 31, text: '  <Icon name="close" />', kind: "add", flagged: true },
			{ line: 32, text: "</button>" },
		],
		rule: "CLAUDE.md › Every control is labelled",
		patch: ["-<button onClick={onClose}>", '+<button onClick={onClose} aria-label="Close">'],
	},
	{
		id: "f4",
		file: "src/orders/load.ts",
		dir: "src/orders/",
		name: "load.ts",
		relation: "called by checkout.ts",
		added: 24,
		removed: 6,
		cells: ["a", "a", "m", "a", "d", "a", "n"],
		reviewer: "architecture",
		agree: 4,
		severity: "medium",
		title: "Order loader queries inside a loop",
		explanation: "Issues one database query per order instead of batching by order IDs.",
		line: 27,
		code: [
			{ line: 26, text: "for (const order of orders)" },
			{ line: 27, text: "  order.items = await db.items(order.id);", kind: "add", flagged: true },
			{ line: 28, text: "" },
		],
		rule: "Reviewer default › performance",
		patch: ["-for (const order of orders)", "+const items = await db.itemsFor(orders.map((o) => o.id));"],
	},
	{
		id: "f5",
		file: "src/billing/refund.ts",
		dir: "src/billing/",
		name: "refund.ts",
		relation: "uses stripe.ts",
		added: 15,
		removed: 3,
		cells: ["a", "n", "l", "a", "d"],
		reviewer: "testing",
		agree: 3,
		severity: "low",
		title: "No test covers the partial-refund path",
		explanation: "The new branch below full-charge amount has no assertion in refund.test.ts.",
		line: 64,
		code: [
			{ line: 63, text: "if (amount < charge.total) {" },
			{ line: 64, text: "  return partialRefund(charge, amount);", kind: "add", flagged: true },
			{ line: 65, text: "}" },
		],
		rule: "packages/billing/AGENTS.md › Refunds need tests",
		patch: ['+it("refunds part of a charge", async () => { … });'],
	},
];

const escapeHtml = (text: string) => text.replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char] ?? char);

const ringDash = (agree: number, total: number) => {
	const circumference = 2 * Math.PI * 6.5;
	const share = Math.min(1, agree / Math.max(1, total));
	return `${(share * circumference).toFixed(1)} ${circumference.toFixed(1)}`;
};

const renderNodeHtml = (finding: Finding, order: number, selected: boolean, patched: boolean) => {
	const cells = finding.cells.map((cell) => `<i data-c="${cell}"></i>`).join("");
	return `
		<button type="button" role="option" class="atlas-node" data-id="${finding.id}" aria-selected="${selected}">
			<span class="atlas-node-head">
				<span class="route-num">${order}</span>
				<span class="atlas-path"><span class="atlas-dir">${escapeHtml(finding.dir)}</span><b>${escapeHtml(finding.name)}</b></span>
				<span class="atlas-delta"><span class="add-t">+${finding.added}</span> <span class="del-t">−${finding.removed}</span></span>
			</span>
			<span class="print" aria-hidden="true">${cells}</span>
			<span class="pin-row" data-tone="${finding.severity}" data-done="${patched}">
				<i aria-hidden="true"></i>
				<span class="pin-title">${escapeHtml(finding.title)}</span>
				<small>L${finding.line}</small>
			</span>
		</button>`;
};

const renderPatch = (finding: Finding, patched: boolean, includeExtra: boolean) => {
	$("#lens-patch").innerHTML = finding.patch
		.map((line) => {
			const kind = line.startsWith("+") ? " add" : line.startsWith("-") ? " del" : "";
			const sign = line.startsWith("+") ? "+" : line.startsWith("-") ? "−" : " ";
			return `<span class="code-line${kind}"><span class="ln">${sign}</span><code>${escapeHtml(line.slice(1))}</code></span>`;
		})
		.join("");

	const extraRow = $("#patch-extra-row");
	extraRow.hidden = !finding.extraHunk;
	if (finding.extraHunk) {
		$("#patch-extra-label").textContent = includeExtra ? "Extra hunk included in patch" : finding.extraHunk;
		$("#patch-extra-toggle").textContent = includeExtra ? "Leave out" : "Include";
	}
	const stateBadge = $("#patch-state");
	stateBadge.textContent = patched ? "Applied after approval" : "Awaiting your approval";
	stateBadge.className = `badge ${patched ? "badge-private" : "badge-neutral"}`;
	$<HTMLButtonElement>("#patch-approve").disabled = patched;
};

export const initDemo = (onLayout: () => void) => {
	const state = { scope: 0, preset: 0, model: 0, selected: "f1", patched: new Set<string>(), includeExtra: false };
	const current = () => ({
		scope: scopes[state.scope] ?? scopes[0],
		preset: presets[state.preset] ?? presets[0],
		model: models[state.model] ?? models[0],
	});
	const visible = () => findings.filter((finding) => current().preset.reviewers.includes(finding.reviewer));

	const renderStart = () => {
		const { scope, preset, model } = current();
		$('[data-token="scope"]').textContent = scope.label;
		$('[data-token="preset"]').textContent = preset.label;
		$('[data-token="model"]').textContent = model.label;
		const destinations: { dest: string; local: boolean }[] = [{ dest: model.dest, local: model.local }];
		if (scope.github) destinations.push({ dest: "api.github.com · GitHub", local: false });
		const blocked = destinations.some((item) => !item.local);
		$("#route-dest").textContent = destinations.map((item) => item.dest).join(" + ");
		const badge = $("#route-badge");
		badge.textContent = blocked ? "Needs consent for this repository" : "Local-only";
		badge.className = `badge ${blocked ? "badge-high" : "badge-private"}`;
		const run = $("#run");
		run.setAttribute("aria-disabled", String(blocked));
		run.textContent = blocked ? "Blocked in local-only mode" : "Start review";
	};

	const renderLens = () => {
		const finding = findings.find((item) => item.id === state.selected) ?? visible()[0];
		if (!finding) return;
		const { preset, model } = current();
		const total = preset.reviewers.length;
		const agreed = Math.min(finding.agree, total);
		const patched = state.patched.has(finding.id);

		$("#lens-path").innerHTML = `<span class="atlas-dir">${escapeHtml(finding.dir)}</span>${escapeHtml(finding.name)}`;
		$("#lens-rel").textContent = finding.relation;
		$("#lens-code").innerHTML = finding.code
			.map((row) => {
				const cls = `code-line${row.kind ? ` ${row.kind}` : ""}${row.flagged ? " flagged" : ""}`;
				const tone = row.flagged ? ` data-tone="${finding.severity}"` : "";
				return `<span class="${cls}"${tone}><span class="ln">${row.line}</span><code>${escapeHtml(row.text) || " "}</code></span>`;
			})
			.join("");

		const ring = $("#lens-ring");
		ring.setAttribute("data-tone", finding.severity);
		ring.setAttribute("stroke-dasharray", ringDash(agreed, total));
		$("#lens-title").textContent = finding.title;
		$("#lens-meta").textContent = patched ? "fixed" : `${finding.severity} · verified`;
		$("#lens-by").textContent = `${model.short} · ${finding.rule}`;
		$("#lens-desc").textContent = finding.explanation;
		$("#lens-agree").textContent = `${agreed} of ${total} reviewer${total === 1 ? "" : "s"}`;
		renderPatch(finding, patched, state.includeExtra);
	};

	const renderMap = () => {
		const list = visible();
		if (!list.some((finding) => finding.id === state.selected)) state.selected = list[0]?.id ?? "";
		const nodes = list.map((finding, index) => renderNodeHtml(finding, index + 1, finding.id === state.selected, state.patched.has(finding.id)));
		nodes.push(`
			<div class="atlas-node ghost" aria-label="Outside the review: routes.generated.ts">
				<span class="atlas-node-head"><span class="atlas-path">routes.generated.ts</span></span>
				<span class="ghost-why">Excluded by .hunkyard/config.json</span>
			</div>`);
		$("#map-nodes").innerHTML = nodes.join("");
		renderLens();
		requestAnimationFrame(onLayout);
	};

	const select = (id: string, focus = false) => {
		state.selected = id;
		state.includeExtra = false;
		for (const node of Array.from($("#map-nodes").querySelectorAll("[data-id]"))) {
			node.setAttribute("aria-selected", String(node.getAttribute("data-id") === id));
		}
		renderLens();
		onLayout();
		if (focus) $<HTMLElement>(`[data-id="${id}"]`).focus();
	};

	const tokenCounts = { scope: scopes.length, preset: presets.length, model: models.length };
	for (const token of Array.from(document.querySelectorAll<HTMLButtonElement>("[data-token]"))) {
		token.addEventListener("click", () => {
			const key = token.dataset.token;
			if (key !== "scope" && key !== "preset" && key !== "model") return;
			state[key] = (state[key] + 1) % tokenCounts[key];
			renderStart();
			renderMap();
		});
	}

	$("#run").addEventListener("click", () => {
		if ($("#run").getAttribute("aria-disabled") === "true") {
			const badge = $("#route-badge");
			badge.classList.remove("nudge");
			void badge.offsetWidth;
			badge.classList.add("nudge");
			return;
		}
		state.patched.clear();
		renderMap();
	});

	$("#map-nodes").addEventListener("click", (event) => {
		const id = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-id]")?.dataset.id : undefined;
		if (id) select(id);
	});
	$("#map-nodes").addEventListener("keydown", (event) => {
		const step = { ArrowDown: 1, j: 1, ArrowUp: -1, k: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		event.stopPropagation();
		const list = visible();
		const index = list.findIndex((finding) => finding.id === state.selected);
		const next = list[(index + step + list.length) % list.length];
		if (next) select(next.id, true);
	});

	$("#patch-extra-toggle").addEventListener("click", () => {
		state.includeExtra = !state.includeExtra;
		renderLens();
	});
	$("#patch-approve").addEventListener("click", () => {
		state.patched.add(state.selected);
		renderMap();
	});

	renderStart();
	renderMap();
};
