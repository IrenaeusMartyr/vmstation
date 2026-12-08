// Beekeeping, from modules/hydroponics/beekeeping (the apiary, honeycomb, honey frames and the beekeeper suit's
// bee-friendliness) and mob/living/simple_animal/hostile/bees.dm (the bees and queens).
// An apiary with a queen and honey frames houses a swarm. Bees leave to visit hydroponics trays (healing the plant,
// clearing pests, sometimes raising yield and potency) and bring the resources home, which become honeycomb and
// new bees. A queen injected with a reagent passes it to her bees and honey. Anyone who isn't bee-friendly
// (a podperson, or someone in thick suit and hat) gets stung for opening the apiary.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { REAGENTS, Reagents, reagentName } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { ReagentContainer, Syringe } from "../reagents/containers";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { HydroTray } from "./hydroponics";
import { pick, prob, rand } from "../util";
import { subtypesOf } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";

const BEEBOX_MAX_FRAMES = 3;
const BEES_RATIO = 0.5;
const BEE_PROB_NEW_BEE = 20;
const BEE_RESOURCE_HONEYCOMB_COST = 100;
const BEE_RESOURCE_NEW_BEE_COST = 50;
const BEE_IDLE_ROAMING = 70;
const BEE_IDLE_GOHOME = 0;
const BEE_PROB_GOHOME = 35;
const BEE_PROB_GOROAM = 5;
const BEE_TRAY_RECENT_VISIT = 200;
const BEE_DEFAULT_COLOUR = "#e5e500";
const BEE_POLLINATE_YIELD_CHANCE = 33;
const BEE_POLLINATE_PEST_CHANCE = 33;
const BEE_POLLINATE_POTENCY_CHANCE = 50;
const THICKMATERIAL = 1 << 5;

/** bee_friendly(): bees, drones, podpeople, and anyone whose suit and hat are both thick */
export function beeFriendly(m: Mob): boolean {
  if (m instanceof Bee) return true;
  // Why would bees pay attention to drones?
  if (m.isType("/mob/living/simple_animal/drone")) return true;
  if (!(m instanceof Human)) return false;
  if (m.speciesId === "pod") return true;
  const suit = m.slots.wear_suit as (Item & { clothingFlags?: number }) | null;
  const head = m.slots.head as (Item & { clothingFlags?: number }) | null;
  if (suit && head && suit.isType("/obj/item/clothing") && head.isType("/obj/item/clothing")) return !!((suit.clothingFlags ?? 0) & (head.clothingFlags ?? 0) & THICKMATERIAL);
  return false;
}

