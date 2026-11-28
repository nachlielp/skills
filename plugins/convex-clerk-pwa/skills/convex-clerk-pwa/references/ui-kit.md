# UI kit: plan it once, review it before release

If an app is built page by page with no shared kit, every page ends up with its
own version of the same pieces. Each looks fine alone, but next to each other:

- a status dot is centered on one screen and top-aligned on another
- rows are 56px tall in one list and 72px in the next
- a settings page has its own copy of the tabs and the search box
- dates show as "26/11 14:02" in one place and "yesterday 14:02" in another

One real review found twelve of these at once. This file prevents them up
front (Phase 1b) and finds the ones that slip through (Phase 7).

The design system (for example `pink-posthog`) sets the look: tokens, buttons,
cards. The kit sits one level up. It holds the app's own repeated layouts,
built from those primitives.

## Phase 1b — plan the kit before the first page

### 1. List the patterns

Go through the screens the app needs and write down every UI pattern that
appears on more than one of them. Most list-based PWAs need these:

| Pattern | Typical props |
|---|---|
| `ListCard` (the card a list sits in) | `className` |
| `ListRow` | `to` / `onClick` / `label`, `leading`, `marker`, `title`, `aside`, `meta`, `extra`, `trailing`, `action`, `chevron`, `compact` |
| `SwitchRow` (settings row with a switch) | `title`, `hint`, `checked`, `onCheckedChange` |
| `Segmented` (tabs, or picking one value) | `kind: "tabs" \| "radio"`, options with an optional `count` |
| `ChoiceChip` (filter or multi-select chip) | `selected`, `onClick` |
| `SearchField` | `value`, `onChange`, `placeholder` |
| `SectionTitle` | title, optional `action` link |
| `EmptyState` | `icon`, `title`, `body`, `bare` (inside a card) |
| `StickyBar` (tabs, filters, search under the header) | — |
| `DockBar` (main actions above the bottom tab bar) | — |
| `Callout` | `variant: "info" \| "warn" \| "danger"` |
| Count badge, date stamp, tag chip | the app's own data types |

Put them all in one file, `src/components/kit.tsx`. Pages import from it.

### 2. Write the layout rules at the top of the kit

These rules make two lists line up. Write them as a comment at the top of
`kit.tsx` so every later edit sees them. Defaults that work on a phone:

- **Row height.** Every row is at least 64px (`min-h-16 py-3`). A `compact`
  row is exactly 64px (`h-16`), with a one-line title and a one-line meta, both
  truncated. Use `compact` for previews such as "recent activity" on the home
  screen, so two side-by-side lists line up row for row.
- **Tiles vs markers.** A 40px *leading tile* (icon box, quantity box,
  checkbox) is **centered vertically**. A small *marker* (status dot, ✓) sits
  **on the title's first line**, not centered. Make the marker wrapper exactly
  as tall as the title's line height, in a column with `items-start`:
  ```tsx
  <span className="flex min-w-0 flex-1 items-start gap-3">
    {marker && <span data-ui="row-marker" className="flex h-5 shrink-0 items-center">{marker}</span>}
    <span className="block min-w-0 flex-1">
      <span data-ui="row-title" className="block text-[15px] leading-5 font-bold">{title}</span>
      {meta && <span data-ui="row-meta" className="mt-0.5 block text-xs leading-4 text-muted">{meta}</span>}
    </span>
  </span>
  ```
  A centered dot looks right on a one-line row and wrong on a two-line row.
  Align it to the first line, so every row gets the same rule.
- **Extra content** (tag chips, a note) goes under the row at full width,
  indented to where the title starts (`ps-[52px]` past a 40px tile and a 12px
  gap). Don't squeeze it into the title column, where it wraps three times
  at 320px.
- **Secondary actions** (a ✓ "done" button on a tappable row) sit *outside*
  the link or button, as a sibling in the `<li>`. A button inside a link is
  invalid HTML and steals the tap.
- **Spacing between sections.** Pick one value (for example `space-y-7` on
  the page) and never override it per section. Tailwind v4's `space-y-*`
  sets `margin-bottom` on the children, so an `mb-0` on one section removes
  that gap without any warning.
- **Tabs vs choice.** One `Segmented` component, two roles:
  - `kind="tabs"` (`role="tablist"`) when it switches views
  - `kind="radio"` (`role="radiogroup"`) when it picks a form value

  At 320px, five tabs only fit with `px-1` and 12px text. Test them there.
