import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { buildIndex, findBroad, suggestionsFor, SLOTS, type PreciseData } from "./praecis.ts";

// Et lille datasæt i samme form som src/assets/praecise-ord.json.
const DATA: PreciseData = {
  heads: [
    {
      w: "glad", p: "a", l: 1, q: "Hvor glad?",
      s: [{ t: "i godt humør", w: ["lykkelig", "lettet"] }, { t: "holder af", a: ["for"], w: ["holde af"] }],
      st: ["lykkelig"], sk: ["~ jul"],
      f: { glad: [0, 1], glade: [2, 3] },
    },
    {
      w: "gå", p: "v", l: 2, q: "Hvordan går de?",
      s: [{ t: "til fods", w: ["slentre", "skynde sig"] }],
      sk: ["~ i gang", "det ~ godt"],
      f: { gå: [0, 8], går: [1], gik: [2], gået: [3] },
    },
    {
      w: "ting", p: "n", l: 1, q: "Hvilken ting?",
      s: [{ t: "genstand", w: ["genstand"] }],
      f: { ting: [0, 2], tingen: [1], tingene: [3] },
    },
    {
      w: "kigge på", p: "v", l: 1, q: "Hvad gør de præcist?",
      s: [{ t: "undersøge", w: ["undersøge", "vurdere"] }],
      f: { kigge: [0], kigger: [1], kiggede: [2] },
    },
  ],
  infl: {
    "a:lykkelig": { p: "a", f: ["lykkelig", "lykkeligt", "lykkelige", "lykkelige"] },
    "a:lettet": { p: "a", f: ["lettet", "lettet", "lettede", "lettede"] },
    "a:holde": null,
    "v:slentre": { p: "v", f: ["slentre", "slentrer", "slentrede", "slentret", "slentrede", "slentres", "slentres", "slentredes", "slentr", "slentrende"] },
    "v:skynde": { p: "v", f: ["skynde", "skynder", "skyndte", "skyndt", "skyndte", "skyndes", "skyndes", "skyndtes", "skynd", "skyndende"] },
    "n:genstand": { p: "n", f: ["genstand", "genstanden", "genstande", "genstandene", "genstands", "genstandens", "genstandes", "genstandenes"] },
    "v:undersøge": { p: "v", f: ["undersøge", "undersøger", "undersøgte", "undersøgt", "undersøgte", "undersøges", "undersøges", "undersøgtes", "undersøg", "undersøgende"] },
    "v:vurdere": { p: "v", f: ["vurdere", "vurderer", "vurderede", "vurderet", "vurderede", "vurderes", "vurderes", "vurderedes", "vurder", "vurderende"] },
  },
};
const index = buildIndex(DATA);
const words = (text: string, level: 1 | 2 = 1) => findBroad(text, index, { level }).map((o) => text.slice(o.from, o.to));

test("brede ord findes i alle bøjninger, og niveau 2 kun med »Flere«", () => {
  assert.deepEqual(words("Hun var glad. De glade børn gik hjem."), ["glad", "glade"]);
  assert.deepEqual(words("Hun var glad. De glade børn gik hjem.", 2), ["glad", "glade", "gik"]);
});

test("niveau 2 vises også, når ordet går igen i afsnittet", () => {
  assert.deepEqual(words("Vi gik ned. Så gik vi op.\n\nDe gik hjem."), ["gik", "gik"]);
});

test("faste udtryk, citater og navne springes over", () => {
  assert.deepEqual(words("Glad jul! Det går godt, og vi går i gang.", 2), []);
  assert.deepEqual(words("»Jeg er glad,« sagde hun. Hun var glad."), ["glad"]);
  assert.deepEqual(words("Forfatteren Lis Glad skrev en bog."), []);
  // Stort begyndelsesbogstav efter punktum er ikke et navn.
  assert.deepEqual(words("Det var sent. Glad gik hun hjem."), ["Glad"]);
});

test("flerordsopslag og forstærker med tillægsord", () => {
  assert.deepEqual(words("Vi kigger på sagen. Vi kigger efter bilen."), ["kigger på"]);
  assert.deepEqual(words("Hun var meget glad."), ["meget glad"]);
  const text = "Hun var meget glad.";
  const s = suggestionsFor(text, findBroad(text, index, { level: 1 })[0], DATA);
  assert.deepEqual(s.stronger.map((x) => x.text), ["lykkelig"]);
});

