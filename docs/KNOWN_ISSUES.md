# Known issues

Problems found while working on large data (30–212 MB per side) that are not fixed yet.
Each one has a GitHub issue. Add new findings here **and** open an issue for them; remove an
entry when its fix lands.

Test data: `node tools/gen_dataset.js --format json --size 105MB --profile changed:5 --out .outputs/bench/p`.

| # | Issue | Impact | Why it is not fixed yet |
|---|---|---|---|
| [#35](https://github.com/dipenparmar12/json_compair/issues/35) | Typing in a 2 × 212 MB raw pair: 0.4–0.8 s per keystroke | Editing huge unaligned pairs is sluggish (was 2.3–2.5 s: the re-diff of the whole chunk now waits until typing stops) | `@codemirror/merge` rebuilds a line decoration and gutter marker for every line of a chunk, in both panels, on each doc change — and on each viewport change, which is part of the scroll cost too. A raw pair this size is one chunk of 763,437 lines: ~0.3 s per panel. Needs a library change (only the unified view can override chunk drawing) |
| [#36](https://github.com/dipenparmar12/json_compair/issues/36) | Keys dialog: worker re-parses on very large pairs | The worker parses both documents again instead of reusing `_alignHandle.roots` | Cloning the parsed roots into a worker costs about as much as parsing; the other two items were fixed (6fcf87b and the sliced search) |
| [#37](https://github.com/dipenparmar12/json_compair/issues/37) | `@codemirror/merge` held at 6.12.3 | No upstream fixes from 6.13+ | 6.13 breaks panels that scroll separately (scroll lock off) |
| [#39](https://github.com/dipenparmar12/json_compair/issues/39) | Word wrap off for panels over 32 MB | Long lines in huge panels are not wrapped | Wrapped panels that tall keep re-measuring on scroll: 2 × 105 MB, 10 jumps 7.3–11.6 s without the limit vs 0.8–1.7 s with it (view 6.44.2) |

## Also tracked elsewhere

- CLAUDE.md → Ingest, Repair & Linting §11 (repair on paste stays on the main thread; whitespace rule needs Block Diff).
- CLAUDE.md → Known Limitations.
