import type { Finding, FindingStatus } from "@hunkyard/domain";
import { useMemo, useState } from "react";
import { Button, Dialog, Icon, Segmented, Switch, useToast } from "../../system";
import { toneOf } from "./model/findings";
import { buildHandoff, downloadHandoff, type HandoffFile, type HandoffFormat, handoffFormatMeta, type Note, type Verdict } from "./model/handoff";
import { splitPath } from "./model/paths";
import styles from "./VerdictDialog.module.css";

export type HandoffFinding = { finding: Finding; status: FindingStatus };

type StatusFilter = "accepted" | "open" | "all";

type VerdictProps = {
	open: boolean;
	close: () => void;
	files: HandoffFile[];
	findings: HandoffFinding[];
	notes: Note[];
	scope?: string | undefined;
	unread: number;
	undecided: number;
	canSaveVerdict?: boolean | undefined;
	finish: (decision: Verdict, handoff: string) => Promise<boolean>;
};

const copyText = async (text: string) => {
	try {
		await navigator.clipboard.writeText(text);
		return true;
	} catch (cause) {
		console.warn("Clipboard refused the handoff", cause);
		return false;
	}
};

type PickItem = { key: string; kind: "finding"; finding: Finding; status: FindingStatus } | { key: string; kind: "note"; note: Note };

const filterFindings = (items: HandoffFinding[], filter: StatusFilter) => {
	if (filter === "accepted") return items.filter((entry) => entry.status === "accepted");
	if (filter === "open") return items.filter((entry) => entry.status !== "accepted");
	return items;
};

const initialFilterOf = (findings: HandoffFinding[], notes: Note[]): StatusFilter => {
	if (findings.some((entry) => entry.status === "accepted") || notes.length > 0) return "accepted";
	if (findings.length > 0) return "open";
	return "all";
};

const copyNotice = (copied: boolean, count: number, label: string) =>
	copied
		? { title: `Copied ${label.toLowerCase()}`, description: `${count} item${count === 1 ? "" : "s"} copied.` }
		: { title: "Couldn’t copy to clipboard", description: "Copy the text from the preview directly." };

const verdictNotice = (copied: boolean) =>
	copied
		? { title: "Copied & verdict saved", description: "Paste it where your agent works." }
		: { title: "Verdict saved, but copying failed", description: "Open Hand off again to copy it." };

const submitNotice = (isPdf: boolean, copied: boolean, count: number, label: string, savedVerdict: boolean) => {
	if (isPdf) return { title: savedVerdict ? "Print dialog opened & verdict saved" : "Choose ‘Save as PDF’ in the print dialog" };
	return savedVerdict ? verdictNotice(copied) : copyNotice(copied, count, label);
};

const openSummary = (unread: number, undecided: number) => {
	const left = [
		unread ? `${unread} file${unread === 1 ? "" : "s"} unread` : null,
		undecided ? `${undecided} finding${undecided === 1 ? "" : "s"} undecided` : null,
	].filter(Boolean);
	return left.length ? `Still open: ${left.join(" · ")}. Copy or download anytime.` : "Every file read and every finding decided.";
};

const primaryLabel = (recordVerdict: boolean, format: HandoffFormat) => {
	if (format === "pdf") return recordVerdict ? "Save PDF & verdict" : "Save as PDF";
	if (recordVerdict) return "Copy & save verdict";
	return `Copy ${format === "agent" ? "for agent" : handoffFormatMeta[format].label}`;
};

const ItemRow = ({ item, checked, toggle }: { item: PickItem; checked: boolean; toggle: () => void }) => {
	if (item.kind === "note") {
		const { name } = splitPath(item.note.path);
		return (
			<label className={styles.item}>
				<input type="checkbox" checked={checked} onChange={toggle} />
				<span className={styles.noteBadge}>note</span>
				<span className={styles.itemTitle}>{item.note.text}</span>
				<code className={styles.itemLoc}>{item.note.line === null ? name : `${name}:${item.note.line}`}</code>
			</label>
		);
	}
	const { name } = splitPath(item.finding.file);
	return (
		<label className={styles.item}>
			<input type="checkbox" checked={checked} onChange={toggle} />
			<i className={styles.dot} data-tone={toneOf[item.finding.severity]} aria-hidden="true" />
			<span className={styles.itemTitle}>{item.finding.title}</span>
			<code className={styles.itemLoc}>
				{name}:{item.finding.line}
			</code>
		</label>
	);
};

