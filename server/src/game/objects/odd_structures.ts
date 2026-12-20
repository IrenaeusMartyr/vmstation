// Assorted structures from the original: chain link fences (structures/fence.dm), abandoned loot crates with their
// deca-code lock (mining/abandoned_crates.dm), the water cooler (reagent_dispenser.dm) and the Cabin's firepit.
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars as resolvedVarsFn } from "../../engine/typetree";
import { Structure } from "./structures";
import { SecureCrate } from "./crates";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { registerUI } from "../ui";
import { pick, rand } from "../util";

// ---- fences ----
const NO_HOLE = 0, MEDIUM_HOLE = 1, LARGE_HOLE = 2;
export class Fence extends Structure {
  override type = "/obj/structure/fence";
  override density = true;
  cuttable = true;
  holeSize = NO_HOLE;
  invulnerable = false;
  baseState = "straight";
  override initialize() {
    super.initialize();
    this.baseState = this.iconState.replace(/_cut\d$/, "");
    if (["end", "corner", "post"].includes(this.baseState) || this.isType("/obj/structure/fence/door")) this.cuttable = false;
    if (this.isType("/obj/structure/fence/cut/medium")) this.holeSize = MEDIUM_HOLE;
    if (this.isType("/obj/structure/fence/cut/large")) this.holeSize = LARGE_HOLE;
    this.updateCutStatus();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.holeSize === MEDIUM_HOLE) l.push(`There is a large hole in ${e(this.name)}.`);
    if (this.holeSize === LARGE_HOLE) l.push(`${e(this.name)} has been completely cut through.`);
    return l;
  }
  override attackBy(item: Item, user: Mob) {
    if (!item.isTool("wirecutter")) return super.attackBy(item, user);
    if (!this.cuttable) return user.toChat("<span class='warning'>This section of the fence can't be cut!</span>"), true;
    if (this.invulnerable) return user.toChat("<span class='notice'>This fence is too strong to cut through.</span>"), true;
    if (this.holeSize >= LARGE_HOLE) return user.toChat("<span class='notice'>This fence has too much cut out of it already.</span>"), true;
    const stage = this.holeSize;
    user.visibleMessage(`<span class='danger'>${e(user.name)} starts cutting through ${e(this.name)} with ${e(item.name)}.</span>`, `<span class='danger'>You start cutting through ${e(this.name)} with ${e(item.name)}.</span>`);
    void user.doAfter(10000 * (item.toolspeed ?? 1), this).then((ok) => {
      if (!ok || stage !== this.holeSize) return;
      this.holeSize++;
      if (this.holeSize === MEDIUM_HOLE) {
        this.visibleMessage(`<span class='notice'>${e(user.name)} cuts into ${e(this.name)} some more.</span>`);
        user.toChat("<span class='info'>You could probably fit yourself through that hole now. Although climbing through would be much faster if you made it even bigger.</span>");
        this.climbable = true;
      } else {
        this.visibleMessage(`<span class='notice'>${e(user.name)} completely cuts through ${e(this.name)}.</span>`);
        user.toChat(`<span class='info'>The hole in ${e(this.name)} is now big enough to walk through.</span>`);
        this.climbable = false;
      }
      this.updateCutStatus();
    });
    return true;
  }
  /** update_cut_status() */
  updateCutStatus() {
    if (!this.cuttable) return;
    this.density = this.holeSize !== LARGE_HOLE;
    this.iconState = this.holeSize === NO_HOLE ? this.baseState : this.holeSize === MEDIUM_HOLE ? "straight_cut2" : "straight_cut3";
    this.updateIcon();
  }
}
registerType("/obj/structure/fence", Fence);
export class FenceDoor extends Fence {
  override type = "/obj/structure/fence/door";
  open = false;
  override initialize() {
    super.initialize();
    this.open = this.isType("/obj/structure/fence/door/opened");
    this.updateDoorStatus();
  }
  override attackHand(user: Mob) {
    this.visibleMessage(`<span class='notice'>${e(user.name)} ${this.open ? "closes" : "opens"} ${e(this.name)}.</span>`);
    this.open = !this.open;
    this.updateDoorStatus();
    this.playSound("sound/machines/click.ogg", 100, true);
    return true;
  }
  updateDoorStatus() {
    this.density = !this.open;
    this.iconState = this.open ? "door_opened" : "door_closed";
    this.updateIcon();
  }
}
registerType("/obj/structure/fence/door", FenceDoor);

