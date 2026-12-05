# PRD — Preview: expand / collapse from a pinned parent row

- **Document ID:** `2026-12-05_PREVIEW_PINNED_ROW_TOGGLE`
- **Status:** Done — caret toggles the node; caret and text both land the row at `(i − k) × ROW_H`
- **Area:** v6 Preview | Response (Diff Engine §17), `v6/utils/json_preview.js` — `stickyFor`, `paintSticky`, the `P.sticky` click handler
- **Related:** `c056abe` feat(v6): pin the parent rows of the top row in Preview

## 1. Problem

With *Pin parent rows* on (`previewSticky`), scrolling deep inside nested JSON pins up to five parent rows
(`data › 3 › user › address …`) at the top of each panel. They show a caret, but they are not a control:

1. **The caret does nothing.** Any click on a pinned row — caret included — runs one handler: scroll that
   row to the top and select it. The user cannot collapse the object they are reading from where its name is
   shown.
2. **The landing row is hidden.** The handler sets `scrollTop = index × ROW_H`, so the clicked row becomes
   the first row of the scroller. `stickyFor` then pins that row's own parents over it, and the row itself sits
   under the pinned header. The user has to scroll up a little to see the row they just clicked.
3. **So collapsing a long object takes four steps:** click the pinned row → scroll up a few rows → find the
   real row → click its caret. Expanding back is the same. In a deep document (records of records) this is the
   most frequent action and the slowest one.

Users expect what VS Code sticky scroll and Chrome DevTools give: the pinned row behaves like the row it
stands for.

## 2. Goals

- G1 Clicking the **caret** of a pinned row collapses (or expands) that node in one click.
- G2 After any pinned-row action the target row is **visible**, directly under the rows still pinned above it,
  never under the header.
- G3 Clicking the **row text** keeps today's behaviour (go to the row, select it), minus the hidden-row bug.
- G4 Linked panels stay in step: one toggle, same rows in both panels (`previewLinkTree`).

Non-goals: changing what gets pinned (`stickyFor` rule, `STICKY_MAX`), the editor's sticky change-block header
(`stickyBlockPlugin`, Diff Engine §13), or any document / branch / align state. Preview still writes nothing.

## 3. Behaviour

| Action on a pinned row | Result |
|---|---|
| Click caret (open node) | Collapse the node. Scroll so the node's row is at the position its pinned row occupied (depth `k` → `scrollTop = (i − k) × ROW_H`), so it does not jump. The rows below now continue after the collapsed node. Select it. |
| Click caret (collapsed — only reachable after a toggle while pinned) | Expand it; same anchoring. |
| Click row text | Scroll to the row with the same anchoring (`(i − k) × ROW_H`) so it shows under its pinned parents; select it. |
| Alt+click caret | Collapse children / expand recursively, as on a normal row, honouring the 100,000-row cap and its notice. |
| Right-click | The Preview context menu for that node (Copy, Expand recursively, Collapse children, Show in Response). |
| Keyboard | Pinned rows are not focus targets (they carry no id/role); after any action focus goes to the scroller with the node selected, so ← / → / Enter act on it. |

Anchoring rule (fixes G2 for both actions): land the row at depth `k` of the chain, i.e. `k` rows below the
scroller top, so the `k` parents above it stay pinned and the row itself is the first visible row. Clamp at 0.

Linked mode: toggle through the shared model (same call the tree row uses), then repaint both panels at the
same `scrollTop`. Unlinked: only that panel.

## 4. Implementation notes (minimal)

- In the `P.sticky` click handler, detect the caret (`e.target.closest` on the caret element `rowHTML` already
  renders) and call the existing toggle used by tree rows; no new expansion logic.
- Pass the chain depth: `paintSticky` already knows `k` per row; render it as `data-k` on pinned rows.
- Replace `scrollTop = i × ROW_H` with `max(0, (i − k) × ROW_H)` for both branches.
- Context menu: route `contextmenu` on `P.sticky` through `onContextMenu` with the node.
- Cost: one toggle + one repaint, as today. Nothing scales with input beyond the existing toggle.

## 5. Acceptance

1. `data[3].user.address.city` at the top, Expand all: click the caret of pinned `user` → `user` collapses,
   its row shows right under pinned `data › 3`, both panels identical (linked).
2. Click the text of pinned `address` → `address` is the first visible row under `data › 3 › user`; no
   scrolling up needed.
3. Click the caret again on that row → expands; scroll position unchanged.
4. Unlinked panels: toggling in the left panel leaves the right untouched.
5. Changes only, search Filter and Level controls keep working after a pinned toggle (Level reads back from
   rows, `openLevel`).
6. Large data: 2 × 30 MB (66,682 records), toggle a pinned record — no task over 50 ms.
7. New checks in `tests/json_preview.test.js` for the anchoring index; all 12 suites pass.

## 6. Tracking

GitHub issue: [#40](https://github.com/dipenparmar12/json_compair/issues/40)
