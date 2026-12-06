# Design

The design system for the Hunkyard browser workspace, from the Atlas direction: the change as a map of floating cards on a porcelain canvas, read through a docked code lens. It lives in `src/system/`. The old UI in `src/styles/` and `src/ui/` keeps working until it is removed; the two never share styles.

## Direction

- Linear/Raycast-level craft: quiet porcelain surfaces, ink as the only accent, floating cards with layered shadows.
- Hue is spent only on severity, diff and privacy. No blue accent, no amber or gold glows, no gradients, no themed worlds, no bordered KPI cards.
- Calm by default, loud only for risk.

## Files

| Path | Holds |
| --- | --- |
| `src/system/styles/index.css` | Declares `@layer reset, tokens, base` and imports the layers and fonts |
| `src/system/styles/tokens.css` | Every token, the themes, density, contrast and reduced motion |
| `src/system/components/*.tsx` | One component per file, each with a colocated `*.module.css` |
| `src/system/lib/` | Keyboard, placement and state helpers shared by components |
| `src/system/catalogue/` | The dev-only catalogue |
| `src/system/index.ts` | Public exports |

## CSS rules

- Global CSS lives only in the three layers. Component styles are unlayered CSS Modules, so they always win over `base` without specificity tricks.
- Components read tokens, never raw values. Variants set local custom properties (`--fill`, `--text`) and the base rule reads them, which keeps every selector one class deep.
- No `!important` and no Tailwind. Biome enforces `noImportantStyles`, cognitive complexity of 15 or less, the full a11y rule set and exhaustive hook dependencies inside `src/system/`.
- `data-preview="hover" | "focus" | "active"` pins a state for the catalogue. Components honour it beside the real pseudo-class.

## Colour

Each role is one `light-dark()` value, so a theme is only a `color-scheme`. The same tokens work on any subtree.

| Role | Tokens | Use |
| --- | --- | --- |
| Surfaces | `--canvas` `--card` `--sunk` `--hover` `--pressed` | Canvas, cards and floating panels, inset wells, hover and pressed fills |
| Lines | `--line` `--line-strong` `--line-control` | Hairlines; `--line-control` is the 3:1 edge for fields and switches |
| Ink | `--ink` `--ink-2` `--ink-3` `--ink-4` `--ink-hover` `--on-ink` | Text, secondary, meta (AA on every surface), disabled and decoration only |
| Severity | `--high` `--high-strong` `--high-bg`, `--medium` `--medium-bg`, `--low` `--low-bg` | Marks, the text and fill step, tints |
| Diff | `--add` `--add-bg` `--del` `--del-bg` | Diff marks and line fills |
| Privacy | `--private` `--private-bg` | Local-only marks |
| Other | `--focus` `--scrim` `--edge` | Focus ring, modal backdrop, the hairline inside elevation |

Text uses `--ink`, `--ink-2` or `--ink-3`. A hue is a mark (a dot, a ring, a fill under ink text), except `--high-strong` and `--private`, which pass AA as text.

## Themes and contrast

- `:root` follows the OS through `color-scheme: light dark`. `[data-theme="light" | "dark"]` forces a theme on any element.
- `--scheme-inverse` holds the opposite scheme. Toasts use it to invert without their own palette.
- Increased contrast follows `prefers-contrast: more`, or `[data-contrast="more"]` on any element. It darkens ink 2–4, strengthens lines and the elevation edge.

## Type

- **Hanken Grotesk** (variable) for the interface; **Red Hat Mono** (variable) for code, with ligatures and contextual alternates off. Both are self-hosted from `@fontsource-variable`, Latin and Latin Extended only.
- Scale: `--text-xs` 12, `--text-sm` 13, `--text-md` 14 (body), `--text-lg` 16, `--text-xl` 20, `--text-display` 32. Body is never under 14, code never under 13.
- Weights: `--weight-regular` 400, `--weight-medium` 500, `--weight-strong` 600, `--weight-heavy` 750. Syntax keywords use `--code-weight-keyword` 560.
- Sentence case everywhere; no uppercase tracked labels. Counts use tabular figures.

