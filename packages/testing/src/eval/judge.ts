import { createModelGateway, type SecretResolver } from "@hunkyard/agents";
import { type ModelTarget, OllamaChatSchema, OpenAIChatSchema } from "@hunkyard/domain";
import { z } from "zod";
import type { BugCase } from "./manifest";
import type { EvalFinding, JudgeVerdict } from "./scoring";

const rubric = [
	'You grade one code-review finding against one known, confirmed bug. Answer with JSON only: {"verdict": "match" | "partial" | "miss"}.',
	"- match: the finding names the same defect: the same faulty behaviour or root cause the known bug describes, even in other words.",
	"- partial: the finding points at the right code but describes a different, vaguer or only adjacent problem.",
	"- miss: the finding is about something else.",
	"Judge the explanation, not the severity, style or proposed fix. Do not reward a finding for sitting at the right line.",
].join("\n");

const VerdictSchema = z.object({ verdict: z.enum(["match", "partial", "miss"]) });

const replyText = (target: ModelTarget, reply: unknown) =>
	target.provider === "ollama" ? OllamaChatSchema.parse(reply).message.content : (OpenAIChatSchema.parse(reply).choices[0]?.message.content ?? "");

const parseVerdict = (text: string): JudgeVerdict => {
	const start = text.indexOf("{");
	const end = text.lastIndexOf("}");
	if (start < 0 || end < start) throw new Error("Judge reply contained no JSON object.");
	return VerdictSchema.parse(JSON.parse(text.slice(start, end + 1))).verdict;
};

export const createRubricJudge = (target: ModelTarget, resolveSecret?: SecretResolver) => {
	const gateway = createModelGateway({ resolveSecret });
	return async (bug: BugCase["bug"], finding: EvalFinding, signal: AbortSignal): Promise<JudgeVerdict> => {
		const messages = [
			{ role: "system", content: rubric },
			{
				role: "user",
				content: JSON.stringify({
					knownBug: { file: bug.file, lines: [bug.startLine, bug.endLine], description: bug.description },
					finding: { file: finding.file, line: finding.line, title: finding.title, explanation: finding.explanation },
				}),
			},
		];
		const path = target.provider === "ollama" ? "/api/chat" : "/v1/chat/completions";
		const body = {
			model: target.model,
			messages,
			stream: false,
			temperature: 0,
			...(target.provider === "deepseek" ? { thinking: { type: "disabled" }, response_format: { type: "json_object" } } : {}),
		};
		const reply = await gateway.request(target, path, body, signal);
		return parseVerdict(replyText(target, reply));
	};
};
export type RubricJudge = ReturnType<typeof createRubricJudge>;