test("forslagene bøjes som ordet i teksten", () => {
  const sug = (text: string, level: 1 | 2 = 2) => {
    const o = findBroad(text, index, { level })[0];
    return suggestionsFor(text, o, DATA).senses.map((s) => s.words.map((w) => (w.inflected ? w.text : `(${w.text})`)).join(","));
  };
  assert.deepEqual(sug("De gik hjem."), ["slentrede,skyndte sig"]);
  assert.deepEqual(sug("De glade børn."), ["lykkelige,lettede"]);
  assert.deepEqual(sug("Et glad barn."), ["lykkeligt,lettet"]);
  assert.deepEqual(sug("Mange ting."), ["genstande"]);
  assert.deepEqual(sug("En ting."), ["genstand"]);
  assert.deepEqual(sug("Vi kiggede på sagen."), ["undersøgte,vurderede"]);
  // »glad for« viser betydningen med »for« først. »holde af« er et udsagnsord og kan ikke bøjes som tillægsord.
  assert.deepEqual(sug("Hun er glad for bilen."), ["(holde af)", "lykkelig,lettet"]);
  // Store bogstaver følger med.
  assert.deepEqual(sug("Glade børn løb."), ["Lykkelige,Lettede"]);
});

test("et flerordsopslag vinder over sit første ord, og ordklassen afgøres af ordet foran", () => {
  const data: PreciseData = {
    heads: [
      { w: "kigge", p: "v", l: 1, q: "Kigge?", s: [], f: { kigger: [1] } },
      { w: "kigge på", p: "v", l: 1, q: "Kigge på?", s: [], f: { kigger: [1] } },
      { w: "lav", p: "a", l: 1, q: "Lav?", s: [], f: { lave: [2, 3] } },
      { w: "lave", p: "v", l: 1, q: "Lave?", s: [], f: { lave: [0] } },
    ],
    infl: {},
  };
  const idx = buildIndex(data);
  const heads = (t: string) => findBroad(t, idx, { level: 1 }).map((o) => `${data.heads[o.head].w}:${t.slice(o.from, o.to)}`);
  assert.deepEqual(heads("Vi kigger på det. Vi kigger ud."), ["kigge på:kigger på", "kigge:kigger"]);
  assert.deepEqual(heads("De lave priser. Vi skal lave mad. Lave og høje."), ["lav:lave", "lave:lave"]);
  // Uden »lav« på listen: navnemåde efter en artikel er ikke udsagnsordet.
  const verbOnly = buildIndex({ heads: [data.heads[3]], infl: {} });
  assert.deepEqual(findBroad("De lave priser. Vi skal lave mad.", verbOnly, { level: 1 }).map((o) => o.from), ["De lave priser. Vi skal ".length]);
});

test("ord, brugeren har sagt god for, markeres ikke", () => {
  assert.deepEqual(findBroad("Hun var glad.", index, { level: 2, ignore: new Set(["glad"]) }), []);
});

test("de rigtige data: hvert opslagsord har spørgsmål, former og bøjede forslag", () => {
  const path = new URL("../assets/praecise-ord.json", import.meta.url);
  if (!existsSync(path)) return;
  const data = JSON.parse(readFileSync(path, "utf8")) as PreciseData;
  assert.ok(data.heads.length > 50, `${data.heads.length} opslagsord`);
  for (const h of data.heads) {
    assert.ok(h.q && !/[—–;]/.test(h.q), `${h.w}: spørgsmålet »${h.q}«`);
    assert.ok(Object.keys(h.f).length, `${h.w}: ingen former`);
    for (const slots of Object.values(h.f)) for (const s of slots) assert.ok(s < SLOTS[h.p].length);
  }
  // En lang tekst tager kort tid: 200 sider, det største programmet er bygget til.
  const idx = buildIndex(data);
  const page = "Det var en god dag, og hun var glad. De gik en tur og så på de store ting i byen. ";
  const long = page.repeat(5000);
  const t0 = performance.now();
  const found = findBroad(long, idx, { level: 3 });
  const ms = performance.now() - t0;
  assert.ok(found.length > 1000);
  assert.ok(ms < 1500, `${Math.round(ms)} ms`);
});