## Space and density

- 4px grid: `--space-0` (2) … `--space-12` (48), with `--space-1h` (6) for icon-to-label gaps.
- Density tokens change with `[data-density="compact"]`:

| Token | Comfortable | Compact |
| --- | --- | --- |
| `--control-h` / `--control-h-sm` | 34 / 28 | 28 / 24 |
| `--control-pad` | 12 | 10 |
| `--row-h` | 32 | 26 |
| `--code-row-h` | 21 | 19 |
| `--stack` / `--panel-pad` | 12 / 20 | 8 / 14 |

## Radii and elevation

- Radii: `--radius-xs` 5 (keys), `-sm` 7 (rows, small controls), `-md` 9 (controls), `-lg` 13 (cards, menus), `-xl` 16 (dialogs, the lens), `-full`. Nested corners use outer minus padding.
- `--e1`: three layers for things that rest on the canvas (cards, secondary buttons). `--e2`: three layers for things that float (menus, popovers, dialogs, toasts). Neither is animated.

## Motion

- Durations: `--duration-instant` 90, `-fast` 140, `-base` 220, `-slow` 420. Easings: `--ease-out` (the Atlas camera curve), `--ease-in`, `--ease-in-out`.
- Under `prefers-reduced-motion` every duration is 0, so nothing moves. The only looping motion, the loading spinner, slows down instead.
- Overlays enter with `@starting-style` and leave with `allow-discrete` transitions on `display` and `overlay`.

## States

One model for every control: hover lifts a step (`--hover`), pressed sinks (`--pressed`, scale 0.98), selected sits on `--card` with `--e1` and full ink, focus is a 2px `--focus` outline, disabled drops to `--ink-4` on `--sunk`, error is a `--high` edge with a `--high-strong` message, loading shows a spinner and sets `aria-busy`.

## Components

| Component | Semantics and keys |
| --- | --- |
| Button | Native button; `primary`, `secondary`, `quiet`, `danger`; `loading` keeps focus and sets `aria-busy`; a shortcut renders as `Kbd` and `aria-keyshortcuts` |
| IconButton | Requires a `label`, shown as its tooltip |
| Field | Label, hint and error wired through `aria-describedby` and `aria-invalid` |
| Combobox | `role="combobox"` with `aria-activedescendant`; Down/Up open and move, Alt+Down opens, Enter picks, Esc closes then clears, typing filters |
| Switch | Native checkbox with `role="switch"` |
| Segmented | Native radio group in a fieldset; arrows move and select |
| Tabs | Tablist with roving focus; arrows, Home and End activate |
| Menu | Popover menu; Down/Up on the trigger open it at the first or last item; arrows, Home, End and typeahead move; Tab and Esc close and return focus |
| Popover | Non-modal dialog in the top layer; light dismiss; focus goes in and returns to the trigger |
| Tooltip | Shows after 450ms on hover (at once when another was just shown), at once on keyboard focus; Esc hides; hoverable |
| Dialog | Native modal `<dialog>`: the page is inert, Esc and the backdrop close it, focus returns to the opener; a bottom sheet under 480px |
| Toast | Provider and `useToast()`; a polite live region, `role="alert"` for errors; pauses while hovered or focused |
| Kbd, Badge | Key combos with spoken names; tone badges with a dot |

Overlays use the Popover API and `<dialog>`, so they sit in the top layer with no z-index scale. Panels place themselves with `placeFloating`, which flips to the side with room and clamps to the viewport.

## Catalogue

Run `pnpm dev:web` and open `http://127.0.0.1:5173/catalogue`. It shows the tokens and every component in every state, in light and dark side by side or one at a time, with switches for increased contrast and compact density. It is a separate Vite page that renders only under `import.meta.env.DEV` and is not a build input, so it never reaches the production bundle.
