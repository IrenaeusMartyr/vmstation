// Assorted structures from the original: body bags (closets/bodybag.dm, items/bodybag.dm), chain link fences
// (structures/fence.dm), personal lockers (secure/personal.dm), abandoned loot crates with their deca-code lock
// (mining/abandoned_crates.dm), the water cooler (reagent_dispenser.dm) and the Cabin's firepit.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { addFingerprint } from "../forensics";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars as resolvedVarsFn } from "../../engine/typetree";
import { Closet, Structure } from "./structures";
import { Crate } from "../cargo/cargo";
import { Human } from "../mobs/human";
import { Reagents } from "../reagents/holder";
import { registerUI } from "../ui";
import { explosion } from "../explosion";
import { logBomber } from "../../admin/secrets_logs";
import { log, LogCategory } from "../../log";
import { pick, rand, pTheyre } from "../util";

// ---- body bags ----
export class BodyBag extends Closet {
  override type = "/obj/structure/closet/body_bag";
  override density = false;
  override mobStorageCapacity = 2;
  override openSound = "sound/items/zip.ogg";
  override closeSound = "sound/items/zip.ogg";
  override canWeldShut = false;
  foldedPath = "/obj/item/bodybag";
  folded: Item | null = null;
  tagged = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/closet/body_bag/bluespace")) {
      this.foldedPath = "/obj/item/bodybag/bluespace";
      this.mobStorageCapacity = 15;
    }
  }
  override close(user: Mob | null) {
    const r = super.close(user);
    if (r) this.density = false;
    return r;
  }
  override buildOverlays() {
    const o = super.buildOverlays().filter((x) => !String(x.state).endsWith("_door"));
    if (this.tagged) o.push({ icon: this.icon, state: "bodybag_label", layer: 0.2 });
    return o;
  }
  override updateIconState() {
    const base = this.isType("/obj/structure/closet/body_bag/bluespace") ? "bluebodybag" : "bodybag";
    this.iconState = this.opened ? `${base}_open` : base;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen") || item.isType("/obj/item/toy/crayon")) {
      user.client?.openWindow({ id: `textinput:bodybag${this.id}`, kind: "textinput", title: this.name, width: 340, height: 170, data: { ui: "bodybag", action: "label", arg: "text", extra: { bag: this.id }, prompt: "What would you like the label to be?", maxLength: 53 } });
      return true;
    }
    if (item.isTool("wirecutter")) {
      user.toChat(`<span class='notice'>You cut the tag off ${e(this.name)}.</span>`);
      this.name = "body bag";
      this.tagged = false;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  /** MouseDrop() onto yourself: fold it up */
  foldUp(user: Mob) {
    if (!(user instanceof Human) || !user.adjacent(this)) return;
    if (this.opened) return user.toChat(`<span class='warning'>You wrestle with ${e(this.name)}, but it won't fold while unzipped.</span>`);
    const limit = this.isType("/obj/structure/closet/body_bag/bluespace") ? this.mobStorageCapacity / 2 : 1;
    if (this.contents.length >= limit) return user.toChat(`<span class='warning'>There are too many things inside of ${e(this.name)} to fold it up!</span>`);
    this.visibleMessage(`<span class='notice'>${e(user.name)} folds up ${e(this.name)}.</span>`);
    const bag = this.folded && !this.folded.destroyed ? this.folded : world.spawn<Item>(this.foldedPath, null);
    // the bluespace bag keeps what's inside
    for (const c of [...this.contents]) c.forceMove(bag);
    user.putInHands(bag);
    this.folded = null;
    this.qdel();
  }
  /** MouseDrop() onto yourself */
  mouseDragTo(over: Atom, user: Mob) {
    if (over !== user) return false;
    this.foldUp(user);
    return true;
  }
}
registerType("/obj/structure/closet/body_bag", BodyBag);
registerUI("bodybag", (p, action, params) => {
  const bag = world.get(Number(params.bag));
  const u = p.mob;
  if (action !== "label" || !(bag instanceof BodyBag) || !u?.adjacent(bag)) return;
  const t = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 53);
  bag.name = t ? `body bag - ${t}` : "body bag";
  bag.tagged = !!t;
  bag.updateIcon();
});

