import {
	type AgentId,
	type DiffHunk,
	diffSections,
	type Finding,
	type FindingDraft,
	parseDiffHunks,
	type ReviewPolicyBundle,
	type ReviewSession,
	type ReviewSnapshot,
	type SnapshotFileChange,
	validateFindings,
} from "@hunkyard/domain";

export type CarriedDraft = FindingDraft & {
	attributions?: ReviewSession["findings"][number]["attributions"];
	verified?: boolean;
	votes?: number;
	carriedFrom: { runId: string; findingId: string; snapshotId: string };
};

export type IncrementalPlan = {
	includeFiles: string[];
	skippedFiles: string[];
	hunksByFile: Record<string, number[]>;
	carried: CarriedDraft[];
};

const nonDomainSpecialists = new Set<AgentId>(["correctness", "security", "frontend", "architecture", "testing"]);

const runIdOf = (session: ReviewSession) => session.runId ?? session.id;

const routesCompatible = (previous: ReviewSession, session: ReviewSession): boolean => {
	if (!previous.plan && !session.plan) return JSON.stringify(previous.target) === JSON.stringify(session.target);
	if (!previous.plan || !session.plan) return false;
	if (previous.plan.options.verify !== session.plan.options.verify) return false;
	if (previous.plan.options.profile !== session.plan.options.profile) return false;
	const prevTargets = new Map(previous.plan.agents.map((route) => [route.id, JSON.stringify(route.target)]));
	for (const route of session.plan.agents) {
		const prevTarget = prevTargets.get(route.id);
		if (prevTarget !== undefined && prevTarget !== JSON.stringify(route.target)) return false;
		if (prevTarget === undefined && nonDomainSpecialists.has(route.id)) return false;
	}
	return true;
};

const globalInstructions = (policy: ReviewPolicyBundle) =>
	policy.fileRules ? policy.instructions.filter((line) => !line.startsWith("Advisory rules applying only to ")) : policy.instructions;

const fileSourceHashes = (policy: ReviewPolicyBundle, path: string) => {
	const refs = policy.fileRules?.find((rule) => rule.path === path)?.sourcePaths ?? [];
	return refs.map((ref) => [ref, policy.sources.find((source) => source.path === ref)?.hash ?? ""]);
};

const filePolicyUnchanged = (previous: ReviewPolicyBundle, current: ReviewPolicyBundle, path: string): boolean => {
	if (previous.hash === current.hash) return true;
	if (JSON.stringify(previous.exclusions) !== JSON.stringify(current.exclusions)) return false;
	if (JSON.stringify(globalInstructions(previous)) !== JSON.stringify(globalInstructions(current))) return false;
	return JSON.stringify(fileSourceHashes(previous, path)) === JSON.stringify(fileSourceHashes(current, path));
};

const wasReviewed = (session: ReviewSession, path: string): boolean => {
	if (session.snapshot.omissions?.some((entry) => entry.path === path)) return false;
	if (session.context?.entries) return session.context.files.includes(path);
	return session.snapshot.files.includes(path);
};

const findChange = (snapshot: ReviewSnapshot, path: string) => snapshot.changes.find((change) => (change.newPath ?? change.oldPath) === path);

const sameChange = (left: SnapshotFileChange | undefined, right: SnapshotFileChange | undefined): boolean =>
	Boolean(
		left &&
			right &&
			left.status === right.status &&
			left.oldPath === right.oldPath &&
			left.newPath === right.newPath &&
			left.oldMode === right.oldMode &&
			left.newMode === right.newMode &&
			left.oldOid === right.oldOid &&
			left.newOid === right.newOid &&
			left.binary === right.binary,
	);

const toDraft = (finding: Finding, line: number, delta: number): FindingDraft => ({
	file: finding.file,
	line,
	side: finding.side,
	severity: finding.severity,
	title: finding.title,
	explanation: finding.explanation,
	evidence: finding.evidence,
	recommendation: finding.recommendation,
	...(finding.confidence ? { confidence: finding.confidence } : {}),
	...(finding.confidenceScore !== undefined ? { confidenceScore: finding.confidenceScore } : {}),
	...(finding.citationCorrection
		? { citationCorrection: { ...finding.citationCorrection, reportedLine: finding.citationCorrection.reportedLine + delta } }
		: {}),
});

const attributionsFit = (session: ReviewSession, finding: Finding): boolean => {
	if (!session.plan) return !finding.attributions && finding.verified === undefined;
	if (!finding.attributions?.length) return false;
	if (finding.verified !== undefined && !session.plan.options.verify) return false;
	return finding.attributions.every((attribution) =>
		session.plan?.agents.some((route) => route.id === attribution.agent && JSON.stringify(route.target) === JSON.stringify(attribution.target)),
	);
};

const carryable = (session: ReviewSession, previous: ReviewSession, old: Finding, delta = 0): CarriedDraft | null => {
	if (!attributionsFit(session, old)) return null;
	const draft = toDraft(old, old.line + delta, delta);
	try {
		validateFindings(session.snapshot, [draft]);
	} catch {
		return null;
	}
	return {
		...draft,
		...(old.attributions ? { attributions: old.attributions } : {}),
		...(old.verified !== undefined ? { verified: old.verified } : {}),
		...(old.votes !== undefined ? { votes: old.votes } : {}),
		carriedFrom: { runId: runIdOf(previous), findingId: old.id, snapshotId: previous.snapshot.id },
	};
};

const inHunk = (finding: Finding, hunk: DiffHunk) => {
	const start = finding.side === "new" ? hunk.newStart : hunk.oldStart;
	const count = Math.max(1, finding.side === "new" ? hunk.newCount : hunk.oldCount);
	return finding.line >= start && finding.line < start + count;
};