- **Selected state.** Selected tabs, chips and rows all use the same treatment:
  the accent tint plus the accent text color.

### 3. Tokens and formatters, not literals

- Every color is a token in `@theme` (`--color-warn`, `--color-hover`, ...).
  Pages never contain a hex value. If a page needs a new color, add a token
  first.
- Each data type gets one formatter in `src/lib/`: dates, times, counts,
  plurals and record numbers. For example, `fmtWhen(ms)` returns "today 14:02",
  "yesterday 09:15" or "26.11 18:40". Pages never call `toLocaleString` or
  build date strings themselves.
- In RTL apps, the `.num` class (`direction: ltr; unicode-bidi: isolate`)
  wraps the **digits only**, never the words around them. Put it on
  "3 shortages" and the word order flips. Use logical properties everywhere
  (`ps`/`pe`, `start`/`end`, `ms`/`me`), never `left`/`right`.

### 4. Tag the kit for the audit

Give the kit's elements `data-ui` attributes so `scripts/ui-audit.mjs` can
measure every list in the app without knowing its markup:

| Element | Attribute |
|---|---|
| `<li>` of a `ListRow` | `data-ui="row"` (plus `data-compact` when compact) |
| the title span | `data-ui="row-title"` |
| the meta span | `data-ui="row-meta"` |
| the marker wrapper | `data-ui="row-marker"` |

### 5. Build rules

- Pages only put kit components together. A page that needs something new
  either adds a prop to a kit component or adds a new kit component first.
  It never builds a local copy.
- When a pattern shows up a second time in a page, move it into the kit
  before you finish that page.
- Use the same name for the same thing everywhere: one component, one label
  text, one empty-state wording style.

## Phase 7 — consistency review (after a feature, before deploy)

### 1. Map

Make a table of every repeated pattern, every place it appears, and how each
place differs. These searches find the pieces that drifted out of the kit:

```bash
# Components defined inside page files (should usually live in the kit)
grep -nE '^(export )?function [A-Z]' src/pages/*.tsx
# Lists built by hand instead of ListCard/ListRow
grep -nE '<ul[^>]*card|divide-y' src/pages
# Hex colors outside the theme
grep -nE '#[0-9a-fA-F]{3,8}\b' src --include=*.tsx
# Date and number formatting outside src/lib
grep -nE 'toLocale|Intl\.|getHours|getDate\(' src --include=*.tsx | grep -v src/lib
# One-off spacing overrides on sections
grep -nE '\b(mb-0|mt-0|-mt-|space-y-[0-9]+)' src/pages
```

Then compare each pattern across its uses:

- alignment (centered or first line)
- row height and padding
- the selected-state color
- empty-state wording
- date format
- the bar a page uses (sticky or docked)
- how the action buttons are placed

Output the table:

| Pattern | Where | Difference | Fix |
|---|---|---|---|
| Activity row | Home, History | dot centered on Home, top on History | `marker` on first line in `ListRow` |

### 2. Ask, then fix in the kit

If the table has more than a few rows, show it to the user before fixing.
They may want some differences kept on purpose. Then fix each row by moving
the pattern into the kit and deleting the local copies. Never patch each page
separately, because the drift will come back.

### 3. Measure, don't eyeball

Run the audit against the local dev server, signed in with a test account
(see `clerk-testing` for sign-in tokens; never sign in on production):

```bash
node <skill-dir>/scripts/ui-audit.mjs --url http://localhost:5173 \
  --path / --path /history --path /settings \
  [--storage-state auth.json] [--width 1280 --width 375 --width 320] [--shots ./audit]
```

At each width, it checks every page for:

- rows below the minimum height, and compact rows that aren't exactly 64px
- markers whose center is more than 1.5px from the center of the title's
  first line
- titles or metas that clip text without an ellipsis
- horizontal overflow, console errors and failed requests

It saves a full-page screenshot of each page at each width when `--shots`
is given. Show those to the user. For phone screens, also go through
`pink-posthog`'s `references/mobile-capture.md` alignment checklist (one
gutter, optical alignment of edge buttons, bottom clipping).

The review is done when the table is empty or every remaining row is a
difference the user chose to keep, the audit passes at all three widths, and
the user has seen the screenshots.
