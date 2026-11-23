// Præcise ord på skrivefladen (ADR-0073): markerer brede ord med en svag streg og holder styr på,
// hvilket fund markøren står i, så fanen Sprog kan vise forslagene. Logikken er i src/sprog/praecis.ts.
// Ordlisten (ca. 200 kB) hentes først, når afsnittet slås til, som ordklasserne. Analysen kører på
// hovedtråden 400 ms efter sidste tastetryk: et opslag pr. ord, målt i testen til 200 sider.

import { StateEffect, StateField, type EditorState, type Range } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, type DecorationSet, type ViewUpdate } from "@codemirror/view";

import { buildIndex, findBroad, suggestionsFor, withoutHeadings, type Index, type Occurrence, type PreciseData, type Suggestions } from "../sprog/praecis.ts";
import { mask } from "./styleRules.ts";
import { withoutOthers } from "./styleCheck.ts";

export type { Occurrence, Suggestions } from "../sprog/praecis.ts";

let enabled = false;
let level: 1 | 2 | 3 = 1;
let ignore: ReadonlySet<string> = new Set();
let index: Index | null = null;
let loading: Promise<Index> | null = null;
/** »Spring over«: opslagsordet i netop denne sætning, så længe programmet kører. */
const skippedHere = new Set<string>();
/** Om analysen har kørt på den nuværende tekst (fanen skriver »læser teksten« indtil da). */
let ready = false;

const setOccs = StateEffect.define<Occurrence[]>();

const field = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    for (const e of tr.effects) {
      if (!e.is(setOccs)) continue;
      const out: Range<Decoration>[] = [];
      for (const o of e.value) {
        if (o.to <= o.from || o.to > tr.state.doc.length) continue;
        const title = index?.data.heads[o.head].q ?? "";
        out.push(Decoration.mark({ class: o.strong ? "gt-praecis gt-praecis-staerk" : "gt-praecis", attributes: { title }, occ: o }).range(o.from, o.to));
      }
      return Decoration.set(out, true);
    }
    return tr.docChanged ? deco.map(tr.changes) : deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

/** Fundene med deres plads nu (flyttet med teksten siden analysen). */
export function preciseList(state: EditorState): Occurrence[] {
  const out: Occurrence[] = [];
  if (!enabled) return out;
  state.field(field, false)?.between(0, state.doc.length, (from, to, deco) => {
    const o = (deco.spec as { occ?: Occurrence }).occ;
    if (o) out.push({ ...o, from, to });
  });
  return out;
}

/** Fundet ved `pos` (markøren eller musen), ellers null. */
export function preciseAt(state: EditorState, pos: number): Occurrence | null {
  let hit: Occurrence | null = null;
  state.field(field, false)?.between(pos, pos, (from, to, deco) => {
    const o = (deco.spec as { occ?: Occurrence }).occ;
    if (!o || pos < from || pos > to) return;
    hit = { ...o, from, to };
    return false;
  });
  return hit;
}

export function preciseReady(): boolean {
  return enabled && ready;
}

/** Forslagene til et fund i teksten, som den står nu. */
export function preciseSuggestions(state: EditorState, occ: Occurrence): Suggestions | null {
  if (!index) return null;
  return suggestionsFor(state.doc.toString(), occ, index.data);
}

/** Opslagsordet for et fund (»glad«, »kigge på«). */
export function preciseHead(occ: Occurrence): string {
  return index?.data.heads[occ.head].w ?? "";
}

/** Sætningen omkring et fund: nøglen for »Spring over«. */
function sentenceKey(state: EditorState, occ: Occurrence): string {
  const line = state.doc.lineAt(occ.from);
  const rel = occ.from - line.from;
  const before = line.text.slice(0, rel).search(/[^.!?]*$/);
  const afterRel = line.text.slice(rel).search(/[.!?]/);
  const sentence = line.text.slice(before, afterRel < 0 ? undefined : rel + afterRel);
  return `${preciseHead(occ)}|${sentence.trim()}`;
}

