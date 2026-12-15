/**
 * json_preview.js — the Preview half of Preview | Response (window.JSONPreview).
 *
 * A read-only JSON tree in the style of the browser DevTools' network Preview,
 * extended for two documents. Spec and research: docs/PRD/
 * 2026-12-02_DEVTOOLS_JSON_PREVIEW_MODE.md. The rules below are the browsers',
 * re-implemented (no code taken), with the constants they use:
 *
 *   summaries     Chrome LocalJSONObject.description: items appended while the
 *                 text stays <= 100 chars; the first that does not fit ends it
 *                 with ",…" — hence "{,…}". Keys quoted only when empty, edged
 *                 with whitespace or holding a newline; newlines show as "↵".
 *   buckets       Chrome ARRAY_BUCKET_THRESHOLD = 100 (Firefox uses the same):
 *                 more than 100 children → ranges of 100^(ceil(log100 n) − 1).
 *   auto-expand   Chrome JSONView: root open, single-child wrappers unwrapped,
 *                 a level opens only if all of it fits a 30-row budget, depth 4.
 *   expand all    Firefox EXPAND_ALL_MAX_NODES = 100,000, never half a level.
 *   keyboard      Chrome TreeOutline: ↑ ↓ ← → Home End Enter Space, Alt for
 *                 recursive.
 *
 * Two documents: the model is a tree of PAIRS. Object keys pair by name and
 * arrays by KeyCompare.pairChildren (JSONAlign.matchArray, the pairing the
 * editors and the Keys table use), so the three views agree. Linked, both
 * panels show the same rows — a node only one side has is a blank row on the
 * other — and share one expansion, selection and scroll. Unlinked, each panel
 * shows only its own side with its own expansion.
 *
 * Everything is lazy: children are built when a node opens, a node's status
 * (equal / changed / only-left / only-right / ignored) when it is drawn, a
 * summary once per node. Rows are virtualised: the DOM holds the viewport plus
 * OVERSCAN rows whatever is open.
 *
 * Exposed as window.JSONPreview:
 *   summary(value) · keyLabel(name) · bucketSize(n) · token(value, max)
 *   createModel(left, right, opts)       left/right: {value} | null
 *   kids(m, n) · status(m, n) · visibleRows(m, view) · autoExpand(m, open, side)
 *   expandAll(m, n, open, side, filter) · pathOf(n, side) · nextChange(m, from, dir)
 *   walk(m, fn) · valueOf(n, side) · createController(hooks)   (DOM)
 *   S (status codes) · LIMITS
 */
