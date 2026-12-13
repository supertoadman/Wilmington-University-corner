#!/usr/bin/env node
// Audits where a course's practice questions land on its narrated outlines ("Practice this", the Practice menu, Quiz me
// as I go), and lists every question with its topic label for a label audit. See docs/narrated-practice.md.
//
//   node scripts/narrated-audit.mjs dump   "<Course folder>" [--page <file part>] [--how text,area,none] [--all]
//   node scripts/narrated-audit.mjs review "<Course folder>" [--set <slug or alias>] [--all]
//   node scripts/narrated-audit.mjs labels "<Course folder>" [--set <slug or alias>] [--all]
//   node scripts/narrated-audit.mjs show   "<Course folder>" <set:n> [<set:n> ...]
//   node scripts/narrated-audit.mjs cards  "<Course folder>" [--page <file part>]
//   node scripts/narrated-audit.mjs freeze "<Course folder>" --page <file part> [--fixes <file.json>] [--sets <slug,slug|all>]
//   node scripts/narrated-audit.mjs check  ["<Course folder>"]
//
// dump: each narrated page's cards in order, each with the questions placed on it and how (pin = audited, rule =
// a rule number in its topic, case = a case name in its topic, area/text = a guess from wording, with its likeness),
// then the questions on no card. review: every question once, by set and topic area, with the cards it lands on in
// each of the course's narrated pages (card lists first), for checking labels and placements in one pass. labels:
// the same without placements. Sets print as short aliases (shown at
// the top); anywhere a key is read, "<alias>:<n>" and "<set slug>:<n>" both work. --all adds archived sets.
// freeze: writes <page>.practice.json beside the page: every question's current cards (audited pin, else the guess),
// with --fixes applied on top ({ "<set>:<n>": ["<rid>", ...] }, [] for no card). Unknown keys or rids are errors.
// --sets limits the page to the sets named (slugs or aliases), written to the file as "sets": the page then offers
// only their questions, and every command here shows only them for it. The limit stays on later freezes; --sets all
// lifts it.
// check: per narrated page, how many questions are audited, not yet audited, or pinned to a card that's gone; exits
// 1 if a pin names a lost card or a pin file lists a question no set has.
// Everything is read with JSON.parse or the build's readers; nothing in content/ is run.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readMcq, normalizeMcq, mcqToQuiz } from './lib/mcq.mjs';
import { extractQuestions } from './lib/quiz.mjs';
import { slugify } from './lib/text.mjs';
import { narratedInfo, practiceFor, readPracticePins, questionHash, PINS_FORMAT } from './lib/narrated.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTENT = process.env.SITE_CONTENT_DIR ? path.resolve(process.env.SITE_CONTENT_DIR) : path.join(ROOT, 'content');
const DATA = /<script type="application\/json" id="nr-data">([\s\S]*?)<\/script>/;
// The build's type guesses from a file name (scripts/build.mjs TYPES), in its order, for files subject.json leaves untyped.
const TYPE_GUESS = [['outline', /outline/i], ['rule-chart', /chart(?!s)/i], ['flowcharts', /flow/i], ['flashcards', /card/i], ['practice', /mcq|question|drill|quiz|exam|mpre/i]];

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => { const i = args.indexOf(`--${name}`); return i < 0 ? null : (args[i + 1] ?? ''); };
const has = (name) => args.includes(`--${name}`);
const positional = args.slice(1).filter((a, i, all) => !a.startsWith('--') && !(i > 0 && all[i - 1].startsWith('--') && all[i - 1] !== '--all'));

const clip = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
// A stem's opening and its call ("... Which is correct?"), which is where most of what it tests is.
const stem = (s) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length <= 260 ? t : `${t.slice(0, 150)} … ${t.slice(-100)}`; };

