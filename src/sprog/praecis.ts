// Præcise ord (ADR-0073): brede, almindelige ord, hvor et mere præcist ord eller en konkret
// beskrivelse ofte gør sætningen bedre. Fanen Sprog markerer dem og viser forslag. Intet rettes af
// sig selv. Ren logik uden CodeMirror, så den kan testes og måles for sig (scripts/praecise-ord-maal.mjs).
//
// Data: src/assets/praecise-ord.json, bygget af scripts/praecise-ord.mjs ud fra den kuraterede
// liste scripts/praecise-ord/opslagsord.json, DanNet (CC BY-SA 4.0) og bøjningerne i COR (CC0).

import { quoteRanges } from "./quotes.ts";

export type Pos = "a" | "v" | "n";

/** Bøjningsformerne i fast rækkefølge pr. ordklasse. Samme liste i byggescriptet. */
export const SLOTS: Record<Pos, readonly string[]> = {
  a: ["adj.sg.ubest.fk", "adj.sg.ubest.itk", "adj.sg.best", "adj.pl"],
  v: ["vb.inf.akt", "vb.præs.akt", "vb.præt.akt", "vb.perf.part", "vb.perf.part.pl", "vb.inf.pass", "vb.præs.pass", "vb.præt.pass", "vb.imp", "vb.præs.part"],
  n: ["sb.sg.ubest", "sb.sg.best", "sb.pl.ubest", "sb.pl.best", "sb.sg.ubest.gen", "sb.sg.best.gen", "sb.pl.ubest.gen", "sb.pl.best.gen"],
};

export type Sense = { /** etiket */ t: string; /** ord lige efter opslagsordet */ a?: string[]; /** forslag i grundform */ w: string[] };

export type Head = {
  /** Opslagsordet, evt. flere ord (»kigge på«). Første ord bøjes. */
  w: string;
  p: Pos;
  /**
   * 1: vises altid. 2: med »Flere«, eller når ordet går igen i afsnittet. 3: kun efter en forstærker
   * (»meget stor«). 4: kun med »Alle« (ord, der sjældent var værd at se på i redigerede artikler).
   */
  l: 1 | 2 | 3 | 4;
  /** Spørgsmålet, der skubber mod det præcise. */
  q: string;
  s: Sense[];
  /** Tillægsord: ét ord for »meget/rigtig/virkelig + ordet«. */
  st?: string[];
  /** Faste udtryk, der ikke markeres. »~« er enhver bøjning af opslagsordet. */
  sk?: string[];
  /** Bøjningsformer af første ord → pladser i SLOTS[p]. */
  f: Record<string, number[]>;
  /**
   * Former, træbanken oftest kender som en anden ordklasse (»hjælp«, »styrker«, »vrede«). De markeres
   * kun, når ordet foran viser ordklassen (»vi hjælper«, »meget vrede«).
   */
  amb?: string[];
  /** Navneordets køn: fk eller itk. Mangler ved ord med begge køn. */
  g?: "fk" | "itk";
  /** Navneord, der er flertal, når formen er ens i ental og flertal, og intet andet viser det (»folk«). */
  pl?: 1;
};

export type PreciseData = {
  heads: Head[];
  /**
   * Forslagenes bøjning: »ordklasse:første ord« → formerne i SLOTS-rækkefølge ("" mangler). null:
   * ordet findes kun i en anden ordklasse og kan ikke bøjes som opslagsordet.
   */
  infl: Record<string, { p: Pos; f: string[]; g?: "fk" | "itk" } | null>;
};

export type Occurrence = {
  from: number;
  to: number;
  /** Indeks i data.heads. */
  head: number;
  /** Bøjningspladser, formen kan have (flere ved »ting«: ental og flertal). */
  slots: number[];
  /** Forstærker + tillægsord (»meget stor«): forslaget erstatter begge. */
  strong: boolean;
  /** Hvor mange gange opslagsordet står i afsnittet. */
  inParagraph: number;
};

/**
 * Niveauet i fanen: 1 »Få«, 2 »Flere«, 3 »Alle«. `skip`: fund, brugeren har sprunget over. De
 * fjernes, før gentagelser i afsnittet tælles.
 */
export type Options = { level: 1 | 2 | 3; ignore?: ReadonlySet<string>; skip?: (o: Occurrence) => boolean };

