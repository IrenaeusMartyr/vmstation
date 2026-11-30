// paper + books. paper is markdown with a few extra tags:
//   {font=typewriter|cursive|serif|sans}...{/font}   {size=small|large|huge}...{/size}   {sign}
// stamps are positioned in % of the page so they land where you clicked
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { iconDataUrl } from "./icons";

const FONTS: Record<string, string> = { typewriter: "'Courier New', monospace", cursive: "'Brush Script MT', 'Segoe Script', cursive", serif: "Georgia, serif", sans: "Verdana, sans-serif" };
const SIZES: Record<string, string> = { small: "0.8em", large: "1.4em", huge: "2em" };

export function renderPaper(md: string, signName = ""): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  let t = esc(md);
  t = t.replace(/\{font=(\w+)\}([\s\S]*?)\{\/font\}/g, (_m, f, inner) => `<span style="font-family:${FONTS[f] ?? "inherit"}">${inner}</span>`);
  t = t.replace(/\{size=(\w+)\}([\s\S]*?)\{\/size\}/g, (_m, s, inner) => `<span style="font-size:${SIZES[s] ?? "1em"}">${inner}</span>`);
  t = t.replace(/\{sign:([^}]{1,40})\}/g, (_m, n) => `<span style="font-family:${FONTS.cursive}; font-size:1.3em">${n}</span>`);
  t = t.replace(/\{sign\}/g, `<span style="font-family:${FONTS.cursive}; font-size:1.3em">${esc(signName)}</span>`);
  t = t.replace(/^### (.*)$/gm, "<h4>$1</h4>").replace(/^## (.*)$/gm, "<h3>$1</h3>").replace(/^# (.*)$/gm, "<h2>$1</h2>");
  t = t.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*(?!\*)(.+?)\*/g, "$1<i>$2</i>").replace(/__(.+?)__/g, "<u>$1</u>");
  t = t.replace(/^\s*[-*] (.*)$/gm, "&bull; $1").replace(/^---$/gm, "<hr>");
  return t.replace(/\n/g, "<br>");
}

registerWindow("paper", (c) => {
  const d = c.data;
  const page = h("div", { style: "position:relative; background:#fdfbf0; color:#111; min-height:520px; padding:18px 22px; font-family:Verdana, sans-serif; font-size:13px; line-height:1.4; border-radius:2px; box-shadow: inset 0 0 20px rgba(0,0,0,.08); cursor:" + (d.stamp ? "crosshair" : "default") });
  const editing = !!c.state.editing && d.canWrite;
  if (editing) {
    const ta = h("textarea", { "data-key": "papertext", style: "width:100%; min-height:420px; font-family:'Courier New', monospace; font-size:12px; background:#fffef6; color:#111; border:1px solid #ccc" }) as HTMLTextAreaElement;
    ta.value = c.state.draft ?? d.info;
    ta.addEventListener("input", () => (c.state.draft = ta.value));
    const wrap = (a: string, b = a) => {
      const s = ta.selectionStart, e = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + a + ta.value.slice(s, e) + b + ta.value.slice(e);
      c.state.draft = ta.value;
      ta.focus();
    };
    const toolbar = h("div", { class: "row" },
      h("button", { onclick: () => wrap("**") }, h("b", null, "B")),
      h("button", { onclick: () => wrap("*") }, h("i", null, "I")),
      h("button", { onclick: () => wrap("__") }, h("u", null, "U")),
      h("button", { onclick: () => wrap("\n# ", "") }, "H1"),
      h("button", { onclick: () => wrap("\n## ", "") }, "H2"),
      h("select", { onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) wrap(`{font=${v}}`, "{/font}"); (e.target as HTMLSelectElement).value = ""; } }, h("option", { value: "" }, "font..."), ...Object.keys(FONTS).map((f) => h("option", { value: f }, f))),
      h("select", { onchange: (e: Event) => { const v = (e.target as HTMLSelectElement).value; if (v) wrap(`{size=${v}}`, "{/size}"); (e.target as HTMLSelectElement).value = ""; } }, h("option", { value: "" }, "size..."), ...Object.keys(SIZES).map((s) => h("option", { value: s }, s))),
      h("button", { onclick: () => wrap(`{sign:${d.signName}}`, "") }, "Sign"),
    );
    c.body.append(toolbar, ta, h("div", { class: "row" },
      h("button", { onclick: () => { c.act("save", { text: ta.value }); c.state.editing = false; c.state.draft = undefined; } }, "Save"),
      h("button", { onclick: () => { c.state.editing = false; c.state.draft = undefined; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, "Cancel"),
    ));
    return;
  }
  page.innerHTML = renderPaper(d.info) || "<i style='color:#999'>(blank)</i>";
  for (const s of d.stamps) {
    const img = h("img", { style: `position:absolute; left:${s.x}%; top:${s.y}%; transform: translate(-50%, -50%) rotate(${s.rot}deg); width:96px; height:96px; image-rendering:pixelated; opacity:.85; pointer-events:none` }) as HTMLImageElement;
    void iconDataUrl("icons/obj/bureaucracy", s.state).then((u) => { if (u) img.src = u; });
    page.append(img);
  }
  if (d.stamp) {
    page.addEventListener("click", (e) => {
      const r = page.getBoundingClientRect();
      c.act("stamp", { x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
    });
  }
  c.body.append(
    h("div", { class: "row" },
      d.canWrite ? h("button", { onclick: () => { c.state.editing = true; window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id })); } }, "Write") : "",
      d.canWrite ? h("button", { onclick: () => { const n = prompt("Label the paper:"); if (n) c.act("rename", { name: n }); } }, "Label") : "",
      d.stamp ? h("span", { class: "dim" }, "Click on the page to place your stamp.") : "",
    ),
    page,
  );
});

