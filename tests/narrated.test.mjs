// Narrated outlines' "Build my audio" (scripts/lib/narrated.mjs): the site's copy of each narrated page lists every
// narrated outline, so its builder can queue picks from any of them; the files under content/ stay as generated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { narratedInfo, injectNarratedMix, ruleRefs, refFit, practiceFor, injectNarratedPractice, questionHash, readPracticePins, checklistInfo, readChecklistPins, checklistPractice, injectChecklistSite, CHECKLIST_PINS_FORMAT } from '../scripts/lib/narrated.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(ROOT, 'dist');
const built = fs.existsSync(path.join(DIST, 'api', 'catalog.json'));

const page = (data) => `<!doctype html><html><body><main></main>\n<script type="application/json" id="nr-data">${JSON.stringify(data)}</script>\n<script>/* player */</script></body></html>`;

test('narratedInfo reads the key and title, and ignores pages that are not narrated outlines', () => {
  assert.deepEqual(narratedInfo(page({ key: 'narrated:k-x', title: 'X Rules to Recite', boxes: [] })), { key: 'narrated:k-x', title: 'X Rules to Recite' });
  assert.equal(narratedInfo('<html><body>plain</body></html>'), null);
  assert.equal(narratedInfo('<script type="application/json" id="nr-data">{not json</script>'), null);
  assert.equal(narratedInfo(page({ title: 'no key', boxes: [] })), null);
});

test('injectNarratedMix adds the list before the page data, escaped so it cannot close the script', () => {
  const html = page({ key: 'narrated:k-x', title: 'X', boxes: [] });
  const out = injectNarratedMix(html, [{ key: 'narrated:k-x', title: 'X </script><b>', course: 'C', url: 'x.html' }]);
  const at = out.indexOf('id="nr-mix"');
  assert.ok(at > 0 && at < out.indexOf('id="nr-data"'));
  const json = /<script type="application\/json" id="nr-mix">([^<]*)<\/script>/.exec(out)[1];
  assert.deepEqual(JSON.parse(json).outlines[0].title, 'X </script><b>');
  assert.equal(narratedInfo(out).key, 'narrated:k-x');
  assert.equal(injectNarratedMix('<html></html>', []), '<html></html>');
});

test('content/ narrated pages carry what a mix needs, and no site list', () => {
  for (const dir of fs.readdirSync(path.join(ROOT, 'content'))) {
    const file = path.join(ROOT, 'content', dir, 'subject.json');
    if (!fs.existsSync(file)) continue;
    for (const [name, meta] of Object.entries(JSON.parse(fs.readFileSync(file, 'utf8')).documents || {})) {
      if (!meta.media || !/\.html$/i.test(name)) continue;
      const html = fs.readFileSync(path.join(ROOT, 'content', dir, name), 'utf8');
      if (checklistInfo(html)) continue; // a narrated checklist: see its own tests below
      const m = /<script type="application\/json" id="nr-data">([\s\S]*?)<\/script>/.exec(html);
      assert.ok(m, `${dir}/${name}: no nr-data`);
      const D = JSON.parse(m[1]);
      assert.ok(D.accent && D.accent.light && D.accent.dark, `${dir}/${name}: no accent`);
      assert.ok(D.boxes.filter((b) => b.k === 'r').every((b) => b.rid), `${dir}/${name}: a rule without a rid`);
      assert.equal(new Set(D.boxes.filter((b) => b.k === 'r').map((b) => b.rid)).size, D.boxes.filter((b) => b.k === 'r').length, `${dir}/${name}: duplicate rids`);
      assert.doesNotMatch(html, /id="nr-mix"/, `${dir}/${name}: the site list belongs only in the served copy`);
      assert.match(html, /id="nr-build"/, `${dir}/${name}: no Build my audio panel`);
      assert.match(html, /data-act="loop"/, `${dir}/${name}: no Loop control`);
      assert.match(html, /id="nr-practice-bar"/, `${dir}/${name}: no Practice this bar`);
      assert.match(html, /id="nr-quiz"[^>]*role="dialog"/, `${dir}/${name}: no practice popup`);
      assert.match(html, /id="nr-pqd"/, `${dir}/${name}: no Practice menu`);
      assert.equal((html.match(/<div class="nr-qm" role="group"/g) || []).length, 2, `${dir}/${name}: Quiz me as I go belongs on the start screen and in the Practice menu`);
      assert.match(html, /data-act="quiz-go"/, `${dir}/${name}: no Continue for a quiz stop`);
      assert.doesNotMatch(html, /id="nr-practice"/, `${dir}/${name}: the practice list belongs only in the served copy`);
    }
  }
});