const INTENSIFIERS = new Set([
  "meget", "rigtig", "rigtigt", "virkelig", "virkeligt", "utrolig", "utroligt", "vildt", "mega", "super",
  "enormt", "ekstremt", "særdeles", "yderst", "sindssygt", "pisse", "hammer", "totalt", "vanvittig", "vanvittigt",
]);
/** Ord foran et navneord, der viser flertal (»mange ting«). Op til to ord tilbage. */
const PLURAL_CUES = new Set([
  "mange", "flere", "alle", "disse", "nogle", "få", "færre", "begge", "adskillige", "forskellige", "sådanne",
  "to", "tre", "fire", "fem", "seks", "syv", "otte", "ni", "ti", "tolv", "tyve", "hundrede", "tusind", "de", "andre",
  "masser", "massevis", "mængder", "snesevis", "hundredvis", "tusindvis", "dusinvis", "rækker",
]);
/** Ord foran en form, der både kan være udsagnsord og tillægs- eller navneord. */
const VERB_CUES = new Set(["at", "skal", "vil", "kan", "må", "kunne", "skulle", "ville", "måtte", "jeg", "vi", "du", "man", "han", "hun", "der", "de", "det", "ikke", "også", "selv"]);
const NOMINAL_CUES = new Set(["en", "et", "den", "det", "de", "meget", "så", "for", "mere", "mest", "helt", "ret", "lidt", "min", "din", "sin", "vores", "jeres", "deres", "hans", "hendes", "dens", "dets"]);
/** Ord foran en tvetydig form, der viser, at den er et udsagnsord (»vi hjælper«, »har arbejdet med«). */
const VERB_CONTEXT = new Set([
  "at", "skal", "vil", "kan", "må", "kunne", "skulle", "ville", "måtte", "bør", "burde", "har", "havde", "have", "er", "var", "blev", "bliver",
  "jeg", "du", "han", "hun", "vi", "man", "som", "der", "ikke", "også", "aldrig", "altid", "gerne", "ofte",
]);
/** Ord foran en tvetydig form, der viser, at den er et tillægsord (»meget vrede«, »er fedt«). */
const ADJECTIVE_CONTEXT = new Set([
  "meget", "så", "for", "mere", "mest", "helt", "ret", "lidt", "temmelig", "ganske", "særligt", "er", "var", "blev", "bliver", "være", "været", "virker", "virkede", "ikke",
]);
/** Ord foran et tillægsord, der kræver intetkøn: »et dystert billede«, »det er problematisk«. */
const NEUTER_CUES = new Set(["et", "det", "noget", "intet", "dette", "hvert", "ethvert", "andet", "mit", "dit", "sit", "vort", "hvilket"]);
/** Ord lige foran et tillægsord, der giver bestemt form: »den svære opgave«, »min nye chef«. */
const DEFINITE_CUES = new Set(["den", "det", "de", "denne", "dette", "disse", "min", "mit", "mine", "din", "dit", "dine", "sin", "sit", "sine", "hans", "hendes", "dens", "dets", "vores", "jeres", "deres"]);
/** Gradsord mellem artiklen og tillægsordet: »den meget svære opgave«. */
const DEGREE = new Set(["meget", "så", "for", "mere", "mest", "helt", "ret", "lidt", "temmelig", "ganske", "særligt", "rigtig", "virkelig", "utrolig", "ekstremt", "yderst"]);
/** Udsagnsord, der binder et omsagnsled: »forholdet er problematisk« (intetkøn efter et navneord på -et). */
const COPULA = new Set(["er", "var", "blev", "bliver", "virker", "virkede", "forekommer", "synes", "lyder", "lød"]);
/** Kønsord foran et navneord i ental: »en problemstilling« kan ikke blive »en problem«. */
const FK_CUES = new Set(["en", "den", "denne", "ingen", "nogen", "min", "din", "sin", "hver", "enhver", "anden", "sådan", "hvilken", "vor"]);
const ITK_CUES = new Set(["et", "det", "dette", "intet", "noget", "mit", "dit", "sit", "hvert", "ethvert", "andet", "sådant", "hvilket", "vort"]);
/** Grundled og deres refleksiv: »vi koncentrerer os om«, »hun koncentrerer sig om«. */
const REFLEXIVE: Record<string, string> = { jeg: "mig", du: "dig", vi: "os", i: "jer", han: "sig", hun: "sig", de: "sig", man: "sig", den: "sig", det: "sig" };

