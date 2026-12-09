// Slime crossbreeding, part two. Ported from research/xenobiology/crossbreeding: regenerative.dm, consuming.dm
// (and the slime cookies), stabilized.dm, _misc.dm, _clothing.dm, _mobs.dm and _status_effects.dm.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { Snack } from "../reagents/containers";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { Structure, Closet } from "../objects/structures";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { SimpleAnimal, HostileAnimal } from "../mobs/simple";
import { Slime, SLIME_COLOURS } from "../mobs/slime";
import { Projectile } from "../combat/weapons";
import { Clothing } from "../items/items";
import { explosion } from "../explosion";
import { doTeleport, findSafeTurf, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { doSparks } from "../effects/effects";
import { defineStatus, applyStatus, hasStatus, removeStatus, statusEffects, type StatusEffect } from "../status_effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { SlimeCross } from "./crossbreeding";
import { Subsystem, Master } from "../../controllers/master";
import { dnaOf, applyDna, type Dna } from "../antag/changeling";
import { randomName } from "../mobs/human";

const e = escapeHtml;
const playerOf = (m: Mob) => [...world.players].find((p) => p.mob === m) ?? null;
const rgb = () => `#${[0, 0, 0].map(() => rand(0, 255).toString(16).padStart(2, "0")).join("")}`;
const ARMOR_KINDS = ["melee", "bullet", "laser", "energy", "bomb"];
function addArmor(h: Living, n: number) {
  if (!(h instanceof Human)) return;
  for (const k of ARMOR_KINDS) h.armorMods[k] = (h.armorMods[k] ?? 0) + n;
}

// ---- regenerative: a legion core with a twist ----
export class RegenerativeExtract extends SlimeCross {
  override type = "/obj/item/slimecross/regenerative";
  /** Bluespace remembers where it was made */
  home: Turf | null = null;
  override initialize() {
    super.initialize();
    if (this.variant === "bluespace") this.home = this.getTurf();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !(target instanceof Living)) return;
    this.apply(target, user);
  }
  apply(h: Living, user: Mob) {
    if (h.stat === Stat.Dead) return user.toChat(`<span class='warning'>${e(this.name)} will not work on the dead!</span>`);
    if (h !== user) user.visibleMessage(`<span class='notice'>${e(user.name)} crushes the ${e(this.name)} over ${e(h.name)}, the milky goo quickly regenerating all of their injuries!</span>`, `<span class='notice'>You squeeze the ${e(this.name)}, and it bursts over ${e(h.name)}, the milky goo regenerating their injuries.</span>`, undefined, user);
    else user.visibleMessage(`<span class='notice'>${e(user.name)} crushes the ${e(this.name)} over themselves, the milky goo quickly regenerating all of their injuries!</span>`, `<span class='notice'>You squeeze the ${e(this.name)}, and it bursts in your hand, splashing you with milky goo which quickly regenerates your injuries!</span>`, undefined, user);
    this.before(h, user);
    h.revive(true);
    this.after(h, user);
    h.playSound("sound/effects/splat.ogg", 40, true);
    this.qdel();
  }
  before(h: Living, _user: Mob) {
    const t = h.getTurf();
    if (!t) return;
    if (this.variant === "orange") {
      h.visibleMessage(`<span class='warning'>The ${e(this.name)} boils over!</span>`);
      for (const x of world.turfsInRange(t, 1)) if (!x.density && !x.contents.some((c) => c.isType("/obj/effect/hotspot"))) world.spawn("/obj/effect/hotspot", x);
    } else if (this.variant === "sepia") {
      h.toChat("<span class=notice>You try to forget how you feel.</span>");
      addDejavu(h, 1);
    } else if (this.variant === "black") {
      const dummy = world.spawn<Living>(h.type, t);
      h.toChat("<span class='notice'>The milky goo flows from your skin, forming an imperfect copy of you.</span>");
      if (h instanceof Human && dummy instanceof Human) {
        dummy.realName = dummy.name = h.realName;
        applyDna(dummy, dnaOf(h));
      }
      dummy.adjustBruteLoss(h.getBruteLoss());
      dummy.adjustFireLoss(h.getFireLoss());
      dummy.adjustToxLoss(h.toxLoss);
      dummy.adjustOxyLoss(200);
    }
  }
  after(h: Living, user: Mob) {
    const t = h.getTurf();
    switch (this.variant) {
      case "purple": if (h instanceof Carbon) h.reagents.add("/datum/reagent/medicine/regen_jelly", 10); return;
      case "blue":
        if (t) {
          (t as Turf & { makeWet?(l: number, ds: number): void }).makeWet?.(1, 10);
          h.visibleMessage("<span class='warning'>The milky goo in the extract gets all over the floor!</span>");
        }
        return;
      case "metal": {
        if (!t) return;
        h.visibleMessage(`<span class='warning'>The milky goo hardens and reshapes itself, encasing ${e(h.name)}!</span>`);
        const c = world.spawn<Closet>("/obj/structure/closet", t);
        c.name = "slimy closet";
        c.desc = "Looking closer, it seems to be made of a sort of solid, opaque, metal-like goo.";
        h.forceMove(c);
        return;
      }
      case "yellow": {
        const cells: (Atom & { charge: number; maxcharge: number })[] = [];
        const walk = (a: Atom) => {
          for (const c of a.contents) {
            const cc = c as Atom & { charge?: number; maxcharge?: number };
            if (c.isType("/obj/item/stock_parts/cell") && (cc.charge ?? 0) < (cc.maxcharge ?? 0)) cells.push(cc as Atom & { charge: number; maxcharge: number });
            walk(c);
          }
        };
        walk(h);
        if (cells.length) {
          const c = pick(cells);
          c.charge = c.maxcharge;
          h.toChat("<span class='notice'>You feel a strange electrical pulse, and one of your electrical items was recharged.</span>");
        }
        return;
      }
      case "darkpurple": {
        if (!(h instanceof Human)) return;
        let n = 0;
        for (const [path, slot] of [["/obj/item/clothing/shoes/sneakers/purple", "shoes"], ["/obj/item/clothing/under/color/lightpurple", "w_uniform"], ["/obj/item/clothing/gloves/color/purple", "gloves"], ["/obj/item/clothing/head/soft/purple", "head"]] as const) {
          if (h.slots[slot]) continue;
          const it = world.spawn<Item>(path, t);
          if (h.equipToSlot(it, slot)) n++;
          else it.qdel();
        }
        if (n) h.visibleMessage("<span class='notice'>The milky goo congeals into clothing!</span>");
        return;
      }
      case "darkblue": {
        if (!(h instanceof Human)) return;
        let any = false;
        for (const it of [h.slots.wear_suit, h.slots.head]) {
          if (!(it instanceof Clothing)) continue;
          any = true;
          it.name = `fireproofed ${it.name}`;
          it.color = "#000080";
          it.maxHeatProtectionTemperature = 35000;
        }
        if (any) h.visibleMessage(`<span class='notice'>Some of ${e(h.name)}'s clothing gets coated in the goo, and turns blue!</span>`);
        return;
      }
      case "silver":
        (h as Living & { nutrition?: number }).nutrition = 549;
        h.toChat("<span class='notice'>You feel satiated.</span>");
        return;
      case "bluespace":
        if (!this.home) return;
        h.visibleMessage(`<span class='warning'>${e(this.name)} disappears in a shower of sparks!</span>`, "<span class='danger'>The milky goo teleports you somewhere it remembers!</span>", undefined, h);
        doSparks(5, h);
        h.forceMove(this.home);
        doSparks(5, h);
        return;
      case "cerulean": {
        const copy = world.spawn<RegenerativeExtract>("/obj/item/slimecross/regenerative", user.getTurf());
        copy.name = this.name;
        copy.desc = this.desc;
        copy.color = this.color;
        user.putInHands(copy);
        user.toChat("<span class='notice'>Some of the milky goo congeals in your hand!</span>");
        return;
      }
      case "pyrite":
        h.visibleMessage(`<span class='warning'>The milky goo coating ${e(h.name)} leaves them a different color!</span>`);
        h.color = rgb();
        return;
      case "red":
        h.toChat("<span class='notice'>You feel... <i>faster.</i></span>");
        if (h instanceof Carbon) h.reagents.add("/datum/reagent/medicine/ephedrine", 3);
        return;
      case "green":
        if (h instanceof Slime) {
          h.visibleMessage(`<span class='warning'>The ${e(h.name)} suddenly changes color!</span>`);
          h.setColour(pick(SLIME_COLOURS));
        }
        if (h instanceof Human && /jelly|slime/.test(h.speciesId)) h.reagents.add("/datum/reagent/slime_toxin", 5);
        return;
      case "pink":
        h.toChat("<span class='notice'>You feel more calm.</span>");
        if (h instanceof Carbon) h.reagents.add("/datum/reagent/drug/krokodil", 4);
        return;
      case "gold": {
        const coin = world.spawn<Item>(pick(["/obj/item/coin/silver", "/obj/item/coin/iron", "/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/plasma", "/obj/item/coin/uranium"]), t);
        coin.playSound("sound/items/coinflip.ogg", 50, true);
        h.putInHands(coin);
        return;
      }
      case "oil":
        this.playSound("sound/weapons/flash.ogg", 100, true);
        for (const m of world.mobsInView(user, 7)) if (m instanceof Living) m.flashAct();
        return;
      case "lightpink":
        if (user instanceof Living && user !== h) {
          user.revive(true);
          user.toChat("<span class='notice'>Some of the milky goo sprays onto you, as well!</span>");
        }
        return;
      case "adamantine": applyStatus(h, "slimeskin"); return;
      case "rainbow": applyStatus(h, "rainbow_protection"); return;
    }
  }
}

