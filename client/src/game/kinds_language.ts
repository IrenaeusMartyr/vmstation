// Language icons in chat and the Language Menu (the original datum/language_menu tgui window).
import { LANGUAGE_SHEETS, languageIconClass } from "@vmstation/shared";
import { h } from "../ui/dom";
import { registerWindow } from "./windows";
import { loadIcon, iconUrl } from "./icons";

// Chat shows a language as a <span class='licon ...'>; build those classes from the icon sheets
async function buildLanguageCss() {
  let css = ".licon{display:inline-block;width:16px;height:16px;vertical-align:-3px;image-rendering:pixelated;background-repeat:no-repeat}";
  for (const icon of LANGUAGE_SHEETS) {
    const meta = await loadIcon(icon);
    if (!meta) continue;
    for (const [state, def] of Object.entries(meta.states)) {
      const x = (def.offset % meta.columns) * meta.width;
      const y = Math.floor(def.offset / meta.columns) * meta.height;
      css += `.${CSS.escape(languageIconClass(icon, state))}{background-image:url(${iconUrl(icon, "png")});background-position:-${x}px -${y}px}`;
    }
  }
  document.head.append(h("style", null, css));
}
void buildLanguageCss();

function langIcon(file: string, state: string) {
  return h("span", { class: `licon ${languageIconClass(file, state)}` });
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
  // Not in the original: languages somebody is picking up (the frontier)
  if (d.learning?.length) c.body.append(h("div", { class: "section" }, h("h3", null, "Picking up"), h("table", null, ...d.learning.map((l: { icon: string; iconFile: string; name: string; share: number }) => h("tr", null,
    h("td", null, langIcon(l.iconFile, l.icon)), h("td", null, h("b", null, l.name)),
    h("td", null, h("progress", { max: 90, value: l.share }), ` ${l.share < 25 ? "a word here and there" : l.share < 50 ? "the gist" : l.share < 75 ? "about half" : "nearly all"}`))))));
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