// ---- abandoned crates ----
const LOOT: [number, number, () => string[]][] = [
  [1, 5, () => ["/obj/item/reagent_containers/food/drinks/bottle/rum", "/obj/item/reagent_containers/food/snacks/grown/ambrosia/deus", "/obj/item/reagent_containers/food/drinks/bottle/whiskey", "/obj/item/lighter"]],
  [6, 10, () => ["/obj/item/bedsheet", "/obj/item/kitchen/knife", "/obj/item/wirecutters", "/obj/item/screwdriver", "/obj/item/weldingtool", "/obj/item/hatchet", "/obj/item/crowbar"]],
  [11, 15, () => ["/obj/item/reagent_containers/glass/beaker/bluespace"]],
  [16, 20, () => ["/obj/item/stack/ore/diamond:10"]],
  [21, 25, () => Array(5).fill("/obj/item/poster/random_contraband")],
  [26, 30, () => Array(3).fill("/obj/item/reagent_containers/glass/beaker/noreact")],
  [31, 35, () => ["/obj/item/seeds/firelemon"]],
  [36, 40, () => ["/obj/item/melee/baton"]],
  [41, 45, () => ["/obj/item/clothing/under/shorts/red", "/obj/item/clothing/under/shorts/blue"]],
  [46, 50, () => ["/obj/item/clothing/under/chameleon", ...Array(7).fill("/obj/item/clothing/neck/tie/horrible")]],
  [51, 52, () => ["/obj/item/melee/classic_baton"]],
  [53, 54, () => ["/obj/item/toy/balloon"]],
  [55, 56, () => [pick(subtypesOf("/obj/item/toy/prize"))]],
  [57, 58, () => ["/obj/item/toy/balloon/syndicate"]],
  [59, 60, () => ["/obj/item/borg/upgrade/modkit/aoe/mobs", "/obj/item/clothing/suit/space", "/obj/item/clothing/head/helmet/space"]],
  [61, 62, () => Array(5).fill(["/obj/item/clothing/head/kitty", "/obj/item/clothing/neck/petcollar"]).flat()],
  [63, 64, () => Array.from({ length: rand(4, 7) }, () => pick(["/obj/item/coin/silver", "/obj/item/coin/silver", "/obj/item/coin/silver", "/obj/item/coin/iron", "/obj/item/coin/iron", "/obj/item/coin/iron", "/obj/item/coin/gold", "/obj/item/coin/diamond", "/obj/item/coin/plasma", "/obj/item/coin/uranium"]))],
  [65, 66, () => ["/obj/item/clothing/suit/ianshirt", "/obj/item/clothing/suit/hooded/ian_costume"]],
  [67, 68, () => Array.from({ length: rand(4, 7) }, () => pick(subtypesOf("/obj/item/stock_parts").filter((p) => p !== "/obj/item/stock_parts/subspace")))],
  [69, 70, () => ["/obj/item/stack/ore/bluespace_crystal:5"]],
  [71, 72, () => ["/obj/item/pickaxe/drill"]],
  [73, 74, () => ["/obj/item/pickaxe/drill/jackhammer"]],
  [75, 76, () => ["/obj/item/pickaxe/diamond"]],
  [77, 78, () => ["/obj/item/pickaxe/drill/diamonddrill"]],
  [79, 80, () => ["/obj/item/cane", "/obj/item/clothing/head/collectable/tophat"]],
  [81, 82, () => ["/obj/item/gun/energy/plasmacutter"]],
  [83, 84, () => ["/obj/item/toy/katana"]],
  [85, 86, () => ["/obj/item/defibrillator/compact"]],
  [87, 87, () => ["/obj/item/weed_extract"]],
  [88, 88, () => ["/obj/item/organ/brain"]],
  [89, 89, () => ["/obj/item/organ/brain/alien"]],
  [90, 90, () => ["/obj/item/organ/heart"]],
  [91, 91, () => ["/obj/item/soulstone/anybody"]],
  [92, 92, () => ["/obj/item/katana"]],
  [93, 93, () => ["/obj/item/dnainjector/xraymut"]],
  [94, 94, () => ["/obj/item/storage/backpack/clown", "/obj/item/clothing/under/rank/civilian/clown", "/obj/item/clothing/shoes/clown_shoes", "/obj/item/pda/clown", "/obj/item/clothing/mask/gas/clown_hat", "/obj/item/bikehorn", "/obj/item/toy/crayon/rainbow", "/obj/item/reagent_containers/spray/waterflower"]],
  [95, 95, () => ["/obj/item/clothing/under/rank/civilian/mime", "/obj/item/clothing/shoes/sneakers/black", "/obj/item/pda/mime", "/obj/item/clothing/gloves/color/white", "/obj/item/clothing/mask/gas/mime", "/obj/item/clothing/head/beret", "/obj/item/clothing/suit/suspenders", "/obj/item/toy/crayon/mime", "/obj/item/reagent_containers/food/drinks/bottle/bottleofnothing"]],
  [96, 96, () => ["/obj/item/hand_tele"]],
  // the balaclava is made in nullspace
  [97, 97, () => ["/obj/item/clothing/mask/balaclava", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm"]],
  [98, 98, () => ["/obj/item/katana/cursed"]],
  [99, 99, () => ["/obj/item/storage/belt/champion", "/obj/item/clothing/mask/luchador"]],
  [100, 100, () => ["/obj/item/clothing/head/bearpelt"]],
];
const NULLSPACE_BALACLAVA = "/obj/item/clothing/mask/balaclava";
export class LootCrate extends SecureCrate {
  override type = "/obj/structure/closet/crate/secure/loot";
  code = "";
  lastAttempt: string | null = null;
  attempts = 10;
  codelen = 4;
  override initialize() {
    super.initialize();
    const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
    this.code = "";
    for (let i = 0; i < this.codelen; i++) {
      const d = pick(digits);
      this.code += d;
      digits.splice(digits.indexOf(d), 1); // there are never matching digits in the answer
    }
    // 100 different crates with varying chances of spawning
    const roll = rand(1, 100);
    const row = LOOT.find(([lo, hi]) => roll >= lo && roll <= hi);
    for (const spec of row?.[2]() ?? []) {
      const [path, n] = spec.split(":");
      const thing = world.spawn<Item & { amount?: number }>(path, path === NULLSPACE_BALACLAVA && roll === 97 ? null : this);
      if (n && "amount" in thing) thing.amount = Number(n);
    }
  }
  /** attack_hand(), ignoring the parent's return value */
  override attackHand(user: Mob) {
    if (!this.locked) return super.attackHand(user);
    user.toChat("<span class='notice'>The crate is locked with a Deca-code lock.</span>");
    user.client?.openWindow({ id: `textinput:lootcrate${this.id}`, kind: "textinput", title: "Deca-Code Lock", width: 300, height: 170, data: { ui: "lootcrate", action: "code", arg: "text", extra: { crate: this.id }, prompt: `Enter ${this.codelen} digits. All digits must be unique.` } });
    return true;
  }
  tryCode(user: Mob, input: string | null) {
    if (!(user instanceof Living && user.canUseTopic(this, true))) return;
    // the guess as text2num() of each character: anything but a digit is null, and a repeat (nulls too) is rejected
    const sanitised = input === null ? [] : [...input].map((ch) => (/\d/.test(ch) ? Number(ch) : null));
    const sanitycheck = new Set(sanitised).size === sanitised.length;
    if (input === this.code) {
      user.toChat("<span class='notice'>The crate unlocks!</span>");
      this.locked = false;
      this.updateIcon();
      this.tamperproof = 0; // so we don't accidentally hit it with a multitool and instantly die
    } else if (input === null || !sanitycheck || input.length !== this.codelen) {
      user.toChat("<span class='notice'>You leave the crate alone.</span>");
    } else {
      user.toChat("<span class='warning'>A red light flashes.</span>");
      this.lastAttempt = input;
      this.attempts--;
      if (this.attempts === 0) this.boom(user);
    }
  }
  /** The multitool reads out how close the last guess was (bulls and cows) */
  override async attackBy(item: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (this.locked && item.toolBehaviour === "multitool") {
      user.toChat("<span class='notice'>DECA-CODE LOCK REPORT:</span>");
      user.toChat(this.attempts === 1 ? "<span class='warning'>* Anti-Tamper Bomb will activate on next failed access attempt.</span>" : `<span class='notice'>* Anti-Tamper Bomb will activate after ${this.attempts} failed access attempts.</span>`);
      if (this.lastAttempt !== null) {
        let bulls = 0, cows = 0;
        for (let i = 0; i < this.codelen; i++) {
          if (this.code.includes(this.lastAttempt[i])) cows++;
          if (this.code[i] === this.lastAttempt[i]) {
            bulls++;
            cows--;
          }
        }
        user.toChat(`<span class='notice'>Last code attempt, ${e(this.lastAttempt)}, had ${bulls} correct digits at correct positions and ${cows} correct digits at incorrect positions.</span>`);
      }
      return true;
    }
    return super.attackBy(item, user, params);
  }
  /** this helps you not blow up so easily by overriding unlocking, which results in an immediate boom */
  override altClick(user: Mob) {
    if (!(user instanceof Living && user.canUseTopic(this, true))) return false;
    this.attackHand(user);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.locked) this.boom(user);
    return true;
  }
  override toggleLock(user: Mob, silent = false) {
    if (this.locked) this.boom(user);
    else super.toggleLock(user, silent);
  }
  override deconstruct() {
    this.boom(null);
  }
}
registerType("/obj/structure/closet/crate/secure/loot", LootCrate);
registerUI("lootcrate", (p, action, params) => {
  const c = world.get(Number(params.crate));
  if (action === "code" && c instanceof LootCrate && p.mob) c.tryCode(p.mob, params.text == null ? null : String(params.text));
});

// ---- the water cooler: paper cups ----
world.events.on("atomSpawned", (a: Atom) => {
  if (a.isType("/obj/structure/reagent_dispensers/water_cooler")) (a as Atom & { paperCups?: number }).paperCups = 25;
});
world.events.on("examinate", (_u: Mob, target: Atom, lines: string[]) => {
  if (!target.isType("/obj/structure/reagent_dispensers/water_cooler")) return;
  const n = (target as Atom & { paperCups?: number }).paperCups ?? 0;
  lines.push(n > 1 ? `There are ${n} paper cups left.` : n === 1 ? "There is one paper cup left." : "There are no paper cups left.");
});
world.events.on("preAttackHand", (target: Atom, user: Mob, out: { handled: boolean }) => {
  if (!target.isType("/obj/structure/reagent_dispensers/water_cooler") || !user.adjacent(target)) return;
  const c = target as Atom & { paperCups?: number };
  out.handled = true;
  if (!c.paperCups) return user.toChat("<span class='warning'>There aren't any cups left!</span>");
  user.visibleMessage(`<span class='notice'>${e(user.name)} takes a cup from ${e(target.name)}.</span>`, `<span class='notice'>You take a paper cup from ${e(target.name)}.</span>`);
  user.putInHands(world.spawn<Item>("/obj/item/reagent_containers/food/drinks/sillycup", target.getTurf()));
  c.paperCups--;
});

// ---- the Cabin's firepit ----
// Every change of state goes through toggleFirepit(), which flips `active` after it's been set, as in the original:
// it starts out dark, lighting it or setting it on fire leaves it dark, and putting it out lights it
export class Firepit extends Structure {
  override type = "/obj/structure/firepit";
  override density = false;
  active = true;
  override initialize() {
    super.initialize();
    this.toggleFirepit();
  }
  override attackHand(user: Mob) {
    // interact()
    if (this.active) {
      this.active = false;
      this.toggleFirepit();
    }
    void user;
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.active) {
      item.fireAct(0, 0);
      return true;
    }
    const msg = item.ignitionEffect(this, user);
    if (!msg) return super.attackBy(item, user);
    this.active = true;
    this.visibleMessage(msg);
    this.toggleFirepit();
    return true;
  }
  toggleFirepit() {
    this.active = !this.active;
    this.lightRange = this.active ? 8 : 0;
    this.iconState = this.active ? "firepit-active" : "firepit";
    this.updateIcon();
  }
  override extinguish() {
    if (this.active) {
      this.active = false;
      this.toggleFirepit();
    }
  }
  override fireAct() {
    if (!this.active) {
      this.active = true;
      this.toggleFirepit();
    }
  }
}
registerType("/obj/structure/firepit", Firepit);

