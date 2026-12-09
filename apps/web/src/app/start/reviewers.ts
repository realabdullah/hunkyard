import type { AgentId, ReviewOptions } from "@hunkyard/domain";

export const reviewerNames: Record<AgentId, { name: string; focus: string }> = {
	correctness: { name: "Correctness", focus: "Logic bugs and edge cases" },
	security: { name: "Security", focus: "Vulnerabilities and secrets" },
	frontend: { name: "Frontend", focus: "UI, accessibility and rendering" },
	architecture: { name: "Architecture", focus: "Design and coupling" },
	testing: { name: "Testing", focus: "Coverage and test gaps" },
	data: { name: "Data & migrations", focus: "Schemas, locking and data loss" },
	infrastructure: { name: "Infrastructure", focus: "IaC, CI/CD and permissions" },
	api: { name: "API contract", focus: "Routes, validation and compatibility" },
	concurrency: { name: "Concurrency", focus: "Races, deadlocks and synchronization" },
	dependencies: { name: "Dependencies", focus: "Upgrades and lockfile drift" },
	verifier: { name: "Verifier", focus: "Re-checks every finding before you see it" },
};

export type Profile = ReviewOptions["profile"];

export const profileLabels: Record<Profile, { name: string; detail: string }> = {
	quick: { name: "Quick", detail: "One reviewer, fast feedback" },
	standard: { name: "Standard", detail: "Correctness, security and frontend" },
	deep: { name: "Deep", detail: "All five reviewers" },
};

const numberWords = ["No", "One", "Two", "Three", "Four", "Five", "Six"];

/** "Five reviewers" in a sentence; `short` gives "5 reviewers" for a token. */
export const reviewerCount = (count: number, short = false) => {
	const word = short ? String(count) : (numberWords[count] ?? String(count));
	return `${word} reviewer${count === 1 ? "" : "s"}`;
};
