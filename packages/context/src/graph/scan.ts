import { languageFor } from "./languages";
import { identifiersIn } from "./symbols";

export type Source = { path: string; oid: string; text: string };
type Entry = { path: string; oid: string };

const maxFiles = 300;
const maxBytes = 1_500_000;
const chunkSize = 16;
const lfsPointer = /^version https:\/\/git-lfs.github.com\/spec\/v1/;

const sharedDepth = (a: string, b: string) => {
	const left = a.split("/");
	const right = b.split("/");
	let depth = 0;
	while (depth < left.length - 1 && left[depth] === right[depth]) depth += 1;
	return depth;
};

export const proximity = (path: string, changedPaths: string[]) => Math.max(0, ...changedPaths.map((changed) => sharedDepth(path, changed)));

export const mentionsAny = (text: string, names: Set<string>) => {
	const tokens = identifiersIn(text);
	for (const name of names) if (tokens.has(name)) return true;
	return false;
};

type ScanInput = { entries: Entry[]; forced: Entry[]; changedPaths: string[]; read: (oid: string) => Promise<string | null> };

/** reads the forced files, then the source files nearest the change, within a file and byte budget. */
export const scanPool = async ({ entries, forced, changedPaths, read }: ScanInput) => {
	const skip = new Set([...changedPaths, ...forced.map((entry) => entry.path)]);
	const nearest = entries
		.filter((entry) => !skip.has(entry.path) && languageFor(entry.path))
		.sort((a, b) => proximity(b.path, changedPaths) - proximity(a.path, changedPaths) || a.path.localeCompare(b.path, "en"));
	const queue = [...forced, ...nearest.slice(0, maxFiles)];
	const files: Source[] = [];
	const omissions: { path: string; reason: string }[] = [];
	let bytes = 0;
	let processed = 0;
	for (; processed < queue.length && bytes < maxBytes; processed += chunkSize) {
		const batch = queue.slice(processed, processed + chunkSize);
		const loaded = await Promise.all(batch.map(async (entry) => ({ entry, text: await read(entry.oid) })));
		for (const { entry, text } of loaded) {
			if (text === null || lfsPointer.test(text)) {
				omissions.push({ path: entry.path, reason: "Binary, LFS or oversized context source" });
				continue;
			}
			bytes += Buffer.byteLength(text);
			files.push({ ...entry, text });
		}
	}
	const unsearched = nearest.length - Math.max(0, Math.min(processed, queue.length) - forced.length);
	if (unsearched > 0)
		omissions.push({ path: ".", reason: `Reference search budget (${maxFiles} files / 1.5 MB): ${unsearched} more source files not searched` });
	return { files, omissions };
};
