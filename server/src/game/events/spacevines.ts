// Space vines (kudzu), from code/modules/events/spacevine.dm and hydroponics/grown/kudzu.dm.
// A controller grows a cluster of vines: every process() a slice of the growth queue grows thicker (light, then
// opaque, then fully grown and entangling whoever stands in it) and tries to spread to a random neighbouring tile.
// Vines pick up random mutations as they spread, each with its own effect. Burn them, cut them, spray them with
// plant-b-gone. When the last vine of a cluster dies it leaves a pack of kudzu seeds carrying its mutations.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import type { Item } from "../../engine/item";
import { Intent, Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Seed } from "../botany/seeds";
import { Space } from "../turfs/turfs";
import { airOf } from "../atmos/air";
import { explosion } from "../explosion";
import { messageAdmins } from "../announce";
import { registerEvent } from "./events";
import { RoundEvent } from "./round_event";
import { pick, prob, rand } from "../util";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";

const POSITIVE = 1, NEGATIVE = 2, MINOR_NEGATIVE = 3;

/** isvineimmune(): things of the vines or plants factions */
export function isVineImmune(a: Atom | null) {
  const f = (a as Atom & { faction?: string[] } | null)?.faction;
  return a instanceof Living && !!f && (f.includes("vines") || f.includes("plants"));
}

/** /datum/spacevine_mutation */
export abstract class VineMutation {
  abstract name: string;
  severity = 1;
  hue = "";
  quality = 0;
  addToVine(v: Spacevine) {
    if (!v.mutations.includes(this)) v.mutations.push(this);
    if (this.hue) v.color = this.hue;
  }
  processMutation(_v: Spacevine) {}
  /** return 1 to survive the heat */
  processTemperature(_v: Spacevine, _temp: number): number {
    return 0;
  }
  onBirth(_v: Spacevine) {}
  onGrow(_v: Spacevine) {}
  onDeath(_v: Spacevine) {}
  onHit(_v: Spacevine, _hitter: Mob | null, _item: Item | null, damage: number) {
    return damage;
  }
  onCross(_v: Spacevine, _crosser: Living) {}
  /** return 1 to block plant-b-gone */
  onChem(_v: Spacevine, _reagent: string): number {
    return 0;
  }
  /** return 1 to stop it being eaten */
  onEat(_v: Spacevine, _eater: Living): number {
    return 0;
  }
  onSpread(_v: Spacevine, _target: Turf) {}
  onBuckle(_v: Spacevine, _m: Living) {}
  /** return 1 to survive the blast (for now) */
  onExplosion(_severity: number, _v: Spacevine): number {
    return 0;
  }
}

