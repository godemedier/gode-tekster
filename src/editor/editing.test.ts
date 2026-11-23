import { test } from "node:test";
import assert from "node:assert/strict";
import { insertFootnote, setHeading, toggleLinePrefix, toggleWrap, wordRangeAt, wrapLink, type EditPlan } from "./editing.ts";

const apply = (t: string, p: EditPlan) => t.slice(0, p.start) + p.replacement + t.slice(p.end);

test("en fodnote lægges før tags, så de stadig er sidste synlige linje", () => {
  const doc = "Tekst.\n\n#klima #bog\n";
  const plan = insertFootnote(doc, 5, "Kilde");
  let result = doc;
  for (const c of [...plan.changes].reverse()) result = result.slice(0, c.from) + c.insert + result.slice(c.from);
  assert.match(result, /\[\^1\]: Kilde\n\n#klima #bog\n$/);
  assert.equal(result.slice(plan.cursor, plan.cursor + 5), "Kilde");
});

test("ordet omkring markøren, også med æøå", () => {
  const t = "en grøn æske";
  const r = wordRangeAt(t, 5);
  assert.equal(t.slice(r.start, r.end), "grøn");
});

test("bindestreg og apostrof inde i et ord hører til ordet, men ikke i kanten (27/10)", () => {
  const word = (t: string, pos: number) => {
    const r = wordRangeAt(t, pos);
    return t.slice(r.start, r.end);
  };
  assert.equal(word("send en e-mail nu", 9), "e-mail");
  assert.equal(word("rock'n'roll", 2), "rock'n'roll");
  assert.equal(word("før - efter", 1), "før");
  assert.equal(word("Peters' bil", 2), "Peters");
  assert.equal(apply("en e-mail", toggleWrap("en e-mail", 4, 4, "**")), "en **e-mail**");
});

test("fed slås til og fra, også uden markering", () => {
  assert.equal(apply("en grøn æske", toggleWrap("en grøn æske", 5, 5, "**")), "en **grøn** æske");
  assert.equal(apply("en **grøn** æske", toggleWrap("en **grøn** æske", 5, 9, "**")), "en grøn æske");
});

test("understregning og dæmpet tekst med forskellige tegn", () => {
  assert.equal(apply("ét ord", toggleWrap("ét ord", 3, 6, "<u>", "</u>")), "ét <u>ord</u>");
  assert.equal(apply("ét <u>ord</u>", toggleWrap("ét <u>ord</u>", 6, 9, "<u>", "</u>")), "ét ord");
  assert.equal(apply("måske ud", toggleWrap("måske ud", 0, 8, "{--", "--}")), "{--måske ud--}");
});

test("kursiv og fed over en liste: hvert punkt for sig, efter listetegnet (14/10)", () => {
  const t = "Indkøb:\n- æbler\n- 2 pærer\n\n1. ost\n";
  const from = t.indexOf("- æbler");
  const to = t.indexOf("ost") + 3;
  const on = apply(t, toggleWrap(t, from, to, "*"));
  assert.equal(on, "Indkøb:\n- *æbler*\n- *2 pærer*\n\n1. *ost*\n");
  // Igen: fjernes, også når markeringen nu dækker tegnene.
  const p = toggleWrap(on, on.indexOf("- *æbler"), on.indexOf("ost*") + 4, "*");
  assert.equal(apply(on, p), t);
  // Fed på punkter, hvoraf ét allerede er fed: kun det andet får tegnene.
  const mix = "- **a**\n- b";
  assert.equal(apply(mix, toggleWrap(mix, 0, mix.length, "**")), "- **a**\n- **b**");
  // Tredobbeltklik på ét punkt markerer linjeskiftet med: kun det punkt.
  const one = "- a\n- b";
  assert.equal(apply(one, toggleWrap(one, 0, 4, "*")), "- *a*\n- b");
  // Afkrydsning, citat og overskrift bliver også stående foran.
  assert.equal(apply("- [ ] gør det", toggleWrap("- [ ] gør det", 0, 13, "*")), "- [ ] *gør det*");
  assert.equal(apply("> sagt\n> igen", toggleWrap("> sagt\n> igen", 0, 13, "*")), "> *sagt*\n> *igen*");
  // Midt i et punkt: som før.
  assert.equal(apply("- en grøn æske", toggleWrap("- en grøn æske", 5, 9, "*")), "- en *grøn* æske");
});

test("lister erstatter hinanden og nummereres", () => {
  const t = "- a\n- b";
  assert.equal(apply(t, toggleLinePrefix(t, 0, t.length, "1. ")), "1. a\n2. b");
  assert.equal(apply("1. a\n2. b", toggleLinePrefix("1. a\n2. b", 0, 9, "1. ")), "a\nb");
  assert.equal(apply("a", toggleLinePrefix("a", 0, 0, "- [ ] ")), "- [ ] a");
  assert.equal(apply("- a", toggleLinePrefix("- a", 0, 0, "> ")), "> a");
});

test("overskriftsniveau skiftes, samme niveau igen fjerner det", () => {
  assert.equal(apply("Titel", setHeading("Titel", 0, 0, 2)), "## Titel");
  assert.equal(apply("## Titel", setHeading("## Titel", 3, 3, 1)), "# Titel");
  assert.equal(apply("## Titel", setHeading("## Titel", 3, 3, 2)), "Titel");
  assert.equal(apply("### Titel", setHeading("### Titel", 3, 3, 0)), "Titel");
});

test("link med markøren i parentesen", () => {
  const p = wrapLink("se her", 3, 6);
  assert.equal(apply("se her", p), "se [her]()");
  assert.equal(p.selStart, 9);
});

test("fodnote: næste nummer, definition før parkeret tekst", () => {
  const t = "Tekst[^1] mere.\n\n[^1]: Kilde.\n\n<!-- gt:parkeret id=p1\nx\n-->\n";
  const pos = t.indexOf(" mere");
  const { changes, cursor } = insertFootnote(t, pos);
  let out = t;
  for (const c of [...changes].sort((a, b) => b.from - a.from)) out = out.slice(0, c.from) + c.insert + out.slice(c.from);
  assert.ok(out.includes("Tekst[^1][^2] mere."));
  assert.ok(out.includes("[^1]: Kilde.\n\n[^2]: \n\n<!-- gt:parkeret"));
  assert.equal(out.slice(cursor - 6, cursor), "[^2]: ");
});

test("gennemstregning af en markering med mellemrum til sidst: mellemrummet står udenfor (7/10)", () => {
  const t = "Skriv noveller. Send til forlag. Mere";
  const plan = toggleWrap(t, 0, 33, "~~");
  assert.equal(apply(t, plan), "~~Skriv noveller. Send til forlag.~~ Mere");
  assert.equal(apply(" fed ", toggleWrap(" fed ", 0, 5, "**")), " **fed** ");
  // Kun mellemrum: tegnene sættes stadig om, som før.
  assert.equal(apply("a   b", toggleWrap("a   b", 1, 4, "*")), "a*   *b");
});

test("Ctrl+I og Ctrl+B kender forskel på * og ** (fejljagt F1-B4, B5)", () => {
  // Kursiv på et fedt ord: fed og kursiv, ikke kun kursiv.
  assert.equal(apply("et **ord** her", toggleWrap("et **ord** her", 6, 6, "*")), "et ***ord*** her");
  assert.equal(apply("et ***ord*** her", toggleWrap("et ***ord*** her", 7, 7, "*")), "et **ord** her");
  assert.equal(apply("et *ord* her", toggleWrap("et *ord* her", 5, 5, "*")), "et ord her");
  // Fed lige efter et fedt ord: intet sker. Kursiv lige efter: ordet bliver også kursivt.
  const p = toggleWrap("et **ord**", 10, 10, "**");
  assert.equal(apply("et **ord**", p), "et **ord**");
  assert.equal(p.selStart, 10);
  assert.equal(apply("et **ord**", toggleWrap("et **ord**", 10, 10, "*")), "et ***ord***");
  // En markering over kanten af et par: parret udvides.
  assert.equal(apply("et **fedt** ord", toggleWrap("et **fedt** ord", 7, 13, "**")), "et **fedt o**rd");
  assert.equal(apply("et fe**dt ord**", toggleWrap("et fe**dt ord**", 3, 8, "**")), "et **fedt ord**");
});

test("Ctrl+B fjerner fed, også når der har samlet sig mange stjerner (23/11)", () => {
  const S = "*".repeat(14);
  const doc = `  - ${S}Nyhedsbrevene er kopier af forsiden.${S} Et kultur`;
  const clean = "  - Nyhedsbrevene er kopier af forsiden. Et kultur";
  const a = doc.indexOf("N");
  const b = doc.indexOf(S, a);
  assert.equal(apply(doc, toggleWrap(doc, a, b, "**")), clean, "teksten markeret");
  assert.equal(apply(doc, toggleWrap(doc, a - 14, b + 14, "**")), clean, "stjernerne med i markeringen");
  assert.equal(apply(doc, toggleWrap(doc, a + 3, a + 3, "**")), clean, "markøren i et ord");
});

test("Ctrl+B med markøren inde i en fed sætning slår hele sætningen fra (23/11)", () => {
  const doc = "- **Nyhedsbrevene er kopier.** Et";
  for (const at of [doc.indexOf("hed"), doc.indexOf("opier"), doc.indexOf(" er")]) {
    const p = toggleWrap(doc, at, at, "**");
    assert.equal(apply(doc, p), "- Nyhedsbrevene er kopier. Et");
    assert.equal(p.selStart, at - 2, "markøren bliver i ordet");
  }
  // Fed og kursiv mister kun det fede.
  assert.equal(apply("***a b***", toggleWrap("***a b***", 4, 4, "**")), "*a b*");
});

test("Ctrl+B på en del af en fed sætning slår kun den del fra (23/11)", () => {
  const doc = "**a b c**";
  const p = toggleWrap(doc, 4, 5, "**");
  assert.equal(apply(doc, p), "**a** b **c**");
  assert.equal(apply(doc, p).slice(p.selStart, p.selEnd), "b");
});

test("Ctrl+B på en markering med fede stykker gør det hele fedt én gang (23/11)", () => {
  assert.equal(apply("a **b** c", toggleWrap("a **b** c", 0, 9, "**")), "**a b c**");
  assert.equal(apply("- **a b.** c d", toggleWrap("- **a b.** c d", 0, 14, "**")), "- **a b. c d**");
  assert.equal(apply("a *b* c", toggleWrap("a *b* c", 0, 7, "*")), "*a b c*");
  // Kursiv inde i det, der bliver fedt, bliver stående.
  assert.equal(apply("a *b* c", toggleWrap("a *b* c", 0, 7, "**")), "**a *b* c**");
});

test("Ctrl+B, når kun noget af det markerede er fedt (23/11)", () => {
  // ⟦ og ⟧ er markeringen. Resultatet vises med markeringen efter trykket.
  const press = (src: string, mark = "**") => {
    const s = src.indexOf("⟦");
    const e = src.indexOf("⟧") - 1;
    const d = src.replace("⟦", "").replace("⟧", "");
    const p = toggleWrap(d, s, e, mark);
    const out = apply(d, p);
    return out.slice(0, p.selStart) + "⟦" + out.slice(p.selStart, p.selEnd) + "⟧" + out.slice(p.selEnd);
  };
  assert.equal(press("⟦**a** og **b**⟧ c"), "**⟦a og b⟧** c");
  assert.equal(press("**a ⟦b** og **c⟧ d**"), "**⟦a b og c d⟧**");
  assert.equal(press("Alm ⟦tekst **fed⟧ del** slut"), "Alm **⟦tekst fed⟧ del** slut");
  assert.equal(press("Alm **fed ⟦del** slut⟧ her"), "Alm **fed ⟦del slut⟧** her");
  assert.equal(press("**⟦a⟧ b c**"), "⟦a⟧ **b c**");
  assert.equal(press("**a b ⟦c⟧**"), "**a b** ⟦c⟧");
  assert.equal(press("⟦- **a** b **c** d⟧"), "⟦- **a b c d**⟧");
  assert.equal(press("⟦- **a** og **b**\n- c⟧"), "⟦- **a og b**\n- **c**⟧");
});