const carryFileFindings = (session: ReviewSession, previous: ReviewSession, fileFindings: Finding[]): CarriedDraft[] | null => {
	const carried: CarriedDraft[] = [];
	for (const old of fileFindings) {
		const next = carryable(session, previous, old);
		if (!next) return null;
		carried.push(next);
	}
	return carried;
};

const matchModifiedFile = (
	session: ReviewSession,
	previous: ReviewSession,
	prevText: string,
	curText: string,
	fileFindings: Finding[],
): { keptHunks: number[]; carried: CarriedDraft[] } => {
	const prevHunks = parseDiffHunks(prevText).hunks;
	const curHunks = parseDiffHunks(curText).hunks;
	const usedPrev = new Set<number>();
	const keptHunks: number[] = [];
	const carried: CarriedDraft[] = [];
	for (let curIndex = 0; curIndex < curHunks.length; curIndex += 1) {
		const curHunk = curHunks[curIndex];
		if (!curHunk) continue;
		const prevIndex = prevHunks.findIndex(
			(candidate, index) =>
				!usedPrev.has(index) &&
				candidate.body === curHunk.body &&
				(candidate.oldStart === curHunk.oldStart || candidate.newStart === curHunk.newStart),
		);
		const prevHunk = prevIndex >= 0 ? prevHunks[prevIndex] : undefined;
		if (!prevHunk) {
			keptHunks.push(curIndex);
			continue;
		}
		const inside = fileFindings.filter((finding) => inHunk(finding, prevHunk));
		const hunkCarried = inside
			.map((finding) =>
				carryable(session, previous, finding, finding.side === "new" ? curHunk.newStart - prevHunk.newStart : curHunk.oldStart - prevHunk.oldStart),
			)
			.filter((entry): entry is CarriedDraft => entry !== null);
		if (hunkCarried.length !== inside.length) {
			keptHunks.push(curIndex);
			continue;
		}
		usedPrev.add(prevIndex);
		carried.push(...hunkCarried);
	}
	return { keptHunks, carried };
};

const planEligible = (previous: ReviewSession | undefined, session: ReviewSession): previous is ReviewSession => {
	if (previous?.status !== "completed") return false;
	if (previous.snapshot.id === session.snapshot.id) return false;
	if (previous.snapshot.diffHash === session.snapshot.diffHash) return false;
	if (session.snapshot.capture?.paths?.length) return false;
	return routesCompatible(previous, session);
};

type FileDecision = { kind: "include"; hunks?: number[]; carried: CarriedDraft[] } | { kind: "skip"; carried: CarriedDraft[] };

const decideFile = (
	session: ReviewSession,
	previous: ReviewSession,
	path: string,
	prevSections: Map<string, ReturnType<typeof diffSections>[number]>,
	curSections: Map<string, ReturnType<typeof diffSections>[number]>,
): FileDecision => {
	const prevChange = findChange(previous.snapshot, path);
	const curChange = findChange(session.snapshot, path);
	const prevSection = prevSections.get(path);
	const curSection = curSections.get(path);
	const fileFindings = previous.findings.filter((finding) => finding.file === path);
	const eligible = wasReviewed(previous, path) && wasReviewed(session, path) && filePolicyUnchanged(previous.policy, session.policy, path);
	if (!eligible || !prevChange || !curChange || !prevSection || !curSection) return { kind: "include", carried: [] };
	if (sameChange(prevChange, curChange) && prevSection.text === curSection.text) {
		const unchangedCarried = carryFileFindings(session, previous, fileFindings);
		if (unchangedCarried) return { kind: "skip", carried: unchangedCarried };
	}
	if (!curChange.binary && prevChange.oldPath === curChange.oldPath && prevChange.newPath === curChange.newPath) {
		const totalHunks = parseDiffHunks(curSection.text).hunks.length;
		const matched = matchModifiedFile(session, previous, prevSection.text, curSection.text, fileFindings);
		if (totalHunks > 0 && matched.keptHunks.length === 0) return { kind: "skip", carried: matched.carried };
		if (matched.keptHunks.length < totalHunks) return { kind: "include", hunks: matched.keptHunks, carried: matched.carried };
	}
	return { kind: "include", carried: [] };
};

/** plans hunk-level carry-forward and LLM skip targets for a recaptured rerun against the last completed run. */
export const planIncrementalReview = (runs: ReviewSession[], session: ReviewSession): IncrementalPlan | null => {
	const previous = [...runs].reverse().find((run) => runIdOf(run) !== runIdOf(session) && run.status === "completed");
	if (!planEligible(previous, session)) return null;
	const prevSections = new Map(diffSections(previous.snapshot).map((section) => [section.newPath ?? section.oldPath ?? "", section]));
	const curSections = new Map(diffSections(session.snapshot).map((section) => [section.newPath ?? section.oldPath ?? "", section]));
	const admitted = session.context?.entries ? session.context.files : session.snapshot.files;
	const includeFiles: string[] = [];
	const skippedFiles: string[] = [];
	const hunksByFile: Record<string, number[]> = {};
	const carried: CarriedDraft[] = [];

	for (const path of admitted) {
		const decision = decideFile(session, previous, path, prevSections, curSections);
		carried.push(...decision.carried);
		if (decision.kind === "skip") {
			skippedFiles.push(path);
			continue;
		}
		includeFiles.push(path);
		if (decision.hunks) hunksByFile[path] = decision.hunks;
	}

	if (!skippedFiles.length && !Object.keys(hunksByFile).length) return null;
	return { includeFiles, skippedFiles, hunksByFile, carried };
};
