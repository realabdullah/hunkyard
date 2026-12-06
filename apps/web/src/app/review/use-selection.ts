import { useCallback, useEffect, useRef, useState } from "react";
import { isSettled, nextUndecided } from "./model/findings";
import type { ReviewModel } from "./model/review-model";

type Selection = { path: string | null; findingId: string | null; lens: boolean };

const startingPoint = (model: ReviewModel): Selection => {
	const first = nextUndecided(model.findings, null, model.status);
	if (first) return { path: first.file, findingId: first.id, lens: true };
	const unread = model.route.find((stop) => !model.read.has(stop.path)) ?? model.route[0];
	return { path: unread?.path ?? null, findingId: null, lens: true };
};

const clamp = (index: number, length: number) => Math.min(length - 1, Math.max(0, index));

/** Where the reviewer is: the file in the lens, the finding in focus, and whether the lens is open. */
export const useSelection = (model: ReviewModel) => {
	const [selection, setSelection] = useState<Selection>(() => startingPoint(model));
	const current = model.files.get(selection.path ?? "") ?? model.files.get(model.route[0]?.path ?? "") ?? null;
	const focused = current?.findings.find((finding) => finding.id === selection.findingId) ?? null;

	// A live review has no findings at first; when they land, start at the first one unless one is already in focus.
	const hadFindings = useRef(model.findings.length > 0);
	useEffect(() => {
		if (hadFindings.current || !model.findings.length) return;
		hadFindings.current = true;
		setSelection((value) => (value.findingId ? value : { ...startingPoint(model), lens: value.lens }));
	}, [model]);

	const openFile = useCallback(
		(path: string) => {
			const file = model.files.get(path);
			const first = file?.findings.find((finding) => !isSettled(model.status(finding))) ?? file?.findings[0];
			setSelection({ path, findingId: first?.id ?? null, lens: true });
		},
		[model],
	);
	const focus = useCallback(
		(findingId: string) => {
			const finding = model.findings.find((entry) => entry.id === findingId);
			if (finding) setSelection({ path: finding.file, findingId: finding.id, lens: true });
		},
		[model],
	);
	const stepFinding = useCallback(
		(delta: number) => {
			if (!model.findings.length) return;
			const index = model.findings.findIndex((finding) => finding.id === focused?.id);
			const fallback = delta > 0 ? 0 : model.findings.length - 1;
			const next = model.findings[index < 0 ? fallback : clamp(index + delta, model.findings.length)];
			if (next) focus(next.id);
		},
		[focus, focused, model],
	);
	const stepFile = useCallback(
		(delta: number) => {
			const index = model.route.findIndex((stop) => stop.path === current?.stop.path);
			const next = model.route[clamp(index + delta, model.route.length)];
			if (next) openFile(next.path);
		},
		[current, model, openFile],
	);
	const nextOpen = useCallback(() => {
		const next = nextUndecided(model.findings, focused?.id ?? null, model.status);
		if (next) focus(next.id);
		return next;
	}, [focus, focused, model]);
	const toggleLens = useCallback(() => setSelection((value) => ({ ...value, lens: !value.lens })), []);

	return { current, focused, lens: selection.lens, openFile, focus, stepFinding, stepFile, nextOpen, toggleLens };
};

export type SelectionState = ReturnType<typeof useSelection>;
