# PRD: Interactive Minimap Scrollbar and Change Navigation

- **Document ID:** `2026-12-05_INTERACTIVE_MINIMAP_SCROLLBAR`
- **Created:** `2026-12-05`
- **Status:** Proposed — not started
- **Issue:** dipenparmar12/json_compair#33
- **Target App:** `v6/` (CodeMirror 6). `v5/` is out of scope.
- **Related:** `2026-12-02_DEVTOOLS_JSON_PREVIEW_MODE.md` (Preview tree), `2026-12-02_UNIVERSAL_SEARCH.md` (search matches), `15-v6-audit-and-json-autofix-brd.md` (validation / lint)

---

## 1. Overview

Replace the traditional scrollbar of each comparison panel with an optional **minimap scrollbar**: a miniature rendering of the whole panel, with the differences drawn on it as colour-coded annotations. The minimap shows where changes are across the entire document, including parts that are off screen, and lets the user jump to any of them.

The traditional scrollbar stays available. The user chooses the mode in settings and the choice persists.

Inspiration: VS Code's minimap and overview ruler, JetBrains gutter markers, and modern diff editors.

## 2. Objectives

1. Make the distribution and density of changes visible without scrolling the whole document.
2. Make additions, removals, modifications, errors and warnings reachable in one click or keystroke.
3. Keep the interface quiet: no new chrome beyond a narrow strip on the right edge of each panel.
4. Keep existing scrolling, synchronized scrolling and performance unchanged when the feature is off, and within budget when it is on.

## 3. Current State (verified against the code)