export class FoldedBodyBag extends Item {
  override type = "/obj/item/bodybag";
  unfoldedPath = "/obj/structure/closet/body_bag";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/bodybag/bluespace")) this.unfoldedPath = "/obj/structure/closet/body_bag/bluespace";
  }
  override attackSelf(user: Mob) {
    this.deploy(user, user.getTurf());
  }
  /** suicide_act(): on open floor they zip themselves in; anywhere else nothing */
  override suicideAct(user: Mob): SuicideDamage {
    const T = user.loc;
    if (!T?.isTurf() || !T.isType("/turf/open")) return SuicideDamage.None;
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is crawling into ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    const R = world.spawn<BodyBag>(this.unfoldedPath, T);
    addFingerprint(R, user);
    this.qdel();
    user.forceMove(R);
    this.playSound("sound/items/zip.ogg", 15, true, -3);
    return SuicideDamage.Oxy;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.contents.length) l.push(`<span class='notice'>You can make out the shape${this.contents.length === 1 ? "" : "s"} of ${this.contents.length} object${this.contents.length === 1 ? "" : "s"} through the fabric.</span>`);
    return l;
  }
  /** deploy_bodybag() */
  deploy(user: Mob, at: Atom | null) {
    if (!at) return;
    const bag = world.spawn<BodyBag>(this.unfoldedPath, at);
    for (const c of [...this.contents]) c.forceMove(bag);
    bag.open(user);
    user.unequip(this, true);
    this.forceMove(null);
    bag.folded = this;
  }
}
registerType("/obj/item/bodybag", FoldedBodyBag);
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof FoldedBodyBag) || !target.isType("/turf/open") || !user.adjacent(target)) return;
  item.deploy(user, target);
  out.handled = true;
});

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
    void user.doAfter(100 * (item.toolspeed ?? 1), this).then((ok) => {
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

// ---- personal lockers: the first ID swiped claims it ----
export class PersonalCloset extends Closet {
  override type = "/obj/structure/closet/secure_closet/personal";
  registeredName: string | null = null;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    const id = (item as Item & { getId?(): (Item & { registeredName?: string | null }) | null }).getId?.();
    if (!id) return super.attackBy(item, user, params);
    if (this.broken) return user.toChat("<span class='danger'>It appears to be broken.</span>"), true;
    if (!id.registeredName) return true;
    if (this.allowed(user) || !this.registeredName || this.registeredName === id.registeredName) {
      // they can open all lockers, or nobody owns this, or they own this locker
      this.locked = !this.locked;
      this.updateIcon();
      if (!this.registeredName) {
        this.registeredName = id.registeredName;
        this.desc = `Owned by ${id.registeredName}.`;
      }
    } else user.toChat("<span class='danger'>Access Denied.</span>");
    return true;
  }
}
registerType("/obj/structure/closet/secure_closet/personal", PersonalCloset);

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
  // the balaclava went to nullspace in the original; it's in the crate here
  [97, 97, () => ["/obj/item/clothing/mask/balaclava", "/obj/item/gun/ballistic/automatic/pistol", "/obj/item/ammo_box/magazine/m10mm"]],
  [98, 98, () => ["/obj/item/katana/cursed"]],
  [99, 99, () => ["/obj/item/storage/belt/champion", "/obj/item/clothing/mask/luchador"]],
  [100, 100, () => ["/obj/item/clothing/head/bearpelt"]],
];
export class LootCrate extends Crate {
  override type = "/obj/structure/closet/crate/secure/loot";
  code = "";
  lastAttempt: string | null = null;
  attempts = 10;
  codelen = 4;
  override initialize() {
    super.initialize();
    this.secure = true;
    this.locked = true;
    // there are never matching digits in the answer
    const digits = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0"];
    this.code = "";
    for (let i = 0; i < this.codelen; i++) {
      const d = pick(digits);
      this.code += d;
      digits.splice(digits.indexOf(d), 1);
    }
    const roll = rand(1, 100);
    const row = LOOT.find(([lo, hi]) => roll >= lo && roll <= hi);
    for (const spec of row?.[2]() ?? []) {
      const [path, n] = spec.split(":");
      const thing = world.spawn<Item & { amount?: number }>(path, this);
      if (n && "amount" in thing) thing.amount = Number(n);
    }
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (!this.locked) return super.attackHand(user);
    user.toChat("<span class='notice'>The crate is locked with a Deca-code lock.</span>");
    user.client?.openWindow({ id: `textinput:lootcrate${this.id}`, kind: "textinput", title: "Deca-Code Lock", width: 300, height: 170, data: { ui: "lootcrate", action: "code", arg: "text", extra: { crate: this.id }, prompt: `Enter ${this.codelen} digits. All digits must be unique.`, maxLength: this.codelen } });
    return true;
  }
  tryCode(user: Mob, input: string) {
    if (!this.locked) return;
    const unique = new Set(input).size === input.length;
    if (input === this.code) {
      user.toChat("<span class='notice'>The crate unlocks!</span>");
      this.locked = false;
      this.updateIcon();
    } else if (!input || !unique || input.length !== this.codelen || !/^\d+$/.test(input)) {
      user.toChat("<span class='notice'>You leave the crate alone.</span>");
    } else {
      user.toChat("<span class='warning'>A red light flashes.</span>");
      this.lastAttempt = input;
      this.attempts--;
      if (this.attempts === 0) this.boom(user);
    }
  }
  /** The multitool reads out how close the last guess was (bulls and cows) */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.locked && item.isTool("multitool")) {
      user.toChat("<span class='notice'>DECA-CODE LOCK REPORT:</span>");
      user.toChat(this.attempts === 1 ? "<span class='warning'>* Anti-Tamper Bomb will activate on next failed access attempt.</span>" : `<span class='notice'>* Anti-Tamper Bomb will activate after ${this.attempts} failed access attempts.</span>`);
      if (this.lastAttempt) {
        let bulls = 0, cows = 0;
        for (let i = 0; i < this.codelen; i++) {
          if (this.code.includes(this.lastAttempt[i])) cows++;
          if (this.code[i] === this.lastAttempt[i]) {
            bulls++;
            cows--;
          }
        }
        user.toChat(`<span class='notice'>Last code attempt, ${this.lastAttempt}, had ${bulls} correct digits at correct positions and ${cows} correct digits at incorrect positions.</span>`);
      }
      return true;
    }
    if (this.locked && (item as Item & { getId?(): unknown }).getId?.()) {
      this.boom(user);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  override altClick(user: Mob) {
    if (!user.adjacent(this)) return false;
    this.attackHand(user);
    return true;
  }
  override emagAct(user: Mob | null) {
    if (this.locked) this.boom(user);
    return true;
  }
  override toggleLock(user: Mob) {
    if (this.locked) this.boom(user);
    else super.toggleLock(user);
  }
  /** boom(): the anti-tamper bomb */
  boom(user: Mob | null) {
    if (user) {
      user.toChat("<span class='danger'>The crate's anti-tamper system activates!</span>");
      logBomber(`${user.ckey ?? user.name} has detonated an abandoned crate`);
    }
    for (const c of [...this.contents]) c.qdel();
    const t = this.getTurf();
    this.qdel();
    if (t) explosion(t, 0, 1, 5, 5);
    log(LogCategory.Game, `abandoned crate exploded at ${t?.x},${t?.y},${t?.z}`);
  }
}
registerType("/obj/structure/closet/crate/secure/loot", LootCrate);
registerUI("lootcrate", (p, action, params) => {
  const c = world.get(Number(params.crate));
  if (action === "code" && c instanceof LootCrate && p.mob?.adjacent(c)) c.tryCode(p.mob, String(params.text ?? "").trim());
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
    this.reagents = new Reagents(300, this);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>It is currently ${this.open ? "open, letting you pour liquids in." : "closed, letting you draw liquids from the tap."}</span>`);
    if (this.reagents?.total) l.push(`It contains ${Math.round(this.reagents.total)} units of liquid.`);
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
    // pouring in while open, drawing from the tap while closed
    const c = item as Item & { reagents?: Reagents; amountPerTransfer?: number };
    if (c.reagents && this.reagents) {
      const amt = c.amountPerTransfer ?? 10;
      if (this.open) {
        const moved = c.reagents.transferTo(this.reagents, amt);
        user.toChat(moved ? `<span class='notice'>You pour ${Math.round(moved)} units into ${e(this.name)}.</span>` : `<span class='warning'>${e(item.name)} is empty.</span>`);
      } else {
        const moved = this.reagents.transferTo(c.reagents, amt);
        user.toChat(moved ? `<span class='notice'>You fill ${e(item.name)} with ${Math.round(moved)} units from the tap.</span>` : `<span class='warning'>${e(this.name)} is empty.</span>`);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    this.open = !this.open;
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