test('the site copy of each narrated page lists every narrated outline with working relative links', { skip: !built && 'run npm run build first' }, () => {
  const files = fs.readdirSync(path.join(DIST, 'files'), { recursive: true }).filter((f) => /-narrated\.html$/.test(String(f)))
    .filter((f) => !checklistInfo(fs.readFileSync(path.join(DIST, 'files', String(f)), 'utf8')));
  assert.ok(files.length >= 1, 'no narrated pages in dist/files');
  for (const f of files) {
    const at = path.join(DIST, 'files', String(f));
    const html = fs.readFileSync(at, 'utf8');
    const m = /<script type="application\/json" id="nr-mix">([^<]*)<\/script>/.exec(html);
    assert.ok(m, `${f}: no nr-mix list`);
    const { outlines } = JSON.parse(m[1]);
    assert.equal(outlines.length, files.length, `${f}: lists ${outlines.length} of ${files.length} narrated outlines`);
    assert.ok(outlines.some((o) => o.key === narratedInfo(html).key), `${f}: doesn't list itself`);
    for (const o of outlines) {
      assert.ok(!o.url.startsWith('/') && !/^[a-z]+:/i.test(o.url), `${f}: ${o.url} is not relative`);
      assert.ok(fs.existsSync(path.join(path.dirname(at), o.url)), `${f}: ${o.url} doesn't exist`);
      assert.ok(o.course && o.title, `${f}: ${o.url} has no course or title`);
    }
  }
});

// "Practice this": which of a course's questions go with each card.
test('ruleRefs reads rule numbers, sections and ranges, and skips years and short numbers', () => {
  const r = (t) => ruleRefs(t).map((p) => p.join('|'));
  assert.deepEqual(r('FRE 404(b)(2)'), ['404|b|2']);
  assert.deepEqual(r('Rule 801(d)(2)(E) and Bourjaily'), ['801|d|2|e']);
  assert.deepEqual(r('FRE 601–603, 605, 606(a)'), ['601', '602', '603', '605', '606|a']);
  assert.deepEqual(r('Rules 413-415'), ['413', '414', '415']);
  assert.deepEqual(r('403 · 609 · 412 · 703'), ['403', '609', '412', '703']);
  assert.deepEqual(r('Buyer\'s damages (§§ 2-712, 2-713) · § 2A-103(1)(g)'), ['2-712', '2-713', '2a-103|1|g']);
  assert.deepEqual(r('Seller\'s damages (§§ 2-708 to 2-710)'), ['2-708', '2-709', '2-710']);
  assert.deepEqual(r('§ 2-102(2) (2022)'), ['2-102|2']);
  assert.deepEqual(r('2022 · 6–3'), []);
  assert.deepEqual(r('Wks 2–3 · Ch. 11 · Week 14 · Class 1 slides'), []);
  assert.deepEqual(r('Rule 613(b) (2024): timing'), ['613|b']);
});

