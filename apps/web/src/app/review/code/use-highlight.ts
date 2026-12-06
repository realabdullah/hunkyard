import type { ReviewSnapshot } from "@hunkyard/domain";
import { useEffect, useState } from "react";
import { type CodeToken, highlightFile } from "./highlight";

export type SideTokens = { old: CodeToken[][] | null; new: CodeToken[][] | null };

const none: SideTokens = { old: null, new: null };

const textOf = (snapshot: ReviewSnapshot, oid: string | null) => (oid ? (snapshot.sources.find((source) => source.oid === oid)?.text ?? null) : null);

const tokensFor = async (path: string, text: string | null) => (text === null ? null : highlightFile(path, text).catch(() => null));

/** Highlighted tokens for both sides of a changed file; plain text until they arrive, or for a language Shiki isn't given. */
export const useHighlight = (snapshot: ReviewSnapshot, path: string) => {
	const [tokens, setTokens] = useState<SideTokens>(none);
	useEffect(() => {
		let current = true;
		setTokens(none);
		const change = snapshot.changes.find((entry) => entry.newPath === path || entry.oldPath === path);
		if (!change || change.binary) return;
		void Promise.all([
			tokensFor(change.oldPath ?? path, textOf(snapshot, change.oldOid)),
			tokensFor(change.newPath ?? path, textOf(snapshot, change.newOid)),
		]).then(([old, next]) => {
			if (current) setTokens({ old, new: next });
		});
		return () => {
			current = false;
		};
	}, [snapshot, path]);
	return tokens;
};
