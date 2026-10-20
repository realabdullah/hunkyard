import { type ReviewSession, type ReviewSnapshot, SessionSchema } from '@hunkyard/domain';

// Snapshots are immutable and expensive to verify, so each verified one is deep-frozen and
// remembered with the exact retained text it came from. A frozen object cannot drift from
// that text, so re-verifying it proves nothing new.
const trusted = new WeakMap<ReviewSnapshot, string>();
const recent = new Map<string, ReviewSnapshot>();
const limit = 4;

const freeze = <T>(value: T): T => {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const entry of Object.values(value)) freeze(entry);
  }
  return value;
};

export const trustedText = (snapshot: unknown): string | undefined =>
  snapshot && typeof snapshot === 'object' ? trusted.get(snapshot as ReviewSnapshot) : undefined;

/** Returns the verified snapshot for retained text, verifying it only when it is new. */
export const readTrustedSnapshot = (
  id: string,
  text: string,
  validate: (input: unknown) => ReviewSnapshot,
): ReviewSnapshot => {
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

/** Parses a session, keeping an already verified snapshot by reference instead of cloning it. */
export const parseSession = (input: unknown): ReviewSession => {
  const snapshot =
    input && typeof input === 'object' && 'snapshot' in input ? input.snapshot : undefined;
  if (trustedText(snapshot) === undefined) return SessionSchema.parse(input);
  const rest: Record<string, unknown> = SessionWithoutSnapshotSchema.parse(input);
  // Keep schema key order so serialized comparisons match a fully parsed session.
  return Object.fromEntries(
    Object.keys(SessionSchema.shape).flatMap((key) =>
      key === 'snapshot' ? [[key, snapshot]] : key in rest ? [[key, rest[key]]] : [],
    ),
  ) as ReviewSession;
};
