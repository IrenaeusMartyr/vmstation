// The space ninja. Ported from modules/ninja (the suit, its abilities and energy drain, the energy katana, the
// energy net, the outfit and the event) and modules/antagonists/ninja/ninja.dm. A Spider Clan assassin arrives
// mid-round, locks into a suit that runs on a power cell, and steals power, research and people.
import { prompts } from "../input";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Human, randomizeHuman } from "../mobs/human";
import { Living } from "../mobs/living";
import { Clothing } from "../items/items";
import { Structure } from "../objects/structures";
import { Cell } from "../combat/weapons";
import { Apc } from "../power/apc";
import { EMAGGED } from "../../engine/obj";
import { Smes } from "../power/smes";
import { doSparks } from "../effects/effects";
import { beam } from "../effects/beam";
import { empulse } from "../explosion";
import { cloud } from "../reagents/special";
import { equipOutfit, landmarks, registerPostEquip } from "../jobs";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { registerEvent } from "../events/events";
import { registerUI } from "../ui";
import { station } from "../research/research";
import { AntagDatum, registerAntag } from "./antag";
import { AssassinateObjective, DebrainObjective, DownloadObjective, Objective, ProtectObjective, StealSpecialObjective, SurviveObjective } from "./objective";
import { minds, mindOf, type Mind } from "../mind";
import { Dash } from "./cult_items";
import { messageAdmins } from "../announce";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, rand } from "../util";

const e = escapeHtml;
const ICON = "icons/mob/actions/actions_ninja";
export const isNinja = (m: Mob | null | undefined): boolean => m instanceof Human && !!m.mind?.hasAntagDatum(Ninja);

