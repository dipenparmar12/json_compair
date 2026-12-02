# PRD: Universal Search Across Both Panels & All Branches

- **Document ID:** `2026-12-02_UNIVERSAL_SEARCH`
- **Created:** `2026-12-02 18:33 +05:30`
- **Status:** Proposed (not started)
- **Target App:** `v6/` (CodeMirror 6 — primary application; `v5/` out of scope for v1)

---

## 1. Problem Statement

When inspecting or comparing JSON/CSV data, one of the most frequent user actions is simply **finding a specific property name or value** (for example, an `orderId`, `status`, `price`, or error message) and checking where it appears on the left, on the right, or across branches.

Today, searching in the tool has **two broken paths**, both delivering a poor user experience:

### 1.1 Browser Native `Ctrl+F` (Broken on Virtualized, Collapsed & Paged Content)
When focus is outside an editor panel and the user presses `Ctrl+F` / `Cmd+F`, the browser's built-in Find bar only searches **what is currently mounted in the visible DOM**:
- **Virtualized viewport:** CodeMirror 6 only renders lines near the current scroll position. Matches above or below the viewport are completely invisible to browser `Ctrl+F`.
- **Collapsed & folded blocks:** Unchanged sections hidden by `collapseUnchanged` and large-change blocks hidden by fold chevrons are not in the DOM, so browser `Ctrl+F` misses them silently.
- **Windowed/paged large datasets:** Large files rendered through the `JSONAlign` window/pager only mount the active page; matches on other pages are never found.
- **No branch awareness:** Browser `Ctrl+F` has no visibility into other tabs/branches.

As a result, browser `Ctrl+F` often reports **"0 / 0"** even when the property or value clearly exists in the document.

### 1.2 Native CodeMirror Per-Panel Search (`@codemirror/search`) — Poor Side-by-Side UX
When focus is inside one editor panel, `Ctrl+F` opens CodeMirror's built-in search bar (`cm-search`), which creates severe friction in a comparison tool:
- **Single-panel isolation:** Searching in the Left panel does **not** search the Right panel. Users must type the same query twice (once in Left, once in Right) and manually juggle two separate search bars.
- **No side-by-side overview:** Users cannot see at a glance *"12 matches on Left, 9 on Right"* or jump between matches across both sides from one place.
- **Cramped, noisy UI:** CodeMirror's default bottom bar is cramped inside a single panel, mixes in Find & Replace editing controls that get in the way of read/compare workflows, and visually clashes with the rest of the toolbar.
- **Window-only blind spot on large files:** On large paged datasets, CM6's built-in search only scans the currently rendered slice in `EditorState.doc`, missing the rest of the full document.
- **No cross-branch search:** If a user has 5–10 branches per panel and wants to know *"which branch contains `customer_id: 9821`?"*, they must click through every branch tab manually and re-run search in each one.

---

## 2. Objective

Replace the fragmented native search experience with a **simple, fast, universal search** built specifically for side-by-side JSON comparison:
1. **One `Ctrl+F` everywhere:** Pressing `Ctrl+F` / `Cmd+F` anywhere in the app opens a clean, unified search bar that searches **both panels simultaneously** across the **full underlying documents** (not just what is visible on screen).
2. **Search across all branches:** One click (or `Ctrl+Shift+F` / `Cmd+Shift+F`) expands the same search across **every branch on both Left and Right panels**, showing exactly which branch, side, and line each match lives in.
3. **Property & value aware:** Let users filter cleanly by **All**, **Keys (properties)**, or **Values** without needing complex query syntax.
4. **Effortless navigation:** Highlight matches simultaneously in both panels, auto-expand collapsed/folded sections or jump pages when navigating to a match, and switch branches automatically when clicking a cross-branch hit.
5. **Fast and bounded at scale:** Stay responsive even on 100–200 MB datasets and workspaces with many branches.

---

## 3. Scope

