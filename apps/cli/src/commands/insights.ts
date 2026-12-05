import { readJson } from "@hunkyard/context";
import { effectivenessAnalytics, recommendPresets } from "@hunkyard/core";
import { BenchmarkReportSchema } from "@hunkyard/domain";
import { type Command, printJson, requireFile } from "../command";
import { planFingerprint } from "../plan-fingerprint";
import { openRepository, type Repository, withRuntime } from "../repository";

export const planCommand: Command<Repository> = {
	name: "plan",
	parse: (args) => openRepository(args),
	run: (repository) =>
		withRuntime(repository, false, async (runtime) => {
			const plan = await runtime.service.plan();
			printJson({ plan, fingerprint: planFingerprint(plan) });
		}),
};

export const analyticsCommand: Command<Repository> = {
	name: "analytics",
	parse: (args) => openRepository(args),
	run: (repository) =>
		withRuntime(repository, false, async (runtime) => {
			console.error("Reads local review history and explicit user dispositions; outputs aggregate model/agent counts locally. No telemetry is sent.");
			const items = [];
			for (const session of await runtime.service.list())
				items.push({ runs: await runtime.store.runs(session.id), interaction: await runtime.store.interaction(session.id) });
			printJson(effectivenessAnalytics(items));
		}),
};

export const presetsCommand: Command<string> = {
	name: "presets",
	parse: requireFile,
	run: async (file) => printJson(recommendPresets(BenchmarkReportSchema.parse(await readJson(file)))),
};