// ---- dejavu: rewind to how you were ten seconds ago (the sepia extract and the rewind camera) ----
interface Dejavu { x: number; y: number; z: number; brute: number; burn: number; tox: number; oxy: number; clone: number; integrity: number; left: number }
const dejavus = new WeakMap<Atom, Dejavu>();
export function addDejavu(a: Atom, rewinds: number) {
  const t = a.getTurf();
  const l = a instanceof Living ? a : null;
  const d: Dejavu = { x: t?.x ?? 0, y: t?.y ?? 0, z: t?.z ?? 0, brute: l?.getBruteLoss() ?? 0, burn: l?.getFireLoss() ?? 0, tox: l?.toxLoss ?? 0, oxy: l?.oxyLoss ?? 0, clone: l?.cloneLoss ?? 0, integrity: (a as Structure).objIntegrity ?? 0, left: rewinds };
  dejavus.set(a, d);
  a.addTimer(() => rewind(a), 100);
}
function rewind(a: Atom) {
  const d = dejavus.get(a);
  if (!d || a.destroyed) return;
  if (a instanceof Mob) a.toChat("<span class=notice>You remember a time not so long ago...</span>");
  if (a instanceof Living) {
    a.adjustBruteLoss(d.brute - a.getBruteLoss(), false);
    a.adjustFireLoss(d.burn - a.getFireLoss(), false);
    a.adjustToxLoss(d.tox - a.toxLoss, false);
    a.adjustOxyLoss(d.oxy - a.oxyLoss, false);
    a.adjustCloneLoss(d.clone - a.cloneLoss);
  } else if (a instanceof Structure) a.objIntegrity = d.integrity;
  const t = world.turfAt(d.x, d.y, d.z);
  if (t && "forceMove" in a) (a as Movable).forceMove(t);
  d.left--;
  if (d.left > 0) a.addTimer(() => rewind(a), 100);
  else {
    if (a instanceof Mob) a.toChat("<span class=notice>But the memory falls out of your reach.</span>");
    dejavus.delete(a);
  }
}
export class RewindCamera extends Item {
  override type = "/obj/item/camera/rewind";
  used = false;
  override afterAttack(target: Atom, user: Mob) {
    if (this.used || !target.loc?.isTurf()) return;
    if (user === target) user.toChat("<span class=notice>You take a selfie!</span>");
    else {
      user.toChat(`<span class=notice>You take a photo with ${e(target.name)}!</span>`);
      if (target instanceof Mob) target.toChat(`<span class=notice>${e(user.name)} takes a photo with you!</span>`);
    }
    if (target instanceof Mob) target.toChat("<span class=notice>You'll remember this moment forever!</span>");
    this.used = true;
    addDejavu(target, 2);
    this.playSound("sound/items/polaroid1.ogg", 50, true);
  }
}