### In Scope (v1)
- Global **Universal Search** bar + collapsible results drawer in `v6/`.
- Intercept `Ctrl+F` / `Cmd+F` (Both Panels) and `Ctrl+Shift+F` / `Cmd+Shift+F` (All Branches) across the entire window, plus a quiet **Search** button in the top toolbar.
- Scopes: **Both Panels** (default), **Left**, **Right**, **All Branches**.
- Match targets: **All** (default), **Keys**, **Values**.
- Query flags: Case-sensitive (`Aa`), Whole word (`\b`), Regular expression (`.*`), plus optional **Diffs only** filter (restrict to changed lines in active comparison).
- Simultaneous match highlighting in both CodeMirror panels (`mergeView.a` and `mergeView.b`).
- Auto-unfold / auto-expand collapsed unchanged blocks and jump `JSONAlign` pages when navigating to an off-screen/hidden match.
- Cross-branch jump (click a hit in another branch → safely switch that panel to that branch and scroll to the match).
- Pure search engine module (`v6/utils/universal_search.js`) + off-thread/chunked execution for large files & multi-branch scans.

### Out of Scope (v1)
- Global Find & Replace across branches (read/inspect/navigate focus first; per-panel editing remains direct in CodeMirror).
- Full JSONPath / JMESPath query language (simple key/value/substring/regex covers 95% of needs; JSONPath can be layered later).
- Searching inside closed local Archives (see `2026-12-02_WORKSPACE_ARCHIVE.md` — only active workspace panels and branches are searched in v1).
- `v5/` (legacy CodeMirror 5) implementation.

---

## 4. User Workflows

### 4.1 Quick Search Across Both Panels (`Ctrl+F`)
1. User presses `Ctrl+F` / `Cmd+F` (from anywhere — inside Left editor, inside Right editor, or on the toolbar) or clicks the **Search** icon in the top bar.
2. A sleek, floating **Universal Search bar** appears at the top-center/top-right of the editor area (never obscuring the toolbar or crushing the editors) with the query input focused and any selected editor text pre-filled.
3. User types `discount` (or `"status": "failed"`).
4. Within milliseconds:
   - Both **Left** and **Right** panels highlight all matches simultaneously (subtle highlight for all matches, stronger accent for the active match).
   - The search bar displays clear side-by-side counts: **`L: 14 · R: 11`** (and active index, e.g., `1 / 25`).
5. User presses **`Enter`** (Next) or **`Shift+Enter`** (Previous) to step through matches:
   - If the match is inside a collapsed unchanged block or folded change region, the view expands/reveals it automatically and centers the line.
   - If the match is on another page of a windowed large file, the pager switches to that page and scrolls to the line.
   - Users can also click **`L: 14`** or **`R: 11`** pills to filter/step through only Left or only Right matches.
6. Pressing **`Escape`** closes the search bar, clears temporary highlights, and returns focus cleanly to the editor.

### 4.2 Finding Specific Properties vs. Values
1. User types `status` into the Universal Search bar and gets 80 noisy hits (both key names and string values containing `"status"`).
2. User clicks the **`Keys`** pill (next to `All` | `Keys` | `Values`).
3. Results immediately narrow to only JSON property names matching `status` (e.g., `"status": ...`), ignoring occurrences inside string values.
4. Conversely, clicking **`Values`** matches only JSON values (strings, numbers, booleans, `null`), ignoring key names.
5. Power-user shortcut: typing `key:value` (e.g., `status:pending` or `code:404`) when in `All` mode optionally matches lines/properties where the key matches `status` and the value matches `pending` (with clear visual hint; falls back to literal text if quoted or if regex mode is on).

### 4.3 Search Across All Branches (`Ctrl+Shift+F`)
1. User has 6 branches on the Left panel and 6 branches on the Right panel and wants to find where `legacy_tax_rate` appears.
2. User presses `Ctrl+Shift+F` (or clicks the **`All Branches`** scope pill in the search bar).
3. The search engine scans:
   - Active Left & Right live documents (including unsaved edits), and
   - Every inactive branch stored in `BranchManager` (streamed asynchronously from IndexedDB, showing subtle progress if large).
