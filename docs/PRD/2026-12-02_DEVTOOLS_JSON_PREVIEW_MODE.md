# PRD: Chrome DevTools-Style JSON Preview Mode (`Preview` vs `Response`)

- **Document ID:** `2026-12-02_DEVTOOLS_JSON_PREVIEW_MODE`
- **Created:** `2026-12-02 19:11 +05:30` · **Revised:** `2026-12-04` (research, decisions, plan, implementation, measurements)
- **Status:** Implemented in `v6/` and verified in the browser (2026-12-04) — not yet committed
- **Issue:** GitHub #32 · **Next:** Universal Search (#31) — Preview's part is done (§6.4); the Response editors remain
- **Target App:** `v6/` (CodeMirror 6 — primary application; `v5/` out of scope for v1)

---

## 1. Problem Statement & Inspiration

When comparing complex, deeply nested JSON payloads (for example, API responses with nested objects such as `data → results → deployment_plan_incremental → summary_metrics → …`), reading raw formatted JSON text in both editor panels is visually heavy:
- Thousands of lines of braces, quotes, commas, and boilerplate obscure the actual hierarchy.
- Users must scroll extensively just to inspect one nested object or verify a handful of leaf values.

### Inspiration: Chrome DevTools Network → `Preview` vs `Response`
Chrome DevTools gives every JSON response two instant view modes:
- **`Response`** — the formatted JSON text: editing, line-by-line text diffs, raw copying (what our CodeMirror 6 panels show today).
- **`Preview`** — a compact, read-oriented tree: a `▸` / `▾` caret on every expandable node, one-line collapsed previews (`{,…}`), clean syntax colour and no JSON punctuation.

We bring this **Preview / Response** experience into both panels of the JSON Compare Tool, and extend it for a two-document comparison.

---

## 2. Objective

1. Inspect nested JSON in a faithful DevTools-style collapsible tree.
2. Expand and collapse any object or array; navigate it with the keyboard.
3. Flip between **Preview** and **Response** without changing documents, branches, undo history, comparison state or exports.
4. Compare in the tree: both panels expand together and stay row-aligned, changed values and the collapsed branches that contain them are marked, and ↑ ↓ jump between differences.

---

## 3. Scope

### In scope (v1)
- `Preview` | `Response` switch on each panel (`v6/`).
- DevTools-style tree renderer: `v6/utils/json_preview.js` → `window.JSONPreview`.
- Chrome's collapsed summaries (`{a: 1, b: "x",…}`, `{,…}`, `[1, 2, 3]`, `[,…]`).
- Lazy children, Chrome-style array buckets (`[0 … 99]`), virtualised rows.
- Linked expand/collapse and row alignment across panels (unlinkable), diff marks on values and on collapsed parents, changed-branches-only filter, prev/next difference.
- Right-click: the existing panel menu (Copy key / value / both / path, Treat as equal, Ignore key, Find in Keys) plus Expand recursively / Collapse children.
- Graceful fallback to `Response` for empty, invalid or over-limit content.

### Out of scope (v1)
- Editing values inside Preview (editing stays in `Response`).
- Replacing CodeMirror as the source of truth for storage, branches, undo or snapshots.
- Search inside Preview — that is #31; the model API in §6.4 is designed for it.
- Lossless big-number display (see §5.3, Firefox note).
- `v5/`.

---

## 4. Research: how the browsers do it

Read from source on 2026-12-04, not from memory. File paths are in each project's repository.

### 4.1 Chromium DevTools (`ChromeDevTools/devtools-frontend`, BSD-3-Clause)

