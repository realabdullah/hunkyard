import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { ModelTargetSchema, SnapshotSchema, validateFindings } from "@hunkyard/domain";
import { expect, test } from "vitest";
import { doctorBenchCases, runDoctorBench } from "./doctor-bench";

const localTarget = (overrides: Partial<ReturnType<typeof ModelTargetSchema.parse>> = {}) =>
	ModelTargetSchema.parse({
		provider: "ollama",
		endpoint: "http://127.0.0.1:11434",
		model: "coder-good",
		privacy: "local-only",
		cloudConsent: false,
		repository: "bench",
		...overrides,
	});

const findingForDiff = (content: string) => {
	const fileMatch = content.match(/diff --git a\/([^\s]+)/);
	const file = fileMatch?.[1] ?? "";
	if (file === "src/email.ts") {
		return [
			{
				file,
				line: 2,
				side: "new",
				severity: "high",
				title: "Null dereference on user",
				explanation: "user may be null and throws when trimming email.",
				evidence: "user.email.trim().toLowerCase()",
				recommendation: "Check if (!user) before reading user.email.",
				confidence: "high",
			},
		];
	}
	if (file === "src/users.ts") {
		return [
			{
				file,
				line: 2,
				side: "new",
				severity: "critical",
				title: "SQL injection via interpolated id",
				explanation: "Interpolating id into SQL lets attackers alter the query.",
				evidence: 'db.query("SELECT id, role FROM users WHERE id = \'" + id',
				recommendation: "Use parameterized query placeholders.",
				confidence: "high",
			},
		];
	}
	if (file === "src/totals.ts") {
		return [
			{
				file,
				line: 3,
				side: "new",
				severity: "high",
				title: "Off-by-one loop reads past array end",
				explanation: "index <= amounts.length accesses undefined and yields NaN.",
				evidence: "index <= amounts.length",
				recommendation: "Use index < amounts.length.",
				confidence: "high",
			},
		];
	}
	return [];
};

const replyForModel = (model: string, body: Record<string, unknown>, hasTools: boolean) => {
	const messages = (body.messages as { role: string; content: string }[] | undefined) ?? [];
	const combined = messages.map((m) => m.content).join("\n");
	if (combined.includes("hunkyard_probe")) {
		const valid = model !== "broken-json";
		return { message: { content: valid ? '{"hunkyard_probe":"ok"}' : "not json" }, eval_count: 10 };
	}
	if (hasTools) {
		if (model === "coder-good" || model === "noisy-model") {
			return { message: { content: "", tool_calls: [{ function: { name: "read_file", arguments: { path: "probe.ts" } } }] }, eval_count: 12 };
		}
		throw new Error("Model endpoint returned HTTP 400.");
	}
	if (model === "broken-json") return { message: { content: "sorry I only speak prose" }, eval_count: 8 };
	const findings = findingForDiff(combined);
	if (model === "noisy-model" && combined.includes("src/status.ts")) {
		findings.push({
			file: "src/status.ts",
			line: 5,
			side: "new",
			severity: "low",
			title: "Spurious style complaint",
			explanation: "Pretend concern on clean code.",
			evidence: "export const statusLabel",
			recommendation: "Keep as-is.",
			confidence: "low",
		});
	}
	if (model === "weak-recall" && combined.includes("src/totals.ts"))
		return { message: { content: JSON.stringify({ findings: [] }) }, eval_count: 15 };
	return { message: { content: JSON.stringify({ findings }) }, eval_count: 60 };
};

test("doctor bench cases are self-contained (3 bugs + 1 clean), schema-valid, and never import @hunkyard/testing", async () => {
	const source = await readFile(resolve("packages/agents/src/doctor-bench.ts"), "utf8");
	expect(source).not.toContain("@hunkyard/testing");
	expect(doctorBenchCases).toHaveLength(4);
	expect(doctorBenchCases.filter((entry) => entry.kind === "bug")).toHaveLength(3);
	expect(doctorBenchCases.filter((entry) => entry.kind === "clean")).toHaveLength(1);
	for (const entry of doctorBenchCases) {
		SnapshotSchema.parse(entry.snapshot);
		const findings = findingForDiff(entry.snapshot.diff);
		expect(() => validateFindings(entry.snapshot, findings as never)).not.toThrow();
	}
});