4. The **Results Panel** opens cleanly below the search bar (or as a compact docked/floating drawer), grouping hits by **Branch & Panel**:
   ```text
   LEFT PANEL
   ▸ Base Building (active)          4 matches
       L 142   "legacy_tax_rate": 0.08,
       L 389   "legacy_tax_rate": 0.12,
   ▸ Upgraded Building               2 matches
       L 145   "legacy_tax_rate": 0.08,

   RIGHT PANEL
   ▸ Base Building Incremental       1 match
       L 142   "legacy_tax_rate": 0.09,   [Changed]
   ```
5. Clicking a hit in `Upgraded Building`:
   - Switches the Left panel to `Upgraded Building` (saving current branch edits normally via the existing `switchBranch()` flow — zero data loss).
   - Scrolls directly to line `145` and highlights `"legacy_tax_rate"`.
   - Keeps the search results drawer open (or collapsible) so the user can step through hits in other branches effortlessly.

### 4.4 Inspecting Only Changed Matches
1. User searches for `price` in a 10,000-line comparison where 980 prices are identical and 12 changed.
2. User toggles the **`Diffs only`** pill.
3. Matches inside unchanged lines are filtered out, leaving only the 12 changed occurrences across Left and Right.

---

## 5. Functional Requirements

### 5.1 Keyboard Shortcuts & Entry Points
| Trigger | Behavior |
|---|---|
| `Ctrl+F` / `Cmd+F` (anywhere) | Open Universal Search in **Both Panels** scope, focus input, pre-fill current editor selection (if single-line, ≤ 120 chars). |
| `Ctrl+Shift+F` / `Cmd+Shift+F` | Open Universal Search in **All Branches** scope with results list expanded. |
| Toolbar **Search** button | Toggle Universal Search bar (shows keyboard shortcut in tooltip). |
| `Enter` / `F3` | Jump to next match. |
| `Shift+Enter` / `Shift+F3` | Jump to previous match. |
| `Escape` | Close Universal Search (if results drawer is open and user is in drawer, close cleanly; clear active search decorations). |

- CodeMirror's default `searchKeymap` (`Ctrl+F` opening per-panel `cm-search`) must be superseded by Universal Search so users never accidentally land in the old single-panel bar.

### 5.2 Search Scopes
- **Both** *(default)*: Active Left document + Active Right document (full underlying content via `getDocumentPair()`).
- **Left**: Active Left document only.
- **Right**: Active Right document only.
- **All Branches**: Active live documents for both sides + all inactive branches from `BranchManager.listBranches('left')` and `BranchManager.listBranches('right')`.

### 5.3 Match Targets (Property & Value Awareness)
- **All** *(default)*: Matches anywhere in the text (works on JSON, CSV, NDJSON, Python dicts, and plain text).
- **Keys**: Matches JSON property names on a line (i.e., the quoted key token before `:`, e.g., `"myKey":`). Falls back gracefully on non-JSON text (0 key matches or hint).
- **Values**: Matches JSON value tokens (after `:` on key-value lines, or standalone array elements), excluding the property key name.
- Matching must be **lexical / line-based** (no full `JSON.parse()` per search) so it works even on invalid/partial JSON and scales linearly to 100+ MB files.

### 5.4 Query Modifiers
- **Case-sensitive (`Aa`)**: Off by default (case-insensitive).
- **Whole word (`\b`)**: Off by default; matches whole identifier/word boundaries.
- **Regex (`.*`)**: Off by default; validates regex safely and shows a subtle inline error message if the pattern is invalid (never throws or clears previous UI harshly).
- **Diffs only**: Off by default (available in Both / Left / Right scopes); filters hits to lines that fall within `mergeView.chunks` (changed/added/removed regions).