class Light extends VineMutation {
  name = "light";
  override hue = "#ffff00";
  override quality = POSITIVE;
  override severity = 4;
  override onGrow(v: Spacevine) {
    if (v.energy) {
      v.lightRange = this.severity;
      v.lightPower = 0.3;
    }
  }
}
class Toxicity extends VineMutation {
  name = "toxic";
  override hue = "#ff00ff";
  override severity = 10;
  override quality = NEGATIVE;
  override onCross(_v: Spacevine, m: Living) {
    if (m.isType("/mob/living/silicon")) return;
    if (prob(this.severity) && !isVineImmune(m)) {
      m.toChat("<span class='alert'>You accidentally touch the vine and feel a strange sensation.</span>");
      m.adjustToxLoss(5);
    }
  }
  override onEat(_v: Spacevine, m: Living) {
    if (!isVineImmune(m)) m.adjustToxLoss(5);
    return 0;
  }
}
/** OH SHIT IT CAN CHAINREACT RUN!!! */
class Explosive extends VineMutation {
  name = "explosive";
  override hue = "#ff0000";
  override quality = NEGATIVE;
  override severity = 2;
  override onExplosion(severity: number, v: Spacevine) {
    if (severity < 3) {
      v.qdel();
      return 0;
    }
    v.addTimer(() => v.qdel(), 5);
    return 1;
  }
  override onDeath(v: Spacevine) {
    explosion(v, 0, 0, this.severity, 0, false);
  }
}
class FireProof extends VineMutation {
  name = "fire proof";
  override hue = "#ff8888";
  override quality = MINOR_NEGATIVE;
  override processTemperature() {
    return 1;
  }
  override onHit(_v: Spacevine, _h: Mob | null, item: Item | null, damage: number) {
    return item && item.damtype === "fire" ? 0 : damage;
  }
}
class VineEating extends VineMutation {
  name = "vine eating";
  override hue = "#ff7700";
  override quality = MINOR_NEGATIVE;
  override onSpread(_v: Spacevine, t: Turf) {
    // Eat all vines that are not of the same origin
    const prey = t.contents.find((c): c is Spacevine => c instanceof Spacevine);
    if (prey && !prey.mutations.includes(this)) prey.qdel();
  }
}
/** very OP, but im out of other ideas currently */
class AggressiveSpread extends VineMutation {
  name = "aggressive spreading";
  override hue = "#333333";
  override severity = 3;
  override quality = NEGATIVE;
  override onSpread(_v: Spacevine, t: Turf) {
    for (const c of [...t.contents]) if (!(c instanceof Spacevine) && !isVineImmune(c)) c.exAct(this.severity);
    t.exAct(this.severity);
  }
  override onBuckle(_v: Spacevine, m: Living) {
    m.exAct(this.severity);
  }
}
class Transparency extends VineMutation {
  name = "transparent";
  override quality = POSITIVE;
  override onGrow(v: Spacevine) {
    v.opacity = false;
    v.alpha = 125;
  }
}
/** The gas eaters: oxygen, nitrogen, carbon dioxide, plasma */
class GasEater extends VineMutation {
  constructor(public name: string, override hue: string, override quality: number, private gas: string) {
    super();
    this.severity = 3;
  }
  override processMutation(v: Spacevine) {
    const t = v.getTurf();
    if (!t?.isType("/turf/open/floor")) return;
    const air = airOf(t);
    if (!air || !air.gases[this.gas]) return;
    air.gases[this.gas] = Math.max(air.gases[this.gas] - this.severity * v.energy, 0);
  }
}
class Thorns extends VineMutation {
  name = "thorny";
  override hue = "#666666";
  override severity = 10;
  override quality = NEGATIVE;
  override onCross(v: Spacevine, m: Living) {
    if (prob(this.severity) && !isVineImmune(v)) {
      m.adjustBruteLoss(5);
      m.toChat("<span class='alert'>You cut yourself on the thorny vines.</span>");
    }
  }
  override onHit(v: Spacevine, h: Mob | null, _item: Item | null, damage: number) {
    if (prob(this.severity) && h instanceof Living && !isVineImmune(v)) {
      h.adjustBruteLoss(5);
      h.toChat("<span class='alert'>You cut yourself on the thorny vines.</span>");
    }
    return damage;
  }
}
class Woodening extends VineMutation {
  name = "hardened";
  override hue = "#997700";
  override quality = NEGATIVE;
  override onGrow(v: Spacevine) {
    if (v.energy) v.density = true;
    v.maxIntegrity = 100;
    v.objIntegrity = v.maxIntegrity;
  }
  override onHit(_v: Spacevine, _h: Mob | null, item: Item | null, damage: number) {
    return item && item.sharpness ? damage * 0.5 : damage;
  }
}
class Flowering extends VineMutation {
  name = "flowering";
  override hue = "#0A480D";
  override quality = NEGATIVE;
  override severity = 10;
  override onGrow(v: Spacevine) {
    if (v.energy === 2 && prob(this.severity) && ![...world.inRange(v, 5)].some((a) => a.isType("/obj/structure/alien/resin/flower_bud_enemy"))) world.spawn("/obj/structure/alien/resin/flower_bud_enemy", v.getTurf());
  }
  override onCross(v: Spacevine, m: Living) {
    if (prob(25)) v.entangle(m);
  }
}

/** init_subtypes(/datum/spacevine_mutation): one of each */
export const VINE_MUTATIONS: VineMutation[] = [
  new Light(), new Toxicity(), new Explosive(), new FireProof(), new VineEating(), new AggressiveSpread(), new Transparency(),
  new GasEater("oxygen consuming", "#ffff88", NEGATIVE, "o2"), new GasEater("nitrogen consuming", "#8888ff", NEGATIVE, "n2"),
  new GasEater("CO2 consuming", "#00ffff", POSITIVE, "co2"), new GasEater("toxins consuming", "#ffbbff", POSITIVE, "plasma"),
  new Thorns(), new Woodening(), new Flowering(),
];
export const mutationByName = (n: string) => VINE_MUTATIONS.find((m) => m.name === n) ?? null;

