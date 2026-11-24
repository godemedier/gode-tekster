// Print-laget (ADR-0011, -0017): markdown → HTML til Ctrl+P, PDF og forhåndsvisning, og de samme
// tokens til Word (word.ts). Fraklip er fjernet før rendering. Dæmpet tekst udelades, medmindre
// brugeren vælger den med. Fodnoter samles sidst som »Noter«. Skal de stå nederst på hver side,
// flytter forhåndsvisningen dem derned, når siderne er målt (pagenotes.ts).

import MarkdownItLib, { type MarkdownIt } from "markdown-it";
import footnote from "markdown-it-footnote";
import { fancyLists } from "./fancyListsMd.ts";

import { withoutParked } from "../editor/parked.ts";
import { headings } from "../editor/outline.ts";
import { outsideCode } from "../editor/textSyntax.ts";
import { resolveDimmed } from "../editor/inline.ts";
import { REFERENCE_MARK, resolveCitations, type CitationStyle } from "../editor/references.ts";
import { count, formatCount } from "../editor/count.ts";
import { danishDate, longDate } from "../editor/dates.ts";
import { replikDashes } from "../editor/notLists.ts";
import { tr, isEnglish } from "../i18n.ts";
import { defaultLayout, MARGINS, SLOTS, slotParts, slotsFor, type Margins, type PageLayout, type Part, type Slot, type Template } from "./layout.ts";

export { danishDate, MARGINS, type Template };
export type PrintOptions = {
  template: Template;
  includeDimmed: boolean;
  /** Kun Word: noter og forslag med (7/10). */
  wordMarkup?: boolean;
  /** Forfatter og dato i sidehovedet. Standard: til (9/10). */
  byline?: boolean;
  /** Anslag og ord i sidefoden på første side (det, en redaktion beder om). Standard: til. */
  counts?: boolean;
  /** Sidetal nederst fra side 2. Standard: til. */
  pageNumbers?: boolean;
  /** Billeder med. Fra: kun teksten (9/10). Standard: til. */
  images?: boolean;
  /** Tekstens egen overskrift øverst (side-designeren). Standard: til. */
  title?: boolean;
  /** Henvisningerne som (Forfatter, år) eller som fodnoter (21/10). Standard: forfatter-år. */
  citations?: CitationStyle;
  /** Fodnoterne nederst på hver side eller samlet sidst i teksten (24/11). Standard: på siden. */
  notes?: NotePlacement;
};

/** Hvor fodnoterne står: `side` nederst på siden, hvor henvisningen er, `slut` samlet sidst. */
export type NotePlacement = "side" | "slut";

const NBSP = " ";

/**
 * Hvor langt tabeller og billeder må gå ud i margenen, i cm (9/10). Chromium klipper alt til venstre
 * for sidens indholdsområde, så siden får en smallere margen, og artiklen polstres med det samme.
 */
export const UDFALD = 2;

/** Rækker (med overskriftsrækken), før en tabel må deles over to sider: ca. 40 % af en side. */
const LONG_TABLE = 16;

/**
 * Sidens egne margener: skabelonens (eller side-designerens), minus udfaldet i siderne (`@page`,
 * Ctrl+R og PDF-kaldet i Rust).
 */
export function pageMargins(t: Template, layout?: PageLayout): Margins {
  const m = layout?.margins ?? MARGINS[t];
  return { ...m, left: m.left - UDFALD, right: m.right - UDFALD };
}

/**
 * Afstand i en tekst med indrykning (3/10): to eller flere tomme linjer mellem afsnit betyder
 * »luft her«. Markdown slår dem sammen til ét afsnitsskift, så de bliver til et afsnit med kun dette
 * usynlige tegn, som print (render.ts) og Word (word.ts) kender.
 */
export const SPACE_MARK = "\u2063";

/**
 * Sideskift (26/10): `+++` på en linje for sig, som i iA Writer. Bliver et afsnit med kun dette
 * usynlige tegn, som print (render.ts) og Word (word.ts) kender. Et sideskift først eller sidst i
 * teksten ville give en tom side og tages væk.
 */
