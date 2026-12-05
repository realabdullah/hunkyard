import { type ModelTarget, ModelTargetSchema, redactSecrets } from "@hunkyard/domain";
import { createModelGateway, type ModelTransport, validateTarget } from "./transport";

type EmbeddingProvider = "ollama" | "compatible";

const embeddingRequests: Record<EmbeddingProvider, { path: string; body: (model: string, input: string[]) => object }> = {
	ollama: { path: "/api/embed", body: (model, input) => ({ model, input, truncate: false }) },
	compatible: { path: "/v1/embeddings", body: (model, input) => ({ model, input, encoding_format: "float" }) },
};
const orderedEmbedding = (entry: unknown, index: number) => {
	if (!entry || typeof entry !== "object" || !("index" in entry) || entry.index !== index || !("embedding" in entry))
		throw new Error("Invalid embedding ordering.");
	return entry.embedding;
};
const responseVectors = (raw: unknown): unknown => {
	if (!raw || typeof raw !== "object") throw new Error("Invalid embedding response.");
	if ("embeddings" in raw) return raw.embeddings;
	if ("data" in raw && Array.isArray(raw.data)) return raw.data.map(orderedEmbedding);
	return null;
};
const isVector = (value: unknown): value is number[] =>
	Array.isArray(value) && value.length > 0 && value.length <= 8192 && value.every((x: unknown) => typeof x === "number" && Number.isFinite(x));
const normalizedVectors = (values: unknown[]) => {
	let dimensions = 0;
	return values.map((value) => {
		if (!isVector(value)) throw new Error("Invalid embedding vector.");
		dimensions ||= value.length;
		if (value.length !== dimensions) throw new Error("Embedding dimension mismatch.");
		const norm = Math.hypot(...value);
		if (!norm || !Number.isFinite(norm)) throw new Error("Invalid embedding norm.");
		return value.map((x) => x / norm);
	});
};

export const createLocalEmbedder = (
	options: {
		model: string;
		endpoint: string;
		provider: EmbeddingProvider;
		granted: boolean;
	},
	transport?: ModelTransport,
) => {
	if (options.granted !== true) {
		throw new Error("Local embeddings require explicit per-run permission.");
	}

	const target: ModelTarget = ModelTargetSchema.parse({
		...options,
		privacy: "local-only",
		repository: "local-embeddings",
		cloudConsent: false,
	});

	validateTarget(target);

	const gateway = createModelGateway({ transport });
	const request = embeddingRequests[options.provider];

	return {
		provenance: {
			version: 1 as const,
			provider: options.provider,
			model: options.model,
			endpoint: options.endpoint,
		},
		embed: async (texts: string[]): Promise<number[][]> => {
			if (!texts.length || texts.length > 8 || texts.some((text) => Buffer.byteLength(text) > 12000)) {
				throw new Error("Embedding batch exceeds 8 inputs / 12 KB per input.");
			}
			const input = texts.map(redactSecrets);
			const values = responseVectors(await gateway.request(target, request.path, request.body(target.model, input), AbortSignal.timeout(30000)));
			if (!Array.isArray(values) || values.length !== input.length) {
				throw new Error("Embedding count mismatch.");
			}
			return normalizedVectors(values);
		},
	};
};
