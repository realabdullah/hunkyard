import type { FindingDraft } from "@hunkyard/domain";

const baseConfidence: Record<NonNullable<FindingDraft["confidence"]>, number> = {
	high: 0.72,
	medium: 0.55,
	low: 0.32,
};

export type ConfidenceSignals = {
	verified?: boolean | undefined;
	agreeingAgents: number;
	usedTools: boolean;
};

const labelFor = (score: number): NonNullable<FindingDraft["confidence"]> => {
	if (score >= 0.75) return "high";
	if (score >= 0.45) return "medium";
	return "low";
};

/** computes a calibrated [0.05, 0.99] confidence score and aligned qualitative tier from verification and agreement signals. */
export const calibrateConfidence = (
	finding: FindingDraft,
	signals: ConfidenceSignals,
): { confidence: NonNullable<FindingDraft["confidence"]>; confidenceScore: number } => {
	let score = finding.confidence ? baseConfidence[finding.confidence] : baseConfidence.medium;
	if (signals.verified) score += 0.18;
	if (signals.agreeingAgents > 1) score += Math.min(0.2, (signals.agreeingAgents - 1) * 0.1);
	if (signals.usedTools) score += 0.06;
	if (finding.citationCorrection) score -= 0.1;
	if (!signals.verified && (finding.severity === "low" || finding.severity === "minor" || finding.severity === "info")) score -= 0.1;
	const clamped = Math.round(Math.min(0.99, Math.max(0.05, score)) * 100) / 100;
	return { confidence: labelFor(clamped), confidenceScore: clamped };
};