export const PAGE_MARK = "⁤";
const PAGE_LINE = /(^|\n)[ \t]*\+\+\+[ \t]*(?=\n|$)/g;
const PAGE_EDGE = /^\s*(?:⁤\s*)+|(?:\s*⁤)+\s*$/g;

/** Teksten, som den skal trykkes: uden fraklip, (som standard) uden dæmpet tekst og med henvisningerne sat. */
export function prepare(markdown: string, includeDimmed: boolean, citations: CitationStyle = "forfatter-aar"): string {
  let md = withoutParked(markdown);
  md = resolveDimmed(md, includeDimmed);
  md = outsideCode(md, (part) =>
    typography(part)
      .replace(/\n(?:[ \t]*\n){2,}(?=\S)/g, `\n\n${SPACE_MARK}\n\n`)
      .replace(PAGE_LINE, `$1\n${PAGE_MARK}\n`)
      .replace(/\n{3,}/g, "\n\n"),
  )
    .replace(PAGE_EDGE, "")
    .trimEnd();
  // Henvisninger og litteraturliste (ADR-0049). Kilderne står i hele filen, ikke i det, der trykkes.
  return resolveCitations(markdown, md, isEnglish() ? "en" : "da", citations).trimEnd();
}

/** Hårde mellemrum og tankestreg, som en sætter ville gøre (ADR-0012). Intervaller røres ikke. */
export function typography(text: string): string {
  const out = replikDashes(text)
    // Opgavelister: markdown-it kender dem ikke, så boksene sættes som tegn.
    .replace(/^(\s*[-*+]\s+)\[ \]\s/gm, "$1☐ ")
    .replace(/^(\s*[-*+]\s+)\[[xX]\]\s/gm, "$1☒ ")
    .replace(/(\S) - (\S)/g, "$1 – $2")
    .replace(/(\S) –/g, `$1${NBSP}–`)
    .replace(/(\d) (%|km|kg|cm|mm|m²)/g, `$1${NBSP}$2`);
  // Danske forkortelser og datoer får hårde mellemrum, kun på dansk.
  return isEnglish() ? out : danish(out);
}

function danish(text: string): string {
  return text
    .replace(/(\d) (kr\.|mio\.|mia\.|pct\.)/g, `$1${NBSP}$2`)
    .replace(/\b(kl\.|nr\.|s\.|ca\.) (\d)/g, `$1${NBSP}$2`)
    .replace(/(\d{1,2}\\?\.) (januar|februar|marts|april|maj|juni|juli|august|september|oktober|november|december)\b/g, `$1${NBSP}$2`);
}

/** Slår et billedes sti op til en URL, fladen kan vise. Uden en (tests, Word) bliver billedet en plads. */
export type ImageUrl = (src: string) => string | null;

/** Et linjeskift skrevet som HTML: `<br>`, `<br/>` og `<BR />`, som tabellerne læser det. */
export const BR = /^<br\s*\/?>$/i;

