// Case names on a document page (scripts/lib/case-links.mjs): a Word document with "<file>.cases.json"
// beside it gets its italic case names matched to case cards at build time.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readCaseLinks, caseCards, findCase, linkCaseNames } from '../scripts/lib/case-links.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const box = (title) => ({ name: title.split(/\s+\(/)[0], title, html: `<aside class="callout callout-case"><p class="callout-title">${title}</p></aside>` });
const COURSE = [
  'Texas v. Johnson (1989)',
  'New York Times v. Sullivan (1964)',
  'Rust v. Sullivan (1991)',
  'Watchtower Bible & Tract Society v. Village of Stratton (2002)',
  "United States v. O'Brien (1968)",
  'Rumsfeld v. Forum for Academic and Institutional Rights (2006)',
  'Agency for International Development v. Alliance for Open Society International (2013)',
  'Agency for International Development v. Alliance for Open Society International (2020)',
  'R.A.V. v. City of St. Paul (1992)',
].map(box);
const titleOf = (text, aliases) => { const i = findCase(text, COURSE, aliases); return i < 0 ? i : COURSE[i].title; };

test('a name is matched whole, by both sides, or by one party', () => {
  assert.equal(titleOf('Texas v. Johnson'), 'Texas v. Johnson (1989)');
  assert.equal(titleOf('Johnson'), 'Texas v. Johnson (1989)');
  assert.equal(titleOf('Watchtower v. Stratton'), 'Watchtower Bible & Tract Society v. Village of Stratton (2002)');
  assert.equal(titleOf('Rust v. Sullivan'), 'Rust v. Sullivan (1991)');
  assert.equal(titleOf('R.A.V. v. St. Paul'), 'R.A.V. v. City of St. Paul (1992)');
  // A curly apostrophe in the document is the outline's straight one.
  assert.equal(titleOf('O’Brien'), "United States v. O'Brien (1968)");
});

test('a name two cards fit is left for an alias, and a name no card fits is reported', () => {
  assert.equal(titleOf('Sullivan'), -2);
  assert.equal(titleOf('Sullivan', { Sullivan: 'New York Times v. Sullivan (1964)' }), 'New York Times v. Sullivan (1964)');
  assert.equal(titleOf('FAIR'), -1);
  assert.equal(titleOf('FAIR', { FAIR: 'Rumsfeld v. Forum for Academic and Institutional Rights (2006)' }), 'Rumsfeld v. Forum for Academic and Institutional Rights (2006)');
  // Two cards with one name are told apart by the year in the title.
  assert.equal(titleOf('Alliance for Open Society II', { 'Alliance for Open Society II': 'Agency for International Development v. Alliance for Open Society International (2020)' }),
    'Agency for International Development v. Alliance for Open Society International (2020)');
  assert.equal(titleOf('Pickering'), -1);
});

test('italic names are marked for the popup; prose in italics and other text are left alone', () => {
  const own = caseCards([{ name: 'Pickering v. Board of Education', year: 1968, court: 'Marshall, J.', rule: 'Balance <the> interests.', facts: 'A teacher wrote a letter.', held: 'Protected.' }]);
  assert.equal(own[0].title, 'Pickering v. Board of Education (1968)');
  assert.match(own[0].html, /^<aside class="callout callout-case">.*<p class="callout-title">Pickering v\. Board of Education \(1968\)<\/p>.*<b>Rule:<\/b> Balance &lt;the&gt; interests\..*<b>Facts:<\/b>.*<b>Held:<\/b> Protected\.<\/p><\/aside>$/);
  const html = '<p><em>A sentence in italics that is not a case name at all.</em> Flag burning (<em>Johnson</em>; <em>Watchtower v. Stratton</em>), <em>Pickering</em>, <em>Sullivan</em>, <em>Lochner</em>, and Johnson again.</p>';
  const out = linkCaseNames(html, [...COURSE, ...own]);
  assert.equal(out.linked, 3);
  assert.deepEqual(out.unmatched, ['A sentence in italics that is not a case name at all.', 'Lochner']);
  assert.deepEqual(out.ambiguous, ['Sullivan']);
  assert.deepEqual(out.used, [0, 3, COURSE.length]);
  assert.ok(out.html.includes('<em><span class="rx-case" data-case="Texas v. Johnson (1989)">Johnson</span></em>'));
  assert.ok(out.html.includes('data-case="Watchtower Bible &amp; Tract Society v. Village of Stratton (2002)">Watchtower v. Stratton</span>'));
  assert.ok(out.html.includes('<em><span class="rx-case" data-case="Pickering v. Board of Education (1968)">Pickering</span></em>'));
  assert.ok(out.html.endsWith('and Johnson again.</p>'), 'a name outside italics is not touched');
});

test('the file is checked when it is read', () => {
  assert.throws(() => readCaseLinks('{"cards":[]}'), /case-links\/v1/);
  assert.throws(() => readCaseLinks('{"schema":"case-links/v1","cards":[{"name":"Pickering","year":1968}]}'), /" v\. "/);
  assert.throws(() => readCaseLinks('{"schema":"case-links/v1","cards":[{"name":"A v. B"}]}'), /year/);
  assert.deepEqual(readCaseLinks('{"schema":"case-links/v1"}'), { aliases: {}, cards: [] });
});

test('every case-links file in content/ is valid and sits beside its document', () => {
  for (const dir of fs.readdirSync(path.join(ROOT, 'content'), { withFileTypes: true }).filter((d) => d.isDirectory())) {
    for (const name of fs.readdirSync(path.join(ROOT, 'content', dir.name)).filter((n) => n.endsWith('.cases.json'))) {
      const side = readCaseLinks(fs.readFileSync(path.join(ROOT, 'content', dir.name, name), 'utf8'));
      const titles = caseCards(side.cards).map((c) => c.title);
      assert.equal(new Set(titles).size, titles.length, `${name}: two cards share a title`);
      assert.ok(fs.existsSync(path.join(ROOT, 'content', dir.name, name.replace(/\.cases\.json$/, ''))), `${name}: no document beside it`);
    }
  }
});
