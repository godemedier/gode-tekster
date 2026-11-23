// Bygger src/assets/praecise-ord.json til »Præcise ord« i fanen Sprog (ADR-0073).
//
//   node scripts/praecise-ord.mjs <cor.ttl> [<hyppighed.tsv>]
//
// Kilden er den kuraterede liste scripts/praecise-ord/opslagsord.json: opslagsord, spørgsmål,
// betydninger og forslag, valgt og skrevet med DanNet som råmateriale (CC BY-SA 4.0, wordnet.dk).
// Bøjningerne kommer fra COR, Det Centrale Ordregister (CC0, Dansk Sprognævn), i DanNets udgave
// cor.ttl: https://github.com/kuhumcst/DanNet/releases (cor.zip).
//
// hyppighed.tsv (valgfri) er »ordform<TAB>antal« med en første linje »#total<TAB>antal«. Med den
// fjernes flertalsformer, der næsten ikke bruges (»energier«, »lønne«), så forslaget vises i
// grundform i stedet. Listen i ADR-0073 er talt i nyhedsdelene af Danish Dynaword (CC0 og CC BY-SA).
//
// Ordklasselisten src/assets/ordklasser.json (UD Danish-DDT) markerer former, der oftest er en anden
// ordklasse end opslagsordet (»hjælp«, »styrker«). De markeres kun med et ord foran, der viser
// ordklassen (praecis.ts).
//
// Scriptet stopper, hvis et forslag er et ord, stiltjekket selv advarer imod, eller hvis et
// opslagsord ikke findes i COR. Forslag, der ikke kan bøjes, vises i grundform (en advarsel).

import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { SLOTS } from "../src/sprog/praecis.ts";

const corPath = process.argv[2];
if (!corPath) {
  console.error("Brug: node scripts/praecise-ord.mjs <cor.ttl> [<hyppighed.tsv>]");
  process.exit(1);
}
/** Hyppighed pr. million ord, eller null uden liste. */
const perMillion = (() => {
  const path = process.argv[3];
  if (!path) return null;
  const m = new Map();
  let total = 0;
  for (const line of readFileSync(path, "utf8").split("\n")) {
    const [w, n] = line.trim().split("\t");
    if (w === "#total") total = Number(n);
    else if (w && n) m.set(w, Number(n));
  }
  return (w) => ((m.get(w) ?? 0) / total) * 1e6;
})();
const lexicon = JSON.parse(readFileSync("src/assets/ordklasser.json", "utf8"));
const classOf = new Map();
for (const k of ["n", "v", "a", "d", "c"]) for (const w of lexicon[k] ?? []) classOf.set(w, k);
const SOURCE = "scripts/praecise-ord/opslagsord.json";
const OUT = "src/assets/praecise-ord.json";

// Ord, stiltjekket advarer imod (src/sprog/clarity.ts, papirord.ts, aitells.ts). De må ikke være forslag.
const BANNED = new Set([
  "utrolig", "fantastisk", "forfærdelig", "chokerende", "rystende", "imponerende", "vild", "mega", "vanvittig",
  "grotesk", "hjerteskærende", "understrege", "påpege", "indrømme", "hævde", "pointere", "fastslå", "erklære", "afsløre",
  "betone", "medgive", "vedgå", "foretage", "modtage", "meddele", "afholde", "besvare", "iværksætte", "erholde",
  "tilvejebringe", "anvende", "besidde", "erhverve", "faktisk", "egentlig", "virkelig", "temmelig", "proaktiv",
  "værdiskabende", "helhedsorienteret",
]);

// --- COR ------------------------------------------------------------------------------------------

