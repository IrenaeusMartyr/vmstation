// The paper window's markdown, rendered: shared so that the server can show what is written for paper (Central
// Command's reports on the communications console) the way a paper shows it. Markdown with a few extra tags:
//   {font=typewriter|cursive|serif|sans}...{/font}   {size=small|large|huge}...{/size}   {center}...{/center}   {sign}
//   {ink=colour;font}...{/ink}   {crayon=colour}...{/crayon}   {field}, which can be written in later

export const PAPER_FONTS: Record<string, string> = { typewriter: "'Courier New', monospace", cursive: "'Brush Script MT', 'Segoe Script', cursive", serif: "Georgia, serif", sans: "Verdana, sans-serif" };
export const PAPER_SIZES: Record<string, string> = { small: "0.8em", large: "1.4em", huge: "2em" };
const FONTS = PAPER_FONTS;
const SIZES = PAPER_SIZES;

/** The markdown as HTML: anything that is HTML in the text itself is escaped */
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
