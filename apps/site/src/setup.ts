import { $, $$ } from "./dom";

const local = (provider: string, endpoint: string, runtime: string) => ({
	command: `hunkyard config --provider ${provider} --endpoint ${endpoint} --model qwen2.5-coder:7b --privacy local-only`,
	note: `Use a model you have in ${runtime}. Local-only mode blocks every other destination.`,
});
const hosted = (provider: string, model: string, key: string) => ({
	command: `hunkyard config --provider ${provider} --model ${model} --privacy cloud-allowed --allow-cloud`,
	note: `Set ${key} in your environment first. Consent covers this repository only; revoke it with hunkyard config --revoke-cloud.`,
});
const providers: Record<string, { command: string; note: string }> = {
	ollama: local("ollama", "http://127.0.0.1:11434", "Ollama"),
	"lm-studio": local("lm-studio", "http://127.0.0.1:1234/v1", "LM Studio"),
	"llama-cpp": local("llama-cpp", "http://127.0.0.1:8080/v1", "your llama.cpp server"),
	compatible: local("compatible", "http://127.0.0.1:8080/v1", "your server"),
	openai: hosted("openai", "gpt-4.1-mini", "OPENAI_API_KEY"),
	deepseek: hosted("deepseek", "deepseek-chat", "DEEPSEEK_API_KEY"),
	openrouter: hosted("openrouter", "anthropic/claude-sonnet-4", "OPENROUTER_API_KEY"),
	"claude-code": {
		command: "hunkyard config --provider claude-code --model sonnet --privacy cloud-allowed --allow-cloud",
		note: "Uses your Claude Code CLI token from CLAUDE_CODE_OAUTH_TOKEN or stored in Settings. Tools and sessions stay disabled.",
	},
	codex: {
		command: "hunkyard config --provider codex --model o4-mini --privacy cloud-allowed --allow-cloud",
		note: "Runs your installed Codex CLI in read-only ephemeral mode using your existing Codex login.",
	},
};

export const initSetup = () => {
	const options = $$<HTMLButtonElement>("[data-provider]");
	const choose = (provider: string, focus = false) => {
		const setup = providers[provider];
		if (!setup) return;
		for (const option of options) {
			const on = option.dataset.provider === provider;
			option.setAttribute("aria-pressed", String(on));
			option.tabIndex = on ? 0 : -1;
			if (on && focus) option.focus();
		}
		$("#setup-cmd").textContent = setup.command;
		$("#setup-copy").dataset.copy = setup.command;
		$("#setup-note").textContent = setup.note;
	};

	$("#providers").addEventListener("click", (event) => {
		const provider = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-provider]")?.dataset.provider : undefined;
		if (provider) choose(provider);
	});
	$("#providers").addEventListener("keydown", (event) => {
		const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
		if (!step) return;
		event.preventDefault();
		event.stopPropagation();
		const index = options.findIndex((option) => option.getAttribute("aria-pressed") === "true");
		const next = options[(index + step + options.length) % options.length];
		if (next?.dataset.provider) choose(next.dataset.provider, true);
	});

	choose("ollama");
};
