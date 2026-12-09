// `pnpm benchmark eval …` runs the real-bug eval set; anything else runs the seeded fixture benchmark.
if (process.argv[2] === "eval") await import("./benchmark-eval");
else await import("./benchmark-fixtures");

export {};