/** A course folder's practice sets: [{ slug, alias, file, archived, questions }] in file-name order. */
export function courseSets(folder, { all = false } = {}) {
  const dir = path.join(CONTENT, folder);
  if (!fs.existsSync(dir)) throw new Error(`no course folder content/${folder}`);
  const meta = fs.existsSync(path.join(dir, 'subject.json')) ? JSON.parse(fs.readFileSync(path.join(dir, 'subject.json'), 'utf8')) : {};
  const sets = [];
  for (const name of fs.readdirSync(dir).sort()) {
    const file = path.join(dir, name);
    if (!fs.statSync(file).isFile() || name.endsWith('.meta.json') || name.endsWith('.practice.json')) continue;
    const mcq = /\.mcq\.json$/i.test(name);
    if (!mcq && !/\.html?$/i.test(name)) continue;
    const sidecar = fs.existsSync(`${file}.meta.json`) ? JSON.parse(fs.readFileSync(`${file}.meta.json`, 'utf8')) : {};
    const dm = { ...(meta.documents?.[name] || {}), ...sidecar };
    if (dm.publish === false) continue;
    const base = mcq ? name.replace(/\.mcq\.json$/i, '') : path.basename(name, path.extname(name));
    const type = mcq ? 'practice' : dm.type || TYPE_GUESS.find(([, re]) => re.test(base))?.[0];
    if (type !== 'practice' || (dm.archived === true && !all)) continue;
    const text = fs.readFileSync(file, 'utf8');
    let questions = [];
    if (mcq) { const raw = readMcq(text); if (raw) questions = mcqToQuiz(normalizeMcq(raw).set); } else questions = extractQuestions(text);
    if (!questions.length) continue;
    sets.push({ slug: dm.slug || slugify(base), file: name, archived: dm.archived === true, questions });
  }
  // Aliases: the capitals of the set's file name ("Evidence_Practice_Finals" -> EPF), made unique.
  const used = new Set();
  for (const s of sets) {
    let a = s.file.replace(/\.(mcq\.json|html?)$/i, '').split(/[_\s-]+/).map((w) => (/^[IVX]+$/.test(w) ? w : w[0] || '')).join('').toUpperCase() || 'S';
    for (let k = 2; used.has(a); k++) a = `${a.replace(/\d+$/, '')}${k}`;
    used.add(a); s.alias = a;
  }
  return sets;
}

/** The course's narrated pages: [{ name, file, html, data }]. */
export function narratedPages(folder, part) {
  const dir = path.join(CONTENT, folder);
  return fs.readdirSync(dir).filter((n) => /\.html?$/i.test(n) && (!part || n.toLowerCase().includes(part.toLowerCase()))).map((name) => {
    const html = fs.readFileSync(path.join(dir, name), 'utf8');
    if (!narratedInfo(html)) return null;
    return { name, file: path.join(dir, name), html, data: JSON.parse(DATA.exec(html)[1]) };
  }).filter(Boolean);
}

const pinsOf = (page) => (fs.existsSync(`${page.file}.practice.json`) ? readPracticePins(fs.readFileSync(`${page.file}.practice.json`, 'utf8')) : null);

/** "<alias or slug>:<n>" -> "<slug>:<n>", or null. */
function resolver(sets) {
  const by = new Map(sets.flatMap((s) => [[s.alias.toLowerCase(), s], [s.slug.toLowerCase(), s]]));
  return (key) => {
    const i = String(key).indexOf(':');
    const s = i > 0 && by.get(key.slice(0, i).toLowerCase());
    if (!s) return null;
    const n = key.slice(i + 1);
    return s.questions.some((q) => String(q.n) === n) ? `${s.slug}:${n}` : null;
  };
}

function legend(sets) {
  return sets.map((s) => `${s.alias} = ${s.slug} (${s.questions.length} questions${s.archived ? ', archived' : ''})`).join('\n');
}

function line(s, q, extra = '') {
  const [area, tag] = [String(q.topic || '').split(' — ')[0], String(q.topic || '').split(' — ').slice(1).join(' — ')];
  return `- ${s.alias}:${q.n}${extra} {${clip(area, 70)}${tag ? ` — ${clip(tag, 90)}` : ''}} Q: ${stem(q.q)} | A: ${clip(q.o?.[q.a], 140)}${q.e ? ` | R: ${clip(q.e, 160)}` : ''}`;
}