test('refFit prefers the closest rule number', () => {
  assert.equal(refFit(['404', 'b', '2'], ['404', 'a', '1']), 0);
  assert.equal(refFit(['405'], ['404']), 0);
  assert.ok(refFit(['404', 'b', '2'], ['404', 'b']) > refFit(['404', 'b', '2'], ['404']));
  assert.ok(refFit(['2-207'], ['2-207']) > refFit(['2-207'], ['2-207', '1']));
  assert.ok(refFit(['410'], ['410', 'a']) > 0);
});

const card = (b) => `<article class="nr-card rule" id="${b.id}" data-rid="${b.rid}" hidden><header>${b.cite} ${b.title}</header><div class="r-body"><p>${b.body}</p></div></article>`;
function narratedPage(rules) {
  const boxes = [{ k: 'o', t: 0, end: 1, id: 'nb-0' }, { k: 's', t: 1, end: 2, id: 'nb-1', s: 0 }];
  rules.forEach((r, i) => boxes.push({ k: 'r', t: 2 + i, end: 3 + i, id: `nb-${i + 2}`, s: 0, ...r }));
  const data = { key: 'narrated:k-t', title: 'T', boxes, subjects: [{ num: 'I', title: 'One', box: 1 }], caps: [] };
  return `<div id="nr-src">${boxes.filter((b) => b.k === 'r').map(card).join('')}</div><script type="application/json" id="nr-data">${JSON.stringify(data)}</script>`;
}

test('practiceFor places questions by rule number, case name, topic area and wording', () => {
  const html = narratedPage([
    { rid: 'r403', cite: 'FRE 403', title: 'Excluding relevant evidence', body: 'unfair prejudice confusing the issues misleading the jury undue delay cumulative' },
    { rid: 'rcmp', cite: '403 · 609 · 412 · 703', title: 'Which balancing test?', body: 'balancing tests compared reverse balancing' },
    { rid: 'r412a', cite: 'FRE 412(a)', title: 'Rape shield', body: 'sexual behavior predisposition victim' },
    { rid: 'r404b', cite: 'FRE 404(b)', title: 'Other acts', body: 'other crimes wrongs acts motive opportunity intent plan' },
    { rid: 'rhud', cite: 'Huddleston', title: 'Admitting other-act evidence', body: 'conditional relevance jury could reasonably find' },
    { rid: 'rhs', cite: 'FRE 801(c)', title: 'Hearsay', body: 'out of court statement offered for its truth declarant assertion' },
  ]);
  const q = (n, topic, text = 'A question.') => ({ n, topic, q: text, o: ['x', 'y'], a: 0, e: '' });
  const sets = [{ slug: 'set-a', questions: [
    q('1', 'Relevance and Rule 403 — Rule 403: gruesome photos'),
    q('2', 'Character Evidence — Rule 404(b)(2): motive'),
    q('3', 'Character Evidence — Huddleston: the Rule 104(b) threshold'),
    q('4', 'Impeachment — Rule 412 applies only where sexual behavior is offered'),
    q('5', 'Definition of Hearsay — Conduct intended as an assertion', 'Is the out of court statement hearsay when offered for its truth? The declarant made an assertion.'),
    q('6', 'Unrelated — Nothing like any card', 'Zebra quartz.'),
  ] }];
  const p = practiceFor(html, sets);
  const on = (rid) => (p.cards[rid] || []).map(([i, n]) => `${p.sets[i]}#${n}`);
  assert.deepEqual(p.sets, ['set-a']);
  assert.deepEqual(on('r403'), ['set-a#1']);
  assert.deepEqual(on('r404b'), ['set-a#2']);
  assert.deepEqual(on('rhud'), ['set-a#3'], 'a case named in the topic, even beside a rule number with no card');
  assert.deepEqual(on('r412a'), ['set-a#4'], 'a single-rule card beats a comparison card that lists the same rule');
  assert.deepEqual(on('rcmp'), []);
  assert.deepEqual(on('rhs'), ['set-a#5'], 'a topic with no rule number goes by wording');
  assert.equal(p.placed, 5);
  assert.equal(p.total, 6);
});

