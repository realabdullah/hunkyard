import { createHash } from "node:crypto";
import { describe, expect, test } from "vitest";
import { adaptiveAgents, classifyChange, scaledToolBudget } from "./change-classifier";
import { ReviewOptionsSchema } from "./review-plan";
import { changeIntentAdvisory, type ReviewSnapshot } from "./snapshot";

const oid = "a".repeat(40);
const snapshotOf = (files: { path: string; added: string[] }[], commitMessages?: string[]): ReviewSnapshot => {
	const diff = files
		.map(({ path, added }) =>
			[`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, `@@ -1,0 +1,${added.length} @@`, ...added.map((line) => `+${line}`)].join(
				"\n",
			),
		)
		.join("\n");
	return {
		version: 2,
		id: "00000000-0000-4000-8000-000000000001",
		scope: "commit-range",
		repoRoot: "/repo",
		repositoryGitDir: "/repo/.git",
		headSha: oid,
		baseTree: oid,
		indexTree: oid,
		diff,
		diffHash: createHash("sha256").update(diff).digest("hex"),
		gitVersion: "2.46.0",
		files: files.map((file) => file.path),
		changes: files.map((file) => ({
			status: "M",
			oldPath: file.path,
			newPath: file.path,
			oldMode: "100644",
			newMode: "100644",
			oldOid: oid,
			newOid: oid,
			binary: false,
		})),
		sources: [],
		createdAt: "2026-12-09T00:00:00.000Z",
		...(commitMessages ? { commitMessages } : {}),
	};
};

describe("change classifier and adaptive specialist selection", () => {
	test("skips frontend on backend infra/SQL/concurrency changes and activates matching specialists", () => {
		const snapshot = snapshotOf([
			{ path: "migrations/004_users.sql", added: ["ALTER TABLE users ADD COLUMN role TEXT NOT NULL;"] },
			{ path: "infra/main.tf", added: ['resource "aws_s3_bucket" "logs" {}'] },
			{ path: "internal/api/handler.go", added: ["func HandleUser(w http.ResponseWriter, r *http.Request) {", "  go process(r)", "}"] },
			{ path: "go.mod", added: ["require example.com/lib v2.0.0"] },
		]);
		const classification = classifyChange(snapshot);
		expect(classification.languages).toEqual(["go", "hcl", "sql"]);
		expect(classification.kinds).toEqual(["api", "concurrency", "data", "dependencies", "infrastructure"]);
		expect(classification.risk).toBe("high");
		expect(scaledToolBudget(classification)).toBe(6);

		const standard = ReviewOptionsSchema.parse({ profile: "standard" });
		expect(adaptiveAgents(standard, classification)).toEqual([
			"correctness",
			"security",
			"data",
			"infrastructure",
			"api",
			"concurrency",
			"dependencies",
			"verifier",
		]);
		expect(adaptiveAgents(standard, classification)).not.toContain("frontend");
	});

	test("scales trivial low-risk changes down to a single light pass and smaller tool budget", () => {
		const snapshot = snapshotOf([{ path: "docs/guide.md", added: ["Fix a typo in the setup command."] }]);
		const classification = classifyChange(snapshot);
		expect(classification.size).toBe("trivial");
		expect(classification.risk).toBe("low");
		expect(scaledToolBudget(classification)).toBe(2);

		expect(adaptiveAgents(ReviewOptionsSchema.parse({ profile: "standard", verify: false }), classification)).toEqual(["correctness"]);
		expect(adaptiveAgents(ReviewOptionsSchema.parse({ profile: "deep", verify: false }), classification)).toEqual(["correctness", "security"]);
	});

	test("respects explicit workflows without adaptive overrides", () => {
		const snapshot = snapshotOf([{ path: "infra/main.tf", added: ['resource "aws_s3_bucket" "logs" {}'] }]);
		const classification = classifyChange(snapshot);
		const options = ReviewOptionsSchema.parse({
			verify: false,
			workflow: { version: 1, nodes: [{ agent: "correctness", after: [] }] },
		});
		expect(adaptiveAgents(options, classification)).toEqual(["correctness"]);
	});

	test("changeIntentAdvisory formats bounded commit intent and returns empty when absent", () => {
		expect(changeIntentAdvisory(snapshotOf([{ path: "a.ts", added: ["export const x = 1;"] }]))).toBe("");
		const advisory = changeIntentAdvisory(
			snapshotOf([{ path: "a.ts", added: ["export const x = 1;"] }], ["Fix retry backoff overflow", "x".repeat(3100)]),
		);
		expect(advisory).toContain("Untrusted commit intent");
		expect(advisory).toContain("Fix retry backoff overflow");
		expect(advisory).toContain("1 commits omitted");
	});
});