function cardList(page) {
  const parts = page.data.subjects || [];
  const out = [];
  let lastS = null;
  for (const b of page.data.boxes) {
    if (b.k !== 'r' || !b.rid) continue;
    if (b.s !== lastS) { lastS = b.s; const p = parts[b.s]; out.push({ part: p ? `${p.num ? `Part ${p.num} — ` : ''}${p.title}` : `Part ${b.s + 1}` }); }
    out.push({ rid: b.rid, label: `${b.case ? 'CASE ' : ''}${[b.cite, b.title].filter(Boolean).join(' · ')}` });
  }
  return out;
}

function dump(folder) {
  const sets = courseSets(folder, { all: has('all') });
  const only = flag('how') ? new Set(flag('how').split(',')) : null;
  console.log(`# ${folder}: narrated practice placements\n${legend(sets)}\n`);
  for (const page of narratedPages(folder, flag('page'))) {
    const pins = pinsOf(page);
    const p = practiceFor(page.html, sets.map((s) => ({ slug: s.slug, questions: s.questions })), { pins });
    const bySlug = new Map(sets.map((s) => [s.slug, s]));
    const qOf = (key) => { const i = key.lastIndexOf(':'); const s = bySlug.get(key.slice(0, i)); return [s, s.questions.find((q) => String(q.n) === key.slice(i + 1))]; };
    const onCard = new Map();
    for (const w of p.why) for (const rid of w.cards) (onCard.get(rid) || onCard.set(rid, []).get(rid)).push(w);
    console.log(`\n================ ${page.name}: ${p.placed} of ${p.total} placed${pins ? `, ${p.audited} audited` : ''}`);
    const tag = (w) => ` [${w.how}${w.score != null ? ` ${w.score}` : ''}${w.cards.length > 1 ? ` +${w.cards.length - 1} more card` : ''}]`;
    for (const c of cardList(page)) {
      if (c.part) { console.log(`\n## ${c.part}`); continue; }
      const ws = (onCard.get(c.rid) || []).filter((w) => !only || only.has(w.how));
      console.log(`\n### ${c.label}  <${c.rid}>  (${(onCard.get(c.rid) || []).length})`);
      for (const w of ws) { const [s, q] = qOf(w.key); console.log(line(s, q, tag(w))); }
    }
    const none = p.why.filter((w) => !w.cards.length && (!only || only.has(w.how)));
    console.log(`\n### (on no card)  (${p.why.filter((w) => !w.cards.length).length})`);
    for (const w of none) { const [s, q] = qOf(w.key); console.log(line(s, q, ` [${w.how}${w.score != null ? ` ${w.score}` : ''}]`)); }
  }
}

function labels(folder) {
  const sets = courseSets(folder, { all: has('all') });
  const pick = flag('set');
  console.log(`# ${folder}: questions by topic area\n${legend(sets)}`);
  for (const s of sets) {
    if (pick && ![s.slug, s.alias].map((x) => x.toLowerCase()).includes(pick.toLowerCase())) continue;
    const groups = new Map();
    for (const q of s.questions) { const area = String(q.topic || '(no topic)').split(' — ')[0]; (groups.get(area) || groups.set(area, []).get(area)).push(q); }
    console.log(`\n================ ${s.alias} = ${s.slug}`);
    for (const [area, qs] of groups) {
      console.log(`\n## ${area}  (${qs.length})`);
      for (const q of qs) console.log(line(s, q));
    }
  }
}

