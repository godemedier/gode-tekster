// Fanen Sprog i højre spalte (4/10): ordklasser og stiltjek slås til og fra
// her, hvor man skriver, i stedet for i indstillingerne. Hver del har en forklaring af farverne og et
// overblik, man kan bruge: hvor mange navneord pr. udsagnsord, og hvor mange steder stiltjekket har
// fundet (med »Næste« for at hoppe derhen). »Hvem skrev hvad« er taget ud, til den er gentænkt.

import type { Text } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { settings, updateSettings, type Settings } from "../settings.ts";
import { errorText, showBanner } from "./banner.ts";
import { currentDensity, currentFlags, currentLix, categoryOf, mask, type Flag } from "../editor/styleCheck.ts";
import { applyPrecise, jumpPrecise, preciseAt, preciseHead, preciseList, preciseReady, preciseSuggestions, skipPrecise, type Occurrence } from "../editor/praecis.ts";

type SpellError = { from: number; to: number; word: string; suggestions: string[] };
import { wordClassCounts, type WordClass } from "../editor/wordclasses.ts";
import { parseItem } from "../editor/fancyLists.ts";
import { currentLang, tr } from "../i18n.ts";

// Ordklasser og stiltjek bygger på danske ordlister og vises kun på dansk (render), så deres tekster
// står kun på dansk.
const CLASSES: [WordClass, string, string][] = [
  ["n", "Navneord", "ting, personer og begreber"],
  ["v", "Udsagnsord", "det, der sker"],
  ["a", "Tillægsord", "beskriver navneord"],
  ["d", "Biord", "beskriver udsagnsord og sætninger"],
  ["c", "Bindeord", "binder sætninger sammen"],
];

// Overskrifterne er valgt 5/10.
const STYLE: [string, string, string][] = [
  ["grammatik", "Grammatik", "bøjning, komma, faste udtryk og forkortelser"],
  ["stryg", "Floskler og fyld", "kan strøges"],
  ["enklere", "Tunge ord", "kan siges enklere"],
  ["saetning", "Tunge sætninger", "lange sætninger, svagt anslag og gentagelser"],
  ["hus", "Lyder som AI", "vendinger, der afslører maskinskrevet tekst"],
];

export class LanguagePanel {
  private body: HTMLElement | null = null;
  private view: EditorView;

  constructor(view: EditorView) {
    this.view = view;
  }

  render(body: HTMLElement): void {
    this.body = body;
    const s = settings();
    const textLang = s.textLanguage || currentLang();
    
    const sections = [
      this.textLanguageSelector(),
      this.spelling(),
    ];
    
    // Ordklasser og stiltjek kender kun dansk.
    if (textLang === "da") {
      sections.push(
        this.section("Ordklasser i farver", "Shift+F7", s.wordClasses, (v) => this.set({ wordClasses: v }), () => this.wordClasses()),
        this.section("Stiltjek", "F7", s.styleCheck, (v) => this.set({ styleCheck: v }), () => this.styleCheck()),
        this.section("Præcise ord", "Alt+F7", s.preciseWords ?? false, (v) => this.set({ preciseWords: v }), () => this.precise()),
      );
    }
    
    body.replaceChildren(...sections);
  }

  private textLanguageSelector(): HTMLElement {
    const sec = document.createElement("section");
    sec.className = "lp-section";
    const head = document.createElement("div");
    head.className = "lp-spell-head";
    const title = document.createElement("span");
    title.className = "lp-title";
    title.textContent = tr("Sprog i teksten", "Text language");
    head.append(title);
    
    const select = document.createElement("select");
    select.className = "lp-select";
    // Vi bruger Windows' stavekontrol, så man kan tilføje de sprog, brugeren typisk har.
    const langs = [
      { code: "da", name: tr("Dansk", "Danish") },
      { code: "en", name: tr("Engelsk", "English") },
      { code: "de", name: tr("Tysk", "German") },
      { code: "fr", name: tr("Fransk", "French") },
      { code: "es", name: tr("Spansk", "Spanish") },
      { code: "sv", name: tr("Svensk", "Swedish") },
      { code: "nb", name: tr("Norsk (Bokmål)", "Norwegian (Bokmål)") }
    ];
    
    const current = settings().textLanguage || currentLang();
    for (const l of langs) {
      const opt = document.createElement("option");
      opt.value = l.code;
      opt.textContent = l.name;
      if (l.code === current) opt.selected = true;
      select.append(opt);
    }
    
    select.addEventListener("change", () => {
      this.set({ textLanguage: select.value });
    });
    
    sec.append(head, select);
    return sec;
  }