// ---- the suit ----
export class NinjaSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/space_ninja";
  affecting: Human | null = null;
  cell: Cell | null = null;
  /** Research copied out of consoles and servers */
  storedResearch = new Set<string>();
  katana: EnergyKatana | null = null;
  hood: Item | null = null;
  shoes: Item | null = null;
  gloves: NinjaGloves | null = null;
  initialized = false;
  /** Ticks of cooldown left on the last ability */
  cooldown = 0;
  /** Energy per second; more again while cloaked */
  cost = 5;
  stealthCost = 25;
  /** Deciseconds per step of the suit's boot and shutdown, and how long hacking takes */
  delay = 40;
  adrenalineTransfer = 20;
  adrenalineMax = 7;
  smokeMax = 20;
  stealth = false;
  busy = false;
  smokeBombs = 10;
  adrenaline = 3;
  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/high", this);
    this.cell.maxcharge = Math.max(this.cell.maxcharge, 10000);
    this.cell.charge = 9000;
    this.cell.name = "black power cell";
    this.cell.iconState = "bscell";
  }
  randomizeParams() {
    this.cost = rand(1, 20);
    this.stealthCost = rand(20, 100);
    this.delay = rand(10, 100);
    this.smokeBombs = rand(5, 20);
    this.adrenaline = rand(1, 7);
  }
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "wear_suit") user.addAction({ id: "ninja_init", name: "Initialize Suit", icon: ICON, state: "initialize_ninja_suit", use: () => this.toggleOnOff() });
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const a of [...user.actions]) if (a.id.startsWith("ninja_")) user.removeAction(a.id);
  }
  grantAbilities(h: Human) {
    const abilities: [string, string, string, () => void][] = [
      ["ninja_smoke", "Smoke Bomb", "smoke", () => this.smoke()],
      ["ninja_boost", "Adrenaline Boost", "repulse", () => this.boost()],
      ["ninja_pulse", "EM Burst", "emp", () => this.pulse()],
      ["ninja_star", "Create Throwing Stars", "throwingstar", () => this.star()],
      ["ninja_net", "Energy Net", "energynet", () => this.netPicker()],
      ["ninja_recall", "Recall Energy Katana", "energy_katana", () => this.swordRecall()],
      ["ninja_stealth", "Toggle Stealth", "ninja_cloak", () => this.toggleStealth()],
      ["ninja_glove", "Toggle Interaction", "s-ninjan", () => this.gloves?.toggleDrain()],
    ];
    for (const [id, name, state, use] of abilities) h.addAction({ id, name, icon: ICON, state, use: () => (this.initialized ? use() : h.toChat("<span class='warning'><b>ERROR</b>: suit offline.  Please activate suit.</span>")) });
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.initialized && user === this.affecting) out.push(`All systems operational. Current energy capacity: <b>${Math.round(this.cell?.charge ?? 0)}</b>.<br>The CLOAK-tech device is <b>${this.stealth ? "active" : "inactive"}</b>.<br>There are <b>${this.smokeBombs}</b> smoke bombs remaining.<br>There are <b>${this.adrenaline}</b> adrenaline boosters remaining.`);
    return out;
  }
  /** lock_suit(): only a ninja may wear it, and only with the hood, shoes and gloves */
  lockSuit(h: Human) {
    if (!isNinja(h)) {
      h.toChat("<span class='danger'><b>fÄTaL ÈÈRRoR</b>: 382200-*#00CÖDE <b>RED</b><br>UNAUHORIZED USÈ DETÈCeD<br>CoMMÈNCING SUB-R0UIN3 13...<br>TÈRMInATING U-U-USÈR...</span>");
      h.gib();
      return false;
    }
    const need: [string, string, string][] = [["head", "/obj/item/clothing/head/helmet/space/space_ninja", "100113 UNABLE TO LOCATE HEAD GEAR"], ["shoes", "/obj/item/clothing/shoes/space_ninja", "122011 UNABLE TO LOCATE FOOT GEAR"], ["gloves", "/obj/item/clothing/gloves/space_ninja", "110223 UNABLE TO LOCATE HAND GEAR"]];
    for (const [slot, path, err] of need) if (!h.slots[slot as "head"]?.isType(path)) return h.toChat(`<span class='userdanger'>ERROR</span>: ${err}<br>ABORTING...`), false;
    this.affecting = h;
    this.hood = h.slots.head ?? null;
    this.shoes = h.slots.shoes ?? null;
    this.gloves = h.slots.gloves as NinjaGloves;
    for (const i of [this, this.hood, this.shoes, this.gloves]) if (i) i.itemFlags |= NODROP;
    this.slowdown = 0;
    if (this.shoes) this.shoes.slowdown -= 1;
    return true;
  }
  unlockSuit() {
    this.affecting = null;
    for (const i of [this, this.hood, this.shoes, this.gloves]) if (i) i.itemFlags &= ~NODROP;
    this.slowdown = 1;
    if (this.shoes) this.shoes.slowdown += 1;
    if (this.gloves) {
      this.gloves.canDrain = false;
      this.gloves.draining = false;
    }
  }
  toggleOnOff() {
    const h = this.loc;
    if (!(h instanceof Human)) return;
    if (this.busy) return h.toChat("<span class='warning'>ERROR</span>: You cannot use this function at this time.");
    if (this.initialized) return this.deinitialize(h);
    this.ninitialize(h);
  }
  /** The boot sequence, a line at a time */
  ninitialize(h: Human) {
    this.busy = true;
    h.toChat("<span class='notice'>Now initializing...</span>");
    const steps: (() => boolean | void)[] = [
      () => {
        if (!this.lockSuit(h)) return false;
        h.toChat("<span class='notice'>Securing external locking mechanism...<br>Neural-net established.</span>");
      },
      () => void h.toChat("<span class='notice'>Extending neural-net interface...<br>Now monitoring brain wave pattern...</span>"),
      () => {
        if (h.stat === Stat.Dead || h.health <= 0) {
          h.toChat("<span class='danger'><b>FÄAL ERRoR</b>: 344--93#&&21 BRAiN |/|/aVe PATT$RN <b>RED</b><br>A-A-aBoRTiNG...</span>");
          this.unlockSuit();
          return false;
        }
        this.iconState = h.gender === "female" ? "s-ninjanf" : "s-ninjan";
        h.updateIcon();
        h.toChat("<span class='notice'>Linking neural-net interface...<br>Pattern</span> <span style='color:green'><b>GREEN</b></span><span class='notice'>, continuing operation.</span>");
      },
      () => void h.toChat("<span class='notice'>VOID-shift device status: <b>ONLINE</b>.<br>CLOAK-tech device status: <b>ONLINE</b>.</span>"),
      () => void h.toChat(`<span class='notice'>Primary system status: <b>ONLINE</b>.<br>Backup system status: <b>ONLINE</b>.<br>Current energy capacity: <b>${Math.round(this.cell?.charge ?? 0)}</b>.</span>`),
      () => {
        h.toChat(`<span class='notice'>All systems operational. Welcome to <b>SpiderOS</b>, ${e(h.realName)}.</span>`);
        this.initialized = true;
        this.busy = false;
        this.grantAbilities(h);
        this.tick();
      },
    ];
    this.runSteps(steps);
  }
  deinitialize(h: Human) {
    if (this.affecting !== h) return;
    this.busy = true;
    const steps: (() => boolean | void)[] = [
      () => void h.toChat("<span class='notice'>Now de-initializing...</span>"),
      () => void h.toChat(`<span class='notice'>Logging off, ${e(h.realName)}. Shutting down <b>SpiderOS</b>.</span>`),
      () => void h.toChat("<span class='notice'>Primary system status: <b>OFFLINE</b>.<br>Backup system status: <b>OFFLINE</b>.</span>"),
      () => {
        h.toChat("<span class='notice'>VOID-shift device status: <b>OFFLINE</b>.<br>CLOAK-tech device status: <b>OFFLINE</b>.</span>");
        this.cancelStealth();
      },
      () => void h.toChat("<span class='notice'>Disconnecting neural-net interface...</span> <span style='color:green'><b>Success</b></span>"),
      () => void h.toChat("<span class='notice'>Disengaging neural-net interface...</span> <span style='color:green'><b>Success</b></span>"),
      () => {
        h.toChat("<span class='notice'>Unsecuring external locking mechanism...<br>Neural-net abolished.<br>Operation status: <b>FINISHED</b>.</span>");
        this.unlockSuit();
        this.iconState = "s-ninja";
        for (const a of [...h.actions]) if (a.id.startsWith("ninja_") && a.id !== "ninja_init") h.removeAction(a.id);
        h.updateIcon();
        this.initialized = false;
        this.busy = false;
      },
    ];
    this.runSteps(steps);
  }
  runSteps(steps: (() => boolean | void)[]) {
    const next = (i: number) => {
      if (i >= steps.length || this.destroyed) return;
      this.addTimer(() => {
        if (steps[i]() === false) {
          this.busy = false;
          return;
        }
        next(i + 1);
      }, this.delay);
    };
    next(0);
  }
  /** ntick(): the suit's running costs, once a second */
  tick() {
    if (!this.initialized || this.destroyed) return;
    this.addTimer(() => this.tick(), 10);
    if (!this.affecting || this.affecting.slots.wear_suit !== this) return this.terminate();
    const cell = this.cell!;
    if (cell.charge > 0) {
      if (this.cooldown) this.cooldown--;
      cell.charge = Math.max(0, cell.charge - this.cost - (this.stealth ? this.stealthCost : 0));
    } else {
      cell.charge = 0;
      this.cancelStealth();
    }
  }
  /** Removed from its ninja, the whole kit destroys itself */
  terminate() {
    for (const i of [this.hood, this.gloves, this.shoes]) if (i && !i.destroyed) i.qdel();
    this.initialized = false;
    this.qdel();
  }
  /** ninjacost(): returns true if the ability can't go ahead */
  ninjaCost(cost: number, check: "stealth_cancel" | "smoke" | "adrenaline" | null = null) {
    const h = this.affecting;
    const cell = this.cell!;
    if (cost && cell.charge < cost * 10) {
      h?.toChat("<span class='warning'>Not enough energy!</span>");
      return true;
    }
    cell.charge -= cost * 10;
    if (check === "stealth_cancel") this.cancelStealth();
    if (check === "smoke" && !this.smokeBombs) return h?.toChat("<span class='warning'>There are no more smoke bombs remaining!</span>"), true;
    if (check === "adrenaline" && !this.adrenaline) return h?.toChat("<span class='warning'>You do not have any more adrenaline boosters!</span>"), true;
    return this.cooldown > 0;
  }
  // ---- the abilities ----
  smoke() {
    const h = this.affecting;
    if (!h || this.ninjaCost(0, "smoke")) return;
    const t = h.getTurf();
    if (t) cloud(t, 4, "/obj/effect/particle_effect/smoke/bad", 10);
    h.playSound("sound/effects/bamf.ogg", 50, true);
    this.smokeBombs--;
    h.toChat(`<span class='notice'>There are <b>${this.smokeBombs}</b> smoke bombs remaining.</span>`);
    this.cooldown = 1;
  }
  boost() {
    const h = this.affecting;
    if (!h || this.ninjaCost(0, "adrenaline")) return;
    h.unconsciousUntil = h.stunnedUntil = h.knockdownUntil = h.paralyzedUntil = 0;
    h.adjustStaminaLoss(-75);
    h.stuttering = 0;
    h.setResting(false, true);
    h.reagents?.add("/datum/reagent/medicine/stimulants", 5);
    h.say(pick(["A CORNERED FOX IS MORE DANGEROUS THAN A JACKAL!", "HURT ME MOOORRREEE!", "IMPRESSIVE!"]));
    this.adrenaline--;
    h.toChat(`<span class='notice'>There are <b>${this.adrenaline}</b> adrenaline boosts remaining.</span>`);
    this.cooldown = 3;
    this.addTimer(() => {
      h.reagents?.add("/datum/reagent/uranium/radium", this.adrenalineTransfer);
      h.toChat("<span class='danger'>You are beginning to feel the after-effect of the injection.</span>");
    }, 70);
  }
  pulse() {
    const h = this.affecting;
    if (!h || this.ninjaCost(250, "stealth_cancel")) return;
    h.playSound("sound/effects/empulse.ogg", 60, true);
    empulse(h.getTurf(), 4, 6);
    this.cooldown = 2;
  }
  star() {
    const h = this.affecting;
    if (!h || this.ninjaCost(10)) return;
    const s = world.spawn<Item>("/obj/item/throwing_star/ninja", h.getTurf());
    if (h.putInHands(s, false)) h.toChat("<span class='notice'>A throwing star has been created in your hand!</span>");
    else s.qdel();
    h.throwMode = true;
    h.updateHud();
  }
  netPicker() {
    const h = this.affecting;
    if (!h) return;
    const options = world.mobsInView(h, 7).filter((m): m is Human => m instanceof Human && m !== h);
    h.client?.openWindow({ id: "picker:ninjanet", kind: "picker", title: "Capture who?", width: 280, height: 300, data: { ui: "ninja", action: "net", arg: "target", options: options.map((m) => ({ id: String(m.id), name: m.name })) } });
  }
  net(target: Human) {
    const h = this.affecting;
    if (!h || target.destroyed || !world.inView(h, target, 7)) return;
    if (!target.client) return h.toChat("<span class='warning'>They will bring no honor to your Clan!</span>");
    const t = target.getTurf()!;
    if (t.contents.some((c) => c instanceof EnergyNet)) return h.toChat("<span class='warning'>They are already trapped inside an energy net!</span>");
    // No shooting nets through walls
    const from = h.getTurf()!;
    const steps = Math.max(Math.abs(t.x - from.x), Math.abs(t.y - from.y));
    for (let i = 1; i < steps; i++) {
      const x = world.turfAt(Math.round(from.x + ((t.x - from.x) * i) / steps), Math.round(from.y + ((t.y - from.y) * i) / steps), from.z);
      if (x?.density) return h.toChat("<span class='warning'>You may not use an energy net through solid obstacles!</span>");
    }
    if (this.ninjaCost(200, "stealth_cancel")) return;
    beam(h, target, "n_beam", "icons/effects/beam.dmi", 15);
    h.say("Get over here!");
    const n = world.spawn<EnergyNet>("/obj/structure/energy_net", t);
    n.catch(target, h);
    h.visibleMessage(`<span class='danger'>${e(h.name)} caught ${e(target.name)} with an energy net!</span>`, `<span class='notice'>You caught ${e(target.name)} with an energy net!</span>`);
  }
  swordRecall() {
    const h = this.affecting;
    const k = this.katana;
    if (!h) return;
    if (!k || k.destroyed) return h.toChat("<span class='warning'>Could not locate Energy Katana!</span>");
    if (h.holds(k)) return;
    const inView = world.inView(h, k, 7);
    const distance = k.z === h.z ? Math.max(Math.abs(k.x - h.x), Math.abs(k.y - h.y)) : 50;
    if (this.ninjaCost(inView ? 0 : distance)) return;
    const holder = k.loc;
    if (holder instanceof Mob) {
      holder.unequip(k, true);
      k.forceMove(holder.getTurf());
    } else k.forceMove(k.getTurf());
    if (inView) {
      doSparks(5, k);
      h.visibleMessage(`<span class='danger'>${e(k.name)} flies towards ${e(h.name)}!</span>`, `<span class='warning'>You hold out your hand and ${e(k.name)} flies towards you!</span>`);
      k.throwAt(h.getTurf()!, distance + 1, 2, h);
    } else k.returnToOwner(h, true);
  }
  toggleStealth() {
    const h = this.affecting;
    if (!h) return;
    if (this.busy) return h.toChat("<span class='danger'>Stealth does not appear to work!</span>");
    if (this.stealth) return void this.cancelStealth();
    if ((this.cell?.charge ?? 0) <= 0) return h.toChat("<span class='warning'>You don't have enough power to enable Stealth!</span>");
    this.stealth = true;
    h.alpha = 50;
    h.visibleMessage(`<span class='warning'>${e(h.name)} vanishes into thin air!</span>`, "<span class='notice'>You are now mostly invisible to normal detection.</span>");
  }
  cancelStealth() {
    const h = this.affecting;
    if (!h || !this.stealth) return false;
    this.stealth = false;
    h.alpha = 255;
    h.visibleMessage(`<span class='warning'>${e(h.name)} appears from thin air!</span>`, "<span class='notice'>You are now visible.</span>");
    return true;
  }
  /** Radium for adrenaline, smoke powder for smoke bombs, a bigger cell for a bigger battery */
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (user !== this.affecting) return super.attackBy(item, user, params);
    const r = (item as Item & { reagents?: { amount(p: string): number; remove(p: string, n: number): number } }).reagents;
    if (r && item.isType("/obj/item/reagent_containers/glass")) {
      if (r.amount("/datum/reagent/uranium/radium") >= this.adrenalineTransfer && this.adrenaline < this.adrenalineMax) {
        r.remove("/datum/reagent/uranium/radium", this.adrenalineTransfer);
        this.adrenaline++;
        return user.toChat(`<span class='notice'>There are now ${this.adrenaline} adrenaline boosts remaining.</span>`), true;
      }
      if (r.amount("/datum/reagent/smoke_powder") >= this.adrenalineTransfer && this.smokeBombs < this.smokeMax) {
        r.remove("/datum/reagent/smoke_powder", this.adrenalineTransfer);
        this.smokeBombs++;
        return user.toChat(`<span class='notice'>There are now ${this.smokeBombs} smoke bombs remaining.</span>`), true;
      }
    }
    if (item instanceof Cell && this.cell && item.maxcharge > this.cell.maxcharge && this.gloves?.canDrain) {
      user.toChat("<span class='notice'>Higher maximum capacity detected.<br>Upgrading...</span>");
      void user.doAfter(this.delay, this).then((ok) => {
        if (!ok || !this.gloves?.canDrain || !user.holds(item) || !this.cell) return user.toChat("<span class='danger'>Procedure interrupted. Protocol terminated.</span>");
        user.unequip(item, true);
        item.forceMove(this);
        item.charge = Math.min(item.charge + this.cell.charge, item.maxcharge);
        const old = this.cell;
        old.charge = 0;
        old.forceMove(user.getTurf());
        user.putInHands(old);
        this.cell = item;
        user.toChat(`<span class='notice'>Upgrade complete. Maximum capacity: <b>${Math.round(item.maxcharge / 100)}</b>%</span>`);
      });
      return true;
    }
    return super.attackBy(item, user, params);
  }
}

