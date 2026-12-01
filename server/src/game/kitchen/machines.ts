// More kitchen + botany machines: the gibber, the deep fryer, and the biogenerator.
// Ported (simplified) from kitchen_machinery/gibber.dm, deep_fryer.dm and hydroponics/biogenerator.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, NODROP, Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { ReagentContainer, GlassContainer } from "../reagents/containers";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

// ---- gibber ----
export class Gibber extends Machinery {
  override type = "/obj/machinery/gibber";
  override occupant: Living | null = null;
  busy = false;

  /** Stuff a grabbed (or dragged) body in. The original needed an aggressive grab, so do we */
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || this.occupant || this.busy || !user.adjacent(this) || !user.adjacent(dropped)) return false;
    if (dropped.stat !== Stat.Dead && dropped instanceof Human) {
      user.toChat("<span class='warning'>They're still alive! You'd need them to stop squirming first.</span>");
      return true;
    }
    user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} starts to put ${escapeHtml(dropped.name)} into ${escapeHtml(this.name)}!</span>`);
    if (!(await user.doAfter(30, dropped))) return true;
    dropped.forceMove(this);
    this.occupant = dropped;
    this.iconState = "grinder";
    return true;
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN) || this.busy) return true;
    const o = this.occupant;
    if (!o) {
      user.toChat("<span class='warning'>It's empty.</span>");
      return true;
    }
    this.busy = true;
    user.visibleMessage(`<span class='danger'>You hear a loud squelchy grinding sound.</span>`);
    this.playSound("sound/machines/juicer.ogg", 50, true);
    log(LogCategory.Attack, `${user.ckey}/${user.name} gibbed ${o.ckey ?? "npc"}/${o.name}`);
    this.addTimer(() => {
      const t = this.getTurf();
      const slabType = o instanceof Human ? "/obj/item/reagent_containers/food/snacks/meat/slab/human" : "/obj/item/reagent_containers/food/snacks/meat/slab";
      for (let i = 0; i < 3; i++) {
        const slab = world.spawn<Item>(typeExists(slabType) ? slabType : "/obj/item/reagent_containers/food/snacks/meat/slab", t);
        if (o instanceof Human) slab.name = `${o.realName} meat`;
      }
      for (const c of [...o.contents]) c.forceMove(t);
      if (t) world.spawn("/obj/effect/gibspawner/generic", t);
      if (o.client) o.ghostize(false);
      o.qdel();
      this.occupant = null;
      this.busy = false;
    }, 40);
    return true;
  }
}

// ---- deep fryer ----
export class DeepFryer extends Machinery {
  override type = "/obj/machinery/deepfryer";
  frying: Item | null = null;

  override attackBy(item: Item, user: Mob) {
    if (this.frying) return user.toChat("<span class='warning'>There's already something in the oil!</span>"), true;
    if (this.stat & (NOPOWER | BROKEN)) return super.attackBy(item, user);
    // The original let you fry literally anything. So do we. A deep fried toolbox is a delicacy
    if (item.itemFlags & NODROP) return super.attackBy(item, user);
    if (!user.transferItemTo(item, this)) return true;
    this.frying = item;
    this.iconState = "fryer_on";
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} drops ${escapeHtml(item.name)} into the deep fryer.</span>`);
    this.playSound("sound/machines/fryer/deep_fryer_immerse.ogg", 50, true);
    this.addTimer(() => this.finish(), 100);
    return true;
  }

  finish() {
    const it = this.frying;
    this.frying = null;
    this.iconState = "fryer_off";
    if (!it || it.destroyed) return;
    it.name = `deep fried ${it.name}`;
    it.color = "#c08040";
    it.desc = `${it.desc ?? ""} It's been deep fried.`.trim();
    // Food gets a bit more filling. Non food just looks delicious (you still can't eat the toolbox)
    if (it instanceof ReagentContainer) it.reagents.add("/datum/reagent/consumable/nutriment", 4);
    it.forceMove(this.getTurf());
    this.say("Ding!");
    this.playSound("sound/machines/ding.ogg", 50, false);
  }
}

