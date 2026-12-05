/**
 * key_compare_worker.js — the Keys table, computed off the main thread.
 *
 * Two 200 MB documents cost seconds to JSON.parse alone, and a parse cannot
 * be split into slices, so on the main thread opening Keys was one 6.4 s
 * blocked task. Here the parse, the walk (KeyCompare.compare), the per-key
 * aggregate and the filter counts all run in a worker; the rows come back in
 * small batches so no single message is expensive to receive.
 *
 * Started per run and terminated when done or cancelled (a synchronous parse
 * cannot be interrupted by a message), which also frees both parsed documents.
 *
 * Protocol (main → worker):
 *   { type: 'part', side: 'left'|'right', text }   appended in order
 *   { type: 'run', rules: { patterns, scope, numTol, equiv, expand, maxRows }, batch }
 * Worker → main:
 *   { type: 'phase', key }                          parse | compare | columns
 *   { type: 'progress', done, total }
 *   { type: 'error', side, message }                a side is not valid JSON
 *   { type: 'meta', totals, rootArray, truncated, records, cols, counts, rowCount }
 *   { type: 'rows', rows }                          rowCount rows, in order
 *   { type: 'done' }
 */
/* global importScripts */
self.window = self;
importScripts('./json_align.js', './diff_ignore.js', './value_equiv.js',
  './vendor/jsonrepair.umd.js', './json_repair.js', './key_compare.js');

var parts = { left: [], right: [] };

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === 'part') { parts[m.side].push(m.text); return; }
  if (m.type === 'run') run(m.rules || {}, m.batch || 20000);
};

function post(m) { self.postMessage(m); }

function parseSide(side) {
  var text = parts[side].join('');
  parts[side] = null;
  try { return { value: JSON.parse(text) }; }
  catch (err) { return { error: String(err && err.message || err) }; }
}

function run(rules, batch) {
  post({ type: 'phase', key: 'parse' });
  var l = parseSide('left');
  if (l.error) { post({ type: 'error', side: 'left', message: l.error }); return; }
  var r = parseSide('right');
  if (r.error) { post({ type: 'error', side: 'right', message: r.error }); return; }
  var L = l.value, R = r.value;
  // Same rule as the panes, so a key inside JSON stored as text is a row.
  if (rules.expand) {
    L = self.JSONAlign.expandEmbedded(L).value;
    R = self.JSONAlign.expandEmbedded(R).value;
  }

  var ignore = null;
  if (rules.patterns && rules.patterns.length) {
    var DI = self.DiffIgnore;
    ignore = DI.makePredicate(DI.makeMatcher(DI.parsePatterns(rules.patterns)), rules.scope);
  }
  var KC = self.KeyCompare;
  post({ type: 'phase', key: 'compare' });
  var res = KC.compare(L, R, {
    ignore: ignore, numTol: rules.numTol,
    equiv: rules.equiv ? self.ValueEquiv.make(rules.equiv) : null,
    matchArray: self.JSONAlign.matchArray, maxRows: rules.maxRows,
    onProgress: function (done, total) { post({ type: 'progress', done: done, total: total }); }
  });
  var records = res.rootArray ? { left: L.length, right: R.length } : null;
  L = R = l = r = null;

  post({ type: 'phase', key: 'columns' });
  var cols = KC.columns(res);
  var rows = res.rows;
  post({
    type: 'meta', totals: res.totals, rootArray: res.rootArray, truncated: res.truncated,
    records: records, cols: cols,
    counts: { columns: KC.counts(cols, true), rows: KC.counts(rows, false) },
    rowCount: rows.length
  });
  for (var i = 0; i < rows.length; i += batch) post({ type: 'rows', rows: rows.slice(i, i + batch) });
  post({ type: 'done' });
}
