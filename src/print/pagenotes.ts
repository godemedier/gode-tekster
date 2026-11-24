// Fodnoter nederst på hver side (24/11). Chromium kan ikke selv sætte en note nederst på siden
// (`float: footnote` findes ikke), så noterne sættes ind i strømmen her. Forhåndsvisningen viser
// siderne som spalter med samme brud som print (preview.ts paginate). For hver side måles, hvilke
// henvisninger der står på den. Sidens noter sættes i en blok lige efter sidens sidste linje, et afsnit
// deles om nødvendigt, og blokken polstres ned til sidens bund og slutter med et sideskift. Print og
// PDF bruger samme DOM, så de får noterne samme sted. Uden plads til en note under sin henvisning
// flyttes linjen med henvisningen til næste side.

/** Målene på skærmen (ganget med `zoom`): en sides tekst og afstanden fra én side til den næste. */
export type Pages = { column: number; pitch: number; zoom: number; flow: HTMLElement; host: HTMLElement };

/** Luft ved bunden i CSS-px, så en lille forskel mellem skærm og print ikke skubber noterne en side frem. */
const SLACK = 4;

const LEAF = "p, li, dt, dd, h1, h2, h3, h4, h5, h6, figure, .pv-wide, pre, hr, .pv-pagebreak, .pv-head";
/** Blokke, der ikke deles: noterne sættes før dem. */
const ATOMIC = "h1, h2, h3, h4, h5, h6, figure, .pv-wide, pre, hr, .pv-pagebreak, .pv-head";

type Ref = { a: HTMLElement; li: HTMLElement; n: string };
type Pos = { node: Text; off: number; ch: string };

/** Fjern noterne fra sidste gang, så teksten står som efter `articleHtml`. */
export function clearPageNotes(article: HTMLElement): void {
  article.querySelectorAll(".pv-pagenotes").forEach((b) => b.remove());
  // Delte afsnit og fremhævelser lægges sammen igen, ydre før indre.
  for (const el of article.querySelectorAll<HTMLElement>("[data-pv-split]")) {
    const prev = el.previousSibling;
    if (prev instanceof HTMLElement && prev.tagName === el.tagName) {
      prev.append(...el.childNodes);
      el.remove();
    }
  }
  article.querySelectorAll(".pv-cut").forEach((el) => el.classList.remove("pv-cut"));
  article.normalize();
  const section = article.querySelector<HTMLElement>(":scope > .footnotes");
  if (section) section.hidden = false;
  section?.querySelectorAll<HTMLElement>("li.footnote-item").forEach((li) => (li.hidden = false));
}

export function placePageNotes(article: HTMLElement, pg: Pages): void {
  const section = article.querySelector<HTMLElement>(":scope > .footnotes");
  if (!section) return;
  const refs = firstRefs(article, section);
  if (!refs.length) return;
  section.hidden = true;
  const measure = article.cloneNode(false) as HTMLElement;
  measure.removeAttribute("id");
  measure.classList.add("pv-measure");
  measure.setAttribute("aria-hidden", "true");
  pg.host.append(measure);
  const y0 = () => pg.flow.getBoundingClientRect().top;
  const heightOf = (from: number, to: number) => {
    measure.replaceChildren(noteBlock(refs.slice(from, to)));
    return (measure.firstElementChild as HTMLElement).getBoundingClientRect().height;
  };
  const slack = SLACK * pg.zoom;
  try {
    let next = 0;
    for (let page = 0; next < refs.length && page < 5000; page++) {
      const top = y0();
      const pageTop = page * pg.pitch;
      const bottom = pageTop + pg.column;
      if (pageTop > pg.flow.getBoundingClientRect().height) break;
      // Henvisningerne på denne side, i rækkefølge.
      let last = next;
      const lines: { center: number; lh: number }[] = [];
      while (last < refs.length) {
        const line = refLine(refs[last].a, top, pg.zoom);
        if (line.center >= bottom) break;
        lines.push(line);
        last++;
      }
      if (last === next) continue;
      let accepted = 0;
      let h = 0;
      let cut = -1;
      for (let k = 0; k < lines.length; k++) {
        const h2 = heightOf(next, next + k + 1);
        const { center, lh } = lines[k];
        const fits = center + lh / 2 <= bottom - h2 - slack;
        // En note, der ikke kan stå under sin henvisning, selv når den står øverst på siden, kommer
        // med alligevel (og fortsætter på næste side). Ellers flyttes linjen til næste side.
        const firstLine = center - lh / 2 - pageTop < lh * 1.5;
        if (fits || (accepted === 0 && firstLine)) {
          accepted++;
          h = h2;
        } else {
          cut = Math.min(bottom - h - slack, center - lh / 2 + 1);
          break;
        }
      }
      if (cut < 0) cut = bottom - h - slack;
      const block = noteBlock(refs.slice(next, next + accepted));
      if (accepted && h > bottom - pageTop - slack) block.classList.add("pv-over");
      const where = insertAt(article, section, block, cut, top, pageTop, bottom, pg.zoom);
      // En lang tabel fra en tidligere side kan ikke deles her: noterne kommer på næste side.
      if (where === "skip") continue;
      if (where === "end") block.classList.add("pv-last");
      align(article, block, pg.zoom);
      // Ned til sidens bund. Blokken har højden `h` uden polstring.
      const r = block.getBoundingClientRect();
      const pad = bottom - slack - (r.bottom - top);
      if (r.top - top < bottom && pad > 0) block.style.paddingTop = `${pad / pg.zoom}px`;
      next += accepted;
    }
  } finally {
    measure.remove();
  }
  // Noter uden en henvisning, der kunne findes, bliver stående sidst.
  const placed = new Set(refs.map((r) => r.li));
  if ([...section.querySelectorAll("li.footnote-item")].some((li) => !placed.has(li as HTMLElement))) {
    section.hidden = false;
    placed.forEach((li) => (li.hidden = true));
  }
}