export class NinjaGloves extends Clothing {
  override type = "/obj/item/clothing/gloves/space_ninja";
  canDrain = false;
  draining = false;
  minDrain = 200;
  maxDrain = 400;
  toggleDrain() {
    const u = this.loc;
    if (u instanceof Mob) u.toChat(`You <b>${this.canDrain ? "disable" : "enable"}</b> special interaction.`);
    this.canDrain = !this.canDrain;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.itemFlags & NODROP) out.push(`The energy drain mechanism is <b>${this.canDrain ? "active" : "inactive"}</b>.`);
    return out;
  }
  /** Touch(): drain whatever's touched, if it holds power or research */
  async touch(target: Atom, h: Human, suit: NinjaSuit) {
    this.draining = true;
    let drained: number | null = null;
    try {
      drained = await drain(target, suit, h, this);
    } finally {
      this.draining = false;
    }
    if (drained === null) return false;
    if (drained) h.toChat(`<span class='notice'>Gained <b>${Math.round(drained)}</b> of energy from ${e(target.name)}.</span>`);
    else h.toChat(`<span class='danger'>${e(target.name)} has run dry of energy, you must find another source!</span>`);
    return true;
  }
}
/** ninjadrain_act(): returns the energy drained, or null if it isn't something to drain */
async function drain(target: Atom, suit: NinjaSuit, h: Human, g: NinjaGloves): Promise<number | null> {
  const cell = suit.cell!;
  let total = 0;
  const loop = async (available: () => number, take: (n: number) => void, perStep = 10) => {
    let full = false;
    while (g.canDrain && available() > 0 && !full) {
      let amount = rand(g.minDrain, g.maxDrain);
      amount = Math.min(amount, available());
      if (cell.charge + amount > cell.maxcharge) {
        amount = cell.maxcharge - cell.charge;
        full = true;
      }
      if (!(await h.doAfter(perStep, target))) break;
      doSparks(5, target);
      target.playSound("sparks", 50, true);
      take(amount);
      cell.give(amount);
      total += amount;
    }
  };
  if (target instanceof Apc) {
    const C = target.cell;
    if (!C || !C.charge) return 0;
    await loop(() => C.charge, (n) => C.use(n));
    if (!(target.objFlags & EMAGGED)) {
      g.flick("apc-spark");
      target.playSound("sparks", 50, true);
      target.objFlags |= EMAGGED;
      target.locked = false;
      target.updateIcon();
    }
    return total;
  }
  if (target instanceof Smes) {
    await loop(() => target.charge, (n) => (target.charge -= n));
    return total;
  }
  if (target instanceof Cell) {
    if (!target.charge || !g.canDrain || !(await h.doAfter(30, target))) return 0;
    const got = target.charge;
    if (cell.charge + got > cell.maxcharge) cell.charge = cell.maxcharge;
    else cell.give(got);
    target.charge = 0;
    target.corrupt();
    target.updateIcon();
    return got;
  }
  if (target.isType("/obj/machinery/computer/rdconsole") || target.isType("/obj/machinery/rnd/server")) {
    h.toChat(`<span class='notice'>Hacking ${e(target.name)}...</span>`);
    const where = target.getTurf();
    for (const p of world.players) if (p.mob?.isType("/mob/living/silicon/ai")) p.mob.toChat(`<span class='userdanger'>Network Alert: Hacking attempt detected${where ? ` in ${e(where.area.name)}` : ". Unable to pinpoint location"}</span>.`);
    h.toChat("<span class='notice'>Copying files...</span>");
    if (await h.doAfter(suit.delay, target) && g.canDrain) for (const id of station.researched) suit.storedResearch.add(id);
    h.toChat("<span class='notice'>Data analyzed. Process finished.</span>");
    return null;
  }
  return null;
}
// The gloves' touch, before anything else gets the click
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (!(user instanceof Human) || user.getActiveHeld() || !user.adjacent(target) || target.isTurf()) return;
  const g = user.slots.gloves;
  const suit = user.slots.wear_suit;
  if (!(g instanceof NinjaGloves) || !(suit instanceof NinjaSuit) || !g.canDrain || g.draining) return;
  if (!(target instanceof Apc || target instanceof Smes || target instanceof Cell || target.isType("/obj/machinery/computer/rdconsole") || target.isType("/obj/machinery/rnd/server"))) return;
  result.handled = true;
  void g.touch(target, user, suit);
});