/** cor.ttl → [{ lemma, pos, forms: [[form, tag, normeret]] }]. Kun ordklasserne a, v og n. */
async function readCor(path) {
  const words = new Map();
  const forms = new Map();
  let cur = null;
  let inOther = false;
  const rl = createInterface({ input: createReadStream(path, "utf8"), crlfDelay: Infinity });
  for await (const raw of rl) {
    const line = raw.trim();
    if (!line) {
      cur = null;
      inOther = false;
      continue;
    }
    let m;
    if ((m = /^cor:(COR\.[\d.]+)\s+rdf:type\s+ontolex:(Word|Form)/.exec(line))) {
      cur = m[2] === "Word" ? { other: [] } : { normeret: true };
      (m[2] === "Word" ? words : forms).set(m[1], cur);
      continue;
    }
    if (!cur) continue;
    if ((m = /lexinfo:partOfSpeech\s+lexinfo:(\w+)/.exec(line))) cur.pos = m[1];
    if ((m = /ontolex:canonicalForm\s+cor:(COR\.[\d.]+)/.exec(line))) cur.canon = m[1];
    if (/ontolex:otherForm/.test(line) || inOther) {
      for (const f of line.matchAll(/cor:(COR\.[\d.]+)/g)) cur.other.push(f[1]);
      inOther = !/[;.]\s*$/.test(line);
    }
    if ((m = /rdfs:label\s+"\\".*?\\"-form \(([^)]*)\)"/.exec(line))) cur.tag = m[1];
    if (/rdfs:comment\s+"unormeret"/.test(line)) cur.normeret = false;
    if ((m = /ontolex:writtenRep\s+"([^"]*)"@da/.exec(line))) cur.rep = m[1];
  }
  const POS = { adjective: "a", verb: "v", noun: "n" };
  const out = [];
  for (const w of words.values()) {
    const pos = POS[w.pos];
    if (!pos) continue;
    const all = [w.canon, ...w.other].map((id) => forms.get(id)).filter((f) => f?.rep && f.tag);
    const canon = forms.get(w.canon);
    if (all.length) out.push({ lemma: canon?.rep ?? all[0].rep, pos, forms: all.map((f) => [f.rep, f.tag, f.normeret]) });
  }
  return out;
}

/** COR-mærket som plads i SLOTS (kønnet tages af navneordene). Gradbøjning og sammensætningsled er ikke med. */
function slotOf(pos, tag) {
  let t = tag;
  if (pos === "n") t = t.replace(/^sb\.(fk|itk)\./, "sb.");
  if (pos === "a" && t === "adj.adv") t = "adj.sg.ubest.itk";
  if (pos === "v") t = t.replace(/^vb\.perf\.part\.sg\.(fk|itk)$/, "vb.perf.part").replace(/^vb\.perf\.part\.sg\.best$/, "vb.perf.part.pl");
  const i = SLOTS[pos].indexOf(t);
  return i < 0 ? null : i;
}

// --- byg ------------------------------------------------------------------------------------------

const source = JSON.parse(readFileSync(SOURCE, "utf8"));
const cor = await readCor(corPath);
const byLemma = new Map();
for (const e of cor) (byLemma.get(`${e.pos}:${e.lemma}`) ?? byLemma.set(`${e.pos}:${e.lemma}`, []).get(`${e.pos}:${e.lemma}`)).push(e);
const lemmaPos = new Map();
for (const e of cor) lemmaPos.set(e.lemma, new Set([...(lemmaPos.get(e.lemma) ?? []), e.pos]));

const participles = new Map();
for (const e of cor) {
  if (e.pos !== "v") continue;
  const get = (t) => e.forms.find((x) => x[1] === t && x[2])?.[0] ?? e.forms.find((x) => x[1] === t)?.[0];
  const fk = get("vb.perf.part.sg.fk");
  const best = get("vb.perf.part.sg.best");
  if (fk && best && !participles.has(fk)) participles.set(fk, [fk, get("vb.perf.part.sg.itk") ?? fk, best, get("vb.perf.part.pl") ?? best]);
}

/** Former, der langt oftest er et småord, og som derfor ikke markeres som opslagsord. */
const FUNCTION_WORDS = new Set(["så", "får"]);

const errors = [];
const warnings = [];
const heads = [];
const infl = {};

/**
 * Formerne i SLOTS-rækkefølge ("" mangler) for et ord i en ordklasse, eller null. Tillægsord, der er
 * tillægsformer af et udsagnsord (»presset«, »krævende«), står ikke som tillægsord i COR: de bøjes
 * som udsagnsordets tillægsform, og -ende er ens i alle former. Navneord på -e, som COR mangler
 * (»ressource«), bøjes regelmæssigt.
 */
