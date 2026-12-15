// Ported from game/objects/structures/showcase.dm (exhibits, and taking them apart), fireplace.dm, the bonfire
// in modules/hydroponics/grown/towercap.dm (stakes, grills, logs) and the basketball hoop from
// modules/holodeck/items.dm.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item, ABSTRACT } from "../../engine/item";
import { PASSTABLE, type Movable, type ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { Structure } from "./structures";
import { Living, GRAB_AGGRESSIVE } from "../mobs/living";
import { caltropCrossed, CALTROP_BYPASS_SHOES } from "../components/caltrop";
import { airOf, SSair } from "../atmos/air";
import { prob, theName, clamp, rand } from "../util";
import type { Turf } from "../../engine/turf";
import type { Overlay } from "@vmstation/shared";
import { newStack, Stack } from "../items/items";
import { prompts } from "../input";

const e = escapeHtml;

// ---- showcases ----
const CONSTRUCTED = 1, SCREWDRIVERED = 2;
export class Showcase extends Structure {
  override type = "/obj/structure/showcase";
  deconstructionState = CONSTRUCTED;
  override buildOverlays() {
    if (this.isType("/obj/structure/showcase/fakeid")) return [{ icon: this.icon, state: "id" }, { icon: this.icon, state: "id_key" }];
    if (this.isType("/obj/structure/showcase/fakesec")) return [{ icon: this.icon, state: "security" }, { icon: this.icon, state: "security_key" }];
    return [];
  }
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver") && !this.anchored) {
      this.deconstructionState = this.deconstructionState === SCREWDRIVERED ? CONSTRUCTED : SCREWDRIVERED;
      user.toChat(`<span class='notice'>You ${this.deconstructionState === CONSTRUCTED ? "screw the screws back into the showcase" : "unscrew the screws"}.</span>`);
      item.playSound("sound/items/screwdriver.ogg", 100, true);
      return true;
    }
    if (item.isTool("crowbar") && this.deconstructionState === SCREWDRIVERED) {
      if (await item.useTool(this, user, 20, 100)) {
        user.toChat("<span class='notice'>You start to crowbar the showcase apart...</span>");
        world.spawn("/obj/item/stack/sheet/metal", this.getTurf()!, { amount: 4 });
        this.qdel();
      }
      return true;
    }
    if (item.isTool("wrench") && this.deconstructionState === CONSTRUCTED) {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "wrench" : "unwrench"} ${e(this.name)}.</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    user.toChat(this.deconstructionState === CONSTRUCTED ? "The showcase is fully constructed." : "The showcase has its screws loosened.");
    return out;
  }
}

