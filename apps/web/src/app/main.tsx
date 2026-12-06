import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../system/styles/index.css";
import { App } from "./App";
import { applySavedAppearance } from "./shell/appearance";

applySavedAppearance();
const root = document.getElementById("root");
if (!root) throw new Error("Hunkyard root element is missing.");
createRoot(root).render(
	<StrictMode>
		<App />
	</StrictMode>,
);
