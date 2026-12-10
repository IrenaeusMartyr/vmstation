// Slime crossbreeding, part one. Ported from research/xenobiology/crossbreeding: __corecross.dm (the base
// extract and the result beakers), and the reproductive, recurring, self-sustaining, industrial, prismatic,
// burning, chilling and charged families, with _potions.dm and _weapons.dm. Feed an adult slime ten extracts
// of one colour and its core mutates into a single crossbred extract of the slime's colour and the fed
// extract's modifier (effectmod).
import { KitchenKnife } from "../items/hand_tools";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Slime, SLIME_COLOURS } from "../mobs/slime";
import { allSpecies } from "../mobs/species";
import { GOLEMS } from "../mobs/golems";
import { Light } from "../machinery/lights";
import { Apc } from "../power/apc";
import { Projectile } from "../combat/weapons";
import { Reagents } from "../reagents/holder";
import { dose, cloud } from "../reagents/special";
import { chemicalMobSpawn, spawnAir } from "../reagents/slime_reactions";
import { airOf, airUpdate } from "../atmos/air";
import { explosion } from "../explosion";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { doSparks } from "../effects/effects";
import { applyStatus, hasStatus, removeStatus, defineStatus } from "../status_effects";
import { gainTrauma, TRAUMA_RESILIENCE_SURGERY } from "../medical/traumas";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Trait } from "../../engine/traits";
import { SlimeExtract } from "./xenobiology";
import { createSpell, mindAddSpell } from "../spells/spell";
import type { SlimeForm } from "../spells/wizard_spells2";
import { Subsystem, Master } from "../../controllers/master";

/** The crossbreeds that process (recurring, industrial, result beakers) */
const crossAtoms = new Set<{ destroyed: boolean; tick(): void }>();

const e = escapeHtml;
const PLASMA = "/datum/reagent/toxin/plasma";
const typePath = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// ---- feeding a slime: ten extracts and its core is crossed ----
export const SLIME_EXTRACT_CROSSING_REQUIRED = 10;
const crossing = new WeakMap<Slime, { effectmod: string; applied: number }>();
/** A slime's effectmod and how many extracts have been applied toward it */
export function slimeCrossing(slime: Slime): { readonly effectmod: string; readonly applied: number } | null {
  return crossing.get(slime) ?? null;
}
function feedExtract(slime: Slime, extract: SlimeExtract, user: Mob) {
  if (slime.stat) return user.toChat("<span class='warning'>The slime is dead!</span>"), true;
  if (!slime.isAdult) return user.toChat("<span class='warning'>The slime must be an adult to cross its core!</span>"), true;
  const mod = extract.effectmod || String(resolvedVars(extract.type).effectmod ?? "");
  if (!mod) return false;
  const c = crossing.get(slime);
  if (c && c.effectmod !== mod) return user.toChat("<span class='warning'>The slime is already being crossed with a different extract!</span>"), true;
  const state = c ?? { effectmod: mod, applied: 0 };
  crossing.set(slime, state);
  state.applied++;
  user.unequip(extract, true);
  extract.qdel();
  user.toChat(`<span class='notice'>You feed the slime ${e(extract.name)}, ${state.applied === 1 ? "starting to mutate its core." : "further mutating its core."}</span>`);
  slime.playSound("sound/effects/attackblob.ogg", 50, true);
  if (state.applied >= SLIME_EXTRACT_CROSSING_REQUIRED) spawnCorecross(slime, state.effectmod);
  return true;
}
/** spawn_corecross(): the slime's colour and the fed modifier pick the crossbreed */
export function spawnCorecross(slime: Slime, effectmod: string) {
  slime.visibleMessage(`<span class='danger'>${e(slime.name)} shudders, its mutated core consuming the rest of its body!</span>`);
  slime.playSound("sound/magic/smoke.ogg", 50, true);
  const path = subtypesOf("/obj/item/slimecross").find((p) => {
    const v = resolvedVars(p);
    return v.colour === slime.colour && v.effect === effectmod;
  });
  const t = slime.getTurf();
  if (path && t) world.spawn(path, t);
  else slime.visibleMessage("<span class='warning'>The mutated core shudders, and collapses into a puddle, unable to maintain its form.</span>");
  log(LogCategory.Game, `a ${slime.colour} slime was crossed into ${path ?? "nothing"}`);
  slime.qdel();
}
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(target instanceof Slime)) return;
  if (item instanceof SlimeExtract) {
    if (feedExtract(target, item, user)) out.handled = true;
    return;
  }
  // A bio bag full of extracts feeds as many as the slime will take
  if (item.isType("/obj/item/storage/bag/bio")) {
    out.handled = true;
    const c = crossing.get(target);
    if (!c) return user.toChat("<span class='warning'>The slime is not currently being mutated.</span>");
    let found = false;
    for (const x of [...item.contents]) {
      if (!(x instanceof SlimeExtract) || (x.effectmod || String(resolvedVars(x.type).effectmod ?? "")) !== c.effectmod) continue;
      x.qdel();
      c.applied++;
      found = true;
      if (c.applied >= SLIME_EXTRACT_CROSSING_REQUIRED) {
        user.toChat("<span class='notice'>You feed the slime as many of the extracts from the bag as you can, and it mutates!</span>");
        target.playSound("sound/effects/attackblob.ogg", 50, true);
        spawnCorecross(target, c.effectmod);
        return;
      }
    }
    if (!found) return user.toChat("<span class='warning'>There are no extracts in the bag that this slime will accept!</span>");
    user.toChat("<span class='notice'>You feed the slime some extracts from the bag.</span>");
    target.playSound("sound/effects/attackblob.ogg", 50, true);
  }
});

// ---- the base crossbred extract ----
const CROSS_COLOURS: Record<string, string> = {
  orange: "#FFA500", purple: "#B19CD9", blue: "#ADD8E6", metal: "#7E7E7E", yellow: "#FFFF00", "dark purple": "#551A8B", "dark blue": "#0000FF",
  silver: "#D3D3D3", bluespace: "#32CD32", sepia: "#704214", cerulean: "#2956B2", pyrite: "#FAFAD2", red: "#FF0000", green: "#00FF00", pink: "#FF69B4",
  gold: "#FFD700", oil: "#505050", black: "#000000", "light pink": "#FFB6C1", adamantine: "#008B8B",
};
export class SlimeCross extends Item {
  override type = "/obj/item/slimecross";
  colour = "null";
  effect = "null";
  effectDesc = "null";
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.name = `${this.effect} ${this.colour} extract`;
    this.color = CROSS_COLOURS[this.colour] ?? "#FFFFFF";
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.effectDesc && this.effectDesc !== "null") out.push(`<span class='notice'>${e(this.effectDesc)}</span>`);
    return out;
  }
  /** The variant's own colour suffix, from its path (grey, darkpurple, lightpink...) */
  get variant() {
    return this.type.slice(this.type.lastIndexOf("/") + 1);
  }
}

