import type { ReviewPolicyBundle } from "@hunkyard/domain";

export const scopedInstructions = (policy: ReviewPolicyBundle, files: string[]): string[] => {
	const global = policy.instructions.filter((text) => !text.startsWith("Repository advisory source "));
	const scoped = files.map((path) => {
		const refs = policy.fileRules?.find((rule) => rule.path === path)?.sourcePaths ?? [];
		return `Advisory rules applying only to ${JSON.stringify(path)} (later takes precedence):\n${refs
			.map((ref) => {
				const source = policy.sources.find((entry) => entry.path === ref);
				return `${ref}:\n${source?.content ?? ""}`;
			})
			.join("\n")}`;
	});
	return policy.fileRules ? [...scoped, ...global] : policy.instructions;
};