function slotForms(lemma, pos) {
  const f = SLOTS[pos].map(() => "");
  const found = byLemma.get(`${pos}:${lemma}`);
  // Homografer med hvert sit køn (»felt«, »følge«): den hyppigste først, så »feltet« vinder over »felten«.
  // Kun de former, homograferne ikke deler (»følgen« mod »følget«), tæller.
  const shared = (form, e) => (found ?? []).some((o) => o !== e && o.forms.some((x) => x[0] === form));
  const weight = (e) => (perMillion ? e.forms.reduce((a, [form]) => a + (shared(form, e) ? 0 : perMillion(form)), 0) : 0);
  const entries = found && [...found].sort((a, b) => weight(b) - weight(a));
  if (entries) {
    // Normerede former først. Et homograf-par (»ting« fk og itk) udfylder hinandens huller.
    // Det præcise mærke før det, der er lagt sammen med det: »vb.perf.part« (fundet) før
    // »vb.perf.part.sg.fk« (funden).
    for (const exact of [true, false])
      for (const normeret of [true, false])
        for (const e of entries)
          for (const [form, tag, n] of e.forms) {
            const s = slotOf(pos, tag);
            if (s === null || exact !== (tag === SLOTS[pos][s])) continue;
            if (n === normeret && !f[s] && !form.endsWith("-") && !form.includes(" ")) f[s] = form;
          }
    return f;
  }
  if (pos === "a" && /ende$/.test(lemma) && !lemma.includes(" ")) return f.map(() => lemma);
  if (pos === "a") {
    const verb = participles.get(lemma);
    if (verb) return verb;
  }
  if (pos === "n" && /e$/.test(lemma) && !lemmaPos.has(lemma) && !lemma.includes(" ")) {
    const x = lemma;
    return [x, x + "n", x + "r", x + "rne", x + "s", x + "ns", x + "rs", x + "rnes"];
  }
  return null;
}

/** Navneordets køn efter COR, eller undefined ved begge køn (»ting«) og ukendte ord. */
function genderOf(lemma) {
  const tags = (byLemma.get(`n:${lemma}`) ?? []).flatMap((e) => e.forms.map((f) => f[1]));
  const fk = tags.some((t) => t.startsWith("sb.fk."));
  const itk = tags.some((t) => t.startsWith("sb.itk."));
  return fk === itk ? undefined : fk ? "fk" : "itk";
}

/** Bøjningen af et forslags første ord, i opslagsordets ordklasse. null: ordet findes kun i en anden ordklasse. */
function addInflection(lemma, pos, head) {
  const first = lemma.split(" ")[0];
  const key = `${pos}:${first}`;
  if (key in infl) return;
  const f = slotForms(first, pos);
  // Flertal, der næsten ikke bruges (»energier«, »personaler«): grundform i stedet.
  if (f && pos === "n" && perMillion && f[2]) {
    const pl = perMillion(f[2]) + perMillion(f[3]);
    if (pl < 0.2 || pl < 0.05 * perMillion(f[0])) for (const s of [2, 3, 6, 7]) f[s] = "";
  }
  // Former, der aldrig står i 29 mio. ord nyhedsdansk, selv om ordet er almindeligt (»blives«,
  // »blevede«), er papirformer i COR: grundform i stedet.
  if (f && perMillion && pos !== "n" && perMillion(f[0]) > 1) f.forEach((form, s) => s > 0 && form && perMillion(form) === 0 && (f[s] = ""));
  const g = pos === "n" ? genderOf(first) : undefined;
  if (f) infl[key] = { p: pos, f, ...(g ? { g } : {}) };
  else if (lemmaPos.has(first)) infl[key] = null;
  else warnings.push(`${head}: »${lemma}« findes ikke i COR og vises i grundform`);
}