| Area | What exists today | Where |
|---|---|---|
| Panel scrollbars | Native CM6 scroller, styled thin in light and dark themes | `v6/css/app.css` ~947–994 (`.cm-scroller`, `.cm-mergeView .cm-scroller`) |
| Synchronized scrolling | `scrollLocked` setting; each scroll handler copies `scrollTop` to the other pane, guarded by `isScrolling` | `v6/index.html` ~6709–6720 (`scrollLocked`, setting `scrollLock`) |
| Diff regions | `mergeView.chunks` (CM6 diff). Block Diff (`_rowAligned`) makes both panes the same row count, so the row index is the position on either side | `v6/index.html` `updateDiffStatus`, `countVisibleChunks`; `json_align.js` |
| Change model | `JSONAlign` item/field model: `changed`, `onlyA`, `onlyB`, `moved` with line positions (`stats.itemLines`) | `v6/utils/json_align.js`, `diffModel` |
| Change regions for folding | `DiffView.changeRegions()` groups chunks ≤ 4 unchanged lines apart into one block, with `kind` = removed / added / changed | `v6/utils/diff_view.js` |
| Validation | Lezer-based `jsonDiagnostics()` (errors and duplicate-key warnings), capped at 2 MB | `v6/index.html` (Ingest §6) |
| Search | Preview search walk (`createSearchWalk`) for the tree; Universal Search (#31) is in progress | `v6/utils/json_preview.js` |
| Preview tree | Its own scroller and row list (`.jp-pane`) over both documents; sticky parents, linked rows | `v6/utils/json_preview.js` |
| Preferences | `SettingsManager` (localStorage), settings panel in `index.html`; reload-safe rule: every key must be listed in `loadMergeSettings()` | `v6/utils/utils.js`, `v6/index.html` |

**Implication:** every annotation source already exists. The feature reads these results and draws them; it does not add a detector.

## 4. Scope

### In scope (v1)

- Minimap strip on the right edge of **each comparison panel** (MergeView editor, Response view).
- A display setting: **Traditional** or **Minimap** scrollbar. Default: Traditional (existing behaviour).
- Annotations: added, removed, modified, errors, warnings. Search matches are v1.1 once Universal Search lands.
- Click and drag navigation, viewport indicator, previous / next change.
- Persistence of the mode and minimap width.

### Out of scope

- Any change to document content, comparison algorithms, validation rules or business logic (the feature reads them).
- A new editor library. The minimap is drawn on a Canvas.
- The Preview tree's own scrollbar in v1. The component is designed to be reused there in v2 (§7.1).
- Backend requests. The app is client-side only.

## 5. Proposed UI / UX

### 5.1 Placement and appearance

- A strip of about 12–16 px (configurable, MM-12) on the right edge of each panel, replacing the native vertical scrollbar in minimap mode. The horizontal scrollbar stays native.
- The strip draws a miniature of the panel: each line becomes one or more pixels tall and is coloured by its content, keeping indentation, spacing and syntax-token colour where it is cheap to do so.
- A semi-transparent rectangle marks the visible viewport.
- No border, shadow or animation beyond a short fade. Light and dark themes read their colours from existing CSS variables (`--diff-*`, syntax tokens).

### 5.2 Annotations

| Kind | Colour source | Shape / placement (not colour alone) |
|---|---|---|
| Added | `--diff-add` family | Solid bar, full strip width |
| Removed | `--diff-del` family | Solid bar, full strip width, plus a notch on the left edge |
| Modified | yellow / neutral changed family | Bar inset to the middle half of the strip |
| Error | error red | Small diamond marker, placed on top of the bar layer |
| Warning | warning amber | Small triangle marker |
| Search match (v1.1) | accent colour | Thin tick |

Rules:

- Adjacent changes that fall into the same pixel row are grouped into one marker. The marker shows the count on hover.
- Every change keeps at least a 2 px marker, so a one-line change in a 100,000-line document is still visible (MM-03, §8 edge case).
- Errors and warnings are drawn above change bars.

### 5.3 Modes

- **Traditional scrollbar:** unchanged.
- **Minimap scrollbar:** annotations, viewport, click and drag.

Switching modes keeps the current scroll position (converted through the content adapter, §7.1) and does not reload the page or rebuild the comparison.

### 5.4 Interaction

| Action | Behaviour |
|---|---|
| Click on the minimap | Scroll so the clicked content position is at the top third of the viewport. Within 100 ms. |
| Drag the viewport indicator | Scroll continuously; the pane follows the pointer. |
| Drag anywhere on the strip | Same as click, then continuous. |
| Mouse wheel over the panel | Native scrolling, unchanged. |
| Click an annotation | Scroll to that change and select its first line. |
| Hover an annotation | Tooltip: type, line range, count, and for errors / warnings the message. |
| Previous / next change | Toolbar buttons and keys (see §9). Skips changes inside a folded block (Diff Engine §13). |
| Resize the panel | Recompute strip height and markers. |
| Document update | Rebuild annotations; keep the scroll position unless the user is at the same logical place. |

### 5.5 Synchronized scrolling

- When synchronized scrolling is **on**, navigating in either minimap moves both panels. Block Diff already gives both panes the same row structure, so the target row is the same row on the other side.
- When Block Diff is **off**, use the existing `mergeView.chunks` mapping (the same mapping as `pairedLine()`), not a percentage. A position inside a change maps to the same offset within the other side's chunk.
- When synchronized scrolling is **off**, each minimap drives only its own panel.
- Percentage scroll mapping is not allowed for panels with unequal row counts. This is the rule in the requirements: use the comparison alignment (§8).

## 6. Functional Requirements

| ID | Requirement | Priority |
|---|---|---|
| MM-01 | Minimap on both comparison panels | P0 |
| MM-02 | Miniature of the actual content, cached and rebuilt only on content or layout change | P0 |
| MM-03 | Colour-coded change annotations for added / removed / modified | P0 |
| MM-04 | Transparent viewport indicator, updated on scroll without redrawing the miniature | P0 |
| MM-05 | Click anywhere on the strip to navigate | P0 |
| MM-06 | Drag the viewport indicator to scroll | P0 |
| MM-07 | Real-time scroll synchronization with the other panel (respecting `scrollLock`) | P0 |
| MM-08 | Switch to the traditional scrollbar at any time | P0 |
| MM-09 | Persist the mode and width across sessions | P0 |
| MM-10 | Hover tooltip for each annotation | P1 |
| MM-11 | Previous / next change navigation (buttons and keys) | P1 |
| MM-12 | Configurable minimap width | P1 |
| MM-13 | Error and warning annotations; search annotations in v1.1 | P1 |

## 7. Technical Design

### 7.1 Components

The feature is split into components that have no knowledge of the preview panel they sit in. They go in one new module, `v6/utils/minimap.js`, exposed as `window.Minimap`, loaded with `defer` like the other utilities.

| Component | Responsibility | Inputs |
|---|---|---|
| Minimap renderer | Draw the miniature content into a Canvas | Line count, line text / token colours (sampled), width, theme colours |
| Annotation layer | Turn change regions, diagnostics and search hits into markers in strip coordinates | `DiffView.changeRegions()`, `jsonDiagnostics()`, search hits |
| Viewport controller | Compute and draw the viewport rectangle from scroll position and line heights | Scroller `scrollTop` / `clientHeight`, `lineBlockAt` |
| Navigation controller | Pointer handling: click, drag, keyboard focus, annotation hit testing | Pointer events on the strip |
| Content adapter | Map strip y to document position and then to scroll coordinates; handles wrapping, folds, gap rows | `view.lineBlockAt`, `view.documentPadding`, `_rowAligned`, `mergeView.chunks` |
| Preferences | Read / write `scrollbarMode` and `minimapWidth` | `SettingsManager` |

Panel wiring (not in the module): one `Minimap` instance per MergeView side, created in `initializeApp` and in `recreateMergeView()`, and reconfigured when the diff changes.

Rule from the project standard: reuse existing functions and state. Do not duplicate `changeRegions`, `lineCoverage`, or the diagnostics pass.

### 7.2 Rendering

- **Miniature:** a Canvas sized to the strip. It is drawn from a sampled view of the document: at most one pixel row per line when the document is short, and one row per N lines when it is long, so the canvas stays bounded (for example ≤ 4,096 rows). The sampling keeps the line with the most significant change in each bucket so changes cannot disappear.
- **Cache:** the miniature is cached as an offscreen canvas and redrawn only on document change, width change, theme change, or a change in row height (zoom, wrap). It is never redrawn on scroll.
- **Annotations:** drawn on a second canvas (or the same canvas in a separate pass) that is rebuilt only when the diff, diagnostics or search results change.
- **Viewport:** an absolutely positioned `div` with a translucent fill. Moving it on scroll is a style change only.
- **Variable heights:** positions come from `view.lineBlockAt()` and `view.contentHeight`, never from `line index / total lines`. Wrapped lines, folded blocks and gap rows therefore map correctly.
- **No DOM duplication:** the strip never clones the content into the DOM.

### 7.3 Scroll and update flow

1. Scroll event on the panel → viewport controller moves the indicator (one style write, in rAF).
2. Pointer on the strip → navigation controller → content adapter → `scroller.scrollTop = …`. The existing synchronized-scroll handler then copies the position to the other panel.
3. Document update (debounced, the same path that already refreshes the status and chips) → annotation layer rebuilds; miniature rebuilds only if the text changed.
4. The current guard `isScrolling` prevents feedback loops between the two panels and the two minimaps.

### 7.4 Performance requirements and budget

These are the project rules in CLAUDE.md, applied to this feature. No minimap work runs per keystroke or per scroll tick other than the indicator move.

| Metric | Target | How it is met |
|---|---|---|
| Scrolling | 60 FPS under normal load | Indicator update only, in rAF |
| Click / drag response | ≤ 100 ms | Direct `scrollTop` write, no re-render |
| Large documents | Benchmark to 100,000 lines | Sampled miniature, bounded canvas, annotation grouping |
| Memory | Bounded buffers | Canvas capped (§7.2); no copy of the document; uses `getDocumentPair()` / `getPaneDocument()` only |
| Build cost | Linear in lines | One pass over the document per rebuild; no nested scans |
| Disabled mode | No work | `Minimap` is not constructed; no listeners; no canvas |
| Document read | No `doc.toString()` in loops, timers or per keystroke | Read line text from the `Text` object in chunks; cache per `Text` identity |
| Large content | Chunked / yielding for heavy builds | Miniature sampling runs in `chunkedLoop` when the document exceeds the progress threshold |

Measurement before merge (required by the project standard): sizes tested must include at least 100 MB CSV / JSON per side (or the largest reachable), with before/after ms for scroll, click-to-navigate and rebuild. Use `node tools/gen_dataset.js ...` and `tools/bench_pipeline.js`; baseline in `docs/PRD/16-large-dataset-phase1-findings.md`.

### 7.5 Fallback

- Minimap creation or rendering throws → catch, show a notice, switch that panel to the traditional scrollbar, and keep the setting value so the next session retries. (This is the edge-case rule in §8.)
- Canvas unavailable → traditional scrollbar.

## 8. Edge Cases

| Scenario | Expected behaviour |
|---|---|
| Empty document | Minimap hidden |
| Content fits in the viewport | Strip hidden or shows no scroll range; no viewport indicator |
| Identical documents | Miniature shown, no change annotations |
| Entire document changed | Annotations drawn over the miniature; the miniature stays readable (bars are a fixed share of the strip, the content layer keeps its colours) |
| Unequal lengths (Block Diff off) | Position mapped through `mergeView.chunks`, not by percentage |
| Very large documents | Sampled miniature; annotations grouped; navigation exact |
| Several changes at one pixel row | One grouped marker; tooltip lists count and types |
| Content updated while scrolled | Keep the scroll position; refresh markers; no jump |
| Narrow panel | Width reduced to a minimum; below the minimum, fall back to the traditional scrollbar |
| Rendering failure | Fall back to the traditional scrollbar (§7.5) |
| Theme change | Miniature and annotations rebuilt with new variable colours |
| Folded change block (Diff Engine §13) | Its annotation stays; clicking it unfolds the block and scrolls to it (same as Details) |
| Error / warning on a line with no change | Marker drawn; navigation goes to that line |
| Scroll lock off | Each minimap drives its own panel only |
| Preview tree active on a panel | Minimap hidden for that panel in v1; Preview keeps its own scroller |

## 9. Keyboard and Accessibility

- **Keys:** the existing ↑ / ↓ keys move to the previous / next change (`moveToChange`). Add Alt+↑ / Alt+↓ for the previous / next error or warning when one exists. Add a shortcut to move focus to the strip and use arrow keys to scroll it (exact keys to be confirmed in implementation; they must not collide with existing bindings in `basicSetup` or Preview).
- **Focus and semantics:** the strip is a focusable element with `role="scrollbar"`, `aria-valuenow` (percentage of document), `aria-valuemin`, `aria-valuemax`, and an `aria-label` such as "Left panel overview".
- **Contrast:** annotation colours and the viewport indicator meet a 3:1 contrast ratio against the strip background in both themes.
- **Not colour alone:** removed uses a notch, modified an inset bar, errors a diamond, warnings a triangle (§5.2).
- **Reduced motion:** the fade is disabled under `prefers-reduced-motion: reduce`.
- **Native behaviour preserved:** the mouse wheel and keyboard focus inside the editor are unchanged; the strip does not steal focus from the text.

## 10. Preferences

Two new settings, persisted through `SettingsManager`:

| Key | Type | Default | Meaning |
|---|---|---|---|
| `scrollbarMode` | `'traditional' \| 'minimap'` | `'traditional'` | Which scrollbar both panels use |
| `minimapWidth` | number (px) | `14` | Strip width, clamped to 10–24 |

Rules from CLAUDE.md that apply:

- Both keys must be added to `loadMergeSettings()`, or the stored value will be read back as `undefined` after reload.
- The control must survive a reload (set it, reload, confirm the control comes back set).
- The setting is a user preference, not a transient posture. Do not write it from any automatic decision (for example, a large paste must not switch the mode).
- Placement: the Settings panel, in a "Display" group next to Highlight style. The control is also reachable from the panel's ⋯ menu if that is simple to add; the Settings panel is the required location.

Switching mode applies live: no reload, no re-diff.

## 11. Implementation Plan

| # | Step | Notes |
|---|---|---|
| 1 | Audit the current scroll path | Confirm the synchronized-scroll handlers (`~6709`), `scrollLineToTop`, `scrollToRecord`, and `lineBlockAt` usage |
| 2 | Build `v6/utils/minimap.js` | Renderer, annotation layer, viewport, navigation, adapter, preferences. Pure functions where possible so it can be unit-tested in Node |
| 3 | Unit tests `tests/minimap.test.js` | Position mapping (Block Diff on and off), grouping, sampling keeps changes, bounds. Follow the existing test file style |
| 4 | Integrate both panels | Create / rebuild in `initializeApp` and `recreateMergeView()`; hook into the existing debounced update |
| 5 | Mode toggle and persistence | Settings control, `loadMergeSettings()`, live apply without re-diff |
| 6 | Synchronized and independent scrolling | Verify with `scrollLock` on and off, Block Diff on and off |
| 7 | Resize, wrap, folds, zoom | Recalculate on `ResizeObserver` and on change of row heights |
| 8 | Light / dark themes | Colours from variables only |
| 9 | Benchmark | 100 MB per side or the largest reachable; before / after ms; memory |
| 10 | Accessibility and regression | Keyboard, roles, reduced motion; run all suites in CLAUDE.md §10 |

Each step is a separate commit ("one feature per commit" rule).

## 12. Acceptance Criteria

The feature is complete when:

- Both comparison panels show an accurate miniature of their own content.
- Added, removed and modified annotations match the existing comparison results, including changes off screen.
- Click and drag on the minimap move the panel to the right content position, within 100 ms.
- Synchronized scrolling works with the setting on and off, with Block Diff on and off, and with unequal lengths.
- Switching between traditional and minimap keeps the current position and does not reload.
- The mode and width persist across sessions and survive reload in the Settings panel.
- Large documents (benchmarked to 100,000 lines and to 100 MB per side) stay responsive, with measured numbers recorded in the commit or PR.
- Existing Preview, Details, Keys, folding and branch behaviour is unchanged. The full regression suite passes.
- The minimap is a reusable component with no preview-specific logic.

## 13. Open Questions

1. **Errors and warnings source:** `jsonDiagnostics()` runs only up to `LINT_MAX_BYTES` (2 MB). Above that, should the minimap show "no data" or run the diagnostics on demand? Recommendation: show no error markers above the cap, with a note in the tooltip.
2. **Search annotations:** wait for Universal Search (#31) and reuse its hit list, or ship a separate search marker. Recommendation: wait; v1.1.
3. **Preview tree:** whether the minimap should also drive the Preview tree in v1. Recommendation: no; v2 after the component is proven.
4. **Shortcut keys:** confirm Alt+↑ / Alt+↓ and the focus-strip key against the existing key map before implementation.
5. **Default mode:** Traditional (recommended, no behaviour change for existing users) or Minimap.

## 14. Risks

- **Row mapping drift** when wrapped lines or folds change row heights. Mitigation: positions always from `lineBlockAt` / `contentHeight`; tests for each case.
- **Feedback loops** between the minimap, the synchronized scroll handler and the viewport indicator. Mitigation: reuse the existing `isScrolling` guard; a single writer per scroll event.
- **Canvas cost on very large documents.** Mitigation: sampled, cached, bounded canvas; benchmarks gate the merge.
- **Annotation mismatch** with the diff if the model and the chunks disagree (already a known case: `countVisibleChunks` vs `model.path`). Mitigation: annotations use `DiffView.changeRegions()` (what is drawn) for the visible diff; the structural model only supplies tooltip detail.
