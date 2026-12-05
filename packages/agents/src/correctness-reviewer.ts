import { type FindingDraft, redactSecrets } from "@hunkyard/domain";
import { chatBody } from "./requests";
import type { ReviewAgent, ReviewInput } from "./review-agent";
import {
	outputRejection,
	parseFindings,
	type RejectedReviewOutput,
	rejectionText,
	reportedUsage,
	responseText,
	validateShownFindings,
} from "./review-output";
import { type Repair, reviewMessages, reviewPrompt, withPlugin } from "./review-prompt";
import { citationRepairFeedback, repairResponseLimit } from "./review-repair";
import { createModelGateway, type ModelTransport, type SecretResolver, validateTarget } from "./transport";

type Message = { role: string; content: string };
type ReviewRun = {
	input: ReviewInput;
	gateway: ReturnType<typeof createModelGateway>;
	onRejected: ((output: RejectedReviewOutput) => Promise<void>) | undefined;
	prompt: string;
	shown: ReadonlySet<string>;
	deadline: AbortSignal;
	reservedTokens: number;
};

const reserveRequest = (run: ReviewRun, messages: Message[]) => {
	const { target, reserve } = run.input;
	// UTF-8 bytes are a conservative planning bound, not a tokenizer-specific estimate.
	const inputBound = messages.reduce((total, message) => total + Buffer.byteLength(message.content) + 32, 64);
	const requestBound = inputBound + target.maxTokens;
	if (requestBound > (target.contextWindow ?? 128_000))
		throw new Error("Review exceeds the configured context-window hint. No source is silently truncated.");
	if (run.reservedTokens + requestBound > (target.maxReviewTokens ?? 400_000))
		throw new Error("Review token budget exhausted before another model request.");
	reserve?.(inputBound, target.maxTokens);
	run.reservedTokens += requestBound;
};

const requestModel = async (run: ReviewRun, messages: Message[], attempt: number) => {
	const { target, onProgress, onUsage } = run.input;
	reserveRequest(run, messages);
	await onProgress?.({ stage: attempt ? "repair" : "request", attempt: attempt + 1 });
	const path = target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions";
	const response = await run.gateway.request(target, path, chatBody(target, messages, target.maxTokens), run.deadline);
	onUsage?.(...reportedUsage(response, target.provider));
	await onProgress?.({ stage: "response", attempt: attempt + 1 });
	return responseText(response, target.provider);
};

const recordRejection = async (run: ReviewRun, output: RejectedReviewOutput) => {
	if (!run.onRejected) return;
	try {
		await run.onRejected(output);
	} catch {
		// A diagnostics failure must not replace the validation failure.
		console.warn("Local review diagnostics could not be saved.");
	}
};

/** Records a rejected response and returns the repair request; the second rejection is final. */
const rejectAttempt = async (
	run: ReviewRun,
	attempt: number,
	raw: string | null,
	parsed: FindingDraft[] | undefined,
	error: unknown,
): Promise<Repair> => {
	const { snapshot, target } = run.input;
	const rejection = outputRejection(error);
	const previousResponse = typeof raw === "string" && Buffer.byteLength(raw) <= repairResponseLimit ? redactSecrets(raw) : undefined;
	const feedback = parsed
		? citationRepairFeedback(snapshot, parsed, run.shown)
		: "Return the required JSON object with a findings array and all required fields.";
	await recordRejection(run, {
		snapshotId: snapshot.id,
		diffHash: snapshot.diffHash,
		attempt: attempt + 1,
		category: rejection,
		provider: target.provider,
		model: target.model,
		response: raw,
		feedback,
	});
	if (attempt === 1) throw new Error(`Model output failed validation after one repair: ${rejectionText[rejection]}.`);
	return { rejection, feedback, previousResponse };
};

const requestFindings = async (run: ReviewRun) => {
	const { snapshot, agentId } = run.input;
	let repair: Repair | undefined;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		run.deadline.throwIfAborted();
		const raw = await requestModel(run, reviewMessages(agentId, run.prompt, repair), attempt);
		let parsed: FindingDraft[] | undefined;
		try {
			parsed = parseFindings(snapshot, raw, run.shown);
			return validateShownFindings(snapshot, parsed, run.shown);
		} catch (error) {
			repair = await rejectAttempt(run, attempt, raw, parsed, error);
		}
	}
	throw new Error("Model review failed.");
};

export const createCorrectnessReviewer = ({
	transport,
	resolveSecret,
	onRejected,
}: {
	transport?: ModelTransport | undefined;
	resolveSecret?: SecretResolver | undefined;
	onRejected?: ((output: RejectedReviewOutput) => Promise<void>) | undefined;
} = {}): ReviewAgent => {
	const gateway = createModelGateway({ transport, resolveSecret });
	return {
		review: async (request) => {
			const input = { ...request, ...withPlugin(request.plugin, request.instructions, request.context) };
			validateTarget(input.target);
			const deadline = AbortSignal.any([input.signal, AbortSignal.timeout(input.target.timeoutMs)]);
			const prompt = reviewPrompt(input);
			if (!prompt) return [];
			return requestFindings({ input, gateway, onRejected, prompt: prompt.prompt, shown: prompt.shown, deadline, reservedTokens: 0 });
		},
	};
};