// ---- the energy net ----
export class EnergyNet extends Structure {
  override type = "/obj/structure/energy_net";
  override density = true;
  affecting: Human | null = null;
  master: Human | null = null;
  success = false;
  countdown = 15;
  catch(target: Human, master: Human) {
    this.affecting = target;
    this.master = master;
    const t = this.getTurf()!;
    if (target.buckledTo) (target.buckledTo as Atom & { unbuckle?(m: Living): void }).unbuckle?.(target);
    target.forceMove(t);
    target.buckledTo = this;
    this.buckledMobs.push(target);
    this.tick();
  }
  tick() {
    if (this.destroyed) return;
    const a = this.affecting;
    if (!a || a.destroyed || a.loc !== this.loc) return void this.qdel();
    if (this.countdown-- > 0) return void this.addTimer(() => this.tick(), 20);
    this.success = true;
    // Off to the holding facility, with nothing but a jumpsuit and shoes
    const t = a.getTurf()!;
    for (const i of [...a.contents]) if (i instanceof Item && i !== a.slots.w_uniform && i !== a.slots.shoes && !i.isType("/obj/item/organ") && !i.isType("/obj/item/implant")) {
      a.unequip(i, true);
      i.forceMove(t);
    }
    world.spawn("/obj/effect/temp_visual/dir_setting/ninja/phase/out", t, { dir: a.dir });
    this.visibleMessage(`${e(a.name)} suddenly vanishes!`);
    this.release();
    const holding = world.areas.get("/area/centcom/holding")?.turfs.filter((x) => !x.density) ?? [];
    const dest = holding.length ? pick(holding) : null;
    if (dest) a.forceMove(dest);
    a.toChat("<span class='danger'>You appear in a strange place!</span>");
    this.master?.toChat(`<span class='notice'><b>SUCCESS</b>: transport procedure of ${e(a.name)} complete.</span>`);
    doSparks(5, a);
    a.playSound("sound/effects/phasein.ogg", 25, true);
    this.qdel();
  }
  release() {
    const a = this.affecting;
    if (!a) return;
    a.buckledTo = null;
    this.buckledMobs = this.buckledMobs.filter((x) => x !== a);
    a.updateHud();
  }
  override destroy() {
    if (!this.success) {
      const a = this.affecting;
      this.release();
      if (a && !a.destroyed) a.visibleMessage(`${e(a.name)} was recovered from the energy net!`, "You were recovered from the energy net!", "<span class='italics'>You hear a grunt.</span>", a);
      this.master?.toChat("<span class='userdanger'>ERROR</span>: unable to initiate transport protocol. Procedure terminated.");
    }
    super.destroy();
  }
}

