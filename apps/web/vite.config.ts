import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
export default defineConfig({
	plugins: [react()],
	server: { port: 5173, strictPort: true, proxy: { "/api": "http://127.0.0.1:4317" } },
	// `next.html` is the Atlas UI (Phase 9C), built beside the current UI until C7 makes it the only entry.
	build: { rollupOptions: { input: { main: "index.html", next: "next.html" } } },
});