  // --- stavning (5/10: »Ret stavefejl«) ---------------------------------------------------------
  // Hunspell med dansk ordbog, på engelsk Windows' (spelling.rs, ADR-0063). Ét ord ad gangen: forslagene som knapper, »Spring
  // over« og »Tilføj til ordbog«. Efter hver rettelse tjekkes teksten igen, så positionerne passer.

  private spellErrors: SpellError[] | null = null;
  private spellBusy = false;
  private spellMessage = "";
  private skipped = new Set<string>();
  /** Ord, der allerede har fået de udvidede forslag (spell_suggest, 9/10). */
  private extended = new Set<string>();

  private spelling(): HTMLElement {
    const sec = document.createElement("section");
    sec.className = "lp-section";
    const head = document.createElement("div");
    head.className = "lp-spell-head";
    const title = document.createElement("span");
    title.className = "lp-title";
    title.textContent = tr("Stavning", "Spelling");
    const run = document.createElement("button");
    run.type = "button";
    run.className = "rp-btn";
    run.textContent = this.spellBusy ? tr("Tjekker …", "Checking …") : this.spellErrors ? tr("Tjek igen", "Check again") : tr("Ret stavefejl", "Fix spelling");
    run.disabled = this.spellBusy;
    run.addEventListener("click", () => void this.checkSpelling());
    head.append(title, run);
    sec.append(head);
    const current = this.spellErrors?.[0];
    // Windows' egne forslag er få for sammensatte ord: hent flere én gang, og tegn kortet igen.
    if (current && current.suggestions.length < 3 && !this.extended.has(current.word)) {
      this.extended.add(current.word);
      void invoke<string[]>("spell_suggest", { word: current.word })
        .then((more) => {
          const missing = more.filter((w) => !current.suggestions.includes(w));
          if (!missing.length) return;
          current.suggestions = [...current.suggestions, ...missing].slice(0, 5);
          this.showCurrent();
        })
        .catch(() => {});
    }
    if (current) {
      const box = document.createElement("div");
      box.className = "lp-spell";
      const word = document.createElement("p");
      word.className = "lp-spell-word";
      word.textContent = current.word;
      const count = document.createElement("span");
      count.className = "lp-count";
      count.textContent = this.spellErrors!.length === 1 ? tr("1 tilbage", "1 left") : tr(`${this.spellErrors!.length} tilbage`, `${this.spellErrors!.length} left`);
      word.append(" ", count);
      const options = document.createElement("div");
      options.className = "lp-spell-options";
      for (const sug of current.suggestions) {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "lp-chip";
        b.textContent = sug || tr("Slet gentagelsen", "Delete the repeated word");
        b.addEventListener("click", () => void this.replaceSpelling(current, sug));
        options.append(b);
      }
      if (!current.suggestions.length) options.append(hint(tr("Ingen forslag.", "No suggestions.")));
      const tools = document.createElement("div");
      tools.className = "lp-spell-tools";
      const skip = document.createElement("button");
      skip.type = "button";
      skip.className = "rp-link";
      skip.textContent = tr("Spring over", "Skip");
      skip.addEventListener("click", () => {
        this.skipped.add(current.word);
        this.spellErrors = this.spellErrors!.filter((e) => !this.skipped.has(e.word));
        this.showCurrent();
      });
      const add = document.createElement("button");
      add.type = "button";
      add.className = "rp-link";
      add.textContent = tr("Tilføj til ordbog", "Add to dictionary");
      add.addEventListener("click", () => {
        void invoke("spell_add", { word: current.word })
          .then(() => {
            this.skipped.add(current.word);
            this.spellErrors = this.spellErrors!.filter((e) => !this.skipped.has(e.word));
            this.showCurrent();
          })
          .catch((e) => showBanner(errorText(e)));
      });
      tools.append(skip, add);
      box.append(word, options, tools);
      sec.append(box);
    } else if (this.spellMessage) {
      sec.append(hint(this.spellMessage));
    }
    return sec;
  }