// ---- fireplaces ----
const LOG_BURN_TIMER = 150, PAPER_BURN_TIMER = 5, MAXIMUM_BURN_TIMER = 3000;
export class Fireplace extends Structure {
  override type = "/obj/structure/fireplace";
  lit = false;
  /** Deciseconds of fuel waiting to burn */
  fuelAdded = 0;
  /** When the flames die, in ms */
  flameExpiry = 0;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  burnTimeRemaining() {
    return this.lit ? Math.max(0, (this.flameExpiry - Date.now()) / 100) : Math.max(0, this.fuelAdded);
  }
  adjustFuel(ds: number) {
    if (this.lit) {
      this.flameExpiry += ds * 100;
      if (this.burnTimeRemaining() > MAXIMUM_BURN_TIMER) this.flameExpiry = Date.now() + MAXIMUM_BURN_TIMER * 100;
    } else this.fuelAdded = Math.max(0, Math.min(MAXIMUM_BURN_TIMER, this.fuelAdded + ds));
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/stack/sheet/mineral/wood")) {
      const wood = item as Item & { amount: number; use(n: number): boolean };
      const room = Math.floor((MAXIMUM_BURN_TIMER - this.burnTimeRemaining()) / LOG_BURN_TIMER);
      if (room < 1) return user.toChat(`<span class='warning'>You can't fit any more of ${e(item.name)} in ${e(this.name)}!</span>`), true;
      const used = Math.min(room, wood.amount);
      wood.use(used);
      this.adjustFuel(LOG_BURN_TIMER * used);
      user.visibleMessage(`<span class='notice'>${e(user.name)} tosses some wood into ${e(this.name)}.</span>`, "<span class='notice'>You add some fuel to it.</span>");
      this.updateIcon();
      return true;
    }
    if (item.isType("/obj/item/paper_bin")) {
      const bin = item as Item & { totalPaper?: number; papers?: unknown[] };
      user.visibleMessage(`<span class='notice'>${e(user.name)} throws ${e(item.name)} into ${e(this.name)}.</span>`, `<span class='notice'>You add ${e(item.name)} to ${e(this.name)}.</span>`);
      this.adjustFuel(PAPER_BURN_TIMER * (bin.totalPaper ?? bin.papers?.length ?? 30));
      item.qdel();
      return true;
    }
    if (item.isType("/obj/item/paper")) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} throws ${e(item.name)} into ${e(this.name)}.</span>`, `<span class='notice'>You throw ${e(item.name)} into ${e(this.name)}.</span>`);
      this.adjustFuel(PAPER_BURN_TIMER);
      item.qdel();
      return true;
    }
    if (this.tryLight(item, user)) return true;
    return super.attackBy(item, user);
  }
  /** try_light(): told off when it's lit or has no fuel, whatever it's hit with; lit by anything with an ignition effect */
  tryLight(item: Item, user: Mob): boolean {
    if (this.lit) {
      user.toChat("<span class='warning'>It's already lit!</span>");
      return false;
    }
    if (!this.fuelAdded) {
      user.toChat(`<span class='warning'>${e(this.name)} needs some fuel to burn!</span>`);
      return false;
    }
    const msg = item.ignitionEffect(this, user);
    if (!msg) return false;
    this.visibleMessage(msg);
    this.ignite();
    return true;
  }
  ignite() {
    this.lit = true;
    this.desc = "A large stone brick fireplace, warm and cozy.";
    this.flameExpiry = Date.now() + this.fuelAdded * 100;
    this.fuelAdded = 0;
    this.updateIcon();
    this.adjustLight();
  }
  putOut() {
    this.lit = false;
    this.desc = "A large stone brick fireplace.";
    this.updateIcon();
    this.adjustLight();
  }
  override extinguish() {
    if (this.lit) {
      const fuel = this.burnTimeRemaining();
      this.flameExpiry = 0;
      this.putOut();
      this.adjustFuel(fuel);
    }
    super.extinguish();
  }
  flameLevel() {
    const t = this.burnTimeRemaining();
    return t < 500 ? 0 : t < 1000 ? 1 : t < 1500 ? 2 : t < 2000 ? 3 : 4;
  }
  adjustLight() {
    this.lightColor = "#FAA019";
    this.lightRange = this.lit ? [1, 2, 3, 4, 6][this.flameLevel()] : 0;
  }
  override buildOverlays() {
    return this.lit ? [{ icon: this.icon, state: `fireplace_fire${this.flameLevel()}` }, { icon: this.icon, state: "fireplace_glow" }] : [];
  }
  process() {
    if (!this.lit) return;
    if (Date.now() > this.flameExpiry) return void this.putOut();
    this.playSound("sound/effects/comfyfire.ogg", 50, false);
    const t = this.getTurf();
    if (t) SSair.hotspotExpose(t, 700, 5);
    this.updateIcon();
    this.adjustLight();
  }
}

// ---- bonfires ----
export class Bonfire extends Structure {
  override type = "/obj/structure/bonfire";
  burning = false;
  grill = false;
  fireStackStrength = 5;
  get burnIcon() {
    return "bonfire_on_fire";
  }
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/bonfire/prelit")) this.addTimer(() => this.startBurning(), 1);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    return !!(mover.passFlags & PASSTABLE) || !!mover.throwing || super.canPass(mover, target, from);
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.canBuckle) o.push({ icon: this.icon, state: "bonfire_rod", py: 16, layer: -1 });
    if (this.grill) o.push({ icon: this.icon, state: "bonfire_grill" });
    return o;
  }
  override async attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof Stack && item.isType("/obj/item/stack/rods") && !this.canBuckle && !this.grill) {
      const choice = await prompts.choose(user, "What would you like to construct?", ["Stake", "Grill"]);
      if (this.destroyed || item.destroyed || !choice || this.canBuckle || this.grill) return true;
      item.use(1);
      if (choice === "Stake") {
        // Only the restrained can be tied to it
        this.canBuckle = true;
        this.buckleRequiresRestraints = true;
        user.toChat(`<span class='italics'>You add a rod to ${theName(this.name)}.</span>`);
      } else {
        this.grill = true;
        user.toChat(`<span class='italics'>You add a grill to ${theName(this.name)}.</span>`);
      }
      this.updateIcon();
    }
    if (item.isHot()) this.startBurning();
    if (!this.grill) return true;
    if (user.intent === Intent.Harm || item.itemFlags & ABSTRACT) return super.attackBy(item, user, params);
    if (item.loc !== user || !user.transferItemTo(item, this.getTurf()!)) return true;
    // Where it was clicked, without leaving the tile
    const x = Number(params?.["icon-x"]), y = Number(params?.["icon-y"]);
    if (!x || !y) return true;
    item.pixelX = clamp(x - 16, -16, 16);
    item.pixelY = clamp(y - 16, -16, 16);
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.burning) return user.toChat(`<span class='warning'>You need to extinguish ${e(this.name)} before removing the logs!</span>`), true;
    if (!this.hasBuckledMobs()) void this.dismantle(user);
    return true;
  }
  async dismantle(user: Mob) {
    if (!(await user.doAfter(50, this)) || this.destroyed) return;
    for (let i = 0; i < 5; i++) {
      const log = world.spawn<Item>("/obj/item/grown/log", this.loc);
      log.pixelX += rand(1, 4);
      log.pixelY += rand(1, 4);
    }
    if (this.canBuckle || this.grill) newStack("/obj/item/stack/rods", this.loc, 1);
    this.qdel();
  }
  override buckleMob(M: Mob, force = false, checkLoc = true, user: Mob | null = null): boolean {
    if (!super.buckleMob(M, force, checkLoc, user)) return false;
    M.pixelY += 13;
    return true;
  }
  override unbuckleMob(M: Mob, force = false): Mob | null {
    const freed = super.unbuckleMob(M, force);
    if (freed) freed.pixelY -= 13;
    return freed;
  }
  checkOxygen() {
    const air = airOf(this.getTurf());
    return !!air && air.get("o2") >= 5;
  }
  startBurning() {
    if (this.burning || !this.checkOxygen()) return;
    this.iconState = this.burnIcon;
    this.burning = true;
    this.lightColor = "#FAA019";
    this.lightRange = 6;
    this.bonfireBurn();
    SSobj.processing.add(this);
  }
  override fireAct() {
    this.startBurning();
  }
  override crossed(thing: Movable) {
    if (this.burning && !this.grill) this.bonfireBurn();
    void thing;
  }
  setAlight(l: Living) {
    l.fireStacks += this.fireStackStrength;
    l.igniteMob();
  }
  /** Burn() */
  bonfireBurn() {
    const t = this.getTurf();
    if (!t) return;
    SSair.hotspotExpose(t, 1000, 500);
    for (const a of [...t.contents]) {
      if (a === this) continue;
      if (a instanceof Living) this.setAlight(a);
      else a.fireAct(1000, 500);
    }
  }
  cook() {
    const t = this.getTurf();
    if (!t) return;
    for (const a of [...t.contents]) {
      if (a === this) continue;
      // It's still a fire
      if (a instanceof Living) this.setAlight(a);
      else if (a instanceof Item && prob(20)) a.microwaveAct(null);
    }
  }
  process() {
    if (!this.checkOxygen()) return void this.extinguish();
    if (this.grill) this.cook();
    else this.bonfireBurn();
  }
  override extinguish() {
    if (!this.burning) return;
    this.iconState = "bonfire";
    this.burning = false;
    this.lightRange = 0;
    SSobj.processing.delete(this);
  }
}

// ---- the basketball hoop ----
export class Holohoop extends Structure {
  override type = "/obj/structure/holohoop";
  override attackBy(item: Item, user: Mob) {
    const d = Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y));
    if (d < 2 && user.transferItemTo(item, this.getTurf()!)) this.visibleMessage(`<span class='warning'>${e(user.name)} dunks ${e(item.name)} into ${e(this.name)}!</span>`);
    return true;
  }
  override attackHand(user: Mob) {
    const pulled = user.pulling;
    if (pulled instanceof Living && user.intent === Intent.Grab && user instanceof Living) {
      if (user.grabState < GRAB_AGGRESSIVE) return user.toChat("<span class='warning'>You need a better grip to do that!</span>"), true;
      pulled.forceMove(this.getTurf());
      pulled.paralyze(100);
      this.visibleMessage(`<span class='danger'>${e(user.name)} dunks ${e(pulled.name)} into ${e(this.name)}!</span>`);
      user.stopPulling();
      return true;
    }
    return super.attackHand(user);
  }
  override hitby(AM: Movable, skipcatch = false, hitpush = true, blocked = false, TT: ThrownThing | null = null): boolean {
    if (!(AM instanceof Item) || AM.isType("/obj/item/projectile")) return super.hitby(AM, skipcatch, hitpush, blocked, TT);
    if (prob(50)) {
      AM.forceMove(this.getTurf());
      this.visibleMessage(`<span class='warning'>Swish! ${e(AM.name)} lands in ${e(this.name)}.</span>`);
      return false;
    }
    this.visibleMessage(`<span class='danger'>${e(AM.name)} bounces off of ${e(this.name)}'s rim!</span>`);
    return super.hitby(AM, skipcatch, hitpush, blocked, TT);
  }
}

/** towercap.dm: bamboo stakes that go right through a shoe */
export class PunjiSticks extends Structure {
  override type = "/obj/structure/punji_sticks";
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    caltropCrossed(this, AM, 20, 30, 100, CALTROP_BYPASS_SHOES);
  }
}

registerType("/obj/structure/punji_sticks", PunjiSticks);
registerType("/obj/structure/showcase", Showcase);
registerType("/obj/structure/fireplace", Fireplace);
registerType("/obj/structure/bonfire", Bonfire);
registerType("/obj/structure/holohoop", Holohoop);
