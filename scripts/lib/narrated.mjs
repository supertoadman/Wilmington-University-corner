// Narrated outlines: the pages the Recite outline tools' build-recite-narrated.mjs makes, which play a recorded
// narration in step with their cards. Each carries its data in <script type="application/json" id="nr-data">.
// Their "Build my audio" can queue picks from every narrated outline on the site, so the site's copy of each
// gets #nr-mix: the list of them all, with links relative to the page. Downloads and ZIPs stay as written (a
// downloaded page builds from its own outline only). The data is read with JSON.parse only, never run.

import { createHash } from 'node:crypto';
import { matcher } from './outline.mjs';
import { decodeEntities } from './text.mjs';
import { splitTopic } from '../../src/assets/answer-log.js';

const DATA = /<script type="application\/json" id="nr-data">([\s\S]*?)<\/script>/;

/** A narrated page's key and title from its nr-data block, or null when the page isn't one. */
export function narratedInfo(html) {
  const m = DATA.exec(html);
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    return typeof d.key === 'string' && typeof d.title === 'string' && Array.isArray(d.boxes) ? { key: d.key, title: d.title } : null;
  } catch {
    return null;
  }
}

/** Adds the #nr-mix list ({ outlines: [{ key, title, course, url }] }) just before the page's nr-data block. */
export function injectNarratedMix(html, outlines) {
  const m = DATA.exec(html);
  if (!m) return html;
  const json = JSON.stringify({ outlines }).replace(/</g, '\\u003c');
  return `${html.slice(0, m.index)}<script type="application/json" id="nr-mix">${json}</script>\n${html.slice(m.index)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Practice: the course's questions that go with each card, so the page can offer "Practice this" for a rule, a case
// or a whole part. The site's copy gets the list as #nr-practice: { shuffle, back, course, sets: [set slugs],
// cards: { rid: [[set index, n], ...] } }, where shuffle is Shuffle mode's address from the page and back is the
// page's own document page from Shuffle mode. A question joins:
//   1. the card for each rule number its topic names ("Rule 404(b)(2): ...", "§ 2-723(1)"), the closest one
//      (404(b) over 404, § 2-207 over § 2-207(1) for a question on § 2-207 as a whole), and the card for each
//      case its topic names ("... · Mahmoud", "Huddleston: ...");
//   2. else the one card whose text (what it shows and what the narration says) it is most like, if any is close:
//      among the cards for the rule numbers its topic area names ("Buyer's damages (§§ 2-712, 2-713, 2-715)"),
//      unless a card outside them is far more alike.
// Those rules only guess. A page's audited placements (<file>.practice.json beside it, docs/narrated-practice.md,
// written by scripts/narrated-audit.mjs) override them for every question they list, by set slug, number and a
// fingerprint of its text, so a question shows up only on the cards someone checked it belongs to.
// ---------------------------------------------------------------------------------------------------------------

const MIN_SCORE = 0.08; // the least text likeness that places a question with no rule number or case name

const YEAR = /^(1[7-9]|20)\d\d$/;
const RANGE_GAP = /^\s*(?:–|—|to|through)\s*(?:§+\s*)?$/;

/**
 * The rule numbers in a cite or a topic, each as its parts ("404(b)(2)" -> ["404", "b", "2"]): FRE-style numbers
 * of three or four digits, UCC sections ("2-207", "2A-103(1)(g)"), dotted rules ("1.6"), and ranges between them
 * ("601–603", "§§ 2-704 to 2-710"). Years and short numbers ("Week 3", "Ch. 11", "6–3") are left out.
 */
export function ruleRefs(text) {
  const re = /(?<![\w.\-])(\d+[A-Z]?-\d+[A-Z]?|\d+\.\d+|\d{3,4})(?![\w-])((?:\([A-Za-z0-9]{1,4}\))*)/g;
  const found = [];
  for (const m of String(text).matchAll(re)) {
    const subs = [...m[2].matchAll(/\(([^)]+)\)/g)].map((x) => x[1].toLowerCase());
    found.push({ base: m[1].toLowerCase(), subs, at: m.index, end: m.index + m[0].length });
  }
  const out = [];
  const seen = new Set();
  const add = (parts) => { const k = parts.join('|'); if (!seen.has(k)) { seen.add(k); out.push(parts); } };
  const span = (a, b, make) => { if (b > a && b - a <= 40) for (let n = a; n <= b; n++) add([make(n)]); };
  for (let i = 0; i < found.length; i++) {
    const f = found[i];
    // "413-415" written with a hyphen is a range of rules, not a UCC section (those start with an article number).
    const hy = /^(\d{3,4})-(\d{3,4})$/.exec(f.base);
    if (hy) { span(+hy[1], +hy[2], String); continue; }
    if (YEAR.test(f.base)) continue;
    const next = found[i + 1];
    if (next && RANGE_GAP.test(String(text).slice(f.end, next.at))) {
      const a = /^(\d+a?-)?(\d+)$/.exec(f.base), b = /^(\d+a?-)?(\d+)$/.exec(next.base);
      if (a && b && (a[1] || '') === (b[1] || '') && !YEAR.test(next.base)) { span(+a[2], +b[2], (n) => `${a[1] || ''}${n}`); i++; continue; }
    }
    add([f.base, ...f.subs]);
  }
  return out;
}

/** How closely a question's rule number fits a card's: 0 when they differ; more for more parts in common, plus one when equal. */
export function refFit(q, c) {
  if (q[0] !== c[0]) return 0;
  const n = Math.min(q.length, c.length);
  let k = 1;
  while (k < n && q[k] === c[k]) k++;
  return k < n ? 0 : 2 * k + (q.length === c.length ? 1 : 0);
}

const stripTags = (h) => decodeEntities(h.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// A cite segment that reads as a name: no digits, every word capitalized ("Old Chief", "Peña-Rodriguez", "Roth
// Steel"). It names a case only if the outline never writes it in lowercase, which leaves out headings such as
// "Modification" or "Checklist".
const NAMEISH = /^\p{Lu}[\p{L}'’.-]*(?: (?:v\. )?\p{Lu}[\p{L}'’.-]*){0,3}$/u;
const nameRe = (x) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(x)}(?![\\p{L}\\p{N}])`, 'u');