  private async checkSpelling(): Promise<void> {
    this.spellBusy = true;
    this.refresh();
    try {
      // Markdown-tegn, links og skjulte blokke blankes ud, så de ikke tæller som stavefejl.
      const found = await invoke<SpellError[]>("spell_check", { text: spellText(this.view.state.doc.toString()) });
      this.spellErrors = found.filter((e) => !this.skipped.has(e.word));
      this.spellMessage = this.spellErrors.length ? "" : tr("Ingen stavefejl fundet.", "No spelling mistakes found.");
    } catch (e) {
      this.spellErrors = null;
      this.spellMessage = errorText(e);
    }
    this.spellBusy = false;
    this.showCurrent();
  }

  /** Markér det aktuelle ord i teksten, så man kan se det i sammenhæng, og tegn fanen. */
  private showCurrent(): void {
    const e = this.spellErrors?.[0];
    if (!e && this.spellErrors) this.spellMessage = tr("Ingen flere stavefejl.", "No more spelling mistakes.");
    if (e) this.view.dispatch({ selection: { anchor: e.from, head: e.to }, scrollIntoView: true });
    this.refresh();
  }

  private async replaceSpelling(e: SpellError, by: string): Promise<void> {
    if (this.view.state.sliceDoc(e.from, e.to) !== e.word) return void this.checkSpelling();
    // Et ord, der står to gange: slet det og mellemrummet foran.
    const from = by === "" && this.view.state.sliceDoc(e.from - 1, e.from) === " " ? e.from - 1 : e.from;
    this.view.dispatch({ changes: { from, to: e.to, insert: by }, userEvent: "input.spelling" });
    await this.checkSpelling();
  }

  /** Tegn om, hvis fanen vises (nye stiltjekfund, ændrede indstillinger). */
  refresh(): void {
    if (this.body?.isConnected && this.body.dataset.tab === "sprog") this.render(this.body);
  }

  private set(patch: Partial<Settings>): void {
    void updateSettings(patch).then(() => this.refresh());
  }

  private section(label: string, key: string, on: boolean, change: (v: boolean) => void, content: () => HTMLElement[] | Promise<HTMLElement[]>): HTMLElement {
    const sec = document.createElement("section");
    sec.className = "lp-section";
    const row = document.createElement("label");
    row.className = "settings-toggle";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.checked = on;
    box.addEventListener("change", () => change(box.checked));
    const name = document.createElement("span");
    name.textContent = label;
    row.append(box, name);
    if (key) {
      const k = document.createElement("kbd");
      k.textContent = key;
      row.append(k);
    }
    sec.append(row);
    if (on) {
      const inner = document.createElement("div");
      inner.className = "lp-body";
      sec.append(inner);
      void Promise.resolve(content()).then((els) => inner.replaceChildren(...els));
    }
    return sec;
  }

  // --- ordklasser --------------------------------------------------------------------------------

  /** Optællingen pr. tekst. Fanen tegnes forfra efter hver skrivepause og hvert stilsvar, også når teksten er den samme (gennemgang 22/10). */
  private counts: { doc: Text; counts: Promise<Record<WordClass, number>> } | null = null;

