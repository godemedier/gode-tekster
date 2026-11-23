// Kræver private prøvetekster og skriver til audit/. Ingen af dem er offentlige.
// Målebænk for »Præcise ord« (ADR-0073), som stiltjek-maal.mjs for stiltjekket. Kører præcis den
// analyse, programmet viser (findBroad og suggestionsFor i src/sprog/praecis.ts), på redigerede
// artikler og giver:
//
//   1. fund pr. 1.000 ord på begge niveauer (»Få« og »Flere«) og pr. opslagsord,
//   2. faste stikprøver pr. opslagsord med sætningen omkring, spørgsmålet og forslagene, til
//      vurdering: ville en redaktør bede skribenten se på netop dette ord?
//
// Vurderingerne lægges i audit/praecise-ord/vurderinger.json ({ id: { nyttig, forslag } }) og genbruges på
// stikprøvens id, så kun nye fund skal vurderes. Med vurderinger regnes andelen af nyttige fund pr.
// opslagsord, og scriptet foreslår niveauer: 60 % eller mere niveau 1, 30-60 % niveau 2, ellers ud.
//
//   node scripts/praecise-ord-maal.mjs --korpus a.json[,b.json] [--navn før] [--stikproever 12] [--froe 0]
//
// --froe vælger andre stikprøver. Ret listen efter én runde vurderinger, og mål så på et nyt frø, så
// tallet ikke er pænere, end det er (ADR-0059: regler justeret på de samme stikprøver, de er målt på).

import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { buildIndex, findBroad, suggestionsFor, withoutHeadings } from "../src/sprog/praecis.ts";
import { mask } from "../src/editor/styleRules.ts";

const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
};
const KORPUS = arg("korpus", process.env.GT_KORPUS ?? "");
const NAVN = arg("navn", new Date().toISOString().slice(0, 10));
const N = Number(arg("stikproever", "12"));
const SEED = Number(arg("froe", "0"));
const OUT = "audit/praecise-ord";
if (!KORPUS) {
  console.error("Brug: node scripts/praecise-ord-maal.mjs --korpus artikler.json[,flere.json]");
  process.exit(1);
}

const data = JSON.parse(readFileSync("src/assets/praecise-ord.json", "utf8"));
const index = buildIndex(data);

/** Fast tilfældighed, så stikprøverne er de samme fra kørsel til kørsel (mulberry32). */
function rng(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const shown = (w) => (w.inflected ? w.text : `(${w.text}, ret selv)`);

/** Et kort, stabilt id for en stikprøve: opslagsord og sætning. */
function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return (h >>> 0).toString(36);
}

const articles = KORPUS.split(",").flatMap((f) => JSON.parse(readFileSync(f, "utf8")).map((a) => String(a.text ?? "")));
let words = 0;
const perHead = new Map();
const totals = { 1: 0, 2: 0, 3: 0 };
for (const text of articles) {
  words += (text.match(/[\p{L}]+/gu) ?? []).length;
  const masked = mask(withoutHeadings(text));
  for (const lvl of [1, 2, 3]) totals[lvl] += findBroad(masked, index, { level: lvl }).length;
  for (const o of findBroad(masked, index, { level: 3 })) {
    const h = data.heads[o.head].w;
    const list = perHead.get(h) ?? [];
    // Sætningen omkring fundet, med ordet i [[…]].
    const start = Math.max(text.lastIndexOf(". ", o.from) + 2, text.lastIndexOf("\n", o.from) + 1, o.from - 220);
    const endDot = text.indexOf(". ", o.to);
    const endNl = text.indexOf("\n", o.to);
    const end = Math.min(...[endDot < 0 ? Infinity : endDot + 1, endNl < 0 ? Infinity : endNl, o.to + 220]);
    const s = suggestionsFor(masked, o, data);
    list.push({
      id: hash(`${h}|${text.slice(start, end)}`),
      head: h,
      level: data.heads[o.head].l,
      shownOnFew: data.heads[o.head].l === 1 || o.strong || o.inParagraph >= 2,
      strong: o.strong,
      sentence: `${text.slice(start, o.from)}[[${text.slice(o.from, o.to)}]]${text.slice(o.to, end)}`.replace(/\s+/g, " ").trim(),
      q: s.q,
      // Forslag, der vises stiplet (»ret selv«: grundform eller andet køn), står i parentes, som i fanen.
      suggestions: [...(s.stronger.length ? [`I ét ord: ${s.stronger.map(shown).join(", ")}`] : []), ...s.senses.map((x) => `${x.label}: ${x.words.map(shown).join(", ")}`)],
    });
    perHead.set(h, list);
  }
}

mkdirSync(OUT, { recursive: true });
const verdictsFile = `${OUT}/vurderinger.json`;
const verdicts = existsSync(verdictsFile) ? JSON.parse(readFileSync(verdictsFile, "utf8")) : {};
const samples = [];
const rows = [];
for (const [h, list] of [...perHead].sort((a, b) => b[1].length - a[1].length)) {
  const r = rng(h.length * 7919 + h.charCodeAt(0) + SEED * 104729);
  const pool = [...list];
  const picked = [];
  while (picked.length < N && pool.length) picked.push(pool.splice(Math.floor(r() * pool.length), 1)[0]);
  samples.push(...picked);
  const judged = picked.filter((s) => s.id in verdicts);
  const useful = judged.filter((s) => verdicts[s.id] === true || verdicts[s.id]?.nyttig).length;
  // Passede mindst ét forslag i sætningen? Kun talt blandt de nyttige fund.
  const fits = judged.filter((s) => verdicts[s.id]?.nyttig && verdicts[s.id]?.forslag).length;
  const share = judged.length ? useful / judged.length : null;
  const suggested = share === null ? "?" : share >= 0.6 ? 1 : share >= 0.3 ? 2 : 0;
  rows.push({ head: h, level: list[0].level, per1000: +((list.length / words) * 1000).toFixed(2), judged: judged.length, useful, share, fits, suggested });
}

const report = {
  navn: NAVN,
  artikler: articles.length,
  ord: words,
  fundPr1000: { faa: +((totals[1] / words) * 1000).toFixed(2), flere: +((totals[2] / words) * 1000).toFixed(2), alle: +((totals[3] / words) * 1000).toFixed(2) },
  opslagsord: rows,
};
writeFileSync(`${OUT}/maaling-${NAVN}.json`, JSON.stringify(report, null, 1));
writeFileSync(`${OUT}/stikproever-${NAVN}.json`, JSON.stringify(samples, null, 1));
const missing = samples.filter((s) => !(s.id in verdicts)).length;
console.log(`${articles.length} artikler, ${words} ord. Fund pr. 1.000 ord: Få ${report.fundPr1000.faa}, Flere ${report.fundPr1000.flere}, Alle ${report.fundPr1000.alle}.`);
console.log(`${samples.length} stikprøver i ${OUT}/stikproever-${NAVN}.json, ${missing} uden vurdering.`);
const all = rows.reduce((a, r) => ({ judged: a.judged + r.judged, useful: a.useful + r.useful, fits: a.fits + r.fits }), { judged: 0, useful: 0, fits: 0 });
if (all.judged) console.log(`Nyttige: ${all.useful} af ${all.judged} (${Math.round((all.useful / all.judged) * 100)} %). Et forslag passede i ${all.fits} af de ${all.useful} nyttige.`);
const changes = rows.filter((r) => r.suggested !== "?" && r.suggested !== r.level);
if (changes.length) console.log(`Forslag til nyt niveau: ${changes.map((r) => `${r.head} ${r.level}→${r.suggested} (${r.useful}/${r.judged})`).join(", ")}`);
