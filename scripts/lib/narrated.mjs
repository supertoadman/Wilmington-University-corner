// Narrated outlines: the pages the Recite outline tools' build-recite-narrated.mjs makes, which play a recorded
// narration in step with their cards. Each carries its data in <script type="application/json" id="nr-data">.
// Their "Build my audio" can queue picks from every narrated outline on the site, so the site's copy of each
// gets #nr-mix: the list of them all, with links relative to the page. Downloads and ZIPs stay as written (a
// downloaded page builds from its own outline only). The data is read with JSON.parse only, never run.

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
