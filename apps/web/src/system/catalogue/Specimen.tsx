import { type ReactNode, useId } from "react";
import styles from "./Catalogue.module.css";

export type PreviewState = "default" | "hover" | "focus" | "active" | "disabled" | "loading" | "error";
export type StateProps = { "data-preview"?: "hover" | "focus" | "active"; disabled?: boolean };

const stateProps: Record<PreviewState, StateProps> = {
	default: {},
	hover: { "data-preview": "hover" },
	focus: { "data-preview": "focus" },
	active: { "data-preview": "active" },
	disabled: { disabled: true },
	loading: {},
	error: {},
};

export const Section = ({ title, note, children }: { title: string; note?: ReactNode; children: ReactNode }) => {
	const id = useId();
	return (
		<section className={styles.section} aria-labelledby={id}>
			<header className={styles.sectionHead}>
				<h2 id={id}>{title}</h2>
				{note && <p>{note}</p>}
			</header>
			<div className={styles.sectionBody}>{children}</div>
		</section>
	);
};

export const Row = ({ label, children }: { label: string; children: ReactNode }) => {
	return (
		<div className={styles.row}>
			<p className={styles.rowLabel}>{label}</p>
			<div className={styles.rowItems}>{children}</div>
		</div>
	);
};

export const Cell = ({ caption, children }: { caption: string; children: ReactNode }) => {
	return (
		<figure className={styles.cell}>
			<div className={styles.cellBody}>{children}</div>
			<figcaption>{caption}</figcaption>
		</figure>
	);
};

export const States = ({ states, render }: { states: readonly PreviewState[]; render: (props: StateProps, state: PreviewState) => ReactNode }) => {
	return states.map((state) => (
		<Cell key={state} caption={state}>
			{render(stateProps[state], state)}
		</Cell>
	));
};
