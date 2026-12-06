export type Orientation = "vertical" | "horizontal" | "both";

const steps: Record<Orientation, Record<string, 1 | -1>> = {
	vertical: { ArrowDown: 1, ArrowUp: -1 },
	horizontal: { ArrowRight: 1, ArrowLeft: -1 },
	both: { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 },
};

export const stepIndex = (enabled: readonly boolean[], from: number, step: 1 | -1): number | undefined => {
	const count = enabled.length;
	for (let offset = 1; offset <= count; offset++) {
		const index = (((from + step * offset) % count) + count) % count;
		if (enabled[index]) return index;
	}
	return undefined;
};

export const indexForKey = (enabled: readonly boolean[], current: number, key: string, orientation: Orientation): number | undefined => {
	if (key === "Home") return stepIndex(enabled, -1, 1);
	if (key === "End") return stepIndex(enabled, enabled.length, -1);
	const step = steps[orientation][key];
	if (!step) return undefined;
	return stepIndex(enabled, current, step);
};

export const typeaheadIndex = (labels: readonly string[], enabled: readonly boolean[], query: string, current: number): number | undefined => {
	const needle = query.toLocaleLowerCase();
	const count = labels.length;
	const start = query.length > 1 ? current : current + 1;
	for (let offset = 0; offset < count; offset++) {
		const index = (start + offset) % count;
		if (enabled[index] && labels[index]?.toLocaleLowerCase().startsWith(needle)) return index;
	}
	return undefined;
};
