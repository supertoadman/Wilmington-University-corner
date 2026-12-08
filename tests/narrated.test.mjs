// Narrated outlines' "Build my audio" (scripts/lib/narrated.mjs): the site's copy of each narrated page lists every
// narrated outline, so its builder can queue picks from any of them; the files under content/ stay as generated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { narratedInfo, injectNarratedMix, ruleRefs, refFit, practiceFor, injectNarratedPractice, questionHash, readPracticePins } from '../scripts/lib/narrated.mjs';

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
  const files = fs.readdirSync(path.join(DIST, 'files'), { recursive: true }).filter((f) => /-narrated\.html$/.test(String(f)));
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