test('audited placements win over the guesses, and lapse when the question changes', () => {
  const html = narratedPage([
    { rid: 'r403', cite: 'FRE 403', title: 'Excluding relevant evidence', body: 'unfair prejudice confusing the issues' },
    { rid: 'r404b', cite: 'FRE 404(b)', title: 'Other acts', body: 'other crimes wrongs acts motive' },
    { rid: 'rhud', cite: 'Huddleston', title: 'Admitting other-act evidence', body: 'conditional relevance' },
  ]);
  const q = (n, topic, text = 'A question.') => ({ n, topic, q: text, o: ['x', 'y'], a: 0, e: '' });
  const qs = [q('1', 'Relevance — Rule 403: photos'), q('2', 'Character — Rule 404(b): motive'), q('3', 'Character — Rule 404(b): plan'), q('4', 'Character — Rule 404(b): intent'), q('5', 'Character — Huddleston')];
  const h = (x) => questionHash(x);
  const pins = readPracticePins(JSON.stringify({ format: 'narrated-practice/v1', questions: {
    'set-a:1': { h: h(qs[0]), c: ['r404b'] }, // moved
    'set-a:2': { h: h(qs[1]), c: [] }, // taken off every card
    'set-a:3': { h: 'stale000', c: [] }, // the question changed since: guessed again
    'set-a:4': { h: h(qs[3]), c: ['r404b', 'rhud', 'gone'] }, // two cards, one no longer on the page
  } }));
  const p = practiceFor(html, [{ slug: 'set-a', questions: qs }], { pins });
  const on = (rid) => (p.cards[rid] || []).map(([, n]) => n);
  assert.deepEqual(on('r403'), []);
  assert.deepEqual(on('r404b'), ['1', '3', '4']);
  assert.deepEqual(on('rhud'), ['4', '5']);
  assert.deepEqual([p.audited, p.unaudited, p.placed, p.total], [3, 2, 4, 5]);
  assert.deepEqual(p.lost, ['set-a:4 → gone']);
  assert.deepEqual(p.why.map((w) => w.how), ['pin', 'pin', 'rule', 'pin', 'case']);
  assert.notEqual(h(qs[0]), h({ ...qs[0], a: 1 }), 'a new key changes the fingerprint');
  assert.equal(h(qs[0]), h({ ...qs[0], q: ' A  question. ' }), 'spacing does not');
  assert.throws(() => readPracticePins('{"questions":{}}'));
});

test('a pin file\'s "sets" limits a narrated page to those question sets', () => {
  const html = narratedPage([
    { rid: 'r16', cite: 'MR 1.6', title: 'Confidentiality', body: 'information relating to the representation' },
    { rid: 'r84', cite: 'MR 8.4', title: 'Misconduct', body: 'dishonesty fraud deceit' },
  ]);
  const q = (n, topic) => ({ n, topic, q: `Question ${n}.`, o: ['x', 'y'], a: 0, e: '' });
  const sets = [{ slug: 'finals', questions: [q('1', 'Confidentiality — MR 1.6(a): the duty'), q('2', 'Regulation — MR 8.4(c): deceit')] },
    { slug: 'book', questions: [q('1', 'Confidentiality — MR 1.6(b): exceptions'), q('2', 'Regulation — MR 8.4(b): crimes')] }];
  const all = practiceFor(html, sets);
  assert.deepEqual([all.total, all.placed, all.sets], [4, 4, ['finals', 'book']]);
  const pins = readPracticePins(JSON.stringify({ format: 'narrated-practice/v1', sets: ['finals'], questions: {} }));
  const p = practiceFor(html, sets, { pins });
  assert.deepEqual([p.total, p.placed, p.sets], [2, 2, ['finals']], 'the other set is not counted, placed or listed');
  assert.deepEqual(p.cards, { r16: [[0, '1']], r84: [[0, '2']] });
  assert.ok(p.why.every((w) => w.key.startsWith('finals:')));
  assert.throws(() => readPracticePins(JSON.stringify({ format: 'narrated-practice/v1', sets: 'finals', questions: {} })), /sets/);
  assert.throws(() => readPracticePins(JSON.stringify({ format: 'narrated-practice/v1', sets: [], questions: {} })), /sets/);
});

