/**
 * rewrite_worker.js — Format, Minify, Sort keys and Fix JSON for one large
 * panel, off the main thread (#38, #19).
 *
 * On the main thread these were one blocking parse + stringify: 105 MB took
 * 5.7 s and 212 MB 12.7 s, with no way to stop it, so they refused above
 * 32 MB. Here the same functions run in a worker that the page terminates on
 * Cancel. Format / Minify / Sort take valid JSON only (invalid input comes
 * back as an error); 'repair' runs JSONRepairKit.repair, with its 32 MB limit.
 *
 * Protocol (main → worker):
 *   { type: 'part', text }                          appended in order
 *   { type: 'run', op: 'format'|'minify'|'sort'|'repair', indent, format }
 * Worker → main:
 *   { type: 'phase', key }                          parse | write
 *   { type: 'error', message }                      not valid JSON
 *   { type: 'done', text }                          format | minify | sort
 *   { type: 'done', result }                        repair: JSONRepairKit.repair()
 *                                                   without .value (cloning it back
 *                                                   would cost what parsing does)
 */
/* global importScripts */
self.window = self;
importScripts('./json_align.js', './utils.js', './vendor/jsonrepair.umd.js', './json_repair.js');

var parts = [];

self.onmessage = function (e) {
  var m = e.data;
  if (m.type === 'part') { parts.push(m.text); return; }
  if (m.type === 'run') run(m);
};

function run(m) {
  self.postMessage({ type: 'phase', key: 'parse' });
  var text = parts.join('');
  parts = null;
  if (m.op === 'repair') {
    var res = self.JSONRepairKit.repair(text);
    res.value = undefined;
    self.postMessage({ type: 'done', result: res });
    return;
  }
  var value;
  try { value = JSON.parse(text); }
  catch (err) { self.postMessage({ type: 'error', message: String(err && err.message || err) }); return; }
  text = null;

  self.postMessage({ type: 'phase', key: 'write' });
  var out;
  if (m.op === 'minify') {
    out = JSON.stringify(value);
  } else {
    if (m.op === 'sort') value = self.sortJSONKeys(value);
    self.JSONAlign.setIndent(m.indent);
    self.JSONAlign.setFormat(m.format || {});
    out = self.JSONAlign.stringify(value);
  }
  self.postMessage({ type: 'done', text: out });
}
