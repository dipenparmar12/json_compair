# PRD: Chrome DevTools-Style JSON Preview Mode (`Preview` vs `Response`)

- **Document ID:** `2026-12-02_DEVTOOLS_JSON_PREVIEW_MODE`
- **Created:** `2026-12-02 19:11 +05:30`
- **Status:** Proposed (not started — open questions pending before implementation)
- **Target App:** `v6/` (CodeMirror 6 — primary application; `v5/` out of scope for v1)

---

## 1. Problem Statement & Inspiration

When comparing complex, deeply nested JSON payloads (for example, API responses with nested objects such as `data → results → package_retrofit_incremental → annual_results → …`), reading raw formatted JSON text in both editor panels is visually heavy:
- Thousands of lines of braces, quotes, commas, and boilerplate obscure the actual hierarchy.
- Users must scroll extensively just to inspect one nested object or verify a handful of leaf values.

### Inspiration: Chrome DevTools Network → `Preview` vs `Response`
Chrome DevTools solves this cleanly by giving every JSON response two instant view modes:
- **`Response` (Raw / Code Editor):** The full formatted JSON text — ideal for editing, line-by-line text diffs, and raw copying (what our CodeMirror 6 panels show today).
- **`Preview` (Interactive Collapsible JSON Tree):** A compact, dense, read-oriented tree view where every nested object and array has a `▸` / `▾` toggle caret, inline collapsed previews (`{,…}`), and clean syntax coloring without noisy JSON punctuation.

We want to bring this exact **Preview / Response** experience into both panels of the JSON Compare Tool.

---

## 2. Objective

Provide a lightweight **`Preview` | `Response`** view switch in `v6/` so users can:
1. Inspect complex, nested JSON in a faithful **Chrome DevTools-style collapsible tree** with compact typography, `▸`/`▾` carets on every expandable node, and single-line collapsed previews.
2. Click any nested object or array to expand its children, and click again to collapse it.
3. Flip seamlessly between **Preview** (tree inspection) and **Response** (existing CodeMirror 6 editor) without mutating underlying document data, branches, or diff rules.
4. Take advantage of side-by-side comparison awareness (synchronized expand/collapse and subtle diff indicators on changed nodes/parents).

---

## 3. Scope

### In Scope (v1)
- `Preview` | `Response` view toggle in `v6/`.
- Faithful DevTools-style collapsible JSON tree renderer (`v6/utils/json_preview.js`, exposed as `window.JSONPreview`).
- Inline collapsed summaries (`{,…}`, `{key: val, …}`, `(N) […]`).
- Lazy DOM rendering (only render children when expanded) and Chrome-style array chunking (`[0 … 99]`, `[100 … 199]`) for large arrays.
- Synchronized expand/collapse across Left and Right panels (when matching paths exist) + subtle diff markers on changed leaf values and parent nodes containing changes.
- Right-click context menu integration on tree nodes (`Copy key`, `Copy value`, `Copy both`, `Copy path`) with muted previews and top-center copy notifications.
- Graceful fallback to `Response` (CodeMirror) when content is empty or not valid JSON.

### Out of Scope (v1)
- Inline editing of values inside Preview mode (editing stays in `Response` / CodeMirror).
- Replacing CodeMirror 6 as the source of truth for storage, branches, undo/redo, or snapshots.
- `v5/` (legacy CodeMirror 5) implementation.

---

## 4. Visual & Interaction Specification (DevTools Parity)

### 4.1 Typography & Layout
- **Compact monospace font:** `11.5px–12px` (`var(--font-mono)`), tight line-height (`~1.45`), clean fixed indentation per nesting level (`~14–16px`).
- **Minimal punctuation:**
  - No quotes around object keys (`cooling_eff_calc: 4.588`, not `"cooling_eff_calc": 4.588,`).
  - No trailing commas.
  - No separate closing `}` or `]` lines consuming vertical space.
- **Empty containers:** Empty objects (`{}`) and empty arrays (`[]`) render inline without a toggle caret (e.g., `result_alternatives: {}`).

### 4.2 Expand / Collapse Carets & Behavior
- Every non-empty object and array displays a small triangle caret:
  - `▸` when collapsed
  - `▾` when expanded
- Clicking the caret or anywhere on the expandable row toggles its state immediately; clicking again collapses it back.
- **Keyboard navigation:** `↑`/`↓` moves selection between visible rows, `→` expands (or moves to first child), `←` collapses (or moves to parent).
- **Initial state on open/paste:** Root expanded 1 level by default, with nested objects/arrays collapsed (`▸ key: {,…}`) so large payloads open as a clean, scannable outline.

### 4.3 Inline Collapsed Previews
When an object or array is collapsed, show a single-line truncated preview right beside the key (matching Chrome DevTools):
- Deeply nested object: `data: {,…}` or `package_retrofit: {,…}`
- Shallow object with immediate properties: `annual_results: {cooling_eff_calc: 4.588, cooling_elec_gj: 6.365, …}`
- Array: `measures: [{assumptions: {…}}]` or `(240) […]` for larger arrays
- Previews are strictly length-capped (e.g., max ~120 chars, computed lazily from the first few keys) so rendering collapsed rows is O(1).

### 4.4 Theme-Aware Syntax Colors
| Token | Light Theme (DevTools-aligned) | Dark / OneDark Theme |
|---|---|---|
| Property key | Muted purple/magenta (`#881391`) | Soft violet |
| String value | Crisp crimson with quotes (`#c41a16`) | Warm coral |
| Number / boolean | Clean blue (`#1c00cf`) | Sky blue |
| `null` | Muted gray | Muted gray |
| Caret & `{,…}` preview | Subdued gray | Subdued gray |

