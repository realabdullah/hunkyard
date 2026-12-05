import { type Interaction, WalkthroughRequestSchema } from "@hunkyard/domain";
import type { InteractionAccess } from "./interaction-access";
import type { ReviewServiceDependencies } from "./ports";

type Request = ReturnType<typeof WalkthroughRequestSchema.parse>;
type Pass = Interaction["walkthrough"];
type Handler<Action extends Request["action"]> = (pass: Pass, input: Extract<Request, { action: Action }>, now: string) => boolean;

/** Each handler updates the pass and says whether anything changed. */
const handlers: { [Action in Request["action"]]: Handler<Action> } = {
	"remove-note": (pass, input) => {
		if (!pass.notes.some((note) => note.id === input.noteId)) throw new Error("Note not found.");
		pass.notes = pass.notes.filter((note) => note.id !== input.noteId);
		return true;
	},
	review: (pass, input, now) => {
		const same = (entry: { snapshotId: string; path: string }) => entry.snapshotId === input.snapshotId && entry.path === input.path;
		if (pass.reviewed.some(same) === input.reviewed) return false;
		pass.reviewed = input.reviewed
			? [...pass.reviewed, { snapshotId: input.snapshotId, path: input.path, at: now }]
			: pass.reviewed.filter((entry) => !same(entry));
		return true;
	},
	note: (pass, input, now) => {
		const { snapshotId, path, side, line, text } = input;
		pass.notes.push({ id: globalThis.crypto.randomUUID(), snapshotId, path, side, line, text, createdAt: now });
		return true;
	},
	verdict: (pass, input, now) => {
		const { snapshotId, decision, handoff } = input;
		pass.verdicts.push({ id: globalThis.crypto.randomUUID(), snapshotId, decision, handoff, createdAt: now });
		return true;
	},
};

const snapshotOf = async (deps: ReviewServiceDependencies, id: string, snapshotId: string) => {
	const latest = await deps.store.get(id);
	const sessions = [...(latest ? [latest] : []), ...((await deps.store.runs?.(id)) ?? [])];
	const found = sessions.find((entry) => entry.snapshot.id === snapshotId)?.snapshot;
	if (!found) throw new Error("Snapshot not found in this session.");
	return found;
};

const assertInSnapshot = async (deps: ReviewServiceDependencies, id: string, input: Request) => {
	if (!("snapshotId" in input)) return;
	const snapshot = await snapshotOf(deps, id, input.snapshotId);
	if ("path" in input && !snapshot.files.includes(input.path)) throw new Error("File is not part of this snapshot.");
};

/** Records the reviewer's own walkthrough: reviewed files, line notes and verdicts. */
const recordWalkthrough = async (deps: ReviewServiceDependencies, { writable, read, check, save }: InteractionAccess, id: string, raw: unknown) => {
	writable();
	const input = WalkthroughRequestSchema.parse(raw);
	const state = await read(id);
	check(state, input.revision);
	await assertInSnapshot(deps, id, input);
	const handle = handlers[input.action] as Handler<Request["action"]>;
	if (!handle(state.walkthrough, input, new Date().toISOString())) return state;
	await save(state);
	return state;
};

export const createWalkthrough = (deps: ReviewServiceDependencies, access: InteractionAccess) => {
	return (id: string, raw: unknown) => access.serial(() => recordWalkthrough(deps, access, id, raw));
};
