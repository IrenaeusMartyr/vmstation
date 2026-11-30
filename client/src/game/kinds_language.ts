// Language icons in chat and the Language Menu (the original datum/language_menu tgui window).
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { loadIcon, iconUrl } from "./icons";

// Chat shows a language as <span class='licon licon-misc-galcom'>; build those classes from the icon sheets
const SHEETS: [string, string][] = [["misc", "icons/misc/language"], ["vm", "icons/vm/language"]];
async function buildLanguageCss() {
  let css = ".licon{display:inline-block;width:16px;height:16px;vertical-align:-3px;image-rendering:pixelated;background-repeat:no-repeat}";
  for (const [key, icon] of SHEETS) {
    const meta = await loadIcon(icon);
    if (!meta) continue;
    for (const [state, def] of Object.entries(meta.states)) {
      const x = (def.offset % meta.columns) * meta.width;
      const y = Math.floor(def.offset / meta.columns) * meta.height;
      css += `.licon-${key}-${CSS.escape(state)}{background-image:url(${iconUrl(icon, "png")});background-position:-${x}px -${y}px}`;
    }
  }
  document.head.append(h("style", null, css));
}
void buildLanguageCss();

function langIcon(file: string, state: string) {
  return h("span", { class: `licon licon-${file === "icons/vm/language" ? "vm" : "misc"}-${state}` });
}

registerWindow("language_menu", (c) => {
  const d = c.data;
  const known = h("table", null, h("tr", null, h("th", null, ""), h("th", null, "Language"), h("th", null, "Key"), h("th", null, ""), h("th", null, "")));
  for (const l of d.languages) {
    known.append(h("tr", null,
      h("td", null, langIcon(l.iconFile, l.icon)),
      h("td", null, h("b", null, l.name), l.shadow ? h("span", { class: "dim" }, " (gained from mob)") : "", h("div", { class: "dim" }, l.desc)),
      h("td", null, l.key ? `,${l.key}` : ""),
      h("td", null, d.isLiving ? h("button", { class: l.isDefault ? "selected" : "", disabled: !l.canSpeak || l.isDefault, onclick: () => c.act("select_default", { id: l.id }) }, l.isDefault ? "Default Language" : "Select as Default") : ""),
      h("td", null, d.admin && !l.shadow ? h("button", { onclick: () => c.act("remove_language", { id: l.id }) }, "Remove") : ""),
    ));
  }
  c.body.append(h("div", { class: "section" }, h("h3", null, "Known Languages"), known));
  if (d.admin) {
    const unknown = h("table");
    for (const l of d.unknown) unknown.append(h("tr", null, h("td", null, h("b", null, l.name), h("div", { class: "dim" }, l.desc)), h("td", null, l.key ? `,${l.key}` : ""), h("td", null, h("button", { onclick: () => c.act("grant_language", { id: l.id }) }, "Grant"))));
    c.body.append(h("div", { class: "section" },
      h("h3", null, "Unknown Languages"),
      h("button", { class: d.omnitongue ? "selected" : "", onclick: () => c.act("toggle_omnitongue") }, `Omnitongue: ${d.omnitongue ? "on" : "off"}`),
      unknown,
    ));
  }
});