export class Spacevine extends Structure {
  override type = "/obj/structure/spacevine";
  override anchored = true;
  override density = false;
  override maxIntegrity = 50;
  energy = 0;
  master: VineController | null = null;
  mutations: VineMutation[] = [];
  override initialize() {
    super.initialize();
    this.mutations = [];
    this.objIntegrity = this.maxIntegrity;
    this.color = "#ffffff";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`This one is a ${this.mutations.length ? this.mutations.map((m) => m.name).join(" ") : "normal"} vine.`);
    return l;
  }
  override destroy() {
    for (const m of this.mutations) m.onDeath(this);
    this.master?.vineDestroyed(this);
    this.mutations = [];
    this.opacity = false;
    this.unbuckleAll();
    super.destroy();
  }
  /** on_chem_effect(): plant-b-gone kills it half the time */
  onChem(reagent: string) {
    let override = 0;
    for (const m of this.mutations) override += m.onChem(this, reagent);
    if (!override && reagent === "/datum/reagent/toxin/plantbgone" && prob(50)) this.qdel();
  }
  /** eat(): goats and xenos */
  eat(eater: Living) {
    let override = 0;
    for (const m of this.mutations) override += m.onEat(this, eater);
    if (!override) this.qdel();
  }
  /** attacked_by(): sharp and burning things do four times the damage */
  override attackBy(item: Item, user: Mob) {
    if (user.intent === Intent.Help && !item.force) return super.attackBy(item, user);
    let dealt = item.force;
    if (item.sharpness) dealt *= 4;
    if (item.damtype === "fire") dealt *= 4;
    for (const m of this.mutations) dealt = m.onHit(this, user, item, dealt);
    user.changeNextMove(8);
    user.doAttackAnimation?.(this, item);
    this.takeDamage(dealt, item.damtype === "fire" ? "burn" : "brute", "melee", true);
    return true;
  }
  override crossed(thing: Movable) {
    if (thing instanceof Living) for (const m of this.mutations) m.onCross(this, thing);
  }
  /** attack_hand ignores the parent's return value: mutations react, then you try to pull free */
  override attackHand(user: Mob) {
    for (const m of this.mutations) m.onHit(this, user, null, 0);
    for (const b of [...this.buckledMobs]) if (b instanceof Living) void this.userUnbuckle(b, user);
    return super.attackHand(user);
  }
  async userUnbuckle(m: Living, user: Mob) {
    if (m.buckledTo !== this) return;
    if (m !== user) user.visibleMessage(`<span class='notice'>${e(user.name)} pulls ${e(m.name)} free of the vines.</span>`);
    else m.toChat("<span class='notice'>You struggle free of the vines.</span>");
    this.unbuckle(m);
  }
  unbuckle(m: Living) {
    m.buckledTo = null;
    this.buckledMobs = this.buckledMobs.filter((x) => x !== m);
    m.updateHud?.();
  }
  unbuckleAll() {
    for (const b of [...this.buckledMobs]) if (b instanceof Living) this.unbuckle(b);
  }
  grow() {
    if (!this.energy) {
      this.iconState = pick(["Med1", "Med2", "Med3"]);
      this.energy = 1;
      this.opacity = true;
    } else {
      this.iconState = pick(["Hvy1", "Hvy2", "Hvy3"]);
      this.energy = 2;
    }
    for (const m of this.mutations) m.onGrow(this);
    this.changed();
  }
  entangleMob() {
    if (this.buckledMobs.length || !prob(25)) return;
    const t = this.getTurf();
    for (const c of [...(t?.contents ?? [])]) {
      if (!(c instanceof Living)) continue;
      this.entangle(c);
      // only capture one mob at a time
      if (this.buckledMobs.length) break;
    }
  }
  entangle(m: Living) {
    if (!m || isVineImmune(m)) return;
    for (const mu of this.mutations) mu.onBuckle(this, m);
    if (m.stat !== Stat.Dead && m.buckledTo !== this && !m.buckledTo) {
      m.toChat(`<span class='danger'>The vines ${pick(["wind", "tangle", "tighten"])} around you!</span>`);
      m.buckledTo = this;
      this.buckledMobs.push(m);
      m.updateHud?.();
    }
  }
  spread() {
    const dir = pick([1, 2, 4, 8]);
    const here = this.getTurf();
    if (!here) return;
    let step = here.getStep(dir);
    if (!step || step instanceof Space || step.density || step.contents.some((c) => c.density && !(c instanceof Spacevine) && !c.isType("/obj/structure/table") && !c.isType("/obj/structure/grille"))) return;
    for (const m of this.mutations) {
      m.onSpread(this, step);
      // in case the turf changes, to make sure no runtimes happen
      step = here.getStep(dir);
      if (!step) return;
    }
    if (!step.contents.some((c) => c instanceof Spacevine)) this.master?.spawnPiece(step, this);
  }
  override exAct(severity: number) {
    let i = 0;
    for (const m of this.mutations) i += m.onExplosion(severity, this);
    if (!i && prob(100 / severity)) this.qdel();
  }
  override temperatureExpose(_air: unknown, temp: number, _volume: number) {
    let override = 0;
    for (const m of this.mutations) override += m.processTemperature(this, temp);
    if (!override) this.qdel();
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    return isVineImmune(mover) || super.canPass(mover, target, from);
  }
}

