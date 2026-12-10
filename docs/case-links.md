# Case cards on a document page (case-links/v1)

A Word document can make every case name in it open that case's card, in the same panel the practice pages use for Look up. Put a file named `<document>.cases.json` beside the document:

```
content/Con Law II/
  First_Amendment_Essay_Checklist.docx
  First_Amendment_Essay_Checklist.docx.cases.json
```

The course's `subject.json` needs `"refs"` with an `"outline"`, because most cards are that outline's case boxes. The file adds cards for cases the outline has no box for, and settles names the build can't match on its own. The model is the Con Law II file above.

## What gets linked

Every case name set in *italics* in the document. The build (`scripts/lib/case-links.mjs`) matches each one to a card, in this order:

1. **An alias** in the file, if the name as written has one.
2. **The whole name:** `Texas v. Johnson`.
3. **Both sides**, each found word for word inside that side of the full name: `Watchtower v. Stratton` for *Watchtower Bible & Tract Society v. Village of Stratton*.
4. **One party:** `Johnson`, `Ladue` (for *City of Ladue v. Gilleo*), `Barnette`.

A name that fits two cards equally (`Sullivan` for both *New York Times v. Sullivan* and *Rust v. Sullivan*) is not linked until an alias picks one. Italic text longer than 90 characters, or not starting with a capital letter or a digit, is treated as prose and skipped.

The build prints one line per document and warns about anything left over:

```
case links: con-law-ii/first-amendment-essay-checklist: 212 names open 106 cases (17 from its own 17 cards)
case links: …: no card for Lochner
case links: …: more than one card fits (add an alias) Sullivan
```

Read that line after changing the document. A name with no card stays plain italic text on the page.

## The file

```json
{
  "schema": "case-links/v1",
  "aliases": {
    "FAIR": "Rumsfeld v. Forum for Academic and Institutional Rights (2006)",
    "Alliance for Open Society II": "Agency for International Development v. Alliance for Open Society International (2020)"
  },
  "cards": [
    {
      "name": "Pickering v. Board of Education",
      "year": 1968,
      "court": "Marshall, J.",
      "rule": "A public employee's speech on a matter of public concern is weighed in a balance …",
      "facts": "An Illinois high school teacher was fired for sending a local newspaper a letter …",
      "held": "The firing violated the First Amendment.",
      "note": "Optional. Anything else worth a line."
    }
  ]
}
```

- **`aliases`** maps a name exactly as the document writes it to a card's title: the case name and year as the outline's case box shows them (`Name v. Name (Year)`), or one of this file's cards. Use the title, not just the name, when two cards share a name.
- **`cards`** are for cases the outline has no box for. `name` (with ` v. ` in it) and `year` are required; `court`, `rule`, `facts`, `held` and `note` are plain text, shown as the outline shows a case box. Give each card a different name and year.
- The file is read with `JSON.parse` only.

## What the reader gets

On the site's copy of the page, each linked name is a dotted-underlined link. Clicking it opens the card: beside the text on a computer, as a sheet over the bottom of the screen on a phone. Cards from the outline end with a link to their place in the outline. The Word file people download is not changed.

## Writing the Word file

A Word document with no `"theme"` is converted by mammoth, which keeps headings, bold, italics, bullets and tables and drops the rest. Three things to know:

- Type heading numbers (`1.` then a tab) and use real heading styles. Automatic list numbers are dropped, and a numbered list restarts at 1 after every paragraph that isn't in it.
- Page headers and footers are dropped, so anything a reader must see goes in the body.
- Don't mark a table's first row to repeat on each page. That makes a `<thead>`, and the site then styles the next row as a second header and hides it on phones.