/** Sæt et forslag ind i stedet for fundet. Fortryd med Ctrl+Z. */
export function applyPrecise(view: EditorView, occ: Occurrence, text: string): boolean {
  // Står ordet der stadig? Et kort eller en menu fra før en rettelse må ikke skrive over noget andet.
  const head = index?.data.heads[occ.head];
  const words = view.state.sliceDoc(occ.from, occ.to).toLowerCase().split(/[^\p{L}\p{M}'’-]+/u);
  if (!head || !words.some((w) => w in head.f)) return false;
  view.dispatch({ changes: { from: occ.from, to: occ.to, insert: text }, selection: { anchor: occ.from + text.length }, userEvent: "input.precise" });
  return true;
}

/** »Spring over«: fundet forsvinder, så længe sætningen står uændret og programmet kører. */
export function skipPrecise(view: EditorView, occ: Occurrence): void {
  skippedHere.add(sentenceKey(view.state, occ));
  view.plugin(runner)?.schedule(0);
}

/** Næste fund efter `pos`, ellers det første. Markerer det og ruller det frem. */
export function jumpPrecise(view: EditorView, pos: number): Occurrence | null {
  const list = preciseList(view.state);
  const next = list.find((o) => o.from > pos) ?? list[0];
  if (!next) return null;
  view.dispatch({ selection: { anchor: next.from, head: next.to }, scrollIntoView: true });
  return next;
}

/** Fundet ved markøren skifter: fanen Sprog viser det nye. */
let lastAtCursor = "";
function announce(): void {
  window.dispatchEvent(new Event("gt-praecis"));
}

async function load(): Promise<Index> {
  loading ??= import("../assets/praecise-ord.json").then((m) => (index = buildIndex(m.default as unknown as PreciseData)));
  return loading;
}

const runner = ViewPlugin.fromClass(
  class {
    timer: number | undefined;
    view: EditorView;
    shown = false;
    constructor(view: EditorView) {
      this.view = view;
      this.schedule(0);
    }
    update(u: ViewUpdate) {
      if (u.docChanged && enabled) {
        ready = false;
        this.schedule(400);
      }
      if (u.selectionSet || u.docChanged) {
        const at = enabled ? preciseAt(u.state, u.state.selection.main.head) : null;
        const key = at ? `${at.from}:${at.to}` : "";
        if (key !== lastAtCursor) {
          lastAtCursor = key;
          // Ikke midt i en opdatering: fanen læser editorens tilstand.
          queueMicrotask(announce);
        }
      }
    }
    schedule(ms: number) {
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.run(), ms);
    }
    async run() {
      if (!enabled) {
        if (this.shown) this.view.dispatch({ effects: setOccs.of([]) });
        this.shown = false;
        ready = false;
        announce();
        return;
      }
      const idx = await load();
      const state = this.view.state;
      if (!enabled) return;
      // »Spring over« fjernes i findBroad, før gentagelserne i afsnittet tælles.
      const skip = skippedHere.size ? (o: Occurrence) => skippedHere.has(sentenceKey(state, o)) : undefined;
      const found = findBroad(mask(withoutHeadings(withoutOthers(state))), idx, { level, ignore, skip });
      if (this.view.state.doc !== state.doc) return this.schedule(100);
      this.view.dispatch({ effects: setOccs.of(found) });
      this.shown = true;
      ready = true;
      announce();
    }
    destroy() {
      window.clearTimeout(this.timer);
    }
  },
);

/** Indstillingerne: slået til, niveau og ord, brugeren har sagt god for. Et skift tjekker igen. */
export function setPrecise(view: EditorView, on: boolean, lvl: 1 | 2 | 3, ignored: readonly string[]): void {
  const sameIgnore = ignored.length === ignore.size && ignored.every((w) => ignore.has(w));
  if (on === enabled && lvl === level && sameIgnore) return;
  enabled = on;
  level = lvl;
  ignore = new Set(ignored);
  view.plugin(runner)?.schedule(0);
}

export const precise = [field, runner];

// En svag streg under ordet, tegnet som baggrund, så den kan stå sammen med stiltjekkets streger.
export const preciseTheme = EditorView.theme({
  ".gt-praecis": {
    backgroundImage: "linear-gradient(to right, var(--praecis) 60%, transparent 60%)",
    backgroundSize: "5px 1.5px",
    backgroundRepeat: "repeat-x",
    backgroundPosition: "0 100%",
    paddingBottom: "1px",
  },
  ".gt-praecis-staerk": { backgroundImage: "linear-gradient(var(--praecis), var(--praecis))", backgroundSize: "100% 1.5px" },
});