// ---- result beakers: blobs of chemicals that melt away when empty ----
export class SlimeCrossBeaker extends Item {
  override type = "/obj/item/slimecrossbeaker";
  reagents = new Reagents(50, this);
  delOnEmpty = true;
  ignoreFlags = false;
  selfUseOnly = false;
  override initialize() {
    super.initialize();
    crossAtoms.add(this);
    const list = resolvedVars(this.type).listReagents as Record<string, number> | undefined;
    if (list) for (const [path, amount] of Object.entries(list)) this.reagents.add(path, Number(amount));
    if (this.isType("/obj/item/slimecrossbeaker/autoinjector")) {
      this.ignoreFlags = this.isType("/obj/item/slimecrossbeaker/autoinjector/regenpack") || this.isType("/obj/item/slimecrossbeaker/autoinjector/slimejelly");
      this.selfUseOnly = this.isType("/obj/item/slimecrossbeaker/autoinjector/slimejelly");
    }
  }
  tick() {
    if (this.delOnEmpty && this.reagents.total <= 0) {
      this.visibleMessage(`<span class='notice'>${e(this.name)} has been drained completely, and melts away.</span>`);
      this.qdel();
    }
  }
  override attack(target: Mob, user: Mob) {
    if (!this.isType("/obj/item/slimecrossbeaker/autoinjector")) return super.attack(target, user);
    if (!this.reagents.total) return user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`), true;
    if (!(target instanceof Carbon)) return true;
    if (this.selfUseOnly && target !== user) return user.toChat("<span class='warning'>This can only be used on yourself.</span>"), true;
    this.reagents.transferTo(target.reagents, this.reagents.total);
    if (user !== target) {
      target.toChat(`<span class='warning'>${e(user.name)} presses ${e(this.name)} against you!</span>`);
      user.toChat(`<span class='notice'>You press ${e(this.name)} against ${e(target.name)}, injecting them.</span>`);
    } else user.toChat(`<span class='notice'>You press ${e(this.name)} against yourself, and it flattens against you!</span>`);
    return true;
  }
}

// ---- reproductive: three monkey cubes, one to four extracts ----
export class ReproductiveExtract extends SlimeCross {
  override type = "/obj/item/slimecross/reproductive";
  cubesEaten = 0;
  lastProduce = 0;
  override attackBy(item: Item, user: Mob) {
    if (Date.now() < this.lastProduce + 3000) return user.toChat(`<span class='warning'>${e(this.name)} is still digesting!</span>`), true;
    let cube: Item | null = null;
    if (item.isType("/obj/item/storage/bag/bio")) {
      cube = (item.contents.find((c) => c.isType("/obj/item/reagent_containers/food/snacks/monkeycube")) as Item | undefined) ?? null;
      if (!cube) return user.toChat("<span class='warning'>There are no monkey cubes in the bio bag!</span>"), true;
    } else if (item.isType("/obj/item/reagent_containers/food/snacks/monkeycube")) cube = item;
    if (!cube) return super.attackBy(item, user);
    if (user.holds(cube)) user.unequip(cube, true);
    cube.qdel();
    this.cubesEaten++;
    user.toChat(`<span class='notice'>You feed ${e(cube.name)} to ${e(this.name)}, and it pulses gently.</span>`);
    this.playSound("sound/items/eatfood.ogg", 20, true);
    if (this.cubesEaten >= 3) {
      const cores = rand(1, 4);
      this.visibleMessage(`<span class='notice'>${e(this.name)} briefly swells to a massive size, and expels ${cores} extract${cores > 1 ? "s" : ""}!</span>`);
      this.playSound("sound/effects/splat.ogg", 40, true);
      this.lastProduce = Date.now();
      const path = typePath(resolvedVars(this.type).extractType) ?? "/obj/item/slime_extract/grey";
      for (let i = 0; i < cores; i++) world.spawn(path, this.getTurf());
      this.cubesEaten = 0;
    }
    return true;
  }
}

// ---- recurring: an extract that recharges its own uses ----
export class RecurringExtract extends SlimeCross {
  override type = "/obj/item/slimecross/recurring";
  extract: SlimeExtract | null = null;
  cooldown = 0;
  maxCooldown = 5;
  private next = 0;
  override initialize() {
    super.initialize();
    crossAtoms.add(this);
    const path = typePath(resolvedVars(this.type).extractType);
    const t = this.getTurf();
    if (!path || !t) return;
    const x = world.spawn<SlimeExtract>(path, t);
    this.visibleMessage(`<span class='notice'>${e(this.name)} wraps a layer of goo around itself!</span>`);
    x.name = this.name;
    x.desc = this.desc;
    x.icon = this.icon;
    x.iconState = this.iconState;
    x.color = this.color;
    x.recurring = true;
    this.extract = x;
    this.forceMove(x);
  }
  /** process(): every two seconds */
  tick() {
    const x = this.extract;
    if (!x || x.destroyed) return void this.qdel();
    if (Date.now() < this.next) return;
    this.next = Date.now() + 2000;
    if (this.cooldown > 0) this.cooldown--;
    else if (x.uses < 10 && x.uses > 0) {
      x.uses++;
      this.cooldown = this.maxCooldown;
    } else if (x.uses <= 0) {
      x.visibleMessage(`<span class='warning'>The light inside ${e(x.name)} flickers and dies out.</span>`);
      x.desc = "A tiny, inert core, bleeding dark, cerulean-colored goo.";
      x.iconState = "prismatic";
      this.qdel();
    }
  }
}

// ---- self-sustaining: four autoslimes that make their own reagent ----
export class SelfSustainingExtract extends SlimeCross {
  override type = "/obj/item/slimecross/selfsustaining";
  override initialize() {
    super.initialize();
    const path = typePath(resolvedVars(this.type).extractType);
    const t = this.getTurf();
    if (t && path) {
      this.visibleMessage(`<span class='warning'>The ${e(this.name)} shudders, and splits into four smaller extracts.</span>`);
      for (let i = 0; i < 4; i++) {
        const a = world.spawn<Autoslime>("/obj/item/autoslime", t);
        a.extractType = path;
        a.icon = this.icon;
        a.iconState = this.iconState;
        a.color = this.color;
        a.name = `self-sustaining ${this.colour} extract`;
      }
    }
    this.addTimer(() => this.qdel(), 0);
  }
}
export class Autoslime extends Item {
  override type = "/obj/item/autoslime";
  extractType = "/obj/item/slime_extract/grey";
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push("<span class='notice'>A self-sustaining slime extract. When used, lets you choose which reaction you want.</span>");
    return out;
  }
  override attackSelf(user: Mob) {
    const options = (resolvedVars(this.extractType).activateReagents as unknown[] | undefined)?.map(String) ?? [];
    if (!options.length) return user.toChat("<span class='warning'>It doesn't seem to react to anything.</span>");
    user.client?.openWindow({ id: `picker:autoslime${this.id}`, kind: "picker", title: "Choose the reagent the extract will produce.", width: 300, height: 240, data: { ui: "autoslime", action: "pick", arg: "choice", extra: { slime: this.id }, options: options.map((o) => ({ id: o, name: o })) } });
  }
  produce(user: Mob, choice: string) {
    if (user.getActiveHeld() !== this || user.stat !== Stat.Conscious) return;
    let reagent = choice;
    let amount = 5;
    let secondary: string | null = null;
    if (reagent === "lesser plasma") {
      amount = 4;
      reagent = "plasma";
    }
    if (reagent === "holy water and uranium") {
      reagent = "/datum/reagent/water/holywater";
      secondary = "/datum/reagent/uranium";
    }
    const id = (r: string) => (r.startsWith("/") ? r : r === "plasma" ? PLASMA : r === "blood" ? "/datum/reagent/blood" : r === "water" ? "/datum/reagent/water" : r === "slime jelly" ? "/datum/reagent/toxin/slimejelly" : `/datum/reagent/${r}`);
    const x = world.spawn<SlimeExtract>(this.extractType, user.getTurf());
    user.unequip(this, true);
    this.qdel();
    user.putInHands(x);
    x.reagents.add(id(reagent), amount);
    if (secondary) x.reagents.add(secondary, amount);
  }
}
registerUI("autoslime", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const a = world.atoms.get(Number(extra.slime));
  if (p.mob && a instanceof Autoslime) a.produce(p.mob, String(params.choice ?? ""));
});

// ---- industrial: eats plasma, makes things ----
export class IndustrialExtract extends SlimeCross {
  override type = "/obj/item/slimecross/industrial";
  override reagents = new Reagents(100, this);
  plasmarequired = 2;
  plasmaabsorbed = 0;
  itemamount = 1;
  private next = 0;
  override initialize() {
    super.initialize();
    crossAtoms.add(this);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`It currently has ${this.plasmaabsorbed} units of plasma floating inside the outer shell, out of ${this.plasmarequired} units.`);
    return out;
  }
  itemPath(): string | null {
    switch (this.variant) {
      case "silver": {
        const pool = [...subtypesOf("/obj/item/reagent_containers/food/snacks"), ...subtypesOf("/obj/item/reagent_containers/food/drinks")].filter((p) => resolvedVars(p).icon);
        return pool.length ? pick(pool) : null;
      }
      case "gold":
        return pick(["/obj/item/coin/silver", "/obj/item/coin/iron", "/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/plasma", "/obj/item/coin/uranium"]);
      case "rainbow":
        return pick(subtypesOf("/obj/item/slime_extract").filter((p) => p !== "/obj/item/slime_extract"));
    }
    return typePath(resolvedVars(this.type).itempath);
  }
  tick() {
    if (Date.now() < this.next) return;
    this.next = Date.now() + 2000;
    const r = this.reagents!;
    let working = false;
    if (r.has(PLASMA, 2) && this.plasmarequired > 1) {
      working = true;
      r.remove(PLASMA, 2);
      this.plasmaabsorbed += 2;
    } else if (r.has(PLASMA, 1)) {
      working = true;
      r.remove(PLASMA, 1);
      this.plasmaabsorbed += 1;
    }
    if (this.plasmaabsorbed >= this.plasmarequired) {
      this.playSound("sound/effects/attackblob.ogg", 50, true);
      this.plasmaabsorbed -= this.plasmarequired;
      const path = this.itemPath();
      const t = this.getTurf();
      if (path && t && typeExists(path)) for (let i = 0; i < this.itemamount; i++) this.afterSpawn(world.spawn(path, t));
    } else if (working) this.playSound("sound/effects/bubbles.ogg", 5, true);
    this.iconState = working ? "industrial" : "industrial_still";
  }
  afterSpawn(made: Atom) {
    if (this.variant === "yellow") {
      const c = made as Atom & { charge?: number; maxcharge?: number };
      if (c.maxcharge) c.charge = rand(0, Math.floor(c.maxcharge / 2));
    }
    if (this.variant === "darkblue") (made as Atom & { uses?: number }).uses = 1;
  }
}

// ---- prismatic: an endless paintbrush ----
export class PrismaticExtract extends SlimeCross {
  override type = "/obj/item/slimecross/prismatic";
  paintcolor = "#FFFFFF";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target.isTurf() || target.isType("/turf/open/space")) return;
    if (this.variant === "grey") {
      if (target.color) {
        target.color = null;
        target.playSound("sound/effects/slosh.ogg", 20, true);
      }
      return;
    }
    target.color = this.paintcolor;
    target.playSound("sound/effects/slosh.ogg", 20, true);
  }
  override attackSelf(user: Mob) {
    if (this.variant !== "rainbow") return;
    user.client?.openWindow({ id: `textinput:prism${this.id}`, kind: "textinput", title: "Color change", width: 300, height: 160, data: { ui: "prismaticextract", action: "color", arg: "text", extra: { extract: this.id }, prompt: "Choose the slime color (#RRGGBB):", maxLength: 7 } });
  }
}
registerUI("prismaticextract", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const x = world.atoms.get(Number(extra.extract));
  const c = String(params.text ?? "").trim();
  if (!(x instanceof PrismaticExtract) || !p.mob || p.mob.getActiveHeld() !== x || !/^#[0-9a-f]{6}$/i.test(c)) return;
  x.paintcolor = c;
});

// ---- the activated families: 10u plasma, then squeeze ----
abstract class ActivatedExtract extends SlimeCross {
  override reagents = new Reagents(10, this);
  abstract readonly sound: string;
  override attackSelf(user: Mob) {
    if (!this.reagents!.has(PLASMA, 10)) return user.toChat("<span class='warning'>This extract needs to be full of plasma to activate!</span>");
    this.reagents!.remove(PLASMA, 10);
    user.toChat("<span class='notice'>You squeeze the extract, and it absorbs the plasma!</span>");
    this.playSound("sound/effects/bubbles.ogg", 50, true);
    this.playSound(this.sound, 50, true);
    if (this.doEffect(user) !== "keep") this.qdel();
  }
  /** Return "keep" when the extract should stay around (a delayed effect, or a refusal) */
  abstract doEffect(user: Mob): void | "keep";
}
const turfsAround = (t: Turf, r: number) => [...world.turfsInRange(t, r)];
const near = (t: Turf, r: number) => world.mobsInView(t, r).filter((m): m is Living => m instanceof Living && Math.max(Math.abs(m.x - t.x), Math.abs(m.y - t.y)) <= r);
function randomFoodPath() {
  const pool = subtypesOf("/obj/item/reagent_containers/food/snacks").filter((p) => resolvedVars(p).icon && !/\/(snacks|store|customizable)$/.test(p));
  return pick(pool);
}
function randomDrinkPath() {
  const pool = subtypesOf("/obj/item/reagent_containers/food/drinks").filter((p) => resolvedVars(p).icon && !/\/drinks$/.test(p));
  return pick(pool);
}
function chemSmoke(t: Turf, reagents: Record<string, number>, range: number) {
  const holder = new Reagents(100, t);
  for (const [path, n] of Object.entries(reagents)) holder.add(path, n);
  cloud(t, Math.min(range, 3), "/obj/effect/particle_effect/smoke/chem", 10);
  dose(holder, t, range, "breathe in the smoke");
}
/** The arm becomes something else (burning green, chilling green) */
function replaceArm(user: Mob, path: string, okMessage: string, failMessage: string) {
  if (!(user instanceof Living)) return;
  const hand = user.activeHand === 0 ? "l_arm" : "r_arm";
  const held = user.getActiveHeld();
  if (held) {
    user.unequip(held, true);
    held.forceMove(user.getTurf());
  }
  const thing = world.spawn<Item>(path, user.getTurf());
  if (!user.putInHands(thing)) {
    thing.qdel();
    user.visibleMessage(failMessage);
  } else user.visibleMessage(okMessage);
  user.emote("scream");
  user.applyDamage(30, "burn", hand);
}

export class BurningExtract extends ActivatedExtract {
  override type = "/obj/item/slimecross/burning";
  readonly sound = "sound/magic/fireball.ogg";
  doEffect(user: Mob): void | "keep" {
    const t = user.getTurf();
    if (!t) return "keep";
    const n = e(this.name);
    switch (this.variant) {
      case "grey": {
        const s = world.spawn<Slime>("/mob/living/simple_animal/slime", t);
        s.setColour("grey");
        s.visibleMessage(`<span class='danger'>A baby slime emerges from ${n}, and it nuzzles ${e(user.name)} before burbling hungrily!</span>`);
        s.friends.set(user, 20);
        s.bodytemperature = 673.15;
        s.nutrition = s.hungerNutrition();
        return;
      }
      case "orange":
        user.visibleMessage(`<span class='danger'>${n} boils over with a caustic gas!</span>`);
        return chemSmoke(t, { "/datum/reagent/consumable/condensedcapsaicin": 100 }, 7);
      case "purple":
        user.visibleMessage(`<span class='notice'>${n} fills with a bubbling liquid!</span>`);
        world.spawn("/obj/item/slimecrossbeaker/autoinjector/slimestimulant", t);
        return;
      case "blue":
        user.visibleMessage(`<span class='danger'>${n} flash-freezes the area!</span>`);
        for (const x of turfsAround(t, 3)) (x as Turf & { makeWet?(l: number, ds: number): void }).makeWet?.(3, 10);
        for (const m of near(t, 5)) if (m instanceof Carbon && m !== user) {
          m.bodytemperature = 270;
          m.toChat("<span class='danger'>You feel a chill run down your spine, and the floor feels a bit slippery with frost...</span>");
        }
        return;
      case "metal":
        for (const w of turfsAround(t, 1)) if (w.isType("/turf/closed/wall") && !w.isType("/turf/closed/indestructible")) {
          (w as Turf & { dismantleWall?(devastated?: boolean): void }).dismantleWall?.(true) ?? w.changeTurf("/turf/open/floor/plating");
          w.playSound("sound/effects/break_stone.ogg", 50, true);
        }
        user.visibleMessage(`<span class='danger'>${n} pulses violently, and shatters the walls around it!</span>`);
        return;
      case "yellow":
        user.visibleMessage(`<span class='danger'>${n} explodes into an electrical field!</span>`);
        t.playSound("sound/weapons/zapbang.ogg", 50, true);
        for (const m of near(t, 4)) if (m !== user) {
          if (m instanceof Carbon) {
            m.adjustFireLoss(25);
            m.paralyze(40);
          } else m.adjustFireLoss(25);
          m.toChat("<span class='danger'>You feel a sharp electrical pulse!</span>");
        }
        return;
      case "darkpurple":
        user.visibleMessage(`<span class='danger'>${n} sublimates into a cloud of plasma!</span>`);
        spawnAir(t, "plasma", 60, 293.15);
        return;
      case "darkblue":
        user.visibleMessage(`<span class='danger'>${n} releases a burst of chilling smoke!</span>`);
        if (user instanceof Carbon) user.reagents.add("/datum/reagent/medicine/cryoxadone", 10);
        return chemSmoke(t, { "/datum/reagent/consumable/frostoil": 40 }, 7);
      case "silver": {
        const spots = turfsAround(t, 1).filter((x) => !x.density);
        for (let i = rand(3, 6); i > 0; i--) {
          const food = world.spawn<Item & { reagents?: Reagents }>(randomFoodPath(), pick(spots));
          food.reagents?.add("/datum/reagent/toxin/slimejelly", 5);
          if (prob(50)) food.desc = `${food.desc ?? ""} It smells strange...`;
        }
        user.visibleMessage(`<span class='danger'>${n} produces a few pieces of food!</span>`);
        return;
      }
      case "bluespace":
        user.visibleMessage(`<span class='danger'>${n} sparks, and lets off a shockwave of bluespace energy!</span>`);
        for (const m of near(t, 1)) if (m !== user) {
          const mt = m.getTurf();
          if (mt) doTeleport(m, mt, { precision: 6, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE }); // Somewhere between the effectiveness of fake and real BS crystal
          const landed = m.getTurf();
          if (landed) world.spawn("/obj/effect/particle_effect/sparks", landed);
          m.playSound("sparks", 50, true);
        }
        return;
      case "sepia":
        user.visibleMessage(`<span class='notice'>${n} shapes itself into a camera!</span>`);
        world.spawn("/obj/item/camera/rewind", t);
        return;
      case "cerulean":
        user.visibleMessage(`<span class='notice'>${n} produces a potion!</span>`);
        world.spawn("/obj/item/slimepotion/extract_cloner", t);
        return;
      case "pyrite":
        user.visibleMessage(`<span class='danger'>${n} releases a colorful wave of energy, which shatters the lights!</span>`);
        for (const x of t.area.turfs) for (const c of x.contents) if (c instanceof Light) c.breakLightTube();
        return;
      case "red":
        user.visibleMessage(`<span class='danger'>${n} pulses a hazy red aura for a moment, which wraps around ${e(user.name)}!</span>`);
        for (const s of world.mobsInView(t, 7)) {
          if (!(s instanceof Slime)) continue;
          const f = s.friends.get(user);
          s.friends.clear();
          if (f) s.friends.set(user, f);
          s.rabid = true;
          s.visibleMessage(`<span class='danger'>The ${e(s.name)} is driven into a dangerous frenzy!</span>`);
        }
        return;
      case "green":
        replaceArm(user, "/obj/item/melee/arm_blade/slime", `<span class='danger'>${n} sublimates the flesh around ${e(user.name)}'s arm, transforming the bone into a gruesome blade!</span>`, `<span class='warning'>${n} melts onto ${e(user.name)}'s arm, boiling the flesh horribly!</span>`);
        return;
      case "pink":
        user.visibleMessage(`<span class='notice'>${n} shrinks into a small, gel-filled pellet!</span>`);
        world.spawn("/obj/item/slimecrossbeaker/pax", t);
        return;
      case "gold":
        user.visibleMessage(`<span class='danger'>${n} shudders violently, and summons an army for ${e(user.name)}!</span>`);
        chemicalMobSpawn(new Reagents(1, t), 3, "Burning Gold Slime", 1, `ref${user.id}`);
        return;
      case "oil":
        user.visibleMessage(`<span class='warning'>${e(user.name)} activates ${n}. It's going to explode!</span>`, "<span class='danger'>You activate it. It crackles in anticipation</span>", undefined, user);
        this.addTimer(() => {
          const here = this.getTurf();
          if (here) {
            here.playSound("sound/effects/explosion2.ogg", 200, true);
            for (const m of near(here, 2)) {
              world.spawn("/obj/effect/temp_visual/explosion", m.getTurf());
              m.exAct(2);
            }
          }
          this.qdel();
        }, 50);
        return "keep";
      case "black":
        if (!(user instanceof Living)) return "keep";
        user.visibleMessage(`<span class='danger'>${n} absorbs ${e(user.name)}, transforming them into a slime!</span>`);
        {
          const S = createSpell<SlimeForm>("/obj/effect/proc_holder/spell/targeted/shapeshift/slimeform");
          S.removeOnRestore = true;
          mindAddSpell(user, S);
          S.cast([user], user);
        }
        return;
      case "lightpink":
        user.visibleMessage(`<span class='danger'>${n} lets off a hypnotizing pink glow!</span>`);
        for (const m of world.mobsInView(t, 7)) if (m instanceof Carbon) m.reagents.add("/datum/reagent/pax", 5);
        return;
      case "adamantine":
        user.visibleMessage(`<span class='notice'>${n} crystallizes into a large shield!</span>`);
        world.spawn("/obj/item/twohanded/required/adamantineshield", t);
        return;
      case "rainbow":
        user.visibleMessage(`<span class='notice'>${n} flattens into a glowing rainbow blade.</span>`);
        world.spawn("/obj/item/kitchen/knife/rainbowknife", t);
        return;
    }
  }
}

