import type { ReviewContext } from "./review-context";

export const createSessionHistory = (context: ReviewContext) => {
	const { deps, serial, writable, controllers } = context;
	const { store } = deps;
	return {
		list: () => store.list(),
		get: (id: string) => store.get(id),
		runs: async (id: string) => (store.runs ? store.runs(id) : []),
		snapshots: async (id: string) => (store.snapshots ? store.snapshots(id) : []),
		events: async (id: string, after: number) => (store.events ? store.events(id, after) : []),
		usage: async () => (store.usage ? store.usage() : { sessions: 0, runs: 0, snapshots: 0, bytes: 0 }),
		dismiss: (id: string, findingId: string, revision: number) =>
			serial(async () => {
				writable();
				const session = await store.get(id);
				if (!session) return null;
				if (session.revision !== revision) throw new Error("Session revision conflict. Reload before changing it.");
				const finding = session.findings.find((entry) => entry.id === findingId);
				if (!finding) return null;
				if (finding.status === "dismissed") return session;
				finding.status = "dismissed";
				await context.save(session);
				return session;
			}),
		delete: (id: string, revision: number) =>
			serial(async () => {
				writable();
				if (!store.delete) throw new Error("Durable storage is required for deletion.");
				if (controllers.has(id)) throw new Error("Cancel the active review before deletion.");
				return store.delete(id, revision);
			}),
		prune: (options: { before: string; keepLatest: number }) =>
			serial(async () => {
				writable();
				if (!store.prune) throw new Error("Durable storage is required for retention.");
				if (controllers.size) throw new Error("Wait for the active review before applying retention.");
				return store.prune(options);
			}),
		export: async (id: string, redact = true) => {
			if (!store.export) throw new Error("Durable storage is required for export.");
			return store.export(id, redact);
		},
	};
};
