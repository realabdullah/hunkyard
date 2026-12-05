import { readJson } from "@hunkyard/context";
import { PluginManifestSchema, ShareablePolicySchema } from "@hunkyard/domain";
import { type Command, printJson, requireFile } from "../command";
import { parseFile } from "./history";

export const policyInspectCommand: Command<string> = {
	name: "policy-inspect",
	parse: requireFile,
	run: async (file) => printJson(ShareablePolicySchema.parse(await readJson(file))),
};

export const policyLintCommand: Command<{ file: string }> = {
	name: "policy-lint",
	parse: parseFile,
	run: async ({ file }) => printJson({ valid: true, manifest: PluginManifestSchema.parse(await readJson(file)) }),
};