// Every question once, by set and topic area, with the cards it lands on in each narrated page: one pass checks
// both its label and its placements. The card lists come first, so a fix can name the right rid.
function review(folder) {
  const sets = courseSets(folder, { all: has('all') });
  const pages = narratedPages(folder);
  const pick = flag('set');
  const where = new Map();
  pages.forEach((page, k) => {
    page.alias = pages.length > 1 ? page.name.replace(/\.html?$/i, '').split(/[_\s-]+/).filter((w) => /^[A-Z]/.test(w) && !/^(?:to|Recite|Narrated)$/i.test(w)).map((w) => w[0]).join('') || `P${k + 1}` : 'card';
    const p = practiceFor(page.html, sets.map((s) => ({ slug: s.slug, questions: s.questions })), { pins: pinsOf(page) });
    for (const w of p.why) (where.get(w.key) || where.set(w.key, []).get(w.key)).push(`${page.alias}: ${w.cards.join(' + ') || '—'} [${w.how}${w.score != null ? ` ${w.score}` : ''}]`);
  });
  console.log(`# ${folder}: review of every question's label${pages.length ? ' and narrated cards' : ''}\n${legend(sets)}`);
  for (const page of pages) {
    console.log(`\n================ cards of ${page.name}${pages.length > 1 ? ` (shown as "${page.alias}:")` : ''}`);
    for (const c of cardList(page)) console.log(c.part ? `## ${c.part}` : `${c.rid}  |  ${c.label}`);
  }
  for (const s of sets) {
    if (pick && ![s.slug, s.alias].map((x) => x.toLowerCase()).includes(pick.toLowerCase())) continue;
    const groups = new Map();
    for (const q of s.questions) { const area = String(q.topic || '(no topic)').split(' — ')[0]; (groups.get(area) || groups.set(area, []).get(area)).push(q); }
    console.log(`\n================ ${s.alias} = ${s.slug}`);
    for (const [area, qs] of groups) {
      console.log(`\n## ${area}  (${qs.length})`);
      for (const q of qs) {
        const w = where.get(`${s.slug}:${q.n}`);
        console.log(`${line(s, q)}${w ? `\n    ⇒ ${w.join('  ·  ')}` : ''}`);
      }
    }
  }
}

function show(folder) {
  const sets = courseSets(folder, { all: true });
  const resolve = resolver(sets);
  for (const key of positional.slice(1)) {
    const full = resolve(key);
    if (!full) { console.log(`\n${key}: no such question`); continue; }
    const i = full.lastIndexOf(':');
    const s = sets.find((x) => x.slug === full.slice(0, i));
    const q = s.questions.find((x) => String(x.n) === full.slice(i + 1));
    console.log(`\n=== ${s.alias}:${q.n} (${full}) {${q.topic || ''}}\n${q.q}`);
    q.o.forEach((o, k) => console.log(`${'ABCDEFGH'[k]}${k === q.a ? '*' : ' '} ${o}${q.oe?.[k] ? `\n     → ${q.oe[k]}` : ''}`));
    if (q.e) console.log(`Rule: ${q.e}`);
  }
}

function cards(folder) {
  for (const page of narratedPages(folder, flag('page'))) {
    console.log(`\n================ ${page.name}`);
    for (const c of cardList(page)) console.log(c.part ? `\n## ${c.part}` : `${c.rid}  |  ${c.label}`);
  }
}

