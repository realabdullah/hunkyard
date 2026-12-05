import { createHash } from "node:crypto";
import { diffSections, type ReviewSnapshot, type SnapshotFileChange, SnapshotSchema } from "@hunkyard/domain";
import { isTrustedSnapshot } from "./snapshot-trust";

const maxSourceBytes = 8 * 1024 * 1024;

const utf8Text = (bytes: Buffer) => {
	if (bytes.includes(0)) return null;
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return null;
	}
};

const assertPullRequestCommits = (snapshot: ReviewSnapshot) => {
	const { pullRequest } = snapshot;
	if (!pullRequest) return;
	if (
		snapshot.headSha !== pullRequest.headSha ||
		snapshot.baseSha !== pullRequest.mergeBaseSha ||
		snapshot.comparisonSha !== pullRequest.baseSha ||
		snapshot.capture?.from !== snapshot.baseSha ||
		snapshot.capture.to !== snapshot.headSha ||
		snapshot.scope !== "commit-range"
	) {
		throw new Error("PR snapshot commit provenance disagrees.");
	}
};

const verifiedSourceOids = (snapshot: ReviewSnapshot) => {
	let total = 0;
	const seen = new Set<string>();
	for (const source of snapshot.sources) {
		const bytes = Buffer.from(source.bytes, "base64");
		if (bytes.toString("base64") !== source.bytes) throw new Error("Invalid retained source encoding.");
		const hash = createHash(source.oid.length === 40 ? "sha1" : "sha256")
			.update(`blob ${bytes.length}\0`)
			.update(bytes)
			.digest("hex");
		if (hash !== source.oid || seen.has(source.oid)) throw new Error("Snapshot source integrity check failed.");
		seen.add(source.oid);
		total += bytes.length;
		if (utf8Text(bytes) !== source.text) throw new Error("Retained text does not match source bytes.");
	}
	if (total > maxSourceBytes) throw new Error("Snapshot source exceeds retention limit.");
	return seen;
};

const changePath = (change: SnapshotFileChange) => change.newPath ?? change.oldPath;

const isOmitted = (snapshot: ReviewSnapshot, change: SnapshotFileChange) =>
	Boolean(snapshot.omissions?.some((omission) => omission.path === changePath(change)));

const assertChangeSides = (snapshot: ReviewSnapshot, change: SnapshotFileChange, sourceOids: Set<string>) => {
	const sides = [
		{ oid: change.oldOid, mode: change.oldMode, path: change.oldPath },
		{ oid: change.newOid, mode: change.newMode, path: change.newPath },
	];
	for (const { oid, mode, path } of sides) {
		if ((oid === null) !== (mode === null) || (oid === null) !== (path === null)) throw new Error("Inconsistent snapshot file metadata.");
		if (oid && mode !== "160000" && !sourceOids.has(oid) && !isOmitted(snapshot, change)) throw new Error("Snapshot source object is missing.");
	}
};

const assertDiffOrOmission = (snapshot: ReviewSnapshot) => {
	if (!snapshot.omissions) return;
	const sections = diffSections(snapshot);
	for (const change of snapshot.changes) {
		const included = sections.some((section) => section.oldPath === change.oldPath && section.newPath === change.newPath);
		if (isOmitted(snapshot, change) === included) throw new Error("Every changed file must have exactly one diff or omission record.");
	}
	if (snapshot.omissions.some((entry) => !snapshot.files.includes(entry.path))) throw new Error("Omission references an unknown changed file.");
};

export const validateSnapshot = (input: unknown): ReviewSnapshot => {
	if (isTrustedSnapshot(input)) return input;
	const snapshot = SnapshotSchema.parse(input);
	if (createHash("sha256").update(snapshot.diff).digest("hex") !== snapshot.diffHash) throw new Error("Snapshot diff integrity check failed.");
	assertPullRequestCommits(snapshot);
	const sourceOids = verifiedSourceOids(snapshot);
	for (const change of snapshot.changes) assertChangeSides(snapshot, change, sourceOids);
	assertDiffOrOmission(snapshot);
	if (JSON.stringify(snapshot.changes.map(changePath)) !== JSON.stringify(snapshot.files)) throw new Error("Snapshot changed paths disagree.");
	return snapshot;
};
