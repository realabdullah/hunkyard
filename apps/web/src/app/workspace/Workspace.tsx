import type { HealthResponse, SessionSummary } from "@hunkyard/domain";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Command } from "../../system";
import { errorMessage } from "../api/client";
import { fetchHealth, fetchSessions } from "../api/endpoints";
import { launchRequest } from "../api/token";
import type { SettingsTab } from "../settings/SettingsView";
import { useReviewPlan } from "./use-review-plan";

export type View = { kind: "start" } | { kind: "review"; id: string } | { kind: "history" } | { kind: "settings"; tab?: SettingsTab };

/** A value loaded from the server, with the three states every screen has to draw. */
export type Loaded<T> = { state: "loading" } | { state: "error"; message: string } | { state: "ready"; value: T };

const pollEvery = 4000;
// One missed poll is noise; two in a row means the server went away.
const offlineAfter = 2;
const viewKey = "hunkyard.view";
const settingsTabs: Partial<Record<string, SettingsTab>> = { models: "models", tuning: "tuning", rules: "rules", appearance: "appearance" };

const readStoredView = (): View => {
	if (launchRequest.session) return { kind: "review", id: launchRequest.session };
	try {
		const raw = sessionStorage.getItem(viewKey) ?? "";
		if (raw === "history") return { kind: "history" };
		if (raw.startsWith("review:")) {
			const id = raw.slice(7);
			if (id) return { kind: "review", id };
		}
		if (raw.startsWith("settings:")) {
			const tab = settingsTabs[raw.slice(9)];
			return tab ? { kind: "settings", tab } : { kind: "settings" };
		}
	} catch {
		// Storage blocked: fall back to Start.
	}
	return { kind: "start" };
};

const writeStoredView = (view: View) => {
	const value = view.kind === "review" ? `review:${view.id}` : view.kind === "settings" ? `settings:${view.tab ?? "models"}` : view.kind;
	try {
		sessionStorage.setItem(viewKey, value);
	} catch {
		// Storage blocked: the current screen still works for this load.
	}
};

const useWorkspaceState = (disconnect: () => void) => {
	const [health, setHealth] = useState<Loaded<HealthResponse>>({ state: "loading" });
	const [sessions, setSessions] = useState<Loaded<SessionSummary[]>>({ state: "loading" });
	const [offline, setOffline] = useState(false);
	const [view, setView] = useState<View>(readStoredView);
	/** Commands the open screen adds to the palette, such as rerunning the review in view. */
	const [screenCommands, setScreenCommands] = useState<Command[]>([]);
	const misses = useRef(0);
	const plan = useReviewPlan(health.state === "ready");

	const go = useCallback((next: View) => {
		setView(next);
		writeStoredView(next);
	}, []);

	const reload = useCallback(async () => {
		const [nextHealth, nextSessions] = await Promise.allSettled([fetchHealth(), fetchSessions()]);
		const failed = nextHealth.status === "rejected" || nextSessions.status === "rejected";
		misses.current = failed ? misses.current + 1 : 0;
		setOffline(misses.current >= offlineAfter);
		const keep =
			<T,>(result: PromiseSettledResult<T>, fallback: string) =>
			(current: Loaded<T>): Loaded<T> => {
				if (result.status === "fulfilled") return { state: "ready", value: result.value };
				// A failed poll keeps what is on screen; only a first load turns into an error.
				return current.state === "ready" ? current : { state: "error", message: errorMessage(result.reason, fallback) };
			};
		setHealth(keep(nextHealth, "Couldn’t reach the local server."));
		setSessions(keep(nextSessions, "Couldn’t load recent reviews."));
	}, []);

	useEffect(() => {
		void reload();
		const timer = window.setInterval(() => void reload(), pollEvery);
		return () => window.clearInterval(timer);
	}, [reload]);

	return useMemo(
		() => ({ health, sessions, offline, reload, view, go, plan, disconnect, screenCommands, setScreenCommands }),
		[health, sessions, offline, reload, view, go, plan, disconnect, screenCommands],
	);
};

export type Workspace = ReturnType<typeof useWorkspaceState>;

const WorkspaceContext = createContext<Workspace | null>(null);

export const useWorkspace = () => {
	const workspace = useContext(WorkspaceContext);
	if (!workspace) throw new Error("useWorkspace needs a WorkspaceProvider.");
	return workspace;
};

export const WorkspaceProvider = ({ disconnect, children }: { disconnect: () => void; children: ReactNode }) => {
	const workspace = useWorkspaceState(disconnect);
	return <WorkspaceContext.Provider value={workspace}>{children}</WorkspaceContext.Provider>;
};
