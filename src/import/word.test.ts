import { test } from "node:test";
import assert from "node:assert/strict";
import { wordToMarkdown, type WordDiff } from "./word.ts";

/** Rusts `word_diff` i det små: fælles begyndelse og slutning, resten er én ændring. */
const diff: WordDiff = async (old, next) => {
  let a = 0;
  while (a < old.length && a < next.length && old[a] === next[a]) a++;
  let b = 0;
  while (b < old.length - a && b < next.length - a && old[old.length - 1 - b] === next[next.length - 1 - b]) b++;
  return a === old.length && a === next.length ? [] : [{ from: a, to: old.length - b, insert: next.slice(a, next.length - b) }];
};

async function wordFile(md: string, edit?: (xml: string) => string, comments?: string): Promise<ArrayBuffer> {
  const JSZip = (await import("jszip")).default;
  const { wordDocument } = await import("../print/word.ts");
  const { metaFor } = await import("../print/render.ts");
  const zip = await JSZip.loadAsync(await wordDocument(md, metaFor(md, "x.md", "Kim Skribent"), { includeDimmed: false }));
  if (edit) zip.file("word/document.xml", edit(await zip.file("word/document.xml")!.async("string")));
  if (comments) zip.file("word/comments.xml", comments);
  return zip.generateAsync({ type: "arraybuffer" });
}

test("en Word-fil uden rettelser bliver ren markdown", async () => {
  const r = await wordToMarkdown(await wordFile("# Titel\n\nEn **fed** sætning.\n"), diff);
  assert.equal(r.changes, 0);
  assert.equal(r.comments, 0);
  assert.match(r.markdown, /^# Titel$/m);
  assert.match(r.markdown, /En \*\*fed\*\* sætning\./);
  assert.doesNotMatch(r.markdown, /\{\+\+|\{~~|<!--/);
});

test("redaktørens rettelse og kommentar kommer med som CriticMarkup og note", async () => {
  const bytes = await wordFile(
    "Prisen var 5 milliarder kroner.\n",
    (doc) =>
      doc.replace(
        "Prisen var 5 milliarder kroner.",
        'Prisen var </w:t></w:r><w:del w:id="1" w:author="Red"><w:r><w:delText>5</w:delText></w:r></w:del><w:ins w:id="2" w:author="Red"><w:r><w:t>6</w:t></w:r></w:ins><w:r><w:t xml:space="preserve"> milliarder kroner.</w:t></w:r><w:commentRangeEnd w:id="9"/><w:r><w:t xml:space="preserve">',
      ),
    '<w:comments><w:comment w:id="9" w:author="Red"><w:p><w:r><w:t>Kilde?</w:t></w:r></w:p></w:comment></w:comments>',
  );
  const r = await wordToMarkdown(bytes, diff);
  assert.equal(r.changes, 2);
  assert.equal(r.comments, 1);
  assert.match(r.markdown, /Prisen var \{~~5~>6~~\} milliarder kroner\. <!-- Red: Kilde\? -->/);
});