// ---- the energy katana ----
export class EnergyKatana extends Item {
  override type = "/obj/item/energy_katana";
  dashToggled = true;
  dash = new Dash(this, { charges: 3, maxCharges: 3, chargeRate: 30, name: "Dash", dashSound: "sound/magic/blink.ogg", rechargeSound: null, beamState: "blur", phaseIn: "/obj/effect/temp_visual/dir_setting/ninja/phase", phaseOut: "/obj/effect/temp_visual/dir_setting/ninja/phase/out" });
  override attackSelf(user: Mob) {
    this.dashToggled = !this.dashToggled;
    user.toChat(`<span class='notice'>You ${this.dashToggled ? "enable" : "disable"} the dash function on ${e(this.name)}.</span>`);
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (this.dashToggled && user instanceof Living && !proximity) this.dash.teleport(user, target);
    // Machines and silicons get the full treatment: sparks, and an emag
    if (proximity && (!(target instanceof Mob) || target.isType("/mob/living/silicon"))) {
      doSparks(5, this);
      user.playSound("sound/weapons/blade1.ogg", 50, true);
      target.emagAct(user);
    }
  }
  override pickup(user: Mob) {
    super.pickup(user);
    this.playSound("sound/items/unsheath.ogg", 25, true);
  }
  /** Thrown at (or by) its ninja: caught */
  throwImpact(hit: Atom) {
    if (hit instanceof Human && hit.slots.wear_suit instanceof NinjaSuit && hit.slots.wear_suit.katana === this) this.returnToOwner(hit, false, true);
  }
  returnToOwner(h: Human, spark = true, caught = false) {
    this.forceMove(h.getTurf());
    if (spark) {
      doSparks(5, this);
      this.playSound("sparks", 50, true);
    }
    let msg = h.putInHands(this, false) ? "Your Energy Katana teleports into your hand!" : h.equipToSlot(this, "belt") ? "Your Energy Katana teleports back to you, sheathing itself as it does so!" : "Your Energy Katana teleports to your location!";
    if (caught) msg = this.loc === h ? "You catch your Energy Katana!" : "Your Energy Katana lands at your feet!";
    h.toChat(`<span class='notice'>${msg}</span>`);
  }
}