// ---- the fermenting barrel (hydroponics/fermenting_barrel.dm): fruit in, wine out ----
export class FermentingBarrel extends Structure {
  override type = "/obj/structure/fermenting_barrel";
  override density = true;
  override anchored = false;
  open = false;
  speedMultiplier = 1;
  /** bluespace beaker sized, drained from the tap while closed */
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(300, this, ReagentFlag.Drainable | ReagentFlag.AmountVisible);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>It is currently ${this.open ? "open, letting you pour liquids in." : "closed, letting you draw liquids from the tap."}</span>`);
    return l;
  }
  /** makeWine() */
  makeWine(fruit: Item) {
    if (fruit.destroyed || !this.reagents) return;
    const fr = (fruit as Item & { reagents?: Reagents }).reagents;
    if (fr) fr.transferTo(this.reagents, fr.total);
    const seed = (fruit as Item & { seed?: { potency?: number } }).seed;
    const amount = Number(seed?.potency ?? resolvedVarsOf(fruit, "potency") ?? 10) / 4;
    const f = fruit as Item & { distillReagent?: unknown; winePower?: number; wineFlavor?: string | null; fillingColor?: string | null; tastes?: Record<string, number> | null };
    const distill = f.distillReagent ?? resolvedVarsOf(fruit, "distillReagent");
    const distillPath = typeof distill === "string" ? distill : (distill as { $type?: string } | null)?.$type;
    if (distillPath) this.reagents.add(distillPath, amount);
    else {
      const tastes = f.tastes ?? (resolvedVarsOf(fruit, "tastes") as Record<string, number> | undefined);
      this.reagents.add("/datum/reagent/consumable/ethanol/fruit_wine", amount, {
        names: { [String(resolvedVarsOf(fruit, "name") ?? fruit.name)]: 1 },
        color: f.fillingColor ?? resolvedVarsOf(fruit, "fillingColor"),
        boozepwr: f.winePower ?? resolvedVarsOf(fruit, "winePower") ?? 10,
        tastes: f.wineFlavor ? { [f.wineFlavor]: 1 } : tastes ? { [Object.keys(tastes)[0]]: 1 } : {},
      });
    }
    fruit.qdel();
    this.playSound("sound/effects/bubbles.ogg", 50, true);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/reagent_containers/food/snacks/grown")) {
      if (!(item as Item & { canDistill?: boolean }).canDistill) {
        user.toChat("<span class='warning'>You can't distill this into anything...</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) {
        user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand!</span>`);
        return true;
      }
      user.toChat(`<span class='notice'>You place ${e(item.name)} into ${e(this.name)} to start the fermentation process.</span>`);
      this.addTimer(() => this.makeWine(item), rand(80, 120) * this.speedMultiplier);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.open = !this.open;
    if (this.reagents) {
      if (this.open) this.reagents.flags = (this.reagents.flags & ~ReagentFlag.Drainable) | ReagentFlag.Refillable;
      else this.reagents.flags = (this.reagents.flags | ReagentFlag.Drainable) & ~ReagentFlag.Refillable;
    }
    user.toChat(this.open ? `<span class='notice'>You open ${e(this.name)}, letting you fill it.</span>` : `<span class='notice'>You close ${e(this.name)}, letting you draw from its tap.</span>`);
    this.iconState = this.open ? "barrel_open" : "barrel";
    this.updateIcon();
    return true;
  }
}
registerType("/obj/structure/fermenting_barrel", FermentingBarrel);
function resolvedVarsOf(a: Atom, key: string): unknown {
  return (a as unknown as Record<string, unknown>)[key] ?? resolvedVarsFn(a.type)[key];
}