/** /datum/spacevine_controller */
export class VineController {
  vines: Spacevine[] = [];
  growthQueue: Spacevine[] = [];
  spreadMultiplier = 5;
  spreadCap = 30;
  mutativeness = 1;
  private timer: ReturnType<typeof setInterval>;
  constructor(location: Turf, muts: VineMutation[] = [], potency: number | null = null, production: number | null = null, event: RoundEvent | null = null) {
    const SV = this.spawnPiece(location, null, muts);
    event?.announceToGhosts(SV);
    if (potency !== null) this.mutativeness = potency / 10;
    if (production !== null) {
      this.spreadCap *= production / 5;
      this.spreadMultiplier /= production / 5;
    }
    // START_PROCESSING(SSobj): every two seconds
    this.timer = setInterval(() => this.process(), 2000);
    controllers.add(this);
  }
  spawnPiece(t: Turf, parent: Spacevine | null, muts: VineMutation[] = []) {
    const v = world.spawn<Spacevine>("/obj/structure/spacevine", t);
    this.growthQueue.push(v);
    this.vines.push(v);
    v.master = this;
    if (muts.length) {
      for (const m of muts) m.addToVine(v);
      return v;
    }
    if (parent) {
      for (const m of parent.mutations) if (!v.mutations.includes(m)) v.mutations.push(m);
      v.color = parent.color;
      if (prob(this.mutativeness)) {
        const pool = VINE_MUTATIONS.filter((m) => !v.mutations.includes(m));
        if (pool.length) pick(pool).addToVine(v);
      }
    }
    for (const m of v.mutations) m.onBirth(v);
    return v;
  }
  vineDestroyed(v: Spacevine) {
    v.master = null;
    this.vines = this.vines.filter((x) => x !== v);
    this.growthQueue = this.growthQueue.filter((x) => x !== v);
    if (!this.vines.length) {
      const t = v.getTurf();
      if (t) {
        const kz = world.spawn<Kudzu>("/obj/item/seeds/kudzu", t);
        kz.mutations = [...v.mutations];
        kz.potency = Math.round(this.mutativeness * 10);
        kz.production = Math.round((this.spreadCap / 30) * 5);
      }
      this.stop();
    }
  }
  stop() {
    clearInterval(this.timer);
    controllers.delete(this);
  }
  deleteVines() {
    for (const v of [...this.vines]) v.qdel();
    this.stop();
  }
  process() {
    if (!this.vines.length) return this.stop();
    const length = Math.min(this.spreadCap, Math.max(1, this.vines.length / this.spreadMultiplier));
    let i = 0;
    const queueEnd: Spacevine[] = [];
    for (const v of [...this.growthQueue]) {
      if (v.destroyed) continue;
      i++;
      queueEnd.push(v);
      this.growthQueue = this.growthQueue.filter((x) => x !== v);
      for (const m of v.mutations) m.processMutation(v);
      // If the tile isn't fully grown it grows, otherwise it catches people
      if (v.energy < 2) {
        if (prob(20)) v.grow();
      } else v.entangleMob();
      v.spread();
      if (i >= length) break;
    }
    this.growthQueue = [...this.growthQueue, ...queueEnd];
  }
}
const controllers = new Set<VineController>();
world.events.on("roundStart", () => {
  for (const c of [...controllers]) c.stop();
});

