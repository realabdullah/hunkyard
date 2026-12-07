import type { Finding, FindingStatus, Interaction, ReviewSession } from "@hunkyard/domain";
import { isLive } from "../../workspace/session-text";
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
const ticksHeight = 9;

export type Candidate = { title: string; line: number; severity: Finding["severity"] };

/** While reviewers run, what each has flagged so far, per file and once per line and title. */
const candidatesOf = (session: ReviewSession) => {
	const byFile = new Map<string, Candidate[]>();
	for (const agent of session.orchestration?.agents ?? []) {
		for (const { file, title, line, severity } of agent.findings) {
			const list = byFile.get(file) ?? [];
			if (!list.some((entry) => entry.line === line && entry.title === title)) list.push({ title, line, severity });
			byFile.set(
				file,
				list.sort((a, b) => a.line - b.line),
			);
		}
	}
	return byFile;
};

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
	const live = isLive(session.status);
	const candidates = live ? candidatesOf(session) : new Map<string, Candidate[]>();
	const heightOf = (path: string) => {
		const file = files.get(path);
		if (!file) return ghostHeight;
		const count = live ? (candidates.get(path)?.length ?? 0) : file.findings.length;
		const pins = Math.max(1, Math.min(pinsShown, count));
		return nodeBase + pins * pinHeight + (!live && count > pinsShown ? pinHeight - 6 : 0) + (live ? ticksHeight : 0);
	};
	return {
		runId,
		status,
		route,
		findings,
		files,
		read,
		outside,
		candidates,
		layout: layoutMap(route, [...outside.keys()], heightOf),
		left: remaining(route, findings, status, read),
	};
};

export type ReviewModel = ReturnType<typeof buildReviewModel>;