// ---- the bees ----
export class Bee extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/poison/bees";
  /** The reagent the bee carries (its id), or null */
  beegent: string | null = null;
  beehome: BeeBox | null = null;
  idle = 0;
  isqueen = false;
  iconBase = "bee";
  /** The tray we're heading for, or our home when we're going back */
  objTarget: Atom | null = null;
  override initialize() {
    super.initialize();
    this.generateBeeVisuals();
  }
  override destroy() {
    if (this.beehome) this.beehome.bees.delete(this);
    this.beehome = null;
    super.destroy();
  }
  override death(gibbed = false) {
    if (this.beehome) this.beehome.bees.delete(this);
    this.beehome = null;
    this.beegent = null;
    super.death(gibbed);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.beehome) l.push("<span class='warning'>This bee is homeless!</span>");
    return l;
  }
  generateBeeVisuals() {
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const col = (this.beegent && REAGENTS.get(this.beegent)?.color) || BEE_DEFAULT_COLOUR;
    return [
      { icon: "icons/mob/bees", state: `${this.iconBase}_base`, layer: 0.1 },
      { icon: "icons/mob/bees", state: `${this.iconBase}_grey`, color: col, layer: 0.2 },
      { icon: "icons/mob/bees", state: `${this.iconBase}_wings`, layer: 0.3 },
    ];
  }
  assignReagent(R: string | null) {
    if (!R || !REAGENTS.has(R)) return;
    this.beegent = R;
    this.name = this.realName = `${this.isqueen ? "queen bee" : "bee"} (${reagentName(R)})`;
    (this as Bee & { poisonType?: string | null }).poisonType = null;
    this.generateBeeVisuals();
  }
  /** reagent_incompatible() */
  reagentIncompatible(B: Bee | null) {
    if (!B) return false;
    return (B.beegent && this.beegent && B.beegent !== this.beegent) || (!!B.beegent && !this.beegent) || (!B.beegent && !!this.beegent);
  }
  /** CanAttack(): never the bee-friendly */
  override findTarget(): Living | null {
    const t = super.findTarget();
    return t && !beeFriendly(t) ? t : null;
  }
  /** Found(): a seeded, living, unvisited tray */
  wantsTray(H: HydroTray) {
    return !!H.myseed && !H.dead && !H.recentBeeVisit;
  }
  pollinate(H: HydroTray) {
    if (this.isqueen) return;
    this.objTarget = null;
    if (!H.myseed || H.dead || H.recentBeeVisit) return;
    H.recentBeeVisit = true;
    setTimeout(() => (H.recentBeeVisit = false), BEE_TRAY_RECENT_VISIT * 100);
    const growth = this.health;
    H.adjustHealth(growth * 0.5);
    if (prob(BEE_POLLINATE_PEST_CHANCE)) H.adjustPests(-10);
    if (prob(BEE_POLLINATE_YIELD_CHANCE)) {
      H.myseed.adjustYield(1);
      H.yieldmod = 2;
    }
    if (prob(BEE_POLLINATE_POTENCY_CHANCE)) H.myseed.adjustPotency(1);
    if (this.beehome) this.beehome.beeResources = Math.min(this.beehome.beeResources + growth, 100);
  }
  override attackTarget(t: Living) {
    const before = this.lastAttack;
    super.attackTarget(t);
    if (this.lastAttack === before || !this.beegent) return;
    const r = (t as Living & { reagents?: import("../reagents/holder").Reagents }).reagents;
    if (!r) return;
    // the queen's sting touches, a worker's injects
    const sting = new Reagents(1, null);
    sting.add(this.beegent, 1, null, 300, true);
    sting.reaction(t, this.isqueen ? ReagentMethod.Touch : ReagentMethod.Inject);
    r.add(this.beegent, rand(1, 5));
  }
  /** handle_automated_action() and the bee side of FindTarget/AttackingTarget for trays and the hive */
  override aiTick() {
    if (this.client || this.stat !== Stat.Conscious) return;
    const home = this.beehome;
    if (home && this.loc === home) {
      // consider_wakeup(): resting in the hive
      if (!this.isqueen) {
        this.idle = Math.min(100, this.idle + 1);
        if (this.idle >= BEE_IDLE_ROAMING && prob(BEE_PROB_GOROAM)) this.forceMove(home.getTurf());
      }
      return;
    }
    if (!this.isqueen) {
      this.idle = Math.max(0, this.idle - 1);
      if (this.idle <= BEE_IDLE_GOHOME && prob(BEE_PROB_GOHOME) && !this.target && home) this.objTarget = home;
    }
    if (!this.beehome) {
      // move into a compatible hive with room
      for (const BB of world.instancesOf(BeeBox)) {
        if (BB.getTurf()?.z !== this.z || Math.max(Math.abs(BB.x - this.x), Math.abs(BB.y - this.y)) > this.visionRange) continue;
        if (this.reagentIncompatible(BB.queenBee) || BB.bees.size >= BB.getMaxBees()) continue;
        BB.bees.add(this);
        this.beehome = BB;
        break;
      }
    }
    // living targets come first, then trays (the queen never goes looking for trays)
    if (!this.target && !this.objTarget && !this.isqueen) {
      let best: HydroTray | null = null;
      let bestD = Infinity;
      for (const t of world.turfsInRange(this, this.visionRange)) for (const c of t.contents) {
        if (!(c instanceof HydroTray) || !this.wantsTray(c)) continue;
        const d = Math.max(Math.abs(c.x - this.x), Math.abs(c.y - this.y));
        if (d < bestD) {
          bestD = d;
          best = c;
        }
      }
      if (best) this.objTarget = best;
    }
    const o = this.objTarget;
    if (o && !this.target) {
      if (o.destroyed || o.getTurf()?.z !== this.z) {
        this.objTarget = null;
        return;
      }
      if (world.adjacent(this, o)) {
        if (o instanceof HydroTray) this.pollinate(o);
        else if (o === this.beehome) {
          this.forceMove(o);
          this.objTarget = null;
        }
        return;
      }
      const t = o.getTurf()!;
      this.glideMs = 150;
      this.step(dirToward(this.x, this.y, t.x, t.y));
      return;
    }
    super.aiTick();
  }
}
function dirToward(fx: number, fy: number, tx: number, ty: number) {
  return (ty > fy ? 1 : ty < fy ? 2 : 0) | (tx > fx ? 4 : tx < fx ? 8 : 0);
}