/** Den første henvisning til hver note, i tekstens rækkefølge. */
function firstRefs(article: HTMLElement, section: HTMLElement): Ref[] {
  const seen = new Set<string>();
  const out: Ref[] = [];
  for (const a of article.querySelectorAll<HTMLAnchorElement>("sup.footnote-ref > a[href^='#fn']")) {
    if (section.contains(a)) continue;
    const id = a.getAttribute("href")!.slice(1);
    if (seen.has(id)) continue;
    const li = section.querySelector<HTMLElement>(`li#${CSS.escape(id)}`);
    if (!li) continue;
    seen.add(id);
    out.push({ a, li, n: a.textContent ?? "" });
  }
  return out;
}

/** Sidens noter: en kort streg og noterne med deres tal. */
function noteBlock(refs: Ref[]): HTMLElement {
  const block = document.createElement("div");
  block.className = "pv-pagenotes";
  block.setAttribute("role", "note");
  // Uden noter er blokken kun et sideskift.
  if (!refs.length) {
    block.setAttribute("aria-hidden", "true");
    return block;
  }
  const ol = document.createElement("ol");
  for (const r of refs) {
    const li = document.createElement("li");
    li.value = Number(r.n) || 1;
    for (const c of r.li.childNodes) li.append(c.cloneNode(true));
    li.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    ol.append(li);
  }
  block.append(ol);
  return block;
}

/** Linjen, en henvisning står på: midten af tegnet før den (selve tallet er hævet) og linjehøjden. */
function refLine(a: HTMLElement, top: number, zoom: number): { center: number; lh: number } {
  const sup = a.closest("sup") ?? a;
  const leaf = sup.parentElement?.closest(LEAF) ?? sup.parentElement ?? sup;
  const lh = lineHeight(leaf, zoom);
  const pos = positions(leaf);
  const before = pos.filter((p) => !/\s/.test(p.ch) && sup.compareDocumentPosition(p.node) & Node.DOCUMENT_POSITION_PRECEDING);
  const after = pos.filter((p) => !/\s/.test(p.ch) && sup.compareDocumentPosition(p.node) & Node.DOCUMENT_POSITION_FOLLOWING);
  for (const p of [...before.reverse(), ...after]) {
    const c = center(p);
    if (c !== null) return { center: c - top, lh };
  }
  const r = sup.getBoundingClientRect();
  return { center: r.bottom - top, lh };
}

function lineHeight(el: Element, zoom: number): number {
  const cs = getComputedStyle(el);
  const lh = parseFloat(cs.lineHeight);
  return (Number.isFinite(lh) ? lh : parseFloat(cs.fontSize) * 1.4) * zoom;
}

