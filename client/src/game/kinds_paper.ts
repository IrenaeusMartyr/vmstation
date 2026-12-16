// Paper + books. Paper is markdown with a few extra tags:
//   {font=typewriter|cursive|serif|sans}...{/font}   {size=small|large|huge}...{/size}   {center}...{/center}   {sign}
//   {ink=colour;font}...{/ink}   {crayon=colour}...{/crayon}   {field}, which can be written in later
// stamps are positioned in % of the page so they land where you clicked
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { iconDataUrl } from "./icons";

const FONTS: Record<string, string> = { typewriter: "'Courier New', monospace", cursive: "'Brush Script MT', 'Segoe Script', cursive", serif: "Georgia, serif", sans: "Verdana, sans-serif" };
const SIZES: Record<string, string> = { small: "0.8em", large: "1.4em", huge: "2em" };

export function renderPaper(md: string, signName = "", writable = false): string {
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;").replace(/`/g, "&#96;");
  let t = esc(md);
  // an infernal contract signed in blood
  t = t.replace(/\{font=blood\}([\s\S]*?)\{\/font\}/g, (_m, inner) => `<span style="font-family:Nyala, serif; color:#600A0A; font-size:2em">${inner}</span>`);
  // what a pen or a crayon left
  t = t.replace(/\{ink=([#\w]+);([\w ]+)\}([\s\S]*?)\{\/ink\}/g, (_m, c, f, inner) => `<span style="color:${c}; font-family:'${f}', ${f === "Segoe Script" ? "cursive" : "sans-serif"}">${inner}</span>`);
  t = t.replace(/\{crayon=([#\w]+)\}([\s\S]*?)\{\/crayon\}/g, (_m, c, inner) => `<b style="color:${c}; font-family:'Comic Sans MS', cursive">${inner}</b>`);
  t = t.replace(/\{center\}([\s\S]*?)\{\/center\}/g, `<span style="display:block; text-align:center">$1</span>`);
  let field = 0;
  t = t.replace(/\{field\}/g, () => (writable ? `<a href="#" data-field="${field++}" style="font-family:Verdana, sans-serif">write</a>` : ""));
  t = t.replace(/\{font=(\w+)\}([\s\S]*?)\{\/font\}/g, (_m, f, inner) => `<span style="font-family:${FONTS[f] ?? "inherit"}">${inner}</span>`);
  t = t.replace(/\{size=(\w+)\}([\s\S]*?)\{\/size\}/g, (_m, s, inner) => `<span style="font-size:${SIZES[s] ?? "1em"}">${inner}</span>`);
  t = t.replace(/\{sign:([^}]{1,40})\}/g, (_m, n) => `<span style="font-family:${FONTS.cursive}; font-size:1.3em">${n}</span>`);
  t = t.replace(/\{sign\}/g, `<span style="font-family:${FONTS.cursive}; font-size:1.3em">${esc(signName)}</span>`);
  t = t.replace(/^### (.*)$/gm, "<h4>$1</h4>").replace(/^## (.*)$/gm, "<h3>$1</h3>").replace(/^# (.*)$/gm, "<h2>$1</h2>");
  t = t.replace(/\*\*(.+?)\*\*/g, "<b>$1</b>").replace(/(^|[^*])\*(?!\*)(.+?)\*/g, "$1<i>$2</i>").replace(/__(.+?)__/g, "<u>$1</u>");
  t = t.replace(/^\s*[-*] (.*)$/gm, "&bull; $1").replace(/^---$/gm, "<hr>");
  return t.replace(/\n/g, "<br>");
}

const HELP = `<b><center>Crayon&amp;Pen commands</center></b><br>
# text : Defines a header.<br>
|text| : Centers the text.<br>
**text** : Makes the text <b>bold</b>.<br>
*text* : Makes the text <i>italic</i>.<br>
__text__ : <u>Underlines</u> the text.<br>
^text^ : Increases the <span style="font-size:1.4em">size</span> of the text.<br>
%s : Inserts a signature of your name in a foolproof way.<br>
%f : Inserts an invisible field which lets you start type from there. Useful for forms.<br><br>
<b><center>Pen exclusive commands</center></b><br>
((text)) : Decreases the <span style="font-size:0.8em">size</span> of the text.<br>
* item : An unordered list item.<br>
--- : Adds a horizontal rule.`;

registerWindow("paper", (c) => {
  const d = c.data;
  const show = (state: Record<string, unknown>) => {
    Object.assign(c.state, state);
    window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  };
  const page = h("div", { style: "position:relative; background:#fdfbf0; color:#111; min-height:520px; padding:18px 22px; font-family:Verdana, sans-serif; font-size:13px; line-height:1.4; border-radius:2px; box-shadow: inset 0 0 20px rgba(0,0,0,.08); cursor:" + (d.stamp ? "crosshair" : "default") });
  if (c.state.help) {
    c.body.append(h("div", { class: "row" }, h("button", { onclick: () => show({ help: false }) }, "Back")), h("div", { html: HELP }));
    return;
  }
  const editing = !!c.state.editing && d.canWrite;
  if (editing) {
    const ta = h("textarea", { "data-key": "papertext", style: "width:100%; min-height:420px; font-family:'Courier New', monospace; font-size:12px; background:#fffef6; color:#111; border:1px solid #ccc" }) as HTMLTextAreaElement;
    // a crayon only adds to what's there
    ta.value = c.state.draft ?? (d.crayon ? "" : d.info);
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
      h("button", { onclick: () => show({ editing: false, draft: undefined }) }, "Cancel"),
      h("button", { title: "Paper Help", onclick: () => show({ help: true }) }, "?"),
    ));
    return;
  }
  page.innerHTML = renderPaper(d.info, "", !!d.canWrite) || "<i style='color:#999'>(blank)</i>";
  page.addEventListener("click", (e) => {
    const field = (e.target as HTMLElement).closest<HTMLElement>("[data-field]");
    if (!field) return;
    e.preventDefault();
    c.act("field", { field: Number(field.dataset.field) });
  });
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
      d.canWrite ? h("button", { onclick: () => show({ editing: true }) }, "Write") : "",
      d.canWrite ? h("button", { title: "Paper Help", onclick: () => show({ help: true }) }, "?") : "",
      d.stamp ? h("span", { class: "dim" }, "Click on the page to place your stamp.") : "",
    ),
    page,
  );
});

registerWindow("book", (c) => {
  const d = c.data;
  const penned = `<tt><i>Penned by ${String(d.author).replace(/&/g, "&amp;").replace(/</g, "&lt;")}.</i></tt><br>`;
  // The manuals written in code are whole pages of the original's HTML with styles of their own, so they get a frame to themselves
  if (d.dat) {
    c.body.style.padding = "0";
    c.body.append(h("iframe", { sandbox: "", srcdoc: penned + d.dat, style: "width:100%; height:100%; border:0; background:#fff" }));
    return;
  }
  const page = h("div", { style: "background:#fdfbf0; color:#111; padding:18px 22px; font-family:Georgia, serif; line-height:1.5; min-height:480px" });
  page.innerHTML = penned + renderPaper(d.content);
  c.body.append(page);
});

