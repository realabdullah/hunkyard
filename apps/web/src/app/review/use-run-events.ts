import { type DomainEvent, DomainEventSchema } from "@hunkyard/domain";
import { useEffect, useRef, useState } from "react";
import { openStream, sseFrames } from "../api/stream";

const longestRetry = 15_000;

/**
 * The review's durable event stream, from the first event on: reviewer progress arrives as it happens and every event
 * asks the caller to refresh. A dropped connection reconnects with backoff and resumes after the last event seen.
 */
export const useRunEvents = (id: string, onEvent: () => void) => {
	const [events, setEvents] = useState<DomainEvent[]>([]);
	const [connected, setConnected] = useState(false);
	const notify = useRef(onEvent);
	notify.current = onEvent;

	useEffect(() => {
		const controller = new AbortController();
		let cursor = 0;
		let failures = 0;
		let retry: number | undefined;
		setEvents([]);

		const receive = async (body: ReadableStream<Uint8Array>) => {
			for await (const frame of sseFrames(body)) {
				const event = DomainEventSchema.parse(JSON.parse(frame.data));
				if (event.sessionId !== id || event.cursor <= cursor) continue;
				cursor = event.cursor;
				setEvents((previous) => [...previous, event]);
				notify.current();
			}
		};
		const connect = async () => {
			try {
				const body = await openStream(`/sessions/${id}/events?after=${cursor}`, controller.signal);
				setConnected(true);
				failures = 0;
				await receive(body);
			} catch (cause) {
				if (controller.signal.aborted) return;
				console.warn("Review events disconnected", cause);
			}
			if (controller.signal.aborted) return;
			setConnected(false);
			failures += 1;
			retry = window.setTimeout(() => void connect(), Math.min(1000 * 2 ** failures, longestRetry));
		};
		void connect();
		return () => {
			controller.abort();
			window.clearTimeout(retry);
		};
	}, [id]);

	return { events, connected };
};
