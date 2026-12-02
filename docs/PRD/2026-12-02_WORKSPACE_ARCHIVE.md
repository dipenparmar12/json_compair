# PRD: Local Browser Workspace Archive

- **Document ID:** `2026-12-02_WORKSPACE_ARCHIVE`
- **Created:** `2026-12-02 18:08 +05:30`
- **Status:** Proposed (not started)
- **Target App:** `v6/` (CodeMirror 6 — primary application; `v5/` out of scope for v1)

---

## 1. Problem Statement & Motivation

Users frequently work on complex comparisons involving multiple branches on both the left and right panels (for example, comparing several API versions, scenarios, or environment configs). Mid-task, they often need to pause that comparison, start a completely clean comparison for an unrelated task, and later return to their previous work with every branch and panel intact.

Today, the only way to preserve a full multi-branch workspace and start fresh is a manual 4-step workaround:
1. Export the session to a `.zip` snapshot file on disk.
2. Reset all branches and clear both panels.
3. Perform the new comparison (and optionally export that one too).
4. Re-import the original `.zip` file from disk to resume.

This creates unnecessary friction, clutters the user's Downloads folder with temporary ZIP files, and makes switching back and forth between 2–5 active comparison tasks slow and error-prone.

---

## 2. Objective

Introduce a **Workspace Archive** feature stored locally in the browser that lets users:
1. **Archive the current workspace in one action** — saving both panels' content, all left and right branches, active branch selections, and relevant comparison rules in browser storage.
2. **Immediately get a clean fresh start** — both panels emptied, all extra branches removed, and default `Left` (`main-left`) and `Right` (`main-right`) branches reset to empty, matching a brand-new session.
3. **Optionally name an archive** — or skip naming and let the tool assign a readable timestamp automatically.
4. **Keep multiple archives in the same browser** and **switch seamlessly between archives** (Archive 1 → Archive 2 → Archive 3 → back to Archive 1) without exporting/importing files or losing work.

---

## 3. Scope

### In Scope (v1)
- New browser-local archive storage (`window.ArchiveManager` in `v6/utils/utils_archive.js`) backed by IndexedDB + a lightweight metadata index in `localStorage`.
- **Archive & Start Fresh** flow (optional name + automatic timestamp fallback).
- **Archive Switcher / Manager** UI to view, search, switch between, rename, duplicate, export (as `.zip`), and delete archives.
- Safe switching semantics so switching between archives never silently discards unsaved work.
- Integration with existing `BranchManager`, `StorageManager`, `SettingsManager`, `ZipSnapshotManager`, `clearPanels()`, and `btn-reset-all`.
- Performance and memory safety aligned with the 100–200 MB per-side scale target.

### Out of Scope (v1)
- Cloud sync or server-side storage (the app remains 100% client-side and privacy-first).
- Cross-browser or cross-device sync (users can export any archive to `.zip` for portability).
- Diffing two archives directly against each other.
- `v5/` (legacy CodeMirror 5) implementation.
- Automatic scheduled archiving or undo history per keystroke.

---

## 4. User Workflows

### 4.1 Archive Current Workspace & Start Fresh
1. User is working with content in both panels and N branches across left and right panels.
2. User clicks **Archive** (accessible from the toolbar / More menu).
3. A compact popover/dialog opens with:
   - An optional **Archive name** text input (focused automatically; placeholder shows the default timestamp name, e.g., `Archive 2026-12-02 18:08`).
   - A concise summary of what will be archived (e.g., `Left: 3 branches · Right: 3 branches · 420 KB`).
   - Primary button: **Archive & Start Fresh** (Enter submits).
   - Cancel button (Escape cancels).
