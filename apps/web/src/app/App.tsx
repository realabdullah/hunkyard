import { useCallback, useEffect, useState } from "react";
import { ToastProvider } from "../system";
import { unauthorizedEvent } from "./api/client";
import { currentToken, setToken } from "./api/token";
import { Connect } from "./connect/Connect";
import { HistoryView } from "./history/HistoryView";
import { ReviewWorkspace } from "./review/ReviewWorkspace";
import { SettingsView } from "./settings/SettingsView";
import { Shell } from "./shell/Shell";
import { StartReview } from "./start/StartReview";
import { useWorkspace, WorkspaceProvider } from "./workspace/Workspace";

const Screen = () => {
	const { view } = useWorkspace();
	if (view.kind === "review") return <ReviewWorkspace key={view.id} id={view.id} />;
	if (view.kind === "history") return <HistoryView />;
	if (view.kind === "settings") return <SettingsView key={view.tab ?? "models"} initialTab={view.tab} />;
	return <StartReview />;
};

export const App = () => {
	const [connected, setConnected] = useState(() => Boolean(currentToken()));
	const disconnect = useCallback(() => {
		setToken("");
		setConnected(false);
	}, []);
	useEffect(() => {
		window.addEventListener(unauthorizedEvent, disconnect);
		return () => window.removeEventListener(unauthorizedEvent, disconnect);
	}, [disconnect]);

	return (
		<ToastProvider>
			{connected ? (
				<WorkspaceProvider disconnect={disconnect}>
					<Shell>
						<Screen />
					</Shell>
				</WorkspaceProvider>
			) : (
				<Connect onConnect={() => setConnected(true)} />
			)}
		</ToastProvider>
	);
};
