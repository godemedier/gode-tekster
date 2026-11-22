// En Word-fil som markdown, med redaktørens sporede ændringer og kommentarer, hvis den har nogen
// (tracked.ts). Bruges af pc'ens import (main.ts) og telefonens læsevisning (mobile.ts, 22/11).
// Forskellen på ordniveau kommer fra Rust (`word_diff`), så den gives med som funktion.

import { docxToMarkdown } from "./docx.ts";
import { inspect, placeComments, versions } from "./tracked.ts";
import { withRevisions } from "../editor/critic.ts";

export type WordDiff = (old: string, next: string) => Promise<{ from: number; to: number; insert: string }[]>;
export type WordText = { markdown: string; changes: number; comments: number; warnings: string[] };

export async function wordToMarkdown(bytes: ArrayBuffer, diff: WordDiff): Promise<WordText> {
  const t = await inspect(bytes);
  const changes = t.changes;
  const comments = t.comments.size;
  if (changes + comments === 0) {
    const { markdown, warnings } = await docxToMarkdown(bytes);
    return { markdown, changes, comments, warnings };
  }
  const v = await versions(bytes);
  const before = await docxToMarkdown(v.rejected);
  const after = await docxToMarkdown(v.accepted);
  const edits = await diff(before.markdown, after.markdown);
  return { markdown: placeComments(withRevisions(before.markdown, edits), t.comments), changes, comments, warnings: before.warnings };
}