/** bees/toxin: a random toxin */
export class ToxinBee extends Bee {
  override type = "/mob/living/simple_animal/hostile/poison/bees/toxin";
  override initialize() {
    super.initialize();
    this.assignReagent(pick(["/datum/reagent/toxin", ...subtypesOf("/datum/reagent/toxin")]));
  }
}
export class QueenBee extends Bee {
  override type = "/mob/living/simple_animal/hostile/poison/bees/queen";
  override isqueen = true;
  override iconBase = "queen";
}
/** bees/short: unstable bees that die after a while */
export class ShortBee extends Bee {
  override type = "/mob/living/simple_animal/hostile/poison/bees/short";
  override initialize() {
    super.initialize();
    this.addTimer(() => this.stat !== Stat.Dead && this.death(), 500);
  }
}

/** /obj/item/queen_bee: a queen carried by hand; inject reagents to change her, royal jelly to split her */
export class QueenBeeItem extends Item {
  override type = "/obj/item/queen_bee";
  queen: QueenBee | null = null;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/queen_bee/bought")) this.queen = world.spawn<QueenBee>("/mob/living/simple_animal/hostile/poison/bees/queen", this);
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I instanceof Syringe) {
      const S = I.reagents;
      if (S.has("/datum/reagent/royal_bee_jelly")) {
        if (S.has("/datum/reagent/royal_bee_jelly", 5)) {
          S.remove("/datum/reagent/royal_bee_jelly", 5);
          const qb = world.spawn<QueenBeeItem>("/obj/item/queen_bee", user.getTurf());
          qb.queen = world.spawn<QueenBee>("/mob/living/simple_animal/hostile/poison/bees/queen", qb);
          if (this.queen?.beegent) qb.queen.assignReagent(this.queen.beegent);
          user.putInHands(qb);
          user.visibleMessage(`<span class='notice'>${e(user.name)} injects ${e(this.name)} with royal bee jelly, causing it to split into two bees, MORE BEES!</span>`, `<span class='warning'>You inject ${e(this.name)} with royal bee jelly, causing it to split into two bees, MORE BEES!</span>`);
        } else user.toChat("<span class='warning'>You don't have enough royal bee jelly to split a bee in two!</span>");
      } else {
        const R = S.list.slice().sort((a, b) => b.volume - a.volume)[0]?.type ?? null;
        if (R && S.has(R, 5) && this.queen) {
          S.remove(R, 5);
          this.queen.assignReagent(R);
          user.visibleMessage(`<span class='warning'>${e(user.name)} injects ${e(this.name)}'s genome with ${e(reagentName(R))}, mutating its DNA!</span>`, `<span class='warning'>You inject ${e(this.name)}'s genome with ${e(reagentName(R))}, mutating its DNA!</span>`);
          this.name = this.queen.name;
        } else user.toChat("<span class='warning'>You don't have enough units of that chemical to modify the bee's DNA!</span>");
      }
    }
    return super.attackBy(I, user, params);
  }
  override destroy() {
    this.queen?.qdel();
    this.queen = null;
    super.destroy();
  }
}

