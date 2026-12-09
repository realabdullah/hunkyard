import {
	type FindingDraft,
	FindingValidationError,
	type ModelTarget,
	OllamaChatSchema,
	OllamaUsageSchema,
	OpenAIChatSchema,
	OpenAIUsageSchema,
	type OutputRejection,
	ReviewOutputSchema,
	type ReviewSnapshot,
	validateFindings,
} from "@hunkyard/domain";
import { correctCitations } from "./citation-correction";

/** Generic wording for a rejected response; it never echoes model text, so it is safe to persist. */
export const rejectionText: Record<OutputRejection, string> = {
	schema: "response was not valid findings JSON",
	"outside-changed-lines": "a finding cited a line outside the changed source",
	"evidence-mismatch": "evidence was not an exact excerpt of the cited line",
	"omitted-source": "a finding cited an omitted or excluded source",
};

/** Maps a validation failure to its category; anything unrecognised is a schema failure. */
export const outputRejection = (error: unknown): OutputRejection => (error instanceof FindingValidationError ? error.rejection : "schema");

export type RejectedReviewOutput = {
	snapshotId: string;
	diffHash: string;
	attempt: number;
	category: OutputRejection;
	provider: ModelTarget["provider"];
	model: string;
	response: string | null;
	feedback: string;
};

const tokenLimitReached = "Model output reached the token limit. Increase the configured limit.";

/** The answer text of a chat response, or null when the response is not a chat envelope. */
export const responseText = (response: unknown, provider: ModelTarget["provider"]) => {
	if (provider === "ollama") {
		const envelope = OllamaChatSchema.safeParse(response);
		if (!envelope.success) return null;
		if (envelope.data.done_reason === "length") throw new Error(tokenLimitReached);
		return envelope.data.message.content;
	}
	const envelope = OpenAIChatSchema.safeParse(response);
	if (!envelope.success) return null;
	const choice = envelope.data.choices[0];
	if (choice?.finish_reason === "length") throw new Error(tokenLimitReached);
	return choice?.message.content ?? null;
};

export const reportedUsage = (response: unknown, provider: ModelTarget["provider"]): [number | undefined, number | undefined] => {
	if (provider === "ollama") {
		const usage = OllamaUsageSchema.safeParse(response);
		return usage.success ? [usage.data.prompt_eval_count, usage.data.eval_count] : [undefined, undefined];
	}
	const usage = OpenAIUsageSchema.safeParse(response).data?.usage;
	return [usage?.prompt_tokens, usage?.completion_tokens];
};

export type ModelToolCall = {
	id: string;
	name: string;
	args: Record<string, unknown>;
	raw: unknown;
};

const parseToolArgs = (raw: string | Record<string, unknown>): Record<string, unknown> => {
	if (typeof raw !== "string") return raw;
	try {
		const parsed: unknown = JSON.parse(raw);
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
	} catch {
		return {};
	}
};

/** extracts requested tool calls from an OpenAI or Ollama chat envelope. */
export const responseToolCalls = (response: unknown, provider: ModelTarget["provider"]): ModelToolCall[] => {
	if (provider === "ollama") {
		const envelope = OllamaChatSchema.safeParse(response);
		const calls = envelope.success ? envelope.data.message.tool_calls : undefined;
		return (calls ?? []).map((call, index) => ({
			id: `ollama-call-${index}`,
			name: call.function.name,
			args: parseToolArgs(call.function.arguments),
			raw: call,
		}));
	}
	const envelope = OpenAIChatSchema.safeParse(response);
	const calls = envelope.success ? envelope.data.choices[0]?.message.tool_calls : undefined;
	return (calls ?? []).map((call) => ({
		id: call.id,
		name: call.function.name,
		args: parseToolArgs(call.function.arguments),
		raw: call,
	}));
};

const unfenceJson = (text: string) => {
	const trimmed = text.trim();
	const fenced = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(trimmed);
	return fenced?.[1] ?? trimmed;
};

const parseAcceptedIndices = (parsed: unknown, candidates: FindingDraft[]): FindingDraft[] | null => {
	if (!parsed || typeof parsed !== "object" || !("accepted" in parsed)) return null;
	const accepted = (parsed as { accepted?: unknown }).accepted;
	if (!Array.isArray(accepted)) throw new Error("Verifier accepted field must be an array of candidate indices.");
	const seen = new Set<number>();
	const selected: FindingDraft[] = [];
	for (const value of accepted) {
		if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value >= candidates.length)
			throw new Error("Verifier returned an out-of-range candidate index.");
		if (seen.has(value)) continue;
		seen.add(value);
		const candidate = candidates[value];
		if (candidate) selected.push(candidate);
	}
	return selected;
};

/** Parses a response and corrects line drift; verifier responses may return accepted candidate indices. */
export const parseFindings = (snapshot: ReviewSnapshot, raw: string | null, shown: ReadonlySet<string>, candidates?: FindingDraft[] | undefined) => {
	if (typeof raw !== "string") throw new Error("Missing structured response.");
	const parsed: unknown = JSON.parse(unfenceJson(raw));
	if (candidates) {
		const selected = parseAcceptedIndices(parsed, candidates);
		if (selected) return selected;
	}
	return correctCitations(snapshot, ReviewOutputSchema.parse(parsed).findings, shown);
};

export const validateShownFindings = (snapshot: ReviewSnapshot, findings: FindingDraft[], shown: ReadonlySet<string>) => {
	validateFindings(snapshot, findings);
	if (findings.some((finding) => !shown.has(finding.file)))
		throw new FindingValidationError("omitted-source", "Model cited a source it was not shown.");
	return findings;
};
