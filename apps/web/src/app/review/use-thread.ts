import { AnswerFrameSchema, type Interaction } from "@hunkyard/domain";
import { useCallback, useEffect, useRef, useState } from "react";
import { useToast } from "../../system";
import { errorMessage } from "../api/client";
import { latestRevision } from "../api/endpoints";
import { type MessageDraft, postMessage, reactToMessage } from "../api/review-actions";
import { openStream, sseFrames } from "../api/stream";

export type Message = Interaction["messages"][number];
export type Outgoing = { text: string; kind: MessageDraft["kind"]; answer: string };

type ThreadArgs = { sessionId: string; runId: string; findingId: string | null; interaction: Interaction; reload: () => Promise<void> };

/** Reads the answer as the model writes it; `done` means the question and answer are saved. */
const readAnswer = async (body: ReadableStream<Uint8Array>, onText: (text: string) => void) => {
	let text = "";
	for await (const { event, data } of sseFrames(body)) {
		if (event === "done") return;
		const frame = AnswerFrameSchema.parse(JSON.parse(data));
		if (event === "error") throw new Error(frame.title ?? "The model couldn’t answer.");
		text += frame.text ?? "";
		onText(text);
	}
	throw new Error("The answer stopped early. Your question is saved.");
};

/** A discussion about one finding, or the whole review: questions answered by the model as it writes, and notes kept locally. */
export const useThread = ({ sessionId, runId, findingId, interaction, reload }: ThreadArgs) => {
	const [outgoing, setOutgoing] = useState<Outgoing | null>(null);
	const stopper = useRef<AbortController | null>(null);
	const toast = useToast();
	const messages = interaction.messages.filter(
		(message) => message.runId === runId && (message.findingId ?? null) === findingId && !message.text.startsWith("Draft a suggested fix for "),
	);

	useEffect(() => () => stopper.current?.abort(), []);

	const ask = useCallback(
		async (text: string) => {
			const controller = new AbortController();
			stopper.current = controller;
			const body = await openStream(`/sessions/${sessionId}/messages/stream`, controller.signal, {
				revision: await latestRevision(sessionId),
				runId,
				text,
				kind: "question",
				...(findingId ? { findingId } : {}),
			});
			await readAnswer(body, (answer) => setOutgoing((current) => current && { ...current, answer }));
		},
		[findingId, runId, sessionId],
	);

	const send = useCallback(
		async (text: string, kind: Outgoing["kind"]) => {
			setOutgoing({ text, kind, answer: "" });
			try {
				if (kind === "question") await ask(text);
				else await postMessage(sessionId, { runId, text, kind, ...(findingId ? { findingId } : {}) });
				return true;
			} catch (cause) {
				if (stopper.current?.signal.aborted) return true;
				console.warn("Discussion message failed", cause);
				toast({
					title: kind === "question" ? "No answer this time" : "Couldn’t save the note",
					description: errorMessage(cause, "Try again."),
					tone: "high",
				});
				return false;
			} finally {
				stopper.current = null;
				await reload();
				setOutgoing(null);
			}
		},
		[ask, findingId, reload, runId, sessionId, toast],
	);

	const react = useCallback(
		(message: Message, reaction: "helpful" | "disagree") =>
			reactToMessage(sessionId, message.id, reaction)
				.then(reload)
				.catch((cause) => toast({ title: "Couldn’t save that", description: errorMessage(cause, "Try again."), tone: "high" })),
		[reload, sessionId, toast],
	);

	return { messages, outgoing, send, stop: () => stopper.current?.abort(), react };
};

export type ThreadState = ReturnType<typeof useThread>;