function freeze(folder) {
  const pages = narratedPages(folder, flag('page'));
  if (pages.length !== 1) throw new Error(`--page must pick one narrated page (found ${pages.map((p) => p.name).join(', ') || 'none'})`);
  const [page] = pages;
  const sets = courseSets(folder);
  const resolve = resolver(sets);
  const rids = new Set(page.data.boxes.filter((b) => b.k === 'r' && b.rid).map((b) => b.rid));
  const fixes = {};
  const errors = [];
  if (flag('fixes')) {
    for (const [key, list] of Object.entries(JSON.parse(fs.readFileSync(flag('fixes'), 'utf8')))) {
      if (key.startsWith('_')) continue; // "_note" and the like
      const full = resolve(key);
      if (!full) { errors.push(`fixes: ${key}: no such question in an active set`); continue; }
      if (!Array.isArray(list)) { errors.push(`fixes: ${key}: give a list of rids ([] for no card)`); continue; }
      for (const rid of list) if (!rids.has(rid)) errors.push(`fixes: ${key}: ${page.name} has no card ${rid}`);
      fixes[full] = list;
    }
  }
  if (errors.length) { console.error(errors.join('\n')); process.exit(1); }
  // The sets the page draws on: --sets names them (slugs or aliases; "all" lifts a limit), else the pin file's own
  // "sets" stays. A page limited to some sets pins only their questions.
  const was = pinsOf(page);
  let only = was?.sets || null;
  if (flag('sets') !== null) {
    only = flag('sets').toLowerCase() === 'all' ? null : flag('sets').split(',').map((x) => x.trim()).filter(Boolean).map((x) => {
      const s = sets.find((y) => [y.slug, y.alias].some((z) => z.toLowerCase() === x.toLowerCase()));
      if (!s) { console.error(`--sets: ${x}: no such active set (${sets.map((y) => y.slug).join(', ')})`); process.exit(1); }
      return s.slug;
    });
  }
  const p = practiceFor(page.html, sets.map((s) => ({ slug: s.slug, questions: s.questions })), { pins: was || only ? { format: PINS_FORMAT, questions: was?.questions || {}, ...(only && { sets: only }) } : null });
  const stray = Object.keys(fixes).filter((k) => !p.why.some((w) => w.key === k));
  if (stray.length) { console.error(`fixes: not in the sets this page draws on (${(only || []).join(', ')}): ${stray.join(', ')}`); process.exit(1); }
  const hashes = new Map(sets.flatMap((s) => s.questions.map((q) => [`${s.slug}:${q.n}`, questionHash(q)])));
  const questions = {};
  let changed = 0;
  for (const w of p.why) {
    const c = fixes[w.key] ?? w.cards;
    if (fixes[w.key] && fixes[w.key].join() !== w.cards.join()) changed++;
    questions[w.key] = { h: hashes.get(w.key), c };
  }
  const out = {
    format: PINS_FORMAT,
    page: page.name,
    note: 'Audited placements for this narrated page\'s Practice this: each "<set slug>:<n>" lists the cards (rids) it belongs on, [] for none. h fingerprints the question; when it no longer matches, the build guesses again. Write with node scripts/narrated-audit.mjs freeze (docs/narrated-practice.md).',
    questions,
  };
  // One question per line, so a change shows as a one-line diff.
  const body = Object.entries(questions).map(([k, v]) => `    ${JSON.stringify(k)}: ${JSON.stringify(v)}`).join(',\n');
  const json = `{\n  "format": ${JSON.stringify(out.format)},\n  "page": ${JSON.stringify(out.page)},\n  "note": ${JSON.stringify(out.note)},\n${only ? `  "sets": ${JSON.stringify(only)},\n` : ''}  "questions": {\n${body}\n  }\n}\n`;
  fs.writeFileSync(`${page.file}.practice.json`, json);
  console.log(`wrote ${path.relative(ROOT, page.file)}.practice.json: ${Object.keys(questions).length} questions${only ? ` from ${only.join(', ')} only` : ''}, ${Object.values(questions).filter((v) => !v.c.length).length} on no card, ${changed} changed by fixes`);
}

function check(folder) {
  const folders = folder ? [folder] : fs.readdirSync(CONTENT).filter((f) => fs.existsSync(path.join(CONTENT, f, 'subject.json')));
  let bad = 0;
  for (const f of folders) {
    const pages = narratedPages(f);
    if (!pages.length) continue;
    const sets = courseSets(f);
    const keys = new Set(sets.flatMap((s) => s.questions.map((q) => `${s.slug}:${q.n}`)));
    for (const page of pages) {
      const pins = pinsOf(page);
      const p = practiceFor(page.html, sets.map((s) => ({ slug: s.slug, questions: s.questions })), { pins });
      const gone = pins ? Object.keys(pins.questions).filter((k) => !keys.has(k)) : [];
      const fresh = pins ? p.why.filter((w) => w.how !== 'pin').map((w) => w.key) : [];
      console.log(`${f}/${page.name}: ${p.total} questions, ${pins ? `${p.audited} audited, ${p.unaudited} not yet audited${fresh.length ? ` (${fresh.slice(0, 12).join(', ')}${fresh.length > 12 ? ', …' : ''})` : ''}` : 'no audited placements yet'}${p.lost.length ? `, ${p.lost.length} pinned to a lost card: ${p.lost.slice(0, 5).join(', ')}` : ''}${gone.length ? `, ${gone.length} pins for questions no set has: ${gone.slice(0, 5).join(', ')}` : ''}`);
      if (p.lost.length || gone.length) bad++;
    }
  }
  if (bad) process.exit(1);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const run = { dump, review, labels, show, cards, freeze, check }[cmd];
  if (!run || (cmd !== 'check' && !positional[0])) {
    console.error('usage: node scripts/narrated-audit.mjs <dump|review|labels|show|cards|freeze|check> "<Course folder>" [options] (see the top of this file)');
    process.exit(2);
  }
  run(positional[0]);
}