4. On submit:
   - Live unsaved edits in both panels are flushed/captured into their active branches.
   - The full workspace snapshot is written to IndexedDB and committed.
   - Only **after** the IndexedDB transaction succeeds, the active workspace is reset:
     - In-flight processing is cancelled (`cancelAllProcessing()`).
     - All non-main branches are deleted; `main-left` and `main-right` are reset to empty (`""`) with default names (`Left`, `Right`).
     - Both panels are cleared to `""`, active branches reset to `main-left` / `main-right`, comparison caches cleared, and `StorageManager.clearStorage()` persists the clean state so a page refresh stays clean.
   - A non-blocking status toast confirms: `Archived "Sprint 14 API" — workspace cleared` (with a quick **Open Archives** link).

### 4.2 Switch Between Archives (Archive 1 → Archive 2 → Archive 1)
1. User opens the **Archives** panel/modal (shows badge count when archives exist, e.g., `Archives (4)`).
2. User sees a list of stored archives sorted by most recently updated/used first, each displaying:
   - Name (with an **Active** indicator if the current workspace is loaded from this archive).
   - Created / last updated timestamp.
   - Branch summary (e.g., `4 left · 4 right`) and approximate size (e.g., `1.2 MB`).
3. User clicks **Open** / **Switch** on another archive:
   - **Case A — Current workspace is empty & untouched** (both panels blank, only empty `main-left`/`main-right` exist):
     - Loads the selected archive immediately without creating an empty archive.
   - **Case B — Current workspace is linked to an existing archive**:
     - Automatically updates/saves the currently linked archive's latest state to IndexedDB first, then loads the target archive.
     - No duplicate archive is created; switching `Archive 1 → Archive 2 → Archive 1` is 1-click and lossless.
   - **Case C — Current workspace has unarchived content/branches** (not linked to any archive yet):
     - Prompts with a concise, safe choice (defaulting to the safe action):
       - **Archive current & switch** (recommended default — auto-names with timestamp or lets user enter a name, saves current work, then switches).
       - **Discard current & switch** (explicit secondary/danger action if the user truly wants to throw away the temporary comparison).
       - **Cancel**.
4. When the target archive loads:
   - `BranchManager` is replaced with the archive's branches (preserving IDs, names, panel assignment, creation/tab order, notes, and content).
   - `activeBranches.left` and `activeBranches.right` are restored to the archive's active branches (falling back safely to `main-left`/`main-right` if missing).
   - Both panels render the restored content through the standard ingest/comparison pipeline (respecting large-file posture / windowing).
   - Comparison rules stored with the archive (if enabled/included) are restored.
   - The active workspace is now marked as linked to the opened archive (persisted in `SettingsManager` as `activeArchiveId`).

### 4.3 Archive & Start Fresh While Inside an Active Archive
- If the user is currently working inside a loaded archive (e.g., `Archive 1`) and clicks **Archive**:
  - Default action saves the latest changes back into `Archive 1` (updating its `updatedAt` timestamp and allowing an optional rename) and resets the workspace to a **clean, unlinked fresh state** (`activeArchiveId = null`).
  - Also offers a subtle option: **Save as new archive** (creates a separate copy and starts fresh) when the user wants to keep the original version untouched.

