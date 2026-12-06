import { useState } from "react";
import { Button } from "../components/Button";
import styles from "./Catalogue.module.css";
import { Section } from "./Specimen";

const colourGroups = [
	{ name: "Surfaces", tokens: ["canvas", "card", "sunk", "hover", "pressed", "line", "line-strong", "line-control"] },
	{ name: "Ink", tokens: ["ink", "ink-2", "ink-3", "ink-4", "on-ink"] },
	{ name: "Severity", tokens: ["high", "high-strong", "high-bg", "medium", "medium-bg", "low", "low-bg"] },
	{ name: "Diff and privacy", tokens: ["add", "add-bg", "del", "del-bg", "private", "private-bg"] },
];
const typeScale = [
	{ token: "display", sample: "Review the change", weight: "heavy" },
	{ token: "xl", sample: "Apply this patch?", weight: "strong" },
	{ token: "lg", sample: "Three reviewers agree", weight: "strong" },
	{ token: "md", sample: "The handler reads the token before the session check.", weight: "regular" },
	{ token: "sm", sample: "src/server/routes/session.ts · 3 findings", weight: "regular" },
	{ token: "xs", sample: "Updated 2 minutes ago", weight: "medium" },
];
const spaces = ["1", "2", "3", "4", "5", "6", "8", "10", "12"];
const radii = ["xs", "sm", "md", "lg", "xl"];
const durations = ["instant", "fast", "base", "slow"];

export const FoundationsSection = () => {
	const [moved, setMoved] = useState(false);
	return (
		<>
			<Section title="Colour" note="Porcelain and ink. Hue appears only for severity, diff and privacy.">
				{colourGroups.map((group) => (
					<div key={group.name} className={styles.swatchGroup}>
						<h3>{group.name}</h3>
						<ul className={styles.swatches}>
							{group.tokens.map((token) => (
								<li key={token}>
									<span className={styles.swatch} style={{ background: `var(--${token})` }} />
									<code>--{token}</code>
								</li>
							))}
						</ul>
					</div>
				))}
			</Section>

			<Section title="Type" note="Hanken Grotesk for the interface, Red Hat Mono for code with ligatures off.">
				<ul className={styles.typeScale}>
					{typeScale.map((step) => (
						<li key={step.token}>
							<code>--text-{step.token}</code>
							<span
								style={{ fontSize: `var(--text-${step.token})`, fontWeight: `var(--weight-${step.weight})` }}
								className={step.token === "display" ? styles.display : undefined}
							>
								{step.sample}
							</span>
						</li>
					))}
				</ul>
				<pre className={styles.code}>
					<code>
						{'const isStale = (token: Token) => token.expiresAt <= Date.now() || token.scope !== "review";\n'}
						{"// => != !== <= >= -> ::  stay as typed"}
					</code>
				</pre>
			</Section>

			<Section title="Space, radius, elevation">
				<ul className={styles.spaces}>
					{spaces.map((step) => (
						<li key={step}>
							<span className={styles.spaceBar} style={{ width: `var(--space-${step})` }} />
							<code>--space-{step}</code>
						</li>
					))}
				</ul>
				<ul className={styles.radii}>
					{radii.map((step) => (
						<li key={step} style={{ borderRadius: `var(--radius-${step})` }}>
							<code>--radius-{step}</code>
						</li>
					))}
					<li className={styles.e1}>
						<code>--e1</code>
					</li>
					<li className={styles.e2}>
						<code>--e2</code>
					</li>
				</ul>
			</Section>

			<Section title="Motion" note="Every duration falls to zero under reduced motion.">
				<ul className={styles.motion}>
					{durations.map((step) => (
						<li key={step}>
							<code>--duration-{step}</code>
							<span className={styles.track}>
								<span className={styles.dot} data-moved={moved || undefined} style={{ transitionDuration: `var(--duration-${step})` }} />
							</span>
						</li>
					))}
				</ul>
				<div>
					<Button size="sm" onClick={() => setMoved((value) => !value)}>
						Play
					</Button>
				</div>
			</Section>
		</>
	);
};
