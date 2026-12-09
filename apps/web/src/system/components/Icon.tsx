import type { SVGProps } from "react";

const paths = {
	check: "M3.5 8.5l3 3 6-7",
	chevronDown: "M4 6l4 4 4-4",
	close: "M4 4l8 8M12 4l-8 8",
	search: "M7 12A5 5 0 1 0 7 2a5 5 0 0 0 0 10zM10.5 10.5L14 14",
	plus: "M8 3v10M3 8h10",
	more: "M2.75 8a.75.75 0 1 0 1.5 0a.75.75 0 1 0-1.5 0M7.25 8a.75.75 0 1 0 1.5 0a.75.75 0 1 0-1.5 0M11.75 8a.75.75 0 1 0 1.5 0a.75.75 0 1 0-1.5 0",
	copy: "M5.5 5.5V3.5a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-2M3.5 5.5h6a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-6a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z",
	trash: "M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.6a1 1 0 0 0 1 .9h3.8a1 1 0 0 0 1-.9l.6-8.6",
	lock: "M4.5 7.5h7a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM5.5 7.5V5.5a2.5 2.5 0 0 1 5 0v2",
	settings:
		"M8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4",
	alert: "M8 5v3.5M8 11h.01M7.1 2.5L1.8 12a1 1 0 0 0 .9 1.5h10.6a1 1 0 0 0 .9-1.5L8.9 2.5a1 1 0 0 0-1.8 0z",
	arrowRight: "M3 8h10M9 4l4 4-4 4",
	keyboard: "M2.5 4.5h11a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1h-11a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1zM4.5 7h.01M6.5 7h.01M8.5 7h.01M10.5 7h.01M5.5 9.5h5",
	contrast: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 2v12M8 5h3.5M8 8h4.5M8 11h3.5",
	clock: "M8 14A6 6 0 1 0 8 2a6 6 0 0 0 0 12zM8 5v3l2 1.5",
	play: "M5 3.5v9l7-4.5z",
	eye: "M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8zM8 10a2 2 0 1 0 0-4 2 2 0 0 0 0 4z",
	unplug: "M6 2.5v3M10 2.5v3M4.5 5.5h7v2a3.5 3.5 0 0 1-7 0zM8 11v2.5",
	eyeOff: "M2 2l12 12M6.6 3.7A6.5 6.5 0 0 1 8 3.5c4 0 6.5 4.5 6.5 4.5a11 11 0 0 1-1.8 2.3M4.3 4.9A11 11 0 0 0 1.5 8s2.5 4.5 6.5 4.5a6 6 0 0 0 2.6-.6",
	minus: "M3 8h10",
	map: "M1.5 4l4.5-1.5 4 1.5 4.5-1.5v9.5L10 13.5 6 12l-4.5 1.5zM6 2.5V12M10 4v9.5",
	undo: "M5 3.5L2.5 6 5 8.5M2.5 6h7a3.5 3.5 0 0 1 0 7H7",
	fit: "M2.5 5.5v-3h3M10.5 2.5h3v3M13.5 10.5v3h-3M5.5 13.5h-3v-3",
	download: "M8 2.5v7.5M5 7.5L8 10.5l3-3M3 13h10",
	refresh: "M13 8a5 5 0 1 1-1.3-3.4M13 2.5v2.5h-2.5",
	cloud: "M4.5 12h7.2a2.8 2.8 0 0 0 .4-5.6A4 4 0 0 0 4.4 5.5a3.2 3.2 0 0 0 .1 6.5z",
	shield: "M8 2l5 2v4c0 3.2-2.1 5.3-5 6-2.9-.7-5-2.8-5-6V4l5-2z",
	external: "M9.5 2.5h4v4M13.5 2.5L7.5 8.5M12 9v3.5a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1H7",
};

export type IconName = keyof typeof paths;

export const Icon = ({ name, size = 16, ...rest }: SVGProps<SVGSVGElement> & { name: IconName; size?: number }) => {
	return (
		<svg
			viewBox="0 0 16 16"
			width={size}
			height={size}
			fill="none"
			stroke="currentColor"
			strokeWidth={1.5}
			strokeLinecap="round"
			strokeLinejoin="round"
			aria-hidden="true"
			{...rest}
		>
			<path d={paths[name]} />
		</svg>
	);
};