// ---- the apiary ----
export class BeeBox extends Structure {
  override type = "/obj/structure/beebox";
  override anchored = true;
  override density = true;
  queenBee: QueenBee | null = null;
  /** bees owned by the box, not only those inside it */
  bees = new Set<Bee>();
  honeycombs: Honeycomb[] = [];
  honeyFrames: Item[] = [];
  beeResources = 0;
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
    if (!this.isType("/obj/structure/beebox/premade")) return;
    this.iconState = "beebox";
    const R = this.isType("/obj/structure/beebox/premade/random") ? pick([...REAGENTS.keys()]) : null;
    this.queenBee = world.spawn<QueenBee>("/mob/living/simple_animal/hostile/poison/bees/queen", this);
    this.queenBee.beehome = this;
    this.bees.add(this.queenBee);
    this.queenBee.assignReagent(R);
    for (let i = 0; i < BEEBOX_MAX_FRAMES; i++) this.honeyFrames.push(world.spawn<Item>("/obj/item/honey_frame", this));
    for (let i = 0; i < this.getMaxBees(); i++) {
      const B = world.spawn<Bee>("/mob/living/simple_animal/hostile/poison/bees", this);
      this.bees.add(B);
      B.beehome = this;
      B.assignReagent(R);
    }
  }
  override destroy() {
    SSobj.processing.delete(this);
    this.bees.clear();
    this.honeycombs = [];
    this.queenBee = null;
    super.destroy();
  }
  process() {
    if (!this.queenBee) return;
    if (this.beeResources >= BEE_RESOURCE_HONEYCOMB_COST && this.honeycombs.length < this.getMaxHoneycomb()) {
      this.beeResources = Math.max(this.beeResources - BEE_RESOURCE_HONEYCOMB_COST, 0);
      const HC = world.spawn<Honeycomb>("/obj/item/reagent_containers/honeycomb", this);
      if (this.queenBee.beegent) HC.setReagent(this.queenBee.beegent);
      this.honeycombs.push(HC);
    }
    if (this.bees.size < this.getMaxBees()) {
      // there's always one set of worker bees
      const freebee = this.bees.size <= 1;
      if ((this.beeResources >= BEE_RESOURCE_NEW_BEE_COST && prob(BEE_PROB_NEW_BEE)) || freebee) {
        if (!freebee) this.beeResources = Math.max(this.beeResources - BEE_RESOURCE_NEW_BEE_COST, 0);
        const B = world.spawn<Bee>("/mob/living/simple_animal/hostile/poison/bees", this.getTurf());
        B.beehome = this;
        B.assignReagent(this.queenBee.beegent);
        this.bees.add(B);
      }
    }
  }
  getMaxHoneycomb() {
    return this.honeyFrames.reduce((n, f) => n + Number((f as Item & { honeycombCapacity?: number }).honeycombCapacity ?? 10), 0);
  }
  getMaxBees() {
    return this.getMaxHoneycomb() * BEES_RATIO;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (!this.queenBee) l.push("<span class='warning'>There is no queen bee! There won't bee any honeycomb without a queen!</span>");
    const half = this.getMaxBees() * 0.5;
    if (half && this.bees.size >= half) l.push("<span class='notice'>This place is aBUZZ with activity... there are lots of bees!</span>");
    l.push(`<span class='notice'>${this.beeResources}/100 resource supply.</span>`);
    l.push(`<span class='notice'>${this.beeResources}% towards a new honeycomb.</span>`);
    l.push(`<span class='notice'>${this.beeResources * 2}% towards a new bee.</span>`);
    if (this.honeycombs.length) {
      const plural = this.honeycombs.length > 1;
      l.push(`<span class='notice'>There ${plural ? "are" : "is"} ${this.honeycombs.length} uncollected honeycomb${plural ? "s" : ""} in the apiary.</span>`);
    }
    if (this.honeycombs.length >= this.getMaxHoneycomb()) l.push("<span class='warning'>There's no room for more honeycomb!</span>");
    return l;
  }
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isType("/obj/item/honey_frame")) {
      if (this.honeyFrames.length < BEEBOX_MAX_FRAMES) {
        this.visibleMessage(`<span class='notice'>${e(user.name)} adds a frame to the apiary.</span>`);
        if (!user.transferItemTo(I, this)) return true;
        this.honeyFrames.push(I);
      } else user.toChat("<span class='warning'>There's no room for any more frames in the apiary!</span>");
      return true;
    }
    if (I instanceof QueenBeeItem) {
      if (this.queenBee) return user.toChat("<span class='warning'>This hive already has a queen!</span>"), true;
      user.unequip(I, true);
      const q = I.queen;
      I.queen = null;
      if (q) {
        q.forceMove(this);
        this.bees.add(q);
        this.queenBee = q;
        q.beehome = this;
        this.visibleMessage(`<span class='notice'>${e(user.name)} sets ${e(I.name)} down inside the apiary, making it their new home.</span>`);
        let relocated = 0;
        for (const B of [...this.bees]) {
          if (!B.reagentIncompatible(q)) continue;
          this.bees.delete(B);
          B.beehome = null;
          if (B.loc === this) B.forceMove(this.getTurf());
          relocated++;
        }
        if (relocated) user.toChat("<span class='warning'>This queen has a different reagent to some of the bees who live here, those bees will not return to this apiary!</span>");
      } else user.toChat("<span class='warning'>The queen bee disappeared! Disappearing bees have been in the news lately...</span>");
      I.qdel();
      return true;
    }
    return super.attackBy(I, user, params);
  }
  /** default_unfasten_wrench(), 2 seconds */
  override async wrenchAct(user: Mob, tool: Item) {
    if (!(await tool.useTool(this, user, 20, 50))) return true;
    this.anchored = !this.anchored;
    user.toChat(`<span class='notice'>You ${this.anchored ? "" : "un"}secure ${e(this.name)}.</span>`);
    return true;
  }
  /** interact(): bees sting the unfriendly; the friendly pick what to take out */
  override attackHand(user: Mob) {
    if (!beeFriendly(user)) {
      let any = false;
      for (const B of this.bees) {
        if (B.isqueen) continue;
        if (B.loc === this) B.forceMove(this.getTurf());
        if (user instanceof Living) B.target = user;
        any = true;
      }
      this.visibleMessage(any ? `<span class='danger'>${e(user.name)} disturbs the bees!</span>` : `<span class='danger'>${e(user.name)} disturbs the ${e(this.name)} to no effect!</span>`);
      return true;
    }
    user.client?.openWindow({ id: `picker:apiary${this.id}`, kind: "picker", title: "Apiary", width: 300, height: 200, data: { ui: "apiary", action: "pick", arg: "opt", extra: { box: this.id }, options: [{ id: "frame", name: "Remove a Honey Frame" }, { id: "queen", name: "Remove the Queen Bee" }, { id: "cancel", name: "Cancel" }] } });
    return true;
  }
  removeFrame(user: Mob) {
    if (!this.honeyFrames.length) return user.toChat("<span class='warning'>There are no honey frames to remove!</span>");
    const HF = this.honeyFrames.splice(Math.floor(Math.random() * this.honeyFrames.length), 1)[0];
    if (!user.putInHand(HF, user.activeHand)) HF.forceMove(this.getTurf());
    this.visibleMessage(`<span class='notice'>${e(user.name)} removes a frame from the apiary.</span>`);
    let amt = Number((HF as Item & { honeycombCapacity?: number }).honeycombCapacity ?? 10);
    let fallen = 0;
    while (this.honeycombs.length && amt) {
      const HC = this.honeycombs.splice(Math.floor(Math.random() * this.honeycombs.length), 1)[0];
      HC.forceMove(this.getTurf());
      amt--;
      fallen++;
    }
    if (fallen) this.visibleMessage(`<span class='notice'>${e(user.name)} scrapes ${fallen > 1 ? fallen : "a"} honeycomb${fallen > 1 ? "s" : ""} off of the frame.</span>`);
  }
  removeQueen(user: Mob) {
    const q = this.queenBee;
    if (!q || q.loc !== this) return user.toChat("<span class='warning'>There is no queen bee to remove!</span>");
    const QB = world.spawn<QueenBeeItem>("/obj/item/queen_bee", null);
    q.forceMove(QB);
    this.bees.delete(q);
    QB.queen = q;
    QB.name = q.name;
    if (!user.putInHand(QB, user.activeHand)) QB.forceMove(this.getTurf());
    this.visibleMessage(`<span class='notice'>${e(user.name)} removes the queen from the apiary.</span>`);
    this.queenBee = null;
  }
  override deconstruct() {
    world.spawn("/obj/item/stack/sheet/mineral/wood", this.getTurf(), { amount: 20 });
    for (const B of this.bees) if (B.loc === this) B.forceMove(this.getTurf());
    for (const HF of this.honeyFrames) if (HF.loc === this) HF.forceMove(this.getTurf());
    this.qdel();
  }
}

