import { cancelAgentStates, type ReviewSession } from "@hunkyard/domain";
import type { ReviewContext } from "./review-context";

const shutdownMessage = "Review cancelled during shutdown.";

const markCancelled = (session: ReviewSession, error?: string) => {
	cancelAgentStates(session);
	session.status = "cancelled";
	session.state = "interactive";
	session.completedAt = new Date().toISOString();
	if (error) session.error = error;
};

export const cancelReview = (context: ReviewContext, id: string) =>
	context.serial(async () => {
		context.writable();
		const session = await context.deps.store.get(id);
		if (!session) return null;
		if (session.status !== "queued" && session.status !== "running") return session;
		context.queue.cancel(id);
		context.controllers.get(id)?.abort();
		markCancelled(session);
		await context.save(session);
		return session;
	});

const cancelQueuedSessions = async (context: ReviewContext) => {
	for (const session of await context.deps.store.list()) {
		if (session.status !== "queued") continue;
		context.queue.cancel(session.id);
		markCancelled(session, shutdownMessage);
		await context.save(session);
	}
};

const stopRunningSessions = async (context: ReviewContext) => {
	for (const [id, controller] of context.controllers) {
		controller.abort();
		const session = await context.deps.store.get(id);
		if (session?.status !== "running") continue;
		markCancelled(session, shutdownMessage);
		await context.save(session);
	}
};

export const shutdownReviews = async (context: ReviewContext, stopInteraction: () => Promise<void>) => {
	context.stop();
	await stopInteraction();
	if (context.deps.writable === false) return;
	await context.serial(async () => {
		await cancelQueuedSessions(context);
		await stopRunningSessions(context);
	});
};
