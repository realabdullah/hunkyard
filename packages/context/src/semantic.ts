import type { ContextManifest } from "@hunkyard/domain";

export type SemanticRetriever = {
	provenance: Omit<NonNullable<ContextManifest["semantic"]>, "candidates">;
	embed: (texts: string[]) => Promise<number[][]>;
};
type Candidate = { path: string; text: string };
type Score = { path: string; score: number };
const similarity = (vector: number[] | undefined, queryVector: number[]) => {
	if (!vector || vector.length !== queryVector.length) throw new Error("Embedding dimensions changed between batches.");
	const score = vector.reduce((sum, value, i) => sum + value * (queryVector[i] ?? 0), 0);
	if (!Number.isFinite(score)) throw new Error("Invalid semantic similarity.");
	return score;
};
const scoreBatch = async (batch: Candidate[], queryVector: number[], retriever: SemanticRetriever): Promise<Score[]> => {
	const vectors = await retriever.embed(batch.map((entry) => entry.text));
	if (vectors.length !== batch.length) throw new Error("Embedding batch mismatch.");
	return batch
		.map((candidate, index) => ({ path: candidate.path, score: similarity(vectors[index], queryVector) }))
		.filter((entry) => entry.score >= 0.25);
};
export const semanticRank = async (query: string, candidates: Candidate[], retriever: SemanticRetriever): Promise<string[]> => {
	if (!candidates.length || !query.trim()) return [];
	const queryVector = (await retriever.embed([query]))[0];
	if (!queryVector) throw new Error("Missing query embedding.");
	const scores: Score[] = [];
	for (let offset = 0; offset < candidates.length; offset += 8)
		scores.push(...(await scoreBatch(candidates.slice(offset, offset + 8), queryVector, retriever)));
	return scores
		.sort((a, b) => b.score - a.score || a.path.localeCompare(b.path, "en"))
		.slice(0, 5)
		.map((entry) => entry.path);
};
