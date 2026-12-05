import { describe, expect, test } from "vitest";
import { countRedactions, redactSecrets, restoreRedactedLines } from "./redaction";

describe("secret redaction", () => {
	test("leaves ordinary code that names a token or password untouched", () => {
		const code = [
			"if (token == expected) return true;",
			"if (password === stored) return true;",
			"const token = Math.random().toString(36).slice(2);",
			"token = getToken();",
			"const token = createSessionToken2024();",
			"type Session = { token: string; secret?: SecretRef };",
			"tokens.map((token) => token.trim());",
		].join("\n");
		expect(redactSecrets(code)).toBe(code);
		expect(countRedactions(code)).toBe(0);
	});

	test("hides secret values in code, config and env files", () => {
		const github = ["ghp_", "a".repeat(36)].join("");
		const cases: [string, string][] = [
			[`const password = "correct-horse-battery";`, `const password = "[REDACTED]";`],
			["SECRET_TOKEN=abc123def456ghi789", "SECRET_TOKEN=[REDACTED]"],
			["api_key: Zq9xT4mW2pL7vB3n", "api_key: [REDACTED]"],
			[`fetch(url, { headers: { auth: "${github}" } })`, `fetch(url, { headers: { auth: "[REDACTED]" } })`],
		];
		for (const [input, expected] of cases) expect(redactSecrets(input)).toBe(expected);
		const privateKey = ["-----BEGIN RSA PRIVATE", " KEY-----\nabc\n-----END RSA PRIVATE KEY-----"].join("");
		expect(redactSecrets(privateKey)).toBe("[REDACTED PRIVATE KEY]");
	});

	test("maps untouched redacted lines in a model draft back to the frozen source", () => {
		const source = 'const password = "correct-horse-battery";\nexport const value = 2;';
		const draft = 'const password = "[REDACTED]";\nexport const value = 3;';
		expect(restoreRedactedLines(source, draft)).toBe('const password = "correct-horse-battery";\nexport const value = 3;');
	});

	test("does not guess when two different secrets redact to the same line", () => {
		const source = 'password = "first-secret-value"\npassword = "other-secret-value"';
		const draft = 'password = "[REDACTED]"';
		expect(restoreRedactedLines(source, draft)).toBe(draft);
	});
});