/** The page's cards (rules and cases), each with its rule numbers, case names and text, for matching questions. */
export function narratedCards(html) {
  const m = DATA.exec(html);
  if (!m) return [];
  const D = JSON.parse(m[1]);
  const cards = D.boxes.filter((b) => b.k === 'r' && b.rid).map((b) => {
    const card = new RegExp(`<article\\b[^>]*\\sid="${escapeRe(b.id)}"[^>]*>([\\s\\S]*?)</article>`).exec(html);
    const said = (D.caps || []).filter(([t]) => t >= b.t - 0.1 && t < b.end).map(([, x]) => x).join(' ');
    const head = `${b.cite || ''} ${b.title || ''}`;
    // A case card's short name ("Mahmoud"; "Davis · Hammon" for a pair), and any case its cite names.
    const names = new Set(b.case ? String(b.short || '').split(/\s+·\s+/) : []);
    for (const seg of String(b.cite || '').replace(/\([^)]*\)/g, ' ').split(/\s+·\s+/)) if (!/\d/.test(seg) && NAMEISH.test(seg.trim())) names.add(seg.trim());
    return { rid: b.rid, s: b.s, refs: ruleRefs(b.cite || ''), names: [...names].filter((x) => x.length >= 3), text: `${head} ${head} ${card ? stripTags(card[1]) : ''} ${said}` };
  });
  const all = cards.map((c) => c.text).join(' ');
  for (const c of cards) c.names = c.names.filter((x) => !all.includes(x.toLowerCase())).map(nameRe);
  return cards;
}

/** A short fingerprint of a question (its stem and keyed answer), so an audited placement lapses when either changes. */
export function questionHash(q) {
  const norm = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  return createHash('sha1').update(`${norm(q.q)}\n${norm(q.o?.[q.a])}`).digest('hex').slice(0, 8);
}

/** The audited placements beside a narrated page (<file>.practice.json), or null; see docs/narrated-practice.md. */
export function readPracticePins(text) {
  const d = JSON.parse(text);
  if (d?.format !== PINS_FORMAT || !d.questions || typeof d.questions !== 'object') throw new Error(`not a ${PINS_FORMAT} file`);
  if (d.sets !== undefined && !(Array.isArray(d.sets) && d.sets.length && d.sets.every((s) => typeof s === 'string' && s))) throw new Error('"sets" must be a list of set slugs');
  return d;
}
export const PINS_FORMAT = 'narrated-practice/v1';

/**
 * Which of a course's questions go with each card of a narrated page. sets: [{ slug, questions }] in the
 * play/data shape (q, o, a, e, oe, topic, n). pins: the page's audited placements (readPracticePins), which win
 * for every question they list with a matching fingerprint ("<set>:<n>": { h, c: [rids] }, c may be empty);
 * the rules above place the rest. A pin file's optional "sets" (a list of set slugs) limits the page to those sets:
 * the course's other sets are left out of it altogether, so a narration written from one set quizzes on that set.
 * Returns { sets, cards, placed, total, audited, unaudited, lost, why }, where
 * cards maps each card's rid to [[set index, n], ...], only sets with a placed question are listed, lost names
 * pinned cards the page no longer has, and why lists each question's cards and how they were chosen (pin, rule,
 * case, area or text, with the text likeness).
 */