test("runs sequentially across models and scores structuredOutput, toolUse, bugsFound, cleanFalsePositives, tokensPerSec, wallMs, and verdict", async () => {
	const events: string[] = [];
	const installed = ["coder-good", "no-tools", "noisy-model", "broken-json"];
	let inflight = 0;
	let maxInflight = 0;

	const report = await runDoctorBench(localTarget(), {
		models: [...installed, "missing-model"],
		onModelStart: (model) => events.push(`start:${model}`),
		onModelComplete: (result) => events.push(`done:${result.model}:${result.verdict}`),
		transport: async (url, body) => {
			inflight += 1;
			maxInflight = Math.max(maxInflight, inflight);
			try {
				if (url.pathname === "/api/tags") return { models: installed.map((name) => ({ name })) };
				const parsed = (body ?? {}) as Record<string, unknown>;
				return replyForModel(String(parsed.model ?? ""), parsed, Boolean((parsed.tools as unknown[] | undefined)?.length));
			} finally {
				inflight -= 1;
			}
		},
	});

	expect(maxInflight).toBe(1);
	expect(events).toEqual([
		"start:coder-good",
		"done:coder-good:pass",
		"start:no-tools",
		"done:no-tools:warn",
		"start:noisy-model",
		"done:noisy-model:warn",
		"start:broken-json",
		"done:broken-json:fail",
		"start:missing-model",
		"done:missing-model:fail",
	]);
	expect(report.ok).toBe(false);
	const byModel = new Map(report.models.map((entry) => [entry.model, entry]));
	expect(byModel.get("coder-good")).toMatchObject({
		ready: true,
		structuredOutput: "verified",
		toolUse: "verified",
		bugsFound: 3,
		bugsTotal: 3,
		cleanFalsePositives: 0,
		verdict: "pass",
	});
	expect(byModel.get("coder-good")?.tokensPerSec).toBeTypeOf("number");
	expect(byModel.get("coder-good")?.wallMs).toBeGreaterThanOrEqual(0);
	expect(byModel.get("no-tools")).toMatchObject({ structuredOutput: "verified", toolUse: "failed", bugsFound: 3, verdict: "warn" });
	expect(byModel.get("noisy-model")).toMatchObject({ bugsFound: 3, cleanFalsePositives: 1, verdict: "warn" });
	expect(byModel.get("broken-json")).toMatchObject({ structuredOutput: "failed", toolUse: "failed", bugsFound: 0, verdict: "fail" });
	expect(byModel.get("missing-model")).toMatchObject({ ready: false, structuredOutput: "unavailable", toolUse: "untested", verdict: "fail" });
});

test("refuses hosted providers without allowPaid before transport or secret access, and runs when consented with allowPaid", async () => {
	let calls = 0;
	const transport = async (url: URL, body: unknown) => {
		calls += 1;
		if (url.pathname === "/models") return { data: [{ id: "deepseek-flash" }] };
		const parsed = (body ?? {}) as { messages?: { content: string }[]; tools?: unknown[] };
		const combined = (parsed.messages ?? []).map((m) => m.content).join("\n");
		if (combined.includes("hunkyard_probe")) return { choices: [{ message: { content: '{"hunkyard_probe":"ok"}' } }] };
		if (parsed.tools?.length) {
			return {
				choices: [{ message: { content: null, tool_calls: [{ id: "c1", function: { name: "read_file", arguments: '{"path":"probe.ts"}' } }] } }],
			};
		}
		return { choices: [{ message: { content: JSON.stringify({ findings: findingForDiff(combined) }) } }], usage: { completion_tokens: 40 } };
	};
	const resolveSecret = async () => {
		calls += 1;
		return "deepseek-key";
	};

	const hosted = localTarget({
		provider: "deepseek",
		endpoint: "https://api.deepseek.com",
		model: "deepseek-flash",
		privacy: "cloud-allowed",
		cloudConsent: true,
		approvedHostedOrigins: ["https://api.deepseek.com"],
		structuredOutput: "json",
	});
	await expect(runDoctorBench(hosted, { transport, resolveSecret })).rejects.toThrow(/--allow-paid/);
	await expect(runDoctorBench({ ...hosted, privacy: "local-only" }, { allowPaid: true, transport, resolveSecret })).rejects.toThrow(/Local-only/);
	expect(calls).toBe(0);

	const allowed = await runDoctorBench(hosted, { allowPaid: true, transport, resolveSecret });
	expect(allowed.ok).toBe(true);
	expect(allowed.models[0]).toMatchObject({
		model: "deepseek-flash",
		structuredOutput: "verified",
		toolUse: "verified",
		bugsFound: 3,
		cleanFalsePositives: 0,
		verdict: "pass",
	});
	expect(calls).toBeGreaterThan(0);
});

test("allModels skips :cloud model tags in local-only mode without sending requests and reports surviving local models", async () => {
	const seenModels: string[] = [];
	const report = await runDoctorBench(localTarget(), {
		allModels: true,
		transport: async (url, body) => {
			if (url.pathname === "/api/tags") return { models: [{ name: "qwen3:cloud" }, { name: "coder-good" }] };
			const parsed = (body ?? {}) as Record<string, unknown>;
			seenModels.push(String(parsed.model ?? ""));
			return replyForModel(String(parsed.model ?? ""), parsed, Boolean((parsed.tools as unknown[] | undefined)?.length));
		},
	});

	expect(report.ok).toBe(true);
	expect(seenModels).not.toContain("qwen3:cloud");
	expect(report.models.map((entry) => [entry.model, entry.verdict])).toEqual([
		["qwen3:cloud", "fail"],
		["coder-good", "pass"],
	]);
});
