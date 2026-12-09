import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { isAgentCliProvider, isHostedProvider, type ModelTarget, OpenAIChatSchema, validateTarget } from "@hunkyard/domain";
import { agentCliToken, type CliMcpOptions, inspectAgentCli, runAgentCli } from "./agent-cli";

export type ModelTransport = (url: URL, body: unknown | undefined, signal: AbortSignal, key?: string) => Promise<unknown>;
/** Streams the raw response body as text; framing is parsed by the caller. */
export type ModelStreamTransport = (url: URL, body: unknown, signal: AbortSignal, key?: string) => AsyncIterable<string>;
export { validateTarget } from "@hunkyard/domain";

/** Opens one request to the validated destination; redirects and non-2xx answers are refused. */
const open = (url: URL, body: unknown | undefined, signal: AbortSignal, key: string | undefined, accept: string) =>
	new Promise<IncomingMessage>((resolve, reject) => {
		const data = body === undefined ? undefined : JSON.stringify(body);
		const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
			url,
			{
				method: data ? "POST" : "GET",
				signal,
				agent: false,
				headers: {
					accept,
					...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}),
					...(key ? { authorization: `Bearer ${key}` } : {}),
				},
			},
			(response) => {
				// Never follow a redirect, including one returned by a local runtime.
				if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
					response.destroy();
					reject(new Error(`Model endpoint returned HTTP ${response.statusCode ?? 0}.`));
					return;
				}
				resolve(response);
			},
		);
		request.on("error", () => reject(new Error(signal.aborted ? "Model request cancelled or timed out." : "Model endpoint unavailable.")));
		request.end(data);
	});

/** Reads a response body as UTF-8 text chunks, capped at 2 MiB in total. */
async function* chunks(response: IncomingMessage, signal: AbortSignal): AsyncGenerator<string> {
	const decoder = new TextDecoder();
	let size = 0;
	try {
		for await (const chunk of response) {
			const bytes: Buffer = chunk;
			size += bytes.length;
			if (size > 2 * 1024 * 1024) throw new Error("Model response exceeds 2 MiB.");
			yield decoder.decode(bytes, { stream: true });
		}
	} catch (error) {
		if (error instanceof Error && error.message.startsWith("Model response exceeds")) throw error;
		throw new Error(signal.aborted ? "Model request cancelled or timed out." : "Model response interrupted.");
	} finally {
		response.destroy();
	}
}

const requestJson: ModelTransport = async (url, body, signal, key) => {
	let text = "";
	for await (const chunk of chunks(await open(url, body, signal, key, "application/json"), signal)) text += chunk;
	try {
		return JSON.parse(text);
	} catch {
		throw new Error("Model endpoint returned invalid JSON.");
	}
};

const requestStream: ModelStreamTransport = async function* (url, body, signal, key) {
	yield* chunks(await open(url, body, signal, key, "application/x-ndjson, text/event-stream"), signal);
};

export type SecretResolver = (target: ModelTarget) => Promise<string | undefined>;

const environmentKeys: Partial<Record<ModelTarget["provider"], string>> = {
	openai: "OPENAI_API_KEY",
	deepseek: "DEEPSEEK_API_KEY",
	openrouter: "OPENROUTER_API_KEY",
};

const allowedOperations = (target: ModelTarget) => {
	if (target.provider === "ollama") return ["/api/chat", "/api/tags", "/api/embed"];
	if (isHostedProvider(target.provider)) return ["/v1/chat/completions", "/v1/models"];
	return ["/v1/chat/completions", "/v1/models", "/v1/embeddings"];
};

const operationPath = (provider: ModelTarget["provider"], path: string) => {
	if (provider === "deepseek") return path.replace(/^\/v1/, "");
	if (provider === "openrouter") return `/api${path}`;
	return path;
};

/** Validates the destination and operation, then finds its key; every request, streamed or not, passes here. */
const resolveDestination = async (target: ModelTarget, path: string, resolveSecret: SecretResolver | undefined) => {
	const base = validateTarget(target);
	if (!allowedOperations(target).includes(path)) throw new Error("Undeclared model operation.");
	const storedKey = await resolveSecret?.(target);
	const environmentKey = environmentKeys[target.provider];
	const key = (environmentKey ? process.env[environmentKey] : undefined) ?? storedKey;
	if (isHostedProvider(target.provider) && !key)
		throw new Error(`${environmentKey} is required on the server (environment or saved provider secret).`);
	return { url: new URL(operationPath(target.provider, path), base), key };
};

/** Coding-agent CLIs pass the same consent checks, then answer in the chat-completions shape. */
const requestCli = async (
	target: ModelTarget,
	path: string,
	body: unknown | undefined,
	signal: AbortSignal,
	resolveSecret: SecretResolver | undefined,
	mcp?: CliMcpOptions,
) => {
	validateTarget(target);
	const token = await agentCliToken(target, resolveSecret);
	if (path === "/v1/models") {
		// A CLI cannot list models: a usable login reports the configured model as available.
		const { login } = await inspectAgentCli(target, token, signal);
		return { data: login.ready ? [{ id: target.model }] : [] };
	}
	if (path !== "/v1/chat/completions") throw new Error("Undeclared model operation.");
	return runAgentCli(target, body, signal, token, mcp);
};

export const createModelGateway = ({
	transport = requestJson,
	resolveSecret,
	streamTransport = requestStream,
}: {
	transport?: ModelTransport | undefined;
	resolveSecret?: SecretResolver | undefined;
	streamTransport?: ModelStreamTransport | undefined;
} = {}) => {
	return {
		request: async (target: ModelTarget, path: string, body: unknown | undefined, signal: AbortSignal, mcp?: CliMcpOptions): Promise<unknown> => {
			if (isAgentCliProvider(target.provider)) return requestCli(target, path, body, signal, resolveSecret, mcp);
			const { url, key } = await resolveDestination(target, path, resolveSecret);
			return transport(url, body, signal, key);
		},
		stream: async function* (
			target: ModelTarget,
			path: "/api/chat" | "/v1/chat/completions",
			body: unknown,
			signal: AbortSignal,
		): AsyncGenerator<string> {
			if (isAgentCliProvider(target.provider)) {
				const reply = OpenAIChatSchema.parse(await requestCli(target, path, body, signal, resolveSecret));
				const content = reply.choices[0]?.message.content ?? "";
				yield `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\ndata: [DONE]\n`;
				return;
			}
			const { url, key } = await resolveDestination(target, path, resolveSecret);
			yield* streamTransport(url, body, signal, key);
		},
	};
};
