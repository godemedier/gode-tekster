// Scrollbarer ses kun, mens der rulles (5/10): ellers er de usynlige, så intet forstyrrer
// teksten. Et rulle-område får klassen `is-scrolling` ved hver rulning og mister den lidt efter,
// og styles.css tegner kun tommelen i den tilstand. Pladsen til scrollbaren bliver, så teksten ikke
// hopper, når den kommer og går.

const VISIBLE_MS = 900;
const timers = new WeakMap<Element, number>();

export function installScrollbars(): void {
  document.addEventListener(
    "scroll",
    (e) => {
      const el = e.target instanceof Element ? e.target : document.scrollingElement;
      if (!el) return;
      el.classList.add("is-scrolling");
      window.clearTimeout(timers.get(el));
      timers.set(
        el,
        window.setTimeout(() => el.classList.remove("is-scrolling"), VISIBLE_MS),
      );
    },
    { capture: true, passive: true },
  );

  // Skrivefladens bjælke ses også, når musen nærmer sig højre kant (29/11). Ellers ledte man efter en
  // usynlig bjælke, og imens nåede højre panel at glide frem over den.
  document.addEventListener(
    "mousemove",
    (e) => {
      const scroller = document.querySelector("#editor .cm-scroller");
      if (!scroller) return;
      const r = scroller.getBoundingClientRect();
      const near = e.clientX >= r.right - NEAR_PX && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
      if (near !== scroller.classList.contains("scroll-near")) scroller.classList.toggle("scroll-near", near);
    },
    { passive: true },
  );
}

/** Så tæt på højre kant skal musen være, før bjælken vises. Kantzonen (styles.css) er 14 + 56 px. */
const NEAR_PX = 72;
