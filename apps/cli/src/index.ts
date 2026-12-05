import { assertKnownOptions, readArgs } from "./args";
import { commands } from "./commands";
import { helpText } from "./help";

const main = async () => {
	const args = readArgs(process.argv.slice(2));
	if (args.has("--help")) return console.log(helpText);
	assertKnownOptions(args);
	const command = commands.get(args.command);
	if (!command) throw new Error(`Unknown command: ${args.command}\n${helpText}`);
	await command.run(await command.parse(args));
};

void main().catch((error: unknown) => {
	console.error(error instanceof Error ? error.message : "Hunkyard failed.");
	process.exitCode = 1;
});