/** Tegnene i en blok, uden fodnotetallene (de er hævet og ville forstyrre målingen). */
function positions(leaf: Element): Pos[] {
  const out: Pos[] = [];
  const walker = document.createTreeWalker(leaf, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest("sup.footnote-ref, .pv-pagenotes") ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  for (let n = walker.nextNode() as Text | null; n; n = walker.nextNode() as Text | null) {
    const s = n.data;
    for (let i = 0; i < s.length; i++) out.push({ node: n, off: i, ch: s[i] });
  }
  return out;
}

const range = document.createRange();
function center(p: Pos): number | null {
  range.setStart(p.node, p.off);
  range.setEnd(p.node, p.off + 1);
  const r = range.getBoundingClientRect();
  return r.height === 0 && r.width === 0 ? null : (r.top + r.bottom) / 2;
}

/** Blokkene, siden kan brydes imellem, i rækkefølge. */
function leaves(article: HTMLElement, section: HTMLElement): HTMLElement[] {
  return [...article.querySelectorAll<HTMLElement>(LEAF)].filter(
    (el) => !section.contains(el) && !el.closest(".pv-pagenotes") && !el.parentElement?.closest(ATOMIC) && (el.matches(ATOMIC) || !el.querySelector(LEAF)),
  );
}

/**
 * Sæt blokken ind efter det sidste, der står over `cut` på siden. Et afsnit, der går ud over, deles
 * ved en linje (aldrig midt i et ord). `end`, når blokken står sidst i teksten, `skip`, når siden
 * slutter i en tabel, der begyndte på en tidligere side.
 */
function insertAt(article: HTMLElement, section: HTMLElement, block: HTMLElement, cut: number, top: number, pageTop: number, bottom: number, zoom: number): "ok" | "end" | "skip" {
  for (const leaf of leaves(article, section)) {
    const r = leaf.getBoundingClientRect();
    const rTop = r.top - top;
    const rBottom = r.bottom - top;
    // Et sideskift (`+++`) på siden: noterne før det, ellers kom de øverst på næste side.
    if (leaf.matches(".pv-pagebreak") && rTop >= pageTop - 1 && rTop < bottom) {
      leaf.before(block);
      return "ok";
    }
    if (rBottom <= cut + 0.5) continue;
    if (leaf.matches(ATOMIC) && rTop < pageTop - 1) return "skip";
    if (rTop >= cut || leaf.matches(ATOMIC)) {
      // Afsnittet før mister sin luft under, ellers kom den oven i noterne og skubbede dem en side frem.
      leaf.before(block);
      block.previousElementSibling?.classList.add("pv-cut");
      return "ok";
    }
    split(leaf, block, cut, top, zoom);
    return "ok";
  }
  section.before(block);
  return "end";
}

function split(leaf: HTMLElement, block: HTMLElement, cut: number, top: number, zoom: number): void {
  const lh = lineHeight(leaf, zoom);
  const pos = positions(leaf);
  const solid = pos.map((_, i) => i).filter((i) => !/\s/.test(pos[i].ch));
  const below = (i: number) => {
    const c = center(pos[i]);
    return c !== null && c - top + lh / 2 > cut;
  };
  // Første tegn på en linje, der ikke kan stå over noterne (binær søgning, linjerne går nedad).
  let lo = 0;
  let hi = solid.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (below(solid[mid])) hi = mid;
    else lo = mid + 1;
  }
  if (lo === solid.length) {
    leaf.classList.add("pv-cut");
    leaf.after(block);
    return;
  }
  // Tilbage til linjens start og derfra til ordets start (orddeling må ikke ende midt i et ord).
  const c0 = center(pos[solid[lo]]) ?? 0;
  let k = lo;
  while (k > 0) {
    const c = center(pos[solid[k - 1]]);
    if (c === null || Math.abs(c - c0) >= lh / 2) break;
    k--;
  }
  let at = solid[k];
  while (at > 0 && !/[\s\-‐–—/]/.test(pos[at - 1].ch)) at--;
  if (at === 0 || !pos.slice(0, at).some((p) => !/\s/.test(p.ch))) {
    leaf.before(block);
    block.previousElementSibling?.classList.add("pv-cut");
    return;
  }
  // Del teksten og alle forældre op til og med afsnittet. Anden halvdel er en fortsættelse.
  const { node, off } = pos[at];
  let child: Node = node.splitText(off);
  let parent = child.parentNode as HTMLElement;
  while (true) {
    const clone = parent.cloneNode(false) as HTMLElement;
    clone.removeAttribute("id");
    clone.setAttribute("data-pv-split", "");
    for (let n: Node | null = child; n; ) {
      const nx: Node | null = n.nextSibling;
      clone.append(n);
      n = nx;
    }
    parent.after(clone);
    if (parent === leaf) {
      leaf.classList.add("pv-cut");
      leaf.after(block);
      return;
    }
    child = clone;
    parent = clone.parentNode as HTMLElement;
  }
}

/** Noterne står altid i tekstens fulde bredde, også når de er sat ind i en liste eller et citat. */
function align(article: HTMLElement, block: HTMLElement, zoom: number): void {
  const a = article.getBoundingClientRect();
  const pad = parseFloat(getComputedStyle(article).paddingLeft) || 0;
  const left = a.left + pad * zoom;
  const dx = block.getBoundingClientRect().left - left;
  if (Math.abs(dx) < 0.5) return;
  block.style.marginLeft = `${-dx / zoom}px`;
  block.style.width = `${(a.width - 2 * pad * zoom) / zoom}px`;
}
