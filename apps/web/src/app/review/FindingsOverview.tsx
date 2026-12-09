import type { MouseEvent } from "react";
import { useRef } from "react";
import { Icon, Popover } from "../../system";
import { useHotkeys } from "../keys/use-hotkeys";
import styles from "./FindingsOverview.module.css";
import { isSettled, severityWord, toneOf } from "./model/findings";
import { splitPath } from "./model/paths";
import type { ReviewModel } from "./model/review-model";
import type { SelectionState } from "./use-selection";

const closeAfter = (event: MouseEvent<HTMLElement>, go: () => void) => {
	event.currentTarget.closest<HTMLElement>("[popover]")?.hidePopover();
	go();
};

/** Every file with findings and what was found in it, one click from the map at any zoom. */
export const FindingsOverview = ({ model, selection }: { model: ReviewModel; selection: SelectionState }) => {
	const trigger = useRef<HTMLButtonElement>(null);
	const files = [...model.files.values()].filter((file) => file.findings.length);
	useHotkeys({ overview: files.length ? () => trigger.current?.click() : undefined });
	if (!files.length) return null;
	const clean = model.files.size - files.length;
	return (
		<Popover
			label="Files with findings"
			title="Files with findings"
			trigger={(props) => (
				<button {...props} ref={trigger} type="button" className={styles.trigger}>
					{files.length === 1 ? "1 file" : `${files.length} files`} with findings
					<Icon name="chevronDown" size={12} />
				</button>
			)}
		>
			<ol className={styles.files}>
				{files.map((file) => {
					const { name } = splitPath(file.stop.path);
					const open = file.findings.filter((finding) => !isSettled(model.status(finding))).length;
					return (
						<li key={file.stop.path}>
							<button
								type="button"
								className={styles.file}
								title={file.stop.path}
								onClick={(event) => closeAfter(event, () => selection.openFile(file.stop.path))}
							>
								<span className={styles.order}>{file.order}</span>
								<code>{name}</code>
								<small>{open ? `${open} open` : "all decided"}</small>
							</button>
							<ul className={styles.findings}>
								{file.findings.map((finding) => (
									<li key={finding.id}>
										<button
											type="button"
											className={styles.finding}
											data-tone={toneOf[finding.severity]}
											data-done={isSettled(model.status(finding)) || undefined}
											title={finding.title}
											aria-label={`${finding.title}, ${severityWord[finding.severity]}, line ${finding.line}`}
											onClick={(event) => closeAfter(event, () => selection.focus(finding.id))}
										>
											<i aria-hidden="true" />
											<span>{finding.title}</span>
											<small>L{finding.line}</small>
										</button>
									</li>
								))}
							</ul>
						</li>
					);
				})}
			</ol>
			{clean > 0 && <p className={styles.clean}>{clean === 1 ? "1 other file has" : `${clean} other files have`} no findings</p>}
		</Popover>
	);
};