for (const [w, e] of Object.entries(source)) {
  // Niveau 0 kommer med under »Alle«, når der er forslag. »aldrig«: ordet er på listen af andre grunde
  // (stiltjekket har det, eller det er oftest et andet ord).
  if (e.aldrig || (!e.level && !(e.senses ?? []).some((s) => s.words?.length))) continue;
  // »staerk«: kun forstærker + tillægsord (»meget stor« → »enorm«), ikke ordet alene.
  const level = e.level === "staerk" ? 3 : e.level === 1 ? 1 : e.level === 2 ? 2 : 4;
  const pos = e.pos;
  const [first] = w.split(" ");
  const forms = slotForms(first, pos);
  if (!forms) {
    errors.push(`${w}: opslagsordet findes ikke i COR som ${pos}`);
    continue;
  }
  const f = {};
  const addForm = (form, s) => {
    // »så« er oftest biordet (»og så på mandag«), ikke datid af »se«. Bydeformen (»hjælp«, »styrk«)
    // er næsten altid et navneord i en artikel.
    if (!form || FUNCTION_WORDS.has(form) || form.includes(" ") || form.endsWith("-") || (pos === "v" && s === SLOTS.v.indexOf("vb.imp"))) return;
    const k = form.toLowerCase();
    f[k] = [...new Set([...(f[k] ?? []), s])].sort((a, b) => a - b);
  };
  forms.forEach((form, s) => addForm(form, s));
  // Alle stavemåder i COR genkendes, ikke kun den, forslagene bøjes efter: »kiggede« og »kikkede«,
  // »grinede« og »grinte« (review 23/11).
  for (const en of byLemma.get(`${pos}:${first}`) ?? []) for (const [form, tag] of en.forms) addForm(form, slotOf(pos, tag) ?? -1);
  // COR mangler nogle almindelige stavemåder (»kiggede«, »grinede«). Udsagnsord på -e får de
  // regelmæssige former med, når de faktisk står i nyhedsdansk.
  if (pos === "v" && /e$/.test(first) && perMillion) {
    const stem = first.slice(0, -1);
    const regular = [[`${stem}er`, 1], [`${stem}ede`, 2], [`${stem}et`, 3], [`${stem}ede`, 4], [`${stem}es`, 6], [`${stem}edes`, 7], [`${stem}ende`, 9]];
    for (const [form, s] of regular) if (perMillion(form) > 0.05) addForm(form, s);
  }
  for (const k of Object.keys(f)) f[k] = f[k].filter((s) => s >= 0);
  for (const k of Object.keys(f)) if (!f[k].length) delete f[k];
  const senses = (e.senses ?? []).map((s) => {
    const list = [...new Set(s.words.map((x) => x.trim()).filter(Boolean))];
    for (const x of list) {
      if (BANNED.has(x.split(" ")[0])) errors.push(`${w}: »${x}« advarer stiltjekket selv imod`);
      if (x === w) errors.push(`${w}: opslagsordet står som sit eget forslag`);
      addInflection(x, pos, w);
    }
    return { t: s.label, ...(s.after?.length ? { a: s.after.map((a) => a.toLowerCase()) } : {}), w: list };
  });
  for (const x of e.stronger ?? []) {
    if (BANNED.has(x.split(" ")[0])) errors.push(`${w}: »${x}« advarer stiltjekket selv imod`);
    addInflection(x, pos, w);
  }
  if (!senses.some((s) => s.w.length)) warnings.push(`${w}: ingen forslag, kun spørgsmålet`);
  heads.push({
    w,
    p: pos,
    l: level,
    q: e.q,
    s: senses,
    ...(e.stronger?.length ? { st: e.stronger } : {}),
    // Tegnsætning tæller ikke i teksten (praecis.ts ser kun ord): »i en ~, hvor« er »i en ~ hvor«.
    // »~t« og »id-~« (opslagsordet med endelse eller forled) skrives ud: »fint«, »id-kort«.
    ...(e.skip?.length
      ? {
          sk: [
            ...new Set(
              e.skip
                .map((x) => x.toLowerCase().replace(/[.,;:!?»«"”“()]/g, " ").replace(/\s+/g, " ").trim())
                .map((x) => x.split(" ").map((t) => (t !== "~" && t.includes("~") ? t.replace("~", first) : t)).join(" "))
                .filter(Boolean),
            ),
          ],
        }
      : {}),
    f,
    ...(() => {
      const amb = Object.keys(f).filter((form) => classOf.has(form) && classOf.get(form) !== pos);
      return amb.length ? { amb } : {};
    })(),
    ...(pos === "n" && genderOf(first) ? { g: genderOf(first) } : {}),
    ...(e.flertal ? { pl: 1 } : {}),
  });
}

// Samme form hos to opslagsord i samme ordklasse kan ikke skilles ad i teksten.
const seen = new Map();
for (const h of heads)
  for (const form of Object.keys(h.f)) {
    const other = seen.get(`${h.p}:${form}`);
    if (other && other !== h.w && !h.w.includes(" ") && !other.includes(" ")) warnings.push(`»${form}« er en form af både ${other} og ${h.w}`);
    seen.set(`${h.p}:${form}`, h.w);
  }

for (const w of warnings) console.warn(`advarsel: ${w}`);
if (errors.length) {
  for (const e of errors) console.error(`FEJL: ${e}`);
  process.exit(1);
}
const data = {
  kilde: "Gode Tekster: præcise ord. Kurateret med DanNet (DSL og CST, CC BY-SA 4.0) som råmateriale, bøjninger fra COR (Dansk Sprognævn, CC0).",
  heads,
  infl,
};
writeFileSync(OUT, JSON.stringify(data));
const levels = heads.reduce((a, h) => ((a[h.l] = (a[h.l] ?? 0) + 1), a), {});
console.log(`${OUT}: ${heads.length} opslagsord (niveau 1: ${levels[1] ?? 0}, niveau 2: ${levels[2] ?? 0}, kun med forstærker: ${levels[3] ?? 0}, kun under Alle: ${levels[4] ?? 0}), ${Object.keys(infl).length} bøjede forslag, ${(JSON.stringify(data).length / 1024).toFixed(0)} kB`);
