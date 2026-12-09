import "./styles.css";
import { createCamera, easeOutExpo, type Rect, reducedMotion, type View } from "./camera";
import { initDemo } from "./demo";
import { $, $$ } from "./dom";
import { initGuide } from "./guide";
import { initSetup } from "./setup";

const viewport = $("#viewport");
const world = $("#world");
const canvasMode = matchMedia("(min-width: 860px)");
const stops = ["hero", "review", "privacy", "rules", "models", "install"] as const;
let current = 0;

const clusterRect = (element: HTMLElement): Rect => ({
	x: element.offsetLeft,
	y: element.offsetTop,
	w: element.offsetWidth,
	h: element.offsetHeight,
});
const clusters = () => $$(".cluster", world);
const worldRect = (): Rect => {
	const rects = clusters().map(clusterRect);
	const x = Math.min(...rects.map((r) => r.x));
	const y = Math.min(...rects.map((r) => r.y));
	return {
		x,
		y,
		w: Math.max(...rects.map((r) => r.x + r.w)) - x,
		h: Math.max(...rects.map((r) => r.y + r.h)) - y,
	};
};

type Box = { left: number; right: number; top: number; bottom: number; cx: number; cy: number };
const links = $<SVGSVGElement>("#links");
const measureBox = (element: Element, origin: DOMRect, zoom: number): Box => {
	const rect = element.getBoundingClientRect();
	const left = (rect.left - origin.left) / zoom;
	const top = (rect.top - origin.top) / zoom;
	const width = rect.width / zoom;
	const height = rect.height / zoom;
	return { left, right: left + width, top, bottom: top + height, cx: left + width / 2, cy: top + height / 2 };
};
const curveAcross = (from: Box, to: Box, cls = "") => {
	const dx = Math.max(40, (to.left - from.right) / 2);
	return `<path class="link ${cls}" d="M${from.right},${from.cy} C${from.right + dx},${from.cy} ${to.left - dx},${to.cy} ${to.left},${to.cy}"/>`;
};
const curveDown = (from: Box, to: Box, cls = "") => {
	const dy = Math.max(40, (to.top - from.bottom) / 2);
	return `<path class="link ${cls}" d="M${from.cx},${from.bottom} C${from.cx},${from.bottom + dy} ${to.cx},${to.top - dy} ${to.cx},${to.top}"/>`;
};
const dotEnd = (to: Box) => `<circle class="link-end" cx="${to.left}" cy="${to.cy}" r="3"/>`;

const drawLinks = () => {
	if (!camera.enabled) return;
	const origin = world.getBoundingClientRect();
	const zoom = camera.view.z;
	const box = (selector: string) => measureBox($(selector), origin, zoom);
	const lens = box(".lens-card");
	let paths = curveDown(box(".start-card"), box("#map-nodes"), "soft");
	for (const node of $$("#map-nodes [data-id]")) {
		const active = node.getAttribute("aria-selected") === "true";
		if (active) paths += curveAcross(measureBox(node, origin, zoom), lens, "active") + dotEnd(lens);
	}
	paths += curveAcross(box("#c-hero .actions"), box(".start-card"), "dashed");
	paths += curveDown(box("#c-hero .hint"), box("#c-privacy .annot"), "dashed");
	paths += curveAcross(box("#c-privacy .ledger"), box("#c-rules .tree"), "dashed");
	paths += curveDown(box("#c-rules .tree"), box("#c-install .annot"), "dashed");
	links.innerHTML = paths;
};

const mapStage = $("#map-stage");
const mapView = $("#map-view");
const MAP_W = 168;
const MAP_H = 112;
let map = { bounds: { x: 0, y: 0, w: 1, h: 1 }, s: 1 };
const buildMap = () => {
	const bounds = worldRect();
	const s = Math.min(MAP_W / bounds.w, MAP_H / bounds.h);
	for (const old of $$(".map-block", mapStage)) old.remove();
	for (const cluster of clusters()) {
		const rect = clusterRect(cluster);
		const block = document.createElement("i");
		block.className = "map-block";
		block.style.cssText = `left:${(rect.x - bounds.x) * s}px;top:${(rect.y - bounds.y) * s}px;width:${rect.w * s}px;height:${rect.h * s}px`;
		mapStage.prepend(block);
	}
	map = { bounds, s };
};
const drawMap = () => {
	const { bounds, s } = map;
	const { x, y, z } = camera.view;
	const left = (-x / z - bounds.x) * s;
	const top = (-y / z - bounds.y) * s;
	mapView.style.cssText = `left:${left}px;top:${top}px;width:${(viewport.clientWidth / z) * s}px;height:${(viewport.clientHeight / z) * s}px`;
	$("#zoom-level").textContent = `${Math.round(z * 100)}%`;
};
mapStage.addEventListener("pointerdown", (event) => {
	const rect = mapStage.getBoundingClientRect();
	const { bounds, s } = map;
	camera.glide(
		bounds.x + (event.clientX - rect.left) / s,
		bounds.y + (event.clientY - rect.top) / s,
		camera.view.z,
		viewport.clientWidth / 2,
		viewport.clientHeight / 2,
	);
});

let pending = 0;
const camera = createCamera(viewport, world, () => {
	cancelAnimationFrame(pending);
	pending = requestAnimationFrame(drawMap);
});
const center = (): [number, number] => [viewport.clientWidth / 2, viewport.clientHeight / 2];