// ---- biogenerator ----
interface BioRecipe {
  id: string;
  name: string;
  cost: number;
  path?: string;
  reagents?: Record<string, number>;
}
let bioRecipes: BioRecipe[] | null = null;
function recipes(): BioRecipe[] {
  if (bioRecipes) return bioRecipes;
  bioRecipes = [];
  for (const p of subtypesOf("/datum/design")) {
    const v = resolvedVars(p);
    if (Number(v.buildType) !== 32) continue; // BIOGENERATOR
    const cost = Number((v.materials as Record<string, number> | undefined)?.["/datum/material/biomass"] ?? 0);
    const path = (v.buildPath as any)?.$type;
    // Every design inherits an empty make_reagents list, only count it if there's actually something in it
    const reagents = v.makeReagents && typeof v.makeReagents === "object" && Object.keys(v.makeReagents).length ? (v.makeReagents as Record<string, number>) : undefined;
    if (!cost || (!(typeof path === "string" && typeExists(path)) && !reagents)) continue;
    bioRecipes.push({ id: p, name: String(v.name ?? p), cost, path: typeof path === "string" ? path : undefined, reagents });
  }
  return bioRecipes;
}

export class Biogenerator extends Machinery {
  override type = "/obj/machinery/biogenerator";
  points = 0;
  beaker: GlassContainer | null = null;

  override updateIconState() {
    this.iconState = this.beaker ? "biogen-stand" : "biogen-empty";
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof GlassContainer && !this.beaker) {
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      this.updateIcon();
      return true;
    }
    // Plants go in, biomass comes out. The original used nutriment content, close enough
    if (item.isType("/obj/item/reagent_containers/food/snacks/grown")) {
      const nut = (item as ReagentContainer).reagents?.amount("/datum/reagent/consumable/nutriment") ?? 0;
      const gained = Math.max(1, Math.round(nut * 10));
      user.unequip(item);
      item.qdel();
      this.points += gained;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in. Biomass: ${this.points} (+${gained})</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    const options = [
      ...(this.beaker ? [{ id: "eject", name: "Eject beaker" }] : []),
      ...recipes().map((r) => ({ id: r.id, name: `${r.name} (${r.cost} biomass)${r.reagents && !this.beaker ? " [needs a beaker]" : ""}` })),
    ];
    user.client?.openWindow({ id: `picker:biogen${this.id}`, kind: "picker", title: `Biogenerator (${this.points} biomass)`, width: 360, height: 400, data: { ui: "biogen", action: "make", arg: "id", extra: { gen: this.id }, options } });
    return true;
  }

  make(id: string, user: Mob) {
    if (id === "eject") {
      if (this.beaker) {
        this.beaker.forceMove(this.getTurf());
        user.putInHand(this.beaker, user.activeHand);
        this.beaker = null;
        this.updateIcon();
      }
      return;
    }
    const r = recipes().find((x) => x.id === id);
    if (!r) return;
    if (this.points < r.cost) return user.toChat("<span class='warning'>Not enough biomass.</span>");
    if (r.reagents) {
      if (!this.beaker || this.beaker.reagents.free < 10) return user.toChat("<span class='warning'>Put a beaker with some room in it first.</span>");
      this.beaker.reagents.addMany(r.reagents);
    } else if (r.path) world.spawn(r.path, this.getTurf());
    this.points -= r.cost;
    this.iconState = "biogen-work";
    this.playSound("sound/machines/blender.ogg", 30, true);
    this.addTimer(() => this.updateIcon(), 10);
  }
}

registerUI("biogen", (p, action, params) => {
  const gen = world.get(Number(params.gen));
  if (action === "make" && gen instanceof Biogenerator && p.mob?.adjacent(gen)) gen.make(String(params.id), p.mob);
});

registerType("/obj/machinery/gibber", Gibber);

/** The autogibber (gibber.dm): anyone who walks into it from its input side is gibbed on the spot */
export class AutoGibber extends Gibber {
  override type = "/obj/machinery/gibber/autogibber";
  inputDir = 1;
  override bumpedBy(thing: Movable) {
    super.bumpedBy(thing);
    if (!(thing instanceof Mob)) return;
    if (thing.loc !== this.getTurf()?.getStep(this.inputDir)) return;
    thing.forceMove(this);
    (thing as Mob & { gib?(): void }).gib?.();
  }
}
registerType("/obj/machinery/gibber/autogibber", AutoGibber);
registerType("/obj/machinery/deepfryer", DeepFryer);
registerType("/obj/machinery/biogenerator", Biogenerator);
