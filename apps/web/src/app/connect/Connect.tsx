import { type FormEvent, useState } from "react";
import { Button, Field, Icon } from "../../system";
import { ApiError, errorMessage } from "../api/client";
import { fetchHealth } from "../api/endpoints";
import { setToken } from "../api/token";
import { BrandMark } from "../shell/BrandMark";
import styles from "./Connect.module.css";

const devOrigin = "http://127.0.0.1:5173";

/** Turns the server's refusals into what to do next; a bare "Origin not allowed" helps nobody. */
const connectProblem = (cause: unknown) => {
	if (cause instanceof ApiError && cause.status === 401)
		return "Hunkyard didn’t accept this token. Copy it again from the terminal; it changes each time Hunkyard starts.";
	if (cause instanceof ApiError && cause.status === 403 && window.location.origin !== devOrigin)
		return `Hunkyard only answers pages it served. Open ${devOrigin} or the address Hunkyard printed, not ${window.location.host}.`;
	return errorMessage(cause, "Couldn’t connect.");
};

/** Checks the token against the server before going in, so a wrong one fails here and says why. */
export const Connect = ({ onConnect }: { onConnect: () => void }) => {
	const [value, setValue] = useState("");
	const [checking, setChecking] = useState(false);
	const [problem, setProblem] = useState("");

	const submit = async (event: FormEvent) => {
		event.preventDefault();
		if (!value.trim()) return setProblem("Paste the token Hunkyard printed when it started.");
		setChecking(true);
		setProblem("");
		setToken(value);
		try {
			await fetchHealth();
			onConnect();
		} catch (cause) {
			setToken("");
			setProblem(connectProblem(cause));
		} finally {
			setChecking(false);
		}
	};

	return (
		<div className={styles.frame}>
			<main className={styles.card} aria-labelledby="connect-title">
				<BrandMark size={28} />
				<h1 id="connect-title" className={styles.title}>
					Connect to your local workspace
				</h1>
				<p className={styles.lede}>
					Hunkyard runs on your machine. Start it from your project with <code>hunkyard</code> and this page connects on its own. Started it with{" "}
					<code>--no-browser</code>? Paste the token it printed.
				</p>
				<form className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
					<Field
						label="Connection token"
						type="password"
						autoComplete="off"
						spellCheck={false}
						value={value}
						error={problem || undefined}
						onChange={(event) => {
							setValue(event.target.value);
							setProblem("");
						}}
					/>
					<Button type="submit" variant="primary" loading={checking} icon={<Icon name="arrowRight" />} className={styles.submit}>
						{checking ? "Checking…" : "Connect"}
					</Button>
				</form>
				<p className={styles.foot}>
					<Icon name="lock" size={14} />
					Stays connected in this browser until Hunkyard restarts or you disconnect.
				</p>
			</main>
		</div>
	);
};