const ItemPicker = ({
	filter,
	setFilter,
	counts,
	visible,
	selected,
	toggle,
	selectAll,
	clearAll,
}: {
	filter: StatusFilter;
	setFilter: (next: StatusFilter) => void;
	counts: { accepted: number; open: number; all: number };
	visible: PickItem[];
	selected: Set<string>;
	toggle: (key: string) => void;
	selectAll: () => void;
	clearAll: () => void;
}) => (
	<section className={styles.picker} aria-label="Items to include">
		<div className={styles.pickerHead}>
			<Segmented
				label="Filter findings"
				value={filter}
				onChange={setFilter}
				options={[
					{ value: "accepted", label: `Accepted · ${counts.accepted}` },
					{ value: "open", label: `Open · ${counts.open}` },
					{ value: "all", label: `All · ${counts.all}` },
				]}
			/>
			{visible.length > 0 && (
				<div className={styles.bulk}>
					<Button size="sm" variant="quiet" onClick={selectAll}>
						Select all
					</Button>
					<Button size="sm" variant="quiet" onClick={clearAll}>
						Clear
					</Button>
				</div>
			)}
		</div>
		{visible.length > 0 ? (
			<div className={styles.items}>
				{visible.map((item) => (
					<ItemRow key={item.key} item={item} checked={selected.has(item.key)} toggle={() => toggle(item.key)} />
				))}
			</div>
		) : (
			<p className={styles.hint}>
				{filter === "accepted"
					? "No accepted findings yet. Switch to Open or All to include undecided findings, or add a note."
					: "No findings in this filter."}
			</p>
		)}
	</section>
);

/**
 * Self-contained handoff for a coding agent: filter by status, cherry-pick items, toggle detail, and copy anytime.
 * Recording a review verdict is optional and decoupled from copying.
 */
