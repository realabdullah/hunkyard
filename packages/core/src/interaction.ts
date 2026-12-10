import {
	emptyInteraction,
	type FindingStatus,
	type Interaction,
	PatchDraftRequestSchema,
	ReactionRequestSchema,
	restoreRedactedLines,
	StatusRequestSchema,
} from "@hunkyard/domain";
import { effectiveStatus } from "./finding-status";
import type { InteractionAccess } from "./interaction-access";
import { createMessaging } from "./messages";
import type { ReviewServiceDependencies } from "./ports";
import { createReconciliation } from "./reconciliation";
import { createRemediationService } from "./remediation";
import { createSerialQueue } from "./serial-queue";
import { createWalkthrough } from "./walkthrough";

const allowedTransitions: Record<FindingStatus, FindingStatus[]> = {
	open: ["investigating", "accepted", "dismissed", "fixed", "stale"],
	investigating: ["open", "accepted", "dismissed", "fixed", "stale"],
	accepted: ["open", "investigating", "fixed", "dismissed", "stale"],
	fixed: ["open", "reintroduced", "stale"],
	dismissed: ["open", "investigating", "reintroduced", "stale"],
	stale: ["open", "investigating", "reintroduced", "dismissed"],
	reintroduced: ["open", "investigating", "accepted", "fixed", "dismissed", "stale"],
};

const createInteractionAccess = (deps: ReviewServiceDependencies, writable: () => void): InteractionAccess => {
	const { store } = deps;
	return {
		serial: createSerialQueue(),
		writable,
		read: async (id) => {
			if (!(await store.get(id))) throw new Error("Session not found.");
			return store.interaction ? store.interaction(id) : emptyInteraction(id);
		},
		save: async (state) => {
			if (!store.saveInteraction) throw new Error("Durable interaction storage required.");
			const expected = state.revision;
			state.revision += 1;
			await store.saveInteraction(state, expected);
		},
		check: (state, revision) => {
			if (state.revision !== revision) throw new Error("Interaction revision conflict. Reload before changing it.");
		},
		run: async (id, runId) => {
			const latest = await store.get(id);
			if (latest && (latest.runId ?? latest.id) === runId) return latest;
			const found = (await store.runs?.(id))?.find((entry) => (entry.runId ?? entry.id) === runId);
			if (!found) throw new Error("Run not found in this session.");
			return found;
		},
	};
};

const unwrapPatch = (source: string, raw: string) => {
	const trimmed = raw.trim();
	const fenced = !source.trimStart().startsWith("```") && /^```[^\n]*\n[\s\S]*\n```$/.test(trimmed);
	const body = fenced ? trimmed.replace(/^```[^\n]*\n/, "").replace(/\n```$/, "") : raw.replace(/^\n+/, "");
	return source.endsWith("\n") && !body.endsWith("\n") ? `${body}\n` : body;
};

export const createInteractionService = (deps: ReviewServiceDependencies, writable: () => void) => {
	const access = createInteractionAccess(deps, writable);
	const { serial, read, save, check, run } = access;
	const { message, draft, stopAnswers } = createMessaging(deps, access);
	const remediation = createRemediationService(deps, access);

	const draftPatch = async (id: string, raw: unknown): Promise<Interaction> => {
		writable();
		const input = PatchDraftRequestSchema.parse(raw);
		if (!deps.patch) throw new Error("Patch adapter unavailable.");
		const session = await run(id, input.runId);
		const source = deps.patch.source(session, input.file);
		if (source.length > 50_000) throw new Error(`${input.file} exceeds the 50,000-character limit for automatic fix drafts.`);
		const finding = session.findings.find((entry) => entry.file === input.file && (!input.findingId || entry.id === input.findingId));
		if (input.findingId && !finding) throw new Error("Finding does not belong to this file and run.");
		const findingId = finding ? { findingId: finding.id } : {};
		const { state, replacement: drafted } = await draft(
			id,
			{
				revision: input.revision,
				runId: input.runId,
				...findingId,
				kind: "question",
				text: `Draft a suggested fix for ${input.file}.`,
				...(input.model ? { model: input.model } : {}),
			},
			{ file: input.file, source },
		);
		const replacement = restoreRedactedLines(source, unwrapPatch(source, drafted));
		return remediation.propose(id, { revision: state.revision, runId: input.runId, file: input.file, replacement, ...findingId });
	};

	const transition = (id: string, findingId: string, raw: unknown) =>
		serial(async () => {
			writable();
			const input = StatusRequestSchema.parse(raw);
			const state = await read(id);
			check(state, input.revision);
			const session = await run(id, input.runId);
			const finding = session.findings.find((entry) => entry.id === findingId);
			if (!finding) throw new Error("Finding not found in this run.");
			const from = effectiveStatus(state, input.runId, finding);
			if (from === input.status) return state;
			if (!allowedTransitions[from].includes(input.status))
				throw new Error(`Cannot transition ${from} to ${input.status}. Reopen the finding first.`);
			state.transitions.push({
				id: globalThis.crypto.randomUUID(),
				runId: input.runId,
				snapshotId: session.snapshot.id,
				findingId,
				from,
				to: input.status,
				actor: "user",
				note: input.note,
				...(input.reason ? { reason: input.reason } : {}),
				createdAt: new Date().toISOString(),
			});
			await save(state);
			return state;
		});

	const react = (id: string, messageId: string, raw: unknown) =>
		serial(async () => {
			writable();
			const input = ReactionRequestSchema.parse(raw);
			const state = await read(id);
			check(state, input.revision);
			const entry = state.messages.find((candidate) => candidate.id === messageId);
			if (!entry) throw new Error("Message not found.");
			entry.reactions = entry.reactions.includes(input.reaction)
				? entry.reactions.filter((value) => value !== input.reaction)
				: [...entry.reactions, input.reaction];
			await save(state);
			return state;
		});

	return {
		read,
		message,
		draftPatch,
		transition,
		react,
		walkthrough: createWalkthrough(deps, access),
		reconcile: createReconciliation(deps, access),
		...remediation,
		shutdown: async () => {
			stopAnswers();
			await serial(async () => {});
		},
	};
};
