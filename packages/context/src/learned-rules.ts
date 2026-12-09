import { randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { type ApprovedLearnedRule, DismissedLearnedStateSchema, learnedRuleId } from "@hunkyard/domain";
import { isMissing } from "./config";
import { projectSettings, resolvePolicy } from "./policy";

const reviewRelativePath = ".hunkyard/review.md";
const stateRelativePath = ".hunkyard/learned-rules.json";
const sectionHeadingPattern = /^#{1,2}\s+Learned(?:\s+review)?\s+rules\s*$/i;
const anyHeadingPattern = /^#{1,2}\s+/;
const bulletPattern = /^-\s+(.+)$/;

const ruleHash = (text: string) => learnedRuleId(text);

const normalizeRuleText = (text: string) => {
	const cleaned = text.replace(/\s+/g, " ").trim();
	if (!cleaned || cleaned.length > 1000) throw new Error("Learned rule text must be between 1 and 1000 characters.");
	return cleaned;
};

const assertSafeRepoFile = async (root: string, relPath: string, maxBytes: number): Promise<string | null> => {
	const full = join(root, relPath);
	const rootReal = await realpath(root);
	try {
		const dirStat = await lstat(dirname(full));
		if (!dirStat.isDirectory() || dirStat.isSymbolicLink()) throw new Error(`Unsafe directory for ${relPath}.`);
		if (relative(rootReal, await realpath(dirname(full))).startsWith("..")) throw new Error(`${relPath} escapes repository root.`);
	} catch (error) {
		if (isMissing(error)) return null;
		throw error;
	}
	try {
		const stat = await lstat(full);
		if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > maxBytes) throw new Error(`Unsafe or oversized ${relPath}.`);
		if (relative(rootReal, await realpath(full)).startsWith("..")) throw new Error(`${relPath} escapes repository root.`);
		return await readFile(full, "utf8");
	} catch (error) {
		if (isMissing(error)) return null;
		throw error;
	}
};

const ensureHunkyardDir = async (root: string) => {
	const dir = join(root, ".hunkyard");
	await mkdir(dir, { recursive: true, mode: 0o700 });
	const stat = await lstat(dir);
	if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error("Unsafe .hunkyard directory.");
	if (relative(await realpath(root), await realpath(dir)).startsWith("..")) throw new Error(".hunkyard escapes repository root.");
	return dir;
};

const withFileLock = async <T>(root: string, name: string, run: () => Promise<T>): Promise<T> => {
	const dir = await ensureHunkyardDir(root);
	const lock = join(dir, `${name}.lock`);
	try {
		await mkdir(lock);
	} catch {
		throw new Error("Learned rules file is locked by another operation.");
	}
	try {
		return await run();
	} finally {
		await rm(lock, { recursive: true, force: true });
	}
};

const writeAtomic = async (path: string, content: string) => {
	const temp = `${path}.${randomUUID()}.tmp`;
	try {
		await writeFile(temp, content, { mode: 0o600, flag: "wx" });
		await rename(temp, path);
	} finally {
		await rm(temp, { force: true });
	}
};

type ParsedReviewMarkdown = { before: string[]; heading: string; rules: string[]; after: string[] };

const parseReviewMarkdown = (raw: string | null): ParsedReviewMarkdown => {
	if (!raw) return { before: [], heading: "# Learned rules", rules: [], after: [] };
	const lines = raw.split(/\r?\n/);
	const start = lines.findIndex((line) => sectionHeadingPattern.test(line.trim()));
	if (start === -1) return { before: lines, heading: "## Learned rules", rules: [], after: [] };
	const tailOffset = lines.slice(start + 1).findIndex((line) => anyHeadingPattern.test(line.trim()));
	const end = tailOffset === -1 ? lines.length : start + 1 + tailOffset;
	const rules = lines
		.slice(start + 1, end)
		.map((line) => bulletPattern.exec(line.trim())?.[1]?.trim() ?? "")
		.filter(Boolean);
	return { before: lines.slice(0, start), heading: lines[start] ?? "# Learned rules", rules, after: lines.slice(end) };
};

const trimEdgeBlanks = (lines: string[]) => {
	let start = 0;
	let end = lines.length;
	while (start < end && !lines[start]?.trim()) start += 1;
	while (end > start && !lines[end - 1]?.trim()) end -= 1;
	return lines.slice(start, end);
};

