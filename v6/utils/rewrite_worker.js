/**
 * rewrite_worker.js — Format, Minify and Sort keys for one large panel, off
 * the main thread (#38).
 *
 * On the main thread these were one blocking parse + stringify: 105 MB took
 * 5.7 s and 212 MB 12.7 s, with no way to stop it, so they refused above
 * 32 MB. Here the same functions run in a worker that the page terminates on
 * Cancel. Valid JSON only: repair stays on the main thread (and its 32 MB
 * limit), so invalid input comes back as an error.
 *
 * Protocol (main → worker):
 *   { type: 'part', text }                          appended in order
 *   { type: 'run', op: 'format'|'minify'|'sort', indent, format }
 * Worker → main:
 *   { type: 'phase', key }                          parse | write
 *   { type: 'error', message }                      not valid JSON
 *   { type: 'done', text }
 */
/* global importScripts */
self.window = self;
importScripts('./json_align.js', './utils.js');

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
