/*
 * Regression suite for v6/utils/json_preview.js — the Preview tree model.
 *
 *   SUMMARY  — collapsed one-line previews follow Chrome DevTools'
 *              LocalJSONObject.description: 100 chars, ",…" at the first item
 *              that does not fit (hence "{,…}"), odd keys quoted, "↵" for
 *              newlines — and stay cheap on huge strings and deep chains.
 *   BUCKET   — arrays over 100 children group like Chrome and Firefox.
 *   PAIR     — keys pair by name, records by matchArray (the editors' and the
 *              Keys table's pairing); status agrees with KeyCompare under the
 *              app's ignore / tolerance / equivalence rules.
 *   ROWS     — linked rows align both sides (blank rows for one-sided nodes);
 *              unlinked rows show one side; Changes only hides equal rows.
 *   EXPAND   — Chrome's initial expansion, and Expand-all's 100,000-row cap.
 *   LEVEL    — expand to level N: buckets are not a level, whole levels within the cap.
 *   SEARCH   — terms, contains / exact / fuzzy, key paths, a sliced walk that
 *              counts past the kept hits, and hits back to tree nodes.
 *   NAV      — next / previous difference walks only the differences, wraps.
 *   PATH     — paths round-trip through KeyCompare.parsePath.
 *   REUSE    — the record collection takes pairing + status from JSONAlign's
 *              model without re-diffing a single record.
 *   SAFETY   — nothing is mutated; single-document mode marks nothing.
 *   PERF     — large inputs stay within interactive budgets.
 *
 * Run: node tests/json_preview.test.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const V6 = path.join(__dirname, '..', 'v6', 'utils');
const sandbox = { console };
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
sandbox.window = sandbox;
vm.createContext(sandbox);
for (const f of ['diff_ignore.js', 'value_equiv.js', 'json_align.js', 'key_compare.js', 'json_preview.js']) {
  vm.runInContext(fs.readFileSync(path.join(V6, f), 'utf8'), sandbox);
}
const P = sandbox.JSONPreview, K = sandbox.KeyCompare, A = sandbox.JSONAlign;
const DI = sandbox.DiffIgnore, E = sandbox.ValueEquiv;
const S = P.S;

let pass = 0, fail = 0;
const failures = [];
function check(group, name, ok, detail) {
  if (ok) { pass++; return; }
  fail++;
  failures.push(`${group} :: ${name}${detail ? '\n      ' + detail : ''}`);
}
const eqv = (group, name, got, want) =>
  check(group, name, got === want, `got ${JSON.stringify(got)}, want ${JSON.stringify(want)}`);

const RULES = { matchArray: A.matchArray };
const model = (l, r, rules) => P.createModel(
  l === undefined ? null : { value: l }, r === undefined ? null : { value: r }, { rules: rules || RULES });
const kid = (m, n, key) => P.kids(m, n).find((c) => c.key === key);
const label = (n) => n.kind === 'prop' ? n.key : n.kind === 'item' ? `${n.li === null ? '' : n.li}:${n.ri === null ? '' : n.ri}` : n.kind;

// ---- SUMMARY ---------------------------------------------------------------
eqv('SUMMARY', 'plain object', P.summary({ a: 1, b: 'x', c: true, d: null }), '{a: 1, b: "x", c: true, d: null}');
eqv('SUMMARY', 'array of values', P.summary([1, 2, 3]), '[1, 2, 3]');
eqv('SUMMARY', 'empty containers', P.summary({ a: {}, b: [] }), '{a: {}, b: []}');
eqv('SUMMARY', 'nested too long → {,…}', P.summary({ data: { k: 'x'.repeat(120) } }), '{data: {,…}}');
eqv('SUMMARY', 'first item too long → {,…}', P.summary({ k: 'x'.repeat(120) }), '{,…}');
eqv('SUMMARY', 'first array item too long → [,…]', P.summary(['y'.repeat(200), 1]), '[,…]');
eqv('SUMMARY', 'short nested summary fits', P.summary([{ x: 'y'.repeat(200) }]), '[{,…}]');
eqv('SUMMARY', 'newline as ↵', P.summary({ s: 'a\nb' }), '{s: "a↵b"}');
eqv('SUMMARY', 'odd keys quoted', P.summary({ '': 1, ' a': 2, 'b c': 3 }), '{"": 1, " a": 2, b c: 3}');
{
  const wide = {};
  for (let i = 0; i < 60; i++) wide['key' + i] = i;
  const s = P.summary(wide);
  check('SUMMARY', 'wide object cut at 100 chars with ,…', s.endsWith(',…}') && s.length <= 103, s);
}
{
  let deep = 1;
  for (let i = 0; i < 20000; i++) deep = { a: deep };
  let s, err = null;
  const t0 = Date.now();
  try { s = P.summary(deep); } catch (e) { err = e; }
  check('SUMMARY', '20,000-deep chain: no stack overflow, fast', !err && /^\{.*\}$/.test(s) && s.length <= 103 && Date.now() - t0 < 50,
    err ? err.message : s);
}
{
  const big = { s: 'z'.repeat(10 * 1024 * 1024), n: 1 };
  const t0 = Date.now();
  const s = P.summary(big);
  check('SUMMARY', '10 MB string: bounded work', s === '{,…}' && Date.now() - t0 < 20, `${s} ${Date.now() - t0} ms`);
}
eqv('SUMMARY', 'keyLabel plain', P.keyLabel('throughput_ratio'), 'throughput_ratio');
eqv('SUMMARY', 'token caps long strings', P.token('abcdef', 3), '"abc…');

// ---- BUCKET ----------------------------------------------------------------
for (const [n, want] of [[1, 1], [100, 100], [101, 100], [250, 100], [10000, 100], [10001, 10000],
                         [50000, 10000], [1000000, 10000], [1000001, 1000000]]) {
  eqv('BUCKET', `size for ${n}`, P.bucketSize(n), want);
}
{
  const a = Array.from({ length: 250 }, (_, i) => i);
  const b = a.slice(); b[180] = -1;
  const m = model(a, b);
  const ks = P.kids(m, m.root);
  eqv('BUCKET', '250 items → 3 buckets', ks.length, 3);
  eqv('BUCKET', 'last bucket ends at 249', `${ks[2].lo[0]}…${ks[2].hi[0]}`, '200…249');
  eqv('BUCKET', 'unchanged bucket equal', P.status(m, ks[0]), S.EQUAL);
  eqv('BUCKET', 'bucket holding the change is marked', P.status(m, ks[1]), S.CHANGED);
  eqv('BUCKET', 'a bucket opens into 100 items', P.kids(m, ks[1]).length, 100);
  const big = Array.from({ length: 50000 }, (_, i) => i);
  const mb = model(big, big.slice());
  const top = P.kids(mb, mb.root);
  eqv('BUCKET', '50,000 → 5 buckets', top.length, 5);
  eqv('BUCKET', '10,000-bucket → 100 buckets', P.kids(mb, top[0]).length, 100);
  eqv('BUCKET', '…of 100 items', P.kids(mb, P.kids(mb, top[0])[3]).length, 100);
}

// ---- PAIR ------------------------------------------------------------------
{
  const L = { a: 1, b: { c: 2, d: 3 }, e: [1, 2, 3], only: 1 };
  const R = { a: 1, b: { c: 2, d: 4 }, e: [1, 2, 3], extra: true };
  const m = model(L, R);
  const ks = P.kids(m, m.root);
  eqv('PAIR', 'keyOrder: right-only key after its predecessor', ks.map(label).join(','), 'a,b,e,extra,only');
  eqv('PAIR', 'equal value', P.status(m, ks[0]), S.EQUAL);
  eqv('PAIR', 'object holding a change', P.status(m, ks[1]), S.CHANGED);
  eqv('PAIR', 'changed leaf', P.status(m, kid(m, ks[1], 'd')), S.CHANGED);
  eqv('PAIR', 'equal leaf inside', P.status(m, kid(m, ks[1], 'c')), S.EQUAL);
  eqv('PAIR', 'equal array', P.status(m, ks[2]), S.EQUAL);
  eqv('PAIR', 'right only', P.status(m, ks[3]), S.RIGHT);
  eqv('PAIR', 'left only', P.status(m, ks[4]), S.LEFT);
  eqv('PAIR', 'root status', P.status(m, m.root), S.CHANGED);

  const ign = DI.makePredicate(DI.makeMatcher(DI.parsePatterns(['d'])), 'key');
  const mi = model(L, R, { ignore: ign, matchArray: A.matchArray });
  const bi = kid(mi, mi.root, 'b');
  eqv('PAIR', 'ignored key → parent equal', P.status(mi, bi), S.EQUAL);
  eqv('PAIR', 'ignored key itself', P.status(mi, kid(mi, bi, 'd')), S.IGNORED);

  const mt = model({ x: 1.0001 }, { x: 1.0002 }, { numTol: 0.001, matchArray: A.matchArray });
  eqv('PAIR', 'numeric tolerance', P.status(mt, mt.root), S.EQUAL);

  const canon = E.make({ enabled: true, groups: [{ name: 'Missing', values: ['NaN', 'null'], on: true }] });
  const me = model({ a: 'NaN', s: 1 }, { a: null, s: 2 }, { equiv: canon, matchArray: A.matchArray });
  eqv('PAIR', 'equivalent values', P.status(me, kid(me, me.root, 'a')), S.EQUAL);
  eqv('PAIR', '…the other field still differs', P.status(me, kid(me, me.root, 's')), S.CHANGED);

  // Agreement with the Keys table on every leaf.
  const res = K.compare(L, R, RULES);
  const want = {};
  for (const r of res.rows) want[r.path] = r.status;
  const got = {};
  const map = { [S.EQUAL]: 'equal', [S.CHANGED]: 'changed', [S.LEFT]: 'leftOnly', [S.RIGHT]: 'rightOnly' };
  P.walk(m, (n) => {
    const isLeaf = n.kind !== 'root' && n.kind !== 'bucket' &&
      !(n.l !== null && typeof n.l === 'object' && n.hasL && n.r !== null && typeof n.r === 'object' && n.hasR);
    const st = P.status(m, n);
    if (isLeaf || st === S.LEFT || st === S.RIGHT) { got[P.pathOf(n, n.hasL ? 'l' : 'r', K)] = map[st]; return false; }
    if (n.kind !== 'root' && st === S.EQUAL) return false;
    return true;
  });
  for (const p of Object.keys(want)) {
    if (want[p] === 'equal' && got[p] === undefined) continue;   // equal subtrees are not entered
    eqv('PAIR', `agrees with Keys table at ${p}`, got[p], want[p]);
  }
}
{
  // Records pair by id (matchArray) — removed, changed, added.
  const L = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }, { id: 3, v: 'c' }, { id: 4, v: 'd' }];
  const R = [{ id: 1, v: 'a' }, { id: 3, v: 'C' }, { id: 4, v: 'd' }, { id: 5, v: 'e' }];
  const m = model(L, R);
  const ks = P.kids(m, m.root);
  eqv('PAIR', 'records paired by id', ks.map(label).join(','), '0:0,1:,2:1,3:2,:3');
  eqv('PAIR', 'record statuses', ks.map((n) => P.status(m, n)).join(','),
      [S.EQUAL, S.LEFT, S.CHANGED, S.EQUAL, S.RIGHT].join(','));
  const tm = model({ a: { x: 1 } }, { a: 'str' });
  const ta = kid(tm, tm.root, 'a');
  eqv('PAIR', 'type change marked changed', P.status(tm, ta), S.CHANGED);
  eqv('PAIR', 'its children are one-sided', P.kids(tm, ta).map((n) => P.status(tm, n)).join(','), String(S.LEFT));
}

// ---- ROWS ------------------------------------------------------------------
{
  const L = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }, { id: 3, v: 'c' }, { id: 4, v: 'd' }];
  const R = [{ id: 1, v: 'a' }, { id: 3, v: 'C' }, { id: 4, v: 'd' }, { id: 5, v: 'e' }];
  const m = model(L, R);
  const open = new Set(['']);
  const linked = P.visibleRows(m, { side: null, open, changesOnly: false });
  eqv('ROWS', 'linked: one row per pair', linked.length, 6);
  const left = P.visibleRows(m, { side: 'l', open, changesOnly: false });
  const right = P.visibleRows(m, { side: 'r', open, changesOnly: false });
  eqv('ROWS', 'unlinked left: no added record', left.length, 5);
  eqv('ROWS', 'unlinked right: no removed record', right.length, 5);
  const ch = P.visibleRows(m, { side: null, open, changesOnly: true });
  eqv('ROWS', 'changes only: equal records hidden', ch.slice(1).map(label).join(','), '1:,2:1,:3');
  const third = P.kids(m, m.root)[2];
  open.add(third.id);
  const ch2 = P.visibleRows(m, { side: null, open, changesOnly: true });
  eqv('ROWS', 'changes only inside a record: only the changed field', ch2.map(label).join(','), 'root,1:,2:1,v,:3');
}

// ---- EXPAND ----------------------------------------------------------------
{
  const m = model({ data: { user: { name: 'x', age: 3, tags: ['a'] } } }, undefined);
  const open = new Set();
  P.autoExpand(m, open, null);
  const rows = P.visibleRows(m, { side: null, open, changesOnly: false });
  eqv('EXPAND', 'wrapper chain unwrapped (a lone array too, as Chrome)', rows.map(label).join(','), 'root,data,user,name,age,tags,0:');

  const wide = {};
  for (let i = 0; i < 50; i++) wide['k' + i] = { a: i, b: [i] };
  const mw = model(wide, undefined);
  const ow = new Set();
  P.autoExpand(mw, ow, null);
  eqv('EXPAND', 'over the 30-row budget: root only', [...ow].length, 1);

  const small = { a: { x: 1 }, b: { y: 2 }, c: [1, 2] };
  const ms = model(small, undefined);
  const os = new Set();
  P.autoExpand(ms, os, null);
  eqv('EXPAND', 'a level that fits opens whole', P.visibleRows(ms, { side: null, open: os, changesOnly: false }).length, 8);

  // A long array opens to its buckets, so it costs 3 rows of the budget, not 250.
  const bucketed = { meta: { v: 1, w: 2 }, users: Array.from({ length: 250 }, (_, i) => ({ id: i })), n: 1 };
  const mb = model(bucketed, undefined);
  const ob = new Set();
  P.autoExpand(mb, ob, null);
  eqv('EXPAND', 'a bucketed array counts its buckets', P.visibleRows(mb, { side: null, open: ob, changesOnly: false }).map(label).join(','),
    'root,meta,v,w,users,bucket,bucket,bucket,n');

  const many = Array.from({ length: 1000 }, (_, i) => ({ i, a: { b: i } }));
  const mm = model(many, undefined);
  const om = new Set();
  const res = P.expandAll(mm, mm.root, om, null, null, 500);
  check('EXPAND', 'expand all stops at the cap', res.capped && res.rows <= 500, JSON.stringify(res));
  const r2 = P.expandAll(mm, mm.root, new Set(), null, null);
  check('EXPAND', 'expand all under the default cap is complete', !r2.capped, JSON.stringify(r2));
  P.collapseAll(mm.root, om);
  eqv('EXPAND', 'collapse all empties the set', om.size, 0);
}

// ---- LEVEL -----------------------------------------------------------------
{
  const doc = { a: { b: { c: { d: 1 } } }, list: Array.from({ length: 150 }, (_, i) => ({ id: i, x: { y: i } })), n: 1 };
  const m = model(doc, undefined);
  const rowsAt = (open) => P.visibleRows(m, { side: null, open, changesOnly: false });
  const open = new Set();

  let r = P.expandToLevel(m, 1, open, null, null);
  eqv('LEVEL', 'level 1: the root\'s own keys', rowsAt(open).map(label).join(','), 'root,a,list,n');
  check('LEVEL', 'level 1 says a deeper level exists', r.level === 1 && r.more && !r.capped, JSON.stringify(r));
  eqv('LEVEL', 'openLevel reads it back', P.openLevel(rowsAt(open), open), 1);

  r = P.expandToLevel(m, 2, open, null, null);
  const two = rowsAt(open).map(label);
  // Buckets are not a level: the array's buckets AND their items open at level 2.
  check('LEVEL', 'level 2 opens a, the list with its buckets and items', two.includes('b') && two.includes('bucket') &&
    two.filter((l) => /^\d+:$/.test(l)).length === 150 && !two.includes('id'), two.slice(0, 12).join(','));
  eqv('LEVEL', 'level 2 reads back as 2', P.openLevel(rowsAt(open), open), 2);

  r = P.expandToLevel(m, 1, open, null, null);
  eqv('LEVEL', 'stepping down closes the deeper level', rowsAt(open).length, 4);

  r = P.expandToLevel(m, 99, open, null, null);
  check('LEVEL', 'past the deepest level: everything open, no more', !r.more && !r.capped && r.level === 4, JSON.stringify(r));

  const big = model(Array.from({ length: 3000 }, (_, i) => ({ i, a: { b: i, c: i } })), undefined);
  const ob = new Set();
  r = P.expandToLevel(big, 3, ob, null, null, 5000);
  check('LEVEL', 'a level over the cap is not opened by half', r.capped && r.level === 1, JSON.stringify(r));
  check('LEVEL', 'capped: the levels below the cap stay open', P.openLevel(P.visibleRows(big, { side: null, open: ob, changesOnly: false }), ob) === 1, '');

  // Changes only: a level opens only changed branches.
  const mc = model({ same: { x: 1 }, diff: { x: 1, y: 2 } }, { same: { x: 1 }, diff: { x: 1, y: 3 } });
  const oc = new Set();
  const changed = (c) => { const st = P.status(mc, c); return st !== S.EQUAL && st !== S.IGNORED; };
  P.expandToLevel(mc, 2, oc, null, changed);
  check('LEVEL', 'changes only: equal branches stay closed', oc.has(P.kids(mc, mc.root).find((c) => c.key === 'diff').id) &&
    !oc.has(P.kids(mc, mc.root).find((c) => c.key === 'same').id), [...oc].join(' | '));
}

// ---- NAV -------------------------------------------------------------------
{
  const L = [{ id: 1, v: 'a' }, { id: 2, v: 'b' }, { id: 3, v: 'c', w: 1 }, { id: 4, v: 'd' }];
  const R = [{ id: 1, v: 'a' }, { id: 3, v: 'C', w: 1 }, { id: 4, v: 'd' }, { id: 5, v: 'e' }];
  const m = model(L, R);
  const seq = [];
  let at = null;
  for (let i = 0; i < 4; i++) { at = P.nextChange(m, at, 1); seq.push(P.pathOf(at, at.hasL ? 'l' : 'r', K)); }
  eqv('NAV', 'next walks differences in order and wraps', seq.join(' '), '[1] [2].v [3] [1]');
  const back = P.nextChange(m, at, -1);
  eqv('NAV', 'previous from the first wraps to the last', P.pathOf(back, 'r', K), '[3]');
  const prev = P.nextChange(m, back, -1);
  eqv('NAV', 'previous', P.pathOf(prev, 'l', K), '[2].v');
  eqv('NAV', 'no differences → null', P.nextChange(model({ a: 1 }, { a: 1 }), null, 1), null);
  eqv('NAV', 'single document → null', P.nextChange(model({ a: 1 }, undefined), null, 1), null);
}

// ---- SEARCH ----------------------------------------------------------------
{
  const q = P.compileQuery('user, city , a.b, 1.5,', 'contains');
  eqv('SEARCH', 'terms split on commas, blanks dropped', q.terms.map((x) => x.text).join('|'), 'user|city|a.b|1.5');
  eqv('SEARCH', 'each term its own colour', q.terms.map((x) => x.color).join(), '0,1,2,3');
  eqv('SEARCH', 'a dotted term is also a key path', JSON.stringify(q.terms[2].parts), '["a","b"]');
  eqv('SEARCH', 'a number is not a path', q.terms[3].parts, null);
  eqv('SEARCH', 'empty query → null', P.compileQuery(' , ', 'contains'), null);
  eqv('SEARCH', 'unknown match → contains', P.compileQuery('x', 'nope').match, 'contains');
  const term = (x) => ({ text: x, lower: x.toLowerCase() });
  eqv('SEARCH', 'contains: any case, every occurrence', JSON.stringify(P.matchRanges(term('ab'), 'xABab', 'contains')), '[[1,3],[3,5]]');
  eqv('SEARCH', 'exact: whole string, case kept', JSON.stringify([P.matchRanges(term('Paris'), 'Paris', 'exact'),
    P.matchRanges(term('paris'), 'Paris', 'exact'), P.matchRanges(term('Pari'), 'Paris', 'exact')]), '[[[0,5]],null,null]');
  eqv('SEARCH', 'fuzzy: letters in order, runs merged', JSON.stringify(P.matchRanges(term('nyc'), 'New York City', 'fuzzy')), '[[0,1],[4,5],[9,10]]');
  eqv('SEARCH', 'fuzzy: too far apart → no match', P.matchRanges(term('ab'), 'a' + ' '.repeat(40) + 'b', 'fuzzy'), null);
  eqv('SEARCH', 'fuzzy: finds a later, tighter window', JSON.stringify(P.matchRanges(term('ab'), 'a' + ' '.repeat(40) + 'ab', 'fuzzy')), '[[41,43]]');
  const t0 = Date.now();
  P.matchRanges(term('ab'), 'a'.repeat(200000) + 'b', 'fuzzy');
  check('SEARCH', `fuzzy stays linear on 200k chars (${Date.now() - t0} ms)`, Date.now() - t0 < 200);

  const doc = { users: [{ name: 'Ann', city: 'Paris' }, { name: 'Bob', city: 'Rome', tags: ['paris'] }], note: 'users.name' };
  const run = (text, match, budget, skip, root) => {
    const qq = P.compileQuery(text, match);
    const out = { hits: [], counts: qq.terms.map(() => 0), total: 0, capped: false };
    const w = P.createSearchWalk(root === undefined ? doc : root, 'l', qq, out, skip || null);
    let steps = 0;
    while (!w.step(budget || 1e9)) steps++;
    out.steps = steps;
    return out;
  };
  const segs = (o) => o.hits.map((h) => h.segs.join('/') + '=' + h.terms.join('+')).join(' ');
  const c = run('paris, name', 'contains');
  eqv('SEARCH', 'contains: values and keys, per term', segs(c), 'users/0/name=1 users/0/city=0 users/1/name=1 users/1/tags/0=0 note=1');
  eqv('SEARCH', 'counts per term', c.counts.join(), '2,3');
  const e = run('Paris, name', 'exact');
  eqv('SEARCH', 'exact: whole value / whole key', segs(e), 'users/0/name=1 users/0/city=0 users/1/name=1');
  eqv('SEARCH', 'fuzzy', segs(run('prs', 'fuzzy')), 'users/0/city=0 users/1/tags/0=0');
  eqv('SEARCH', 'a dotted term matches the key path (indices skipped) and the text',
    segs(run('users.name', 'contains')), 'users/0/name=0 users/1/name=0 note=0');
  eqv('SEARCH', 'one path matching two terms is one hit', run('ann, name', 'contains').total, 3 + 0);
  const sliced = run('paris, name', 'contains', 1);
  eqv('SEARCH', 'a slice at a time: same hits', segs(sliced), segs(c));
  check('SEARCH', 'a slice at a time: really sliced', sliced.steps > 5, `steps ${sliced.steps}`);
  eqv('SEARCH', 'skip drops a hit from hits and counts', run('paris', 'contains', 0, (p) => p[0] === 'users' && p[1] === 1).total, 1);
  eqv('SEARCH', 'a primitive root', segs(run('par', 'contains', 0, null, 'Paris')), '=0');
  const many = Array.from({ length: 10050 }, (_, i) => ({ v: 'hit' + i }));
  const cap = run('hit', 'contains', 0, null, many);
  eqv('SEARCH', 'hits kept up to 10,000, counted past it', [cap.hits.length, cap.total, cap.capped].join(), '10000,10050,true');

  // nodeAt: paths from the walk back to pair nodes, through buckets, either side.
  const L = Array.from({ length: 250 }, (_, i) => ({ id: i, name: 'n' + i }));
  const R = [{ id: -1, name: 'new' }].concat(L.map((x) => ({ ...x })));
  const m = model(L, R);
  const a = P.nodeAt(m, 'l', [150, 'name']), b = P.nodeAt(m, 'r', [151, 'name']);
  check('SEARCH', 'nodeAt finds the node through a bucket', a && a.key === 'name' && a.parent.li === 150);
  check('SEARCH', 'nodeAt by right index reaches the same pair', a === b);
  eqv('SEARCH', 'nodeAt: a missing path → null', P.nodeAt(m, 'l', [150, 'nope']), null);
  eqv('SEARCH', 'nodeAt: one-sided item on its own side only', [!!P.nodeAt(m, 'r', [0, 'name']), P.nodeAt(m, 'l', [999])].join(), 'true,');
}

// ---- PATH ------------------------------------------------------------------
{
  const L = { 'x y': [{ id: 1 }, { 'a.b': { c: [5] } }], plain: { deep: 1 } };
  const m = model(L, undefined);
  const xy = kid(m, m.root, 'x y');
  const item = P.kids(m, xy)[1];
  const ab = kid(m, item, 'a.b');
  const c = kid(m, ab, 'c');
  const five = P.kids(m, c)[0];
  const p = P.pathOf(five, 'l', K);
  eqv('PATH', 'quoted segments', p, '["x y"][1]["a.b"].c[0]');
  eqv('PATH', 'round-trips through parsePath', JSON.stringify(K.parsePath(p)), JSON.stringify(['x y', 1, 'a.b', 'c', 0]));
  eqv('PATH', 'identifier keys dotted', P.pathOf(kid(m, kid(m, m.root, 'plain'), 'deep'), 'l', K), 'plain.deep');
  const big = Array.from({ length: 500 }, (_, i) => ({ i }));
  const mb = model(big, undefined);
  const inBucket = P.kids(mb, P.kids(mb, mb.root)[3])[7];
  eqv('PATH', 'buckets are not part of the path', P.pathOf(inBucket, 'l', K), '[307]');
}

// ---- REUSE -----------------------------------------------------------------
{
  const L = Array.from({ length: 3000 }, (_, i) => ({ id: i, name: 'n' + i, v: i }));
  const R = L.map((r) => ({ ...r }));
  R[10].v = -1; R.splice(20, 1); R.push({ id: 9999, name: 'new', v: 0 });
  const h = A.prepare(JSON.stringify(L), JSON.stringify(R), {});
  check('REUSE', 'JSONAlign handle exposes the parsed pair', h.ok && Array.isArray(h.roots.a) && h.roots.b.length === 3000);
  let calls = 0;
  const KC = Object.assign({}, K, { differs: (...a) => { calls++; return K.differs(...a); } });
  const m = P.createModel({ value: h.roots.a }, { value: h.roots.b },
    { rules: RULES, keyCompare: KC, collection: { path: h.model.path, items: h.model.items } });
  const all = [];
  for (const b of P.kids(m, m.root)) for (const it of P.kids(m, b)) all.push(P.status(m, it));
  P.kids(m, m.root).forEach((b) => P.status(m, b));
  eqv('REUSE', 'no record re-diffed', calls, 0);
  eqv('REUSE', 'statuses from the model', [S.CHANGED, S.LEFT, S.RIGHT].map((s) => all.filter((x) => x === s).length).join(','), '1,1,1');

  const env = { meta: { v: 1 }, data: L };
  const env2 = { meta: { v: 2 }, data: R };
  const he = A.prepare(JSON.stringify(env), JSON.stringify(env2), {});
  calls = 0;
  const me = P.createModel({ value: he.roots.a }, { value: he.roots.b },
    { rules: RULES, keyCompare: KC, collection: { path: he.model.path, items: he.model.items } });
  const data = kid(me, me.root, 'data');
  P.kids(me, data).forEach((b) => P.status(me, b));
  eqv('REUSE', 'envelope {data:[…]}: collection found by path', calls, 0);
}

// ---- SAFETY ----------------------------------------------------------------
{
  const freeze = (o) => { if (o && typeof o === 'object') { Object.freeze(o); Object.values(o).forEach(freeze); } return o; };
  const L = freeze({ a: [1, 2, { b: 3 }], c: { d: 'x' }, arr: Array.from({ length: 300 }, (_, i) => i) });
  const R = freeze({ a: [1, 2, { b: 4 }], c: { d: 'y' }, arr: Array.from({ length: 300 }, (_, i) => i + (i === 150)) });
  let err = null;
  try {
    const m = model(L, R);
    const open = new Set();
    P.expandAll(m, m.root, open, null, null);
    P.visibleRows(m, { side: null, open, changesOnly: true });
    let at = null;
    for (let i = 0; i < 5; i++) at = P.nextChange(m, at, 1);
  } catch (e) { err = e; }
  check('SAFETY', 'frozen inputs: nothing mutated', !err, err && err.message);
  const m1 = model(L, undefined);
  const open = new Set();
  P.expandAll(m1, m1.root, open, null, null);
  const rows = P.visibleRows(m1, { side: null, open, changesOnly: false });
  check('SAFETY', 'single document: no marks', rows.every((n) => P.status(m1, n) === S.NONE));
}

// ---- PERF ------------------------------------------------------------------
{
  const N = 20000;
  const L = Array.from({ length: N }, (_, i) => {
    const r = { id: 'r' + i };
    for (let c = 0; c < 20; c++) r['col' + c] = (i * 31 + c) % 997;
    return r;
  });
  const R = L.map((r, i) => (i % 50 === 0 ? { ...r, col3: -1 } : { ...r }));
  const t0 = Date.now();
  const m = model(L, R);
  const open = new Set();
  P.autoExpand(m, open, null);
  P.visibleRows(m, { side: null, open, changesOnly: false });
  const t1 = Date.now();
  P.kids(m, m.root).forEach((b) => P.status(m, b));
  const t2 = Date.now();
  let at = null;
  for (let i = 0; i < 50; i++) at = P.nextChange(m, at, 1);
  const t3 = Date.now();
  check('PERF', `${N} × 21 records: model + first rows (${t1 - t0} ms)`, t1 - t0 < 1500);
  check('PERF', `all bucket statuses (${t2 - t1} ms)`, t2 - t1 < 1500);
  check('PERF', `50 × next difference (${t3 - t2} ms)`, t3 - t2 < 500);
  const r2 = P.expandAll(m, m.root, open, null, null);
  const t4 = Date.now();
  const rows = P.visibleRows(m, { side: null, open, changesOnly: false });
  const t5 = Date.now();
  check('PERF', `expand all → ${rows.length} rows (${t5 - t3} ms), capped=${r2.capped}`, t5 - t3 < 2000);
  console.log(`  perf: model+rows ${t1 - t0} ms · bucket statuses ${t2 - t1} ms · 50 nexts ${t3 - t2} ms · ` +
              `expand all ${t4 - t3} ms · ${rows.length} rows flattened ${t5 - t4} ms`);
}

// Pinned parent rows: a click lands the row k rows below the top (under its
// k pinned parents), never under them; clamped at the top of the tree.
{
  check('PINNED', 'depth 0 lands at its own row', P.pinnedScrollTop(10, 0) === 180);
  check('PINNED', 'depth 2 lands two rows lower than the top', P.pinnedScrollTop(10, 2) === 144);
  check('PINNED', 'clamped at 0', P.pinnedScrollTop(1, 3) === 0);
  check('PINNED', 'respects custom row height for larger font', P.pinnedScrollTop(10, 2, 24) === 192);
}

// Default expand level (default 6, no upper cap) and unified font-size row height.
{
  eqv('CONFIG', 'DEFAULT_LEVEL is 6', P.LIMITS.DEFAULT_LEVEL, 6);
  eqv('CONFIG', 'resolveDefaultLevel null → 6', P.resolveDefaultLevel(null), 6);
  eqv('CONFIG', 'resolveDefaultLevel all → Infinity', P.resolveDefaultLevel('all'), Infinity);
  eqv('CONFIG', 'resolveDefaultLevel 3 → 3', P.resolveDefaultLevel('3'), 3);
  eqv('CONFIG', 'resolveDefaultLevel 12 stays 12 (no cap)', P.resolveDefaultLevel(12), 12);
  eqv('CONFIG', 'resolveDefaultLevel clamps < 1', P.resolveDefaultLevel(0), 1);
  eqv('CONFIG', 'rowHeightFor default 12px → 18px', P.rowHeightFor(12), 18);
  eqv('CONFIG', 'rowHeightFor 16px → 24px', P.rowHeightFor(16), 24);

  // 12-level deep document expands past level 6 when requested.
  let deepL = { leaf: 1 }, deepR = { leaf: 2 };
  for (let d = 0; d < 11; d++) { deepL = { nested: deepL }; deepR = { nested: deepR }; }
  const md = model(deepL, deepR);
  const od = new Set();
  const r6 = P.expandToLevel(md, 6, od, null, null);
  check('CONFIG', '12-level doc at default level 6 reports more=true', r6.level === 6 && r6.more, JSON.stringify(r6));
  const rAll = P.expandToLevel(md, Infinity, od, null, null);
  check('CONFIG', '12-level doc expands all 12 levels without cap', rAll.level === 12 && !rAll.more, JSON.stringify(rAll));
}

console.log(`\njson_preview: ${pass} passed, ${fail} failed`);
if (failures.length) {
  console.log('\nFailures:\n  ' + failures.join('\n  '));
  process.exit(1);
}