export const VerdictDialog = ({ open, close, files, findings, notes, scope, unread, undecided, canSaveVerdict = true, finish }: VerdictProps) => {
	const defaultFilter = initialFilterOf(findings, notes);
	const [filter, setFilterState] = useState<StatusFilter>(defaultFilter);
	const [excluded, setExcluded] = useState<Set<string>>(() => new Set());
	const [format, setFormat] = useState<HandoffFormat>("agent");
	const [detailed, setDetailed] = useState(true);
	const [summary, setSummary] = useState("");
	const [recordVerdict, setRecordVerdict] = useState(false);
	const [verdict, setVerdict] = useState<Verdict>("request-changes");
	const [saving, setSaving] = useState(false);
	const toast = useToast();

	const acceptedCount = findings.filter((entry) => entry.status === "accepted").length;
	const openCount = findings.length - acceptedCount;
	const visible = useMemo<PickItem[]>(() => {
		const findingItems: PickItem[] = filterFindings(findings, filter).map((entry) => ({
			key: `f:${entry.finding.id}`,
			kind: "finding",
			finding: entry.finding,
			status: entry.status,
		}));
		const noteItems: PickItem[] = notes.map((note) => ({ key: `n:${note.id}`, kind: "note", note }));
		return [...findingItems, ...noteItems];
	}, [findings, filter, notes]);

	const selectedKeys = useMemo(() => new Set(visible.filter((item) => !excluded.has(item.key)).map((item) => item.key)), [visible, excluded]);
	const chosenFindings = visible.flatMap((item) => (item.kind === "finding" && selectedKeys.has(item.key) ? [item.finding] : []));
	const chosenNotes = visible.flatMap((item) => (item.kind === "note" && selectedKeys.has(item.key) ? [item.note] : []));

	const handoff = buildHandoff({
		files,
		findings: chosenFindings,
		notes: chosenNotes,
		scope,
		format,
		detailed,
		verdict: recordVerdict ? verdict : undefined,
		summary,
	});
	const formatMeta = handoffFormatMeta[format];
	const nothingSelected = chosenFindings.length === 0 && chosenNotes.length === 0 && !summary.trim();
	const disabled = recordVerdict ? verdict === "request-changes" && nothingSelected : nothingSelected;

	const changeFilter = (next: StatusFilter) => {
		setFilterState(next);
		setExcluded(new Set());
	};

	const toggleItem = (key: string) => {
		setExcluded((current) => {
			const next = new Set(current);
			if (next.has(key)) next.delete(key);
			else next.add(key);
			return next;
		});
	};

	const submit = async () => {
		setSaving(true);
		const isPdf = format === "pdf";
		const copied = isPdf ? false : await copyText(handoff);
		if (isPdf) downloadHandoff(handoff, "pdf");
		const shouldSave = recordVerdict && canSaveVerdict;
		const saved = shouldSave ? await finish(verdict, handoff) : true;
		setSaving(false);
		if (!saved) return;
		if (!isPdf || shouldSave) close();
		toast(submitNotice(isPdf, copied, chosenFindings.length + chosenNotes.length, formatMeta.label, shouldSave));
	};

	const download = () => {
		const targetFormat: HandoffFormat = format === "pdf" ? "html" : format;
		downloadHandoff(handoff, targetFormat);
		const ext = handoffFormatMeta[targetFormat].ext;
		toast({
			title: `Downloaded hunkyard-findings.${ext}`,
			description: `${chosenFindings.length + chosenNotes.length} item${chosenFindings.length + chosenNotes.length === 1 ? "" : "s"}.`,
		});
	};

	return (
		<Dialog
			open={open}
			onClose={close}
			size="lg"
			title="Hand off & share"
			description={openSummary(unread, undecided)}
			actions={
				<>
					<Button variant="quiet" onClick={close}>
						Close
					</Button>
					<Button icon={<Icon name="download" size={14} />} disabled={disabled} onClick={download}>
						Download .{format === "pdf" ? "html" : formatMeta.ext}
					</Button>
					<Button variant="primary" shortcut={["mod", "enter"]} loading={saving} disabled={disabled} onClick={() => void submit()}>
						{primaryLabel(recordVerdict, format)}
					</Button>
				</>
			}
		>
			<form
				className={styles.form}
				onSubmit={(event) => {
					event.preventDefault();
					if (!disabled) void submit();
				}}
			>
				<ItemPicker
					filter={filter}
					setFilter={changeFilter}
					counts={{ accepted: acceptedCount, open: openCount, all: findings.length }}
					visible={visible}
					selected={selectedKeys}
					toggle={toggleItem}
					selectAll={() => setExcluded(new Set())}
					clearAll={() => setExcluded(new Set(visible.map((item) => item.key)))}
				/>
				<div className={styles.options}>
					<Segmented
						label="Output format"
						value={format}
						onChange={setFormat}
						options={[
							{ value: "agent", label: handoffFormatMeta.agent.label },
							{ value: "markdown", label: handoffFormatMeta.markdown.label },
							{ value: "text", label: handoffFormatMeta.text.label },
							{ value: "json", label: handoffFormatMeta.json.label },
							{ value: "html", label: handoffFormatMeta.html.label },
							{ value: "pdf", label: handoffFormatMeta.pdf.label },
						]}
					/>
					<Switch
						label="Include full explanation & evidence"
						description="Best when the recipient did not write this code and needs full context."
						checked={detailed}
						onChange={(event) => setDetailed(event.target.checked)}
					/>
					{canSaveVerdict && (
						<Switch label="Also record a review verdict" checked={recordVerdict} onChange={(event) => setRecordVerdict(event.target.checked)} />
					)}
					{canSaveVerdict && recordVerdict && (
						<Segmented
							label="Verdict"
							value={verdict}
							onChange={setVerdict}
							options={[
								{ value: "request-changes", label: "Request changes" },
								{ value: "approve", label: "Approve" },
							]}
						/>
					)}
				</div>
				<textarea
					className={styles.summary}
					aria-label="Additional context for the agent"
					placeholder="Additional instructions or context (optional)"
					maxLength={8000}
					value={summary}
					onChange={(event) => setSummary(event.target.value)}
					onKeyDown={(event) => {
						if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !disabled) {
							event.preventDefault();
							void submit();
						}
					}}
				/>
				<section className={styles.preview} aria-label="Preview">
					<h3>{formatMeta.label} preview</h3>
					{format === "html" || format === "pdf" ? (
						<iframe className={styles.htmlPreview} title="Formatted report preview" sandbox="" srcDoc={handoff} />
					) : (
						<pre>{handoff}</pre>
					)}
				</section>
			</form>
		</Dialog>
	);
};