export function markdownIt(imageUrl?: ImageUrl, withImages = true): MarkdownIt {
  const md = new MarkdownItLib({ html: true, linkify: false, typographer: false });
  md.use(footnote);
  md.use(fancyLists);
  // Kun <u> og </u> må stå som HTML i teksten. Alt andet vises som tekst (ingen scripts, ingen
  // billeder udefra, ingen styles i print-DOM'en).
  // <br> er et linjeskift i en tabelcelle (tables.ts skriver det, 15/10). Før 26/10 stod det som
  // tegnene »<br>« på papiret, i PDF og i Word.
  const allowed = /^<\/?u>$/i;
  md.renderer.rules.html_inline = (tokens, idx) =>
    /^<!--[\s\S]*-->\s*$/.test(tokens[idx].content)
      ? ""
      : BR.test(tokens[idx].content)
        ? "<br>"
        : allowed.test(tokens[idx].content)
          ? tokens[idx].content.toLowerCase()
          : md.utils.escapeHtml(tokens[idx].content);
  md.renderer.rules.html_block = (tokens, idx) => (/^<!--[\s\S]*-->\s*$/.test(tokens[idx].content) ? "" : `<p>${md.utils.escapeHtml(tokens[idx].content)}</p>`);
  // Fodnotetal uden klammer, som i en bog: ¹ ikke [1].
  md.renderer.rules.footnote_caption = (tokens, idx) => String(Number((tokens[idx].meta as { id: number }).id) + 1);
  // Lokale billeder via asset-protokollen (editor/images.ts), med alt-teksten som billedtekst. Uden
  // en vej til billedet en tydelig plads frem for et brudt billede. »Kun tekst« udelader dem (9/10).
  md.renderer.rules.image = (tokens, idx) => {
    if (!withImages) return "";
    const t = tokens[idx];
    const alt = md.utils.escapeHtml(t.content);
    const url = imageUrl?.(String(t.attrGet("src") ?? ""));
    if (!url) return `<span class="img-missing">[${tr("Billede", "Image")}${alt ? `: ${alt}` : ""}]</span>`;
    return `<span class="pv-fig"><img src="${md.utils.escapeHtml(url)}" alt="${alt}">${alt ? `<em class="pv-cap">${alt}</em>` : ""}</span>`;
  };
  // Tabeller og billeder må gå ud i margenen (9/10), så kolonnerne får plads.
  // En kort tabel holdes samlet på én side. En lang må deles mellem rækkerne (29/10: med `break-inside:
  // avoid` på alle tabeller sprang en lang tabel til næste side og efterlod en halvtom side).
  md.renderer.rules.table_open = (tokens, idx) => {
    let rows = 0;
    for (let i = idx + 1; i < tokens.length && tokens[i].type !== "table_close"; i++) if (tokens[i].type === "tr_open") rows++;
    return `<div class="pv-wide${rows > LONG_TABLE ? " pv-long" : ""}"><table>\n`;
  };
  md.renderer.rules.table_close = () => "</table></div>\n";
  // Tilbagelinket ↩︎ giver ingen mening på papir.
  md.renderer.rules.footnote_anchor = () => "";
  md.renderer.rules.footnote_block_open = () => `<section class="footnotes"><h2 class="notes-title">${tr("Noter", "Notes")}</h2><ol class="footnotes-list">\n`;
  // Links må kun pege ud på nettet eller ind i dokumentet. Relative stier (billeder i `medier/`) er
  // tilladt: markdown-it bruger samme tjek for billeder, og før 9/10 kom ingen billeder med.
  const validate = md.validateLink.bind(md);
  md.validateLink = (url) => validate(url) && (/^(https?:|mailto:|#)/i.test(url) || !/^[a-z][a-z0-9+.-]*:/i.test(url));
  return md;
}

export type Meta = {
  title: string;
  author: string;
  date: string;
  countLine: string;
  words: string;
  startsWithTitle: boolean;
  /** Titlen er tekstens første overskrift, ikke filnavnet (9/10: navnet på en PDF eller Word-fil). */
  fromHeading: boolean;
};

export function metaFor(markdown: string, fileName: string, author: string, now = new Date()): Meta {
  const visible = withoutParked(markdown);
  const h1 = headings(visible).find((h) => h.level === 1);
  const first = visible.trimStart();
  const c = count(markdown);
  const f = formatCount(c);
  return {
    title: h1 ? h1.text.replace(/[*_`]/g, "") : fileName.replace(/\.(md|markdown|txt)$/i, ""),
    author,
    date: longDate(now),
    countLine: tr(`${f.long[1]} inkl. mellemrum (${f.long[2]}) · ${f.long[0]}`, `${f.long[1]} incl. spaces (${f.long[2]}) · ${f.long[0]}`),
    words: f.long[0],
    startsWithTitle: /^#\s/.test(first),
    fromHeading: h1 !== undefined,
  };
}

export function surname(name: string): string {
  return name.trim().split(/\s+/).pop() ?? name;
}

function cssString(s: string): string {
  return `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, " ")}"`;
}

/** En plads som CSS-`content`: strenge og `counter(page)`. */
function cssContent(parts: Part[]): string {
  return parts.map((p) => (typeof p === "string" ? cssString(p) : "counter(page)")).join(" ");
}

/**
 * `@page` kan ikke afgrænses med en klasse, så reglerne skrives for den valgte opsætning (9/10):
 * standard er forfatter og dato i en lille grotesk øverst på hver side, anslag og ord nederst på
 * første side, sidetal nederst fra side 2. Side-designeren flytter dem rundt (layout.ts), og alt kan
 * vælges fra under »Indhold«. `:first` skriver kun de pladser, der er anderledes end på de andre sider.
 */
export function pageCss(t: Template, meta: Meta, opts: Partial<PrintOptions> = {}, layout: PageLayout = defaultLayout(t)): string {
  const m = pageMargins(t, layout);
  const margin = `${m.top}cm ${m.right}cm ${m.bottom}cm ${m.left}cm`;
  const small = `font: 7.5pt "Schibsted Grotesk", sans-serif; color: #8a8f94; font-variant-numeric: tabular-nums;`;
  // Siden har en smallere margen end teksten (UDFALD): venstre og højre plads flugter med teksten.
  const pad = (slot: Slot) => (slot.endsWith("-left") ? ` padding-left: ${UDFALD}cm;` : slot.endsWith("-right") ? ` padding-right: ${UDFALD}cm;` : "");
  const box = (slot: Slot, parts: Part[]) => `@${slot} { content: ${parts.length ? cssContent(parts) : "none"}; ${small}${pad(slot)} }`;
  const rest = Object.fromEntries(SLOTS.map((s) => [s, slotParts(slotsFor(layout, false)[s], meta, opts)])) as Record<Slot, Part[]>;
  const general = SLOTS.filter((s) => rest[s].length).map((s) => box(s, rest[s]));
  let css = `@page { size: A4; margin: ${margin}; ${general.join(" ")} }`;
  if (layout.firstDifferent) {
    const first = SLOTS.map((s) => [s, slotParts(layout.first[s], meta, opts)] as const)
      .filter(([s, parts]) => JSON.stringify(parts) !== JSON.stringify(rest[s]))
      .map(([s, parts]) => box(s, parts));
    if (first.length) css += `\n@page :first { ${first.join(" ")} }`;
  }
  return css;
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Brødteksten til print og Word: forberedt, og uden titlen, som skabelonen sætter selv. */
export function bodyFor(markdown: string, includeDimmed: boolean, meta: Meta, citations?: CitationStyle): string {
  const body = prepare(markdown, includeDimmed, citations);
  return meta.startsWithTitle ? body.replace(/^\s*#\s+.+\n?/, "") : body;
}

/** Hele artiklen som HTML (uden `@page`). Titlen er tekstens egen første overskrift, ikke filnavnet. */
export function articleHtml(markdown: string, opts: PrintOptions, meta: Meta, imageUrl?: ImageUrl): string {
  const html = markdownIt(imageUrl, opts.images !== false)
    .render(bodyFor(markdown, opts.includeDimmed, meta, opts.citations))
    .replaceAll(`<p>${SPACE_MARK}</p>`, '<p class="luft" aria-hidden="true"></p>')
    .replaceAll(`<p>${PAGE_MARK}</p>`, '<div class="pv-pagebreak" aria-hidden="true"></div>')
    .replaceAll(`<p>${REFERENCE_MARK}`, '<p class="pv-ref">')
    // Et afsnit med kun et billede bliver en figur, der må gå ud i margenen.
    .replace(/<p><span class="pv-fig">([\s\S]*?)<\/span><\/p>/g, '<figure class="pv-wide pv-fig">$1</figure>')
    // Et afsnit, der kun var et billede, står tomt, når billederne er fravalgt.
    .replace(/<p>\s*<\/p>\n?/g, "");
  if (!meta.startsWithTitle || opts.title === false) return html;
  return `<header class="pv-head"><h1 class="pv-title">${esc(meta.title)}</h1></header>${html}`;
}
