import { type SnapshotFileChange, SnapshotFileChangeSchema } from "@hunkyard/domain";

const absentMode = "000000";

const isChangeStatus = (value: string | undefined): value is SnapshotFileChange["status"] =>
	value === "A" || value === "D" || value === "M" || value === "R" || value === "T";

const binaryPaths = (numstat: string) => {
	const paths = new Set<string>();
	for (const record of numstat.split("\0").filter(Boolean)) {
		const firstTab = record.indexOf("\t");
		const secondTab = record.indexOf("\t", firstTab + 1);
		if (firstTab < 0 || secondTab < 0) throw new Error("Malformed Git numstat record.");
		if (record.slice(0, firstTab) === "-" || record.slice(firstTab + 1, secondTab) === "-") paths.add(record.slice(secondTab + 1));
	}
	return paths;
};

const readChange = (records: string[], cursor: number, binary: Set<string>) => {
	const match = records[cursor]?.match(/^:(\d{6}) (\d{6}) ([a-f0-9]+) ([a-f0-9]+) ([ADMRT])\d*$/);
	const path = records[cursor + 1];
	if (!match || !path) throw new Error("Malformed Git raw diff record.");
	const [, oldMode, newMode, oldOid, newOid, status] = match;
	if (!oldMode || !newMode || !oldOid || !newOid || !isChangeStatus(status)) throw new Error("Invalid Git change metadata.");
	const renamed = status === "R";
	const newPath = renamed ? records[cursor + 2] : path;
	if (!newPath) throw new Error("Missing Git rename destination.");
	const change = SnapshotFileChangeSchema.parse({
		status,
		oldPath: status === "A" ? null : path,
		newPath: status === "D" ? null : newPath,
		oldMode: oldMode === absentMode ? null : oldMode,
		newMode: newMode === absentMode ? null : newMode,
		oldOid: oldMode === absentMode ? null : oldOid,
		newOid: newMode === absentMode ? null : newOid,
		binary: binary.has(path) || binary.has(newPath),
	});
	return { change, next: cursor + (renamed ? 3 : 2) };
};

export const parseChanges = (raw: string, numstat: string): SnapshotFileChange[] => {
	const binary = binaryPaths(numstat);
	const records = raw.split("\0");
	const changes: SnapshotFileChange[] = [];
	for (let cursor = 0; cursor < records.length - 1; ) {
		const { change, next } = readChange(records, cursor, binary);
		changes.push(change);
		cursor = next;
	}
	return changes;
};