type Token = { from: number; to: number; text: string; lower: string; sentenceStart: boolean; paragraph: number };

/**
 * Citater uden citationstegn: en sætning, der slutter med »…, siger hun« eller »…, fortæller Mette
 * Hansen«, er en kildes ord, som skribenten ikke retter i (målebænken 23/11).
 */
const SAYS =
  /,\s+(?:siger|sagde|fortæller|fortalte|forklarer|forklarede|mener|mente|tilføjer|tilføjede|uddyber|uddybede|svarer|svarede|vurderer|vurderede|påpeger|påpegede|understreger|understregede|skriver|skrev|lyder det fra)\s+(?:han|hun|de|den|det|vi|jeg|man|\p{Lu}[\p{L}-]*)[^.!?\n]*[.!?]?\s*$/u;

export function reportedSpeech(text: string): [number, number][] {
  const out: [number, number][] = [];
  for (const m of text.matchAll(/[^.!?\n]+[.!?]?/g)) if (SAYS.test(m[0])) out.push([m.index, m.index + m[0].length]);
  return out;
}

/** Web- og mailadresser uden markdown-link. */
export function addresses(text: string): [number, number][] {
  return [...text.matchAll(/(?:https?:\/\/|www\.)[^\s)»«"”]+|[^\s@()<>»«"”]+@[^\s@()<>»«"”]+\.[\p{L}]{2,}/giu)].map((m) => [m.index, m.index + m[0].length]);
}

/**
 * Et hurtigt opslag i mange intervaller: sorteret, lagt sammen og slået op med binær søgning. En lang
 * tekst med mange citater tog før kvadratisk tid (review 23/11: 160 ms ved 480.000 tegn).
 */
function spans(ranges: [number, number][]): (pos: number) => boolean {
  const merged: [number, number][] = [];
  for (const r of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else merged.push([r[0], r[1]]);
  }
  return (pos) => {
    let lo = 0;
    let hi = merged.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (pos < merged[mid][0]) hi = mid - 1;
      else if (pos >= merged[mid][1]) lo = mid + 1;
      else return true;
    }
    return false;
  };
}

const WORD = /[\p{L}\p{M}]+(?:[-'’][\p{L}\p{M}]+)*/gu;

export function tokenize(text: string): Token[] {
  const out: Token[] = [];
  let paragraph = 0;
  let last = 0;
  for (const m of text.matchAll(WORD)) {
    const from = m.index;
    const gap = text.slice(last, from);
    if (/\n[ \t]*\n/.test(gap)) paragraph++;
    // Ny sætning: tekstens start, efter . ! ? : eller et linjeskift, også med citationstegn imellem.
    const sentenceStart = out.length === 0 || /[.!?:\n][\s»«"”“„'’()–-]*$/.test(gap);
    out.push({ from, to: from + m[0].length, text: m[0], lower: m[0].toLowerCase(), sentenceStart, paragraph });
    last = from + m[0].length;
  }
  return out;
}

export type Index = { data: PreciseData; byForm: Map<string, { head: number; slots: number[] }[]>; skips: string[][][] };

export function buildIndex(data: PreciseData): Index {
  const byForm = new Map<string, { head: number; slots: number[] }[]>();
  data.heads.forEach((h, head) => {
    for (const [form, slots] of Object.entries(h.f)) {
      const list = byForm.get(form) ?? [];
      list.push({ head, slots });
      byForm.set(form, list);
    }
  });
  const skips = data.heads.map((h) => (h.sk ?? []).map((s) => s.toLowerCase().split(/\s+/).filter(Boolean)));
  return { data, byForm, skips };
}

/**
 * Står et fast udtryk omkring opslagsordet? `~` matcher enhver bøjning af opslagsordet. Ved et
 * flerordsopslag kan `~` både være første ord (»hvordan ~ du på«) og hele udtrykket (»~ mig« ved
 * »kigge på«), så begge prøves.
 */
function skipped(tokens: Token[], i: number, head: Head, patterns: string[][]): boolean {
  const rest = head.w.split(" ").slice(1);
  const all = rest.length ? [...patterns, ...patterns.map((p) => p.flatMap((x) => (x === "~" ? ["~", ...rest] : [x])))] : patterns;
  return matchesAny(tokens, i, head, all);
}

function matchesAny(tokens: Token[], i: number, head: Head, patterns: string[][]): boolean {
  const isForm = (t: Token | undefined) => !!t && t.lower in head.f;
  for (const p of patterns) {
    for (let j = 0; j < p.length; j++) {
      // Opslagsordet skal stå på plads j i mønstret: som ~ eller som den bogstavelige form.
      if (p[j] !== "~" && p[j] !== tokens[i].lower) continue;
      let ok = true;
      for (let m = 0; m < p.length && ok; m++) {
        const t = tokens[i - j + m];
        ok = p[m] === "~" ? isForm(t) : t?.lower === p[m];
      }
      if (ok) return true;
    }
  }
  return false;
}

/** Vælg mellem to opslagsord med samme form (»lave« som udsagnsord og tillægsord). */
function pickByContext(cands: { head: number; slots: number[] }[], data: PreciseData, prev: string | undefined): { head: number; slots: number[] }[] {
  if (cands.length < 2) return cands;
  // Flerordsopslag først: »kigger på« før »kigger«. Kalderen tager det første, der passer.
  const words = (c: { head: number }) => data.heads[c.head].w.split(" ").length;
  const sorted = [...cands].sort((a, b) => words(b) - words(a));
  const verb = sorted.filter((c) => data.heads[c.head].p === "v");
  const other = sorted.filter((c) => data.heads[c.head].p !== "v");
  if (!verb.length || !other.length) return sorted;
  if (prev && NOMINAL_CUES.has(prev)) return other;
  if (prev && VERB_CUES.has(prev)) return verb;
  return [];
}

export function findBroad(text: string, index: Index, opts: Options): Occurrence[] {
  const { data, byForm, skips } = index;
  const tokens = tokenize(text);
  // Citater, »…, siger hun« og adresser (www.spændende.dk, ting@firma.dk) rettes ikke.
  const outside = spans([...quoteRanges(text), ...reportedSpeech(text), ...addresses(text)]);
  const found: Occurrence[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    const cands = byForm.get(t.lower);
    if (!cands) continue;
    // Et navn midt i en sætning (»Lis Glad«, »Store Bededag«) er ikke et bredt ord.
    if (!t.sentenceStart && t.text[0] !== t.lower[0]) continue;
    if (outside(t.from)) continue;
    for (const c of pickByContext(cands, data, tokens[i - 1]?.lower)) {
      const h = data.heads[c.head];
      if (opts.ignore?.has(h.w)) continue;
      // Navnemåde efter en artikel eller et gradsord er et tillægs- eller navneord: »de lave priser«,
      // »en styrke«, »meget sikre«. Udsagnsordets navnemåde står efter »at«, et mådesudsagnsord osv.
      const before = tokens[i - 1]?.lower ?? "";
      if (h.p === "v" && c.slots.some((s) => s === 0 || s === 8) && NOMINAL_CUES.has(before)) continue;
      // En form, der oftest er en anden ordklasse, kræver et ord foran, der viser ordklassen.
      if (h.amb?.includes(t.lower)) {
        const cue = h.p === "v" ? VERB_CONTEXT : h.p === "a" ? ADJECTIVE_CONTEXT : NOMINAL_CUES;
        if (!cue.has(before)) continue;
      }
      const rest = h.w.split(" ").slice(1);
      // Flerordsopslag kun med mellemrum imellem, ikke over et komma (»arbejde, med«).
      if (rest.some((r, k) => tokens[i + 1 + k]?.lower !== r || !/^\s+$/.test(text.slice(tokens[i + k].to, tokens[i + 1 + k].from)))) continue;
      if (skipped(tokens, i, h, skips[c.head])) continue;
      const end = tokens[i + rest.length];
      const prev = tokens[i - 1];
      const strong = h.p === "a" && !!h.st?.length && !!prev && INTENSIFIERS.has(prev.lower) && /^\s+$/.test(text.slice(prev.to, t.from));
      if (h.l === 3 && !strong) continue;
      if (h.l === 4 && opts.level < 3) continue;
      found.push({ from: strong ? prev.from : t.from, to: end.to, head: c.head, slots: c.slots, strong, inParagraph: t.paragraph });
      break;
    }
  }
  // Ét fund pr. sted: »har fokus på« vinder over »fokus«, »super glad« over »super«.
  found.sort((a, b) => a.from - b.from || b.to - a.to);
  const kept: Occurrence[] = [];
  let end = -1;
  for (const o of found) {
    if (o.from < end) continue;
    kept.push(o);
    end = o.to;
  }
  const shown = opts.skip ? kept.filter((o) => !opts.skip?.(o)) : kept;
  // Hvor mange gange står hvert opslagsord i sit afsnit? (inParagraph har afsnittets nummer, til det er talt.)
  const per = new Map<string, number>();
  const key = (o: Occurrence) => `${o.inParagraph}|${o.head}`;
  for (const o of shown) per.set(key(o), (per.get(key(o)) ?? 0) + 1);
  for (const o of shown) o.inParagraph = per.get(key(o)) ?? 1;
  // Niveau 2 vises med »Flere«, og når det samme ord går igen i afsnittet. Forstærkerne altid.
  return shown.filter((o) => {
    const l = data.heads[o.head].l;
    if (opts.level === 3 || o.strong || l === 1) return true;
    return l === 2 && (opts.level === 2 || o.inParagraph >= 2);
  });
}

export type Suggestion = { text: string; /** false: grundformen, fordi ordet ikke kunne bøjes i samme form */ inflected: boolean };
export type Suggestions = { word: string; q: string; senses: { label: string; words: Suggestion[] }[]; stronger: Suggestion[] };

function keepCase(original: string, next: string): string {
  return original && original[0] !== original[0].toLowerCase() ? next[0].toUpperCase() + next.slice(1) : next;
}

/** Bøj et forslag i opslagsordets form. Flere ord: første ord bøjes (»holde af« → »holder af«). */
export function inflect(data: PreciseData, lemma: string, pos: Pos, slot: number): Suggestion {
  const [first, ...rest] = lemma.split(" ");
  const e = data.infl[`${pos}:${first}`];
  const form = e?.f[slot];
  if (form) return { text: [form, ...rest].join(" "), inflected: true };
  // Uden bøjning passer grundformen kun, når opslagsordet selv står i grundform og samme ordklasse.
  return { text: lemma, inflected: slot === 0 && e !== null };
}

/** Er det nærmeste kønsord foran intetkøn? »det er en problematisk løsning«: »en« vinder over »det«. */
function nearestNeuter(before: string[]): boolean {
  const cue = [...before].reverse().find((w) => FK_CUES.has(w) || NEUTER_CUES.has(w));
  return !!cue && NEUTER_CUES.has(cue);
}

/**
 * Vælg pladsen, når formen kan være flere (»ting«: ental eller flertal, »udfordrende«: alle fire).
 * `before` er op til tre ord foran i samme sætningsled, det nærmeste sidst.
 */
export function pickSlot(head: Head, slots: number[], before: string[]): number {
  if (slots.length === 1) return slots[0];
  const plural = before.some((w) => PLURAL_CUES.has(w) || /^\d/.test(w));
  if (head.p === "a") {
    // Ordet lige foran, når gradsord er sprunget over: »den (meget) svære opgave«.
    let k = before.length - 1;
    while (k >= 0 && DEGREE.has(before[k])) k--;
    const prev = before[k] ?? "";
    let want: number;
    if (DEFINITE_CUES.has(prev)) want = plural || prev === "de" || prev === "disse" ? 3 : 2;
    else if (plural) want = 3;
    // Intetkøn: »et dystert billede«, »det er problematisk«, »forholdet er problematisk«.
    else if (nearestNeuter(before) || (COPULA.has(prev) && /[^e]et$/.test(before[k - 1] ?? ""))) want = 1;
    else want = 0;
    return slots.includes(want) ? want : slots[0];
  }
  if (head.p !== "n") return slots[0];
  const nounPlural = head.pl === 1 || plural;
  const names = SLOTS.n;
  const want = slots.find((s) => names[s].includes(nounPlural ? ".pl." : ".sg."));
  return want ?? slots[0];
}

/** Forslagene til ét fund: spørgsmålet, betydningerne med bøjede ord, og »i ét ord«. */
export function suggestionsFor(text: string, occ: Occurrence, data: PreciseData): Suggestions {
  const h = data.heads[occ.head];
  const span = text.slice(occ.from, occ.to);
  const tokens = tokenize(text.slice(Math.max(0, occ.from - 40), occ.to + 40));
  const offset = Math.max(0, occ.from - 40);
  const headTok = tokens.findIndex((t) => t.from + offset >= occ.from && t.lower in h.f);
  // Op til tre ord foran i samme sætningsled: et komma eller punktum stopper (»Jeg tror, de går«).
  const clause: Token[] = [];
  for (let k = headTok - 1; k >= 0 && clause.length < 3; k--) {
    if (/[,.;:!?()–]/.test(text.slice(tokens[k].to + offset, tokens[k + 1].from + offset))) break;
    clause.unshift(tokens[k]);
  }
  const before = clause.map((t) => t.lower);
  const nWords = h.w.split(" ").length;
  const next = tokens[headTok + nWords]?.lower;
  const slot = pickSlot(h, occ.slots, before);
  const original = occ.strong ? span.split(/\s+/)[1] ?? span : span;
  // Ved »kigge på« erstatter forslaget begge ord. Kun første ord bøjes.
  // Refleksiv efter det nærmeste grundled foran: »vi koncentrerer os om«, »hun koncentrerer sig om«.
  // »I« kun med stort og ikke først i sætningen: ellers er det forholdsordet (»i dag fokuserer vi på«).
  const isPronoun = (t: Token | undefined) => !!t && t.lower in REFLEXIVE && (t.lower !== "i" || (t.text === "I" && !t.sentenceStart));
  const subject = [...clause].reverse().find(isPronoun);
  // Omvendt ordstilling (»nu går vi«): grundleddet står efter, og »skynde sig« kan ikke sættes ind.
  const inverted = isPronoun(tokens[headTok + nWords]);
  const singular = h.p === "n" && SLOTS.n[slot].includes(".sg.");
  // Kønnet efter det nærmeste kønsord foran: »et (meget stort) problem«, »en ting«.
  const cue = [...before].reverse().find((w) => FK_CUES.has(w) || ITK_CUES.has(w));
  const required = cue ? (FK_CUES.has(cue) ? "fk" : "itk") : undefined;
  // Passiv af et udtryk på flere ord bliver let vrøvl (»koncentreres sig om«, »handles om«): grundform.
  const passive = h.p === "v" && SLOTS.v[slot].includes(".pass");
  const make = (lemma: string) => {
    if (passive && lemma.includes(" ")) return { text: lemma, inflected: false };
    // »har oplevet« → »har blevet udsat for« er forkert: hjælpeudsagnsordet skal skiftes.
    if (h.p === "v" && SLOTS.v[slot].startsWith("vb.perf.part") && /^(blive|være) /.test(lemma)) return { text: lemma, inflected: false };
    const reflexive = / sig(?= |$)/.test(lemma);
    if (reflexive && inverted) return { text: lemma, inflected: false };
    const s = inflect(data, lemma, h.p, slot);
    let text = subject && reflexive ? s.text.replace(/ sig(?= |$)/, ` ${REFLEXIVE[subject.lower]}`) : s.text;
    text = keepCase(occ.strong ? span : original, text);
    // Andet køn end kønsordet foran passer ikke: skribenten må rette ordet foran (»en« → »et«).
    const g = data.infl[`n:${lemma.split(" ")[0]}`]?.g;
    const clash = singular && !!required && !!g && g !== required;
    return { text, inflected: s.inflected && !clash };
  };
  const matching = h.s.filter((s) => s.a?.includes(next ?? ""));
  const general = h.s.filter((s) => !s.a?.length);
  const senses = [...matching, ...general].map((s) => ({ label: s.t, words: s.w.map(make) }));
  return { word: span, q: h.q, senses, stronger: occ.strong ? (h.st ?? []).map(make) : [] };
}

/**
 * Overskrifter er formuleret med vilje og kort: præcise ord markerer dem ikke. Linjerne bliver til
 * mellemrum, så positionerne passer. Kaldes på den rå tekst, før markdown blankes ud.
 */
export function withoutHeadings(text: string): string {
  return text.replace(/^#{1,6}[ \t].*$/gm, (m) => " ".repeat(m.length));
}