// Questions added since the last audit are only reported (the build log, narrated-audit.mjs check), not failed here,
// so a new practice set doesn't hold up a deploy.
test('content/ audited placements name real cards and real questions', async () => {
  const { courseSets, narratedPages } = await import('../scripts/narrated-audit.mjs');
  for (const dir of fs.readdirSync(path.join(ROOT, 'content'))) {
    if (!fs.existsSync(path.join(ROOT, 'content', dir, 'subject.json'))) continue;
    for (const page of narratedPages(dir)) {
      const file = `${page.file}.practice.json`;
      if (!fs.existsSync(file)) continue;
      const pins = readPracticePins(fs.readFileSync(file, 'utf8'));
      const sets = courseSets(dir).map((s) => ({ slug: s.slug, questions: s.questions }));
      for (const [k, v] of Object.entries(pins.questions)) assert.ok(/^[\w-]+:\S+$/.test(k) && /^[0-9a-f]{8}$/.test(v.h) && Array.isArray(v.c), `${dir}/${page.name}: malformed pin ${k}`);
      const p = practiceFor(page.html, sets, { pins });
      assert.deepEqual(p.lost, [], `${dir}/${page.name}: pinned to cards the page no longer has (rerun the audit for them: node scripts/narrated-audit.mjs check "${dir}")`);
    }
  }
});

test('injectNarratedPractice adds the list before the page data, escaped', () => {
  const html = page({ key: 'narrated:k-x', title: 'X', boxes: [] });
  const out = injectNarratedPractice(html, { shuffle: '../../shuffle/', back: '../subjects/x/y/', course: 'x', sets: ['s</script>'], cards: {} });
  const at = out.indexOf('id="nr-practice"');
  assert.ok(at > 0 && at < out.indexOf('id="nr-data"'));
  const json = /<script type="application\/json" id="nr-practice">([^<]*)<\/script>/.exec(out)[1];
  assert.deepEqual(JSON.parse(json).sets, ['s</script>']);
  assert.equal(injectNarratedPractice('<html></html>', {}), '<html></html>');
});

test('the site copy of each narrated page names real questions, and its practice links resolve', { skip: !built && 'run npm run build first' }, () => {
  const files = fs.readdirSync(path.join(DIST, 'files'), { recursive: true }).filter((f) => /-narrated\.html$/.test(String(f)));
  for (const f of files) {
    const at = path.join(DIST, 'files', String(f));
    const html = fs.readFileSync(at, 'utf8');
    const m = /<script type="application\/json" id="nr-practice">([^<]*)<\/script>/.exec(html);
    if (!m) continue;
    const P = JSON.parse(m[1]);
    const shuffle = path.join(path.dirname(at), P.shuffle);
    assert.ok(fs.existsSync(path.join(shuffle, 'index.html')), `${f}: ${P.shuffle} isn't Shuffle mode`);
    assert.ok(fs.existsSync(path.join(shuffle, P.back, 'index.html')), `${f}: ${P.back} doesn't lead back to the page`);
    const rids = new Set(JSON.parse(/<script type="application\/json" id="nr-data">([\s\S]*?)<\/script>/.exec(html)[1]).boxes.map((b) => b.rid).filter(Boolean));
    const sets = P.sets.map((s) => new Set(JSON.parse(fs.readFileSync(path.join(DIST, 'play', 'data', P.course, `${s}.json`), 'utf8')).map((q) => String(q.n))));
    for (const [rid, list] of Object.entries(P.cards)) {
      assert.ok(rids.has(rid), `${f}: ${rid} isn't a card on the page`);
      for (const [i, n] of list) assert.ok(sets[i]?.has(n), `${f}: ${P.sets[i]}#${n} isn't a question`);
    }
  }
});