(function () {
  'use strict';

  var PREVIEW_CHARS = 100;            // Chrome: #concatenate previewChars
  var BUCKET = 100;                   // Chrome / Firefox bucket threshold
  var AUTO_ROWS = 30, AUTO_DEPTH = 4; // Chrome: JSONView auto-expand budget
  var EXPAND_ALL_MAX_ROWS = 100000;   // Firefox: EXPAND_ALL_MAX_NODES
  var TITLE_MAX = 10000;              // Chrome: maxRenderableStringLength
  var VALUE_MAX = 1000;               // chars put in a row (CSS ellipsis shows less)
  var ROW_H = 18, INDENT = 14, OVERSCAN = 20;
  var DEFAULT_LEVEL = 6;              // default auto-expand depth on paste/load (no upper limit on manual expand)
  var STICKY_MAX = 5;                 // VS Code: editor.stickyScroll.maxLineCount

  function rowHeightFor(fontSize) {
    var fs = Math.max(11, Math.min(24, Number(fontSize) || 12));
    return Math.round(fs * 1.5);
  }
  function resolveDefaultLevel(v) {
    if (v === 'all' || v === Infinity) return Infinity;
    if (v == null || v === '') return DEFAULT_LEVEL;
    var n = Number(v);
    return isNaN(n) ? DEFAULT_LEVEL : Math.max(1, Math.round(n));
  }

  // Where row i lands when its pinned copy at depth k is clicked: k rows below
  // the top, so the k parents pinned above it stay pinned and it stays visible.
  function pinnedScrollTop(i, k, rowH) { return Math.max(0, (i - k) * (rowH || ROW_H)); }

  var S = { NONE: 0, EQUAL: 1, CHANGED: 2, LEFT: 3, RIGHT: 4, IGNORED: 5 };
  var SEP = '\u0000';

  var hasOwn = function (o, k) { return Object.prototype.hasOwnProperty.call(o, k); };
  var isObj = function (v) { return v !== null && typeof v === 'object'; };

  /* ==================================================================
     Text
     ================================================================== */

  var ODD_KEY = /^\s|\s$|^$|\n/;
  function keyLabel(name) {
    return ODD_KEY.test(name) ? '"' + name.replace(/\n/g, '↵') + '"' : name;
  }

  // Chrome computes a summary from the bottom of the first-item chain up, so a
  // very deep document recursed all the way down. Past this depth an item
  // simply counts as "does not fit" (identical output for any sane document).
  var SUMMARY_MAX_DEPTH = 100;

  // One item as it appears inside a summary, or null when it is longer than
  // `room` (the caller only needs to know it does not fit — this is what keeps
  // a summary of a 10 MB string cheap).
  function fmt(v, room, depth) {
    if (typeof v === 'string') {
      if (v.length + 2 > room) return null;
      return '"' + v.replace(/\n/g, '↵') + '"';
    }
    if (!isObj(v)) {
      var s = String(v);
      return s.length > room ? null : s;
    }
    return depth > SUMMARY_MAX_DEPTH ? null : describe(v, room, depth);
  }

  // Chrome's description of an object or array, or null if longer than room.
  function describe(v, room, depth) {
    var arr = Array.isArray(v), buf = arr ? '[' : '{', n = 0, cut = false;
    depth = depth || 0;
    var step = function (name, val) {
      if (buf.length + 1 > room) { cut = true; return false; }   // cannot fit whatever follows
      var head = arr ? '' : keyLabel(name) + ': ';
      var inner = fmt(val, PREVIEW_CHARS - buf.length - head.length, depth + 1);
      if (inner === null) { buf += ',…'; return false; }
      if (n++) buf += ', ';
      buf += head + inner;
      return true;
    };
    if (arr) {
      for (var i = 0; i < v.length; i++) if (!step(null, v[i])) break;
    } else {
      for (var k in v) if (hasOwn(v, k) && !step(k, v[k])) break;
    }
    if (cut) return null;
    buf += arr ? ']' : '}';
    return buf.length > room ? null : buf;
  }

  function summary(v) {
    return isObj(v) ? describe(v, Infinity, 0) : fmt(v, Infinity, 0);
  }

  // A primitive as a row shows it: strings quoted, newlines as ↵, capped.
  function token(v, max) {
    if (typeof v === 'string') {
      var s = v.length > max ? v.slice(0, max) : v;
      return '"' + s.replace(/\n/g, '↵') + (v.length > max ? '…' : '"');
    }
    return String(v);
  }

  // Chrome's size, as integers (Math.log ratios are not exact at powers of 100).
  function bucketSize(count) {
    if (count <= BUCKET) return count;
    var size = 1;
    while (size * BUCKET < count) size *= BUCKET;
    return size;
  }

  /* ==================================================================
     Model: a tree of pairs
     ================================================================== */

  function Node(parent, kind, seg) {
    this.parent = parent;
    this.kind = kind;                    // root | prop | item | bucket
    this.depth = parent ? parent.depth + 1 : 0;
    this.id = parent ? parent.id + SEP + seg : '';
    this.ix = 0;                         // index among the parent's children
    this.hasL = false; this.hasR = false;
    this.l = undefined; this.r = undefined;
    this.key = null;                     // prop
    this.li = null; this.ri = null;      // item: index on each side
    this.arr = null; this.p = -1;        // item / bucket: owning array node, pair index
    this.from = 0; this.to = -1;         // bucket: pair range
    this.st = undefined;                 // status, once known
    this.kidsList = null;
  }

  /**
   * @param {{value:*}|null} left   null: that side is absent (nothing to compare)
   * @param {{value:*}|null} right
   * @param {object} [opts]
   *   rules       KeyCompare options: ignore, numTol, equiv, matchArray
   *   collection  { path: null|string, items } — a JSONAlign model whose record
   *               pairing and statuses are reused for that array (O(1) each)
   *   keyCompare  KeyCompare implementation (tests)
   */
  function createModel(left, right, opts) {
    opts = opts || {};
    var root = new Node(null, 'root', '');
    root.hasL = !!left; root.hasR = !!right;
    if (left) root.l = left.value;
    if (right) root.r = right.value;
    return {
      root: root,
      compare: !!(left && right),
      rules: opts.rules || {},
      coll: opts.collection || null,
      KC: opts.keyCompare || (typeof window !== 'undefined' ? window.KeyCompare : null)
    };
  }

  // The array of [li, ri] pairs behind an array node (or its one-sided form).
  function pairAt(a, p) {
    if (a.pairs) return a.pairs[p];
    return a.aside === 'l' ? [p, null] : [null, p];
  }

  function isCollection(m, n) {
    if (!m.coll || !m.compare) return false;
    if (m.coll.path === null) return n.kind === 'root';
    return n.kind === 'prop' && n.parent && n.parent.kind === 'root' && n.key === m.coll.path;
  }

  var MODEL_STATUS = { same: S.EQUAL, changed: S.CHANGED, removed: S.LEFT, added: S.RIGHT };

  // Pairs (and their statuses) for two arrays. The record collection reuses the
  // JSONAlign model, which already paired and diffed every record.
  function setupArray(m, n, L, R) {
    n.lv = L; n.rv = R;
    if (isCollection(m, n) && m.coll.items.length) {
      var items = m.coll.items, pairs = new Array(items.length);
      n.pst = new Int8Array(items.length);
      for (var q = 0; q < items.length; q++) {
        var it = items[q];
        pairs[q] = [it.a, it.b];
        // 'moved' renders as a removal plus an addition, as in the editors.
        n.pst[q] = MODEL_STATUS[it.status] || (it.a !== null && it.a !== undefined ? S.LEFT : S.RIGHT);
      }
      n.pairs = pairs;
    } else {
      n.pairs = m.KC.pairChildren(L, R, m.rules);
      n.pst = new Int8Array(n.pairs.length);
    }
    n.alen = n.pairs.length;
  }

  function addItem(m, n, a, p, out) {
    var pr = pairAt(a, p), li = pr[0], ri = pr[1];
    var c = new Node(n, 'item', 'i' + (li === null ? '' : li) + ':' + (ri === null ? '' : ri));
    c.arr = a; c.p = p; c.li = li; c.ri = ri;
    c.hasL = li !== null && li !== undefined;
    c.hasR = ri !== null && ri !== undefined;
    if (c.hasL) c.l = a.lv[li];
    if (c.hasR) c.r = a.rv[ri];
    c.ix = out.length;
    out.push(c);
  }

  // Children for pair range [from, to] of array node `a`, bucketed.
  function rangeKids(m, n, a, from, to, out) {
    var count = to - from + 1, size = bucketSize(count);
    if (size >= count) {
      for (var p = from; p <= to; p++) addItem(m, n, a, p, out);
      return;
    }
    for (var s = from; s <= to; s += size) {
      var b = new Node(n, 'bucket', 'b' + s);
      b.arr = a; b.from = s; b.to = Math.min(s + size - 1, to);
      bucketSides(b);
      b.ix = out.length;
      out.push(b);
    }
  }

  // First and last index on each side within a bucket (labels, side filter).
  function bucketSides(b) {
    var a = b.arr, p, pr;
    b.lo = [null, null]; b.hi = [null, null];
    for (var side = 0; side < 2; side++) {
      for (p = b.from; p <= b.to; p++) { pr = pairAt(a, p); if (pr[side] !== null) { b.lo[side] = pr[side]; break; } }
      for (p = b.to; p >= b.from; p--) { pr = pairAt(a, p); if (pr[side] !== null) { b.hi[side] = pr[side]; break; } }
    }
    b.hasL = b.lo[0] !== null;
    b.hasR = b.lo[1] !== null;
  }

  function addProps(m, n, x, y, entries, out) {
    for (var i = 0; i < entries.length; i++) {
      var e = entries[i];
      var c = new Node(n, 'prop', 'k' + e.key);
      c.key = e.key;
      c.hasL = e.inX; c.hasR = e.inY;
      if (e.inX) c.l = x[e.key];
      if (e.inY) c.r = y[e.key];
      if (e.ignored) c.st = S.IGNORED;
      c.ix = out.length;
      out.push(c);
    }
  }

  // Children of a value only one side has (or a side whose kind differs).
  function sideKids(m, n, v, side, out) {
    var one = m.compare ? (side === 'l' ? S.LEFT : S.RIGHT) : S.NONE;
    if (Array.isArray(v)) {
      var a = n;
      a.aside = side; a.pairs = null; a.alen = v.length;
      if (side === 'l') a.lv = v; else a.rv = v;
      var start = out.length;
      rangeKids(m, n, a, 0, v.length - 1, out);
      for (var i = start; i < out.length; i++) markOne(out[i], one);
      return;
    }
    var keys = Object.keys(v);
    for (var j = 0; j < keys.length; j++) {
      var c = new Node(n, 'prop', 'k' + keys[j]);
      c.key = keys[j];
      if (side === 'l') { c.hasL = true; c.l = v[keys[j]]; } else { c.hasR = true; c.r = v[keys[j]]; }
      c.st = one;
      c.ix = out.length;
      out.push(c);
    }
  }
  function markOne(c, st) { c.st = st; }

  function kids(m, n) {
    if (n.kidsList) return n.kidsList;
    var out = [];
    if (n.kind === 'bucket') {
      rangeKids(m, n, n.arr, n.from, n.to, out);
      if (!n.arr.pairs) {
        var one = m.compare ? (n.arr.aside === 'l' ? S.LEFT : S.RIGHT) : S.NONE;
        for (var b = 0; b < out.length; b++) out[b].st = one;
      }
    } else {
      var L = n.hasL ? n.l : undefined, R = n.hasR ? n.r : undefined;
      var cl = n.hasL && isObj(L), cr = n.hasR && isObj(R);
      if (cl && cr && Array.isArray(L) === Array.isArray(R)) {
        if (Array.isArray(L)) {
          setupArray(m, n, L, R);
          rangeKids(m, n, n, 0, n.alen - 1, out);
        } else {
          addProps(m, n, L, R, m.KC.pairChildren(L, R, m.rules), out);
        }
      } else {
        if (cl) sideKids(m, n, L, 'l', out);
        if (cr) sideKids(m, n, R, 'r', out);
      }
    }
    n.kidsList = out;
    return out;
  }

  function pairStatus(m, a, p) {
    if (!a.pairs) return m.compare ? (a.aside === 'l' ? S.LEFT : S.RIGHT) : S.NONE;
    var s = a.pst[p];
    if (s) return s;
    var pr = a.pairs[p];
    if (pr[0] === null) s = S.RIGHT;
    else if (pr[1] === null) s = S.LEFT;
    else s = m.KC.differs(a.lv[pr[0]], a.rv[pr[1]], m.rules) ? S.CHANGED : S.EQUAL;
    a.pst[p] = s;
    return s;
  }

  function status(m, n) {
    if (n.st !== undefined) return n.st;
    var s;
    if (!m.compare) s = S.NONE;
    else if (n.kind === 'item') s = pairStatus(m, n.arr, n.p);
    else if (n.kind === 'bucket') {
      s = S.EQUAL;
      for (var p = n.from; p <= n.to; p++) {
        var ps = pairStatus(m, n.arr, p);
        if (ps !== S.EQUAL) { s = (ps === S.LEFT || ps === S.RIGHT) && !n.arr.pairs ? ps : S.CHANGED; break; }
      }
    } else if (n.hasL && n.hasR) s = m.KC.differs(n.l, n.r, m.rules) ? S.CHANGED : S.EQUAL;
    else s = n.hasL ? S.LEFT : S.RIGHT;
    n.st = s;
    return s;
  }

  function valueOf(n, side) {
    if (side === 'l') return n.hasL ? n.l : undefined;
    return n.hasR ? n.r : undefined;
  }

  // Does this side of the node have children to show?
  function openableOn(n, side) {
    if (n.kind === 'bucket') return side === 'l' ? n.hasL : n.hasR;
    var v = side === 'l' ? (n.hasL ? n.l : null) : (n.hasR ? n.r : null);
    if (!isObj(v)) return false;
    if (Array.isArray(v)) return v.length > 0;
    for (var k in v) if (hasOwn(v, k)) return true;
    return false;
  }
  // side null = linked: either side.
  function openable(n, side) {
    return side ? openableOn(n, side) : (openableOn(n, 'l') || openableOn(n, 'r'));
  }

  function shownOn(n, side) { return !side || (side === 'l' ? n.hasL : n.hasR); }

  function hidden(m, n, view) {
    if (!shownOn(n, view.side)) return true;
    if (view.keep && n.kind !== 'root' && !view.keep(n)) return true;
    if (view.changesOnly && n.kind !== 'root') {
      var s = status(m, n);
      if (s === S.EQUAL || s === S.IGNORED) return true;
    }
    return false;
  }

  /**
   * The rows on screen, depth first.
   * @param {{side:'l'|'r'|null, open:Set, changesOnly:boolean}} view
   */
  function visibleRows(m, view) {
    var rows = [], stack = [m.root];
    while (stack.length) {
      var n = stack.pop();
      if (hidden(m, n, view)) continue;
      rows.push(n);
      if (view.open.has(n.id) && openable(n, view.side)) {
        var k = kids(m, n);
        for (var i = k.length - 1; i >= 0; i--) stack.push(k[i]);
      }
    }
    return rows;
  }

  // Rows `count` array items make: themselves, or their buckets past 100.
  function slots(count) { return count <= BUCKET ? count : Math.ceil(count / bucketSize(count)); }

  // Rows a node adds when opened, without building its children.
  function rowCount(n) {
    if (n.kind === 'bucket') return slots(n.to - n.from + 1);
    var c = 0;
    [n.hasL ? n.l : null, n.hasR ? n.r : null].forEach(function (v) {
      if (isObj(v)) c = Math.max(c, Array.isArray(v) ? slots(v.length) : Object.keys(v).length);
    });
    return c;
  }

  /** Chrome's initial expansion, into `open`. */
  function autoExpand(m, open, side) {
    var root = m.root;
    if (!openable(root, side)) return;
    open.add(root.id);
    var vis = rowCount(root);
    var frontier = kids(m, root).filter(function (c) { return shownOn(c, side) && openable(c, side); });
    for (var depth = 1; depth < AUTO_DEPTH && frontier.length; depth++) {
      var next = [], i;
      if (frontier.length === 1 && vis <= AUTO_ROWS) {
        var only = frontier[0], add = rowCount(only);
        if (add > 1 && vis + add > AUTO_ROWS) break;
        open.add(only.id);
        vis += add;
        frontier = kids(m, only).filter(function (c) { return shownOn(c, side) && openable(c, side); });
        continue;
      }
      var added = 0;
      for (i = 0; i < frontier.length && vis + added <= AUTO_ROWS; i++) added += rowCount(frontier[i]);
      if (vis + added > AUTO_ROWS) break;
      for (i = 0; i < frontier.length; i++) {
        open.add(frontier[i].id);
        var k = kids(m, frontier[i]);
        for (var j = 0; j < k.length; j++) if (shownOn(k[j], side) && openable(k[j], side)) next.push(k[j]);
      }
      vis += added;
      frontier = next;
    }
  }

  /**
   * Open `node` and everything below it, stopping before the rows added would
   * pass `cap` (whole levels only, as Firefox does). `filter(n)` false skips a
   * subtree (Changes only: no point opening what is equal).
   * @returns {{rows:number, capped:boolean}}
   */
  function expandAll(m, node, open, side, filter, cap) {
    cap = cap || EXPAND_ALL_MAX_ROWS;
    var rows = 0, capped = false, stack = [node];
    while (stack.length) {
      var n = stack.pop();
      if (!openable(n, side) || (filter && n !== node && !filter(n))) continue;
      var k = kids(m, n);
      if (rows + k.length > cap) { capped = true; continue; }
      open.add(n.id);
      rows += k.length;
      for (var i = k.length - 1; i >= 0; i--) if (shownOn(k[i], side)) stack.push(k[i]);
    }
    return { rows: rows, capped: capped };
  }

  // A node's level: how many JSON levels down it is. Buckets are not a level —
  // they belong to the array that has them (root 0, its keys 1, …).
  function levelOf(n) {
    if (n.level === undefined) n.level = !n.parent ? 0 : levelOf(n.parent) + (n.parent.kind === 'bucket' ? 0 : 1);
    return n.level;
  }

  /**
   * Open exactly the first `level` levels: every node above that level open,
   * every node at or below it closed (level 1 = the root's own keys). Buckets
   * open with their array. A level opens whole or not at all, within `cap`
   * rows (Firefox's Expand-all limit); building stops as soon as a level is
   * over the cap, so no more than `cap` nodes are made for nothing.
   * → { level: levels actually open, capped, rows, more: a deeper level exists }
   */
  function expandToLevel(m, level, open, side, filter, cap) {
    cap = cap || EXPAND_ALL_MAX_ROWS;
    open.clear();
    var rows = 0, frontier = [m.root], reached = 0;
    var keep = function (n) { return openable(n, side) && !(filter && n !== m.root && !filter(n)); };
    while (frontier.length) {
      if (reached >= level) return { level: reached, capped: false, rows: rows, more: frontier.some(keep) };
      var opening = [], next = [], add = 0, stack = frontier.slice(), over = false;
      while (stack.length && !over) {
        var n = stack.pop();
        if (!keep(n)) continue;
        var k = kids(m, n);
        opening.push(n);
        add += k.length;
        if (rows + add > cap) over = true;
        for (var i = 0; i < k.length; i++) {
          if (!shownOn(k[i], side)) continue;
          if (k[i].kind === 'bucket') stack.push(k[i]); else next.push(k[i]);
        }
      }
      if (!opening.length) return { level: reached, capped: false, rows: rows, more: false };
      if (over) return { level: reached, capped: true, rows: rows, more: true };
      for (var j = 0; j < opening.length; j++) open.add(opening[j].id);
      rows += add;
      reached++;
      frontier = next;
    }
    return { level: reached, capped: false, rows: rows, more: false };
  }

  // The level the rows show now: one below the deepest open node (0 = closed).
  function openLevel(rows, open) {
    var lv = 0;
    for (var i = 0; i < rows.length; i++) {
      var n = rows[i];
      if (n.kind !== 'bucket' && open.has(n.id) && levelOf(n) + 1 > lv) lv = levelOf(n) + 1;
    }
    return lv;
  }

  // Close `node` and everything below it.
  function collapseAll(node, open) {
    var pre = node.id + SEP;
    open.delete(node.id);
    open.forEach(function (id) { if (id.indexOf(pre) === 0) open.delete(id); });
  }

  /** The path of a node on one side, in KeyCompare.parsePath syntax: a.b[3]["x y"]. */
  function pathOf(n, side, KC) {
    var segs = [];
    for (var c = n; c && c.parent; c = c.parent) if (c.kind !== 'bucket') segs.push(c);
    var keySeg = (KC || (typeof window !== 'undefined' && window.KeyCompare)).keySeg;
    var path = '';
    for (var i = segs.length - 1; i >= 0; i--) {
      var s = segs[i];
      if (s.kind === 'prop') path = keySeg(path, s.key);
      else {
        var ix = side === 'l' ? s.li : s.ri;
        if (ix === null || ix === undefined) ix = side === 'l' ? s.ri : s.li;
        path += '[' + ix + ']';
      }
    }
    return path;
  }

  /** Depth-first over every pair node, open or not. fn(n) === false skips its children. */
  function walk(m, fn) {
    var stack = [m.root];
    while (stack.length) {
      var n = stack.pop();
      if (fn(n) === false) continue;
      var k = kids(m, n);
      for (var i = k.length - 1; i >= 0; i--) stack.push(k[i]);
    }
  }

  // Document order of two nodes of one model (ix along the ancestry).
  function orderKey(n) {
    var k = [];
    for (var c = n; c && c.parent; c = c.parent) k.push(c.ix);
    return k.reverse();
  }
  function cmpKey(a, b) {
    for (var i = 0; i < a.length && i < b.length; i++) if (a[i] !== b[i]) return a[i] - b[i];
    return a.length - b.length;
  }

  // A difference to stop at: a changed value, or the top of a one-sided block.
  function isTarget(m, n) {
    var s = status(m, n);
    if (s === S.LEFT || s === S.RIGHT) return status(m, n.parent || n) !== s || n.kind === 'root';
    if (s !== S.CHANGED || n.kind === 'bucket') return false;
    return !(isObj(n.l) && isObj(n.r) && Array.isArray(n.l) === Array.isArray(n.r));
  }
  function worthEntering(m, n) { return status(m, n) === S.CHANGED; }

  /**
   * The next (dir 1) or previous (dir -1) difference after `from` in document
   * order, wrapping around; null when there is none. Equal subtrees are never
   * entered, so the cost follows the differences, not the document.
   */
  function nextChange(m, from, dir) {
    if (!m.compare) return null;
    var fk = from ? orderKey(from) : null;
    var first = null, before = null, after = null;
    var stack = [m.root];
    while (stack.length) {
      var n = stack.pop();
      var k = n === m.root ? [] : orderKey(n);
      var c = fk ? cmpKey(k, fk) : 1;
      if (isTarget(m, n)) {
        if (!first) first = n;
        if (c > 0 && !after) { after = n; if (dir > 0) return n; }
        if (c < 0) before = n;
        if (dir < 0 && c > 0) break;
        continue;
      }
      if (!worthEntering(m, n)) continue;
      var kl = kids(m, n);
      for (var i = kl.length - 1; i >= 0; i--) stack.push(kl[i]);
    }
    if (dir > 0) return after || first;
    return before || lastTarget(m);
  }
  function lastTarget(m) {
    var last = null;
    walk(m, function (n) {
      if (isTarget(m, n)) { last = n; return false; }
      return worthEntering(m, n);
    });
    return last;
  }

  /* ==================================================================
     Search: several terms at once, each with its own colour
     ================================================================== */

  var SEARCH_COLORS = 6;
  var HIT_MAX = 10000;          // hits kept for ↑ ↓ and Filter; counting goes on past it

  /**
   * "user, city, a.b" → terms. A term with a dot is ALSO a key path: "a.b" finds
   * key b whose parent key is a (array indices between them are skipped), as
   * well as the text "a.b" itself.
   * match: 'contains' (any case) | 'exact' (whole key or value, case kept) |
   *        'fuzzy' (its letters in order, close together, any case)
   */
  function compileQuery(text, match) {
    var terms = [];
    String(text || '').split(',').forEach(function (raw) {
      var t = raw.trim();
      if (!t) return;
      var parts = t.indexOf('.') > 0 && t.indexOf('.') < t.length - 1 && /[^\d.]/.test(t)
        ? t.split('.').filter(Boolean) : null;
      terms.push({ text: t, lower: t.toLowerCase(), parts: parts, color: terms.length % SEARCH_COLORS });
    });
    if (!terms.length) return null;
    match = match === 'exact' || match === 'fuzzy' ? match : 'contains';
    terms.forEach(function (t) {
      t.test = tester(t, match);
      if (t.parts) t.partTests = t.parts.map(function (p) { return tester({ text: p, lower: p.toLowerCase() }, match); });
    });
    return { terms: terms, match: match };
  }

  // s → does the term match it. The walk calls this for every key and value
  // (millions on a large pair), so contains is a case-blind RegExp — no
  // lower-cased copy of each string. matchRanges() finds the ranges to draw.
  function tester(t, match) {
    if (match === 'exact') return function (s) { return s === t.text; };
    if (match === 'fuzzy') return function (s) { return !!matchRanges(t, s, 'fuzzy'); };
    var re = new RegExp(t.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    return function (s) { return re.test(s); };
  }

  // Character ranges of `term` in `s` ([[from, to), …]) or null.
  function matchRanges(term, s, match, lowerS) {
    if (match === 'exact') return s === term.text ? [[0, s.length]] : null;
    var low = lowerS || s.toLowerCase(), t = term.lower;
    if (match === 'fuzzy') {
      if (t.length < 2) return low.indexOf(t) >= 0 ? [[low.indexOf(t), low.indexOf(t) + t.length]] : null;
      // Letters in order AND close together ("nyc" in "New York City"), or
      // nearly every long value would match.
      var span = t.length * 3 + 4, first = low.indexOf(t[0]);
      while (first >= 0) {
        var pos = [first], j = first;
        for (var k = 1; k < t.length && j - first < span; k++) {
          j = low.indexOf(t[k], j + 1);
          if (j < 0) return null;            // a later start cannot find it either
          pos.push(j);
        }
        if (pos.length === t.length && j - first < span) {
          var out = [];
          for (var q = 0; q < pos.length; q++) {
            if (out.length && out[out.length - 1][1] === pos[q]) out[out.length - 1][1]++;
            else out.push([pos[q], pos[q] + 1]);
          }
          return out;
        }
        // Any later window has this letter at j or beyond: start no earlier than j - span.
        first = low.indexOf(t[0], Math.max(first + 1, j - span + 1));
      }
      return null;
    }
    var at = low.indexOf(t);
    if (at < 0) return null;
    var r = [];
    while (at >= 0 && r.length < 50) { r.push([at, at + t.length]); at = low.indexOf(t, at + t.length); }
    return r;
  }

  // Does the key path (keys only, innermost last) end with the term's parts?
  function pathMatches(term, keys) {
    var p = term.partTests, n = p ? p.length : 0;
    if (!n || keys.length < n) return false;
    for (var i = 0; i < n; i++) if (!p[i](keys[keys.length - n + i])) return false;
    return true;
  }

  // Which terms a key / a primitive value matches. → term indices, or null.
  // keyHits: the terms the key matches, when the caller has them cached.
  function termsFor(q, key, keys, v, keyHits) {
    var hit = null, vs = null;
    if (v === null || typeof v !== 'object') vs = v === undefined ? null : String(v);
    for (var i = 0; i < q.terms.length; i++) {
      var t = q.terms[i];
      var ok = (keyHits ? keyHits.indexOf(i) >= 0 : key !== null && t.test(String(key))) ||
               (vs !== null && t.test(vs)) ||
               (t.parts && keys && pathMatches(t, keys));
      if (ok) (hit || (hit = [])).push(i);
    }
    return hit;
  }

  /**
   * Walk one side's parsed value for matches, a slice at a time, without
   * building tree nodes (a 30 MB side is >1 M values). Memory O(depth).
   * step(maxVisits) → true when finished. Hits: { side, segs, terms }.
   * `skip(segs, terms)` drops a hit (the right side skips what the left has).
   */
  function createSearchWalk(root, side, q, out, skip) {
    var path = [], keys = [];
    var stack = [{ v: root, ks: null, i: 0 }];
    var visitRoot = true;
    // Records repeat their keys: test each distinct key once.
    var keyCache = new Map(), NONE = [];
    function keyHits(k) {
      var r = keyCache.get(k);
      if (r === undefined) {
        r = NONE;
        for (var i = 0; i < q.terms.length; i++) if (q.terms[i].test(k)) (r === NONE ? (r = []) : r).push(i);
        if (keyCache.size < 100000) keyCache.set(k, r);
      }
      return r;
    }
    function hit(terms) {
      if (skip && skip(path, terms)) return;
      for (var t = 0; t < terms.length; t++) out.counts[terms[t]]++;
      out.total++;
      if (out.hits.length < HIT_MAX) out.hits.push({ side: side, segs: path.slice(), terms: terms });
      else out.capped = true;
    }
    return {
      step: function (budget) {
        if (visitRoot) { visitRoot = false; if (!isObj(root)) { var t0 = termsFor(q, null, null, root); if (t0) hit(t0); return true; } }
        while (stack.length && budget-- > 0) {
          var f = stack[stack.length - 1], v = f.v;
          if (f.ks === null) f.ks = Array.isArray(v) ? null : Object.keys(v);
          var len = f.ks ? f.ks.length : v.length;
          if (f.i >= len) {
            stack.pop();
            if (stack.length) { var was = path.pop(); if (typeof was === 'string') keys.pop(); }
            continue;
          }
          var k = f.ks ? f.ks[f.i] : f.i;
          f.i++;
          var c = v[k];
          path.push(k);
          if (f.ks) keys.push(k);
          var terms = termsFor(q, null, keys, c, f.ks ? keyHits(k) : NONE);
          if (terms) hit(terms);
          if (isObj(c)) stack.push({ v: c, ks: null, i: 0 });
          else { path.pop(); if (f.ks) keys.pop(); }
        }
        return !stack.length;
      }
    };
  }

  /** The pair node at `segs` on one side (building only the nodes on the way), or null. */
  function nodeAt(m, side, segs) {
    var n = m.root, ix = side === 'l' ? 0 : 1;
    for (var i = 0; i < segs.length; i++) {
      var seg = segs[i];
      for (;;) {
        var k = kids(m, n), found = null;
        for (var j = 0; j < k.length && !found; j++) {
          var c = k[j];
          if (typeof seg === 'number') {
            if (c.kind === 'bucket') { if (c.lo[ix] !== null && c.lo[ix] <= seg && seg <= c.hi[ix]) found = c; }
            else if (c.kind === 'item' && (ix ? c.ri : c.li) === seg) found = c;
          } else if (c.kind === 'prop' && c.key === seg && (ix ? c.hasR : c.hasL)) found = c;
        }
        if (!found) return null;
        n = found;
        if (found.kind !== 'bucket') break;
      }
    }
    return n;
  }

  // Does the node's chain of keys (innermost last) end with the term's parts?
  function keyChainMatches(n, t) {
    var keys = [];
    for (var c = n; c && c.parent && keys.length < t.parts.length; c = c.parent) if (c.kind === 'prop') keys.unshift(c.key);
    return pathMatches(t, keys);
  }

  // Escaped text with each term's ranges in its colour; the first term wins.
  function markRuns(text, rs) {
    if (!rs.length) return esc(text);
    var col = new Int8Array(text.length).fill(-1), i, p;
    for (i = 0; i < rs.length; i++) for (p = rs[i][0]; p < rs[i][1] && p < text.length; p++) if (col[p] < 0) col[p] = rs[i][2];
    var h = '';
    for (p = 0; p < text.length;) {
      var c = col[p], q = p;
      while (q < text.length && col[q] === c) q++;
      var seg = esc(text.slice(p, q));
      h += c < 0 ? seg : '<mark class="jp-hl jp-hl-' + c + '">' + seg + '</mark>';
      p = q;
    }
    return h;
  }
  function keyHTML(q, n, label) {
    if (!q) return esc(label);
    var rs = [];
    for (var i = 0; i < q.terms.length; i++) {
      var t = q.terms[i], r = q.match === 'exact' ? (n.key === t.text ? [[0, label.length]] : null) : matchRanges(t, label, q.match);
      if (!r && t.parts && keyChainMatches(n, t)) {
        var last = t.parts[t.parts.length - 1];
        r = q.match === 'exact' ? [[0, label.length]] : matchRanges({ text: last, lower: last.toLowerCase() }, label, q.match);
      }
      if (r) for (var j = 0; j < r.length; j++) rs.push([r[j][0], r[j][1], t.color]);
    }
    return markRuns(label, rs);
  }
  // A primitive's token ("text" with quotes for strings), its matches marked.
  function tokenHTML(q, v, tok) {
    if (!q) return esc(tok);
    var str = typeof v === 'string', body = str ? v.slice(0, VALUE_MAX) : tok, off = str ? 1 : 0, rs = [];
    for (var i = 0; i < q.terms.length; i++) {
      var t = q.terms[i];
      var r = q.match === 'exact' ? (String(v) === t.text ? [[0, body.length]] : null) : matchRanges(t, body, q.match);
      if (r) for (var j = 0; j < r.length; j++) rs.push([r[j][0] + off, r[j][1] + off, t.color]);
    }
    return markRuns(tok, rs);
  }

  /* ==================================================================
     View (DOM): one controller drives both panels
     ================================================================== */

  var esc = function (s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : '&quot;';
    });
  };
  var SIDES = ['l', 'r'];
  var NAME = { l: 'left', r: 'right' };

  function nodeSummary(n, side) {
    var key = side === 'l' ? 'sumL' : 'sumR';
    if (n[key] === undefined) n[key] = summary(valueOf(n, side));
    return n[key];
  }

  // A collapsed row's summary, its matches marked so a closed record shows
  // where they are. Exact: the whole token (a key, "a string", a number);
  // fuzzy marks nothing here — across tokens it would point at nothing.
  var TOKEN_BEFORE = '{[ ",', TOKEN_AFTER = '",}]:';
  function sumHTML(q, sum) {
    if (!q || q.match === 'fuzzy') return esc(sum);
    var rs = [];
    for (var i = 0; i < q.terms.length; i++) {
      var t = q.terms[i], r = [];
      if (q.match === 'contains') r = matchRanges(t, sum, 'contains') || [];
      else {
        for (var at = sum.indexOf(t.text); at >= 0 && r.length < 50; at = sum.indexOf(t.text, at + 1)) {
          var end = at + t.text.length;
          if ((at === 0 || TOKEN_BEFORE.indexOf(sum[at - 1]) >= 0) && (end === sum.length || TOKEN_AFTER.indexOf(sum[end]) >= 0)) r.push([at, end]);
        }
      }
      for (var j = 0; j < r.length; j++) rs.push([r[j][0], r[j][1], t.color]);
    }
    return markRuns(sum, rs);
  }

  function valueHTML(v, sum, chg, q) {
    var h;
    if (isObj(v)) {
      h = (Array.isArray(v) && v.length ? '<span class="jp-count">(' + v.length + ')</span> ' : '') +
          '<span class="jp-sum">' + sumHTML(q, sum) + '</span>';
    } else {
      var cls = typeof v === 'string' ? 'jp-s' : v === null ? 'jp-null' : typeof v === 'number' ? 'jp-n' : 'jp-b';
      h = '<span class="' + cls + '">' + tokenHTML(q, v, token(v, VALUE_MAX)) + '</span>';
    }
    return chg ? '<span class="jp-chg">' + h + '</span>' : h;
  }

  /**
   * @param {object} hooks
   *   onContextMenu(side, node, x, y) · onCopy(side, node)
   *   onPaste(side, text) · onNotice(kind, message) · onNavKey(dir) → bool
   */
  function createController(hooks) {
    hooks = hooks || {};
    var C = {
      model: null,
      linked: true,
      changesOnly: false,
      defaultLevel: DEFAULT_LEVEL,
      fontSize: 12,
      rowH: ROW_H,
      resetNext: false,
      open: { l: new Set(), r: null },
      sel: { l: null, r: null },
      rows: { l: [], r: [] },
      pane: { l: null, r: null },
      shown: { l: false, r: false },
      sticky: true,                // pin the parents of the top row (VS Code sticky scroll)
      lineNumbers: true,           // show 1-based row numbers in the gutter
      hover: { s: null, i: -1 }   // linked: the row under the pointer, marked in the other panel
    };
    C.open.r = C.open.l;

    function viewOf(s) {
      return { side: C.linked ? null : s, open: C.open[s], changesOnly: C.changesOnly, keep: (C.find && C.find.keep) || null };
    }

    function relayout() {
      if (!C.model) return;
      if (C.linked) {
        if (C.shown.l || C.shown.r) C.rows.l = C.rows.r = visibleRows(C.model, viewOf('l'));
      } else {
        SIDES.forEach(function (s) { if (C.shown[s]) C.rows[s] = visibleRows(C.model, viewOf(s)); });
      }
      SIDES.forEach(function (s) {
        var P = C.pane[s];
        if (!P || !C.shown[s]) return;
        P.spacer.style.height = (C.rows[s].length * C.rowH) + 'px';
        if (C.lineNumbers && P.el && P.el.style) {
          P.el.style.setProperty('--jp-lno-w', (Math.max(3, String(C.rows[s].length).length) + 1.5) + 'ch');
        }
        paint(s);
      });
      if (hooks.onLayout) hooks.onLayout();
    }

    /* ---- Search ----------------------------------------------------------
       The walk reads the parsed values, a slice at a time (12 ms), and keeps
       up to HIT_MAX hits as paths; only ↑ ↓ and Filter turn a hit into tree
       nodes (nodeAt). Linked panels show one row per pair, so a right-side
       hit the left side has at the same place is not counted twice. */
    var FILTER_MAX = 2000;
    function reportFind() {
      if (!hooks.onSearch) return;
      var f = C.find;
      hooks.onSearch(f ? { running: f.running, total: f.total, hits: f.hits.length, index: f.idx, counts: f.counts,
                          capped: f.capped, terms: f.q.terms, show: f.show, filtered: f.filtered || 0 } : null);
    }
    function sameOnLeft(L, segs, terms, q) {
      var v = L, keys = [];
      for (var i = 0; i < segs.length; i++) {
        if (!isObj(v) || !hasOwn(v, segs[i])) return false;
        v = v[segs[i]];
        if (typeof segs[i] === 'string') keys.push(segs[i]);
      }
      var last = segs.length && typeof segs[segs.length - 1] === 'string' ? segs[segs.length - 1] : null;
      var t = termsFor(q, last, keys, v);
      return !!t && t.join() === terms.join();
    }
    function setSearch(spec) {
      C.findSpec = spec && spec.text && spec.text.trim() ? spec : null;
      var token = C.findToken = (C.findToken || 0) + 1;
      var q = C.findSpec && compileQuery(spec.text, spec.match);
      if (!q || !C.model) { C.find = null; relayout(); reportFind(); return; }
      var f = C.find = { q: q, show: spec.show === 'filter' ? 'filter' : 'highlight', hits: [], counts: q.terms.map(function () { return 0; }),
                         total: 0, capped: false, running: true, idx: -1, keep: null };
      relayout();                       // the rows on screen are marked at once
      reportFind();
      var m = C.model, walks = [], L = m.root.l, R = m.root.r;
      if (m.root.hasL) walks.push(createSearchWalk(L, 'l', q, f, null));
      if (m.root.hasR) walks.push(createSearchWalk(R, 'r', q, f,
        m.root.hasL && C.linked ? function (segs, terms) { return sameOnLeft(L, segs, terms, q); } : null));
      var w = 0;
      (function slice() {
        if (C.findToken !== token) return;               // replaced, cleared or a new model
        var t0 = Date.now();
        while (w < walks.length && Date.now() - t0 < 12) if (walks[w].step(2000)) w++;
        if (w < walks.length) { reportFind(); nextSlice(slice); return; }
        f.running = false;
        if (f.show === 'filter') filterTo(f);
        else relayout();
        reportFind();
      })();
    }
    // A MessageChannel task (progress.js yieldToUI): setTimeout is clamped,
    // and throttled to seconds in a tab left alone — measured 1.2 s → 8 s.
    function nextSlice(fn) {
      if (typeof window !== 'undefined' && typeof window.yieldToUI === 'function') window.yieldToUI().then(fn);
      else setTimeout(fn, 0);
    }
    // Filter: only the hits and the rows above them (and what is opened below a hit).
    function filterTo(f) {
      var keepIds = new Set(), hitIds = new Set(), n, c;
      var upTo = Math.min(f.hits.length, FILTER_MAX);
      for (var i = 0; i < upTo; i++) {
        var h = f.hits[i];
        n = nodeAt(C.model, h.side, h.segs);
        if (!n) continue;
        hitIds.add(n.id);
        for (c = n; c; c = c.parent) keepIds.add(c.id);
        for (c = n.parent; c; c = c.parent) {
          if (C.linked || h.side === 'l') C.open.l.add(c.id);
          if (!C.linked && h.side === 'r') C.open.r.add(c.id);
        }
      }
      f.filtered = upTo;
      f.keepIds = keepIds;
      f.hitIds = hitIds;
      f.keep = function (x) {
        if (keepIds.has(x.id)) return true;
        for (var a = x.parent; a; a = a.parent) if (hitIds.has(a.id)) return true;
        return false;
      };
      relayout();
    }
    function findStep(dir) {
      var f = C.find;
      if (!f || !f.hits.length) return false;
      for (var tries = 0; tries < f.hits.length; tries++) {
        f.idx = f.idx < 0 ? (dir > 0 ? 0 : f.hits.length - 1) : (f.idx + dir + f.hits.length) % f.hits.length;
        var h = f.hits[f.idx], n = nodeAt(C.model, h.side, h.segs);
        if (!n) continue;
        if (f.keepIds && !f.hitIds.has(n.id)) {       // past the filtered matches: show this one too
          f.hitIds.add(n.id);
          for (var c = n; c; c = c.parent) f.keepIds.add(c.id);
        }
        reveal(n, h.side);
        reportFind();
        return true;
      }
      return false;
    }

    function currentLevel() {
      var s = C.shown.l ? 'l' : C.shown.r ? 'r' : null;
      if (!s || !C.model) return { level: 0, more: false };
      var lv = openLevel(C.rows[s], C.open[s]), last = C.lastLevel;
      // A deeper level may exist unless the last level change proved there
      // is none and nothing has been opened or closed by hand since.
      return { level: lv, more: !(last && !last.more && last.level === lv) };
    }
    // One level more or less than the rows show now.
    function stepLevel(dir) {
      var now = currentLevel();
      if (dir > 0 && !now.more) return null;
      return setLevel(Math.max(1, now.level + dir));
    }

    // Open exactly `level` levels in every panel showing Preview (no hard depth limit).
    function setLevel(level) {
      var m = C.model;
      if (!m) return null;
      var target = Math.max(1, level);
      var filter = C.changesOnly ? function (c) { var st = status(m, c); return st !== S.EQUAL && st !== S.IGNORED; } : null;
      var r = null;
      SIDES.forEach(function (s) {
        if (C.linked ? s === 'r' : !C.shown[s]) return;
        var x = expandToLevel(m, target, C.open[s], C.linked ? null : s, filter);
        r = !r ? x : { level: Math.max(r.level, x.level), capped: r.capped || x.capped, rows: Math.max(r.rows, x.rows), more: r.more || x.more };
      });
      C.lastLevel = r;
      relayout();
      if (r && r.capped && hooks.onNotice) {
        hooks.onNotice('info', 'Level ' + (r.level + 1) + ' would show more than ' + EXPAND_ALL_MAX_ROWS.toLocaleString() +
          ' rows — showing ' + r.level + (r.level === 1 ? ' level' : ' levels') + '. Turn on Changes only, or open a branch with Alt+click.');
      }
      return r;
    }

    function paint(s) {
      var P = C.pane[s];
      if (!P || !C.shown[s] || !C.model) return;
      var rows = C.rows[s], m = C.model;
      var top = P.scroll.scrollTop, h = P.scroll.clientHeight || 600;
      var start = Math.max(0, Math.floor(top / C.rowH) - OVERSCAN);
      var end = Math.min(rows.length, Math.ceil((top + h) / C.rowH) + OVERSCAN);
      var sel = C.sel[s], html = '', side = C.linked ? null : s;
      for (var i = start; i < end; i++) html += rowHTML(m, rows[i], s, i, rows[i] === sel, side);
      P.layer.innerHTML = html;
      markPair();
      paintSticky(s, start);
      var selIdx = sel ? rows.indexOf(sel) : -1;
      if (selIdx >= start && selIdx < end) P.scroll.setAttribute('aria-activedescendant', 'jp-' + s + '-' + selIdx);
      else P.scroll.removeAttribute('aria-activedescendant');
    }

    // The parents of the top rows stay pinned while their children scroll by,
    // VS Code's rule: the pinned row at height d is the depth-d parent of the
    // row underneath that height, as long as it continues the chain above it.
    // Ancestors come before their descendants in the row list, so a pinned row
    // is always one that has scrolled under the header. The root is never
    // pinned — its summary is the whole document.
    function stickyFor(s) {
      var rows = C.rows[s], t = Math.floor(C.pane[s].scroll.scrollTop / C.rowH), chain = [];
      for (var d = 0; d < STICKY_MAX; d++) {
        var n = rows[t + d], anc = [];
        if (!n) break;
        for (var c = n.parent; c && c.parent; c = c.parent) anc.push(c);
        anc.reverse();
        if (anc.length <= d || (d > 0 && anc[d - 1] !== chain[d - 1])) break;
        chain.push(anc[d]);
      }
      return chain;
    }
    function paintSticky(s, start) {
      var P = C.pane[s];
      var chain = C.sticky ? stickyFor(s) : [];
      if (!chain.length) { P.sticky.hidden = true; return; }
      var rows = C.rows[s], side = C.linked ? null : s, html = '';
      // The rows' indices: their ancestors sit within the last few hundred rows
      // above the top, so search back from it instead of from 0.
      var i = Math.floor(P.scroll.scrollTop / C.rowH) + chain.length;
      for (var k = chain.length - 1; k >= 0; k--) {
        while (i >= 0 && rows[i] !== chain[k]) i--;
        html = rowHTML(C.model, chain[k], s, i, false, side, k * C.rowH) + html;
      }
      P.sticky.innerHTML = html;
      P.sticky.style.height = (chain.length * C.rowH) + 'px';
      P.sticky.style.right = (P.scroll.offsetWidth - P.scroll.clientWidth) + 'px';
      P.sticky.hidden = false;
    }

    // Linked panels show the same row at the same index: the row under the
    // pointer gets a lighter twin in the other panel, so the eye can cross.
    function setHover(s, i) {
      if (!C.linked) i = -1;
      if (C.hover.s === s && C.hover.i === i) return;
      var was = C.hover.s ? C.pane[C.hover.s === 'l' ? 'r' : 'l'] : null;
      var old = was && was.layer.querySelector('.is-pair-hover');
      if (old) old.classList.remove('is-pair-hover');
      C.hover = { s: i >= 0 ? s : null, i: i };
      markPair();
    }
    function markPair() {
      var h = C.hover;
      if (!h.s || h.i < 0) return;
      var P = C.pane[h.s === 'l' ? 'r' : 'l'];
      var el = P && C.shown[h.s === 'l' ? 'r' : 'l'] && P.layer.querySelector('[data-i="' + h.i + '"]');
      if (el) el.classList.add('is-pair-hover');
    }

    function rowHTML(m, n, s, i, selected, side, pinnedTop) {
      var has = s === 'l' ? n.hasL : n.hasR;
      var pinned = pinnedTop !== undefined;
      var style = 'top:' + (pinned ? pinnedTop : i * C.rowH) + 'px';
      if (!has) return '<div class="jp-row jp-gap" style="' + style + '" data-i="' + i + '" aria-hidden="true">' +
        (C.lineNumbers ? '<span class="jp-lno" aria-hidden="true"></span>' : '') + '</div>';
      var st = status(m, n), v = valueOf(n, s), cls = 'jp-row';
      var canOpen = openableOn(n, s) || (!side && openable(n, null));
      var isOpen = canOpen && C.open[s].has(n.id);
      if (selected) cls += ' is-sel';
      if (st === S.LEFT || st === S.RIGHT) cls += ' jp-only';
      if (st === S.IGNORED) cls += ' jp-ign';
      var indent = 4 + n.depth * INDENT;
      var h = '<div class="' + cls + '"' + (pinned ? '' : ' role="treeitem" id="jp-' + s + '-' + i + '"') + ' data-i="' + i + '"' +
        ' aria-level="' + (n.depth + 1) + '"' + (canOpen ? ' aria-expanded="' + isOpen + '"' : '') +
        (selected ? ' aria-selected="true"' : '') +
        ' style="' + style + (C.lineNumbers ? '' : ';padding-left:' + indent + 'px') + '">';
      if (C.lineNumbers) h += '<span class="jp-lno" aria-hidden="true">' + (i + 1) + '</span>';
      h += '<span class="jp-caret' + (openableOn(n, s) ? (isOpen ? ' is-open' : '') : ' jp-leaf') + '"' +
        (C.lineNumbers ? ' style="margin-left:' + indent + 'px"' : '') + '></span>';
      var container = n.kind === 'bucket' || isObj(v);
      if (st === S.CHANGED && container) h += '<span class="jp-dot" title="Differences inside"></span>';
      if (n.kind === 'bucket') {
        var ix = s === 'l' ? 0 : 1;
        return h + '<span class="jp-bucket">[' + n.lo[ix] + ' … ' + n.hi[ix] + ']</span></div>';
      }
      var fq = C.find && C.find.q;
      if (n.kind === 'prop') h += '<span class="jp-key">' + keyHTML(fq, n, keyLabel(n.key)) + '</span><span class="jp-sep">: </span>';
      else if (n.kind === 'item') h += '<span class="jp-key jp-ix">' + (s === 'l' ? n.li : n.ri) + '</span><span class="jp-sep">: </span>';
      var title = '';
      if (typeof v === 'string' && v.length > 60) title = ' title="' + esc(v.length > TITLE_MAX ? v.slice(0, TITLE_MAX) + '…' : v) + '"';
      return h + '<span class="jp-val"' + title + '>' +
        valueHTML(v, container ? nodeSummary(n, s) : null, st === S.CHANGED && !container, fq) + '</span></div>';
    }

    function rowAt(s, e) {
      var el = e.target.closest && e.target.closest('.jp-row');
      if (!el) return null;
      var i = +el.dataset.i;
      return isNaN(i) ? null : { i: i, n: C.rows[s][i] };
    }

    function select(s, n, opts) {
      if (C.linked) C.sel.l = C.sel.r = n; else C.sel[s] = n;
      (C.linked ? SIDES : [s]).forEach(function (t) {
        if (!C.shown[t]) return;
        if (opts && opts.scroll) scrollToNode(t, n, opts.center);
        markSel(t);
      });
    }

    // Move the selection mark on the rows already drawn. Repainting here would
    // replace the row under a mousedown, and the browser then drops the click
    // that should toggle it. A row not drawn yet gets the mark when painted.
    function markSel(s) {
      var P = C.pane[s];
      if (!P) return;
      var old = P.layer.querySelector('.is-sel');
      if (old) { old.classList.remove('is-sel'); old.removeAttribute('aria-selected'); }
      var i = C.sel[s] ? C.rows[s].indexOf(C.sel[s]) : -1;
      var el = i >= 0 ? P.layer.querySelector('[data-i="' + i + '"]') : null;
      if (el && el.id) {
        el.classList.add('is-sel');
        el.setAttribute('aria-selected', 'true');
        P.scroll.setAttribute('aria-activedescendant', el.id);
      } else {
        P.scroll.removeAttribute('aria-activedescendant');
      }
    }

    function scrollToNode(s, n, center) {
      var P = C.pane[s];
      var i = C.rows[s].indexOf(n);
      if (!P || i < 0) return;
      var top = i * C.rowH, h = P.scroll.clientHeight;
      if (center) P.scroll.scrollTop = Math.max(0, top - h / 2 + C.rowH);
      else if (top < P.scroll.scrollTop) P.scroll.scrollTop = top;
      else if (top + C.rowH > P.scroll.scrollTop + h) P.scroll.scrollTop = top + C.rowH - h;
    }

    function toggle(s, n, recursive) {
      var side = C.linked ? null : s, open = C.open[s];
      if (!openable(n, side)) return;
      if (open.has(n.id)) {
        if (recursive) collapseAll(n, open); else open.delete(n.id);
      } else if (recursive) {
        expandRecursively(s, n);
        return;
      } else {
        open.add(n.id);
      }
      relayout();
    }

    function expandRecursively(s, n) {
      var side = C.linked ? null : s, m = C.model;
      var filter = C.changesOnly ? function (c) { var st = status(m, c); return st !== S.EQUAL && st !== S.IGNORED; } : null;
      var r = expandAll(m, n, C.open[s], side, filter);
      relayout();
      if (r.capped && hooks.onNotice) {
        hooks.onNotice('info', 'Expanded the first ' + r.rows.toLocaleString() +
          ' rows. Open the rest a level at a time, or turn on Changes only.');
      }
    }

    // only: in unlinked panels, reveal on that side alone.
    function reveal(n, only) {
      for (var c = n.parent; c; c = c.parent) {
        if (C.linked || only !== 'r') C.open.l.add(c.id);
        if (!C.linked && only !== 'l') C.open.r.add(c.id);
      }
      relayout();
      SIDES.forEach(function (s) {
        if (!C.shown[s] || (only && !C.linked && s !== only)) return;
        var target = n;
        if (!C.linked && !shownOn(n, s)) {           // not on this side: nearest ancestor that is
          while (target && !shownOn(target, s)) target = target.parent;
        }
        C.sel[s] = target;
        scrollToNode(s, target, true);
        paint(s);
      });
    }

    function onKey(s, e) {
      var rows = C.rows[s], cur = C.sel[s], i = cur ? rows.indexOf(cur) : -1;
      var side = C.linked ? null : s, m = C.model;
      var go = function (j) {
        if (!rows.length) return;
        j = Math.max(0, Math.min(rows.length - 1, j));
        select(s, rows[j], { scroll: true });
      };
      var page = Math.max(1, Math.floor(C.pane[s].scroll.clientHeight / C.rowH) - 1);
      if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
        if (hooks.onNavKey) hooks.onNavKey(e.key === 'ArrowUp' ? -1 : 1);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === 'f' || e.key === 'F') && hooks.onFindKey) {
        hooks.onFindKey();
      } else if (e.key === 'F3') {
        findStep(e.shiftKey ? -1 : 1);
      } else if (e.altKey && (e.key === '-' || e.key === '+' || e.key === '=')) {
        stepLevel(e.key === '-' ? -1 : 1);
      } else if (e.key === 'ArrowDown') go(i + 1);
      else if (e.key === 'ArrowUp') go(i < 0 ? 0 : i - 1);
      else if (e.key === 'PageDown') go(i + page);
      else if (e.key === 'PageUp') go(i - page);
      else if (e.key === 'Home') go(0);
      else if (e.key === 'End') go(rows.length - 1);
      else if (e.key === 'ArrowRight' && cur) {
        if (!openable(cur, side)) return;
        if (e.altKey) expandRecursively(s, cur);
        else if (!C.open[s].has(cur.id)) { C.open[s].add(cur.id); relayout(); }
        else if (rows[i + 1] && rows[i + 1].parent === cur) go(i + 1);
      } else if (e.key === 'ArrowLeft' && cur) {
        if (openable(cur, side) && C.open[s].has(cur.id)) {
          if (e.altKey) collapseAll(cur, C.open[s]); else C.open[s].delete(cur.id);
          relayout();
        } else {
          for (var p = cur.parent; p; p = p.parent) { var j = rows.indexOf(p); if (j >= 0) { go(j); break; } }
        }
      } else if ((e.key === 'Enter' || e.key === ' ') && cur) toggle(s, cur, e.altKey);
      else if ((e.key === 'c' || e.key === 'C') && (e.ctrlKey || e.metaKey) && cur && !hasTextSelection()) {
        if (hooks.onCopy) hooks.onCopy(NAME[s], cur);
      } else if ((e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) && cur) {
        var el = document.getElementById('jp-' + s + '-' + i);
        var r = el ? el.getBoundingClientRect() : C.pane[s].scroll.getBoundingClientRect();
        if (hooks.onContextMenu) hooks.onContextMenu(NAME[s], cur, r.left + 24, r.bottom);
      } else return;
      e.preventDefault();
      e.stopPropagation();
    }

    function hasTextSelection() {
      var sel = window.getSelection && window.getSelection();
      return !!(sel && !sel.isCollapsed && sel.toString());
    }

    function mount(sideName, host) {
      var s = sideName === 'left' ? 'l' : 'r';
      var old = C.pane[s];
      if (old && old.el.parentNode) old.el.parentNode.removeChild(old.el);
      var el = document.createElement('div');
      el.className = 'jp-pane';
      el.dataset.side = sideName;
      el.hidden = !C.shown[s];
      el.innerHTML = '<div class="jp-scroll" tabindex="0" role="tree" aria-label="' +
        (s === 'l' ? 'Left' : 'Right') + ' panel preview"><div class="jp-spacer"><div class="jp-layer"></div></div></div>' +
        '<div class="jp-sticky" hidden title="Click to go to this row; the caret opens or closes it"></div>';
      host.appendChild(el);
      var P = { el: el, host: host, scroll: el.firstChild, spacer: el.firstChild.firstChild, layer: el.firstChild.firstChild.firstChild,
                sticky: el.lastChild, raf: 0, expect: null };
      // A pinned row stands for its own row. Its caret opens / closes it; any
      // click lands the row right under the parents still pinned above it
      // (pinned at depth k -> k rows below the top), not under them.
      function pinnedHit(e) {
        var row = e.target.closest('.jp-row');
        var i = row ? +row.dataset.i : NaN, n = isNaN(i) ? null : C.rows[s][i];
        return n ? { i: i, n: n, k: Math.round(row.offsetTop / C.rowH) } : null;
      }
      P.sticky.addEventListener('mousedown', function (e) { e.preventDefault(); });
      P.sticky.addEventListener('click', function (e) {
        var hit = pinnedHit(e);
        if (!hit) return;
        if (e.target.closest('.jp-caret')) toggle(s, hit.n, e.altKey);
        P.scroll.scrollTop = pinnedScrollTop(hit.i, hit.k, C.rowH);
        select(s, hit.n);
        P.scroll.focus({ preventScroll: true });
      });
      P.sticky.addEventListener('contextmenu', function (e) {
        if (e.shiftKey) return;
        e.preventDefault();
        var hit = pinnedHit(e);
        if (!hit) return;
        select(s, hit.n);
        if (hooks.onContextMenu) hooks.onContextMenu(NAME[s], hit.n, e.clientX, e.clientY);
      });
      C.pane[s] = P;
      host.classList.toggle('is-preview', C.shown[s]);

      // Linked: follow each other. A panel told where to be ignores the echo
      // of that one position (P.expect) — a time-based "syncing" flag let the
      // echo arrive after it reset, pulling the leading panel back to where
      // it had been a frame earlier.
      P.scroll.addEventListener('scroll', function () {
        if (!P.raf) P.raf = requestAnimationFrame(function () { P.raf = 0; paint(s); });
        var top = P.scroll.scrollTop;
        if (P.expect !== null && Math.abs(top - P.expect) < 1) { P.expect = null; return; }
        P.expect = null;
        var o = C.pane[s === 'l' ? 'r' : 'l'];
        if (C.linked && o && C.shown[s === 'l' ? 'r' : 'l'] && Math.abs(o.scroll.scrollTop - top) >= 1) {
          o.expect = top;
          o.scroll.scrollTop = top;
        }
      });
      P.scroll.addEventListener('mousedown', function (e) {
        if (e.button !== 0) return;
        var hit = rowAt(s, e);
        if (hit && hit.n !== C.sel[s]) select(s, hit.n);
      });
      P.scroll.addEventListener('click', function (e) {
        if (hasTextSelection()) return;
        var hit = rowAt(s, e);
        if (hit) toggle(s, hit.n, e.altKey);
      });
      P.scroll.addEventListener('contextmenu', function (e) {
        if (e.shiftKey) return;
        e.preventDefault();
        var hit = rowAt(s, e);
        if (!hit) return;
        select(s, hit.n);
        if (hooks.onContextMenu) hooks.onContextMenu(NAME[s], hit.n, e.clientX, e.clientY);
      });
      P.scroll.addEventListener('mousemove', function (e) {
        var row = e.target.closest ? e.target.closest('.jp-row') : null;
        setHover(s, row ? +row.dataset.i : -1);
      });
      P.scroll.addEventListener('mouseleave', function () { setHover(s, -1); });
      P.scroll.addEventListener('keydown', function (e) { onKey(s, e); });
      P.scroll.addEventListener('focus', function () {
        if (!C.sel[s] && C.rows[s].length) select(s, C.rows[s][0]);
      });
      P.scroll.addEventListener('paste', function (e) {
        var t = e.clipboardData && e.clipboardData.getData('text/plain');
        if (t && hooks.onPaste) { e.preventDefault(); hooks.onPaste(NAME[s], t); }
      });
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(function () { paint(s); }).observe(P.scroll);
      }
      if (C.shown[s]) relayout();
    }

    return {
      mount: mount,
      /** A new model. Fresh / pasted models open to defaultLevel (all up to MAX_LEVEL by default). */
      setModel: function (m) {
        var fresh = C.resetNext || !C.model || C.open.l.size <= 1;
        C.resetNext = false;
        var oldSel = { l: C.sel.l && C.sel.l.id, r: C.sel.r && C.sel.r.id };
        C.model = m;
        C.lastLevel = null;
        if (C.findSpec) setTimeout(function () { if (C.model === m) setSearch(C.findSpec); }, 0);
        if (!m) return;
        if (fresh) {
          var lv = resolveDefaultLevel(C.defaultLevel);
          var filter = C.changesOnly ? function (c) { var st = status(m, c); return st !== S.EQUAL && st !== S.IGNORED; } : null;
          C.lastLevel = expandToLevel(m, lv, C.open.l, C.linked ? null : 'l', filter);
          if (!C.linked) {
            C.open.r = new Set();
            var xr = expandToLevel(m, lv, C.open.r, 'r', filter);
            if (C.lastLevel) {
              C.lastLevel = {
                level: Math.max(C.lastLevel.level, xr.level),
                capped: C.lastLevel.capped || xr.capped,
                rows: Math.max(C.lastLevel.rows, xr.rows),
                more: C.lastLevel.more || xr.more
              };
            }
          }
        } else {
          C.open.l.add('');
          if (!C.linked) C.open.r.add('');
        }
        relayout();
        SIDES.forEach(function (s) {
          var id = oldSel[s];
          C.sel[s] = id == null ? null : (C.rows[s].filter(function (n) { return n.id === id; })[0] || null);
          paint(s);
        });
      },
      resetExpansion: function () { C.resetNext = true; },
      setOptions: function (o) {
        if (o.linked !== undefined && o.linked !== C.linked) {
          C.linked = o.linked;
          if (C.findSpec) setTimeout(function () { setSearch(C.findSpec); }, 0);
          C.open.r = C.linked ? C.open.l : new Set(C.open.l);
          if (C.linked) C.sel.r = C.sel.l;
        }
        if (o.changesOnly !== undefined) C.changesOnly = !!o.changesOnly;
        if (o.sticky !== undefined) C.sticky = !!o.sticky;
        if (o.lineNumbers !== undefined) C.lineNumbers = !!o.lineNumbers;
        if (o.defaultLevel !== undefined) C.defaultLevel = o.defaultLevel;
        if (o.fontSize !== undefined) {
          var fs = Math.max(11, Math.min(24, Number(o.fontSize) || 12));
          C.fontSize = fs;
          C.rowH = rowHeightFor(fs);
        }
        relayout();
      },
      show: function (sideName, on) {
        var s = sideName === 'left' ? 'l' : 'r';
        on = !!on;
        if (C.shown[s] === on) return;
        C.shown[s] = on;
        var P = C.pane[s];
        if (P) {
          P.el.hidden = !on;
          P.host.classList.toggle('is-preview', on);
        }
        if (on) {
          relayout();
          var o = C.pane[s === 'l' ? 'r' : 'l'];
          if (C.linked && P && o && C.shown[s === 'l' ? 'r' : 'l']) P.scroll.scrollTop = o.scroll.scrollTop;
        }
      },
      isShown: function (sideName) { return C.shown[sideName === 'left' ? 'l' : 'r']; },
      /** The selected row of a panel, or null. */
      selected: function (sideName) { return C.sel[sideName === 'left' ? 'l' : 'r'] || null; },
      /** Jump to the next / previous difference. False when there is none. */
      next: function (dir) {
        if (!C.model) return false;
        var from = C.sel.l || C.sel.r;
        var t = nextChange(C.model, from, dir);
        if (!t) return false;
        reveal(t);
        return true;
      },
      reveal: reveal,
      setLevel: setLevel,
      /** {text, match: contains|exact|fuzzy, show: highlight|filter}; empty text clears. */
      setSearch: setSearch,
      findNext: function (dir) { return findStep(dir || 1); },
      /** The level the shown rows are open to, and whether a deeper one may exist. */
      level: currentLevel,
      stepLevel: stepLevel,
      expandRecursively: function (sideName, n) { expandRecursively(sideName === 'left' ? 'l' : 'r', n); },
      // Chrome's "Collapse children": everything below closes, the node stays open.
      collapseChildren: function (sideName, n) {
        var s = sideName === 'left' ? 'l' : 'r';
        collapseAll(n, C.open[s]);
        C.open[s].add(n.id);
        relayout();
      },
      focus: function (sideName) {
        var P = C.pane[sideName === 'left' ? 'l' : 'r'];
        if (P) P.scroll.focus({ preventScroll: true });
      },
      isLinked: function () { return C.linked; },
      relayout: relayout
    };
  }

  var api = {
    S: S,
    LIMITS: { PREVIEW_CHARS: PREVIEW_CHARS, BUCKET: BUCKET, AUTO_ROWS: AUTO_ROWS, AUTO_DEPTH: AUTO_DEPTH,
              EXPAND_ALL_MAX_ROWS: EXPAND_ALL_MAX_ROWS, ROW_H: ROW_H, DEFAULT_LEVEL: DEFAULT_LEVEL },
    rowHeightFor: rowHeightFor,
    resolveDefaultLevel: resolveDefaultLevel,
    summary: summary,
    keyLabel: keyLabel,
    token: token,
    bucketSize: bucketSize,
    createModel: createModel,
    kids: kids,
    status: status,
    valueOf: valueOf,
    openable: openable,
    visibleRows: visibleRows,
    autoExpand: autoExpand,
    expandAll: expandAll,
    expandToLevel: expandToLevel,
    compileQuery: compileQuery,
    matchRanges: matchRanges,
    createSearchWalk: createSearchWalk,
    nodeAt: nodeAt,
    pinnedScrollTop: pinnedScrollTop,
    levelOf: levelOf,
    openLevel: openLevel,
    collapseAll: collapseAll,
    pathOf: pathOf,
    nextChange: nextChange,
    walk: walk,
    createController: createController
  };
  if (typeof window !== 'undefined') window.JSONPreview = api;
})();
