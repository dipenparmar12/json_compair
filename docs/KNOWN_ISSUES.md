# Known issues

Problems found while working on large data (30–212 MB per side) that are not fixed yet.
Each one has a GitHub issue. Add new findings here **and** open an issue for them; remove an
entry when its fix lands.

Test data: `node tools/gen_dataset.js --format json --size 105MB --profile changed:5 --out .outputs/bench/p`.

| # | Issue | Impact | Why it is not fixed yet |
|---|---|---|---|
| [#34](https://github.com/dipenparmar12/json_compair/issues/34) | Panels end up different heights after a large paste | Same text 7.0 M px tall on one side, 4.3 M px on the other (2 × 105 MB); scroll sync drifts | `guardSpacers` (64463e3) skips MergeView's spacer pass above 6,000,000 px, so the spacer from before the paste stays. Removing the guard makes every scroll of a raw pair walk every change block, even on view 6.44.2 |
| [#35](https://github.com/dipenparmar12/json_compair/issues/35) | Typing in a 2 × 212 MB raw pair: ~1 s per keystroke | Editing huge unaligned pairs is sluggish | CM6 `findDiff` (halfMatch / indexOf) re-runs per keystroke; capping it loses precise chunks for near-identical files |
| [#36](https://github.com/dipenparmar12/json_compair/issues/36) | Keys dialog leftovers on very large pairs | ~50 ms `doc.toString()` in `getDocumentPair()`; per-record search filters up to 2 M rows synchronously; worker re-parses instead of reusing `_alignHandle.roots` | Each is small next to the 6.4 s → 0.1 s fix in 2ed0bff |
| [#37](https://github.com/dipenparmar12/json_compair/issues/37) | `@codemirror/merge` held at 6.12.3 | No upstream fixes from 6.13+ | 6.13 breaks panels that scroll separately (scroll lock off) |
| [#38](https://github.com/dipenparmar12/json_compair/issues/38) | Format / Minify / Sort keys stop at 32 MB, no Cancel | Larger JSON cannot be reformatted in the app | One blocking parse + stringify: 105 MB 5.7 s / 1.5 GB heap, 212 MB 12.7 s / 3.1 GB. Needs a worker with progress and Cancel |
| [#39](https://github.com/dipenparmar12/json_compair/issues/39) | Word wrap off for panels over 32 MB | Long lines in huge panels are not wrapped | Wrapped panels that tall keep re-measuring on scroll: 2 × 105 MB, 10 jumps 7.3–11.6 s without the limit vs 0.8–1.7 s with it (view 6.44.2) |
| [#40](https://github.com/dipenparmar12/json_compair/issues/40) | Preview: pinned parent rows cannot expand / collapse | Caret on a pinned row does nothing; clicking lands the row under its own pinned parents, so the user scrolls up to find it | UX gap in `c056abe`; PRD `docs/PRD/2026-12-05_PREVIEW_PINNED_ROW_TOGGLE.md` |

## Also tracked elsewhere

- CLAUDE.md → Ingest, Repair & Linting §11 (repair off the main thread, `ignoreWhitespace` setting).
- CLAUDE.md → Known Limitations.
