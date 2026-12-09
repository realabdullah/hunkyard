import { createHash } from "node:crypto";
import type { ReviewPlan } from "@hunkyard/domain";

// Adaptive snapshot classification adds classification/maxToolCalls and adjusts agents from options + baseTarget,
// so fingerprint only the consent-relevant configuration invariant across pre-capture plan and post-capture session.
export const planFingerprint = (plan: ReviewPlan | undefined) => {
	const subject = plan ? { options: plan.options, baseTarget: plan.baseTarget, maxTokens: plan.maxTokens } : undefined;
	return createHash("sha256").update(JSON.stringify(subject)).digest("hex");
};