// ---- The narrated checklist (cn-data): a page that plays a recording a sentence at a time and stops after each part ----

const checklistPage = (data) => `<!doctype html><html><body><main></main>\n<script type="application/json" id="cn-data">${JSON.stringify(data)}</script>\n<script>/* player */</script></body></html>`;

test('checklistInfo reads the key, title, drill and stops, and ignores other pages', () => {
  const html = checklistPage({ key: 'x-checklist', title: 'X Checklist', drill: 'X_Drill.html', stops: [{ id: 'q1' }, { id: 'q2' }] });
  assert.deepEqual(checklistInfo(html), { key: 'x-checklist', title: 'X Checklist', drill: 'X_Drill.html', stops: ['q1', 'q2'] });
  assert.equal(checklistInfo(page({ key: 'narrated:k-x', title: 'X', boxes: [] })), null);
  assert.equal(checklistInfo('<script type="application/json" id="cn-data">{not json</script>'), null);
  assert.equal(checklistInfo(checklistPage({ key: 'x', title: 'X' })), null);
  assert.equal(narratedInfo(html), null, 'a narrated checklist is not a narrated outline');
});

test('checklistPractice places only the questions pinned with a matching fingerprint', () => {
  const qa = { n: '1', q: 'Stem one?', o: ['a', 'b'], a: 1 }, qb = { n: '2', q: 'Stem two?', o: ['a', 'b'], a: 0 }, qc = { n: '3', q: 'Stem three?', o: ['a', 'b'], a: 0 };
  const sets = [{ slug: 'set-a', questions: [qa, qb, qc] }, { slug: 'set-b', questions: [{ ...qa, n: '9' }] }];
  const pins = { format: CHECKLIST_PINS_FORMAT, questions: {
    'set-a:1': { h: questionHash(qa), s: ['q1', 'q2'] },
    'set-a:2': { h: 'deadbeef', s: ['q1'] }, // rewritten since it was placed
    'set-a:3': { h: questionHash(qc), s: ['gone'] }, // a stop the page no longer has
    'set-b:9': { h: questionHash(qa), s: [] }, // audited: belongs nowhere
  } };
  const p = checklistPractice(['q1', 'q2'], sets, pins);
  assert.deepEqual(p.sets, ['set-a']);
  assert.deepEqual(p.stops, { q1: [[0, '1']], q2: [[0, '1']] });
  assert.equal(p.placed, 1);
  assert.equal(p.total, 4);
  assert.equal(p.stale, 1);
  assert.deepEqual(p.lost, ['set-a:3 → gone']);
  assert.deepEqual(checklistPractice(['q1'], sets, null).stops, {}, 'nothing is guessed without placements');
  assert.throws(() => readChecklistPins('{"format":"narrated-practice/v1","questions":{}}'));
  assert.equal(readChecklistPins(JSON.stringify(pins)).format, CHECKLIST_PINS_FORMAT);
});