/** honeycomb.dm */
export class Honeycomb extends ReagentContainer {
  override type = "/obj/item/reagent_containers/honeycomb";
  honeyColor = "";
  override initialize() {
    super.initialize();
    this.pixelX = rand(-8, 8);
    this.pixelY = rand(-8, 8);
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    return [this.honeyColor ? { icon: this.icon, state: "greyscale_honey", color: this.honeyColor, layer: 0.1 } : { icon: this.icon, state: "/datum/reagent/consumable/honey", layer: 0.1 }];
  }
  setReagent(R: string) {
    if (REAGENTS.has(R)) {
      this.name = `honeycomb (${reagentName(R)})`;
      this.honeyColor = REAGENTS.get(R)?.color ?? "";
      this.reagents.add(R, 5);
    } else this.honeyColor = "";
    this.updateIcon();
  }
}

import { registerUI } from "../ui";
registerUI("apiary", (p, _action, params) => {
  const box = world.get(Number(params.box));
  const user = p.mob;
  if (!(box instanceof BeeBox) || !user || !user.adjacent(box)) return;
  if (params.opt === "frame") box.removeFrame(user);
  else if (params.opt === "queen") box.removeQueen(user);
});

registerType("/mob/living/simple_animal/hostile/poison/bees", Bee);
registerType("/mob/living/simple_animal/hostile/poison/bees/toxin", ToxinBee);
registerType("/mob/living/simple_animal/hostile/poison/bees/queen", QueenBee);
registerType("/mob/living/simple_animal/hostile/poison/bees/short", ShortBee);
registerType("/obj/item/queen_bee", QueenBeeItem);
registerType("/obj/structure/beebox", BeeBox);
registerType("/obj/item/reagent_containers/honeycomb", Honeycomb);
