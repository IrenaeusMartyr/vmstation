// A place's name across the view, as a frontier ship comes to it (docs/2026-12-21-frontier.md)
export function showCard(host: HTMLElement, title: string, text: string, color: string, ms: number) {
  host.querySelector(".fr-card")?.remove();
  const el = document.createElement("div");
  el.className = "fr-card";
  el.style.setProperty("--c", color);
  el.style.animationDuration = `${ms}ms`;
  const h = document.createElement("b");
  h.textContent = title;
  const p = document.createElement("span");
  p.textContent = text;
  el.append(h, p);
  host.append(el);
  el.addEventListener("animationend", () => el.remove());
}