test('checklistPractice leaves out every set a placements file\'s "sets" does not name', () => {
  const qa = { n: 'q1.1', q: 'Stem one?', o: ['a', 'b'], a: 1 }, qb = { n: 'q2.1', q: 'Stem two?', o: ['a', 'b'], a: 0 };
  const sets = [{ slug: 'other', questions: [{ ...qa, n: '1' }, { ...qb, n: '2' }] }, { slug: 'own', questions: [qa, qb] }];
  const pins = { format: CHECKLIST_PINS_FORMAT, sets: ['own'], questions: {
    'own:q1.1': { h: questionHash(qa), s: ['q1'] },
    'own:q2.1': { h: questionHash(qb), s: ['q2'] },
    'other:1': { h: questionHash(qa), s: ['q1'] }, // an old placement in a set the page no longer draws on
  } };
  const p = checklistPractice(['q1', 'q2'], sets, pins);
  assert.deepEqual(p.sets, ['own']);
  assert.deepEqual(p.stops, { q1: [[0, 'q1.1']], q2: [[0, 'q2.1']] });
  assert.equal(p.total, 2, 'the other set is not counted');
  assert.equal(p.stale, 0, 'nor reported as waiting to be placed');
  assert.equal(readChecklistPins(JSON.stringify(pins)).sets[0], 'own');
  for (const bad of [[], 'own', [''], [3]]) assert.throws(() => readChecklistPins(JSON.stringify({ ...pins, sets: bad })), /"sets"/);
});

test('injectChecklistSite adds the site block before the page data, escaped', () => {
  const html = checklistPage({ key: 'x', title: 'X', stops: [] });
  const out = injectChecklistSite(html, { shuffle: '../../shuffle/', back: '../subjects/x/y/', course: 'x', drill: 'x-drill.html', sets: ['s</script>'], stops: {} });
  const at = out.indexOf('id="cn-site"');
  assert.ok(at > 0 && at < out.indexOf('id="cn-data"'));
  assert.deepEqual(JSON.parse(/<script type="application\/json" id="cn-site">([^<]*)<\/script>/.exec(out)[1]).sets, ['s</script>']);
  assert.equal(injectChecklistSite('<html></html>', {}), '<html></html>');
});

// Every narrated checklist under content/: [{ dir, name, html, info, data }].
function checklists() {
  const out = [];
  for (const dir of fs.readdirSync(path.join(ROOT, 'content'))) {
    const file = path.join(ROOT, 'content', dir, 'subject.json');
    if (!fs.existsSync(file)) continue;
    const docs = JSON.parse(fs.readFileSync(file, 'utf8')).documents || {};
    for (const [name, meta] of Object.entries(docs)) {
      if (!/\.html$/i.test(name)) continue;
      const html = fs.readFileSync(path.join(ROOT, 'content', dir, name), 'utf8');
      const info = checklistInfo(html);
      if (info) out.push({ dir, name, meta, docs, html, info, data: JSON.parse(/<script type="application\/json" id="cn-data">([\s\S]*?)<\/script>/.exec(html)[1]) });
    }
  }
  return out;
}

test('content/ narrated checklists are timed, name their audio and drill, and carry no site block', () => {
  for (const { dir, name, meta, docs, html, info, data } of checklists()) {
    const where = `${dir}/${name}`;
    assert.doesNotMatch(html, /id="cn-site"/, `${where}: the site block belongs only in the served copy`);
    assert.ok(meta.media, `${where}: no media folder in subject.json`);
    for (const p of data.parts) assert.ok(fs.existsSync(path.join(ROOT, 'content', dir, p.src)), `${where}: ${p.src} is missing`);
    assert.ok(p0(data.parts), `${where}: the parts don't run end to end`);
    assert.ok(docs[info.drill], `${where}: its drill (${info.drill}) is not a document of the course`);
    // Sentences in order, each with a time for every word.
    let last = -1;
    for (const it of data.items) {
      assert.ok(it.t > last, `${where}: sentences out of order at ${it.t}`);
      last = it.t;
      assert.equal(it.x.split(' ').length, it.o.length, `${where}: a sentence at ${it.t} has words without times`);
      for (const [a, b, key] of it.c || []) assert.ok(a < b && data.cases[key], `${where}: an unknown case at ${it.t}`);
    }
    // Stops: one per drill part, in order, each before the next section starts.
    assert.equal(new Set(info.stops).size, info.stops.length, `${where}: duplicate stop ids`);
    for (const st of data.stops) {
      const next = data.secs[st.sec + 1];
      if (next) assert.ok(st.at > data.secs[st.sec].t && st.at < next.t, `${where}: stop ${st.id} is not in the pause before the next part`);
      else assert.equal(st.at, null, `${where}: the last stop is the end of the narration`);
    }
    // The drill page has a part for every stop.
    const drill = fs.readFileSync(path.join(ROOT, 'content', dir, info.drill), 'utf8');
    const dd = JSON.parse(/<script type="application\/json" id="drill-data">([\s\S]*?)<\/script>/.exec(drill)[1]);
    const parts = new Set((dd.sections || []).map((x) => x.id));
    for (const id of info.stops) assert.ok(parts.has(id), `${where}: the drill has no part "${id}"`);
    assert.equal(dd.id, data.drillId, `${where}: the drill's id differs, so its saved levels would not show`);
    // Its placements name only stops the page has.
    const pinFile = path.join(ROOT, 'content', dir, `${name}.practice.json`);
    if (fs.existsSync(pinFile)) {
      const pins = readChecklistPins(fs.readFileSync(pinFile, 'utf8'));
      for (const [key, pin] of Object.entries(pins.questions)) for (const id of pin.s) assert.ok(info.stops.includes(id), `${where}: ${key} is placed on "${id}", which is not a stop`);
    }
  }
});
const p0 = (parts) => parts.every((p, i) => (i === 0 ? p.start === 0 : Math.abs(p.start - (parts[i - 1].start + parts[i - 1].dur)) < 0.01));

