// The religious tool (tgui ReligiousTool): pick a sect, see its favor and wanted sacrifices, and invoke its rites.
import { h } from "../ui/dom";
import { registerWindow } from "./windows";

const enum Tab {
  Sect = 1,
  Rites = 2,
}

const ALIGNMENT2COLOR: Record<string, string> = {
  good: "yellow",
  neutral: "white",
  evil: "red",
};

const icon = (name: string, color: string, extra = "") => h("i", { class: `fas fa-${name} ${extra}`, style: `color:${color}` });

registerWindow("religious_tool", (c) => {
  const d = c.data;
  const color = ALIGNMENT2COLOR[d.alignment] ?? "white";
  // the rites tab only exists once a sect is chosen
  if (d.sects) c.state.tab = Tab.Sect;
  const tab: Tab = (c.state.tab ??= Tab.Sect);
  const rerender = () => window.dispatchEvent(new CustomEvent("win-rerender", { detail: c.id }));
  const tabButton = (t: Tab, label: string, iconName: string) =>
    h("button", { class: t === tab ? "selected" : "", style: "flex:1", onclick: () => { c.state.tab = t; rerender(); } }, `${label} `, icon(iconName, color));
  c.body.append(h("div", { class: "row" }, tabButton(Tab.Sect, "Sect", "place-of-worship"), !d.sects ? tabButton(Tab.Rites, "Rites", "pray") : ""));

  if (tab === Tab.Sect && d.sects) {
    // SectSelectTab
    c.body.append(h("div", { class: "section" }, h("h3", null, "Sect Select"),
      ...(d.sects as any[]).map((sect) => h("details", { class: "section" },
        h("summary", null, icon(sect.icon, ALIGNMENT2COLOR[sect.alignment] ?? "white"), ` ${sect.name} `, h("i", { class: "dim" }, `"${sect.quote}"`)),
        h("div", null, sect.desc),
        h("button", { style: "width:100%", onclick: () => c.act("sect_select", { path: sect.path }) }, h("i", { class: "fas fa-plus" }), ` Select ${sect.name}`),
      ))));
  } else if (tab === Tab.Sect) {
    // SectTab
    c.body.append(h("div", { class: "section", style: "text-align:center;font-size:15px" },
      h("div", { style: "font-size:32px;margin-top:8px" }, icon(d.icon, color), ` ${d.name} `, icon(d.icon, color)),
      h("div", { class: "dim", style: "margin-bottom:8px" }, `"${d.quote}"`),
      h("div", { style: `color:${d.favor === 0 ? "white" : "green"}` }, d.favordesc),
      h("blockquote", { style: "text-align:left;margin-bottom:8px" }, d.desc),
      h("div", { class: "section" }, h("h3", null, "Wanted Sacrifices"), !d.wanted ? `${d.deity} doesn't want any sacrifices.` : `${d.deity} wishes for ${d.wanted}.`),
    ));
  } else {
    // RiteTab
    const rites = d.rites as any[];
    if (!rites.length) {
      c.body.append(h("div", { class: "section", style: "text-align:center" },
        icon(d.icon, color, "fa-10x"),
        h("div", { style: `font-size:18px;color:${color}` }, `${d.deity} does not have any invocations.`)));
    }
    for (const rite of rites) {
      const short = d.favor < rite.favor;
      c.body.append(h("div", { class: "section" },
        h("h3", null, rite.name, " ", h("button", { disabled: short, onclick: () => c.act("perform_rite", { path: rite.path }) }, icon("arrow-right", color), " Invoke")),
        h("div", { style: `color:${short ? "red" : "grey"};margin-bottom:4px` }, icon("star", color), ` Costs ${rite.favor} favor.`),
        h("blockquote", null, rite.desc)));
    }
  }
});
