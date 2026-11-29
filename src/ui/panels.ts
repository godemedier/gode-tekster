// Sidepanelerne (2/10, runde 5): skjult som standard, glider frem, når musen når kanten,
// og væk igen 350 ms efter, den forlader dem. Knappenålen eller Ctrl+W/Ctrl+E fastgør. Om et
// panel er fastgjort, huskes i localStorage (et valg pr. maskine, ikke data). I Ro på (F11) er et
// fastgjort panel løst: skjult fra start, men det kan hentes frem som de løse (6/10).
// Kanten svarer først, når musen bliver der et øjeblik, og aldrig når musen kommer ind udefra
// (23/11): med to vinduer side om side gled panelet frem, hver gang musen gik over til naboen.
// Rullebjælken ligger yderst til højre, lige uden for zonen (29/11). Panelet dækkede den, når man
// ledte efter den eller kom tilbage fra den. Nu svarer højre kant først, når musen står stille i
// zonen, aldrig mens en knap er trykket ned, og ikke lige efter en rulning.

import { tr } from "../i18n.ts";

export type Side = "left" | "right";

const LEAVE_MS = 350;
/** Så længe skal musen blive i kanten, før panelet kommer. Et strøg forbi tager under 100 ms. */
const DWELL_MS = 180;
/** Så længe efter en rulning svarer kanten ikke: musen glider ofte ind i zonen fra rullebjælken. */
const AFTER_SCROLL_MS = 600;

let lastScroll = 0;
document.addEventListener(
  "scroll",
  (e) => {
    // Rulning inde i et panel tæller ikke. Der står musen jo allerede.
    if (!(e.target instanceof Element && e.target.closest(".panel"))) lastScroll = performance.now();
  },
  { capture: true, passive: true },
);

function stored(side: Side): boolean {
  try {
    return localStorage.getItem(`gt-pin-${side}`) === "1";
  } catch {
    return false;
  }
}

function store(side: Side, pinned: boolean): void {
  try {
    localStorage.setItem(`gt-pin-${side}`, pinned ? "1" : "0");
  } catch {
    // Lagringen kan være spærret. Valget gælder så kun denne kørsel.
  }
}

export class Panel {
  private side: Side;
  private panel: HTMLElement;
  private timer: number | undefined;
  private dwell: number | undefined;
  private pinButtons: HTMLButtonElement[] = [];
  private shown: (() => void)[] = [];

  constructor(side: Side, panel: HTMLElement, zone: HTMLElement) {
    this.side = side;
    this.panel = panel;
    const leave = () => this.scheduleClose();
    zone.addEventListener("mouseenter", (e) => {
      // relatedTarget er null, når musen kommer ind i vinduet udefra, fx fra vinduet ved siden af.
      // Så går den bare forbi. Vil man have panelet, går man et skridt ind og tilbage til kanten.
      // En trykket knap er et træk (rullebjælken, en markering), ikke et ønske om panelet.
      if (e.relatedTarget === null || e.buttons !== 0) return;
      this.startDwell();
    });
    zone.addEventListener("mousemove", (e) => {
      if (this.dwell === undefined) return;
      if (e.buttons !== 0) return this.stopDwell();
      // Højre: musen er på vej ud til rullebjælken eller tilbage fra den. Uret starter forfra, til den
      // står stille. Et par pixels rystelse tæller ikke.
      if (side === "right" && Math.abs(e.movementX) + Math.abs(e.movementY) > 2) this.startDwell();
    });
    zone.addEventListener("mouseleave", () => {
      this.stopDwell();
      leave();
    });
    // Zonen ligger over teksten, så hjulet ruller ikke teksten under den. Det sendes videre.
    zone.addEventListener(
      "wheel",
      (e) => document.querySelector("#editor .cm-scroller")?.scrollBy({ top: e.deltaY, left: e.deltaX }),
      { passive: true },
    );
    panel.addEventListener("mouseenter", () => this.open());
    panel.addEventListener("mouseleave", leave);
    this.setPinned(stored(side));
  }

  private startDwell(): void {
    window.clearTimeout(this.dwell);
    this.dwell = window.setTimeout(() => this.dwellDone(), this.visible ? 0 : DWELL_MS);
  }

  private stopDwell(): void {
    window.clearTimeout(this.dwell);
    this.dwell = undefined;
  }

  private dwellDone(): void {
    this.dwell = undefined;
    const since = performance.now() - lastScroll;
    if (!this.visible && since < AFTER_SCROLL_MS) {
      this.dwell = window.setTimeout(() => this.dwellDone(), AFTER_SCROLL_MS - since);
      return;
    }
    this.open();
  }

  get pinned(): boolean {
    return document.body.classList.contains(`${this.side}-pinned`);
  }

  /** Fastgjort og vist som fastgjort. I Ro på er intet panel det. */
  get docked(): boolean {
    return this.pinned && !document.body.classList.contains("ro");
  }

  open(): void {
    window.clearTimeout(this.timer);
    const was = this.visible;
    document.body.classList.add(`${this.side}-open`);
    this.syncInert();
    if (!was) this.shown.forEach((f) => f());
  }

  get visible(): boolean {
    const b = document.body.classList;
    return b.contains(`${this.side}-open`) || this.docked;
  }

  /** Kaldes, når panelet kommer frem (indhold, der ikke tegnes, mens det er skjult). */
  onShow(f: () => void): void {
    this.shown.push(f);
  }

  /** Ctrl+W og Ctrl+E i Ro på: frem eller væk, uden at røre fastgørelsen. */
  toggleOpen(): void {
    if (document.body.classList.contains(`${this.side}-open`)) this.close();
    else this.open();
  }

  /** Luk med det samme (Esc i dispositionen). Et fastgjort panel bliver stående. */
  close(): void {
    window.clearTimeout(this.timer);
    document.body.classList.remove(`${this.side}-open`);
    this.syncInert();
  }

  /** Et panel, der hverken er åbent eller fastgjort, kan ikke ses og må ikke kunne få fokus. */
  private syncInert(): void {
    this.panel.inert = !this.visible;
  }

  scheduleClose(): void {
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      // Et åbent menupunkt, åbne indstillinger eller et felt, der skrives i, holder panelet fremme.
      const typing = this.panel.contains(document.activeElement) && document.activeElement?.matches("input, textarea");
      const settingsOpen = this.side === "left" && document.body.classList.contains("settings-open");
      if (document.querySelector(".menu") || typing || settingsOpen || this.panel.matches(":hover")) return this.scheduleClose();
      document.body.classList.remove(`${this.side}-open`);
      this.syncInert();
    }, LEAVE_MS);
  }

  setPinned(pinned: boolean): void {
    const was = this.visible;
    document.body.classList.toggle(`${this.side}-pinned`, pinned);
    if (!pinned) document.body.classList.remove(`${this.side}-open`);
    for (const b of this.pinButtons) {
      b.setAttribute("aria-pressed", String(pinned));
      b.title = pinned ? tr("Frigør", "Unpin") : tr("Fastgør", "Pin");
    }
    store(this.side, pinned);
    this.syncInert();
    if (!was && this.visible) this.shown.forEach((f) => f());
  }

  /** Kun til skærmbilleder i testtilstand: vis panelet fastgjort uden at gemme det. */
  showForTest(): void {
    document.body.classList.add(`${this.side}-pinned`);
    this.syncInert();
  }

  togglePin(): void {
    this.setPinned(!this.pinned);
  }

  /** Knappenålen nederst i panelet. */
  registerPin(button: HTMLButtonElement): void {
    button.classList.add("pin");
    this.pinButtons.push(button);
    this.setPinned(this.pinned);
  }
}
