// modules/tooltip: the hover box with a title and text, drawn in one of the original's themes
import { h } from "../ui/dom";

/** What a HUD element shows when hovered */
export interface TipContent {
  title: string;
  content: string;
  theme: string;
}

class Tooltip {
  private el: HTMLDivElement | null = null;

  /** tooltip.show(): a heading and a paragraph, or a single paragraph when there's only one */
  show(tip: TipContent, x: number, y: number): void {
    if (!tip.title && !tip.content) return;
    this.hide();
    const body = h("div", { class: "content" });
    if (tip.title && tip.content) body.append(h("h1", null, tip.title), h("p", { html: tip.content }));
    else if (tip.title) body.append(h("p", null, tip.title));
    else body.append(h("p", { html: tip.content }));
    const box = h("div", { class: `vm-tooltip ${tip.theme}` }, h("div", { class: "wrap" }, body)) as HTMLDivElement;
    document.body.append(box);
    // Beside the cursor, kept on the screen
    const r = box.getBoundingClientRect();
    box.style.left = `${Math.min(x + 12, window.innerWidth - r.width - 4)}px`;
    box.style.top = `${Math.max(4, Math.min(y + 12, window.innerHeight - r.height - 4))}px`;
    this.el = box;
  }

  /** tooltip.hide() */
  hide(): void {
    this.el?.remove();
    this.el = null;
  }
}

export const tooltip = new Tooltip();
