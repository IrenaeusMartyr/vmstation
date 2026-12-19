// The Admin Panel's Verbs tab, after /tg/station's newer verb panel (admin_verb_panel.dm and AdminVerbPanel.tsx):
// every admin verb the admin's rights allow, by category, with a search, favourites (kept in the browser) and a
// target list. The buttons of the admin menus (the secrets, the Game Panel's links, the one-click antagonists) are
// verbs here too. A verb run with a target gets it as its id argument, which the targeted verbs take instead of asking.
import type { Player } from "../net/player";
import { VERBS, addVerb, type Verb } from "../game/verb_registry";
import { runVerb, verbAllowed } from "../game/verbs";
import { registerUI } from "../game/ui";
import { world } from "../engine/world";
import { openAdminPanel } from "./admin";
import type { Human } from "../game/mobs/human";
import { checkAdminHref } from "./holder";

/** The original's verbs out of the stat panel (right click and player panel ones) are listed under this */
const TARGETED_CATEGORY = "Targeted";

/** The admin verbs this admin may use */
export function panelVerbs(p: Player) {
  const list: { name: string; label: string; category: string }[] = [];
  for (const v of VERBS.values()) {
    if (!isAdminVerb(v) || !verbAllowed(p, v) || (v.available && !v.available(p))) continue;
    list.push({ name: v.name, label: v.label, category: v.category === "hidden" ? TARGETED_CATEGORY : v.category });
  }
  return list.sort((a, b) => a.category.localeCompare(b.category) || a.label.localeCompare(b.label));
}

function isAdminVerb(v: Verb) {
  // Not the verbs that open this panel
  return v.rights !== undefined && v.name !== "admin_verb_panel" && v.name !== "admin_panel";
}

/** The target list: every mob a player is (or was) behind, then the rest of the living */
export function panelTargets() {
  const out: { id: number; name: string; job: string; userkey: string }[] = [];
  for (const M of world.mobs) {
    if (M.destroyed || M.isType("/mob/dead/new_player")) continue;
    if (!M.userkey && !M.mind && !M.isType("/mob/living/carbon/human")) continue;
    out.push({ id: M.id, name: M.name, job: (M as Human).job ?? "", userkey: M.userkey ?? "" });
  }
  return out.sort((a, b) => Number(!a.userkey) - Number(!b.userkey) || a.name.localeCompare(b.name));
}

addVerb({ name: "admin_verb_panel", label: "Admin Verbs", category: "Admin", rights: 0, run: (p) => openAdminPanel(p, "Verbs") });

registerUI("adminverbs", (p, action, params) => {
  if (!p.isAdmin()) return;
  if (action !== "invoke" || !checkAdminHref(p, params)) return;
  const v = VERBS.get(String(params.verb ?? ""));
  // runVerb() checks the rights again
  if (!v || !isAdminVerb(v)) return;
  const id = params.id === undefined || params.id === null ? undefined : Number(params.id);
  runVerb(p, v.name, id !== undefined && Number.isInteger(id) ? { id } : {});
});
