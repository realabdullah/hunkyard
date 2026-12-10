import { createHash } from "node:crypto";
import { emptyInteraction, type FindingStatus, HandoffPayloadSchema, type ReviewSession, SessionSchema } from "@hunkyard/domain";
import { describe, expect, it } from "vitest";
import { buildHandoff } from "./handoff";

const sessionId = "00000000-0000-4000-8000-000000000010";
const runId = "00000000-0000-4000-8000-000000000011";
const snapshotId = "00000000-0000-4000-8000-000000000012";
const olderSnapshotId = "00000000-0000-4000-8000-000000000013";
const now = "2026-12-10T10:00:00.000Z";

const diffText = [
	"diff --git a/src/auth.ts b/src/auth.ts",
	"index 1111111..2222222 100644",
	"--- a/src/auth.ts",
	"+++ b/src/auth.ts",
	"@@ -1,2 +1,3 @@",
	"-const legacySecret = 'sk-oldsecret123456';",
	"+const token = process.env.AUTH_TOKEN;",
	"+if (stored.token == presented) {",
	"+  const api_key = 'sk-live1234567890abcdef';",
	"diff --git a/src/db.ts b/src/db.ts",
	"index 3333333..4444444 100644",
	"--- a/src/db.ts",
	"+++ b/src/db.ts",
	"@@ -1,1 +1,2 @@",
	" export const connect = () => true;",
	"+export const query = () => null;",
].join("\n");

const makeFinding = (id: string, overrides: Partial<ReviewSession["findings"][number]> = {}): ReviewSession["findings"][number] => ({
	id,
	file: "src/auth.ts",
	line: 2,
	side: "new",
	severity: "high",
	title: "Timing leak in token check",
	explanation: "Direct == leaks timing.",
	evidence: "if (stored.token == presented) {",
	recommendation: "Use timingSafeEqual.",
	status: "open",
	snapshotId,
	runId,
	model: "qwen2.5-coder:14b",
	provider: "ollama",
	policyHash: "a".repeat(64),
	promptVersion: "specialists-v2",
	...overrides,
});

const makeSession = (findings: ReviewSession["findings"]): ReviewSession =>
	SessionSchema.parse({
		version: 2,
		id: sessionId,
		revision: 1,
		runId,
		status: "completed",
		snapshot: {
			version: 2,
			id: snapshotId,
			scope: "staged",
			repoRoot: "/tmp/repo",
			repositoryGitDir: "/tmp/repo/.git",
			headSha: "0".repeat(40),
			baseTree: "1".repeat(40),
			indexTree: "2".repeat(40),
			diff: diffText,
			diffHash: createHash("sha256").update(diffText).digest("hex"),
			gitVersion: "2.46.0",
			files: ["src/auth.ts", "src/db.ts"],
			changes: [
				{
					status: "M",
					oldPath: "src/auth.ts",
					newPath: "src/auth.ts",
					oldMode: "100644",
					newMode: "100644",
					oldOid: "3".repeat(40),
					newOid: "4".repeat(40),
					binary: false,
				},
				{
					status: "M",
					oldPath: "src/db.ts",
					newPath: "src/db.ts",
					oldMode: "100644",
					newMode: "100644",
					oldOid: "5".repeat(40),
					newOid: "6".repeat(40),
					binary: false,
				},
			],
			sources: [],
			createdAt: now,
		},
		policy: {
			version: 1,
			hash: "a".repeat(64),
			instructions: [],
			sources: [],
			exclusions: [],
		},
		target: {
			provider: "ollama",
			model: "qwen2.5-coder:14b",
			endpoint: "http://127.0.0.1:11434",
			repository: "/tmp/repo",
			privacy: "local-only",
			cloudConsent: false,
			timeoutMs: 1000,
			maxTokens: 4000,
		},
		findings,
		instructions: [],
		createdAt: now,
		completedAt: now,
	});

const withTransitions = (entries: { findingId: string; to: FindingStatus }[]) => {
	const interaction = emptyInteraction(sessionId);
	for (const entry of entries) {
		interaction.transitions.push({
			id: crypto.randomUUID(),
			runId,
			snapshotId,
			findingId: entry.findingId,
			from: "open",
			to: entry.to,
			actor: "user",
			...(entry.to === "dismissed" ? { reason: "false-positive" as const } : {}),
			note: "",
			createdAt: now,
		});
	}
	return interaction;
};