### 4.5 Comparison-Aware Enhancements
- **Synchronized expand/collapse (toggleable, on by default):** Expanding `▸ results → ▸ annual_results` on Left automatically expands the matching path on Right so both trees stay aligned.
- **Diff indicators:**
  - Changed leaf values receive subtle red/green (or diff accent) row tinting consistent with the main comparison theme.
  - Missing keys on one side are clearly indicated.
  - Collapsed parent nodes whose descendants contain at least one difference show a subtle diff dot/tint so users immediately see which collapsed branches contain changes.
- **Direct copy context menu:** Right-clicking any tree row opens the same flattened Copy actions (`Copy key`, `Copy value`, `Copy both`, `Copy path`) with muted previews and top-center truncated copy notifications.

---

## 5. Technical Architecture & Scale Guardrails (100–200 MB Standing Rule)

### 5.1 New Module: `v6/utils/json_preview.js`
- Loaded with `defer`, exposing `window.JSONPreview`.
- Pure, self-contained tree renderer + inline preview builder (unit-testable in Node via `tests/json_preview.test.js`).

### 5.2 Zero-Mutation View Layer
- Preview mode is strictly a read-only presentation layer overlaid/swapped in place of the CodeMirror editor surface.
- Underlying document state always comes from `getDocumentPair()` / `getPaneDocument(side)` (never mutates CodeMirror text, branches, autosave, or exports).
- Switching back to `Response` restores the exact CodeMirror view with zero data loss.

### 5.3 Performance & Memory Rules
1. **Lazy DOM construction:** Never render DOM nodes for collapsed subtrees. Only create child rows when a node is expanded, and optionally prune/unmount child DOM when collapsed.
2. **Chrome-style array chunking:** Arrays with > 100 elements automatically group into collapsible `[0 … 99]`, `[100 … 199]` ranges (nested buckets for > 10,000 elements) so expanding a 50,000-row array creates at most ~100 DOM nodes in < 5 ms.
3. **Reuse parsed data:** Where `JSONAlign` / `KeyCompare` has already parsed the document pair, reuse that parsed representation rather than running an extra `JSON.parse` on multi-MB JSON.
4. **O(1) collapsed previews:** Inline `{key: val, …}` preview strings inspect at most the first 3–5 keys and cap at ~120 chars; never call `JSON.stringify` on large subtrees just to render a collapsed label.
5. **Large-file guard:** For inputs exceeding safe in-memory parse limits or invalid JSON, show a clear, honest inline message and keep `Response` (CodeMirror) active without stalling the UI.

---

## 6. Implementation Phases

1. **Phase 1 — Core Tree Engine (`v6/utils/json_preview.js`)**
   - Implement lazy tree node builder, O(1) collapsed preview generator, Chrome-style array chunking (`[0 … 99]`), diff-path index helper, and keyboard navigation.
   - Add unit tests in `tests/json_preview.test.js`.
2. **Phase 2 — `Preview` | `Response` Integration (`v6/index.html`, `v6/css/app.css`)**
   - Add the `Preview` / `Response` toggle UI and DevTools-aligned light/dark CSS styles.
   - Wire both panels to render from parsed `getDocumentPair()` data, handle fallback for invalid/empty JSON, and connect synchronized expand/collapse + diff indicators.
3. **Phase 3 — Context Menu & Polish**
   - Connect right-click Copy actions (`Copy key`, `Copy value`, `Copy both`, `Copy path`) on tree rows.
   - Verify branch switching, paste/drop ingest, and theme switching in Preview mode.
4. **Phase 4 — Scale Verification**
   - Test with deeply nested JSON, large arrays (50k+ items), and multi-MB payloads; verify zero main-thread stalls when toggling Preview, expanding chunked arrays, or switching back to Response.

---

## 7. Acceptance Criteria

1. Users can toggle between **Preview** and **Response** cleanly without losing or modifying any panel data or branches.
2. **Preview** displays a Chrome DevTools-style collapsible JSON tree: compact monospace font, no key quotes/trailing commas, `▸`/`▾` carets on expandable nodes, inline `{,…}` previews, and DevTools-style syntax colors in both light and dark themes.
3. Clicking an expandable node opens its children; clicking again collapses it.
4. Expanding a large array (> 100 items) uses chunked buckets (`[0 … 99]`, etc.) and renders smoothly without freezing the browser.
5. Diff indicators highlight changed leaf values and flag collapsed parent nodes that contain nested differences.
6. Invalid or non-JSON content gracefully stays in / falls back to **Response** mode with a clear indicator.
7. Right-clicking a node supports direct Copy actions (`Copy key`, `Copy value`, `Copy both`, `Copy path`) with top-center truncated copy notifications.

---

## 8. Open Questions (Unanswered — Decide Before Implementation)

> **Status:** Not yet decided. Resolve these questions before starting implementation.

1. **Default mode on paste/load:** Should **Preview** be the default view automatically whenever valid JSON is pasted or loaded, or should **Response** remain the default with users opting into **Preview** via the toggle / a persistent setting?
2. **Synced vs. independent view toggle:** Should clicking `Preview` / `Response` switch **both panels together** (recommended for side-by-side comparison) or allow each panel to switch independently (e.g., Left in Preview while Right is in Response)?
3. **Synchronized expand/collapse default:** Should expanding/collapsing a path on one panel automatically expand/collapse the matching path on the opposite panel by default, and should there be a quick toggle to unlink them?
4. **Diff-only filter in Preview:** In v1, should Preview show the full tree with diff highlights only, or also include a quick **"Show changed branches only"** filter pill?