// ---- the antagonist ----

/** /datum/objective/capture: living things brought to the holding facility with an energy net */
export class CaptureObjective extends Objective {
  override name = "capture";

  override async adminEdit(admin: Mob): Promise<void> {
    const count = await prompts.num(admin, "capture", "How many mobs to capture ?");
    if (count) this.targetAmount = count;
    this.updateExplanationText();
  }

  /** gen_amount_goal() */
  genAmountGoal(): number {
    this.targetAmount = rand(5, 10);
    this.updateExplanationText();
    return this.targetAmount;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = `Capture ${this.targetAmount} lifeform${this.targetAmount === 1 ? "" : "s"} with an energy net. Live, rare specimens are worth more.`;
  }

  /** Every mob in the holding area is worth something */
  override checkCompletion(): boolean {
    let capturedAmount = 0;
    for (const t of world.areas.get("/area/centcom/holding")?.turfs ?? []) for (const M of t.contents) {
      if (!(M instanceof Living)) continue;
      const dead = M.stat === Stat.Dead;
      if (M instanceof Human) capturedAmount += dead ? 0.5 : 1;
      // Monkeys are almost worthless
      else if (M.isType("/mob/living/carbon/monkey")) capturedAmount += 0.1;
      // Larvae are important for research
      else if (M.isType("/mob/living/carbon/alien/larva")) capturedAmount += dead ? 0.5 : 1;
      // Queens are worth three humans, other aliens two
      else if (M.isType("/mob/living/carbon/alien/humanoid/royal/queen")) capturedAmount += dead ? 1.5 : 3;
      else if (M.isType("/mob/living/carbon/alien/humanoid")) capturedAmount += dead ? 1 : 2;
    }
    return capturedAmount >= this.targetAmount;
  }
}