export function practiceFor(html, sets, { pins = null } = {}) {
  const cards = narratedCards(html);
  const out = { sets: [], cards: {}, placed: 0, total: 0, audited: 0, unaudited: 0, lost: [], why: [] };
  if (!cards.length) return out;
  const byRid = new Map(cards.map((c, i) => [c.rid, i]));
  const pinned = pins?.questions || null;
  if (Array.isArray(pins?.sets)) sets = sets.filter((s) => pins.sets.includes(s.slug));
  const match = matcher(cards.map((c) => ({ text: c.text })));
  const setIndex = new Map();
  const put = (ci, slug, n) => {
    if (!setIndex.has(slug)) { setIndex.set(slug, out.sets.length); out.sets.push(slug); }
    (out.cards[cards[ci].rid] ||= []).push([setIndex.get(slug), String(n)]);
  };
  // The best card for one rule number: the most parts in common, then the card with fewer numbers of its own (one
  // on FRE 412(a) over one comparing 403, 609, 412 and 703), then the exact number, then the more alike in text.
  const bestFor = (ref, scores) => {
    let best = -1, key = null;
    cards.forEach((c, i) => {
      const fit = Math.max(0, ...c.refs.map((r) => refFit(ref, r)));
      if (!fit) return;
      const k = [fit >> 1, -c.refs.length, fit & 1, scores[i]];
      const j = key ? k.findIndex((x, n) => x !== key[n]) : 0;
      if (!key || (j >= 0 && k[j] > key[j])) { key = k; best = i; }
    });
    return best;
  };
  for (const { slug, questions } of sets) {
    for (const q of questions) {
      out.total++;
      const key = `${slug}:${q.n}`;
      const pin = pinned?.[key];
      if (pin && pin.h === questionHash(q)) {
        out.audited++;
        const at = [];
        for (const rid of pin.c || []) { if (byRid.has(rid)) at.push(byRid.get(rid)); else out.lost.push(`${key} → ${rid}`); }
        const chosen = [...new Set(at)].sort((a, b) => a - b);
        if (chosen.length) out.placed++;
        for (const i of chosen) put(i, slug, q.n);
        out.why.push({ key, cards: chosen.map((i) => cards[i].rid), how: 'pin' });
        continue;
      }
      if (pinned) out.unaudited++;
      const [area, tag] = splitTopic(q.topic);
      const scores = match.scores([q.q, q.o?.[q.a], q.e, q.oe?.[q.a]].filter(Boolean).join(' '), q.topic || '');
      const chosen = new Set();
      const tagText = tag || area;
      const hows = [];
      for (const ref of ruleRefs(tagText)) { const i = bestFor(ref, scores); if (i >= 0) { chosen.add(i); hows[0] = 'rule'; } }
      cards.forEach((c, i) => { if (c.names.some((re) => re.test(tagText))) { chosen.add(i); hows[1] = 'case'; } });
      let how = hows.filter(Boolean).join('+'), score = null;
      if (!chosen.size) {
        let best = -1, inArea = -1;
        const refs = tag ? ruleRefs(area) : [];
        scores.forEach((s, i) => {
          if (best < 0 || s > scores[best]) best = i;
          if (refs.some((r) => cards[i].refs.some((x) => refFit(r, x))) && (inArea < 0 || s > scores[inArea])) inArea = i;
        });
        // The area's own rules win unless another card is far more alike ("Relevance and Rule 403 — Old Chief: ...").
        const byArea = inArea >= 0 && scores[best] < 1.5 * scores[inArea];
        if (byArea) best = inArea;
        if (best >= 0) score = Math.round(scores[best] * 1000) / 1000;
        if (best >= 0 && scores[best] >= MIN_SCORE) { chosen.add(best); how = byArea ? 'area' : 'text'; }
      }
      if (chosen.size) out.placed++;
      const sorted = [...chosen].sort((a, b) => a - b);
      for (const i of sorted) put(i, slug, q.n);
      out.why.push({ key, cards: sorted.map((i) => cards[i].rid), how: how || 'none', ...(score != null && { score }) });
    }
  }
  return out;
}

/** Adds the #nr-practice list just before the page's nr-data block (the site's copy only, like #nr-mix). */
export function injectNarratedPractice(html, practice) {
  const m = DATA.exec(html);
  if (!m) return html;
  const json = JSON.stringify(practice).replace(/</g, '\\u003c');
  return `${html.slice(0, m.index)}<script type="application/json" id="nr-practice">${json}</script>\n${html.slice(m.index)}`;
}