### 5.5 Navigation & Visibility Guarantees
When the user jumps to any match (via `Enter`, `Shift+Enter`, or clicking a result row):
1. **Collapsed unchanged blocks:** Automatically expand/uncollapse the region containing the target line so the match is actually visible.
2. **Folded large-change blocks:** Automatically unfold the change region containing the target line.
3. **Windowed / paged large documents (`JSONAlign`):** If the match line/record lies outside the currently rendered window, switch to the page containing the match first, then scroll and highlight.
4. **Inactive branch (All Branches scope):** Switch the target panel to that branch via the standard `switchBranch()` flow (preserving unsaved edits cleanly), then scroll and highlight.
5. **Active match focus:** Center the matched line vertically in the viewport (`EditorView.scrollIntoView(pos, { y: 'center' })`) and apply a distinct active-match highlight (`cm-usearch-active`) alongside the general match highlight (`cm-usearch-match`).

### 5.6 Results Drawer (Simple by Default, Powerful on Demand)
- **Compact mode (default for `Ctrl+F`):** Just the sleek floating search bar with `L: N · R: M` counts, scope/filter toggles, prev/next arrows, and a **`List`** toggle button (shows results drawer on click).
- **Expanded mode (auto-open for `Ctrl+Shift+F` / All Branches, or when `List` is clicked):**
  - Clean, scrollable list grouped by **Left / Right** and **Branch**.
  - Each row shows:
    - Line number (monospace, muted)
    - Truncated line context (~80–120 chars around the match) with the matched text highlighted
    - Subtle status tag when applicable (`Changed`, `Left only`, `Right only`, `Page 3`)
  - Clicking any row navigates immediately; keyboard `↑`/`↓` + `Enter` navigates from the keyboard.
  - Collapsible branch headers so workspaces with many branches stay scannable.

---

## 6. UI / UX Design Principles

Following the app's ambient, data-first design language:
- **Zero layout jank:** The search bar floats cleanly at the top of the workspace (or docks neatly without shifting editor columns), keeping both panels' comparison alignment steady.
- **Quiet progressive disclosure:** At first glance, the user sees only:
  `[ 🔍 Search keys or values… ]  [ Both | All Branches ]  [ All | Keys | Values ]  [ Aa ][ \b ][ .* ]  L: 12 · R: 9  [ ↑ ][ ↓ ][ ☰ ][ ✕ ]`
  — compact, scannable, single-row on desktop, wrapping cleanly on narrow screens.
- **High-contrast, theme-aware highlights:** Works cleanly across `default`, `light`, `dark`, and `oneDark` themes without clashing with red/green diff backgrounds (e.g., warm amber/gold highlight for matches, vivid orange/blue outline for the active match).
- **Honest empty & partial states:**
  - `0 matches` clearly shown in muted text (never silent).
  - If capped on a massive file: `Showing first 500 of 3,412+ matches` with a clear hint to narrow the query or filter by `Keys`/`Values`.

---

## 7. Technical Architecture

### 7.1 New Module: `v6/utils/universal_search.js`
- Loaded via `<script defer src="./utils/universal_search.js"></script>` in `v6/index.html`.
- Exposes `window.UniversalSearch` — pure, UI-independent search engine so it can be unit-tested in Node (`tests/universal_search.test.js`).
- Core functions:
  - `compileQuery(raw, { caseSensitive, wholeWord, regex, target })` → validated matcher object (or `{ error }`).
  - `scanText(text, matcher, { maxMatches, lineFilter, offsetLine, onProgress, signal })` → `{ matches[], totalFound, truncated }`, where each match has `{ line, col, from, to, len, snippet, matchStart, matchEnd, kind }`.
  - `classifyLineMatches(lineText, matches)` → identifies whether each match lies inside a JSON key (`"prop":`) or value (`: ...`), supporting `target: 'key' | 'value' | 'all'` in O(line length) without `JSON.parse`.
  - `scanTextAsync(text, matcher, opts)` → chunked/yielding scanner (processing in ~10–16 ms time slices) with `AbortSignal`/cancellation support so large documents never freeze the main thread.

