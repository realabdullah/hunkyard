import type { ReviewSession } from "@hunkyard/domain";
import type { ReviewServiceDependencies } from "./ports";
import { createReviewQueue } from "./queue";
import { createSerialQueue } from "./serial-queue";

export const createReviewContext = (deps: ReviewServiceDependencies) => {
	let stopping = false;
	return {
		deps,
		controllers: new Map<string, AbortController>(),
		queue: createReviewQueue(),
		serial: createSerialQueue(),
		writable: () => {
			if (stopping) throw new Error("Hunkyard is shutting down.");
			if (deps.writable === false) throw new Error("This workspace connection is read-only.");
		},
		save: async (session: ReviewSession) => {
			session.revision += 1;
			await deps.store.save(session);
		},
		stop: () => {
			stopping = true;
		},
	};
};

export type ReviewContext = ReturnType<typeof createReviewContext>;
