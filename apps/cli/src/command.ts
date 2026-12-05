import type { CliArgs } from "./args";

export type Command<Input> = {
	name: string;
	parse(args: CliArgs): Input | Promise<Input>;
	run(input: Input): Promise<void>;
};

export const printJson = (value: unknown) => console.log(JSON.stringify(value, null, 2));

export const requireFile = (args: CliArgs) => {
	const file = args.value("--file");
	if (!file) throw new Error("--file PATH is required.");
	return file;
};
