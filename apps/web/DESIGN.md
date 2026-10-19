# Design

The visual system for the Hunkyard browser workspace. Tokens live in `src/styles/tokens.css`; base components in `src/styles/base.css`. Components read roles, never raw values.

## Direction

A canvas workspace with Linear/Raycast-level craft. Monochrome graphite: ink is the only accent. Hue appears only for severity, diff and privacy, never as decoration. No glows, gradients, glass or themed "worlds".

## Type

- **Rethink Sans** (variable) for the interface, **JetBrains Mono** (variable) for code, paths and data, **Instrument Serif** for the launchpad sentence only. All OFL, self-hosted from `@fontsource`, Latin subsets only.
- Sizes by role: micro 11, meta 12, ui 13 (default), body 14, title 15, heading 20, hero 26, display (launchpad).
- Weights 400 / 500 / 600. Labels are sentence case at meta size; no uppercase tracked labels.
- Counts and changing numbers use tabular figures.

## Colour

- One graphite ramp per theme (`--g1`…`--g12`, OKLCH, hue 265), mapped to layers: `--shell`, `--bg`, `--canvas`, `--surface`, `--surface-2`, `--surface-sunk`, `--field`, `--overlay`.
- Text: `--text`, `--text-2`, `--text-3`, `--text-4` (disabled).
- Status inks share one lightness and chroma across six hues, each with `-tint` and `-edge`.

## Space and size

- 4px grid: `--sp-0` (2) … `--sp-12` (48), with `--sp-1h` (6) for icon-to-label gaps.
- Control heights: xs 20, sm 24, md 28, lg 32, xl 40. Icons: 12, 14, 16, 18, with stroke weight held constant across sizes.
- Radii: xs 4, sm 6, default 8, lg 12, xl 16, full. Nested corners use outer minus padding.

## Edges and elevation

- Things that sit in the page get a hairline border (`--line`, `--line-strong`), optionally `--shadow-1`.
- Things that float (menus, popovers, panels, dialogs, toasts) get `--overlay` with `--shadow-2` or `--shadow-3` and no border.

## States

One model on every control: hover lifts a step (`--hover`, `--line-hover`), pressed sinks (`--active`, scale 0.98 on buttons), selected sits at `--selected` with full ink, focus is a 2px `--focus` outline, disabled drops to `--text-4`. No hover jumps or colored side bars.
