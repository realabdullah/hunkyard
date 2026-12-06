import type { SessionSummary } from "@hunkyard/domain";
import { scopeLabels } from "../start/scope";

export const statusText: Record<SessionSummary["status"], string> = {
	queued: "Queued",
	running: "Reviewing",
	completed: "Done",
	failed: "Failed",
	cancelled: "Stopped",
};

export const isLive = (status: SessionSummary["status"]) => status === "queued" || status === "running";

const fileName = (path: string) => path.split("/").pop() ?? path;

/** "Staged changes · 7 files", "#12 Fix refresh": what a person would call the review. */
export const sessionTitle = ({ snapshot }: SessionSummary) => {
	if (snapshot.pullRequest) return `#${snapshot.pullRequest.number} ${snapshot.pullRequest.title}`;
	const scope = snapshot.scope ? scopeLabels[snapshot.scope].menu : "Review";
	const [only] = snapshot.files;
	if (snapshot.files.length === 1 && only) return `${scope} · ${fileName(only)}`;
	return `${scope} · ${snapshot.files.length} files`;
};

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
const units: [Intl.RelativeTimeFormatUnit, number][] = [
	["day", 86400],
	["hour", 3600],
	["minute", 60],
];

export const timeAgo = (iso: string, now = Date.now()) => {
	const seconds = Math.round((new Date(iso).getTime() - now) / 1000);
	const unit = units.find(([, size]) => Math.abs(seconds) >= size);
	return unit ? relative.format(Math.round(seconds / unit[1]), unit[0]) : "just now";
};

export const findingsText = (count: number | undefined) => (count === 1 ? "1 finding" : `${count ?? 0} findings`);
