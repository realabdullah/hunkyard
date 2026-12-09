import { type FindingDraft, isAgentCliProvider, isHostedProvider, redactSecrets, sameRootCause } from "@hunkyard/domain";
import { chatBody, verifierOutputSchema } from "./requests";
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
import { type Repair, type ReviewMessage, reviewMessages, reviewPrompt, withPlugin } from "./review-prompt";
import { citationRepairFeedback, repairResponseLimit } from "./review-repair";
import { runToolLoop } from "./tool-loop";
import { createModelGateway, type ModelTransport, type SecretResolver, validateTarget } from "./transport";

type ReviewRun = {
	input: ReviewInput;
	gateway: ReturnType<typeof createModelGateway>;
	onRejected: ((output: RejectedReviewOutput) => Promise<void>) | undefined;
	prompt: string;
	shown: ReadonlySet<string>;
	deadline: AbortSignal;
	reservedTokens: number;
};

const defaultMaxToolCalls = 4;

const messageBytes = (message: ReviewMessage) =>
	Buffer.byteLength(message.content ?? "") + (message.tool_calls ? Buffer.byteLength(JSON.stringify(message.tool_calls)) : 0) + 32;

const reserveRequest = (run: ReviewRun, messages: ReviewMessage[]) => {
	const { target, reserve } = run.input;
	// UTF-8 bytes are a conservative planning bound, not a tokenizer-specific estimate.
	const inputBound = messages.reduce((total, message) => total + messageBytes(message), 64);
	const requestBound = inputBound + target.maxTokens;
	if (requestBound > (target.contextWindow ?? 128_000))
		throw new Error("Review exceeds the configured context-window hint. No source is silently truncated.");
	if (run.reservedTokens + requestBound > (target.maxReviewTokens ?? 400_000))
		throw new Error("Review token budget exhausted before another model request.");
	reserve?.(inputBound, target.maxTokens);
	run.reservedTokens += requestBound;
};

const requestModel = async (run: ReviewRun, messages: ReviewMessage[], attempt: number, useCliMcp = false) => {
	const { target, onProgress, onUsage, tools, maxToolCalls, onToolCall } = run.input;
	reserveRequest(run, messages);
	await onProgress?.({ stage: attempt ? "repair" : "request", attempt: attempt + 1 });
	const path = target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions";
	const mcp = useCliMcp && tools ? { tools, maxCalls: maxToolCalls ?? defaultMaxToolCalls, onToolCall } : undefined;
	const schema = run.input.candidates && target.structuredOutput === "schema" ? verifierOutputSchema : undefined;
	const response = await run.gateway.request(target, path, chatBody(target, messages, target.maxTokens, schema), run.deadline, mcp);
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

const repairFeedback = (run: ReviewRun, parsed: FindingDraft[] | undefined) => {
	if (run.input.candidates)
		return 'Return JSON ONLY as {"accepted":[...]} listing integer indices of supported candidates (or {"accepted":[]} if none).';
	if (parsed) return citationRepairFeedback(run.input.snapshot, parsed, run.shown);
	return "Return the required JSON object with a findings array and all required fields.";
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
	const feedback = repairFeedback(run, parsed);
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

const validateOrReject = async (run: ReviewRun, attempt: number, raw: string | null) => {
	let parsed: FindingDraft[] | undefined;
	try {
		parsed = parseFindings(run.input.snapshot, raw, run.shown, run.input.candidates);
		return { ok: true as const, findings: validateShownFindings(run.input.snapshot, parsed, run.shown) };
	} catch (error) {
		return { ok: false as const, repair: await rejectAttempt(run, attempt, raw, parsed, error) };
	}
};

const requestSingleShot = async (run: ReviewRun, useCliMcp = false) => {
	const { agentId, candidates } = run.input;
	let repair: Repair | undefined;
	for (let attempt = 0; attempt < 2; attempt += 1) {
		run.deadline.throwIfAborted();
		const messages = reviewMessages({ agentId, prompt: run.prompt, candidates, hasTools: useCliMcp && Boolean(run.input.tools), repair });
		const raw = await requestModel(run, messages, attempt, useCliMcp && attempt === 0);
		const checked = await validateOrReject(run, attempt, raw);
		if (checked.ok) return checked.findings;
		repair = checked.repair;
	}
	throw new Error("Model review failed.");
};

const isToolUnsupportedError = (target: ReviewInput["target"], error: unknown) =>
	!isHostedProvider(target.provider) &&
	!isAgentCliProvider(target.provider) &&
	error instanceof Error &&
	/HTTP 400|HTTP 422|tool/i.test(error.message);

/** multi-pass voting fallback for local models that reject native tool calling: keep findings corroborated across 2 diff orderings. */
const localMultiPassVote = async (run: ReviewRun) => {
	const pass1 = await requestSingleShot(run, false);
	if (!pass1.length) return [];
	const reversed = reviewPrompt({ ...run.input, reverseFiles: true });
	if (!reversed) return pass1;
	const pass2 = await requestSingleShot({ ...run, prompt: reversed.prompt, shown: reversed.shown }, false);
	return pass1.filter((finding) => pass2.some((other) => sameRootCause(finding, other)));
};

const requestWithApiTools = async (run: ReviewRun) => {
	const { agentId, candidates, target, tools, maxToolCalls, onProgress, onUsage, onToolCall } = run.input;
	if (!tools) return requestSingleShot(run, false);
	const initial = reviewMessages({ agentId, prompt: run.prompt, candidates, hasTools: true });
	let loopResult: { raw: string | null; messages: ReviewMessage[] };
	try {
		loopResult = await runToolLoop(
			{
				target,
				tools,
				maxCalls: maxToolCalls ?? defaultMaxToolCalls,
				deadline: run.deadline,
				schema: candidates && target.structuredOutput === "schema" ? verifierOutputSchema : undefined,
				reserve: (messages) => reserveRequest(run, messages),
				request: (path, body) => run.gateway.request(target, path, body, run.deadline),
				onUsage,
				onProgress,
				onToolCall,
			},
			initial,
		);
	} catch (error) {
		if (isToolUnsupportedError(target, error)) return localMultiPassVote(run);
		throw error;
	}
	const raw = loopResult.raw ?? (await requestModel(run, loopResult.messages, 0, false));
	const checked = await validateOrReject(run, 0, raw);
	if (checked.ok) return checked.findings;
	const repairMessages = reviewMessages({ agentId, prompt: run.prompt, candidates, hasTools: false, repair: checked.repair });
	const repaired = await requestModel(run, repairMessages, 1, false);
	const rechecked = await validateOrReject(run, 1, repaired);
	if (rechecked.ok) return rechecked.findings;
	throw new Error("Model review failed.");
};

const requestFindings = async (run: ReviewRun) => {
	const { target, tools } = run.input;
	if (!tools) return requestSingleShot(run, false);
	if (isAgentCliProvider(target.provider)) return requestSingleShot(run, true);
	return requestWithApiTools(run);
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