test("målebænken 23/11: homografer, komma, køn, intetkøn, refleksiv, overskrifter og forstærker", async () => {
  const { withoutHeadings } = await import("./praecis.ts");
  const data: PreciseData = {
    heads: [
      { w: "hjælpe", p: "v", l: 1, q: "Hjælpe hvordan?", s: [{ t: "støtte", w: ["støtte"] }], f: { hjælper: [1], hjælp: [8] }, amb: ["hjælp"] },
      { w: "arbejde med", p: "v", l: 1, q: "Hvad gør de?", s: [], f: { arbejde: [0], arbejdet: [3] }, amb: ["arbejdet"] },
      { w: "problemstilling", p: "n", l: 1, q: "Hvilken?", g: "fk", s: [{ t: "problem", w: ["problem", "spørgsmål", "konflikt"] }], f: { problemstilling: [0], problemstillingen: [1], problemstillinger: [2] } },
      { w: "problematisk", p: "a", l: 1, q: "Hvordan?", s: [{ t: "skadelig", w: ["skadelig"] }], f: { problematisk: [0, 1], problematiske: [2, 3] } },
      { w: "fokusere på", p: "v", l: 1, q: "Hvad?", s: [{ t: "samle sig", w: ["koncentrere sig om"] }], f: { fokusere: [0], fokuserer: [1] } },
      { w: "stor", p: "a", l: 3, q: "Hvor stor?", s: [], st: ["enorm"], f: { stor: [0], stort: [1], store: [2, 3] } },
    ],
    infl: {
      "v:støtte": { p: "v", f: ["støtte", "støtter", "støttede", "støttet", "støttede", "støttes", "støttes", "støttedes", "støt", "støttende"] },
      "n:problem": { p: "n", g: "itk", f: ["problem", "problemet", "problemer", "problemerne", "problems", "problemets", "problemers", "problemernes"] },
      "n:spørgsmål": { p: "n", g: "itk", f: ["spørgsmål", "spørgsmålet", "spørgsmål", "spørgsmålene", "", "", "", ""] },
      "n:konflikt": { p: "n", g: "fk", f: ["konflikt", "konflikten", "konflikter", "konflikterne", "", "", "", ""] },
      "a:skadelig": { p: "a", f: ["skadelig", "skadeligt", "skadelige", "skadelige"] },
      "v:koncentrere": { p: "v", f: ["koncentrere", "koncentrerer", "koncentrerede", "koncentreret", "koncentrerede", "koncentreres", "koncentreres", "koncentreredes", "koncentrer", "koncentrerende"] },
      "a:enorm": { p: "a", f: ["enorm", "enormt", "enorme", "enorme"] },
    },
  };
  const idx = buildIndex(data);
  const found = (t: string) => findBroad(t, idx, { level: 2 }).map((o) => t.slice(o.from, o.to));
  const sug = (t: string) => {
    const o = findBroad(t, idx, { level: 2 })[0];
    return suggestionsFor(t, o, data).senses.flatMap((s) => s.words).concat(suggestionsFor(t, o, data).stronger).map((w) => (w.inflected ? w.text : `(${w.text})`));
  };
  // »hjælp« er navneordet, »arbejdet med« uden hjælpeudsagnsord også.
  assert.deepEqual(found("Tak for hjælp. Vi hjælper dem."), ["hjælper"]);
  assert.deepEqual(found("Arbejdet med loven tog tid. De har arbejdet med loven."), ["arbejdet med"]);
  assert.deepEqual(found("De skal arbejde, med alt hvad de har."), []);
  // Andet køn efter »en« passer ikke direkte. Uden kønsord foran gør det.
  assert.deepEqual(sug("Det er en problemstilling for os."), ["(problem)", "(spørgsmål)", "konflikt"]);
  assert.deepEqual(sug("Problemstillingen er kendt."), ["Problemet", "Spørgsmålet", "Konflikten"]);
  // Intetkøn efter »det er«, fælleskøn efter »en«.
  assert.deepEqual(sug("Det er problematisk, at de går."), ["skadeligt"]);
  assert.deepEqual(sug("Det er en problematisk løsning."), ["skadelig"]);
  // Refleksiv efter »vi«.
  assert.deepEqual(sug("Vi fokuserer på børnene."), ["koncentrerer os om"]);
  // Niveau 3: kun efter en forstærker.
  assert.deepEqual(found("Et stort hus. Et meget stort hus."), ["meget stort"]);
  assert.deepEqual(sug("Et meget stort hus."), ["enormt"]);
  // Overskrifter blankes ud, og positionerne passer.
  const md = "# Vi hjælper\n\nVi hjælper dem.";
  assert.equal(withoutHeadings(md).length, md.length);
  assert.deepEqual(found(withoutHeadings(md)), ["hjælper"]);
  assert.equal(findBroad(withoutHeadings(md), idx, { level: 2 })[0].from, md.lastIndexOf("hjælper"));
});