  private async wordClasses(): Promise<HTMLElement[]> {
    const doc = this.view.state.doc;
    if (this.counts?.doc !== doc) this.counts = { doc, counts: wordClassCounts(doc.toString()) };
    const counts = await this.counts.counts;
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    // Hver ordklasse kan slås til og fra med et klik på rækken (5/10).
    const hiddenNow = new Set(settings().wordClassesOff ?? []);
    const legend = CLASSES.map(([k, name, what]) => {
      const row = document.createElement("button");
      row.type = "button";
      row.className = "lp-legend lp-toggle";
      row.setAttribute("aria-pressed", String(!hiddenNow.has(k)));
      row.title = hiddenNow.has(k) ? `Vis ${name.toLowerCase()} i farver` : `Skjul farven på ${name.toLowerCase()}`;
      row.addEventListener("click", () => {
        const next = new Set(settings().wordClassesOff ?? []);
        if (next.has(k)) next.delete(k);
        else next.add(k);
        this.set({ wordClassesOff: [...next] });
      });
      const dot = document.createElement("span");
      dot.className = "lp-dot";
      dot.style.background = `var(--wc-${k})`;
      const label = document.createElement("span");
      label.className = "lp-name";
      label.style.color = `var(--wc-${k})`;
      label.textContent = name;
      // Forklaringen står ved musen, ikke som lysegrå tekst på linjen (7/10).
      row.title = what;
      const n = document.createElement("span");
      n.className = "lp-count";
      n.textContent = total ? `${Math.round((counts[k] / total) * 100)} %` : "";
      row.append(dot, label, n);
      return row;
    });
    const bar = document.createElement("div");
    bar.className = "lp-bar";
    for (const [k] of CLASSES) {
      if (!counts[k]) continue;
      const part = document.createElement("span");
      part.style.background = `var(--wc-${k})`;
      part.style.flexGrow = String(counts[k]);
      bar.append(part);
    }
    const out: HTMLElement[] = [bar, ...legend];
    if (counts.v && counts.n) {
      const ratio = hint(`${formatRatio(counts.n / counts.v)} navneord pr. udsagnsord`);
      ratio.title = "Jo flere navneord i forhold til udsagnsord, jo tungere læses teksten. Udsagnsordene driver den frem.";
      out.push(ratio);
    }
    return out;
  }

  // --- stiltjek ----------------------------------------------------------------------------------

  private styleCheck(): HTMLElement[] {
    const flags = currentFlags();
    const lix = currentLix();
    // Hver kategori slås til og fra med et klik på navnet, som ordklasserne (fase 1, 13/10).
    const hiddenNow = new Set(settings().hiddenStyle ?? []);
    const out: HTMLElement[] = STYLE.map(([cat, name, what]) => {
      const off = hiddenNow.has(cat);
      const mine = flags.filter((f) => categoryOf(f.kind) === cat);
      const row = document.createElement("div");
      row.className = "lp-legend";
      const sample = document.createElement("button");
      sample.type = "button";
      sample.className = `lp-sample lp-toggle gt-style gt-style-${cat}`;
      sample.setAttribute("aria-pressed", String(!off));
      sample.textContent = name;
      sample.title = off ? `Vis ${name.toLowerCase()} igen` : `Skjul ${name.toLowerCase()}: ${what}`;
      sample.addEventListener("click", () => {
        const next = new Set(settings().hiddenStyle ?? []);
        if (next.has(cat)) next.delete(cat);
        else next.add(cat);
        this.set({ hiddenStyle: [...next] });
      });
      const n = document.createElement("span");
      n.className = "lp-count";
      n.textContent = off ? "slået fra" : String(mine.length);
      row.append(sample, n);
      if (mine.length) {
        const next = document.createElement("button");
        next.type = "button";
        next.className = "settings-link lp-next";
        next.textContent = "Næste";
        next.title = "Gå til næste sted i teksten";
        next.addEventListener("click", () => this.jump(mine));
        row.append(next);
      }
      return row;
    });
    if (lix) out.push(hint(`LIX ${Math.round(lix.lix)}: ${lix.label}.`));
    // Passiv og navneordsstil er et mål for hele teksten, ikke fund i teksten (fase 1, 13/10).
    const d = currentDensity();
    if (d && d.sentences >= 5) {
      const pct = (n: number) => Math.round((n / d.sentences) * 100);
      const p = hint(`Passiv i ${pct(d.passive)} % af sætningerne, navneordsstil i ${pct(d.nominal)} %.`);
      p.title = "Et passivt udsagn er sjældent forkert, men mange gør teksten tung. Spørg, hvem der gør noget. Navneordsstil er sætninger med mindst tre tunge navneord på -ning, -else, -tion eller -hed. Kan nogle af dem blive udsagnsord?";
      out.push(p);
    }
    if (!flags.length && !lix) out.push(hint("Stiltjekket læser teksten …"));
    return out;
  }