| What | Where | Finding |
|---|---|---|
| Preview tab | `front_end/ui/legacy/components/source_frame/JSONView.ts` | Parses the body (JSONP: keeps a `prefix(` … `)suffix` wrapper), wraps it in a read-only object tree, root title = `prefix + description + suffix`. |
| Initial expansion | `JSONView.#autoExpandInitial` | Root open, then a **row budget of 30, max depth 4**: a single-child wrapper chain (`{data: {user: …}}`) is always unwrapped; otherwise a level opens only if **every** node at that depth fits the budget (level-atomic). |
| Collapsed summary | `core/sdk/RemoteObject.ts` → `LocalJSONObject.description` / `#concatenate` | Items are appended while the text stays ≤ **100 chars**; the first item that does not fit ends it with `,…`. A first item that is already too long gives **`{,…}`** / **`[,…]`** — the source of the familiar `{,…}`. Keys are quoted only when empty, starting/ending with whitespace or containing a newline; newlines in strings show as `↵`. |
| Array buckets | `object_ui/ObjectPropertiesSection.ts` | `ARRAY_BUCKET_THRESHOLD = 100`; `bucketSize = 100^(ceil(log₁₀₀ n) − 1)`, labelled `[%d … %d]`. 250 items → 3 buckets of 100; 50,000 → 5 of 10,000, each opening into 100 of 100. |
| Wide objects | same | Only the first **200** children render (`InitialVisibleChildrenLimit`) until "show all". Strings over **10,000** chars get "Show more". |
| Context menu | same | Copy value (`JSON.stringify(v, null, 2)` for objects), Copy property path, **Expand recursively** (max depth 100), **Collapse children**, Sort properties alphabetically. |
| Keyboard | `ui/legacy/Treeoutline.ts` | ↑ ↓ select, ← collapse-or-parent, → expand-or-first-child, **Alt+← / Alt+→ recursive**, Home / End, Enter, Space; Alt+click a caret toggles recursively. |
| Search | `JSONView.performSearch` | Walks the object model (populating up to **10,000** nodes), then expands every ancestor of the current match. |

### 4.2 Firefox DevTools (`mozilla-firefox/firefox`, MPL-2.0)

| What | Where | Finding |
|---|---|---|
| Viewer | `devtools/client/jsonview/json-viewer.mjs` | Tabs **JSON / Raw Data / Headers**. A document **≤ 100 KB opens fully expanded to level 7**; larger opens collapsed. |
| Expand all | same | Capped at `EXPAND_ALL_MAX_NODES = 100,000`; the button reads "Expand All (slow)" on large documents. |
| Buckets | `shared/components/tree/ObjectProvider.mjs` | `MAX_NUMERICAL_PROPERTIES = 100`, explicitly "matches the bucketing algorithm in" Chrome. |
| Numbers | `json-viewer.mjs` | `parseJsonLossless` keeps integers beyond 2⁵³ exact. |
| Toolbar | `components/JsonToolbar.mjs` | Save · Copy · Collapse All · Expand All · Filter JSON. |
| Filter | `components/JsonPanel.mjs` `onFilter` | Row kept when `name + JSON.stringify(value)` contains the text — so a parent survives when any descendant matches, but every row stringifies its whole subtree (quadratic on deep documents). Matching buckets auto-expand. |

### 4.3 WebKit Web Inspector (`WebKit/WebKit`, BSD-2-Clause)

`Source/WebInspectorUI/UserInterface/Views/ObjectTreeView.js` pages instead of bucketing: `showMoreFetchCount = 100`, with **"Show 100 More"** and **"Show All (N More)"**.

### 4.4 What we take, and why

- **Converged patterns we adopt as-is:** 100-item buckets with Chrome's formula (Chrome and Firefox now agree on it); lazy children; Chrome's 100-character summary rule including `{,…}`; key quoting and `↵`; tree keyboard model with Alt for recursive; Expand recursively / Collapse children in the context menu; bounded auto-expand.
- **Buckets over WebKit's paging:** a comparison needs random access — the one changed record at index 41,207 is three clicks away with buckets, and a bucket can carry a "contains changes" dot. "Show more" is linear.
- **Chrome's smart auto-expand over Firefox's "expand all ≤ 100 KB":** it adapts to shape rather than size, and stays bounded on any document.
- **Search model, not DOM:** Chrome's search populates the model and reveals ancestors; Firefox's stringify-per-row filter does not scale. Our changed-only filter and #31 search walk the data model.
- **No code reuse, by design.** Each implementation is bound to its framework (Lit + `UI.TreeOutline` + `SDK.RemoteObject`; React + Reps; `WI.*`). Pulling any in means a framework and a build step in a no-build app, and MPL is file-level copyleft. The algorithms above are reimplemented in plain JS with the constants cited, about 600 lines.

---

## 5. Visual & Interaction Specification

