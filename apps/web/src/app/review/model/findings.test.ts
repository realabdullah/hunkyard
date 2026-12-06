import { emptyInteraction, type Finding, type Interaction, ModelTargetSchema, SessionSchema } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { decisionSteps, nextUndecided, remaining, statusOf } from "./findings";
import type { Stop } from "./route";
import { type TraceSource, traceOf } from "./trace";

const runId = "00000000-0000-4000-8000-000000000001";
const snapshotId = "00000000-0000-4000-8000-000000000002";
const target = ModelTargetSchema.parse({ cloudConsent: false, repository: "/repo" });

const finding = (n: number, extra: Partial<Finding> = {}): Finding =>
	SessionSchema.shape.findings.element.parse({
		id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`,
		file: "src/a.ts",
		line: n,
		severity: "high",
		title: `Finding ${n}`,
		explanation: "Why",
		evidence: "Code",
		recommendation: "Fix",
		status: "open",
		snapshotId,
		model: "qwen",
		provider: "ollama",
		policyHash: "hash",
		promptVersion: "specialists-v2",
		...extra,
	});

const decided = (entries: [Finding, Interaction["transitions"][number]["to"]][]): Interaction => ({
	...emptyInteraction(runId),
	transitions: entries.map(([entry, to], index) => ({
		id: `00000000-0000-4000-8000-0000000002${String(index).padStart(2, "0")}`,
		runId,
		snapshotId,
		findingId: entry.id,
		from: "open",
		to,
		actor: "user",
		note: "",
		createdAt: "2026-12-06T10:00:00.000Z",
	})),
});

describe("decisions", () => {
	const [one, two, three] = [finding(1), finding(2), finding(3)];
	const all = [one, two, three];

	it("reads the latest transition in this run, falling back to the stored status", () => {
		const interaction = decided([
			[one, "accepted"],
			[one, "open"],
			[two, "dismissed"],
		]);
		expect(all.map((entry) => statusOf(interaction, runId, entry))).toEqual(["open", "dismissed", "open"]);
		expect(statusOf(interaction, "00000000-0000-4000-8000-00000000ffff", two)).toBe("open");
	});

	it("moves to the next open finding, wrapping round and skipping decided ones", () => {
		const interaction = decided([[three, "accepted"]]);
		const status = (entry: Finding) => statusOf(interaction, runId, entry);
		expect(nextUndecided(all, two.id, status)?.id).toBe(one.id);
		expect(nextUndecided(all, null, status)?.id).toBe(one.id);
		const allDone = decided(all.map((entry) => [entry, "dismissed"]));
		expect(nextUndecided(all, one.id, (entry) => statusOf(allDone, runId, entry))).toBeNull();
	});

	it("reopens a settled finding before changing its decision", () => {
		expect(decisionSteps("open", "accepted")).toEqual(["accepted"]);
		expect(decisionSteps("dismissed", "accepted")).toEqual(["open", "accepted"]);
		expect(decisionSteps("accepted", "open")).toEqual(["open"]);
		expect(decisionSteps("accepted", "accepted")).toEqual([]);
	});

	it("counts open decisions and unread files as what is left", () => {
		const route = [{ path: "src/a.ts" }, { path: "src/b.ts" }].map(
			(stop): Stop => ({ ...stop, status: "M", role: "code", added: 1, removed: 0, uses: [], usedBy: [] }),
		);
		const interaction = decided([[one, "accepted"]]);
		const left = remaining(route, all, (entry) => statusOf(interaction, runId, entry), new Set(["src/a.ts"]));
		expect(left).toEqual({ decisions: 2, files: 1, total: 3 });
	});
});

describe("traceOf", () => {
	const session: TraceSource = {
		plan: { agents: [{ id: "correctness" }, { id: "security" }, { id: "verifier" }] },
		snapshot: { files: ["src/a.ts"], omissions: [{ path: "public/logo.png", reason: "Image or media file; not reviewed" }] },
		context: {
			files: ["src/a.ts"],
			excludedFiles: ["public/logo.png", "src/generated.ts"],
			redactions: [{ path: "src/a.ts", count: 1 }],
		},
	};

	it("credits only the reviewers that flagged the finding and says whether the verifier kept it", () => {
		const flagged = finding(1, {
			verified: true,
			attributions: [{ agent: "security", target, promptVersion: "specialists-v2" }],
		});
		const trace = traceOf(session, flagged);
		expect(trace.steps).toEqual([
			{ agent: "correctness", flagged: false },
			{ agent: "security", flagged: true },
		]);
		expect(trace).toMatchObject({ reviewers: 2, flaggedBy: 1, verifier: "kept" });
		expect(traceOf(session, finding(2)).verifier).toBe("unchecked");
	});

	it("lists hidden values and left-out files once each", () => {
		expect(traceOf(session, finding(1)).unseen).toEqual([
			{ path: "src/a.ts", kind: "hidden", why: "1 value hidden from the model" },
			{ path: "public/logo.png", kind: "left-out", why: "Image or media file; not reviewed" },
			{ path: "src/generated.ts", kind: "left-out", why: "Excluded by the project’s rules" },
		]);
	});
});