  // --- præcise ord (ADR-0073) ------------------------------------------------------------------
  // Brede ord som »glad«, »lave« og »ting«. Ét fund ad gangen, som stavningen: ordet, et spørgsmål,
  // der skubber mod det præcise, og forslag i samme bøjning. Intet rettes uden et klik.

  private precise(): HTMLElement[] {
    const s = settings();
    const state = this.view.state;
    const list = preciseList(state);
    const out: HTMLElement[] = [];

    const row = document.createElement("div");
    row.className = "lp-legend";
    const sample = document.createElement("span");
    sample.className = "lp-sample gt-praecis";
    sample.textContent = "Brede ord";
    sample.title = "Almindelige ord, hvor et mere præcist ord eller en konkret beskrivelse ofte siger mere";
    const n = document.createElement("span");
    n.className = "lp-count";
    n.textContent = preciseReady() ? String(list.length) : "";
    row.append(sample, n);
    if (list.length) row.append(this.link("Næste", "Gå til næste brede ord", () => this.nextPrecise()));
    out.push(row);

    // Få: de ord, der oftest var værd at se på i målingen, og ord, der går igen i afsnittet. Flere: også
    // dem, der var det cirka hver anden gang. Alle: også de almindeligste ord (glad, god, gå, ting), der
    // sjældent var det i redigerede artikler, men kan være det i egne udkast og fortællinger.
    const levels = document.createElement("div");
    levels.className = "lp-praecis-levels";
    for (const [lvl, name, what] of [
      [1, "Få", "De ord, der oftest er værd at se på, og ord der går igen i samme afsnit"],
      [2, "Flere", "Også ord, der er værd at se på cirka hver anden gang"],
      [3, "Alle", "Også de almindeligste ord som glad, god, gå og ting. Mange markeringer"],
    ] as const) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "lp-chip";
      b.textContent = name;
      b.title = what;
      b.setAttribute("aria-pressed", String((s.preciseLevel ?? 1) === lvl));
      b.addEventListener("click", () => this.set({ preciseLevel: lvl }));
      levels.append(b);
    }
    out.push(levels);

    const occ = preciseAt(state, state.selection.main.head);
    if (occ) out.push(this.preciseCard(occ, list));
    else if (!preciseReady()) out.push(hint("Læser teksten …"));
    else if (list.length) out.push(hint("Klik på et ord med grøn streg, eller tryk Næste."));
    else out.push(hint("Ingen brede ord fra listen i teksten."));