/** Plant-b-gone and friends sprayed or splashed on a vine */
world.events.on("reagentTouchObj", (target: Atom, reagent: string) => {
  if (target instanceof Spacevine) target.onChem(reagent);
});

/** /obj/item/seeds/kudzu: throw them on the ground and you get vines. You monster */
export class Kudzu extends Seed {
  override type = "/obj/item/seeds/kudzu";
  mutations: VineMutation[] = [];
  override initialize() {
    super.initialize();
    this.mutations = [];
  }
  plant(user: Mob) {
    const t = user.loc;
    if (t instanceof Space) return false;
    if (!t?.isTurf()) {
      user.toChat(`<span class='warning'>You need more space to plant ${e(this.name)}.</span>`);
      return false;
    }
    if (t.contents.some((c) => c instanceof Spacevine)) {
      user.toChat(`<span class='warning'>There is too much kudzu here to plant ${e(this.name)}.</span>`);
      return false;
    }
    user.toChat(`<span class='notice'>You plant ${e(this.name)}.</span>`);
    messageAdmins(`Kudzu planted by ${keyName(user)} at ${areaCoord(user)}`);
    investigateLog(this, `was planted by ${keyName(user)} at ${areaCoord(user)}`, InvestigateSubject.Botany);
    new VineController(t as Turf, this.mutations, this.potency, this.production);
    this.qdel();
    return true;
  }
  override async attackSelf(user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} begins throwing seeds on the ground...</span>`);
    if (!(await user.doAfter(50, user))) return;
    if (this.plant(user)) user.toChat("<span class='notice'>You plant the kudzu. You monster.</span>");
  }
  /** Copy() keeps the vine mutations */
  override onCopy(S: Seed) {
    (S as Kudzu).mutations = [...this.mutations];
  }
  override analyzerText() {
    return `${super.analyzerText()}\n- Plant Mutations: ${this.mutations.length ? this.mutations.map((m) => e(m.name)).join(", ") : "None"}`;
  }
  /** on_chem_reaction(): what's poured on the tray prunes mutations and shifts production and potency */
  override onChemReaction(S: import("../reagents/holder").Reagents) {
    const prune = (quality: number) => {
      const list = this.mutations.filter((m) => m.quality === quality);
      if (prob(20) && list.length) this.mutations.splice(this.mutations.indexOf(pick(list)), 1);
    };
    if (S.has("/datum/reagent/space_cleaner/sterilizine", 5)) prune(NEGATIVE);
    if (S.has("/datum/reagent/fuel", 5)) prune(POSITIVE);
    if (S.has("/datum/reagent/phenol", 5)) prune(MINOR_NEGATIVE);
    if (S.has("/datum/reagent/blood", 15)) this.adjustProduction(rand(-5, 15));
    if (S.has("/datum/reagent/toxin/amatoxin", 5)) this.adjustProduction(rand(-15, 5));
    if (S.has("/datum/reagent/toxin/plasma", 5)) this.adjustPotency(rand(-15, 5));
    if (S.has("/datum/reagent/water/holywater", 10)) this.adjustPotency(rand(-5, 15));
  }
}

registerType("/obj/structure/spacevine", Spacevine);
registerType("/obj/item/seeds/kudzu", Kudzu);

// ---- the event ----
class SpacevineEvent extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spacevine";
  override start() {
    // All the empty floor turfs in the hallway areas
    const turfs: Turf[] = [];
    for (const A of world.areas.values()) {
      if (!A.isType("/area/hallway")) continue;
      for (const F of A.turfs) if (!F.density && !(F instanceof Space) && !F.contents.some((c) => c.density)) turfs.push(F);
    }
    // Pick a turf to spawn at if we can
    if (turfs.length) new VineController(pick(turfs), [], null, null, this);
  }
}
registerEvent({ id: "spacevine", name: "Spacevine", path: "/datum/round_event_control/spacevine", fallbackWeight: 15, event: SpacevineEvent });