### 4.4 Manage Existing Archives
From the Archives list, users can perform per-archive actions without loading the archive first:
- **Rename:** Inline rename (Enter saves, Escape cancels; clearing the name falls back to the archive's timestamp label).
- **Export ZIP:** Exports that specific archive directly using `ZipSnapshotManager.createSnapshot(...)` with the archive's name passed to `SnapshotHandler.buildFilename(archive.name)`.
- **Duplicate:** Creates an independent copy of an archive (`"<name> (copy)"`).
- **Delete:** Removes the archive from IndexedDB and the metadata index after confirmation. If the deleted archive is currently loaded (`activeArchiveId`), the live editor content is **not** wiped — it simply becomes unlinked (`activeArchiveId = null`) so the user doesn't lose what is currently on screen.
- **Search / Filter:** Instant client-side filter by archive name (operates on the lightweight metadata index).

---

## 5. Functional Requirements

### 5.1 What an Archive Captures
An archive represents a complete comparison workspace:

| Data Item | Included? | Notes |
|---|---|---|
| Left & Right live panel content | Yes | Captured via `getDocumentPair()` (full underlying doc, not just rendered window). Flushed into active branch before saving. |
| All branches (left & right) | Yes | Full branch objects from `BranchManager`: `id`, `name`, `content`, `timestamp`, `metadata` (`panel`, `created`, `source`, `notes`, `title`). |
| Active branch per panel | Yes | `leftBranch` and `rightBranch` IDs. |
| Workspace comparison rules | Yes | Per-comparison settings: `ignorePatterns`, `ignoreScope`, `ignoreStyled`, `numToleranceEnabled`, `numTolerance`, equivalent-value rules, `blockDiff`, `expandEmbedded`. |
| Global UI preferences | No | Theme, word wrap, scroll lock, branch tab layout, indent width remain global user preferences and are not overwritten when switching archives. |

### 5.2 Naming & Timestamp Convention
- **User-provided name:** Trimmed string (max 120 chars). Stored verbatim as `name`.
- **Blank / omitted name:** Auto-generated in local time using a clean, unambiguous format:
  - `Archive YYYY-MM-DD HH:mm` (e.g., `Archive 2026-12-02 18:08`)
  - If an archive with the exact same auto-generated name already exists within the same minute, append seconds: `Archive 2026-12-02 18:08:42` (or numeric suffix if still colliding).
- **Archive ID:** Unique immutable slug + timestamp/random suffix (e.g., `arc_20261202_180842_a1b2`) so renaming never breaks references or IndexedDB keys.

### 5.3 Clean Fresh Start Definition
After archiving completes, the workspace must be indistinguishable from a fresh session:
1. Both editor panels contain `""` (empty string).
2. `BranchManager` contains **only** `main-left` (name: `"Left"`, content: `""`) and `main-right` (name: `"Right"`, content: `""`).
3. `activeBranches` is `{ left: 'main-left', right: 'main-right' }`.
4. `activeArchiveId` is `null`.
5. `StorageManager.clearStorage()` is called so reloading the page stays empty (does **not** resurrect old data or load the first-visit demo template).
6. Comparison state (`_ignorePristine`, `lastRawCsv`, alignment/pager models, diff status badges, restore prompt) is fully reset.
7. Workspace-scoped comparison rules either stay as configured or reset cleanly (see §11 Open Decisions — recommended: keep global preferences and optionally keep or reset comparison rules consistently).

### 5.4 Empty Workspace Guard
- If both panels are blank (`docIsBlank`), no extra branches exist beyond `main-left`/`main-right`, and both main branches are empty, the **Archive** action should indicate `"Workspace is empty — nothing to archive"` and avoid creating useless empty archives.

### 5.5 Interaction with Existing Features
- **Reset dialog (`btn-reset-all`):** Existing reset options (panel content, branches, comparison rules, app settings) must **not** delete saved archives. Add an optional, **unchecked-by-default** checkbox (`Saved archives (N)`) in the Reset dialog only if the user explicitly wants to wipe all archives.
- **ZIP Snapshot Export / Import:** Unchanged. Importing a `.zip` snapshot loads into the active workspace (unlinking `activeArchiveId` or prompting if replacing a modified workspace). Users can also export any individual archive as a `.zip` snapshot from the Archives list.
- **URL Sharing (`?c=`):** Opening a shared URL loads into the active workspace; if the user already has non-empty unarchived work, existing restore/confirm behavior applies and saved archives remain untouched.
- **Page Reload / Session Restore:** `activeArchiveId` is stored in `SettingsManager`. Reloading the page restores the live session normally via `restoreLastSession()` and retains the active archive badge so subsequent switches continue to update the right archive.

---

## 6. Technical Architecture & Data Model

### 6.1 New Module: `v6/utils/utils_archive.js`
Follow the existing `v6/utils/` conventions:
- Loaded via `<script defer src="./utils/utils_archive.js"></script>` in `v6/index.html` (after `utils.js` and `utils_branch.js`).
- Exposes `window.ArchiveManager` (IIFE, zero external dependencies, no build step).

### 6.2 Storage Design (Split Metadata + Payload)
To keep listing, badge counts, and search instant (O(1) / <5 ms) even when archives contain tens of megabytes of JSON:

1. **Metadata Index (`localStorage`, key: `json_compair_archive_index`)**
   Stores a compact map `{ [archiveId]: ArchiveMeta }` containing **no document content**:
   ```javascript
   {
     id: "arc_20261202_180842_x9k2",
     name: "Sprint 14 API Migration",
     isAutoNamed: false,
     createdAt: 1796215122000,
     updatedAt: 1796215122000,
     leftBranchCount: 3,
     rightBranchCount: 3,
     activeLeftBranch: "api-v2",
     activeRightBranch: "api-v3",
     totalBytes: 428910,
     summary: "3L / 3R branches · 14 diffs" // optional short summary
   }
   ```
   - Fallback: If `localStorage` is unavailable or full, fall back to reading metadata from an `archive_meta` object store in IndexedDB.

2. **Full Payload Store (IndexedDB, DB: `json_compair_archives_db`, version `1`)**
   - Object store `archives` (keyPath: `id`):
     ```javascript
     {
       id: "arc_20261202_180842_x9k2",
       version: 1,
       meta: { /* ArchiveMeta */ },
       activeBranches: {
         left: "api-v2",
         right: "api-v3"
       },
       branches: {
         "main-left": { id, name, content, timestamp, metadata },
         "main-right": { id, name, content, timestamp, metadata },
         "api-v2": { ... },
         "api-v3": { ... }
       },
       rules: {
         ignorePatterns: [],
         ignoreScope: "both",
         ignoreStyled: true,
         numToleranceEnabled: false,
         numTolerance: 0.001,
         blockDiff: true,
         expandEmbedded: true
       }
     }
     ```
   - Keeping `archives` in a dedicated IndexedDB database (`json_compair_archives_db`) avoids schema version migrations on existing `json_compair_branches_db` and `json_compair_db`, keeping rollback and maintenance trivial.

### 6.3 `ArchiveManager` API Surface
```javascript
window.ArchiveManager = {
  init(),                                   // Reconcile index with IDB if needed
  listArchives(),                           // Sync from metadata index, sorted by updatedAt desc
  count(),                                  // Sync count from metadata index
  getArchiveMeta(id),                       // Sync metadata lookup
  getArchive(id),                           // Async full payload load from IDB
  createArchive({ name, branches, activeBranches, rules, summary }), // Async write IDB + index
  updateArchive(id, { name, branches, activeBranches, rules, summary }), // Async update existing
  renameArchive(id, newName),               // Async update name in IDB + index
  duplicateArchive(id),                     // Async clone payload under new ID
  deleteArchive(id),                        // Async delete from IDB + index
  clearAllArchives(),                       // Async wipe all archives (explicit reset only)
  getStorageUsage(),                        // Async total archived bytes + navigator.storage.estimate()
  buildDefaultName(date, existingNames)     // Pure helper: "Archive YYYY-MM-DD HH:mm"
};
```

### 6.4 Atomicity & Failure Safety
- **Write-before-clear invariant:** When archiving and clearing, the sequence MUST be:
  1. Cancel in-flight processing (`cancelAllProcessing()`).
  2. Snapshot live content via `getDocumentPair()` and merge into the exported branches map (so unsaved edits in active branches are preserved).
  3. Write the archive record to IndexedDB and await `tx.oncomplete`.
  4. Update the metadata index.
  5. **Only if step 3 succeeded**, reset `BranchManager.resetAll()`, clear editors, reset comparison state, and call `StorageManager.clearStorage()`.
- If step 3 fails (e.g., `QuotaExceededError` or private-browsing IDB restriction):
  - Show a clear error notice explaining why archiving failed and suggesting **Export ZIP** or deleting older large archives.
  - Leave the current workspace completely untouched.

---

## 7. Performance, Scale & Browser Storage Constraints

Aligned with the repository's standing **Perf & Scale** rule (100–200 MB per-side target):

1. **Zero full-doc reads on idle/list paths:** Listing archives, rendering the toolbar badge, and searching archives read **only** `json_compair_archive_index` (a few KB). Full payloads are never loaded into memory until an archive is explicitly opened, duplicated, or exported.
2. **Use `getDocumentPair()` / `getPaneDocument(side)`:** Capture the true full document (including windowed/paged `JSONAlign` documents) rather than calling `mergeView.a.state.doc.toString()`.
3. **Never write a whole large doc straight into CodeMirror on restore:** When switching to an archive whose active panel content exceeds normal thresholds, route restoration through the existing large-file posture (`applyProactivePosture`, `collapseUnchanged`, windowed/paged `JSONAlign` pipeline) and show progress feedback if > 5 MB.
4. **Release memory on archive/switch:** Explicitly null out `_ignorePristine`, `lastRawCsv`, and alignment/pager models during workspace reset/switch so multi-MB strings are eligible for garbage collection.
5. **Quota awareness:**
   - Display total archived size and per-archive size in the Archives dialog (plus browser quota usage via `navigator.storage.estimate()` when supported).
   - Warn the user gently if a single archive exceeds a practical threshold (e.g., > 50 MB) or browser storage is > 80% full, recommending **Export ZIP** for long-term storage of huge datasets.
6. **Multi-tab consistency:** Listen to `window.addEventListener('storage', ...)` for `json_compair_archive_index` changes so archive counts/lists stay in sync if the user has two tabs open.

---

## 8. UI / UX Design Requirements

Follow the app's existing calm, ambient, data-first design language:
- **Toolbar / Entry points:**
  - Compact **Archive** button (or split/paired control with **Archives** count badge) placed cleanly in the top bar near **More** / **Clear all**, or inside the **More** menu with a quiet active-archive pill when an archive is loaded.
  - Keep the top bar uncluttered: when 0 archives exist, show a single quiet **Archive** action; once ≥ 1 archive exists, surface the **Archives (N)** trigger clearly so switching is 1–2 clicks.
- **Active archive indicator:**
  - When working inside a loaded archive, display a subtle, clickable pill (e.g., `📦 Sprint 14 API`) that opens the Archive Switcher on click.
- **Archive Dialog (Save & Start Fresh):**
  - Lightweight modal/popover: single optional name input, live branch/size summary, **Archive & Start Fresh** primary button, **Cancel**.
  - Keyboard-friendly: Enter submits, Escape closes, focus trapped cleanly (matching `reset-modal`).
- **Archives Switcher Modal:**
  - Search input (shown when ≥ 5 archives).
  - Scrollable list of archives with name, relative + exact timestamp on hover, branch counts (`3L / 3R`), size, and hover/inline actions: **Switch**, **Rename**, **Export ZIP**, **Duplicate**, **Delete**.
  - Footer showing total storage used by archives (e.g., `4 archives · 3.8 MB stored locally`) and a quick **+ Archive current workspace** button.
- **No accidental data loss:**
  - Every destructive action (**Delete archive**, **Discard current & switch**) requires explicit confirmation.
  - Non-destructive actions (**Archive & Start Fresh**, **Switch when linked/empty**) require zero extra confirmation dialogs.

---

## 9. Implementation Phases

1. **Phase 1 — Storage & Core Utility (`v6/utils/utils_archive.js`)**
   - Implement `window.ArchiveManager` with IndexedDB (`json_compair_archives_db`) and `localStorage` metadata index (`json_compair_archive_index`).
   - Implement `buildDefaultName`, CRUD operations, quota helper, and index-reconciliation on `init()`.
   - Add unit tests in `tests/archive_manager.test.js` (Node test runner with mock IDB/localStorage, matching `tests/json_repair.test.js` and `tests/key_compare.test.js`).

2. **Phase 2 — Workspace Capture, Reset & Switch Integration (`v6/index.html`)**
   - Implement `captureCurrentWorkspace()` (flushing live `getDocumentPair()` into active branches + capturing `BranchManager.exportAll()` + active branch IDs + comparison rules).
   - Implement `archiveAndResetWorkspace(customName)` with strict write-before-clear ordering.
   - Implement `switchToArchive(archiveId, opts)` handling Empty, Linked, and Unarchived-dirty states safely, routing restored content through the standard diff/large-file pipeline.
   - Persist `activeArchiveId` in `SettingsManager` and hook into `btn-reset-all` (unchecked by default).

3. **Phase 3 — UI Components (`v6/index.html`, `v6/css/app.css`)**
   - Add toolbar triggers, active-archive pill, Archive creation popover/modal, and Archives Switcher modal (list, search, inline rename, export ZIP, duplicate, delete, storage footer).
   - Add keyboard navigation (Enter/Escape/Tab trap) and accessible ARIA labels.

4. **Phase 4 — Verification & Scale Testing**
   - Run automated unit tests (`node tests/archive_manager.test.js`) and existing test suites.
   - Browser verification: archive with custom name, archive with empty name (timestamp), multi-branch both-panel restore, switching `A → B → A` without duplicates, page reload persistence, `QuotaExceededError` handling, and large-dataset archive/switch benchmark (≥ 50–100 MB dataset or browser quota limit, recording before/after ms).

---

## 10. Acceptance Criteria

1. **Archive & Clean Start:** Clicking Archive saves both panels' live content (including unsaved edits) and all left/right branches to browser storage, then clears both panels and resets branches to empty `main-left` (`Left`) and `main-right` (`Right`).
2. **Optional Naming:** Providing a name saves the archive under that name; leaving it blank automatically names it with the local timestamp (`Archive YYYY-MM-DD HH:mm`).
3. **Persistence Across Reloads:** Reloading the browser after archiving keeps the workspace clean and retains all archives in the Archives list.
4. **Seamless Switching:** Users can store multiple archives and switch from Archive 1 → Archive 2 → Archive 3 → Archive 1 with all branches, tab order, panel contents, and active branches faithfully restored.
5. **No Silent Data Loss:** Switching away from a non-empty unarchived workspace prompts to archive (default) or discard; switching away from a linked archive auto-saves its latest state without creating duplicates.
6. **Crash / Quota Safety:** If IndexedDB write fails, the active workspace is **not** cleared and an actionable error is shown.
7. **Archive Management:** Users can rename, duplicate, export as `.zip`, and delete archives from the Archives manager.
8. **Scale & Responsiveness:** Listing and searching archives never loads full payloads into memory; archiving/switching cancels in-flight jobs and releases old comparison caches cleanly.
9. **Existing Features Unaffected:** Normal branching, cross-panel branch sync, ZIP snapshot import/export, URL sharing, and normal Reset continue working without regression.

---

## 11. Open Decisions (Confirm Before Implementation)

1. **Comparison rules on clean start:** When archiving and starting fresh, should workspace comparison rules (ignore keys, numeric tolerance, equivalent values) also reset to defaults, or stay as currently configured? *(Recommended: capture them inside the archive and keep global settings intact; reset workspace-specific ignore rules only if desired — confirm preference.)*
2. **Toolbar placement:** Should the **Archive** / **Archives (N)** trigger live directly on the top toolbar next to **Clear all**, or inside the **More** menu with a top-bar pill only when archives exist? *(Recommended: direct quiet button on the top bar once ≥ 1 archive exists, and always reachable in **More**.)*
3. **Linked vs. Immutable Snapshot model:** Confirm the recommended **Linked Workspace** model (switching away from an opened archive updates it in place so `A → B → A` never duplicates, with an explicit "Save as new archive" option) vs. strictly immutable snapshots.
