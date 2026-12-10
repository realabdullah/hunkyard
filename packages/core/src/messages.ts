import { type Interaction, MessageRequestSchema, type ModelTarget, type ReviewSession } from "@hunkyard/domain";
import type { InteractionAccess } from "./interaction-access";
import type { ReviewServiceDependencies } from "./ports";

type Request = ReturnType<typeof MessageRequestSchema.parse>;
type Message = Interaction["messages"][number];
type SavedQuestion = { state: Interaction; entry: Message; session: ReviewSession };

export const createMessaging = (deps: ReviewServiceDependencies, access: InteractionAccess) => {
	const { serial, writable, read, save, check, run } = access;
	const pending = new Set<AbortController>();

	const assertThreadReferences = async (id: string, input: Request, state: Interaction, session: ReviewSession) => {
		if (input.findingId && !session.findings.some((finding) => finding.id === input.findingId)) throw new Error("Finding not found in this run.");
		const sameThread = (entry: Message) => entry.id === input.parentId && entry.runId === input.runId && entry.findingId === input.findingId;
		if (input.parentId && !state.messages.some(sameThread)) throw new Error("Reply parent must belong to the same thread.");
		for (const citation of input.citations) {
			const cited = await run(id, citation.runId);
			if (cited.snapshot.id !== citation.snapshotId || !cited.findings.some((finding) => finding.id === citation.findingId))
				throw new Error("Citation does not identify retained evidence.");
		}
	};

	const saveUserMessage = (id: string, input: Request, controller: AbortController) =>
		serial(async (): Promise<SavedQuestion> => {
			writable();
			if (input.kind === "question" && pending.size) throw new Error("A conversation answer is already active.");
			const state = await read(id);
			check(state, input.revision);
			const session = await run(id, input.runId);
			await assertThreadReferences(id, input, state, session);
			const entry: Message = {
				id: globalThis.crypto.randomUUID(),
				runId: input.runId,
				snapshotId: session.snapshot.id,
				...(input.findingId ? { findingId: input.findingId } : {}),
				...(input.parentId ? { parentId: input.parentId } : {}),
				actor: "user",
				kind: input.kind,
				text: input.text,
				citations: input.citations,
				createdAt: new Date().toISOString(),
				reactions: [],
			};
			state.messages.push(entry);
			await save(state);
			if (input.kind === "question") pending.add(controller);
			return { state, entry, session };
		});

	const saveAnswer = (id: string, question: Message, response: { text: string; target: ModelTarget }) =>
		serial(async () => {
			writable();
			const state = await read(id);
			const text = response.text.trim();
			if (!text || text.length > 8000) throw new Error("Model answer exceeded the conversation contract. Question remains saved.");
			const { provider, model, endpoint, privacy } = response.target;
			state.messages.push({
				...question,
				id: globalThis.crypto.randomUUID(),
				parentId: question.id,
				actor: "assistant",
				kind: "answer",
				text,
				createdAt: new Date().toISOString(),
				target: { provider, model, endpoint, privacy },
				reactions: [],
			});
			await save(state);
			return state;
		});

	const answerQuestion = async (
		id: string,
		saved: SavedQuestion,
		{
			controller,
			model,
			onDelta,
			cancel,
		}: { controller: AbortController; model?: string | undefined; onDelta?: ((text: string) => void) | undefined; cancel?: AbortSignal | undefined },
	) => {
		const stop = () => controller.abort();
		cancel?.addEventListener("abort", stop, { once: true });
		if (cancel?.aborted) stop();
		try {
			writable();
			if (!deps.respond) throw new Error("Question saved. Model conversations are unavailable.");
			const response = await deps.respond({
				session: saved.session,
				state: saved.state,
				message: saved.entry,
				model,
				signal: controller.signal,
				onDelta,
			});
			return await saveAnswer(id, saved.entry, response);
		} finally {
			cancel?.removeEventListener("abort", stop);
			pending.delete(controller);
		}
	};

	/** `onDelta` receives the answer live; only the validated whole is saved. `cancel` stops the model call, never the saved question. */
	const message = async (id: string, raw: unknown, onDelta?: (text: string) => void, cancel?: AbortSignal) => {
		const input = MessageRequestSchema.parse(raw);
		if (input.kind === "question" && pending.size)
			throw new Error("A conversation answer is already active. Wait for it before another model question.");
		const controller = new AbortController();
		const saved = await saveUserMessage(id, input, controller);
		if (input.kind !== "question") return saved.state;
		return answerQuestion(id, saved, { controller, model: input.model, onDelta, cancel });
	};

	const draft = async (
		id: string,
		raw: unknown,
		patchSource: { file: string; source: string },
	): Promise<{ state: Interaction; replacement: string }> => {
		const input = MessageRequestSchema.parse(raw);
		if (pending.size) throw new Error("A conversation answer is already active. Wait for it before another model question.");
		const controller = new AbortController();
		const saved = await saveUserMessage(id, input, controller);
		try {
			writable();
			if (!deps.respond) throw new Error("Question saved. Model conversations are unavailable.");
			const response = await deps.respond({
				session: saved.session,
				state: saved.state,
				message: saved.entry,
				model: input.model,
				signal: controller.signal,
				patchSource,
			});
			if (!response.text.trim() || response.text.length > 50_000)
				throw new Error("Drafted fix is missing or exceeded the 50,000-character patch limit.");
			const state = await saveAnswer(id, saved.entry, { text: `Drafted a suggested fix for ${patchSource.file}.`, target: response.target });
			return { state, replacement: response.text };
		} finally {
			pending.delete(controller);
		}
	};

	const stopAnswers = () => {
		for (const controller of pending) controller.abort();
	};

	return { message, draft, stopAnswers };
};
