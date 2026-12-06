import { describe, expect, it } from "vitest";
import { captureRequest, initialScope } from "./scope";

describe("captureRequest", () => {
	it("defaults to the staged change with no extra paths", () => {
		const result = captureRequest(initialScope(null));
		expect(result).toMatchObject({ ok: true, scope: { kind: "staged", includeUntracked: false, paths: [] } });
	});

	it("only sends untracked files for a local working scope", () => {
		const staged = captureRequest({ ...initialScope(null), includeUntracked: true });
		const local = captureRequest({ ...initialScope(null), kind: "working-tree", includeUntracked: true });
		expect(staged).toMatchObject({ ok: true, scope: { includeUntracked: false } });
		expect(local).toMatchObject({ ok: true, scope: { includeUntracked: true } });
	});

	it("splits paths on commas and new lines and ignores them when the filter is off", () => {
		const draft = { ...initialScope(null), paths: "src/a.ts,\n src/b/** ,," };
		expect(captureRequest({ ...draft, onlyPaths: true })).toMatchObject({ ok: true, scope: { paths: ["src/a.ts", "src/b/**"] } });
		expect(captureRequest(draft)).toMatchObject({ ok: true, scope: { paths: [] } });
	});

	it("refuses unsafe paths and missing refs instead of sending them", () => {
		expect(captureRequest({ ...initialScope(null), onlyPaths: true, paths: "../secrets" })).toMatchObject({ ok: false });
		expect(captureRequest({ ...initialScope(null), kind: "branch", baseRef: "  " })).toMatchObject({ ok: false });
		expect(captureRequest({ ...initialScope(null), kind: "commit-range", from: "HEAD~3", to: "HEAD" })).toMatchObject({
			ok: true,
			scope: { kind: "commit-range", from: "HEAD~3", to: "HEAD" },
		});
	});

	it("never turns a pull request into a local capture", () => {
		expect(captureRequest(initialScope("https://github.com/acme/app/pull/12"))).toMatchObject({ ok: false });
	});
});
