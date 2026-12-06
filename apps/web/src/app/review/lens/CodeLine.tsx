import type { CodeToken } from "../code/highlight";
import type { SideTokens } from "../code/use-highlight";
import type { DiffRow } from "../model/diff-rows";
import type { Tone } from "../model/findings";
import styles from "./Lens.module.css";

const tokensFor = (row: DiffRow, tokens: SideTokens): CodeToken[] | null => {
	if (row.kind === "gap") return null;
	const line = row.kind === "del" ? tokens.old?.[row.oldNo - 1] : tokens.new?.[row.newNo - 1];
	// Shiki sees the whole file; if its line doesn't match the diff's text, plain text is the honest fallback.
	return line && line.map((token) => token.text).join("") === row.text ? line : null;
};

const numberOf = (row: Exclude<DiffRow, { kind: "gap" }>) => (row.kind === "del" ? row.oldNo : row.newNo);

const sideWord = { add: "added", del: "removed", ctx: "unchanged" } as const;

/** One row of the diff: line number, the code, and a severity mark when a finding sits on it. */
export const CodeLine = ({ row, tokens, tone }: { row: DiffRow; tokens: SideTokens; tone: Tone | null }) => {
	if (row.kind === "gap")
		return (
			<div className={styles.gap}>
				<span aria-hidden="true">⋯</span>
				{row.text && <code>{row.text}</code>}
			</div>
		);
	const parts = tokensFor(row, tokens);
	return (
		<div className={styles.line} data-kind={row.kind} data-tone={tone ?? undefined}>
			<span className={styles.number}>
				<span className="visually-hidden">{sideWord[row.kind]} line </span>
				{numberOf(row)}
			</span>
			<code className={styles.code}>
				{parts
					? parts.map((token) => (
							<span key={token.at} data-token={token.kind === "plain" ? undefined : token.kind}>
								{token.text}
							</span>
						))
					: row.text}
			</code>
		</div>
	);
};