    const ignored = s.preciseIgnore ?? [];
    if (ignored.length) {
      const p = hint(`Fint hos dig: ${ignored.join(", ")}. `);
      p.append(this.link("Vis dem igen", "Markér også disse ord igen", () => this.set({ preciseIgnore: [] })));
      out.push(p);
    }
    return out;
  }

  private preciseCard(occ: Occurrence, list: Occurrence[]): HTMLElement {
    const sug = preciseSuggestions(this.view.state, occ);
    const box = document.createElement("div");
    box.className = "lp-spell";
    const word = document.createElement("p");
    word.className = "lp-praecis-word";
    word.textContent = sug?.word ?? this.view.state.sliceDoc(occ.from, occ.to);
    if (occ.inParagraph >= 2) {
      const c = document.createElement("span");
      c.className = "lp-count";
      c.textContent = `${occ.inParagraph} gange i afsnittet`;
      word.append(c);
    }
    box.append(word);
    if (sug) {
      const q = document.createElement("p");
      q.className = "lp-praecis-q";
      q.textContent = sug.q;
      box.append(q);
      const group = (label: string, words: { text: string; inflected: boolean }[]) => {
        if (!words.length) return;
        const l = document.createElement("p");
        l.className = "lp-praecis-sense";
        l.textContent = label;
        const chips = document.createElement("div");
        chips.className = "lp-spell-options";
        for (const w of words) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = w.inflected ? "lp-chip" : "lp-chip lp-chip-base";
          b.textContent = w.text;
          b.title = w.inflected ? `Skriv »${w.text}«` : `Skriv »${w.text}« i grundform, og ret selv bøjningen`;
          b.addEventListener("click", () => {
            // Står ordet der ikke længere, tegnes kortet om i stedet.
            if (applyPrecise(this.view, occ, w.text)) this.nextPrecise();
            else this.refresh();
          });
          chips.append(b);
        }
        box.append(l, chips);
      };
      group("I ét ord", sug.stronger);
      for (const sense of sug.senses) group(sense.label, sense.words);
    }
    const tools = document.createElement("div");
    tools.className = "lp-spell-tools";
    tools.append(
      this.link("Næste", "Gå til næste brede ord", () => this.nextPrecise()),
      this.link("Spring over", "Lad ordet stå her", () => {
        skipPrecise(this.view, occ);
        this.nextPrecise(occ.to);
      }),
      this.link("Fint hos mig", `Markér ikke »${preciseHead(occ)}« igen`, () => {
        const head = preciseHead(occ);
        this.set({ preciseIgnore: [...new Set([...(settings().preciseIgnore ?? []), head])] });
        this.view.focus();
      }),
    );
    box.append(tools);
    if (list.length > 1) {
      const left = list.filter((o) => o.from > occ.from).length;
      box.append(hint(left ? `${left} brede ord længere nede.` : "Det sidste brede ord. Næste starter forfra."));
    }
    return box;
  }

  private nextPrecise(after = this.view.state.selection.main.head): void {
    jumpPrecise(this.view, after);
    this.view.focus();
  }

  private link(label: string, title: string, run: () => void): HTMLButtonElement {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "rp-link";
    b.textContent = label;
    b.title = title;
    b.addEventListener("click", run);
    return b;
  }

  /** Næste fund efter markøren, ellers det første. */
  private jump(flags: Flag[]): void {
    const at = this.view.state.selection.main.to;
    const f = flags.find((x) => x.from >= at) ?? flags[0];
    this.view.dispatch({ selection: { anchor: f.from, head: f.to }, scrollIntoView: true });
    this.view.focus();
  }
}

/**
 * Teksten til stavekontrollen: markdown-tegn blanket ud (mask), og listemarkører som »ii.« og »b)«
 * også, så romertal og bogstaver ikke bliver til stavefejl (set 5/10: »ii« blev rettet til »ia«).
 * Længden bevares, så positionerne passer på teksten.
 */
export function spellText(doc: string): string {
  return mask(doc)
    .split("\n")
    .map((line) => {
      const it = parseItem(line, "a") ?? parseItem(line);
      return it ? " ".repeat(it.markerEnd) + line.slice(it.markerEnd) : line;
    })
    .join("\n");
}

function hint(text: string): HTMLElement {
  const p = document.createElement("p");
  p.className = "lp-hint";
  p.textContent = text;
  return p;
}

function formatRatio(r: number): string {
  return r.toFixed(1).replace(".", ",");
}
