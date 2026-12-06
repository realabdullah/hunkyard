import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "../styles/index.css";
import { Catalogue } from "./Catalogue";

const root = document.getElementById("root");
if (import.meta.env.DEV && root) {
	createRoot(root).render(
		<StrictMode>
			<Catalogue />
		</StrictMode>,
	);
}
