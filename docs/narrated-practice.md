# Narrated practice: audited question placement

A narrated outline (a `*_Narrated.html` page with an `nr-data` block) offers its course's questions per card:
"Practice this", the Practice menu, the Contents "N Qs" pills, and "Quiz me as I go". The site build decides which
questions go with which card (`practiceFor()` in `scripts/lib/narrated.mjs`) and puts the list in the served copy
(`#nr-practice`).

## Guesses and pins

Without help the build guesses: a rule number or case name in the question's topic tag picks the card, and anything
else goes to the card whose wording it is most like. The wording guess is often wrong, so each narrated page can have
audited placements beside it:

```
content/<Course>/<Page>.html.practice.json
{
  "format": "narrated-practice/v1",
  "page": "<Page>.html",
  "note": "…",
  "questions": {
    "<set slug>:<n>": { "h": "1a2b3c4d", "c": ["<rid>", "…"] },
    "<set slug>:<n>": { "h": "5e6f7a8b", "c": [] }
  }
}
```

- `c` lists the cards (the page's `rid`s) the question belongs on; `[]` means no card.
- `h` fingerprints the question's stem and keyed answer (`questionHash()`). If either changes, the pin lapses and the
  build guesses again until the question is re-audited. Topic edits don't affect it.
- Questions a pin file doesn't list (a new set, new questions) are guessed. The build log line
  `narrated practice: … (N audited, M not yet)` counts them.
- The build reads this file with `JSON.parse` only and skips it as a document (like `.meta.json`).
- An optional `"sets": ["<set slug>", …]` beside `"questions"` limits the page to those sets. The course's other
  sets are left out of it altogether: not guessed, not counted, not offered. Use it when a narration was written
  from one set, so its stops quiz on that set (Professional Responsibility Rules to Recite draws only on
  `pr-60-question-finals`, the 300 questions its explanations come from). `freeze --sets <slug,slug>` writes it, it
  stays on later freezes, and `freeze --sets all` lifts it.

Placement standard: a question goes on a card only if answering it turns on that card's rule or case, and all its
cards lie in one part: the part that teaches its topic area. A cross-reference to a rule taught elsewhere (a 403
balance in a character question, a Rule 105 instruction in a hearsay question) doesn't put it in that rule's part,
because "Practice Part X" and "Quiz me as I go" would then play it before its topic comes up. A case card takes only
questions on that case.

## Tools

`node scripts/narrated-audit.mjs` (run from the repo root; reads `content/` directly, no build needed):

| Command | What it does |
|---|---|
| `review "<Course>"` | Every active question once, by set and area, with its label and its cards on each narrated page (card lists first). |
| `dump "<Course>" [--page P] [--how text,area]` | Each card with the questions on it and how they got there. |
| `show "<Course>" EPF:1.2 …` | One question in full, with choices and rationales. |
| `cards "<Course>"` | The cards (`rid | label`) by part. |
| `freeze "<Course>" --page P [--fixes f.json] [--sets a,b]` | Writes the pin file: every question's current cards, with `{ "<set or alias>:<n>": [rids] }` fixes on top. `--sets` limits the page to those sets. |
| `check ["<Course>"]` | Counts audited, not-yet-audited, and lost pins (cards the page no longer has); exits 1 on lost pins. |

After adding or editing questions in a course with a narrated page, run `check`, review the questions it lists, and
`freeze` with fixes. After regenerating a narrated page, run `check`: a renamed card's `rid` loses its pins, and
`tests/narrated.test.mjs` fails until they are re-audited.

## The narrated checklist

`content/Con Law II/First_Amendment_Checklist_Narrated.html` (a `cn-data` block, not `nr-data`) is a different kind of
page: it plays a recording a sentence at a time and stops after each part of the essay checklist to offer the
Checklist Drill on that part or quiz questions on it. None of the above applies to it: the audit script
does not see it, and the build never guesses where its questions go. Its placements sit beside it in the same place
but in their own format:

```
content/Con Law II/First_Amendment_Checklist_Narrated.html.practice.json
{
  "format": "checklist-practice/v1",
  "note": "…",
  "sets": ["first-amendment-checklist-questions"],
  "questions": {
    "<set slug>:<n>": { "h": "1a2b3c4d", "s": ["q4"] },
    "<set slug>:<n>": { "h": "5e6f7a8b", "s": [] }
  }
}
```

- `s` lists the stops (the page's stop ids, which are the drill's part ids: `q1` … `q14`, `q16` for questions 15
  and 16 together, `religion`, `association`); `[]` means the checklist does not cover what the question tests.
- `h` is the same fingerprint as above. A question whose fingerprint no longer matches, or that the file does not
  list, is left off every stop until it is placed again.
- `sets` (optional, as for a narrated outline) limits the page to the sets it names. The course's other sets are
  left out of the page altogether: not offered, and not counted as waiting to be placed.
- The checklist quizzes only on the set written for it, `First_Amendment_Checklist_Questions.mcq.json`
  (`first-amendment-checklist-questions`): one group of questions per stop, each testing a different point of that
  part of the narration, and every question's id is `<part>.<number>`, where the part is 1 to 14 for checklist
  questions 1 to 14, 16 for questions 15 and 16, 17 for religion and 18 for expressive association (`6.14`, `17.3`),
  so Shuffle mode labels it `Q6.14`. Its source is in the
  Con Law II course folder under `Narration/Checklist/Questions` (`parts/*.mjs`, `node build.mjs` writes the
  `.mcq.json` here). Add a question with the next free number; never renumber or reuse an id. The course's other
  sets are not offered on this page, and this set is not offered on the narrated Rules to Recite, whose own pin file
  names its two sets in `"sets"`.
- The placements file is written by the page's own `map-questions.mjs` (same folder, under `Page build`), which
  reads each question's stop from the part number in its id. Run it after `npm run build`, with `--list` to read every placement, then
  build again. The build's `narrated checklist:` line says how many questions are on how many stops and how many
  are new or changed since they were placed.
- The build puts the result in the served copy as `#cn-site` (`checklistPractice()` and `injectChecklistSite()` in
  `scripts/lib/narrated.mjs`), with Shuffle mode's address, the way back, and the drill page's served file.
