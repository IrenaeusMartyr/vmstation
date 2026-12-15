// The bar sign. Ported from game/objects/structures/barsigns.dm: the bartender picks what the bar is called (the
// area takes the name too), an EMP or enough damage breaks it, cable fixes it, and an emag loads the Syndi Cat.
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Sign } from "./signs";
import { Structure } from "./structures";
import { Stack } from "../items/items";
import { registerUI } from "../ui";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
interface SignDef { path: string; name: string | null; icon: string; desc: string; hidden: boolean; renameArea: boolean }
function signDef(path: string): SignDef {
  const v = resolvedVars(path) as { name?: string | null; icon?: string; desc?: string | null; hidden?: boolean; renameArea?: boolean };
  const name = v.name ?? null;
  return { path, name, icon: String(v.icon ?? "empty"), desc: v.desc || (name ? `It displays "${name}".` : ""), hidden: !!v.hidden || path.includes("/hiddensigns"), renameArea: v.renameArea !== false };
}
/** get_bar_names(): everything the bartender can choose */
export const barSigns = () => subtypesOf("/datum/barsign").map(signDef).filter((d) => d.name && !d.hidden);

export class BarSign extends Sign {
  override type = "/obj/structure/sign/barsign";
  override density = false;
  panelOpen = false;
  broken = false;
  chosen: SignDef | null = null;
  override initialize() {
    super.initialize();
    this.setSign(signDef("/datum/barsign/hiddensigns/signoff"));
  }
  setSign(d: SignDef) {
    this.iconState = d.icon;
    this.name = d.name ? `bar sign (${d.name})` : "bar sign";
    if (d.desc) this.desc = d.desc;
    if (d.renameArea && d.name) {
      const area = this.getTurf()?.area;
      if (area) area.name = d.name;
    }
    return d;
  }
  override attackHand(user: Mob) {
    if (!this.allowed(user)) {
      user.toChat("<span class='info'>Access denied.</span>");
      return true;
    }
    if (this.broken) {
      user.toChat("<span class='danger'>The controls seem unresponsive.</span>");
      return true;
    }
    user.client?.openWindow({ id: `picker:barsign${this.id}`, kind: "picker", title: "Available Signage", width: 300, height: 420, data: { ui: "barsign", action: "pick", arg: "sign", extra: { s: this.id }, options: barSigns().map((d) => ({ id: d.path, name: d.name! })) } });
    return true;
  }
  /** The AI can change it from anywhere */
  override attackAI(user: Mob) {
    return this.attackHand(user);
  }
  pick(user: Mob, path: string) {
    if (this.broken || !this.allowed(user)) return;
    const d = barSigns().find((x) => x.path === path);
    if (!d) return;
    this.chosen = this.setSign(d);
    SSblackbox.recordFeedback(FeedbackType.Tally, "barsign_picked", 1, d.path);
  }
  override screwdriverAct(user: Mob) {
    if (!this.panelOpen) {
      user.toChat("<span class='notice'>You open the maintenance panel.</span>");
      this.setSign(signDef("/datum/barsign/hiddensigns/signoff"));
      this.panelOpen = true;
    } else {
      user.toChat("<span class='notice'>You close the maintenance panel.</span>");
      if (this.broken) this.setSign(signDef("/datum/barsign/hiddensigns/empbarsign"));
      else this.setSign(this.chosen ?? signDef("/datum/barsign/hiddensigns/signoff"));
      this.panelOpen = false;
    }
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof Stack && item.isType("/obj/item/stack/cable_coil") && this.panelOpen) {
      if (!this.broken) return user.toChat("<span class='warning'>This sign is functioning properly!</span>"), true;
      if (!item.use(2)) return user.toChat("<span class='warning'>You need at least two lengths of cable!</span>"), true;
      user.toChat("<span class='notice'>You replace the burnt wiring.</span>");
      this.broken = false;
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override objBreak() {
    this.broken = true;
  }
  override deconstruct() {
    const t = this.getTurf();
    if (t) {
      world.spawn("/obj/item/stack/sheet/metal", t, { amount: 2 });
      world.spawn("/obj/item/stack/cable_coil", t, { amount: 2 });
    }
    this.qdel();
  }
  override empAct() {
    this.setSign(signDef("/datum/barsign/hiddensigns/empbarsign"));
    this.broken = true;
  }
  override emagAct(user: Mob | null) {
    if (this.broken) {
      user?.toChat("<span class='warning'>Nothing interesting happens!</span>");
      return false;
    }
    user?.toChat("<span class='notice'>You load an illegal barsign into the memory buffer...</span>");
    this.addTimer(() => {
      if (!this.destroyed && !this.broken) this.chosen = this.setSign(signDef("/datum/barsign/hiddensigns/syndibarsign"));
    }, 100);
    return true;
  }
}
registerUI("barsign", (p, action, params) => {
  const s = world.get(Number(params.s));
  if (action === "pick" && s instanceof BarSign && p.mob && (p.mob.adjacent(s) || p.mob.isType("/mob/living/silicon/ai"))) s.pick(p.mob, String(params.sign));
});
registerType("/obj/structure/sign/barsign", BarSign);
