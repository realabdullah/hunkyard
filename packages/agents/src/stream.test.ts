import { describe, expect, test } from "vitest";
import { chatDeltas } from "./stream";

async function* from(...chunks: string[]) {
	yield* chunks;
}
const collect = async <T>(deltas: AsyncIterable<T>) => {
	const out: T[] = [];
	for await (const delta of deltas) out.push(delta);
	return out;
};

describe("chat stream parsing", () => {
	test("Ollama NDJSON lines split across chunks yield text in order and report length stops", async () => {
		const deltas = await collect(
			chatDeltas(
				"ollama",
				from(
					'{"message":{"content":"Hel"},"done":false}\n{"mess',
					'age":{"content":"lo"},"done":false}\r\n\n',
					'{"message":{"content":""},"done":true,"done_reason":"length"}\n',
				),
			),
		);
		expect(deltas).toEqual([{ text: "Hel" }, { text: "lo" }, { done: true, truncated: true }]);
	});

	test("OpenAI-compatible SSE ignores comments and role-only chunks and ends at [DONE]", async () => {
		const deltas = await collect(
			chatDeltas(
				"lm-studio",
				from(
					": keepalive\n\n",
					'data: {"choices":[{"delta":{"role":"assistant"}}]}\n\n',
					'data: {"choices":[{"delta":{"content":"Hi"},"finish_reason":null}]}\r\n\r\n',
					'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n',
				),
			),
		);
		expect(deltas).toEqual([{ text: "Hi" }, { done: true, truncated: false }]);
	});

	test("a stream without its end marker, or reporting an error, fails instead of saving a partial answer", async () => {
		await expect(collect(chatDeltas("ollama", from('{"message":{"content":"Half"},"done":false}\n')))).rejects.toThrow("ended early");
		await expect(collect(chatDeltas("llama-cpp", from('data: {"choices":[{"delta":{"content":"Half"}}]}\n\n')))).rejects.toThrow("ended early");
		await expect(collect(chatDeltas("ollama", from('{"error":"model not found"}\n')))).rejects.toThrow("model not found");
		await expect(collect(chatDeltas("lm-studio", from("data: {oops}\n\n")))).rejects.toThrow("invalid JSON");
	});
});
