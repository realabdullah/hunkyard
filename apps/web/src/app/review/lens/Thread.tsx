import type { ModelTarget } from "@hunkyard/domain";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Button, Segmented } from "../../../system";
import { destinationsOf, reachOf } from "../../start/destinations";
import type { Message, Outgoing, ThreadState } from "../use-thread";
import styles from "./Thread.module.css";

type ThreadProps = { thread: ThreadState; target: ModelTarget; about: "finding" | "review"; close: () => void };

const markdown: Components = {
	// Model text is untrusted: links open outside the app and images are never fetched.
	a: ({ href, children }) =>
		href && /^https?:\/\//i.test(href) ? (
			<a href={href} target="_blank" rel="noreferrer noopener">
				{children}
			</a>
		) : (
			<span>{children}</span>
		),
	img: ({ alt }) => <span>{alt || "image"}</span>,
};

const Answer = ({ text }: { text: string }) => (
	<div className={styles.answer}>
		<ReactMarkdown remarkPlugins={[remarkGfm]} components={markdown}>
			{text}
		</ReactMarkdown>
	</div>
);

const clock = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

const Saved = ({ message, react }: { message: Message; react: ThreadState["react"] }) => {
	const mine = message.actor === "user";
	return (
		<li className={styles.message} data-actor={message.actor}>
			<p className={styles.who}>
				{mine ? <b>You</b> : <span className={styles.modelTag}>{message.target?.model ?? "Model"}</span>}
				{message.kind === "note" && <span>note</span>}
				<time dateTime={message.createdAt}>{clock(message.createdAt)}</time>
			</p>
			{mine ? <p className={styles.text}>{message.text}</p> : <Answer text={message.text} />}
			{!mine && (
				<p className={styles.reactions}>
					{(["helpful", "disagree"] as const).map((reaction) => (
						<button key={reaction} type="button" aria-pressed={message.reactions.includes(reaction)} onClick={() => void react(message, reaction)}>
							{reaction === "helpful" ? "Helpful" : "Disagree"}
						</button>
					))}
				</p>
			)}
		</li>
	);
};

const InFlight = ({ outgoing, model }: { outgoing: Outgoing; model: string }) => (
	<>
		<li className={styles.message} data-actor="user">
			<p className={styles.who}>
				<b>You</b>
				<span>{outgoing.kind === "note" ? "saving…" : "sent"}</span>
			</p>
			<p className={styles.text}>{outgoing.text}</p>
		</li>
		{outgoing.kind === "question" && (
			<li className={styles.message} data-actor="assistant" aria-live="polite">
				<p className={styles.who}>
					<span className={styles.modelTag}>{model}</span>
				</p>
				{outgoing.answer ? (
					<Answer text={outgoing.answer} />
				) : (
					<p className={styles.thinking}>
						<span className={styles.dots} aria-hidden="true">
							<i />
							<i />
							<i />
						</span>
						Thinking
					</p>
				)}
			</li>
		)}
	</>
);

/** Writes a question for the model or a note; says where a question goes before it is sent. */
const Composer = ({ thread, target, close }: Omit<ThreadProps, "about">) => {
	const [text, setText] = useState("");
	const [kind, setKind] = useState<Outgoing["kind"]>("question");
	const input = useRef<HTMLTextAreaElement>(null);
	const sending = thread.outgoing !== null;
	const local = reachOf(target) === "local";
	const host = destinationsOf([{ target }])[0]?.host ?? target.endpoint;

	useEffect(() => input.current?.focus(), []);

	const send = () => {
		const draft = text.trim();
		if (!draft || sending) return;
		setText("");
		void thread.send(draft, kind).then((saved) => {
			if (!saved && kind === "note") setText(draft);
		});
	};

	return (
		<form
			className={styles.composer}
			onSubmit={(event) => {
				event.preventDefault();
				send();
			}}
		>
			<textarea
				ref={input}
				className={styles.input}
				rows={2}
				maxLength={8000}
				value={text}
				aria-label={kind === "question" ? "Question for the model" : "Note"}
				placeholder={kind === "question" ? "Ask the model…" : "Write a note…"}
				onChange={(event) => setText(event.target.value)}
				onKeyDown={(event) => {
					if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
						event.preventDefault();
						send();
					}
					if (event.key === "Escape") close();
				}}
			/>
			<div className={styles.composerFoot}>
				<Segmented
					size="sm"
					label="Message type"
					value={kind}
					onChange={setKind}
					options={[
						{ value: "question", label: "Ask" },
						{ value: "note", label: "Note" },
					]}
				/>
				<span className={styles.destination} data-leaves={(kind === "question" && !local) || undefined}>
					<span className={styles.dot} aria-hidden="true" />
					{kind === "question" ? `Answered by ${target.model} · ${host}` : "Saved on this machine"}
				</span>
				{sending && kind === "question" ? (
					<Button size="sm" onClick={thread.stop}>
						Stop
					</Button>
				) : (
					<Button size="sm" variant="primary" type="submit" shortcut={["mod", "enter"]} disabled={!text.trim() || sending}>
						{kind === "question" ? "Ask" : "Save"}
					</Button>
				)}
			</div>
		</form>
	);
};

/** Questions to the model and the reviewer's notes about one finding or the whole review, with answers written as they arrive. */
export const Thread = ({ thread, target, about, close }: ThreadProps) => (
	<section className={styles.thread} aria-label={about === "finding" ? "Discussion of this finding" : "Discussion of this review"}>
		{thread.messages.length > 0 || thread.outgoing ? (
			<ol className={styles.messages}>
				{thread.messages.map((message) => (
					<Saved key={message.id} message={message} react={thread.react} />
				))}
				{thread.outgoing && <InFlight outgoing={thread.outgoing} model={target.model} />}
			</ol>
		) : (
			<p className={styles.empty}>
				{about === "finding"
					? "Ask whether it’s real, how to fix it, or what would catch it."
					: "Ask about the whole change, or keep notes for later."}
			</p>
		)}
		<Composer thread={thread} target={target} close={close} />
	</section>
);