// ---------------------------------------------------------------------------------------------------------------
// The narrated checklist: a page that plays a recording a sentence at a time (the First Amendment essay checklist),
// made by its own generator, with its data in <script type="application/json" id="cn-data">. After each part it can
// stop and offer a drill page on that part or the course's quiz questions on it, so the site's copy gets #cn-site:
// { shuffle, back, course, drill, sets: [set slugs], stops: { stop id: [[set index, n], ...] } }, where shuffle is
// Shuffle mode's address from the page, back is the page's own document page from Shuffle mode, and drill is the
// drill page's served file beside it. Which questions go with which stop is never guessed: only the placements in
// <file>.practice.json beside the page (format checklist-practice/v1, written by the page's own tools) are used,
// each with the question's fingerprint, so a rewritten question drops off until it is placed again.
// A downloaded copy has no #cn-site and only plays.
// ---------------------------------------------------------------------------------------------------------------

const CHECKLIST_DATA = /<script type="application\/json" id="cn-data">([\s\S]*?)<\/script>/;
export const CHECKLIST_PINS_FORMAT = 'checklist-practice/v1';

/** A narrated checklist's key, title, drill file and stop ids from its cn-data block, or null when the page isn't one. */
export function checklistInfo(html) {
  const m = CHECKLIST_DATA.exec(html);
  if (!m) return null;
  try {
    const d = JSON.parse(m[1]);
    if (typeof d.key !== 'string' || typeof d.title !== 'string' || !Array.isArray(d.stops)) return null;
    return { key: d.key, title: d.title, drill: typeof d.drill === 'string' ? d.drill : null, stops: d.stops.map((s) => String(s.id)) };
  } catch {
    return null;
  }
}

/** The placements beside a narrated checklist (<file>.practice.json): { sets?: [set slugs], questions: { "<set>:<n>": { h, s: [stop ids] } } }. */
export function readChecklistPins(text) {
  const d = JSON.parse(text);
  if (d?.format !== CHECKLIST_PINS_FORMAT || !d.questions || typeof d.questions !== 'object') throw new Error(`not a ${CHECKLIST_PINS_FORMAT} file`);
  if (d.sets !== undefined && !(Array.isArray(d.sets) && d.sets.length && d.sets.every((s) => typeof s === 'string' && s))) throw new Error('"sets" must be a list of set slugs');
  return d;
}

/**
 * Which of a course's questions each stop of a narrated checklist offers. stops: the page's stop ids; sets:
 * [{ slug, questions }] in the play/data shape; pins: readChecklistPins() or null. Returns { sets, stops, placed,
 * total, stale, lost }: stops maps a stop id to [[set index, n], ...], only sets with a placed question are
 * listed, stale counts questions whose text changed since they were placed (or that were never placed), and lost
 * names placements on a stop the page no longer has. A placements file's optional "sets" (a list of set slugs)
 * limits the page to those sets: the course's other sets are left out of it altogether, neither offered nor
 * counted, so a checklist with a question set written for it quizzes on that set alone.
 */
export function checklistPractice(stops, sets, pins) {
  const out = { sets: [], stops: {}, placed: 0, total: 0, stale: 0, lost: [] };
  if (Array.isArray(pins?.sets)) sets = sets.filter((s) => pins.sets.includes(s.slug));
  const known = new Set(stops);
  const setIndex = new Map();
  for (const { slug, questions } of sets) {
    for (const q of questions) {
      out.total++;
      const key = `${slug}:${q.n}`;
      const pin = pins?.questions?.[key];
      if (!pin || pin.h !== questionHash(q)) { out.stale++; continue; }
      const at = [...new Set(Array.isArray(pin.s) ? pin.s.map(String) : [])];
      let any = false;
      for (const id of at) {
        if (!known.has(id)) { out.lost.push(`${key} → ${id}`); continue; }
        if (!setIndex.has(slug)) { setIndex.set(slug, out.sets.length); out.sets.push(slug); }
        (out.stops[id] ||= []).push([setIndex.get(slug), String(q.n)]);
        any = true;
      }
      if (any) out.placed++;
    }
  }
  return out;
}

/** Adds the #cn-site block just before the page's cn-data block (the site's copy only). */
export function injectChecklistSite(html, site) {
  const m = CHECKLIST_DATA.exec(html);
  if (!m) return html;
  const json = JSON.stringify(site).replace(/</g, '\\u003c');
  return `${html.slice(0, m.index)}<script type="application/json" id="cn-site">${json}</script>\n${html.slice(m.index)}`;
}
