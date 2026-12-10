const optionKinds: Record<string, "switch" | "value"> = {
	"--walkthrough": "switch",
	"--hub": "switch",
	"--allow-policy": "switch",
	"--allow-local-embeddings": "switch",
	"--expected-plan": "value",
	"--file": "value",
	"--policy": "value",
	"--semantic-model": "value",
	"--semantic-endpoint": "value",
	"--plugin": "value",
	"--allow-plugin-context": "switch",
	"--pr": "value",
	"--allow-github": "switch",
	"--profile": "value",
	"--agent-model": "value",
	"--agent-concurrency": "value",
	"--retries": "value",
	"--priority": "value",
	"--token-budget": "value",
	"--max-cost-usd": "value",
	"--review-options": "value",
	"--diagnostics": "value",
	"--verify": "switch",
	"--repo": "value",
	"--port": "value",
	"--json": "switch",
	"--no-browser": "switch",
	"--no-probe": "switch",
	"--bench": "switch",
	"--all-models": "switch",
	"--models": "value",
	"--allow-paid": "switch",
	"--inline": "switch",
	"--tui": "switch",
	"--staged": "switch",
	"--unstaged": "switch",
	"--working-tree": "switch",
	"--include-untracked": "switch",
	"--path": "value",
	"--branch": "value",
	"--from": "value",
	"--to": "value",
	"--rename-threshold": "value",
	"--provider": "value",
	"--endpoint": "value",
	"--model": "value",
	"--privacy": "value",
	"--allow-cloud": "switch",
	"--revoke-cloud": "switch",
	"--session": "value",
	"--format": "value",
	"--status": "value",
	"--include-open": "switch",
	"--revision": "value",
	"--recapture": "switch",
	"--include-source": "switch",
	"--before": "value",
	"--keep-latest": "value",
	"--temperature": "value",
	"--top-p": "value",
	"--context-window": "value",
	"--max-tokens": "value",
	"--max-review-tokens": "value",
	"--max-concurrency": "value",
	"--structured-output": "value",
	"--store-key": "switch",
	"--clear-key": "switch",
};

export type CliArgs = {
	command: string;
	list: string[];
	has: (flag: string) => boolean;
	value: (flag: string) => string | undefined;
	values: (flag: string) => string[];
};

const expandPullRequestReview = (args: string[]) => {
	if (args[0] !== "pr" || args[1] !== "review") return { command: args[0] ?? "open", list: args };
	const input = args[2];
	if (!input) throw new Error("Usage: hunkyard pr review NUMBER_OR_URL --allow-github");
	return { command: "review", list: [args[0], "--pr", input, ...args.slice(3)] };
};

export const readArgs = (argv: string[]): CliArgs => {
	const { command, list } = expandPullRequestReview(!argv[0] || argv[0].startsWith("-") ? ["open", ...argv] : argv);
	return {
		command,
		list,
		has: (flag) => list.includes(flag),
		value: (flag) => {
			const index = list.indexOf(flag);
			return index < 0 ? undefined : list[index + 1];
		},
		values: (flag) => list.flatMap((arg, index) => (arg === flag ? [list[index + 1] ?? ""] : [])),
	};
};

export const assertKnownOptions = ({ list }: CliArgs) => {
	for (let index = 1; index < list.length; index += 1) {
		const flag = list[index] ?? "";
		const kind = Object.hasOwn(optionKinds, flag) ? optionKinds[flag] : undefined;
		if (!kind) throw new Error(`Unknown option: ${flag}`);
		if (kind === "switch") continue;
		if (!list[index + 1] || list[index + 1]?.startsWith("--")) throw new Error(`Missing value for ${flag}`);
		index += 1;
	}
};