export class ChillingExtract extends ActivatedExtract {
  override type = "/obj/item/slimecross/chilling";
  readonly sound = "sound/effects/glassbr1.ogg";
  allies = new Set<Living>();
  active = false;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (this.variant !== "bluespace" && this.variant !== "sepia") return;
    if (!proximity || !(target instanceof Living) || this.active) return;
    if (this.allies.delete(target)) user.toChat(`<span class='notice'>You unlink ${e(this.name)} with ${e(target.name)}.</span>`);
    else {
      this.allies.add(target);
      user.toChat(`<span class='notice'>You link ${e(this.name)} with ${e(target.name)}.</span>`);
    }
  }
  doEffect(user: Mob): void | "keep" {
    const t = user.getTurf();
    if (!t) return "keep";
    const n = e(this.name);
    const area = t.area;
    const outdoors = !!(resolvedVars(area.type).outdoors);
    switch (this.variant) {
      case "grey":
        user.visibleMessage(`<span class='notice'>${n} produces a few small, grey cubes</span>`);
        for (let i = 0; i < 3; i++) world.spawn("/obj/item/barriercube", t);
        return;
      case "orange":
        user.visibleMessage(`<span class='danger'>${n} shatters, and lets out a jet of heat!</span>`);
        for (const x of turfsAround(t, 2)) if (Math.max(Math.abs(x.x - t.x), Math.abs(x.y - t.y)) > 1 && !x.density) world.spawn("/obj/effect/hotspot", x);
        return;
      case "purple":
        if (outdoors) return user.toChat(`<span class='warning'>${n} can't affect such a large area.</span>`), "keep";
        user.visibleMessage(`<span class='notice'>${n} shatters, and a healing aura fills the room briefly.</span>`);
        for (const m of world.mobs) if (m instanceof Carbon && m.getTurf()?.area === area) m.reagents.add("/datum/reagent/medicine/regen_jelly", 10);
        return;
      case "blue":
        user.visibleMessage(`<span class='notice'>${n} cracks, and spills out a liquid goo, which reforms into a mask!</span>`);
        world.spawn("/obj/item/clothing/mask/nobreath", t);
        return;
      case "metal":
        user.visibleMessage(`<span class='danger'>${n} melts like quicksilver, and surrounds ${e(user.name)} in a wall!</span>`);
        for (const x of turfsAround(t, 1)) if (x !== t) world.spawn("/obj/effect/forcefield/slimewall", x);
        return;
      case "yellow":
        user.visibleMessage(`<span class='notice'>${n} shatters, and a the air suddenly feels charged for a moment.</span>`);
        for (const x of area.turfs) for (const C of x.contents) if (C instanceof Apc && C.cell) C.cell.charge = Math.min(C.cell.charge + C.cell.maxcharge / 2, C.cell.maxcharge);
        return;
      case "darkpurple": {
        if (outdoors) return user.toChat(`<span class='warning'>${n} can't affect such a large area.</span>`), "keep";
        let filtered = false;
        for (const x of area.turfs) {
          const air = airOf(x);
          if (!air) continue;
          if (air.get("plasma")) {
            air.set("plasma", 0);
            airUpdate(x);
          }
          filtered = true;
        }
        user.visibleMessage(filtered ? `<span class='notice'>Cracks spread throughout ${n}, and some air is sucked in!</span>` : `<span class='notice'>${n} cracks, but nothing happens.</span>`);
        return;
      }
      case "darkblue":
        if (user instanceof Living) {
          user.visibleMessage(`<span class='notice'>${n} freezes over ${e(user.name)}'s entire body!</span>`);
          applyStatus(user, "frozenstasis");
        }
        return;
      case "silver":
        user.visibleMessage(`<span class='notice'>${n} crumbles into icy powder, leaving behind several emergency food supplies!</span>`);
        for (let i = rand(5, 10); i > 0; i--) world.spawn("/obj/item/reagent_containers/food/snacks/rationpack", t);
        return;
      case "bluespace":
        return void this.recall(user);
      case "sepia": {
        user.visibleMessage(`<span class='warning'>${n} shatters, freezing time itself!</span>`);
        if (user instanceof Living) this.allies.delete(user);
        const stop = world.spawn("/obj/effect/timestop", t) as Atom & { immune?: Set<Atom> | Atom[] };
        const immune = [...this.allies];
        if (Array.isArray(stop.immune)) stop.immune.push(...immune);
        else if (stop.immune instanceof Set) for (const a of immune) stop.immune.add(a);
        return;
      }
      case "cerulean":
        if (user instanceof Living) {
          user.visibleMessage(`<span class='warning'>${n} creaks and shifts into a clone of ${e(user.name)}!</span>`);
          applyStatus(user, "slime_clone");
        }
        return;
      case "pyrite":
        user.visibleMessage(`<span class='notice'>${n} crystallizes into a pair of spectacles!</span>`);
        world.spawn("/obj/item/clothing/glasses/prism_glasses", t);
        return;
      case "red": {
        let found = false;
        for (const s of world.mobsInView(t, 7)) if (s instanceof Slime) {
          found = true;
          s.docile = true;
        }
        user.visibleMessage(found ? `<span class='notice'>${n} lets out a peaceful ring as it shatters, and nearby slimes seem calm.</span>` : `<span class='notice'>${n} lets out a peaceful ring as it shatters, but nothing happens...</span>`);
        return;
      }
      case "green":
        replaceArm(user, "/obj/item/gun/magic/bloodchill", `<span class='danger'>${n} chills and snaps off the front of the bone on ${e(user.name)}'s arm, leaving behind a strange, gun-like structure!</span>`, `<span class='warning'>${n} flash-freezes ${e(user.name)}'s arm, cracking the flesh horribly!</span>`);
        return;
      case "pink":
        user.visibleMessage(`<span class='notice'>${n} cracks like an egg, and an adorable puppy comes tumbling out!</span>`);
        world.spawn("/mob/living/simple_animal/pet/dog/corgi/puppy/slime", t);
        return;
      case "gold":
        user.visibleMessage(`<span class='notice'>${n} lets off golden light as it melts and reforms into an egg-like device!</span>`);
        world.spawn("/obj/item/capturedevice", t);
        return;
      case "oil":
        user.visibleMessage(`<span class='danger'>${n} begins to shake with muted intensity!</span>`);
        this.addTimer(() => {
          explosion(this.getTurf(), -1, -1, 10, 0);
          this.qdel();
        }, 50);
        return "keep";
      case "black":
        if (user instanceof Human) {
          user.visibleMessage(`<span class='notice'>${n} crystallizes along ${e(user.name)}'s skin, turning into metallic scales!</span>`);
          const golems = [...GOLEMS.keys()].filter((g) => g !== "capitalist golem" && g !== "soviet golem");
          if (golems.length) user.setSpecies(pick(golems));
        }
        return;
      case "lightpink":
        user.visibleMessage(`<span class='notice'>${n} blooms into a beautiful flower!</span>`);
        world.spawn("/obj/item/clothing/head/peaceflower", t);
        return;
      case "adamantine":
        user.visibleMessage(`<span class='notice'>${n} creaks and breaks as it shifts into a heavy set of armor!</span>`);
        world.spawn("/obj/item/clothing/suit/armor/heavy/adamantine", t);
        return;
      case "rainbow":
        if (outdoors) return user.toChat(`<span class='warning'>${n} can't affect such a large area.</span>`), "keep";
        user.visibleMessage(`<span class='warning'>${n} reflects an array of dazzling colors and light, energy rushing to nearby doors!</span>`);
        for (const x of area.turfs) if (x.contents.some((c) => c.isType("/obj/machinery/door/airlock"))) world.spawn("/obj/effect/forcefield/slimewall/rainbow", x);
        return;
    }
  }
  /** Bluespace: ten seconds of charging, then the linked come home */
  async recall(user: Mob) {
    if (!this.allies.size) return user.toChat(`<span class='warning'>${e(this.name)} is not linked to anyone!</span>`);
    user.toChat(`<span class='notice'>You feel ${e(this.name)} pulse as it begins charging bluespace energies...</span>`);
    this.active = true;
    for (const m of this.allies) {
      const s = applyStatus(m, "slimerecall");
      if (s) s.data.target = user;
    }
    const ok = await user.doAfter(100, this);
    if (ok) user.toChat(`<span class='notice'>${e(this.name)} shatters as it tears a hole in reality, snatching the linked individuals from the void!</span>`);
    else user.toChat(`<span class='warning'>${e(this.name)} falls dark, dissolving into nothing as the energies fade away.</span>`);
    for (const m of this.allies) {
      const s = hasStatus(m, "slimerecall");
      if (s) {
        if (!ok) s.data.interrupted = true;
        removeStatus(m, "slimerecall");
      }
    }
    this.qdel();
  }
  override attackSelf(user: Mob) {
    // Bluespace keeps itself until the recall resolves
    if (this.variant === "bluespace") {
      if (!this.reagents!.has(PLASMA, 10)) return user.toChat("<span class='warning'>This extract needs to be full of plasma to activate!</span>");
      if (!this.allies.size) return user.toChat(`<span class='warning'>${e(this.name)} is not linked to anyone!</span>`);
      this.reagents!.remove(PLASMA, 10);
      user.toChat("<span class='notice'>You squeeze the extract, and it absorbs the plasma!</span>");
      this.playSound("sound/effects/bubbles.ogg", 50, true);
      this.playSound(this.sound, 50, true);
      void this.recall(user);
      return;
    }
    super.attackSelf(user);
  }
}
/** slimerecall: when it ends uninterrupted, you're pulled to whoever charged the extract */
defineStatus({
  id: "slimerecall",
  duration: -1,
  apply(s) {
    s.owner.toChat("<span class='danger'>You feel a sudden tug from an unknown force, and feel a pull to bluespace!</span>");
    s.owner.toChat("<span class='notice'>Resist if you wish avoid the force!</span>");
  },
  remove(s) {
    const target = s.data.target as Mob | undefined;
    if (s.data.interrupted || !target || target.destroyed) return;
    const t = target.getTurf();
    if (!t) return;
    s.owner.toChat("<span class='danger'>You are sucked back to your linked source!</span>");
    doSparks(3, s.owner);
    s.owner.forceMove(t);
  },
});
world.events.on("resist", (m: Mob, out: { handled: boolean }) => {
  if (!(m instanceof Living)) return;
  const s = hasStatus(m, "slimerecall");
  if (!s) return;
  out.handled = true;
  m.visibleMessage(`<span class='warning'>${e(m.name)} resists the pull!</span>`, "<span class='notice'>You resist the pull to bluespace.</span>", undefined, m);
  s.data.interrupted = true;
  removeStatus(m, "slimerecall");
});

