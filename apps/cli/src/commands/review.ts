import { CaptureRequestSchema } from "@hunkyard/domain";
import type { CliArgs } from "../args";
import { type Command, printJson } from "../command";
import { openRepository, withRuntime } from "../repository";
import { openWorkspace } from "../workspace-server";
import { requireSession } from "./history";
import { type ReviewInput, runReview } from "./review-session";

const captureKinds: [string, string][] = [
	["--unstaged", "unstaged"],
	["--working-tree", "working-tree"],
	["--branch", "branch"],
	["--from", "commit-range"],
];

const assertDisplayFlags = (has: CliArgs["has"]) => {
	if (has("--inline") && has("--tui")) throw new Error("Choose either --inline or --tui, not both.");
	if (has("--json") && (has("--inline") || has("--tui"))) throw new Error("--json cannot be combined with --inline or --tui.");
	if (has("--walkthrough") && (has("--inline") || has("--tui"))) throw new Error("--walkthrough does not support --inline or --tui.");
};

const assertReviewFlags = ({ command, has, values }: CliArgs) => {
	if (command === "review" && ["--staged", "--unstaged", "--working-tree", "--branch", "--from", "--pr"].filter(has).length !== 1)
		throw new Error(
			"Choose exactly one review scope: --staged, --unstaged, --working-tree, --branch REF, --from REF --to REF, or --pr NUMBER_OR_URL.",
		);
	assertDisplayFlags(has);
	if (command !== "review" && has("--diagnostics")) throw new Error("--diagnostics is supported by review only.");
	if (has("--walkthrough") && (command !== "review" || has("--pr")))
		throw new Error("--walkthrough freezes a local scope; it does not apply to rerun or --pr.");
	if (has("--walkthrough") && has("--diagnostics")) throw new Error("--walkthrough does not support --diagnostics.");
	if (values("--diagnostics").filter((entry) => entry === "-").length > 1) throw new Error("Diagnostic stdin (-) can only be read once.");
	if (has("--pr") && !has("--allow-github")) throw new Error("PR capture requires explicit --allow-github consent.");
	if (has("--pr") && ["--path", "--include-untracked", "--rename-threshold", "--to"].some(has))
		throw new Error("PR capture reviews the full PR; local path/untracked/ref options are unsupported.");
};

const captureFromArgs = ({ has, value, values }: CliArgs) => {
	const baseRef = value("--branch");
	const from = value("--from");
	const renameThreshold = value("--rename-threshold");
	return CaptureRequestSchema.parse({
		kind: captureKinds.find(([flag]) => has(flag))?.[1] ?? "staged",
		includeUntracked: has("--include-untracked"),
		paths: values("--path"),
		...(baseRef ? { baseRef } : {}),
		...(from ? { from, to: value("--to") } : {}),
		...(renameThreshold ? { renameThreshold: Number(renameThreshold) } : {}),
	});
};

const walkthrough = async ({ repository, capture }: ReviewInput) => {
	const session = await withRuntime(repository, true, (runtime) => runtime.service.walk(capture));
	if (repository.args.has("--json")) return printJson(session);
	console.log(`Froze ${session.snapshot.files.length} files for walkthrough; no reviewer ran.\nSession ${session.id}`);
	return openWorkspace(repository.args, repository.root, session.id);
};

export const reviewCommand: Command<ReviewInput> = {
	name: "review",
	parse: async (args) => {
		const repository = await openRepository(args, { acceptsPlugin: true });
		assertReviewFlags(args);
		return { repository, capture: captureFromArgs(args) };
	},
	run: (input) => (input.repository.args.has("--walkthrough") ? walkthrough(input) : runReview(input)),
};

export const rerunCommand: Command<ReviewInput> = {
	name: "rerun",
	parse: async (args) => {
		const repository = await openRepository(args);
		const sessionId = requireSession(args);
		assertReviewFlags(args);
		return { repository, capture: captureFromArgs(args), sessionId };
	},
	run: runReview,
};