for (const button of $$<HTMLButtonElement>("[data-zoom]")) {
	button.addEventListener("click", () => camera.zoomAt(Number(button.dataset.zoom) > 0 ? 1.25 : 0.8, ...center()));
}

const markDock = (name: string) => {
	for (const button of $$("#dock button")) button.toggleAttribute("aria-current", button.dataset.go === name);
};

const go = (name: string) => {
	markDock(name);
	if (name === "overview") {
		camera.frameRect(worldRect(), 1);
		return;
	}
	const index = stops.indexOf(name as (typeof stops)[number]);
	if (index >= 0) current = index;
	camera.frameRect(clusterRect($(`#c-${name}`)), name === "hero" ? 1.15 : 1);
};
const step = (delta: number) => go(stops[(current + delta + stops.length) % stops.length] ?? "hero");

for (const trigger of $$("[data-go]")) {
	trigger.addEventListener("click", (event) => {
		if (!camera.enabled) return;
		event.preventDefault();
		go(trigger.dataset.go ?? "hero");
	});
}
for (const trigger of $$("[data-next]")) {
	trigger.addEventListener("click", () => (camera.enabled ? step(1) : $("#c-review").scrollIntoView({ behavior: "smooth" })));
}

const keyActions: Record<string, () => void> = {
	ArrowRight: () => step(1),
	ArrowLeft: () => step(-1),
	"+": () => camera.zoomAt(1.25, ...center()),
	"=": () => camera.zoomAt(1.25, ...center()),
	"-": () => camera.zoomAt(0.8, ...center()),
	"0": () => go("overview"),
};
document.addEventListener("keydown", (event) => {
	if (!camera.enabled || guide.isOpen || event.metaKey || event.ctrlKey || event.altKey) return;
	if (event.target instanceof Element && event.target.closest('input, textarea, [role="listbox"], [role="radiogroup"]')) return;
	const action = keyActions[event.key];
	if (!action) return;
	action();
	event.preventDefault();
});

world.addEventListener("focusin", (event) => {
	if (!(event.target instanceof HTMLElement)) return;
	if (!camera.enabled || !event.target.matches(":focus-visible")) return;
	const rect = event.target.getBoundingClientRect();
	const inView = rect.left > 40 && rect.right < innerWidth - 40 && rect.top > 72 && rect.bottom < innerHeight - 96;
	const cluster = event.target.closest<HTMLElement>(".cluster");
	if (cluster && !inView) go(cluster.dataset.stop ?? "hero");
});
viewport.addEventListener("scroll", () => {
	if (camera.enabled) viewport.scrollTo(0, 0);
});

const openingView = (): View => {
	const hero = clusterRect($("#c-hero"));
	const z = Math.min(1.15, (viewport.clientHeight - 200) / hero.h);
	const left = Math.max(56, viewport.clientWidth * 0.07);
	return {
		z,
		x: left - hero.x * z,
		y: (viewport.clientHeight - hero.h * z) / 2 - hero.y * z + 8,
	};
};

const applyMode = () => {
	camera.enable(canvasMode.matches);
	document.documentElement.classList.toggle("canvas", canvasMode.matches);
	if (!canvasMode.matches) return;
	buildMap();
	camera.set(openingView());
	markDock("hero");
	current = 0;
	requestAnimationFrame(drawLinks);
};
canvasMode.addEventListener("change", applyMode);

const ENTRANCE_MS = 1200;
const enter = () => {
	const root = document.documentElement;
	root.classList.remove("booting");
	if (reducedMotion()) return;
	root.classList.add("entering");
	if (camera.enabled) {
		const end = openingView();
		const hero = clusterRect($("#c-hero"));
		const cx = hero.x + hero.w / 2;
		const cy = hero.y + hero.h / 2;
		const sx = end.x + cx * end.z;
		const sy = end.y + cy * end.z;
		const z = end.z * 0.9;
		camera.set({ z, x: sx - cx * z, y: sy + 28 - cy * z });
		camera.glide(cx, cy, end.z, sx, sy, { duration: 1000, curve: easeOutExpo });
	}
	setTimeout(() => {
		root.classList.remove("entering");
		drawLinks();
	}, ENTRANCE_MS);
};

addEventListener("resize", () => {
	if (!camera.enabled) return;
	buildMap();
	drawMap();
});

const themeButton = $("#theme");
const syncTheme = () => {
	const dark = document.documentElement.dataset.theme === "dark";
	themeButton.setAttribute("aria-label", dark ? "Switch to light theme" : "Switch to dark theme");
};
themeButton.addEventListener("click", () => {
	const next = document.documentElement.dataset.theme === "dark" ? "light" : "dark";
	document.documentElement.dataset.theme = next;
	try {
		localStorage.setItem("theme", next);
	} catch {}
	syncTheme();
});
syncTheme();

for (const button of $$<HTMLButtonElement>("[data-copy]")) {
	button.addEventListener("click", async () => {
		try {
			await navigator.clipboard.writeText(button.dataset.copy ?? "");
			button.textContent = "Copied";
		} catch {
			button.textContent = "Select to copy";
		}
		setTimeout(() => {
			button.textContent = "Copy";
		}, 1600);
	});
}

initDemo(drawLinks);
initSetup();
const guide = initGuide((stop) => {
	if (camera.enabled) go(stop);
	else $(`#c-${stop}`).scrollIntoView({ behavior: reducedMotion() ? "auto" : "smooth" });
});
document.fonts.ready.then(() => {
	applyMode();
	enter();
	new ResizeObserver(drawLinks).observe($("#stage"));
});