export class ChargedExtract extends ActivatedExtract {
  override type = "/obj/item/slimecross/charged";
  readonly sound = "sound/effects/light_flicker.ogg";
  spawned = 0;
  doEffect(user: Mob): void | "keep" {
    const t = user.getTurf();
    if (!t) return "keep";
    const n = e(this.name);
    const potion = (path: string) => {
      world.spawn(path, t);
      user.visibleMessage(`<span class='notice'>${n} distills into a potion!</span>`);
    };
    switch (this.variant) {
      case "grey": return potion("/obj/item/slimepotion/slime_reviver");
      case "orange":
        for (const x of turfsAround(t, 5)) if (!x.density && !x.contents.some((c) => c.isType("/obj/effect/hotspot"))) world.spawn("/obj/effect/hotspot", x);
        return;
      case "purple":
        world.spawn("/obj/item/slimecrossbeaker/omnizine", t);
        user.visibleMessage(`<span class='notice'>${n} sparks, and floods with a regenerative solution!</span>`);
        return;
      case "blue": return potion("/obj/item/slimepotion/slime/chargedstabilizer");
      case "metal":
        world.spawn("/obj/item/stack/sheet/metal", t, { amount: 25 });
        world.spawn("/obj/item/stack/sheet/plasteel", t, { amount: 10 });
        user.visibleMessage(`<span class='notice'>${n} grows into a plethora of metals!</span>`);
        return;
      case "yellow":
        world.spawn("/obj/item/stock_parts/cell/high/slime/hypercharged", t);
        user.visibleMessage(`<span class='notice'>${n} sparks violently, and swells with electric power!</span>`);
        return;
      case "darkpurple":
        world.spawn("/obj/item/stack/sheet/mineral/plasma", t, { amount: 10 });
        user.visibleMessage(`<span class='notice'>${n} produces a large amount of plasma!</span>`);
        return;
      case "darkblue": return potion("/obj/item/slimepotion/spaceproof");
      case "silver":
        world.spawn("/obj/item/reagent_containers/food/snacks/store/cake/slimecake", t);
        for (let i = 0; i < 10; i++) world.spawn(randomDrinkPath(), t);
        user.visibleMessage(`<span class='notice'>${n} produces a party's worth of cake and drinks!</span>`);
        return;
      case "bluespace":
        world.spawn("/obj/item/stack/sheet/bluespace_crystal", t, { amount: 10 });
        user.visibleMessage(`<span class='notice'>${n} produces several sheets of polycrystal!</span>`);
        return;
      case "sepia":
        world.spawn("/obj/item/camera/spooky", t);
        user.visibleMessage(`<span class='notice'>${n} flickers in a strange, ethereal manner, and produces a camera!</span>`);
        return;
      case "cerulean": return potion("/obj/item/slimepotion/enhancer/max");
      case "pyrite":
        world.spawn("/obj/item/stack/sheet/mineral/bananium", t, { amount: 10 });
        user.visibleMessage(`<span class='warning'>${n} solidifies with a horrifying banana stench!</span>`);
        return;
      case "red": return potion("/obj/item/slimepotion/lavaproof");
      case "green": {
        if (!(user instanceof Human)) return user.toChat("<span class='warning'>You must be a humanoid to use this!</span>"), "keep";
        const options = allSpecies().filter((s) => s.id === "jelly" || /slime|luminescent|stargazer|jelly/.test(s.id)).map((s) => ({ id: s.id, name: s.name }));
        if (!options.length) return user.toChat("<span class='warning'>Nothing happens.</span>"), "keep";
        user.client?.openWindow({ id: `picker:chargedgreen${this.id}`, kind: "picker", title: "Choose your slime subspecies.", width: 300, height: 240, data: { ui: "chargedgreen", action: "pick", arg: "choice", extra: { extract: this.id }, options } });
        return "keep";
      }
      case "pink": return potion("/obj/item/slimepotion/lovepotion");
      case "gold":
        user.visibleMessage(`<span class='warning'>${n} starts shuddering violently!</span>`);
        this.addTimer(() => this.goldPulse(), 50);
        return "keep";
      case "oil":
        user.visibleMessage(`<span class='danger'>${n} begins to shake with rapidly increasing force!</span>`);
        this.addTimer(() => {
          explosion(this.getTurf(), 2, 3, 4);
          this.qdel();
        }, 50);
        return "keep";
      case "black": {
        if (!(user instanceof Human)) return user.toChat("<span class='warning'>You have to be able to have a species to get your species changed.</span>"), "keep";
        const allowed = allSpecies().filter((s) => {
          const p = subtypesOf("/datum/species").find((x) => resolvedVars(x).id === s.id);
          return p && Number(resolvedVars(p).changesourceFlags ?? 0) & 32;
        });
        if (allowed.length) {
          user.setSpecies(pick(allowed).id);
          user.toChat("<span class='danger'>You feel very different!</span>");
        }
        return;
      }
      case "lightpink": return potion("/obj/item/slimepotion/peacepotion");
      case "adamantine": {
        user.visibleMessage(`<span class='notice'>${n} produces a fully formed golem shell!</span>`);
        const spawner = world.spawn<Atom & { setup?(species: string, creator: Living | null): void }>("/obj/effect/mob_spawn/human/golem/servant", t);
        spawner.setup?.("adamantine golem", user instanceof Living ? user : null);
        return;
      }
      case "rainbow":
        user.visibleMessage(`<span class='warning'>${n} swells and splits into three new slimes!</span>`);
        for (let i = 0; i < 3; i++) world.spawn<Slime>("/mob/living/simple_animal/slime", t).setColour(pick(SLIME_COLOURS));
        return;
    }
  }
  /** Gold: a new creature every two seconds, ten in all */
  goldPulse() {
    if (this.destroyed) return;
    const t = this.getTurf();
    if (!t) return;
    this.visibleMessage(`<span class='warning'>${e(this.name)} lets off a spark, and produces a living creature!</span>`);
    doSparks(2, t);
    chemicalMobSpawn(new Reagents(1, t), 1, "Charged Gold Slime", 1);
    if (++this.spawned >= 10) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} collapses into a puddle of goo.</span>`);
      return void this.qdel();
    }
    this.addTimer(() => this.goldPulse(), 20);
  }
}
registerUI("chargedgreen", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const x = world.atoms.get(Number(extra.extract));
  const h = p.mob;
  if (!(x instanceof ChargedExtract) || !(h instanceof Human) || !h.holds(x) || h.incapacitated()) return;
  const id = String(params.choice ?? "");
  if (!allSpecies().some((s) => s.id === id)) return;
  h.setSpecies(id);
  h.visibleMessage(`<span class='warning'>${e(h.name)} suddenly shifts form as ${e(x.name)} dissolves into their skin!</span>`);
  x.qdel();
});

// ---- the potions (_potions.dm) ----
export class ExtractCloner extends Item {
  override type = "/obj/item/slimepotion/extract_cloner";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof SlimeCross || (target instanceof SlimeExtract && target.recurring)) return user.toChat(`<span class='warning'>${e(target.name)} is too complex for the potion to clone!</span>`);
    if (!(target instanceof SlimeExtract)) return;
    const c = world.spawn<SlimeExtract>(target.type, target.getTurf());
    c.uses = target.uses;
    user.toChat(`<span class='notice'>You pour the potion onto ${e(target.name)}, and the fluid solidifies into a copy of it!</span>`);
    this.qdel();
  }
}
abstract class FeedPotion extends Item {
  abstract feedTime: number;
  abstract check(m: Living, user: Mob): boolean;
  abstract apply(m: Living, user: Mob): void;
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Living) || target.stat === Stat.Dead || !this.check(target, user)) return false;
    void (async () => {
      if (!(await user.doAfter(this.feedTime, target))) return;
      this.apply(target, user);
      this.qdel();
    })();
    return true;
  }
}
export class PeacePotion extends FeedPotion {
  override type = "/obj/item/slimepotion/peacepotion";
  feedTime = 100;
  check(m: Living, user: Mob) {
    if (m.isType("/mob/living/simple_animal/hostile/megafauna")) return user.toChat("<span class='warning'>The pacification potion does not work on beings of pure evil!</span>"), false;
    if (m !== user) m.visibleMessage(`<span class='danger'>${e(user.name)} starts to feed ${e(m.name)} a pacification potion!</span>`, `<span class='userdanger'>${e(user.name)} starts to feed you a pacification!</span>`, undefined, m);
    else m.visibleMessage(`<span class='danger'>${e(user.name)} starts to drink the pacification potion!</span>`, "<span class='danger'>You start to drink the pacification potion!</span>", undefined, m);
    return true;
  }
  apply(m: Living, user: Mob) {
    user.toChat(m !== user ? `<span class='notice'>You feed ${e(m.name)} the pacification potion!</span>` : "<span class='warning'>You drink the pacification potion!</span>");
    if (m instanceof SimpleAnimal) m.traits.add(Trait.Pacifism);
    else if (m instanceof Human) gainTrauma(m, "/datum/brain_trauma/severe/pacifism", TRAUMA_RESILIENCE_SURGERY);
  }
}
export class LovePotion extends FeedPotion {
  override type = "/obj/item/slimepotion/lovepotion";
  feedTime = 50;
  check(m: Living, user: Mob) {
    if (m.isType("/mob/living/simple_animal/hostile/megafauna")) return user.toChat("<span class='warning'>The love potion does not work on beings of pure evil!</span>"), false;
    if (m === user) return user.toChat("<span class='warning'>You can't drink the love potion. What are you, a narcissist?</span>"), false;
    if (hasStatus(m, "in_love")) return user.toChat(`<span class='warning'>${e(m.name)} is already lovestruck!</span>`), false;
    m.visibleMessage(`<span class='danger'>${e(user.name)} starts to feed ${e(m.name)} a love potion!</span>`, `<span class='userdanger'>${e(user.name)} starts to feed you a love potion!</span>`, undefined, m);
    return true;
  }
  apply(m: Living, user: Mob) {
    user.toChat(`<span class='notice'>You feed ${e(m.name)} the love potion!</span>`);
    m.toChat(`<span class='notice'>You develop feelings for ${e(user.name)}, and anyone they like.</span>`);
    const f = (m as Living & { faction?: string[] }).faction;
    if (f && !f.includes(`ref${user.id}`)) f.push(`ref${user.id}`);
    applyStatus(m, "in_love", user);
  }
}
defineStatus({
  id: "in_love",
  duration: -1,
  alert: "in_love",
  apply(s, date) {
    s.data.date = date;
  },
  tick(s) {
    const date = s.data.date as Mob | undefined;
    if (!date || date.destroyed) return;
    if (prob(10) && world.mobsInView(s.owner, 7).includes(date)) s.owner.emote(pick(["blush", "smile"]));
  },
});
abstract class CoatingPotion extends Item {
  uses = 2;
  abstract coat(target: Item, user: Mob): boolean;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!this.uses) return void this.qdel();
    if (!proximity || !(target instanceof Item)) return;
    if (!this.coat(target, user)) return;
    this.uses--;
    if (!this.uses) this.qdel();
  }
}
export class SpaceproofPotion extends CoatingPotion {
  override type = "/obj/item/slimepotion/spaceproof";
  coat(c: Item, user: Mob) {
    if (!c.isType("/obj/item/clothing")) return user.toChat("<span class='warning'>The potion can only be used on clothing!</span>"), false;
    const cl = c as Item & { minColdProtectionTemperature?: number; clothingFlags?: number };
    if (cl.minColdProtectionTemperature === 2 && (cl.clothingFlags ?? 0) & 4) return user.toChat(`<span class='warning'>The ${e(c.name)} is already pressure-resistant!</span>`), false;
    user.toChat(`<span class='notice'>You slather the blue gunk over the ${e(c.name)}, making it airtight.</span>`);
    c.name = `pressure-resistant ${c.name}`;
    c.color = "#000080";
    cl.minColdProtectionTemperature = 2;
    cl.clothingFlags = (cl.clothingFlags ?? 0) | 4;
    return true;
  }
}
export class LavaproofPotion extends CoatingPotion {
  override type = "/obj/item/slimepotion/lavaproof";
  coat(c: Item, user: Mob) {
    user.toChat(`<span class='notice'>You slather the red gunk over the ${e(c.name)}, making it lavaproof.</span>`);
    c.name = `lavaproof ${c.name}`;
    c.color = "#800000";
    (c as Item & { lavaproof?: boolean }).lavaproof = true;
    return true;
  }
}
export class SlimeReviver extends Item {
  override type = "/obj/item/slimepotion/slime_reviver";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Slime)) return user.toChat("<span class='warning'>The potion only works on slimes!</span>"), false;
    if (target.stat !== Stat.Dead) return user.toChat("<span class='warning'>The slime is still alive!</span>"), true;
    if (target.maxHealth <= 0) return user.toChat("<span class='warning'>The slime is too unstable to return!</span>"), true;
    target.revive(true);
    target.visibleMessage(`<span class='notice'>${e(target.name)} is filled with renewed vigor and blinks awake!</span>`);
    target.maxHealth -= 10;
    target.adjustBruteLoss(10);
    this.qdel();
    return true;
  }
}
export class ChargedStabilizer extends Item {
  override type = "/obj/item/slimepotion/slime/chargedstabilizer";
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Slime)) return user.toChat("<span class='warning'>The stabilizer only works on slimes!</span>"), false;
    if (target.stat) return user.toChat("<span class='warning'>The slime is dead!</span>"), true;
    if (target.mutationChance === 0) return user.toChat("<span class='warning'>The slime already has no chance of mutating!</span>"), true;
    user.toChat("<span class='notice'>You feed the slime the omnistabilizer. It will not mutate this cycle!</span>");
    target.mutationChance = 0;
    this.qdel();
    return true;
  }
}

// ---- the weapons (_weapons.dm) ----
export class SlimeBoneblade extends Item {
  override type = "/obj/item/melee/arm_blade/slime";
  override attack(target: Mob, user: Mob) {
    const r = super.attack(target, user);
    if (prob(20)) user.emote("scream");
    return r;
  }
}
world.events.on("itemUnequipped", (item: Item) => {
  // The boneblade and the blood chiller are part of your arm; once off, they're gone
  if (item instanceof SlimeBoneblade || item.isType("/obj/item/gun/magic/bloodchill")) item.addTimer(() => item.destroyed || item.qdel(), 0);
});
export class RainbowKnife extends KitchenKnife {
  override type = "/obj/item/kitchen/knife/rainbowknife";
  override attack(target: Mob, user: Mob) {
    if (target instanceof Living) {
      const kind = pick(["brute", "fire", "tox", "oxy", "clone"] as const);
      this.damtype = kind;
      this.hitsound = { brute: "sound/weapons/bladeslice.ogg", fire: "sound/weapons/sear.ogg", tox: "sound/weapons/pierce.ogg", oxy: "sound/effects/space_wind.ogg", clone: "sound/items/geiger/ext1.ogg" }[kind];
    }
    return super.attack(target, user);
  }
}
/** The blood chiller's globules slow whoever they hit */
export class BloodchillBolt extends Projectile {
  override type = "/obj/item/projectile/magic/bloodchill";
  override nodamage = true;
  override onHit(target: Atom) {
    if (target instanceof Living) applyStatus(target, "bloodchill");
  }
}
defineStatus({
  id: "bloodchill",
  duration: 100,
  alert: "bloodchill",
  apply(s) {
    s.owner.toChat("<span class='warning'>You feel a chill run through your veins!</span>");
  },
});
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  if (hasStatus(h, "bloodchill")) out.delay += 3;
});

// ---- processing: recurring, industrial and beakers tick once a second ----
class CrossbreedSubsystem extends Subsystem {
  override name = "crossbreeding";
  override wait = 10;
  override priority = 20;
  override fire() {
    for (const a of crossAtoms) {
      if (a.destroyed) crossAtoms.delete(a);
      else a.tick();
    }
  }
}
Master.add(new CrossbreedSubsystem());
registerType("/obj/item/slimecross", SlimeCross);
registerType("/obj/item/slimecrossbeaker", SlimeCrossBeaker);
registerType("/obj/item/slimecross/reproductive", ReproductiveExtract);
registerType("/obj/item/slimecross/recurring", RecurringExtract);
registerType("/obj/item/slimecross/selfsustaining", SelfSustainingExtract);
registerType("/obj/item/autoslime", Autoslime);
registerType("/obj/item/slimecross/industrial", IndustrialExtract);
registerType("/obj/item/slimecross/prismatic", PrismaticExtract);
registerType("/obj/item/slimecross/burning", BurningExtract);
registerType("/obj/item/slimecross/chilling", ChillingExtract);
registerType("/obj/item/slimecross/charged", ChargedExtract);
registerType("/obj/item/slimepotion/extract_cloner", ExtractCloner);
registerType("/obj/item/slimepotion/peacepotion", PeacePotion);
registerType("/obj/item/slimepotion/lovepotion", LovePotion);
registerType("/obj/item/slimepotion/spaceproof", SpaceproofPotion);
registerType("/obj/item/slimepotion/lavaproof", LavaproofPotion);
registerType("/obj/item/slimepotion/slime_reviver", SlimeReviver);
registerType("/obj/item/slimepotion/slime/chargedstabilizer", ChargedStabilizer);
registerType("/obj/item/melee/arm_blade/slime", SlimeBoneblade);
registerType("/obj/item/kitchen/knife/rainbowknife", RainbowKnife);
registerType("/obj/item/projectile/magic/bloodchill", BloodchillBolt);