const renderReviewMarkdown = (parsed: ParsedReviewMarkdown, rules: string[]): string => {
	const before = trimEdgeBlanks(parsed.before);
	const after = trimEdgeBlanks(parsed.after);
	const blocks: string[] = [];
	if (before.length) blocks.push(before.join("\n"));
	if (rules.length) blocks.push(`${parsed.heading}\n\n${rules.map((rule) => `- ${rule}`).join("\n")}`);
	if (after.length) blocks.push(after.join("\n"));
	return blocks.length ? `${blocks.join("\n\n")}\n` : "";
};

const toApprovedList = (rules: string[]): ApprovedLearnedRule[] => rules.map((text) => ({ id: ruleHash(text), text }));

export const readApprovedLearnedRules = async (root: string): Promise<ApprovedLearnedRule[]> => {
	const raw = await assertSafeRepoFile(root, reviewRelativePath, 1_000_000);
	return toApprovedList(parseReviewMarkdown(raw).rules);
};

export const readDismissedSuggestions = async (root: string): Promise<Record<string, number>> => {
	const raw = await assertSafeRepoFile(root, stateRelativePath, 64_000);
	if (!raw) return {};
	return DismissedLearnedStateSchema.parse(JSON.parse(raw)).dismissed;
};

const writeDismissedSuggestions = async (root: string, dismissed: Record<string, number>) => {
	await ensureHunkyardDir(root);
	await writeAtomic(join(root, stateRelativePath), JSON.stringify({ dismissed }, null, 2));
};

const persistReviewMarkdown = async (root: string, previousRaw: string | null, nextText: string) => {
	const target = join(root, reviewRelativePath);
	if (!nextText) {
		await rm(target, { force: true });
		return;
	}
	if (Buffer.byteLength(nextText) > 12_000) throw new Error("Learned rules exceed the 12 KB review.md file limit.");
	await writeAtomic(target, nextText);
	try {
		await resolvePolicy(root);
	} catch (error) {
		if (previousRaw === null) await rm(target, { force: true });
		else await writeAtomic(target, previousRaw);
		throw error;
	}
};

export const approveLearnedRule = (root: string, input: { id: string; text: string }): Promise<ApprovedLearnedRule[]> =>
	withFileLock(root, "review.md", async () => {
		const text = normalizeRuleText(input.text);
		const previousRaw = await assertSafeRepoFile(root, reviewRelativePath, 1_000_000);
		const parsed = parseReviewMarkdown(previousRaw);
		const nextRules = parsed.rules.includes(text) ? parsed.rules : [...parsed.rules, text];
		await persistReviewMarkdown(root, previousRaw, renderReviewMarkdown(parsed, nextRules));
		const dismissed = await readDismissedSuggestions(root);
		if (input.id in dismissed) {
			delete dismissed[input.id];
			await writeDismissedSuggestions(root, dismissed);
		}
		return toApprovedList(nextRules);
	});

export const dismissLearnedSuggestion = (root: string, input: { id: string; count: number }): Promise<Record<string, number>> =>
	withFileLock(root, "learned-rules.json", async () => {
		const dismissed = await readDismissedSuggestions(root);
		dismissed[input.id] = input.count;
		await writeDismissedSuggestions(root, dismissed);
		return dismissed;
	});

export const removeLearnedRule = (root: string, input: { id: string; text: string; count?: number | undefined }): Promise<ApprovedLearnedRule[]> =>
	withFileLock(root, "review.md", async () => {
		const previousRaw = await assertSafeRepoFile(root, reviewRelativePath, 1_000_000);
		const parsed = parseReviewMarkdown(previousRaw);
		const nextRules = parsed.rules.filter((rule) => rule !== input.text && ruleHash(rule) !== input.id);
		await persistReviewMarkdown(root, previousRaw, renderReviewMarkdown(parsed, nextRules));
		if (input.count && input.count > 0) {
			const dismissed = await readDismissedSuggestions(root);
			dismissed[input.id] = input.count;
			await writeDismissedSuggestions(root, dismissed);
		}
		return toApprovedList(nextRules);
	});

export const isHunkyardRuleSourceEnabled = async (root: string): Promise<boolean> => {
	const settings = await projectSettings(root);
	return settings.instructionSources === undefined || settings.instructionSources.includes("hunkyard");
};
