import type { Definition } from "./symbols";

export type Block = { startLine: number; endLine: number };

const windowLines = 15;
const maxBlockLines = 120;

const size = (block: Block) => block.endLine - block.startLine;

export const enclosing = (definitions: Definition[], line: number): Block | undefined => {
	const containing = definitions.filter((entry) => entry.startLine <= line && line <= entry.endLine);
	return containing.sort((a, b) => size(a) - size(b))[0];
};

export const clamp = (block: Block, focus: number): Block => {
	if (size(block) < maxBlockLines) return block;
	const startLine = Math.min(Math.max(block.startLine, focus - maxBlockLines / 2), block.endLine - maxBlockLines + 1);
	return { startLine, endLine: startLine + maxBlockLines - 1 };
};

const blockFor = (definitions: Definition[], line: number, lineCount: number) => {
	const found = enclosing(definitions, line) ?? { startLine: Math.max(1, line - windowLines), endLine: Math.min(lineCount, line + windowLines) };
	return clamp(found, line);
};

export const mergeBlocks = (blocks: Block[]): Block[] => {
	const merged: Block[] = [];
	for (const block of [...blocks].sort((a, b) => a.startLine - b.startLine)) {
		const last = merged.at(-1);
		if (last && block.startLine <= last.endLine + 1) last.endLine = Math.max(last.endLine, block.endLine);
		else merged.push({ ...block });
	}
	return merged;
};

export const blocksForLines = (definitions: Definition[], lines: Iterable<number>, lineCount: number): Block[] => {
	const blocks: Block[] = [];
	for (const line of [...lines].sort((a, b) => a - b)) {
		const last = blocks.at(-1);
		if (last && line <= last.endLine) continue;
		blocks.push(blockFor(definitions, line, lineCount));
	}
	return mergeBlocks(blocks);
};

const commentLine = /^\s*(?:$|\/\/|#|\/\*|\*|\*\/|--)/;

export const headBlock = (text: string, lines = 60): Block => {
	const all = text.split("\n");
	const firstCode = all.findIndex((line) => !commentLine.test(line));
	const startLine = firstCode >= 0 && firstCode < 40 ? firstCode + 1 : 1;
	return { startLine, endLine: Math.min(all.length, startLine + lines - 1) };
};
