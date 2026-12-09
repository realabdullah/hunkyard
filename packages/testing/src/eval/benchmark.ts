import type { SecretResolver } from "@hunkyard/agents";
import type { ModelTarget } from "@hunkyard/domain";
import { isCached } from "./fetch";
import type { RubricJudge } from "./judge";
import type { EvalCase, EvalLanguage } from "./manifest";
import { runEvalCase } from "./run";
import { type CaseResult, groupBy } from "./scoring";

export type EvalSelection = { languages: EvalLanguage[]; kinds: EvalCase["kind"][]; ids: string[]; limit?: number | undefined };

/** Applies filters, then (with a limit) takes cases round-robin across languages so a pilot still spans the set. */
export const selectCases = (cases: EvalCase[], selection: EvalSelection) => {
	const chosen = cases.filter(
		(item) =>
			(!selection.languages.length || selection.languages.includes(item.language)) &&
			(!selection.kinds.length || selection.kinds.includes(item.kind)) &&
			(!selection.ids.length || selection.ids.includes(item.id)),
	);
	if (selection.limit === undefined) return chosen;
	const queues = [...groupBy(chosen, (item) => item.language).values()];
	const picked: EvalCase[] = [];
	for (let round = 0; picked.length < Math.min(selection.limit, chosen.length); round += 1)
		for (const queue of queues) {
			const item = queue[round];
			if (item && picked.length < selection.limit) picked.push(item);
		}
	return picked;
};

export const runEvalBenchmark = async (input: {
	cases: EvalCase[];
	cache: string;
	target: (item: EvalCase) => ModelTarget;
	profiles: ("quick" | "standard" | "deep")[];
	verify: boolean;
	judge?: RubricJudge | undefined;
	resolveSecret?: SecretResolver | undefined;
	concurrency?: number | undefined;
	onResult?: (result: CaseResult) => void;
}) => {
	const missing = [];
	for (const item of input.cases) if (!(await isCached(input.cache, item))) missing.push(item.id);
	if (missing.length) throw new Error(`Not fetched: ${missing.join(", ")}. Run \`pnpm benchmark eval fetch\` first.`);
	const tasks = input.profiles.flatMap((profile) => input.cases.map((item) => ({ profile, item })));
	const results = new Array<CaseResult>(tasks.length);
	const limit = Math.min(Math.max(1, input.concurrency ?? 1), Math.max(1, tasks.length));
	let next = 0;
	const worker = async () => {
		while (next < tasks.length) {
			const index = next;
			next += 1;
			const task = tasks[index];
			if (!task) return;
			const result = await runEvalCase(task.item, {
				cache: input.cache,
				target: input.target,
				profile: task.profile,
				verify: input.verify,
				judge: input.judge,
				resolveSecret: input.resolveSecret,
			});
			results[index] = result;
			input.onResult?.(result);
		}
	};
	await Promise.all(Array.from({ length: limit }, worker));
	return results;
};
