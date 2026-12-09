import { createHash } from "node:crypto";
import { type ContextManifest, redactSecrets } from "@hunkyard/domain";
import type { Block } from "./graph/blocks";

type Entry = NonNullable<ContextManifest["entries"]>[number];
export type Omission = NonNullable<ContextManifest["omissions"]>[number];

export type ExcerptBudget = {
	entries: Entry[];
	omissions: Omission[];
	usedBytes: number;
	promptBytes: number;
	maxInputTokens: number;
};

type Excerpt = { path: string; oid: string; text: string; reason: Entry["reason"]; blocks: Block[] };

/** adds each block as an entry while it fits under `cap` bytes and the reviewer input budget; the rest become omissions. */
export const addExcerpts = (budget: ExcerptBudget, cap: number, source: Excerpt) => {
	const lines = source.text.split("\n");
	for (const block of source.blocks) {
		const text = redactSecrets(lines.slice(block.startLine - 1, block.endLine).join("\n"));
		const bytes = Buffer.byteLength(text) + Buffer.byteLength(source.path) + 200;
		if (budget.usedBytes + bytes > cap || budget.promptBytes + bytes > budget.maxInputTokens) {
			budget.omissions.push({ path: source.path, reason: "Surrounding/symbol/test context budget" });
			continue;
		}
		const { path, oid, reason } = source;
		budget.entries.push({
			path,
			oid,
			reason,
			startLine: block.startLine,
			endLine: block.endLine,
			text,
			hash: createHash("sha256").update(text).digest("hex"),
		});
		budget.usedBytes += bytes;
		budget.promptBytes += bytes;
		if (block.startLine > 1 || block.endLine < lines.length) {
			budget.omissions.push({ path, reason: `Context excerpt lines ${block.startLine}–${block.endLine}; remaining lines omitted` });
		}
	}
};