registerWindow("book", (c) => {
  const d = c.data;
  const page = h("div", { style: "background:#fdfbf0; color:#111; padding:18px 22px; font-family:Georgia, serif; line-height:1.5; min-height:480px" });
  page.innerHTML = `<h2 style="margin-top:0">${d.title.replace(/</g, "&lt;")}</h2><div style="color:#666"><i>by ${d.author.replace(/</g, "&lt;") || "Anonymous"}</i></div><hr>` + renderPaper(d.content);
  c.body.append(page);
});

registerWindow("bookmeta", (c) => {
  const t = h("input", { "data-key": "t", value: c.data.title, placeholder: "title" }) as HTMLInputElement;
  const a = h("input", { "data-key": "a", value: c.data.author, placeholder: "author" }) as HTMLInputElement;
  c.body.append(h("div", { class: "row" }, "Title ", t), h("div", { class: "row" }, "Author ", a), h("button", { onclick: () => { c.act("save", { id: c.data.id, title: t.value, author: a.value }); c.close(); } }, "Save"));
});

registerWindow("library", (c) => {
  const q = h("input", { "data-key": "q", placeholder: "search title or author", value: c.state.q ?? "" }) as HTMLInputElement;
  q.addEventListener("keydown", (e) => { if (e.key === "Enter") { c.state.q = q.value; c.act("search", { q: q.value }); } });
  const cat = h("select", null, ...["Any", "Fiction", "Non-Fiction", "Reference", "Religion", "Adult"].map((x) => h("option", { value: x }, x))) as HTMLSelectElement;
  c.body.append(
    h("div", { class: "row" }, q, h("button", { onclick: () => c.act("search", { q: q.value }) }, "Search")),
    h("div", { class: "row" }, "Upload held book as ", cat, h("button", { onclick: () => c.act("upload", { category: cat.value }) }, "Upload")),
    ...c.data.results.map((r: any) => h("div", { class: "row" }, h("span", { style: "flex:1" }, `${r.title} - ${r.author} (${r.category})`), h("button", { onclick: () => c.act("print", { id: r.id }) }, "Print"))),
  );
});
