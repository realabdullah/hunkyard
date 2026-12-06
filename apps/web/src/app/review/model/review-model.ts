import type { Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { type DiffRow, diffRows } from "./diff-rows";
import { findingsOnRoute, remaining, runIdOf, statusOf } from "./findings";
import { type Cell, fingerprint } from "./fingerprint";
import { layoutMap } from "./map-layout";
import { guidedRoute, type Stop } from "./route";
import { unseenOf } from "./trace";

export const pinsShown = 3;
const nodeBase = 78;
const pinHeight = 26;
const ghostHeight = 64;

export type FileView = { stop: Stop; order: number; rows: DiffRow[]; findings: Finding[]; print: Cell[] };

/** Everything the workspace draws, derived once per change to the session or its decisions. */
export const buildReviewModel = (session: ReviewSession, interaction: Interaction) => {
	const runId = runIdOf(session);
	const status = (finding: Finding): FindingStatus => statusOf(interaction, runId, finding);
	const route = guidedRoute(session.snapshot);
	const findings = findingsOnRoute(route, session.findings);
	const files = new Map<string, FileView>(
		route.map((stop, index) => {
			const rows = diffRows(session.snapshot, stop.path);
			const own = findings.filter((finding) => finding.file === stop.path);
			return [stop.path, { stop, order: index + 1, rows, findings: own, print: fingerprint(rows, own) }];
		}),
	);
	const reviewed = interaction.walkthrough.reviewed.filter((entry) => entry.snapshotId === session.snapshot.id).map((entry) => entry.path);
	const read = new Set(reviewed);
	const outside = new Map(
		unseenOf(session)
			.filter((entry) => entry.kind === "left-out" && !files.has(entry.path))
			.map((entry) => [entry.path, entry.why]),
	);
	const heightOf = (path: string) => {
		const file = files.get(path);
		if (!file) return ghostHeight;
		const pins = Math.max(1, Math.min(pinsShown, file.findings.length));
		return nodeBase + pins * pinHeight + (file.findings.length > pinsShown ? pinHeight - 6 : 0);
	};
	return {
		runId,
		status,
		route,
		findings,
		files,
		read,
		outside,
		layout: layoutMap(route, [...outside.keys()], heightOf),
		left: remaining(route, findings, status, read),
	};
};

export type ReviewModel = ReturnType<typeof buildReviewModel>;