### 7.2 CodeMirror 6 Highlight Integration (`v6/index.html`)
- Add a lightweight CM6 `StateField` + `StateEffect` (`setUniversalSearchEffect`) to both `mergeView.a` and `mergeView.b`:
  - Renders `Decoration.mark({ class: 'cm-usearch-match' })` for visible matches in the current editor viewport (built from `view.visibleRanges` or matched offsets — **never** creating 50,000 decorations for off-screen lines!).
  - Renders `Decoration.mark({ class: 'cm-usearch-active' })` for the single currently selected match.
- Remove or disable `@codemirror/search`'s `searchKeymap` binding for `Mod-f` so `Ctrl+F` routes exclusively to Universal Search.

### 7.3 Full-Document & Cross-Branch Data Sources
- **Active Left & Right panels:** Always read via `getDocumentPair()` / `getPaneDocument(side)` — guarantees full-document search even when `JSONAlign` is in windowed/paged mode or `collapseUnchanged` is active.
- **Inactive branches (`All Branches` scope):**
  - Read the branch list synchronously from `BranchManager.listBranches('left')` and `BranchManager.listBranches('right')`.
  - Stream each inactive branch's content **one at a time** via `await BranchManager.getBranch(id)` and scan it immediately, discarding the string reference before loading the next branch. Peak memory stays bounded to one branch at a time.

---

## 8. Performance & Scale Guardrails (100–200 MB Standing Rule)

1. **No per-keystroke full-doc work:** Debounce search input dynamically (0–50 ms for docs < 200 KB; 200–300 ms for docs > 1 MB; explicit `Enter` or 350 ms debounce for `All Branches` on large workspaces).
2. **Immediate cancellation:** Every new keystroke or scope change increments a search generation ID / aborts the previous `signal`, immediately stopping any in-flight chunked scan or IndexedDB branch loop.
3. **Chunked / off-thread execution:**
   - Docs ≤ 1 MB: fast synchronous scan (< 15 ms).
   - Docs > 1 MB or `All Branches` scans: chunked async scan yielding every ~12 ms (or offloaded to `diff-worker.js` if measured > 50 ms on 100 MB input) with an inline progress indicator (`Scanning Right… 64%` / `Scanning branch 3 of 8…`) and Cancel support.
4. **Viewport-only CM6 decorations:** Only build `Decoration.mark` ranges for lines inside `view.visibleRanges` (recomputed cheaply on viewport change), avoiding O(N) decoration overhead when a query matches 50,000 times.
5. **Bounded result lists:** Cap stored/rendered result items per panel (e.g., `MAX_MATCHES_PER_PANEL = 500`, `MAX_MATCHES_PER_BRANCH = 200`, `MAX_TOTAL_RESULTS = 2000`) while continuing a cheap count up to a fast cap (e.g., `10,000+`) and clearly disclosing partial results in the UI.
6. **Zero `JSON.parse` on the search path:** Lexical key/value classification operates strictly on lines containing a match, keeping memory overhead near zero.
7. **Benchmark requirement:** Before/after timing must be measured on a 100 MB dataset (generated via `tools/gen_dataset.js`) to confirm UI stays responsive (no > 50 ms main-thread stalls during typing or navigation).

---

## 9. Implementation Phases

1. **Phase 1 — Core Search Engine (`v6/utils/universal_search.js`)**
   - Implement `compileQuery`, `classifyLineMatches`, `scanText`, and cancellable `scanTextAsync`.
   - Write comprehensive unit tests in `tests/universal_search.test.js` covering plain text, case sensitivity, whole word, regex (and invalid regex), Keys-only vs. Values-only, escaped quotes in JSON strings, `key:value` shorthand, result caps, and cancellation.

