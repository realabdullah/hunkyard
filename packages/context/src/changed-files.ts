import {
	type ContextManifest,
	changeIntentAdvisory,
	type DiagnosticsBundle,
	diagnosticsAdvisory,
	diffSections,
	excludedPath,
	numberedReviewDiff,
	pullRequestAdvisory,
	type ReviewPolicyBundle,
	type ReviewSnapshot,
	redactSecrets,
	reviewRulePaths,
} from "@hunkyard/domain";
import { scopedInstructions } from "./instructions";

type Omissions = NonNullable<ContextManifest["omissions"]>;

const bytesOf = (text: string) => Buffer.byteLength(redactSecrets(text));

/** keeps changed files in order while their diff and applicable rules fit the reviewer input budget. */
export const admitChangedFiles = (
	snapshot: ReviewSnapshot,
	policy: ReviewPolicyBundle,
	maxInputTokens: number,
	omissions: Omissions,
	diagnostics?: DiagnosticsBundle,
) => {
	const files: string[] = [];
	// 4 KB framing + up to 4 KB each for the rejected reply and repair diagnostics, rules and PR prose
	// also receives (all files admitted, an upper bound); actual transport rechecks.
	let promptBytes =
		12288 +
		bytesOf(scopedInstructions(policy, []).join("\n\n")) +
		bytesOf(changeIntentAdvisory(snapshot)) +
		bytesOf(pullRequestAdvisory(snapshot, policy.exclusions)) +
		bytesOf(diagnosticsAdvisory(diagnostics, policy.exclusions));
	for (const patch of diffSections(snapshot)) {
		const path = patch.newPath ?? patch.oldPath;
		if (!path || excludedPath(patch.oldPath, policy.exclusions) || excludedPath(patch.newPath, policy.exclusions)) {
			if (path) omissions.push({ path, reason: "Explicit project exclusion" });
			continue;
		}
		const instructions = scopedInstructions(policy, reviewRulePaths(snapshot, [...files, path]));
		const required = bytesOf(numberedReviewDiff(patch.text)) + bytesOf(instructions.join("\n\n"));
		const previousRules = bytesOf(scopedInstructions(policy, reviewRulePaths(snapshot, files)).join("\n\n"));
		if (promptBytes + required - previousRules > maxInputTokens) {
			omissions.push({ path, reason: "Reviewer input budget: whole file diff omitted" });
			continue;
		}
		files.push(path);
		promptBytes += required - previousRules;
	}
	return { files, promptBytes };
};

export const availableEntries = (snapshot: ReviewSnapshot, policy: ReviewPolicyBundle, entries: { path: string; oid: string; mode: string }[]) => {
	const excludedChanges = snapshot.changes.filter(
		(change) => excludedPath(change.oldPath, policy.exclusions) || excludedPath(change.newPath, policy.exclusions),
	);
	const aliases = new Set(excludedChanges.flatMap((change) => [change.oldPath, change.newPath]));
	const available = entries.filter(
		(entry) =>
			!excludedPath(entry.path, policy.exclusions) &&
			!aliases.has(entry.path) &&
			entry.mode !== "120000" &&
			entry.mode !== "160000" &&
			!entry.path.startsWith(".hunkyard/") &&
			!/(^|\/)(node_modules|vendor|dist|build)\//.test(entry.path),
	);
	return { available, excludedFiles: excludedChanges.map((change) => change.newPath ?? change.oldPath ?? "") };
};