### 5.1 Typography & layout
- `12px` monospace (`--font-mono`), **18 px fixed rows** (fixed height is what makes virtualisation exact), **14 px** indent per level.
- No key quotes, no trailing commas, no closing-bracket rows. Empty containers inline without a caret (`tags: []`).
- Long values end with an ellipsis at the panel edge; the full value is on hover (first 10,000 chars, Chrome's limit) and in Copy value.

### 5.2 Carets, selection, keyboard
- `▸` collapsed, `▾` expanded; a click anywhere on an expandable row toggles it.
- Initial expansion: Chrome's rule (§4.1) — root open, wrappers unwrapped, 30-row budget, depth 4.
- One tab stop per panel (`role="tree"`, `aria-activedescendant`). ↑ ↓ ← → Home End Enter Space as Chrome; **Alt+→ / Alt+click expand everything below** (capped at Firefox's 100,000 rows, with a notice when the cap is hit); Alt+← collapses everything below; **Ctrl+C copies the value**; Menu key / Shift+F10 opens the context menu.

### 5.3 Summaries & tokens
- Summaries are Chrome's `description` (§4.1), computed once per node with a 100-char budget — bounded work regardless of subtree size.
- Non-empty arrays show their length before the summary, open or closed: `items: (240) [{…}, {…}, …]`. Empty arrays show `[]` with no count.
- Numbers are shown as `JSON.parse` returns them (integers beyond 2⁵³ lose precision, as in Chrome; Firefox's lossless mode is a follow-up).

| Token | Light | Dark |
|---|---|---|
| Key / index | `#881391` (Chrome) | soft violet `#c792ea` |
| String | `#c41a16` (Chrome) | warm coral `#f0a07c` |
| Number / boolean | `#1c00cf` (Chrome) | sky blue `#79b8ff` |
| `null` | muted gray | muted gray |
| Caret, summary, counts | subdued (`--text-muted`) | subdued |

### 5.4 Comparison marks (signal by exception — equal rows carry nothing)
- **Changed value:** the value gets the editor's own change tint (`--diff-del-text` left, `--diff-add-text` right).
- **Only on this side:** the row and its subtree get the line tint (`--diff-del-line` / `--diff-add-line`); in linked mode the other panel shows a blank gap row, exactly like Block Diff's gap lines.
- **Contains changes:** a small dot (`--diff-gutter`) after the caret on any object, array or bucket whose subtree differs — open or collapsed.
- **Ignored keys:** dimmed (`--diff-ignore-text`), as in the editor.
- Comparison rules are the app's own: ignore patterns, numeric tolerance, equivalent values, JSON-in-strings. Arrays pair records with `JSONAlign.matchArray` — the same pairing the editors and the Keys table use.

---

## 6. Architecture

### 6.1 Where it lives
- `v6/utils/json_preview.js` (`defer`, `window.JSONPreview`):
  - **Model (pure, Node-tested):** `summary`, `bucketSize`, `keyLabel`, `createModel(left, right, opts)` → pair tree with lazy children and lazy status, `visibleRows(model, view)`, `pathOf(node, side)`, `nextChange(…)`, `expandAll(…)`, `autoExpand(…)`.
  - **View:** `createController(hooks)` — one controller for both panels (`mount(side, host)`, `setModel`, `setOptions({linked, changesOnly})`, `show(side, on)`, `next(dir)`, `reveal(node)`, `expandRecursively`, `collapseChildren`). Each panel is a virtualised row list (absolute 18 px rows inside a sized spacer; only the viewport ± 20 rows are in the DOM). Hooks: `onContextMenu`, `onCopy`, `onPaste`, `onNotice`, `onNavKey`.
- `v6/utils/key_compare.js` gains the two primitives Preview needs so comparison rules stay in one module: `pairChildren(x, y, opts)` (one level of `compare()`'s walk: `keyOrder` for objects, `matchArray` for arrays) and `differs(x, y, opts)` (`compare()` stopping at the first difference).
- `v6/index.html`: the switch in each pane chip, settings, document/parse memo, refresh hook, context-menu and ↑ ↓ routing. `v6/css/app.css`: a "JSON PREVIEW" section.

### 6.2 Zero mutation
- Preview is an overlay inside each `.cm-mergeViewEditor`; the CodeMirror editor stays mounted underneath (hidden), so undo history, selection and scroll survive a round trip.
- Data comes from the alignment handle's parsed roots (§6.3) or `getDocumentPair()` — never the panes. A windowed large collection is previewed whole, not as the page on screen; when the panes are a page and no complete copy is left, Preview says so and stays in Response.
- Nothing Preview does writes a document, branch, setting other than its own view preferences, or the align memo.

### 6.3 Reuse, not a second pipeline
- **Parsing:** when the live `JSONAlign` handle describes the current panes (`_lastAlignMemo` matches the docs and rules), its parsed roots are reused (`handle.roots`) — no second `JSON.parse` of a multi-MB pair. Otherwise one parse per side, memoised on doc identity + rule generation, the same key Keys uses.
- **Collection status:** for the record collection the handle's model already holds every item's status (`same / changed / added / removed / moved`), computed with progress and Cancel. Preview takes record pairing and status from it — O(1) per record, so bucket dots over 100,000 records cost nothing. Below record level, `KeyCompare.differs` runs lazily, memoised per node, early-exiting on the first difference.
- **Menus and copy:** the existing `contextActions` / `openContextMenu` / `copyFromMenu`, fed a Preview context.
- **Navigation:** the existing ↑ ↓ buttons and Alt+↑ / Alt+↓ act on the tree while both panels are in Preview.

### 6.4 Model API for search (#31)
`JSONPreview.walk(model, fn)` visits pair nodes depth-first without building DOM; the controller's `reveal(node)` expands the ancestors, scrolls and selects.

**Built (2026-12-05):** search in Preview walks the PARSED values rather than pair nodes (`createSearchWalk`) — pairing a 66,682-record collection only to search it costs ~0.3–2.4 s, and the walk needs none of it. Hits are paths; `nodeAt(model, side, path)` turns one into a node when ↑ ↓ or Filter needs it, and `reveal` does the rest. Several terms (`a, b`), one colour each; Contains / Exact / Fuzzy; Highlight / Filter; `a.b` as a key path. Behaviour, limits and numbers: CLAUDE.md, Diff Engine §17 "Search".

---

## 7. Decisions: the four open questions, as preferences

Each answer is a preference with a default that keeps today's behaviour for existing users. Two of them also have a one-click control in the result bar while Preview is showing, because they change what the reader sees right now; the rest live in **Settings → Preview**.

| # | Question | Decision | Setting (default) | In-context control |
|---|---|---|---|---|
| 1 | Default mode when content is loaded | **Open content in: Last used / Preview / Response.** *Last used* keeps whatever view each panel was in across pastes and reloads, so choosing Preview once makes it the everyday view. *Preview* / *Response* force that view on every load, paste, drop and branch switch. Invalid or empty content always shows Response; the preference is kept and Preview returns when the content becomes valid. | `previewOpen: 'last'` | the switch itself |
| 2 | Switch both panels or one | **Both together** by default — side-by-side comparison is the point. Off: each panel switches on its own (left Preview, right Response). | `previewLinkViews: true` | — |
| 3 | Expand/collapse in sync | **Linked** by default: one expansion state, rows aligned with gap rows, one selection, one scroll. Unlinked: each panel explores on its own, no gap rows, independent scroll. | `previewLinkTree: true` | **Link** toggle |
| 4 | Full tree or changed branches only | **Full tree with marks** by default (DevTools parity). **Changes only** hides equal rows, keeping every changed, added or removed row and its ancestors. | `previewChangesOnly: false` | **Changes only** toggle |

Why these defaults: (1) *Last used* changes nothing until someone picks Preview, then respects that choice daily. (2)(3) Linked is what makes a tree comparison readable — Chrome has one document; we have two, and aligned rows are the tree equivalent of Block Diff. (4) DevTools shows the full tree; the filter is one click away when the tree is large.

Not exposed (fixed, cited defaults): bucket size 100, auto-expand 30 rows / depth 4, Expand-all cap 100,000 rows, 100-char summaries, hover text capped at 10,000 chars.

---

## 8. Performance & Scale (standing rule: 100–200 MB per side)

1. **No work while nobody looks.** With both panels in Response, Preview costs nothing: no parse, no model, no listener work beyond an O(1) flag check.
2. **Lazy everything.** Children are built when a node opens; status when a row is drawn; summaries once per node with a 100-char budget.
3. **Bounded DOM.** Rows are virtualised: the DOM holds the viewport ± 20 rows whatever is expanded. Buckets bound one level to 100 children.
4. **Bounded flattening.** The visible-row list is rebuilt on expand/collapse in O(visible rows); Expand recursively stops at 100,000 rows and says so.
5. **Reuse parsed data and the record model** (§6.3). Fall back to one memoised parse.
6. **Size gate:** a pair above `JSONAlign`'s `MAX_BYTES` (64 MB combined, the largest the comparison handles today) stays in Response; the switch says why. That is the same ceiling as every other structural feature until large-dataset phase 2 (#21).
7. **Measured before/after** in §11 on `tools/gen_dataset.js` output.

---

## 9. Implementation tasks (priority order)

All six done (2026-12-04).

1. **P1 — Model** (`json_preview.js` model + `key_compare.js` `pairChildren` / `differs`; `json_align.js` exposes `handle.roots`): pair tree, summaries, buckets, status, visible rows, auto-expand, paths, next change. `tests/json_preview.test.js`.
2. **P1 — View + switch:** virtualised pane view, chip switch, overlay mount (survives `recreateMergeView`), fallback, refresh on content/rule change, theme tokens.
3. **P1 — Comparison:** linked rows + shared expansion/selection/scroll, marks, Link and Changes-only toggles, ↑ ↓ routing.
4. **P2 — Menu & keyboard:** context menu reuse + Expand recursively / Collapse children, Ctrl+C, Menu key, paste into a Preview panel ingests like Response.
5. **P2 — Settings:** Settings → Preview section, persisted and restored (round-trip rule, CLAUDE.md §2b).
6. **P3 — Scale verification and docs:** §11 numbers, CLAUDE.md section, manual checklist items.

Follow-ups (not v1): lossless big numbers; per-key sort toggle (Chrome's "Sort properties alphabetically"); the same multi-term search in the Response editors (#31).

---

## 10. Acceptance criteria

1. Preview ↔ Response never changes panel text, branches, undo history, autosave or exports (verified by text identity before/after).
2. The tree looks and behaves like DevTools: 12 px mono, no quotes/commas/closing rows, carets, Chrome summaries including `{,…}`, Chrome colours in light, matching dark palette.
3. Click and keyboard expand/collapse; Alt+→ / Alt+click expands everything below within the cap.
4. A 50,000-item array opens as 5 buckets → 100 buckets → 100 items; no interaction blocks the main thread for more than 100 ms on a 30 MB-per-side pair once its data is parsed.
5. Changed values, one-sided rows and collapsed parents with changes are marked, and agree with the Keys table.
6. Linked: both panels expand, select and scroll together with aligned rows. Unlinked: independent.
7. Changes only hides every equal row and keeps every difference reachable.
8. Empty / invalid / over-limit content shows Response with the reason; valid content brings Preview back.
9. Right-click offers Copy key / value / both / path (+ the existing rule actions) and Expand recursively / Collapse children; copy shows the existing copy notification.
10. All four preferences persist across reload, and the DOM controls come back set.

---

## 11. Test scenarios

- `node tests/json_preview.test.js` — summaries (Chrome parity cases incl. `{,…}`, `↵`, quoted keys), bucket sizes (100, 101, 250, 10,000, 10,001, 50,000), pairing and status (ignore, tolerance, equivalence, one-sided subtrees), linked/unlinked visible rows, changes-only filter, paths in `KeyCompare.parsePath` syntax, next/prev change, auto-expand budget, expand-all cap.
- Browser: Proxyman donut example (one changed record, nested arrays); `{data:[…]}` envelope; 2,000 × 158 records; `gen_dataset --format json --size 30MB --profile changed:5` per side; deeply nested (depth 200); invalid one side; empty one side; branch switch, paste and theme switch while in Preview; reload with each preference.
- Measurements below.

### 11.1 Measured (2026-12-04, Chrome, built-in browser pane, 1400 × 860)

`node tools/gen_dataset.js --format json --size 30MB --profile changed:5` → **30.1 MB per side, 66,682 records**, restored as a saved comparison ("39,072 changed of 66,682 items · 57,425 field changes"). Before = Response only (Preview did not exist), so every number is new cost, paid only while Preview is showing.

| Action | Time | Notes |
|---|---|---|
| Build the Preview model, alignment handle reused | **5 ms** | no parse: `handle.roots` + `handle.model` |
| Same, without reuse (measured on the parts) | ~640 ms | `JSON.parse` 69 ms/side + `matchArray` 288 ms + statuses — why reuse matters |
| First switch to Preview after a reload | 250–280 ms | one-off: first paint of the overlay rows |
| Toggle Preview ↔ Response afterwards | 4–9 ms click + layout | editor stays mounted, hidden |
| Next difference (↓) | ~20 ms | lazy status, early exit |
| Scroll handler | ~1.2 ms | 56–76 rows in the DOM at any expansion |
| Expand all from the root | 84 ms, stops at 99,987 rows | notice names the cap |
| Heap | 128 MB → 153 MB | after Expand all |

No action blocked the main thread for more than 100 ms once the data was parsed (acceptance §10.4); the first-paint 250–280 ms happens once per page load. New limits: none beyond §8 (Preview uses the existing 64 MB `MAX_BYTES` gate).

Also found and fixed on the way: **Show in Response** could not place a value inside a record (`findKeyLine` skipped array indices, and `revealKeyPath` did not page an envelope collection such as `{data:[…]}`); it now lands on the line. Clicking an unselected row lost the click because the row was repainted between `mousedown` and `click` — selection is now marked in place.

Not a Preview defect, reproduced on `HEAD` without these changes: pasting a ~30 MB JSON into the right panel while the left holds a windowed 30 MB collection throws CodeMirror `HeightMapGap` / `updateSpacers` errors and leaves the right panel empty. Tracked separately.