// ---- consuming: eats food, makes cookies ----
export class ConsumingExtract extends SlimeCross {
  override type = "/obj/item/slimecross/consuming";
  nutrimentEaten = 0;
  lastProduced = 0;
  override attackBy(item: Item, user: Mob) {
    if (!item.isType("/obj/item/reagent_containers/food/snacks")) return super.attackBy(item, user);
    if (Date.now() < this.lastProduced + 60_000) return user.toChat(`<span class='warning'>${e(this.name)} is still digesting after its last meal!</span>`), true;
    const n = (item as Item & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/consumable/nutriment") ?? 0;
    if (n) {
      this.nutrimentEaten += n;
      user.toChat(`<span class='notice'>${e(this.name)} opens up and swallows ${e(item.name)} whole!</span>`);
      if (user.holds(item)) user.unequip(item, true);
      item.qdel();
      this.playSound("sound/items/eatfood.ogg", 20, true);
    } else user.toChat(`<span class='warning'>${e(this.name)} burbles unhappily at the offering.</span>`);
    if (this.nutrimentEaten >= 10) {
      this.nutrimentEaten = 0;
      user.visibleMessage(`<span class='notice'>${e(this.name)} swells up and produces a small pile of cookies!</span>`);
      this.playSound("sound/effects/splat.ogg", 40, true);
      this.lastProduced = Date.now();
      const cookie = `/obj/item/slime_cookie/${this.variant}`;
      const count = this.variant === "cerulean" ? 3 : 5;
      for (let i = 0; i < count; i++) {
        const c = world.spawn<Item>(cookie, this.getTurf());
        c.pixelX = rand(-5, 5);
        c.pixelY = rand(-5, 5);
      }
    }
    return true;
  }
}
const COOKIE_DYES: [string, string][] = [["red dye", "#FF0000"], ["orange dye", "#FFA500"], ["yellow dye", "#FFFF00"], ["green dye", "#00FF00"], ["blue dye", "#0000FF"], ["indigo dye", "#4B0082"], ["violet dye", "#FF00FF"]];
export class SlimeCookie extends Item {
  override type = "/obj/item/slime_cookie";
  taste = "error";
  nutrition = 5;
  dye = "#FFFFFF";
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    const taste = v.taste;
    this.taste = typeof taste === "string" ? taste : String((taste as { $type?: string } | null)?.$type?.split("/").pop() ?? "something");
    if (this.isType("/obj/item/slime_cookie/pyrite")) {
      const [msg, col] = pick(COOKIE_DYES);
      this.taste += msg;
      this.dye = col;
    }
  }
  get variant() {
    return this.type.slice(this.type.lastIndexOf("/") + 1);
  }
  override attack(target: Mob, user: Mob) {
    if (!(target instanceof Living)) return false;
    void (async () => {
      if (target === user) target.visibleMessage(`<span class='notice'>${e(user.name)} eats ${e(this.name)}!</span>`, `<span class='notice'>You eat ${e(this.name)}.</span>`, undefined, target);
      else {
        target.visibleMessage(`<span class='danger'>${e(user.name)} tries to force ${e(target.name)} to eat ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} tries to force you to eat ${e(this.name)}!</span>`, undefined, target);
        if (!(await user.doAfter(20, target))) return;
        target.visibleMessage(`<span class='danger'>${e(user.name)} forces ${e(target.name)} to eat ${e(this.name)}!</span>`, `<span class='warning'>${e(user.name)} forces you to eat ${e(this.name)}.</span>`, undefined, target);
      }
      if (!target.hasTrait("ageusia" as Trait)) target.toChat(`Tastes like ${e(this.taste)}.`);
      target.playSound("sound/items/eatfood.ogg", 20, true);
      if (this.nutrition && target instanceof Carbon) target.reagents.add("/datum/reagent/consumable/nutriment", this.nutrition);
      this.effect(target);
      this.qdel();
    })();
    return true;
  }
  effect(m: Living) {
    const t = m.getTurf();
    switch (this.variant) {
      case "orange": return void applyStatus(m, "firecookie");
      case "purple":
        m.adjustBruteLoss(-5);
        m.adjustFireLoss(-5);
        m.adjustToxLoss(-5);
        m.adjustOxyLoss(-5);
        m.adjustCloneLoss(-5);
        m.adjustBrainLoss(-5);
        return;
      case "blue": return void applyStatus(m, "watercookie");
      case "metal": return void applyStatus(m, "metalcookie");
      case "yellow": return void applyStatus(m, "sparkcookie");
      case "darkpurple": return void applyStatus(m, "toxincookie");
      case "darkblue":
        m.bodytemperature -= 110;
        m.extinguish?.();
        return;
      case "silver": if (m instanceof Carbon) m.reagents.add("/datum/reagent/consumable/nutriment/stabilized", 10); return;
      case "bluespace": {
        const area = t?.area;
        const spots = area?.turfs.filter((x) => !x.density && !x.contents.some((c) => c.density) && world.level(x.z)?.trait !== "centcom") ?? [];
        if (spots.length) {
          doTeleport(m, pick(spots), { asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
          const landed = m.getTurf();
          if (landed) world.spawn("/obj/effect/particle_effect/sparks", landed);
          m.playSound("sparks", 50, true);
        }
        return;
      }
      case "sepia": return void applyStatus(m, "timecookie");
      case "cerulean":
        if (prob(50)) {
          m.toChat(`<span class='notice'>A piece of ${e(this.name)} breaks off while you chew, and falls to the ground.</span>`);
          const c = world.spawn<SlimeCookie>("/obj/item/slime_cookie/cerulean", t);
          c.taste = `${this.taste} and a sugar cookie`;
        }
        return;
      case "pyrite": m.color = this.dye; return;
      case "red":
        world.spawn("/obj/effect/decal/cleanable/blood", t);
        m.playSound("sound/effects/splat.ogg", 10, true);
        if (m instanceof Carbon) (m as Carbon & { bloodVolume?: number }).bloodVolume = ((m as Carbon & { bloodVolume?: number }).bloodVolume ?? 560) + 25;
        return;
      case "green":
        if (m instanceof Human) (m as Human & { vomit?(n?: number): void }).vomit?.(25);
        if (m instanceof Carbon) m.reagents.clear?.();
        return;
      case "pink": return void applyStatus(m, "lovecookie");
      case "gold": {
        const held = m.getActiveHeld();
        if (held) {
          m.unequip(held, true);
          held.forceMove(t);
        }
        const coin = world.spawn<Item>("/obj/item/coin/gold", t);
        coin.playSound("sound/items/coinflip.ogg", 50, true);
        m.putInHands(coin);
        return;
      }
      case "oil": return void applyStatus(m, "tarcookie");
      case "black": return void applyStatus(m, "spookcookie");
      case "lightpink": return void applyStatus(m, "peacecookie");
      case "adamantine": return void applyStatus(m, "adamantinecookie");
      case "rainbow": {
        const pool = subtypesOf("/obj/item/slime_cookie").filter((p) => p !== "/obj/item/slime_cookie" && p !== "/obj/item/slime_cookie/rainbow");
        const other = world.spawn<SlimeCookie>(pick(pool), null);
        other.effect(m);
        other.qdel();
        return;
      }
    }
  }
}

// ---- stabilized: a passive buff while you carry it ----
export class StabilizedExtract extends SlimeCross {
  override type = "/obj/item/slimecross/stabilized";
  owner: Living | null = null;
  /** gold: the familiar */
  mobType = "";
  mobName = "Familiar";
  savedCkey: string | null = null;
  /** rainbow: a regenerative extract waiting for the owner to fall */
  regencore: RegenerativeExtract | null = null;
  override initialize() {
    super.initialize();
    if (this.variant === "gold") this.pickMob();
    stabilized.add(this);
  }
  override destroy() {
    stabilized.delete(this);
    if (this.owner) removeStatus(this.owner, `stabilized_${this.variant}`);
    super.destroy();
  }
  pickMob() {
    const pets = subtypesOf("/mob/living/simple_animal").filter((p) => Number(resolvedVars(p).goldCoreSpawnable ?? 0) === 2);
    this.mobType = pets.length ? pick(pets) : "/mob/living/simple_animal/pet/cat";
  }
  carrier(): Human | null {
    if (this.loc instanceof Human) return this.loc;
    if (this.loc?.loc instanceof Human) return this.loc.loc;
    return null;
  }
  tick() {
    const h = this.carrier();
    const id = `stabilized_${this.variant}`;
    if (this.owner && this.owner !== h) {
      removeStatus(this.owner, id);
      this.owner = null;
    }
    if (!h) return;
    if (!hasStatus(h, id)) {
      const s = applyStatus(h, id, this);
      if (s) this.owner = h;
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (this.variant === "rainbow" && item instanceof RegenerativeExtract && !this.regencore) {
      user.toChat(`<span class='notice'>You place ${e(item.name)} in ${e(this.name)}, prepping the extract for automatic application!</span>`);
      user.unequip(item, true);
      item.forceMove(this);
      this.regencore = item;
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackSelf(user: Mob) {
    if (this.variant !== "gold") return;
    user.client?.openWindow({ id: `picker:stabgold${this.id}`, kind: "picker", title: "Which do you want to reset?", width: 300, height: 220, data: { ui: "stabilizedgold", action: "reset", arg: "choice", extra: { extract: this.id }, options: ["Familiar Location", "Familiar Species", "Familiar Sentience", "Familiar Name"].map((x) => ({ id: x, name: x })) } });
  }
}
const stabilized = new Set<StabilizedExtract>();
registerUI("stabilizedgold", (p, action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const x = world.atoms.get(Number(extra.extract));
  const u = p.mob;
  if (!(x instanceof StabilizedExtract) || !u || !u.holds(x)) return;
  if (action === "name") {
    const n = String(params.text ?? "").trim().slice(0, 26);
    if (n) x.mobName = n;
    u.toChat(`<span class='notice'>You speak softly into ${e(x.name)}, and it shakes slightly in response.</span>`);
    return;
  }
  const choice = String(params.choice ?? "");
  if (u instanceof Living) removeStatus(u, "stabilized_gold");
  x.owner = null;
  if (choice === "Familiar Location") u.toChat(`<span class='notice'>You prod ${e(x.name)}, and it shudders slightly.</span>`);
  else if (choice === "Familiar Species") {
    u.toChat(`<span class='notice'>You squeeze ${e(x.name)}, and a shape seems to shift around inside.</span>`);
    x.pickMob();
  } else if (choice === "Familiar Sentience") {
    u.toChat(`<span class='notice'>You poke ${e(x.name)}, and it lets out a glowing pulse.</span>`);
    x.savedCkey = null;
  } else if (choice === "Familiar Name") u.client?.openWindow({ id: `textinput:stabgold${x.id}`, kind: "textinput", title: "Name change", width: 300, height: 160, data: { ui: "stabilizedgold", action: "name", arg: "text", extra: { extract: x.id }, prompt: `Would you like to change the name of ${x.mobName}`, maxLength: 26 } });
});

/** The stabilized effects, one per colour (each also ends itself when the extract leaves the owner) */
type StabDef = { tickInterval?: number; examine?: string; apply?(s: StatusEffect, x: StabilizedExtract): void; tick?(s: StatusEffect, x: StabilizedExtract): void; remove?(s: StatusEffect, x: StabilizedExtract): void };
function stab(variant: string, d: StabDef) {
  defineStatus({
    id: `stabilized_${variant}`,
    duration: -1,
    tickInterval: d.tickInterval ?? 10,
    examineText: d.examine,
    apply(s, x) {
      s.data.extract = x;
      d.apply?.(s, x as StabilizedExtract);
    },
    tick(s) {
      const x = s.data.extract as StabilizedExtract;
      if (!x || x.destroyed || x.carrier() !== s.owner) return void removeStatus(s.owner, `stabilized_${variant}`);
      d.tick?.(s, x);
    },
    remove(s) {
      const x = s.data.extract as StabilizedExtract;
      if (x && x.owner === s.owner) x.owner = null;
      d.remove?.(s, x);
    },
  });
}
stab("grey", {
  tick(s, x) {
    for (const m of world.mobsInView(s.owner, 1)) if (m instanceof Slime && Math.max(Math.abs(m.x - s.owner.x), Math.abs(m.y - s.owner.y)) <= 1 && !m.friends.has(s.owner)) {
      s.owner.toChat(`<span class='notice'>${e(x.name)} pulses gently as it communicates with ${e(m.name)}</span>`);
      m.friends.set(s.owner, 1);
    }
  },
});
stab("orange", { tick(s) { s.owner.bodytemperature += Math.min(5, 310.15 - s.owner.bodytemperature); } });
stab("purple", {
  tick(s) {
    const o = s.owner;
    let healing = false;
    if (o.getBruteLoss() > 0) { o.adjustBruteLoss(-0.2); healing = true; }
    if (o.getFireLoss() > 0) { o.adjustFireLoss(-0.2); healing = true; }
    if (o.toxLoss > 0) { o.adjustToxLoss(-0.2); healing = true; }
    if (healing) world.spawn("/obj/effect/temp_visual/heal", o.getTurf(), { color: "#FF0000" });
  },
});
stab("blue", { apply: (s) => void s.owner.traits.add(Trait.NoSlipWater), remove: (s) => void s.owner.traits.delete(Trait.NoSlipWater) });
stab("metal", {
  tick(s, x) {
    s.data.cd = Number(s.data.cd ?? 30) - 1;
    if (Number(s.data.cd) > 0) return;
    s.data.cd = 30;
    const sheets: (Item & { amount: number; maxAmount?: number })[] = [];
    const walk = (a: Atom) => { for (const c of a.contents) { if (c.isType("/obj/item/stack/sheet")) { const st = c as Item & { amount: number; maxAmount?: number }; if (st.amount < (st.maxAmount ?? 50)) sheets.push(st); } walk(c); } };
    walk(s.owner);
    if (!sheets.length) return;
    const st = pick(sheets);
    st.amount++;
    st.updateIcon();
    s.owner.toChat(`<span class='notice'>${e(x.name)} adds a layer of slime to ${e(st.name)}, which metamorphosizes into another sheet of material!</span>`);
  },
});
stab("yellow", {
  examine: "<span class='warning'>Nearby electronics seem just a little more charged wherever SUBJECTPRONOUN goes.</span>",
  tick(s, x) {
    s.data.cd = Number(s.data.cd ?? 10) - 1;
    if (Number(s.data.cd) > 0) return;
    s.data.cd = 10;
    const cells: (Atom & { charge: number; maxcharge: number })[] = [];
    const walk = (a: Atom) => { for (const c of a.contents) { const cc = c as Atom & { charge?: number; maxcharge?: number }; if (c.isType("/obj/item/stock_parts/cell") && (cc.charge ?? 0) < (cc.maxcharge ?? 0)) cells.push(cc as Atom & { charge: number; maxcharge: number }); walk(c); } };
    walk(s.owner);
    if (!cells.length) return;
    const c = pick(cells);
    c.charge += Math.min(c.maxcharge - c.charge, c.maxcharge / 10);
    s.owner.toChat(`<span class='notice'>${e(x.name)} discharges some energy into a device you have.</span>`);
  },
});
/** /obj/item/hothands: the burning fingertips, hot enough to light things but not plasma */
export class HotHands extends Item {
  override type = "/obj/item/hothands";
  override isHot() {
    return 290;
  }
}
const hotHands = new WeakMap<StatusEffect, Item>();
stab("darkpurple", {
  examine: "<span class='notice'>Their fingertips burn brightly!</span>",
  apply: (s) => {
    s.owner.traits.add("resist_heat_hands" as Trait);
    hotHands.set(s, world.spawn<Item>("/obj/item/hothands", s.owner));
  },
  tick(s, x) {
    const I = s.owner.getActiveHeld();
    if (I instanceof Snack) {
      const cooked = resolvedVars(I.type).cookedType;
      if (cooked) {
        s.owner.toChat(`<span class='warning'>${e(x.name)} flares up brightly, and your hands alone are enough cook ${e(I.name)}!</span>`);
        const result = I.microwaveAct(null);
        if (result instanceof Item) s.owner.putInHands(result);
      }
    } else {
      const fire = hotHands.get(s);
      if (I && fire) void I.attackBy(fire, s.owner);
    }
  },
  remove: (s) => {
    s.owner.traits.delete("resist_heat_hands" as Trait);
    hotHands.get(s)?.qdel();
    hotHands.delete(s);
  },
});
stab("darkblue", {
  tick(s, x) {
    const o = s.owner;
    const stacks = (o as Living & { fireStacks?: number }).fireStacks ?? 0;
    if (stacks > 0 && prob(80)) {
      o.adjustFireStacks(-1);
      if (stacks - 1 <= 0) o.toChat(`<span class='notice'>${e(x.name)} coats you in a watery goo, extinguishing the flames.</span>`);
    }
    const held = o.getActiveHeld();
    if (held) {
      held.extinguish();
      held.acidLevel = 0;
    }
    if (held?.isType("/obj/item/reagent_containers/food/snacks/monkeycube")) {
      o.toChat(`<span class='warning'>${e(x.name)} kept your hands wet! It makes ${e(held.name)} expand!</span>`);
      (held as Item & { expand?(): void }).expand?.();
    }
  },
});
stab("silver", {
  apply: (s) => void ((s.owner as Living & { hungerMod?: number }).hungerMod = ((s.owner as Living & { hungerMod?: number }).hungerMod ?? 1) * 0.8),
  remove: (s) => void ((s.owner as Living & { hungerMod?: number }).hungerMod = ((s.owner as Living & { hungerMod?: number }).hungerMod ?? 0.8) / 0.8),
});
defineStatus({ id: "bluespacestabilization", duration: 1200 });
stab("bluespace", {
  tick(s, x) {
    const o = s.owner;
    if (hasStatus(o, "bluespacestabilization")) return void (s.data.health = o.health);
    const last = s.data.health as number | undefined;
    if (last !== undefined && last - o.health > 5) {
      o.visibleMessage(`<span class='warning'>${e(x.name)} notices the sudden change in ${e(o.name)}'s physical health, and activates!</span>`);
      doSparks(5, o);
      let F = findSafeTurf(o.z, null, true);
      let range = 0;
      if (!F) {
        F = o.getTurf();
        range = 50;
      }
      if (F && doTeleport(o, F, { precision: range, channel: TELEPORT_CHANNEL_BLUESPACE })) {
        o.toChat(`<span class='notice'>${e(x.name)} will take some time to re-align you on the bluespace axis.</span>`);
        doSparks(5, o);
        applyStatus(o, "bluespacestabilization");
      }
    }
    s.data.health = o.health;
  },
});
stab("sepia", {
  tick(s) {
    const mod = Number(s.data.mod ?? 0);
    if (prob(50) && mod > -1) s.data.mod = mod - 1;
    else if (mod < 1) s.data.mod = mod + 1;
  },
});
stab("cerulean", {
  apply(s) {
    const o = s.owner;
    const clone = world.spawn<Living>(o.type, o.getTurf());
    if (o instanceof Human && clone instanceof Human) {
      clone.realName = clone.name = o.realName;
      applyDna(clone, dnaOf(o));
    }
    s.data.clone = clone;
  },
  tick(s, x) {
    const o = s.owner;
    if (o.stat !== Stat.Dead) return;
    const clone = s.data.clone as Living | null;
    if (clone && !clone.destroyed && clone.stat !== Stat.Dead) {
      o.visibleMessage(`<span class='warning'>${e(o.name)} blazes with brilliant light, ${e(x.name)} whisking their soul away.</span>`, `<span class='notice'>You feel a warm glow from ${e(x.name)}, and you open your eyes... elsewhere.</span>`, undefined, o);
      playerOf(o)?.setMob(clone);
      s.data.clone = null;
      x.qdel();
      return;
    }
    o.toChat(`<span class='notice'>${e(x.name)} desperately tries to move your soul to a living body, but can't find one!</span>`);
    x.qdel();
  },
  remove(s) {
    const clone = s.data.clone as Living | null;
    if (clone && !clone.destroyed) {
      clone.visibleMessage(`<span class='warning'>${e(clone.name)} dissolves into a puddle of goo!</span>`);
      clone.qdel();
    }
  },
});
stab("pyrite", {
  apply: (s) => void (s.data.color = s.owner.color),
  tick: (s) => void (s.owner.color = rgb()),
  remove: (s) => void (s.owner.color = (s.data.color as string | null) ?? null),
});
stab("red", { apply: (s) => void s.owner.traits.add(Trait.IgnoreSlowdown), remove: (s) => void s.owner.traits.delete(Trait.IgnoreSlowdown) });
stab("green", {
  apply(s) {
    s.owner.toChat("<span class='warning'>You feel different...</span>");
    if (s.owner instanceof Human) {
      s.data.dna = dnaOf(s.owner);
      const h = s.owner;
      h.realName = randomName(h.gender);
      h.hairColor = rgb();
      h.facialHairColor = h.hairColor;
      h.eyeColor = rgb();
      h.updateName();
      h.updateIcon();
    }
  },
  tick: (s) => void (s.def.examineText = prob(50) ? "<span class='warning'>SUBJECTPRONOUN looks a bit green and gooey...</span>" : undefined),
  remove(s) {
    s.owner.toChat("<span class='notice'>You feel more like yourself.</span>");
    if (s.owner instanceof Human && s.data.dna) applyDna(s.owner, s.data.dna as Dna);
  },
});
defineStatus({ id: "brokenpeace", duration: 1200 });
/** /datum/status_effect/pinkdamagetracker: how much a calmed creature has been hurt since it was last checked */
defineStatus({
  id: "pinkdamagetracker",
  duration: -1,
  apply(s) {
    s.data.damage = 0;
    s.data.lasthealth = undefined;
  },
  tick(s) {
    const lasthealth = s.data.lasthealth as number | undefined;
    // lasthealth starts unset, which DM reads as zero
    if ((lasthealth ?? 0) - s.owner.health > 0) s.data.damage = Number(s.data.damage) + ((lasthealth ?? 0) - s.owner.health);
    s.data.lasthealth = s.owner.health;
  },
});
stab("pink", {
  apply(s) {
    s.data.factionName = s.owner.realName;
  },
  tick(s, x) {
    const o = s.owner;
    const tag = String(s.data.factionName);
    const mobs = (s.data.mobs as Set<SimpleAnimal>) ?? new Set<SimpleAnimal>();
    s.data.mobs = mobs;
    const view = world.mobsInView(o, 7).filter((m): m is SimpleAnimal => m instanceof SimpleAnimal);
    for (const M of view) if (!mobs.has(M)) {
      mobs.add(M);
      applyStatus(M, "pinkdamagetracker");
      if (!M.faction.includes(tag)) M.faction.push(tag);
    }
    for (const M of [...mobs]) {
      if (!view.includes(M)) {
        M.faction = M.faction.filter((f) => f !== tag);
        removeStatus(M, "pinkdamagetracker");
        mobs.delete(M);
      }
      const C = hasStatus(M, "pinkdamagetracker");
      if (C && Number(C.data.damage) > 0) {
        C.data.damage = 0;
        applyStatus(o, "brokenpeace");
      }
    }
    const f = ((o as Living & { faction?: string[] }).faction ??= []);
    const hasFaction = f.includes(tag);
    if (hasFaction && hasStatus(o, "brokenpeace")) {
      (o as Living & { faction: string[] }).faction = f.filter((x) => x !== tag);
      o.toChat("<span class='userdanger'>The peace has been broken! Hostile creatures will now react to you!</span>");
    }
    if (!hasFaction && !hasStatus(o, "brokenpeace")) {
      o.toChat(`<span class='notice'>${e(x.name)} pulses, generating a fragile aura of peace.</span>`);
      f.push(tag);
    }
  },
  remove(s) {
    const tag = String(s.data.factionName);
    for (const M of (s.data.mobs as Set<SimpleAnimal>) ?? []) {
      M.faction = M.faction.filter((x) => x !== tag);
      removeStatus(M, "pinkdamagetracker");
    }
    const o = s.owner as Living & { faction?: string[] };
    if (o.faction) o.faction = o.faction.filter((x) => x !== tag);
  },
});
stab("oil", {
  examine: "<span class='warning'>SUBJECTPRONOUN smells of sulfer and oil!</span>",
  tick(s, x) {
    if (s.owner.stat !== Stat.Dead || s.data.blown) return;
    s.data.blown = true;
    explosion(s.owner.getTurf(), 1, 2, 4);
    x.qdel();
  },
});
stab("black", {
  tick(s) {
    const o = s.owner;
    const m = o.pulling;
    if (m instanceof Living && o.grabState >= 3 && m.stat !== Stat.Dead) {
      if (!s.data.told) {
        o.toChat(`<span class='notice'>You feel your hands melt around ${e(m.name)}'s neck and start to drain them of life.</span>`);
        m.toChat(`<span class='userdanger'>${e(o.name)}'s hands melt around your neck, and you can feel your life starting to drain away!</span>`);
        s.data.told = true;
      }
      const kinds = [o.getBruteLoss() > 0 && "brute", o.getFireLoss() > 0 && "burn", o.toxLoss > 0 && "tox", o.cloneLoss > 0 && "clone"].filter(Boolean);
      const k = kinds.length ? pick(kinds) : null;
      if (k === "brute") o.adjustBruteLoss(-1);
      else if (k === "burn") o.adjustFireLoss(-1);
      else if (k === "tox") o.adjustToxLoss(-1);
      else if (k === "clone") o.adjustCloneLoss(-1);
      (o as Living & { nutrition?: number }).nutrition = ((o as Living & { nutrition?: number }).nutrition ?? 400) + 3;
      m.adjustCloneLoss(1.2);
    } else s.data.told = false;
  },
});
stab("lightpink", {
  tick(s, x) {
    for (const h of world.mobsInView(s.owner, 1)) {
      if (!(h instanceof Human) || h === s.owner || h.stat === Stat.Dead || h.health > 0 || h.reagents.has("/datum/reagent/medicine/epinephrine")) continue;
      if (Math.max(Math.abs(h.x - s.owner.x), Math.abs(h.y - s.owner.y)) > 1) continue;
      s.owner.toChat(`${e(x.name)} pulses in sync with ${e(h.name)}'s heartbeat, trying to keep them alive.`);
      h.reagents.add("/datum/reagent/medicine/epinephrine", 5);
    }
  },
});
stab("adamantine", {
  examine: "<span class='warning'>SUBJECTPRONOUN has a strange metallic coating on their skin.</span>",
  apply: (s) => addArmor(s.owner, 5),
  remove: (s) => addArmor(s.owner, -5),
});
stab("gold", {
  tick(s, x) {
    const fam = s.data.familiar as SimpleAnimal | undefined;
    if (!fam || fam.destroyed || fam.stat === Stat.Dead) {
      const f = world.spawn<SimpleAnimal>(x.mobType, s.owner.getTurf());
      f.name = x.mobName;
      (f as SimpleAnimal & { delOnDeath?: number }).delOnDeath = 1;
      s.data.familiar = f;
      if (x.savedCkey) {
        const p = [...world.players].find((pl) => pl.ckey === x.savedCkey && pl.mob?.isType("/mob/dead"));
        if (p) {
          const ghost = p.mob;
          p.setMob(f);
          ghost?.qdel();
        }
      }
    } else if (fam.ckey) x.savedCkey = fam.ckey;
  },
  remove(s) {
    const fam = s.data.familiar as SimpleAnimal | undefined;
    fam?.qdel();
  },
});
stab("rainbow", {
  tick(s, x) {
    if (s.owner.health > 0 || !x.regencore) return;
    const core = x.regencore;
    x.regencore = null;
    core.forceMove(s.owner.getTurf());
    core.apply(s.owner, s.owner);
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} flashes a rainbow of colors, and their skin is coated in a milky regenerative goo!</span>`);
    x.qdel();
  },
});
// sepia's speed shimmy and red's indifference to slowdowns
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  const sep = hasStatus(h, "stabilized_sepia");
  if (sep) out.delay += Number(sep.data.mod ?? 0);
  if (hasStatus(h, "stabilized_lightpink")) out.delay -= 1;
  if (hasStatus(h, "tarfoot")) out.delay += 0.5;
  if (hasStatus(h, "stabilized_red")) out.delay = Math.min(out.delay, 1);
  out.delay = Math.max(0.5, out.delay);
});

// ---- the other status effects (_status_effects.dm) ----
defineStatus({
  id: "rainbow_protection",
  duration: 100,
  alert: "rainbow_protection",
  apply(s) {
    s.owner.traits.add(Trait.Godmode);
    s.owner.traits.add(Trait.Pacifism);
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} shines with a brilliant rainbow light.</span>`, "<span class='notice'>You feel protected by an unknown force!</span>", undefined, s.owner);
    s.data.color = s.owner.color;
  },
  tick: (s) => void (s.owner.color = rgb()),
  remove(s) {
    s.owner.traits.delete(Trait.Godmode);
    s.owner.traits.delete(Trait.Pacifism);
    s.owner.color = (s.data.color as string | null) ?? null;
    s.owner.visibleMessage(`<span class='notice'>${e(s.owner.name)} stops glowing, the rainbow light fading away.</span>`, "<span class='warning'>You no longer feel protected...</span>", undefined, s.owner);
  },
});
defineStatus({
  id: "slimeskin",
  duration: 300,
  alert: "slimeskin",
  apply(s) {
    s.data.color = s.owner.color;
    s.owner.color = "#3070CC";
    addArmor(s.owner, 10);
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} is suddenly covered in a strange, blue-ish gel!</span>`, "<span class='notice'>You are covered in a thick, rubbery gel.</span>", undefined, s.owner);
  },
  remove(s) {
    s.owner.color = (s.data.color as string | null) ?? null;
    addArmor(s.owner, -10);
    s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)}'s gel coating liquefies and dissolves away.</span>`, "<span class='notice'>Your gel second-skin dissolves!</span>", undefined, s.owner);
  },
});
/** Frozen stasis: an ice cube you can't be hurt in; resist to break out */
export class IceStasis extends Structure {
  override type = "/obj/structure/ice_stasis";
  override density = true;
  override initialize() {
    super.initialize();
    this.playSound("sound/magic/ethereal_exit.ogg", 50, true);
  }
  override destroy() {
    const t = this.getTurf();
    for (const c of [...this.contents]) (c as Movable).forceMove?.(t);
    this.playSound("sound/effects/glassbr3.ogg", 50, true);
    super.destroy();
  }
}
defineStatus({
  id: "frozenstasis",
  duration: -1,
  alert: "freon/stasis",
  apply(s) {
    const cube = world.spawn<IceStasis>("/obj/structure/ice_stasis", s.owner.getTurf());
    s.owner.forceMove(cube);
    s.owner.traits.add(Trait.Godmode);
    s.data.cube = cube;
  },
  tick(s) {
    const cube = s.data.cube as IceStasis | undefined;
    if (!cube || cube.destroyed || s.owner.loc !== cube) removeStatus(s.owner, "frozenstasis");
  },
  remove(s) {
    s.owner.traits.delete(Trait.Godmode);
    const cube = s.data.cube as IceStasis | undefined;
    if (cube && !cube.destroyed) cube.qdel();
  },
});
world.events.on("resist", (m: Mob, out: { handled: boolean }) => {
  if (!(m instanceof Living) || !hasStatus(m, "frozenstasis")) return;
  out.handled = true;
  removeStatus(m, "frozenstasis");
});
/** Slime clone: you wake up in a copy that slowly falls apart; when it does, you're back */
defineStatus({
  id: "slime_clone",
  duration: -1,
  apply(s) {
    const o = s.owner;
    const clone = world.spawn<Living>(o.type, o.getTurf());
    if (o instanceof Human && clone instanceof Human) {
      clone.realName = clone.name = o.realName;
      applyDna(clone, dnaOf(o));
    }
    s.data.clone = clone;
    const p = playerOf(o);
    if (p) {
      s.data.ckey = p.ckey;
      p.setMob(clone);
    }
    applyStatus(clone, "slime_clonedecay");
  },
  tick(s) {
    const clone = s.data.clone as Living | undefined;
    if (!clone || clone.destroyed || clone.stat !== Stat.Conscious) removeStatus(s.owner, "slime_clone");
  },
  remove(s) {
    const clone = s.data.clone as Living | undefined;
    const p = clone ? playerOf(clone) : [...world.players].find((x) => x.ckey === s.data.ckey);
    if (p && !s.owner.destroyed) p.setMob(s.owner);
    if (clone && !clone.destroyed) {
      if (clone instanceof Human) for (const it of [...clone.held, ...Object.values(clone.slots)]) if (it) {
        clone.unequip(it, true);
        it.forceMove(clone.getTurf());
      }
      clone.qdel();
    }
  },
});
defineStatus({
  id: "slime_clonedecay",
  duration: -1,
  alert: "clone_decay",
  tick(s) {
    s.owner.adjustToxLoss(1, false);
    s.owner.adjustOxyLoss(1, false);
    s.owner.adjustBruteLoss(1, false);
    s.owner.adjustFireLoss(1);
    s.owner.color = "#007BA7";
  },
});
defineStatus({ id: "rebreathing", duration: -1, tick: (s) => void s.owner.adjustOxyLoss(-6) });
// the cookies
const traitCookie = (id: string, duration: number, trait: string, extra?: { apply?(s: StatusEffect): void; tick?(s: StatusEffect): void }) =>
  defineStatus({ id, duration, statusType: "replace", apply(s) { s.owner.traits.add(trait as Trait); extra?.apply?.(s); }, tick: extra?.tick, remove(s) { s.owner.traits.delete(trait as Trait); } });
traitCookie("firecookie", 100, Trait.ResistCold, { apply: (s) => void (s.owner.bodytemperature += 110) });
traitCookie("watercookie", 100, Trait.NoSlipWater, { tick(s) { const t = s.owner.getTurf(); if (t) for (const x of world.turfsInRange(t, 1)) (x as Turf & { makeWet?(l: number, ds: number): void }).makeWet?.(1, 10); } });
defineStatus({ id: "metalcookie", duration: 100, statusType: "replace", apply: (s) => void (s.owner instanceof Human && (s.owner.armorMods.melee = (s.owner.armorMods.melee ?? 0) + 10)), remove: (s) => void (s.owner instanceof Human && (s.owner.armorMods.melee = (s.owner.armorMods.melee ?? 0) - 10)) });
traitCookie("sparkcookie", 300, Trait.ShockImmune);
traitCookie("toxincookie", 600, "toxinlover");
defineStatus({ id: "timecookie", duration: 600, statusType: "replace" });
defineStatus({
  id: "lovecookie",
  duration: 300,
  statusType: "replace",
  tick(s) {
    const o = s.owner;
    if (o.stat !== Stat.Conscious || (o instanceof Human && o.handcuffed)) return;
    const near = world.mobsInView(o, 1).filter((m) => m instanceof Carbon && m !== o && Math.max(Math.abs(m.x - o.x), Math.abs(m.y - o.y)) <= 1);
    if (near.length) {
      const h = pick(near);
      o.visibleMessage(`<span class='notice'>${e(o.name)} hugs ${e(h.name)}!</span>`, `<span class='notice'>You hug ${e(h.name)}!</span>`, undefined, o);
    }
  },
});
defineStatus({
  id: "tarcookie",
  duration: 100,
  statusType: "replace",
  tick(s) {
    for (const m of world.mobsInView(s.owner, 1)) if (m instanceof Human && m !== s.owner && Math.max(Math.abs(m.x - s.owner.x), Math.abs(m.y - s.owner.y)) <= 1) applyStatus(m, "tarfoot");
  },
});
defineStatus({ id: "tarfoot", duration: 30, statusType: "replace" });
defineStatus({
  id: "spookcookie",
  duration: 300,
  statusType: "replace",
  apply(s) {
    s.data.look = { icon: s.owner.icon, state: s.owner.iconState };
    s.owner.icon = "icons/mob/simple_human";
    s.owner.iconState = "skeleton";
    s.owner.updateIcon();
  },
  remove(s) {
    const l = s.data.look as { icon: string; state: string };
    s.owner.icon = l.icon;
    s.owner.iconState = l.state;
    s.owner.updateIcon();
  },
});
defineStatus({
  id: "peacecookie",
  duration: 100,
  statusType: "replace",
  tick(s) {
    for (const m of world.mobsInView(s.owner, 1)) if (m instanceof Living && Math.max(Math.abs(m.x - s.owner.x), Math.abs(m.y - s.owner.y)) <= 1) applyStatus(m, "plur");
  },
});
traitCookie("plur", 30, Trait.Pacifism);
defineStatus({ id: "adamantinecookie", duration: 100, statusType: "replace", apply: (s) => void (s.owner instanceof Human && (s.owner.armorMods.laser = (s.owner.armorMods.laser ?? 0) + 10)), remove: (s) => void (s.owner instanceof Human && (s.owner.armorMods.laser = (s.owner.armorMods.laser ?? 0) - 10)) });

// ---- the misc items (_misc.dm, _clothing.dm, _mobs.dm) ----
export class BarrierCube extends Item {
  override type = "/obj/item/barriercube";
  override attackSelf(user: Mob) {
    const t = user.getTurf();
    if (!t) return;
    if (t.contents.some((c) => c.isType("/obj/structure/barricade/slime"))) return user.toChat("<span class='warning'>You can't fit more than one barrier in the same space!</span>");
    user.toChat(`<span class='notice'>You squeeze ${e(this.name)}.</span>`);
    const b = world.spawn("/obj/structure/barricade/slime", t);
    b.visibleMessage(`<span class='warning'>${e(this.name)} suddenly grows into a large, gelatinous barrier!</span>`);
    user.unequip(this, true);
    this.qdel();
  }
}
/** The gelatinous barrier: bullets often get stuck in it */
export class SlimeBarricade extends Structure {
  override type = "/obj/structure/barricade/slime";
  override density = true;
  override canPass(mover: Movable) {
    if (mover instanceof Projectile) return prob(40);
    return false;
  }
}
/** Solidified gel: impenetrable, melting away */
export class SlimeWall extends Structure {
  override type = "/obj/effect/forcefield/slimewall";
  override density = true;
  protected override _opacity = true;
  canAtmosPass = 0;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.destroyed || this.qdel(), 100);
  }
  override takeDamage() {
    return 0;
  }
  override canPass() {
    return false;
  }
}
export class CaptureDevice extends Item {
  override type = "/obj/item/capturedevice";
  override attack(target: Mob, user: Mob) {
    if (this.contents.length) return user.toChat("<span class='warning'>The device already has something inside.</span>"), true;
    if (!(target instanceof SimpleAnimal)) return user.toChat("<span class='warning'>The capture device only works on simple creatures.</span>"), true;
    if (target.ckey) {
      user.toChat(`<span class='notice'>You offer the device to ${e(target.name)}.</span>`);
      target.client?.openWindow({ id: `picker:capture${this.id}`, kind: "picker", title: `Would you like to enter ${user.name}'s capture device?`, width: 300, height: 160, data: { ui: "capturedevice", action: "enter", arg: "choice", extra: { device: this.id, user: user.id }, options: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] } });
      return true;
    }
    if (target instanceof HostileAnimal && !target.faction.includes("neutral")) return user.toChat("<span class='warning'>This creature is too aggressive to capture.</span>"), true;
    user.toChat(`<span class='notice'>You store ${e(target.name)} in the capture device.</span>`);
    target.forceMove(this);
    return true;
  }
  override attackSelf(user: Mob) {
    if (!this.contents.length) return user.toChat("<span class='warning'>The device is empty...</span>");
    user.toChat("<span class='notice'>You open the capture device!</span>");
    const t = user.getTurf();
    for (const c of [...this.contents]) (c as Movable).forceMove(t);
  }
}
registerUI("capturedevice", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const dev = world.atoms.get(Number(extra.device));
  const user = world.atoms.get(Number(extra.user)) as Mob | undefined;
  const m = p.mob;
  if (!(dev instanceof CaptureDevice) || !m || !user) return;
  if (params.choice !== "yes") return user.toChat(`<span class='warning'>${e(m.name)} refused to enter the device.</span>`);
  if (dev.contents.length || !user.adjacent(m)) return user.toChat(`<span class='warning'>You were too far away from ${e(m.name)}.</span>`);
  user.toChat(`<span class='notice'>You store ${e(m.name)} in the capture device.</span>`);
  m.toChat("<span class='notice'>The world warps around you, and you're suddenly in an endless void, with a window to the outside floating in front of you.</span>");
  m.forceMove(dev);
});
/** The rebreather mask: no need to breathe while it's on */
export class RebreatherMask extends Clothing {
  override type = "/obj/item/clothing/mask/nobreath";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_mask" || !(user instanceof Living)) return;
    user.traits.add(Trait.NoBreath);
    applyStatus(user, "rebreathing");
  }
}
export class PeaceFlower extends Clothing {
  override type = "/obj/item/clothing/head/peaceflower";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "head" && user instanceof Living) user.traits.add(Trait.Pacifism);
  }
  override attackHand(user: Mob) {
    if (user instanceof Human && user.slots.head === this) return user.toChat("<span class='warning'>You feel at peace. <b style='color:pink'>Why would you want anything else?</b></span>"), true;
    return super.attackHand(user);
  }
}
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (!(user instanceof Living)) return;
  if (item instanceof RebreatherMask) {
    user.traits.delete(Trait.NoBreath);
    removeStatus(user, "rebreathing");
  }
  if (item instanceof PeaceFlower) user.traits.delete(Trait.Pacifism);
});
/** Prism glasses: tint a lens and leave glowing prisms behind */
export class PrismGlasses extends Clothing {
  override type = "/obj/item/clothing/glasses/prism_glasses";
  glassesColor = "#FFFFFF";
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "glasses") return;
    user.addAction({ id: `prismcolor${this.id}`, name: "Adjust Prismatic Lens", icon: "icons/obj/slimecrossing", state: "prismcolor", use: (u) => u.client?.openWindow({ id: `textinput:prism${this.id}`, kind: "textinput", title: "Color change", width: 300, height: 160, data: { ui: "prismglasses", action: "color", arg: "text", extra: { glasses: this.id }, prompt: "Choose the lens color (#RRGGBB):", maxLength: 7 } }) });
    user.addAction({ id: `prismlight${this.id}`, name: "Fabricate Light Prism", icon: "icons/obj/slimecrossing", state: "lightprism", use: (u) => this.placePrism(u) });
  }
  placePrism(u: Mob) {
    const t = u.getTurf();
    if (!t) return;
    if (t.contents.some((c) => c.isType("/obj/structure/light_prism"))) return u.toChat("<span class='warning'>There isn't enough ambient energy to fabricate another light prism here.</span>");
    u.toChat("<span class='notice'>You channel nearby light into a glowing, ethereal prism.</span>");
    const p = world.spawn("/obj/structure/light_prism", t);
    p.color = this.glassesColor;
    p.lightColor = this.glassesColor;
    p.lightRange = 5;
  }
}
world.events.on("itemUnequipped", (item: Item, user: Mob) => {
  if (!(item instanceof PrismGlasses)) return;
  user.removeAction(`prismcolor${item.id}`);
  user.removeAction(`prismlight${item.id}`);
});
registerUI("prismglasses", (p, _action, params) => {
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const g = world.atoms.get(Number(extra.glasses));
  const c = String(params.text ?? "").trim();
  if (g instanceof PrismGlasses && /^#[0-9a-f]{6}$/i.test(c)) g.glassesColor = c;
});
export class LightPrism extends Structure {
  override type = "/obj/structure/light_prism";
  override density = false;
  override attackHand(user: Mob) {
    user.toChat(`<span class='notice'>You dispel ${e(this.name)}</span>`);
    this.qdel();
    return true;
  }
}
/** Adamantine armor: sometimes reflects what hits it */
export class AdamantineArmor extends Clothing {
  override type = "/obj/item/clothing/suit/armor/heavy/adamantine";
  hitReflectChance = 40;
  /** IsReflect(): the chest and limbs, not the head or groin */
  override isReflect(defZone: string | null): boolean {
    return ["chest", "r_arm", "l_arm", "r_leg", "l_leg"].includes(defZone ?? "") && prob(this.hitReflectChance);
  }
}
/** The transformed slime (burning black) can't split */
export class TransformedSlime extends Slime {
  override type = "/mob/living/simple_animal/slime/transformedslime";
  override reproduce() {
    this.toChat("<span class='warning'>I can't reproduce...</span>");
  }
}

// ---- processing ----
class StabilizedSubsystem extends Subsystem {
  override name = "stabilized extracts";
  override wait = 10;
  override priority = 20;
  override fire() {
    for (const x of [...stabilized]) if (!x.destroyed) x.tick();
  }
}
Master.add(new StabilizedSubsystem());

void log;
void LogCategory;
void statusEffects;
void Carbon;
registerType("/obj/item/slimecross/regenerative", RegenerativeExtract);
registerType("/obj/item/camera/rewind", RewindCamera);
registerType("/obj/item/slimecross/consuming", ConsumingExtract);
registerType("/obj/item/slime_cookie", SlimeCookie);
registerType("/obj/item/slimecross/stabilized", StabilizedExtract);
registerType("/obj/structure/ice_stasis", IceStasis);
registerType("/obj/item/barriercube", BarrierCube);
registerType("/obj/structure/barricade/slime", SlimeBarricade);
registerType("/obj/effect/forcefield/slimewall", SlimeWall);
registerType("/obj/item/capturedevice", CaptureDevice);
registerType("/obj/item/clothing/mask/nobreath", RebreatherMask);
registerType("/obj/item/clothing/head/peaceflower", PeaceFlower);
registerType("/obj/item/clothing/glasses/prism_glasses", PrismGlasses);
registerType("/obj/structure/light_prism", LightPrism);
registerType("/obj/item/clothing/suit/armor/heavy/adamantine", AdamantineArmor);
registerType("/mob/living/simple_animal/slime/transformedslime", TransformedSlime);

registerType("/obj/item/hothands", HotHands);
