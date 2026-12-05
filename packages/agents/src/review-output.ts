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

/** Parses a response and corrects line drift; validation is separate so a repair can describe each finding. */
export const parseFindings = (snapshot: ReviewSnapshot, raw: string | null, shown: ReadonlySet<string>) => {
	if (typeof raw !== "string") throw new Error("Missing structured response.");
	return correctCitations(snapshot, ReviewOutputSchema.parse(JSON.parse(raw)).findings, shown);
};

export const validateShownFindings = (snapshot: ReviewSnapshot, findings: FindingDraft[], shown: ReadonlySet<string>) => {
	validateFindings(snapshot, findings);
	if (findings.some((finding) => !shown.has(finding.file)))
		throw new FindingValidationError("omitted-source", "Model cited a source it was not shown.");
	return findings;
};
