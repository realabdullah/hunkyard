import type { createReviewService } from "@hunkyard/core";
import type { LearnedRuleAction, LearnedRulesResponse, ModelTarget, PolicyResponse } from "@hunkyard/domain";
import { type Route, routeFor } from "../http";

export type ApiDependencies = {
	service: ReturnType<typeof createReviewService>;
	token: string;
	origin: string;
	target: () => Promise<ModelTarget>;
	configure: (model: unknown, allowCloud?: boolean, extra?: { review?: unknown; rules?: string[] | undefined }) => Promise<ModelTarget>;
	policy?: () => Promise<PolicyResponse>;
	learnedRules?: () => Promise<LearnedRulesResponse>;
	decideLearnedRule?: (action: LearnedRuleAction) => Promise<LearnedRulesResponse>;
	probe: () => Promise<unknown>;
	probeCapabilities?: () => Promise<unknown>;
	listModels?: (input: { provider: ModelTarget["provider"]; endpoint: string }) => Promise<string[]>;
	secret?: (provider: ModelTarget["provider"], secret: string | null) => Promise<void>;
	workspaceName?: string;
};

export type Api = ApiDependencies & { launch: (sessionId: string) => void };
export type ApiRoute = Route<Api>;
export const apiRoute = routeFor<Api>();

export const launchReview = (service: ApiDependencies["service"]) => (sessionId: string) => {
	void service.execute(sessionId).catch(async () => {
		console.error("Review state could not be persisted. Run hunkyard doctor and inspect storage.");
		try {
			await service.cancel(sessionId);
		} catch {
			console.error("Interrupted review could not be cancelled because storage is unavailable.");
		}
	});
};