test('the site copy of each narrated checklist links to Shuffle mode, its drill and real questions', { skip: !built && 'run npm run build first' }, () => {
  const files = fs.readdirSync(path.join(DIST, 'files'), { recursive: true }).filter((f) => /\.html$/.test(String(f)))
    .map((f) => ({ f: String(f), at: path.join(DIST, 'files', String(f)) })).filter(({ at }) => /id="cn-data"/.test(fs.readFileSync(at, 'utf8')));
  assert.equal(files.length, checklists().length, 'a narrated checklist is missing from dist/files');
  for (const { f, at } of files) {
    const html = fs.readFileSync(at, 'utf8');
    const m = /<script type="application\/json" id="cn-site">([^<]*)<\/script>/.exec(html);
    assert.ok(m, `${f}: no cn-site block`);
    const S = JSON.parse(m[1]);
    for (const u of [S.shuffle, S.back, S.drill]) assert.ok(!u.startsWith('/') && !/^[a-z]+:/i.test(u), `${f}: ${u} is not relative`);
    const shuffle = path.join(path.dirname(at), S.shuffle);
    assert.ok(fs.existsSync(path.join(shuffle, 'index.html')), `${f}: ${S.shuffle} isn't Shuffle mode`);
    assert.ok(fs.existsSync(path.join(shuffle, S.back, 'index.html')), `${f}: ${S.back} doesn't lead back to the page`);
    assert.match(fs.readFileSync(path.join(path.dirname(at), S.drill), 'utf8'), /id="drill-data"/, `${f}: ${S.drill} isn't the drill`);
    const stops = new Set(checklistInfo(html).stops);
    const sets = S.sets.map((s) => new Set(JSON.parse(fs.readFileSync(path.join(DIST, 'play', 'data', S.course, `${s}.json`), 'utf8')).map((q) => String(q.n))));
    for (const [id, list] of Object.entries(S.stops)) {
      assert.ok(stops.has(id), `${f}: ${id} isn't a stop on the page`);
      for (const [i, n] of list) assert.ok(sets[i]?.has(n), `${f}: ${S.sets[i]}#${n} isn't a question`);
    }
    // Every audio part is served beside the page.
    const data = JSON.parse(/<script type="application\/json" id="cn-data">([\s\S]*?)<\/script>/.exec(html)[1]);
    for (const p of data.parts) assert.ok(fs.existsSync(path.join(path.dirname(at), p.src)), `${f}: ${p.src} is not served`);
  }
});
