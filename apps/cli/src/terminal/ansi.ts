import { stripVTControlCharacters } from "node:util";

const wrap = (enabled: boolean, code: string, text: string) => (enabled ? `\x1b[${code}m${text}\x1b[0m` : text);

export const shouldUseColor = ({ isTTY, env = process.env }: { isTTY?: boolean | undefined; env?: NodeJS.ProcessEnv | undefined } = {}): boolean => {
	if (env.NO_COLOR !== undefined && env.NO_COLOR !== "") return false;
	if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== "") {
		const normalized = env.FORCE_COLOR.trim().toLowerCase();
		return normalized !== "0" && normalized !== "false";
	}
	if (env.TERM === "dumb") return false;
	return Boolean(isTTY);
};

export const stripAnsi = (text: string): string => stripVTControlCharacters(text);

export const visibleLength = (text: string): number => stripAnsi(text).length;

const csiEnd = (text: string, start: number): number => {
	for (let index = start + 2; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		if (code >= 0x40 && code <= 0x7e) return index + 1;
	}
	return text.length;
};

export const truncateAnsi = (text: string, maxWidth: number): string => {
	if (maxWidth <= 0) return "";
	if (visibleLength(text) <= maxWidth) return text;
	const target = maxWidth > 1 ? maxWidth - 1 : maxWidth;
	let out = "";
	let visible = 0;
	let index = 0;
	let styled = false;
	while (index < text.length) {
		if (text[index] === "\x1b" && text[index + 1] === "[") {
			const end = csiEnd(text, index);
			out += text.slice(index, end);
			styled = true;
			index = end;
			continue;
		}
		if (visible >= target) break;
		const codePoint = text.codePointAt(index);
		const char = codePoint === undefined ? "" : String.fromCodePoint(codePoint);
		out += char;
		visible += 1;
		index += char.length;
	}
	const reset = styled ? "\x1b[0m" : "";
	return maxWidth > 1 ? `${out}${reset}…` : `${out}${reset}`;
};

export const terminalControl = {
	clearLine: "\r\x1b[2K",
	clearScreen: "\x1b[2J\x1b[H",
	hideCursor: "\x1b[?25l",
	showCursor: "\x1b[?25h",
	altScreenEnter: "\x1b[?1049h",
	altScreenExit: "\x1b[?1049l",
};

export const createAnsi = (enabled: boolean) => ({
	enabled,
	bold: (text: string) => wrap(enabled, "1", text),
	dim: (text: string) => wrap(enabled, "2", text),
	inverse: (text: string) => wrap(enabled, "7", text),
	red: (text: string) => wrap(enabled, "31", text),
	green: (text: string) => wrap(enabled, "32", text),
	yellow: (text: string) => wrap(enabled, "33", text),
	blue: (text: string) => wrap(enabled, "34", text),
	cyan: (text: string) => wrap(enabled, "36", text),
	gray: (text: string) => wrap(enabled, "90", text),
	badgeRed: (text: string) => wrap(enabled, "1;37;41", text),
	badgeYellow: (text: string) => wrap(enabled, "1;30;43", text),
	badgeCyan: (text: string) => wrap(enabled, "1;30;46", text),
	badgeGreen: (text: string) => wrap(enabled, "1;30;42", text),
});

export type Ansi = ReturnType<typeof createAnsi>;
