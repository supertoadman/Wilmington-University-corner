// Narrated outlines' "Build my audio" (scripts/lib/narrated.mjs): the site's copy of each narrated page lists every
// narrated outline, so its builder can queue picks from any of them; the files under content/ stay as generated.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { narratedInfo, injectNarratedMix } from '../scripts/lib/narrated.mjs';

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
