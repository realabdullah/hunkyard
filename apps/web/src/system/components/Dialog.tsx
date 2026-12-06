import { type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { cx } from "../lib/cx";
import styles from "./Dialog.module.css";
import { IconButton } from "./IconButton";

type ContentProps = {
	title: ReactNode;
	description?: ReactNode;
	children?: ReactNode;
	actions?: ReactNode;
	onClose?: () => void;
	titleId?: string;
	descriptionId?: string;
	className?: string;
};

export const DialogContent = ({ title, description, children, actions, onClose, titleId, descriptionId, className }: ContentProps) => {
	return (
		<div className={cx(styles.content, className)}>
			<header className={styles.header}>
				<h2 id={titleId} className={styles.title}>
					{title}
				</h2>
				{description && (
					<p id={descriptionId} className={styles.description}>
						{description}
					</p>
				)}
			</header>
			{children && <div className={styles.body}>{children}</div>}
			{actions && <footer className={styles.actions}>{actions}</footer>}
			{onClose && <IconButton icon="close" label="Close" shortcut={["Esc"]} size="sm" className={styles.close} onClick={onClose} />}
		</div>
	);
};

export const Dialog = ({
	open,
	onClose,
	size = "md",
	...content
}: Omit<ContentProps, "onClose" | "titleId" | "descriptionId"> & { open: boolean; onClose: () => void; size?: "sm" | "md" | "lg" }) => {
	const id = useId();
	const dialog = useRef<HTMLDialogElement>(null);

	useLayoutEffect(() => {
		const element = dialog.current;
		if (!element) return;
		if (open && !element.open) element.showModal();
		if (!open && element.open) element.close();
	}, [open]);

	return (
		// biome-ignore lint/a11y/useKeyWithClickEvents: a click on the backdrop mirrors Esc, which the cancel event already handles.
		<dialog
			ref={dialog}
			aria-labelledby={`${id}-title`}
			aria-describedby={content.description ? `${id}-description` : undefined}
			className={cx(styles.dialog, styles[size])}
			onCancel={(event) => {
				event.preventDefault();
				onClose();
			}}
			onClick={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<DialogContent {...content} onClose={onClose} titleId={`${id}-title`} descriptionId={`${id}-description`} />
		</dialog>
	);
};
