import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { promisify } from "node:util";
import { containsSecret } from "./secrets";

const { stdout } = await promisify(execFile)("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
	maxBuffer: 64 * 1024 * 1024,
});
let failures = 0;
for (const file of stdout.split("\0").filter(Boolean)) {
	if (file.endsWith("pnpm-lock.yaml")) continue;
	const text = await readFile(file, "utf8").catch(() => null);
	if (text !== null && containsSecret(text)) {
		console.error(`Possible secret in ${file} (value redacted).`);
		failures += 1;
	}
}
if (failures) process.exitCode = 1;
else console.log("Committable files checked for secret patterns.");