export class Ninja extends AntagDatum {
  override type = "/datum/antagonist/ninja";
  override showNameInCheckAntagonists = true;
  override name = "Ninja";
  override roleColor = "#00ff00";
  helpingStation = Math.random() < 0.5;
  giveObjectives = true;
  giveEquipment = true;
  override onGain() {
    if (this.giveObjectives) this.addObjectives();
    this.addMemories();
    if (this.giveEquipment) this.equipSpaceNinja();
    super.onGain();
  }

  /** equip_space_ninja() */
  equipSpaceNinja(H: Mob | null = this.owner?.current ?? null): boolean {
    return H instanceof Human && !!equipOutfit(H, "/datum/outfit/ninja");
  }
  /** addMemories() */
  private addMemories() {
    this.antagMemory += "I am an elite mercenary assassin of the mighty Spider Clan. A <font color='red'><B>SPACE NINJA</B></font>!<br>";
    this.antagMemory += "Surprise is my weapon. Shadows are my armor. Without them, I am nothing. (//initialize your suit by clicking the initialize UI button, to use abilities like stealth)!<br>";
    this.antagMemory += `Officially, ${this.helpingStation ? "Nanotrasen" : "The Syndicate"} are my employer.<br>`;
  }

  /** addObjectives(): research, theft, and protecting or killing the crew that matters */
  addObjectives(quantity = 6): void {
    // Antagonists are worth 0 and heads of staff 1: the ninja kills the ones that don't match its side
    const possibleTargets = new Map<Mind, number>();
    for (const M of minds) {
      if (!(M.current instanceof Human) || M.current.stat === Stat.Dead) continue;
      if (M.specialRole) possibleTargets.set(M, 0);
      else if (COMMAND.includes(M.assignedRole ?? "")) possibleTargets.set(M, 1);
    }
    const takeTarget = (): [Mind, boolean] | null => {
      if (!possibleTargets.size) return null;
      const M = pick([...possibleTargets.keys()]);
      const kill = (possibleTargets.get(M)! === 1) !== this.helpingStation;
      possibleTargets.delete(M);
      return [M, kill];
    };
    const possibleObjectives = [1, 2, 3, 4];
    while (this.objectives.length < quantity && possibleObjectives.length) {
      switch (possibleObjectives.splice(Math.floor(Math.random() * possibleObjectives.length), 1)[0]) {
        case 1: {
          const O = new DownloadObjective(this.owner);
          O.genAmountGoal();
          this.objectives.push(O);
          break;
        }
        case 2:
          // The original never picks a target for this one, so it is a free objective
          this.objectives.push(new StealSpecialObjective(this.owner));
          break;
        case 3: {
          const picked = takeTarget();
          if (!picked) break;
          const [M, kill] = picked;
          const O = kill ? new AssassinateObjective(this.owner) : new ProtectObjective(this.owner);
          O.target = M;
          O.explanationText = kill ? `Slay the ${M.current?.realName}, the ${M.assignedRole}.` : `Protect the ${M.current?.realName}, the ${M.assignedRole}, from harm.`;
          this.objectives.push(O);
          break;
        }
        case 4: {
          const picked = takeTarget();
          if (!picked) break;
          const [M, kill] = picked;
          if (kill) {
            const O = new DebrainObjective(this.owner);
            O.target = M;
            O.explanationText = `Steal the brain of ${M.current?.realName}.`;
            this.objectives.push(O);
          } else {
            const O = new CaptureObjective(this.owner);
            O.genAmountGoal();
            this.objectives.push(O);
          }
          break;
        }
      }
    }
    this.objectives.push(new SurviveObjective(this.owner));
  }
  override greet() {
    this.body?.client?.sendSound({ file: "sound/effects/ninja_greeting.ogg", volume: 100 });
    this.body?.toChat("I am an elite mercenary assassin of the mighty Spider Clan. A <font color='red'><b>SPACE NINJA</b></font>!");
    this.body?.toChat("Surprise is my weapon. Shadows are my armor. Without them, I am nothing. (Initialize your suit with its button to use abilities like stealth)!");
    this.body?.toChat(`Officially, ${this.helpingStation ? "Nanotrasen" : "The Syndicate"} are my employer.`);
    this.announceRole();
  }
}
const COMMAND = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer", "Quartermaster"];