2. **Phase 2 — CodeMirror 6 Highlights & Navigation Hooks (`v6/index.html`)**
   - Add viewport-scoped CM6 decoration `StateField` to both panels (`mergeView.a` and `mergeView.b`).
   - Intercept `Ctrl+F` / `Cmd+F` and `Ctrl+Shift+F` / `Cmd+Shift+F`; replace default `searchKeymap` `Mod-f`.
   - Implement `navigateToMatch(match)`: auto-expand collapsed unchanged sections, auto-unfold folded change regions, jump `JSONAlign` pager window if needed, and switch branches cleanly for cross-branch hits.

3. **Phase 3 — Universal Search UI (`v6/index.html`, `v6/css/app.css`)**
   - Build the floating Universal Search bar (input, scope pills, `All`/`Keys`/`Values` pills, `Aa`/`\b`/`.*`/`Diffs` toggles, split `L / R` counters, prev/next, list toggle, close).
   - Build the collapsible Results Drawer grouped by Panel and Branch with keyboard navigation, snippet highlighting, and partial-result disclosure.
   - Style across all 4 themes (`default`, `light`, `dark`, `oneDark`).

4. **Phase 4 — Verification & Large-File Benchmark**
   - Run `node tests/universal_search.test.js` and existing test suites.
   - Verify in browser: `Ctrl+F` from anywhere, simultaneous Left+Right highlighting, Keys-only & Values-only accuracy, navigation into collapsed unchanged & folded blocks, cross-branch search & click-to-jump without losing edits, and responsiveness on a 100 MB dataset.

---

## 10. Acceptance Criteria

1. Pressing `Ctrl+F` / `Cmd+F` anywhere in `v6/` opens Universal Search (not browser native find and not the old single-panel CM6 bar).
2. Searching a term simultaneously highlights all visible matches in **both** Left and Right panels and displays accurate `Left` and `Right` match counts.
3. Matches located off-screen, inside collapsed unchanged blocks, inside folded change blocks, or on other pages of a windowed large file are **all found** and revealed automatically when navigated to.
4. Filtering by **Keys** matches only JSON property names; filtering by **Values** matches only JSON values.
5. **All Branches** scope (`Ctrl+Shift+F` or scope toggle) searches across every left and right branch (including unsaved edits in active branches) and groups results by panel and branch.
6. Clicking a match in an inactive branch safely switches that panel to the branch, scrolls to the exact line, and highlights the match without losing unsaved work.
7. Invalid regex patterns show a clear inline message without breaking the UI.
8. Typing rapidly or searching large (100 MB+) documents / many branches cancels stale scans immediately, caps rendered results with an explicit partial-results indicator, and keeps the UI responsive.
9. Pressing `Escape` closes Universal Search, removes temporary match highlights, and restores editor focus cleanly.

---

## 11. Open Decisions (Confirm Before Implementation)

1. **Replace functionality:** Should Universal Search stay strictly **Find & Navigate** in v1 (recommended for simplicity and safety in a diff tool), or do users also need Find & Replace inside a single panel?
2. **`key:value` shorthand:** Should typing `status:active` automatically parse as *"key matches `status` AND value matches `active`"* in `All` mode (with quotes `"status:active"` for literal search), or should we keep v1 strictly to the explicit `All | Keys | Values` pills? *(Recommended: support explicit pills in v1, and optionally enable `key:value` shorthand if it doesn't confuse users searching timestamps like `18:33` — e.g., only trigger when the left side is a non-numeric identifier.)*
3. **Cross-branch jump with Branch Sync enabled:** When clicking an All-Branches hit on the Left panel while Cross-Panel Branch Sync is on, should the Right panel also sync to its matching branch (consistent with normal tab switching) or stay put? *(Recommended: follow the user's existing Branch Sync setting so behavior is consistent.)*
