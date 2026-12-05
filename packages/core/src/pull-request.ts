import {
	type Finding,
	type Interaction,
	type Publication,
	PublishConfirmationSchema,
	PublishPreviewSchema,
	PullRequestRequestSchema,
	pullRequestLocation,
	type ReviewSession,
	redactSecrets,
} from "@hunkyard/domain";
import type { ReviewServiceDependencies } from "./ports";

type PullRequest = NonNullable<ReviewSession["snapshot"]["pullRequest"]>;

const resolvedStatuses = ["fixed", "dismissed", "stale"];

export const assertGitHubAccess = async (deps: ReviewServiceDependencies, consent: boolean) => {
	if (!consent) throw new Error("Explicit GitHub network consent is required.");
	if ((await deps.loadTarget(deps.root)).privacy === "local-only")
		throw new Error("GitHub network access is disabled in local-only mode. Change privacy mode explicitly first.");
	if (!deps.github) throw new Error("GitHub integration unavailable.");
	return deps.github;
};

export const captureGitHub = async (deps: ReviewServiceDependencies, raw: unknown, exclusions: string[]) => {
	const request = PullRequestRequestSchema.parse(raw);
	const github = await assertGitHubAccess(deps, request.allowGitHub);
	if ((await github.repository()).toLowerCase() !== request.repository.toLowerCase())
		throw new Error("PR repository does not match this checkout origin.");
	return github.capture(request, exclusions);
};