/** /datum/outfit/ninja/post_equip(): the suit knows its katana, and gets its own settings */
registerPostEquip("/datum/outfit/ninja", (H) => {
  const S = H.slots.wear_suit;
  if (!(S instanceof NinjaSuit)) return;
  if (H.slots.belt instanceof EnergyKatana) S.katana = H.slots.belt;
  S.randomizeParams();
});

/** create_space_ninja(): a body with a random appearance and a ninja's name */
export function createSpaceNinja(spawnLoc: Turf) {
  const newNinja = world.spawn<Human>("/mob/living/carbon/human", spawnLoc);
  randomizeHuman(newNinja);
  newNinja.realName = newNinja.name = `${pick(namesFile("ninjatitle"))} ${pick(namesFile("ninjaname"))}`;
  newNinja.updateIcon();
  return newNinja;
}

class NinjaEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/ninja";
  override roleName = "space ninja";
  override minimumRequired = 1;
  spawnLoc: Turf | null = null;

  /** The original only counts the occurrence once a ninja spawned, and never marks one as spawned */
  override kill() {
    this.control.refund?.();
    super.kill();
  }

  protected override async spawnRole(): Promise<SpawnStatus> {
    if (!this.spawnLoc) {
      const spawnLocs = landmarks("/obj/effect/landmark/carpspawn").flatMap((L) => (L.loc?.isTurf() ? [L.loc as Turf] : []));
      if (!spawnLocs.length) {
        this.kill();
        return SpawnStatus.MapError;
      }
      this.spawnLoc = pick(spawnLocs);
    }
    const candidates = await this.getCandidates(SpecialRole.Ninja, SpecialRole.Ninja);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selectedCandidate = pickNTake(candidates)!;
    const ninja = createSpaceNinja(this.spawnLoc);
    selectedCandidate.setMob(ninja);
    const mind = mindOf(ninja);
    mind.assignedRole = SpecialRole.Ninja;
    mind.specialRole = SpecialRole.Ninja;
    mind.active = true;
    const ninjaDatum = new Ninja();
    ninjaDatum.helpingStation = prob(50);
    mind.addAntagDatum(ninjaDatum);
    this.spawnedMobs.push(ninja);
    messageAdmins(`${escapeHtml(ninja.ckey ?? "?")} has been made into a ninja by an event.`);
    log(LogCategory.Game, `${ninja.ckey} was spawned as a ninja by an event.`);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "ninja", name: "Space Ninja", path: "/datum/round_event_control/ninja", fallbackWeight: 10, maxOccurrences: 1, earliest: 40, minPlayers: 15, event: NinjaEvent });

registerUI("ninja", (p, action, params) => {
  const m = p.mob;
  if (action !== "net" || !(m instanceof Human)) return;
  const suit = m.slots.wear_suit;
  const target = world.get(Number(params.target));
  if (suit instanceof NinjaSuit && suit.initialized && target instanceof Human) suit.net(target);
});

registerType("/obj/item/clothing/suit/space/space_ninja", NinjaSuit);
registerType("/obj/item/clothing/gloves/space_ninja", NinjaGloves);
registerType("/obj/structure/energy_net", EnergyNet);
registerType("/obj/item/energy_katana", EnergyKatana);
registerAntag(Ninja);
