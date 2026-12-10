// Case names on a document page. A Word document with "<file>.cases.json" beside it gets each
// italic case name turned into a link that opens the case's card in the reference popup
// (src/assets/refs.js): the course outline's case box, or a card the file itself adds for a case
// the outline has no box for. Names are matched here, at build time, so a name that matches no
// card is reported by the build instead of failing quietly on the page. The file is read with
// JSON.parse only, never run. Format: docs/case-links.md.

import { decodeEntities } from './text.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** A name as lowercase words, with quotes evened out and closing dots and commas dropped: "O’Brien", "Inc.," */
const words = (s) => s.toLowerCase().replace(/[’‘]/g, "'").replace(/[.,;:]+(?=\s|$)/g, '').split(/\s+/).filter(Boolean);
const same = (a, b) => a.length === b.length && a.every((w, i) => w === b[i]);
/** Whether `part` runs word for word somewhere inside `whole` ("ladue" in "city of ladue"). */
const within = (whole, part) => part.length > 0 && whole.some((_, i) => part.every((w, j) => whole[i + j] === w));
const parties = (name) => { const at = name.indexOf(' v. '); return at < 0 ? [name, ''] : [name.slice(0, at), name.slice(at + 4)]; };

/**
 * The file's own JSON, checked: { aliases: { "<name as written>": "<case title or name>" }, cards: [...] }.
 * A card needs `name` ("Pickering v. Board of Education") and `year`; `court` ("8-1, Marshall, J."),
 * `rule`, `facts`, `held` and `note` are plain text.
 */
export function readCaseLinks(json) {
  const data = JSON.parse(json);
  if (data?.schema !== 'case-links/v1') throw new Error('expected "schema": "case-links/v1"');
  const aliases = data.aliases ?? {};
  if (typeof aliases !== 'object' || Array.isArray(aliases) || Object.values(aliases).some((v) => typeof v !== 'string')) throw new Error('"aliases" maps a name as written to a case title');
  const cards = data.cards ?? [];
  if (!Array.isArray(cards)) throw new Error('"cards" is a list');
  cards.forEach((c, i) => {
    if (typeof c?.name !== 'string' || !/ v\. /.test(c.name)) throw new Error(`cards[${i}] needs a "name" with " v. " in it`);
    if (!c.year) throw new Error(`cards[${i}] (${c.name}) needs a "year"`);
    for (const k of ['court', 'rule', 'facts', 'held', 'note']) if (c[k] != null && typeof c[k] !== 'string') throw new Error(`cards[${i}] (${c.name}): "${k}" is text`);
  });
  return { aliases, cards };
}

/** The file's cards as the reference index holds a case: laid out like an outline's case box. */
export function caseCards(cards) {
  return cards.map((c) => {
    const title = `${c.name} (${c.year})`;
    const line = (label, text) => (text ? `<b>${label}:</b> ${esc(text)}` : '');
    const html = `<aside class="callout callout-case"><span class="callout-tag">case</span><p class="callout-title">${esc(title)}</p>`
      + (c.court ? `<p class="meta"><i>${esc(c.court)}</i></p>` : '')
      + (c.rule ? `<div class="rule">${line('Rule', c.rule)}</div>` : '')
      + (c.facts || c.held ? `<p>${[line('Facts', c.facts), line('Held', c.held)].filter(Boolean).join(' ')}</p>` : '')
      + (c.note ? `<p>${line('Note', c.note)}</p>` : '')
      + '</aside>';
    // No keys: the page names these cases itself, so the popup's own matching never has to find them.
    return { key: '', keys: [], vs: [], name: c.name, title, html };
  });
}

/**
 * The card a name as written points to. An alias decides it outright. Otherwise the whole name
 * wins ("Texas v. Johnson"), then both sides ("Watchtower v. Stratton" for Watchtower Bible &
 * Tract Society v. Village of Stratton), then one party ("Johnson"). Returns the case's index,
 * -1 when no card matches, or -2 when two cards match equally well and no alias picks one.
 */
export function findCase(text, cases, aliases = {}) {
  const byTitle = (t) => {
    const hit = cases.findIndex((c) => c.title === t);
    if (hit >= 0) return hit;
    const named = cases.flatMap((c, i) => (c.name === t ? [i] : []));
    return named.length === 1 ? named[0] : -1;
  };
  const key = text.replace(/[’‘]/g, "'");
  const alias = Object.keys(aliases).find((a) => a.replace(/[’‘]/g, "'") === key);
  if (alias) return byTitle(aliases[alias]);
  const t = words(text);
  if (!t.length) return -1;
  const [a, b] = parties(text).map(words);
  const tiers = [[], [], []];
  cases.forEach((c, i) => {
    const [p1, p2] = parties(c.name).map(words);
    if (same(words(c.name), t) || same(words(c.title), t)) tiers[0].push(i);
    else if (b.length ? within(p1, a) && within(p2, b) : false) tiers[1].push(i);
    else if (!b.length && (within(p1, t) || within(p2, t))) tiers[2].push(i);
  });
  const best = tiers.find((x) => x.length);
  return !best ? -1 : best.length === 1 ? best[0] : -2;
}

/**
 * The page's HTML with each italic case name marked for the popup:
 * <em><span class="rx-case" data-case="<title>">Johnson</span></em>. refs.js turns the span into a
 * link once the index is in; until then, and without scripts, it reads as the plain italic name.
 * `cases` is the course's cases followed by the file's own cards. Also returns how many names were
 * linked, the cases they reach, and the italic names left alone: `unmatched` (no card) and
 * `ambiguous` (several cards, so the file needs an alias).
 */
export function linkCaseNames(html, cases, aliases = {}) {
  const used = new Set(), unmatched = new Set(), ambiguous = new Set();
  let linked = 0;
  const out = html.replace(/<em>([^<]+)<\/em>/g, (whole, inner) => {
    const text = decodeEntities(inner).replace(/\s+/g, ' ').trim();
    // A sentence in italics is prose, not a name.
    if (text.length > 90 || !/^[A-Z0-9]/.test(text)) return whole;
    const i = findCase(text, cases, aliases);
    if (i < 0) { (i === -2 ? ambiguous : unmatched).add(text); return whole; }
    used.add(i);
    linked++;
    return `<em><span class="rx-case" data-case="${esc(cases[i].title)}">${inner}</span></em>`;
  });
  return { html: out, linked, used: [...used].sort((x, y) => x - y), unmatched: [...unmatched], ambiguous: [...ambiguous] };
}