const escapeMarkdown = (text: string) => text.replace(/[\\`*_{}[\]()#+.!<>|~-]/g, "\\$&");

const latestStatus = (state: Interaction, runId: string, findingId: string) =>
	state.transitions.filter((entry) => entry.findingId === findingId && entry.runId === runId).at(-1)?.to;

/** Identifies a finding on one PR head, so the same finding is never posted twice. */
const dedupeKey = async (pr: PullRequest, finding: Finding) => {
	const identity = JSON.stringify([
		pr.repository.toLowerCase(),
		pr.number,
		pr.headSha,
		finding.file,
		finding.side,
		finding.line,
		finding.title.trim().toLowerCase().replace(/\s+/g, " "),
		finding.evidence.trim(),
	]);
	const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(identity));
	return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
};

const findingSection = (session: ReviewSession, finding: Finding) => {
	const url = pullRequestLocation(session.snapshot, finding).sourceUrl;
	return `### ${finding.severity.toUpperCase()}: ${escapeMarkdown(finding.title)}\n[${escapeMarkdown(finding.file)}:${finding.line} (${finding.side})](${url})\n\n${escapeMarkdown(finding.explanation)}\n\nEvidence: ${escapeMarkdown(finding.evidence)}\n\nRecommendation: ${escapeMarkdown(finding.recommendation)}`;
};

const publicationBody = (session: ReviewSession, pr: PullRequest, findings: Finding[], dedupeKeys: string[], publicationId: string) =>
	redactSecrets(
		[
			`Hunkyard local review of ${pr.headSha} (base ${pr.baseSha}; merge base ${pr.mergeBaseSha}).`,
			"AI-assisted findings for human assessment. This comment does not approve the PR or satisfy mandatory Qodo/organizational review.",
			...findings.map((finding) => findingSection(session, finding)),
			...dedupeKeys.map((key) => `<!-- hunkyard-finding:${key} -->`),
			`<!-- hunkyard:${publicationId} -->`,
		].join("\n\n"),
	);

const publishableFindings = (session: ReviewSession, state: Interaction, runId: string, ids: string[]) =>
	ids.map((findingId) => {
		const finding = session.findings.find((entry) => entry.id === findingId);
		if (!finding) throw new Error("Finding does not belong to this run.");
		const status = latestStatus(state, runId, findingId) ?? finding.status;
		if (resolvedStatuses.includes(status)) throw new Error("Resolved or stale findings cannot be published.");
		return finding;
	});

const assertStillPublishable = (session: ReviewSession, state: Interaction, publication: Publication) => {
	if (session.runId !== publication.runId || session.snapshot.id !== publication.snapshotId)
		throw new Error("Preview belongs to an old run. Create a preview from the latest run.");
	for (const findingId of publication.findingIds) {
		const finding = session.findings.find((entry) => entry.id === findingId);
		const status = latestStatus(state, publication.runId, findingId) ?? finding?.status;
		if (!status || resolvedStatuses.includes(status)) throw new Error("Finding state changed; publication refused.");
	}
};

type GitHub = NonNullable<ReviewServiceDependencies["github"]>;

const readInteraction = async ({ store }: ReviewServiceDependencies, id: string) => {
	if (!store.interaction || !store.saveInteraction) throw new Error("Durable interaction storage required.");
	return store.interaction(id);
};

const saveInteraction = async ({ store }: ReviewServiceDependencies, state: Interaction) => {
	const expected = state.revision;
	state.revision += 1;
	await store.saveInteraction?.(state, expected);
};

const pullRequestSession = async ({ store }: ReviewServiceDependencies, id: string) => {
	const session = await store.get(id);
	if (!session?.snapshot.pullRequest) throw new Error("GitHub PR session not found.");
	return session;
};

/** An identical earlier preview is reused; a partly overlapping one is refused. */
const reusablePreview = (state: Interaction, runId: string, ids: string[]) => {
	const sameRun = state.publications.filter((entry) => entry.runId === runId);
	const existing = sameRun.find((entry) => entry.findingIds.join() === ids.join());
	if (existing) return existing;
	if (sameRun.some((entry) => entry.findingIds.some((findingId) => ids.includes(findingId))))
		throw new Error("Some findings already have a publication preview or receipt. Reuse that preview.");
	return undefined;
};

const newPublication = ({
	session,
	pr,
	runId,
	ids,
	findings,
	dedupeKeys,
}: {
	session: ReviewSession;
	pr: PullRequest;
	runId: string;
	ids: string[];
	findings: Finding[];
	dedupeKeys: string[];
}): Publication => {
	const id = globalThis.crypto.randomUUID();
	const body = publicationBody(session, pr, findings, dedupeKeys, id);
	if (body.length > 60000) throw new Error("Publication exceeds 60000 characters; select fewer findings.");
	return {
		id,
		runId,
		snapshotId: session.snapshot.id,
		repository: pr.repository,
		number: pr.number,
		headSha: pr.headSha,
		findingIds: ids,
		dedupeKeys,
		anchors: findings.map((finding) => ({ findingId: finding.id, ...pullRequestLocation(session.snapshot, finding) })),
		body,
		status: "preview",
		createdAt: new Date().toISOString(),
	};
};

const createPreview = async (deps: ReviewServiceDependencies, id: string, raw: unknown) => {
	const input = PublishPreviewSchema.parse(raw);
	const session = await pullRequestSession(deps, id);
	if (session.runId !== input.runId || session.status !== "completed") throw new Error("Publish only from the latest completed PR review.");
	const state = await readInteraction(deps, id);
	if (state.revision !== input.revision) throw new Error("Interaction revision conflict. Reload before publishing.");
	const ids = [...new Set(input.findingIds)].sort();
	const reusable = reusablePreview(state, input.runId, ids);
	if (reusable) return reusable;
	const findings = publishableFindings(session, state, input.runId, ids);
	const pr = session.snapshot.pullRequest;
	if (!pr) throw new Error("Missing PR provenance.");
	const dedupeKeys = await Promise.all(findings.map((finding) => dedupeKey(pr, finding)));
	if (state.publications.some((entry) => entry.status !== "preview" && entry.dedupeKeys.some((key) => dedupeKeys.includes(key))))
		throw new Error("Matching findings already have a publication attempt. Reuse its receipt; automatic repost is disabled.");
	const publication = newPublication({ session, pr, runId: input.runId, ids, findings, dedupeKeys });
	state.publications.push(publication);
	await saveInteraction(deps, state);
	return publication;
};

const assertPullRequestUnchanged = async (github: GitHub, session: ReviewSession, publication: Publication) => {
	const current = await github.head(publication);
	if (current.headSha !== publication.headSha || current.baseSha !== session.snapshot.pullRequest?.baseSha || current.state !== "open")
		throw new Error("PR changed or closed since capture. Refresh and review before publishing.");
};

const postPublication = async (deps: ReviewServiceDependencies, github: GitHub, state: Interaction, publication: Publication) => {
	publication.status = "publishing";
	// Saved before posting so a crash can never lead to an automatic repost.
	await saveInteraction(deps, state);
	try {
		publication.url = await github.publish(publication);
		publication.status = "published";
	} catch {
		publication.status = "uncertain";
		await saveInteraction(deps, state);
		throw new Error("Publication outcome uncertain. Inspect GitHub; confirmation can recover a matching receipt but will never repost.");
	}
	await saveInteraction(deps, state);
	return publication;
};

const publishPreview = async (deps: ReviewServiceDependencies, id: string, publicationId: string, raw: unknown) => {
	const input = PublishConfirmationSchema.parse(raw);
	const github = await assertGitHubAccess(deps, input.allowGitHub);
	if ((await github.repository()).toLowerCase() !== (await pullRequestSession(deps, id)).snapshot.pullRequest?.repository.toLowerCase())
		throw new Error("PR repository no longer matches this checkout origin.");
	const session = await pullRequestSession(deps, id);
	const state = await readInteraction(deps, id);
	if (state.revision !== input.revision) throw new Error("Interaction revision conflict. Reload before publishing.");
	const publication = state.publications.find((entry) => entry.id === publicationId);
	if (!publication) throw new Error("Publication preview not found.");
	if (publication.status === "published") return publication;
	const found = await github.findPublication(publication);
	if (found) {
		publication.status = "published";
		publication.url = found;
		await saveInteraction(deps, state);
		return publication;
	}
	if (publication.status !== "preview") throw new Error("Publication outcome uncertain. Inspect GitHub manually; automatic repost is disabled.");
	assertStillPublishable(session, state, publication);
	await assertPullRequestUnchanged(github, session, publication);
	return postPublication(deps, github, state, publication);
};

export const createPullRequestService = (
	deps: ReviewServiceDependencies,
	access: { writable(): void; serial<T>(operation: () => Promise<T>): Promise<T> },
) => {
	return {
		repository: async () => {
			if (!deps.github) throw new Error("GitHub integration unavailable.");
			return deps.github.repository();
		},
		context: async (id: string) => (await pullRequestSession(deps, id)).snapshot.pullRequest,
		preview: (id: string, raw: unknown) =>
			access.serial(async () => {
				access.writable();
				return createPreview(deps, id, raw);
			}),
		publish: (id: string, publicationId: string, raw: unknown) =>
			access.serial(async () => {
				access.writable();
				return publishPreview(deps, id, publicationId, raw);
			}),
	};
};