describe("buildHandoff", () => {
	it("defaults to accepted, unfixed findings plus current-snapshot walkthrough notes", () => {
		const acceptedId = "00000000-0000-4000-8000-000000000101";
		const openId = "00000000-0000-4000-8000-000000000102";
		const fixedId = "00000000-0000-4000-8000-000000000103";
		const dismissedId = "00000000-0000-4000-8000-000000000104";

		const session = makeSession([
			makeFinding(acceptedId, { line: 2, title: "Timing leak" }),
			makeFinding(openId, { file: "src/db.ts", line: 2, title: "Open unreviewed finding" }),
			makeFinding(fixedId, { file: "src/db.ts", line: 2, title: "Already fixed finding" }),
			makeFinding(dismissedId, { file: "src/db.ts", line: 2, title: "Dismissed finding" }),
		]);
		const interaction = withTransitions([
			{ findingId: acceptedId, to: "accepted" },
			{ findingId: fixedId, to: "accepted" },
			{ findingId: fixedId, to: "fixed" },
			{ findingId: dismissedId, to: "dismissed" },
		]);
		interaction.walkthrough.notes.push(
			{
				id: crypto.randomUUID(),
				snapshotId,
				path: "src/auth.ts",
				side: "old",
				line: 1,
				text: "Ensure this removed key was rotated.",
				createdAt: now,
			},
			{
				id: crypto.randomUUID(),
				snapshotId,
				path: "src/db.ts",
				side: "new",
				line: null,
				text: "Add connection pooling.",
				createdAt: now,
			},
			{
				id: crypto.randomUUID(),
				snapshotId: olderSnapshotId,
				path: "src/db.ts",
				side: "new",
				line: 1,
				text: "Stale note from previous snapshot.",
				createdAt: now,
			},
		);

		const payload = buildHandoff({ session, interaction });
		expect(HandoffPayloadSchema.parse(payload)).toEqual(payload);
		expect(payload.statusFilter).toBe("accepted");
		expect(payload.verdict).toBe("request-changes");
		expect(payload.findings.map((entry) => entry.id)).toEqual([acceptedId]);
		expect(payload.notes).toHaveLength(2);
		expect(payload.counts).toEqual({
			files: 2,
			findings: 1,
			notes: 2,
			accepted: 1,
			open: 1,
			fixed: 1,
			dismissed: 1,
		});
		expect(payload.prompt).toContain("## src/auth.ts");
		expect(payload.prompt).toContain("- Line 1 (removed) `const legacySecret = '[REDACTED]';`: Ensure this removed key was rotated.");
		expect(payload.prompt).toContain("- Line 2 `if (stored.token == presented) {`: Timing leak. Use timingSafeEqual.");
		expect(payload.prompt).toContain("## src/db.ts");
		expect(payload.prompt).toContain("- Whole file: Add connection pooling.");
		expect(payload.prompt).not.toContain("Open unreviewed finding");
		expect(payload.prompt).not.toContain("Already fixed finding");
		expect(payload.prompt).not.toContain("Dismissed finding");
		expect(payload.prompt).not.toContain("Stale note from previous snapshot");
		expect(payload.prompt).toContain("Change only what these points ask for.");
	});

	it("supports open and all status filters while always excluding fixed and dismissed findings", () => {
		const acceptedId = "00000000-0000-4000-8000-000000000201";
		const openId = "00000000-0000-4000-8000-000000000202";
		const fixedId = "00000000-0000-4000-8000-000000000203";
		const dismissedId = "00000000-0000-4000-8000-000000000204";

		const session = makeSession([
			makeFinding(acceptedId, { title: "Accepted item" }),
			makeFinding(openId, { title: "Open item" }),
			makeFinding(fixedId, { title: "Fixed item" }),
			makeFinding(dismissedId, { title: "Dismissed item" }),
		]);
		const interaction = withTransitions([
			{ findingId: acceptedId, to: "accepted" },
			{ findingId: fixedId, to: "fixed" },
			{ findingId: dismissedId, to: "dismissed" },
		]);

		const openOnly = buildHandoff({ session, interaction, status: "open" });
		expect(openOnly.findings.map((entry) => entry.id)).toEqual([openId]);
		expect(openOnly.prompt).toContain("Open item");
		expect(openOnly.prompt).not.toContain("Accepted item");

		const allActive = buildHandoff({ session, interaction, status: "all" });
		expect(allActive.findings.map((entry) => entry.id)).toEqual([acceptedId, openId]);
		expect(allActive.prompt).not.toContain("Fixed item");
		expect(allActive.prompt).not.toContain("Dismissed item");
	});

	it("returns approve verdict when empty or all resolved, and pending when only open findings exist", () => {
		const openId = "00000000-0000-4000-8000-000000000301";
		const emptySession = makeSession([]);
		const approved = buildHandoff({ session: emptySession });
		expect(approved.verdict).toBe("approve");
		expect(approved.prompt).toBe("I reviewed your changes (2 files) and approve them.");

		const openSession = makeSession([makeFinding(openId, { title: "Sensitive bug" })]);
		const pending = buildHandoff({ session: openSession });
		expect(pending.verdict).toBe("pending");
		expect(pending.findings).toEqual([]);
		expect(pending.prompt).toContain("1 open finding awaiting review");
		expect(pending.prompt).not.toContain("Sensitive bug");

		const allFixed = buildHandoff({
			session: openSession,
			interaction: withTransitions([{ findingId: openId, to: "fixed" }]),
		});
		expect(allFixed.verdict).toBe("approve");
		expect(allFixed.prompt).toBe("I reviewed your changes (2 files) and approve them.");
	});

	it("redacts secrets across diff snippets, finding fields, notes, and summary", () => {
		const id = "00000000-0000-4000-8000-000000000401";
		const awsKey = ["AKIA", "IOSFODNN7EXAMPLE"].join("");
		const session = makeSession([
			makeFinding(id, {
				line: 3,
				title: "Hardcoded token sk-title1234567890",
				explanation: "Contains api_key='secret_value_1234'",
				evidence: "const api_key = 'sk-live1234567890abcdef';",
				recommendation: "Remove sk-rec1234567890abcd and use env.",
			}),
		]);
		const interaction = withTransitions([{ findingId: id, to: "accepted" }]);
		interaction.walkthrough.notes.push({
			id: crypto.randomUUID(),
			snapshotId,
			path: "src/db.ts",
			side: "new",
			line: 1,
			text: "Do not hardcode ghp_1234567890abcdefghij",
			createdAt: now,
		});

		const payload = buildHandoff({
			session,
			interaction,
			summary: `Rotate ${awsKey} immediately.`,
		});

		const serialized = JSON.stringify(payload);
		expect(serialized).not.toContain("sk-live1234567890abcdef");
		expect(serialized).not.toContain("sk-title1234567890");
		expect(serialized).not.toContain("secret_value_1234");
		expect(serialized).not.toContain("sk-rec1234567890abcd");
		expect(serialized).not.toContain("ghp_1234567890abcdefghij");
		expect(serialized).not.toContain(awsKey);
		expect(payload.prompt).toContain("[REDACTED]");
	});
});
