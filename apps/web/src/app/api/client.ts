import { currentToken, setToken } from "./token";

/** Fired when the server rejects the token, for example after it restarted with a new one. */
export const unauthorizedEvent = "hunkyard:unauthorized";

type Parser<T> = { parse: (data: unknown) => T };

export class ApiError extends Error {
	readonly status: number;
	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

const problemTitle = (data: unknown) => {
	if (!data || typeof data !== "object") return undefined;
	const title = "title" in data ? data.title : "error" in data ? data.error : undefined;
	return typeof title === "string" ? title : undefined;
};

const readJson = (response: Response): Promise<unknown> => response.json().catch(() => undefined);

/** One call to the local server: bearer token and CSRF header in, a schema-checked body out. */
export const request = async <T>(path: string, schema: Parser<T>, init?: { method?: "GET" | "POST" | "DELETE"; body?: unknown }): Promise<T> => {
	let response: Response;
	try {
		response = await fetch(`/api/v1${path}`, {
			method: init?.method ?? "GET",
			headers: { authorization: `Bearer ${currentToken()}`, "x-hunkyard-csrf": "1", "content-type": "application/json" },
			body: init?.body === undefined ? null : JSON.stringify(init.body),
		});
	} catch {
		throw new ApiError(0, "Can’t reach Hunkyard. Check that it is still running on this machine.");
	}
	const data = await readJson(response);
	if (response.status === 401) {
		setToken("");
		window.dispatchEvent(new Event(unauthorizedEvent));
	}
	if (!response.ok) throw new ApiError(response.status, problemTitle(data) ?? `Request failed (${response.status})`);
	return schema.parse(data);
};

export const errorMessage = (cause: unknown, fallback: string) => (cause instanceof Error && cause.message ? cause.message : fallback);
