import { type ReviewSession, type ReviewSnapshot, SessionSchema } from "@hunkyard/domain";

// a verified snapshot is deep-frozen, so it cannot drift from the text it was verified against
const trusted = new WeakMap<object, string>();
const recent = new Map<string, ReviewSnapshot>();
const limit = 4;

const freeze = <T>(value: T): T => {
	if (value && typeof value === "object" && !Object.isFrozen(value)) {
		Object.freeze(value);
		for (const entry of Object.values(value)) freeze(entry);
	}
	return value;
};

export const trustedText = (snapshot: unknown): string | undefined => {
	if (typeof snapshot !== "object" || snapshot === null) return undefined;
	return trusted.get(snapshot);
};

export const isTrustedSnapshot = (input: unknown): input is ReviewSnapshot => trustedText(input) !== undefined;

export const readTrustedSnapshot = (id: string, text: string, validate: (input: unknown) => ReviewSnapshot): ReviewSnapshot => {
	const cached = recent.get(id);
	if (cached && trusted.get(cached) === text) {
		recent.delete(id);
		recent.set(id, cached);
		return cached;
	}
	const snapshot = freeze(validate(JSON.parse(text)));
	if (snapshot.id !== id) return snapshot;
	trusted.set(snapshot, text);
	recent.delete(id);
	recent.set(id, snapshot);
	for (const key of recent.keys()) {
		if (recent.size <= limit) break;
		recent.delete(key);
	}
	return snapshot;
};

const SessionWithoutSnapshotSchema = SessionSchema.omit({ snapshot: true });

/** keeps an already verified snapshot by reference instead of cloning it. */
export const parseSession = (input: unknown): ReviewSession => {
	const snapshot = input && typeof input === "object" && "snapshot" in input ? input.snapshot : undefined;
	if (trustedText(snapshot) === undefined) return SessionSchema.parse(input);
	const rest: Record<string, unknown> = SessionWithoutSnapshotSchema.parse(input);
	// keep schema key order so serialized comparisons match a fully parsed session.
	return Object.fromEntries(
		Object.keys(SessionSchema.shape).flatMap((key) => (key === "snapshot" ? [[key, snapshot]] : key in rest ? [[key, rest[key]]] : [])),
	) as ReviewSession;
};