test("citater uden citationstegn og niveauet »Alle«", () => {
  const data: PreciseData = {
    heads: [
      { w: "vigtig", p: "a", l: 1, q: "?", s: [], f: { vigtigt: [1] } },
      { w: "glad", p: "a", l: 4, q: "?", s: [], f: { glad: [0, 1] } },
    ],
    infl: {},
  };
  const idx = buildIndex(data);
  const t = "Det er vigtigt for os, siger Mette Hansen. Det er vigtigt. Hun var glad.";
  assert.deepEqual(findBroad(t, idx, { level: 1 }).map((o) => o.from), [t.indexOf("vigtigt.")]);
  assert.deepEqual(findBroad(t, idx, { level: 2 }).length, 1);
  assert.deepEqual(findBroad(t, idx, { level: 3 }).map((o) => t.slice(o.from, o.to)), ["vigtigt", "glad"]);
});

test("review 23/11: overlap, refleksiv, bestemt form, køn efter artiklen, udtryk, adresser og spring over", () => {
  const data: PreciseData = {
    heads: [
      { w: "have fokus på", p: "v", l: 1, q: "?", s: [], f: { har: [1] } },
      { w: "fokus", p: "n", l: 1, q: "?", s: [{ t: "vægt", w: ["vægt", "emne"] }], f: { fokus: [0] } },
      { w: "gå", p: "v", l: 1, q: "?", s: [{ t: "hurtigt", w: ["skynde sig"] }], f: { går: [1] } },
      { w: "udfordrende", p: "a", l: 1, q: "?", s: [{ t: "svær", w: ["svær"] }], f: { udfordrende: [0, 1, 2, 3] } },
      { w: "problematisk", p: "a", l: 1, q: "?", s: [{ t: "uholdbar", w: ["uholdbar"] }], f: { problematisk: [0, 1] } },
      { w: "kigge på", p: "v", l: 1, q: "?", s: [], sk: ["~ mig"], f: { kigger: [1] } },
      { w: "spændende", p: "a", l: 1, q: "?", s: [], f: { spændende: [0, 1, 2, 3] } },
    ],
    infl: {
      "v:skynde": { p: "v", f: ["skynde", "skynder", "skyndte", "skyndt", "skyndte", "skyndes", "skyndes", "skyndtes", "skynd", "skyndende"] },
      "a:svær": { p: "a", f: ["svær", "svært", "svære", "svære"] },
      "a:uholdbar": { p: "a", f: ["uholdbar", "uholdbart", "uholdbare", "uholdbare"] },
      "n:vægt": { p: "n", g: "fk", f: ["vægt", "vægten", "vægte", "vægtene", "", "", "", ""] },
      "n:emne": { p: "n", g: "itk", f: ["emne", "emnet", "emner", "emnerne", "", "", "", ""] },
    },
  };
  const idx = buildIndex(data);
  const found = (t: string) => findBroad(t, idx, { level: 3 }).map((o) => t.slice(o.from, o.to));
  const sug = (t: string, at = 0) => {
    const o = findBroad(t, idx, { level: 3 })[at];
    return suggestionsFor(t, o, data).senses.flatMap((s) => s.words).map((w) => (w.inflected ? w.text : `(${w.text})`));
  };
  // 1. Ét fund pr. sted.
  assert.deepEqual(found("Vi har fokus på bolden."), ["har fokus på"]);
  // 3. Det nærmeste grundled i samme led, og omvendt ordstilling.
  assert.deepEqual(sug("I dag går vi hjem."), ["(skynde sig)"]);
  assert.deepEqual(sug("Vi går hjem."), ["skynder os"]);
  assert.deepEqual(sug("Jeg tror, de går hjem."), ["skynder sig"]);
  // 4. Bestemt form og omsagnsled.
  assert.deepEqual(sug("Den udfordrende opgave."), ["svære"]);
  assert.deepEqual(sug("Det udfordrende projekt."), ["svære"]);
  assert.deepEqual(sug("Det var meget udfordrende."), ["svært"]);
  assert.deepEqual(sug("Forholdet er problematisk."), ["uholdbart"]);
  assert.deepEqual(sug("Det er en problematisk sag."), ["uholdbar"]);
  // 5. Kønnet følger artiklen, også når opslagsordet har begge køn.
  assert.deepEqual(sug("Vi har et fokus på klima.", 0), ["(vægt)", "emne"]);
  // 6. »~« kan være hele flerordsopslaget.
  assert.deepEqual(found("Hun kigger på mig. Hun kigger på huset."), ["kigger på"]);
  // 8. Adresser.
  assert.deepEqual(found("Se www.spændende.dk eller skriv til spændende@firma.dk."), []);
  // 11. Spring over fjernes, før gentagelser tælles.
  const two = "Han går. Hun går.";
  const skipFirst = findBroad(two, idx, { level: 3, skip: (o) => o.from < 6 });
  assert.equal(skipFirst.length, 1);
  assert.equal(skipFirst[0].inParagraph, 1);
});
