import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const root = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
	resolve: {
		// Tests sit beside their modules and may import workspaces their package does not declare.
		alias: [
			{ find: /^@hunkyard\/core\/handoff$/, replacement: root("packages/core/src/handoff.ts") },
			{ find: /^@hunkyard\/core\/ports$/, replacement: root("packages/core/src/ports.ts") },
			{ find: /^@hunkyard\/server\/(.+)$/, replacement: root("apps/server/src/$1.ts") },
			{ find: /^@hunkyard\/(agents|context|core|domain|git|providers|storage|testing)$/, replacement: root("packages/$1/src/index.ts") },
		],
	},
	test: {
		include: ["packages/*/src/**/*.test.ts", "apps/*/src/**/*.test.ts", "scripts/**/*.test.ts"],
		// Windows runners run Git and SQLite fixtures about ten times slower.
		testTimeout: process.platform === "win32" ? 45_000 : 15_000,
	},
});
