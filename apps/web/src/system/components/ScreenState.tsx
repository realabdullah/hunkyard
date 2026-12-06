import type { ReactNode } from "react";
import { cx } from "../lib/cx";
import { Icon } from "./Icon";
import styles from "./ScreenState.module.css";

type StateProps = { title: ReactNode; description?: ReactNode; action?: ReactNode; className?: string | undefined };

const Layout = ({
	title,
	description,
	action,
	className,
	mark,
	...aria
}: StateProps & { mark?: ReactNode; role?: string; "aria-busy"?: boolean }) => {
	return (
		<div {...aria} className={cx(styles.state, className)}>
			{mark}
			<p className={styles.title}>{title}</p>
			{description && <p className={styles.description}>{description}</p>}
			{action && <div className={styles.action}>{action}</div>}
		</div>
	);
};

/** Nothing to show yet: says what would appear here and how to get it. */
export const EmptyState = (props: StateProps) => <Layout {...props} />;

/** Waiting on the server: a polite status with a slow spinner. */
export const LoadingState = (props: StateProps) => (
	<Layout {...props} role="status" aria-busy mark={<span className={styles.spinner} aria-hidden="true" />} />
);

/** Something failed: says what, why if known, and the way out. Announced at once. */
export const ErrorState = (props: StateProps) => (
	<Layout {...props} role="alert" mark={<Icon name="alert" size={18} className={styles.alert} />} className={cx(styles.error, props.className)} />
);
