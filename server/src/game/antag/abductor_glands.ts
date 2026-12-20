// The abductors' experimental glands (antagonists/abductor/equipment/gland.dm and glands/*.dm). A gland replaces its
// specimen's heart and keeps it beating; once the experimentation machine starts it, it acts on its own cooldown,
// a set number of times or forever. Each also carries a few charges of mind control for the mental interface device,
// and abductors see over each specimen whether its gland is ready, active or spent.
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import type { Overlay } from "@vmstation/shared";
import { Carbon, Human, BLOOD_VOLUME_NORMAL, randomizeHuman } from "../mobs/human";
import { Living } from "../mobs/living";
import { Heart } from "../medical/internal_organs/heart";
import { getOrgan, organs, type Organ } from "../medical/organs";
import { EYE_DAMAGE } from "../medical/internal_organs/eyes";
import { getBodypart, regenerateLimb, BODYPART_ROBOTIC, ChestPart } from "../mobs/bodyparts";
import { gainTraumaType, TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_LOBOTOMY } from "../medical/traumas";
import { forceContractDisease, biotypesOf } from "../disease/disease";
import { AdvanceDisease, makeSymptom, symptomTypes, VIRUS_SYMPTOM_LIMIT } from "../disease/advance";
import { teslaZap, TESLA } from "../power/singularity";
import { atmosSpawnAir } from "../atmos/air";
import { randomReagentId } from "../reagents/holder";
import { messageAdminsHtml } from "../announce";
import { extraHudOverlays } from "../huds";
import { registerStep } from "../medical/surgery";
import { ABDUCTOR_SCIENTIST_TRAINING } from "./abductor";
import { pick, prob, rand } from "../util";
import { doTeleport, TELEPORT_CHANNEL_QUANTUM } from "../effects/teleport";
import { ALL_DIRS } from "@vmstation/shared";
import { type Gibs } from "../effects/gibs";

const BLOOD_VOLUME_OKAY = 336;
const EGG_LAYING_MESSAGES = ["lays an egg.", "squats down and croons.", "begins making a huge racket.", "begins clucking raucously."];
const T20C = 293.15;
/** The commands shown when a mind-controlled mob clicks its alert */
const mindControlCommands = new WeakMap<Mob, string>();

export class Gland extends Heart {
  override type = "/obj/item/organ/heart/gland";
  isGland = true;
  trueName = "baseline placebo referencer";
  cooldownLow = 30000;
  cooldownHigh = 30000;
  nextActivation = 0;
  /** -1 for infinite */
  uses = 0;
  humanOnly = false;
  active = false;
  mindControlUses = 1;
  mindControlDuration = 180000;
  activeMindControl = false;

  override initialize() {
    super.initialize();
    this.iconState = pick(["health", "spider", "slime", "emp", "species", "egg", "vent", "mindshock", "viral"]);
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if ((user as Living).hasTrait?.(ABDUCTOR_SCIENTIST_TRAINING) || user.isType("/mob/dead/observer")) out.push(`<span class='notice'>It is a ${e(this.trueName)}.</span>`);
    return out;
  }

  ownerCheck(): boolean {
    const o = this.owner;
    if (o instanceof Human) return true;
    return !this.humanOnly && o instanceof Carbon;
  }

  start() {
    this.active = true;
    this.nextActivation = world.time + rand(this.cooldownLow, this.cooldownHigh);
  }

  /** update_gland_hud(): the state abductors see over the specimen */
  hudState(): string {
    if (this.activeMindControl) return "hudgland_active";
    if (this.mindControlUses) return "hudgland_ready";
    return "hudgland_spent";
  }

  mindControl(command: string, user: Mob): boolean {
    const o = this.owner;
    if (!this.ownerCheck() || !this.mindControlUses || this.activeMindControl || !o) return false;
    this.mindControlUses--;
    o.toChat("<span class='userdanger'>You suddenly feel an irresistible compulsion to follow an order...</span>");
    o.toChat(`<span class='mind_control'>${e(command)}</span>`);
    this.activeMindControl = true;
    messageAdminsHtml(`${e(user.userkey ?? user.name)} sent an abductor mind control message to ${e(o.userkey ?? o.name)}: ${e(command)}`);
    o.updateHud();
    throwMindControl(o, command);
    this.addTimer(() => this.clearMindControl(), this.mindControlDuration);
    return true;
  }

  clearMindControl(): boolean {
    const o = this.owner;
    if (!this.ownerCheck() || !this.activeMindControl || !o) return false;
    o.toChat("<span class='userdanger'>You feel the compulsion fade, and you <i>completely forget</i> about your previous orders.</span>");
    o.clearAlert("mind_control");
    this.activeMindControl = false;
    return true;
  }

  override remove(M: Carbon, special = false) {
    this.active = false;
    if (Number(resolvedVars(this.type).uses ?? 0) === 1) this.uses = 1;
    this.clearMindControl();
    super.remove(M, special);
  }

  /** Insert(): starts at once, unless it went in through abductor surgery (special 2) */
  insertGland(M: Carbon, special: number | boolean = false) {
    super.insert(M, special === true || special === 1, true);
    if (special !== 2 && this.uses) this.start();
    M.updateHud();
  }
  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    if (this.uses) this.start();
  }

  override onLife() {
    // Alien glands are immune to stopping
    if (!this.beating) this.beating = true;
    if (!this.active) return;
    if (!this.ownerCheck()) {
      this.active = false;
      return;
    }
    if (this.nextActivation <= world.time) {
      this.activate();
      this.uses--;
      this.nextActivation = world.time + rand(this.cooldownLow, this.cooldownHigh);
    }
    if (!this.uses) this.active = false;
  }

  activate() {}
}

/** throw_alert("mind_control"): clicking it shows the command */
function throwMindControl(M: Living, command: string) {
  M.throwAlert("mind_control", "/obj/screen/alert/mind_control");
  mindControlCommands.set(M, command);
}
world.events.on("alertClicked", (M: Mob, id: string) => {
  if (id !== "mind_control") return;
  const command = mindControlCommands.get(M);
  if (command) M.toChat(`<span class='mind_control'>${e(command)}</span>`);
});

// ---- the glands ----

/** Anagraphic electro-scrambler: access to everything */
class AccessGland extends Gland {
  override activate() {
    this.owner?.toChat("<span class='notice'>You feel like a VIP for some reason.</span>");
    if (this.owner) vips.add(this.owner);
  }
  override remove(M: Carbon, special = false) {
    vips.delete(M);
    super.remove(M, special);
  }
}
/** Whoever the gland lets into everything */
const vips = new WeakSet<Mob>();
world.events.on("mobAllowed", (M: Mob, _O: Obj, out: { granted: boolean }) => void (vips.has(M) && (out.granted = true)));

/** Pseudonuclear hemo-destabilizer: a random reagent for blood */
class BloodGland extends Gland {
  override activate() {
    const H = this.owner;
    if (!(H instanceof Human)) return;
    H.toChat("<span class='warning'>You feel your blood heat up for a moment.</span>");
    H.exoticBlood = randomReagentId();
  }
}

/** Intrinsic pharma-provider: a dose of a random drug, medicine or toxin */
class ChemGland extends Gland {
  possibleReagents: string[] = [];
  override initialize() {
    super.initialize();
    const sub = (p: string) => subtypesOf(p).filter((x) => x !== p);
    this.possibleReagents = [...sub("/datum/reagent/drug"), ...sub("/datum/reagent/medicine"), ...subtypesOf("/datum/reagent/toxin")];
  }
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.reagents.add(pick(this.possibleReagents), 2);
    o.adjustToxLoss(-5, true);
  }
}

/** Roe/enzymatic synthesizer: lays eggs */
class EggGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.visibleMessage(`<span class='alertalien'>${e(o.name)} ${pick(EGG_LAYING_MESSAGES)}</span>`);
    world.spawn("/obj/item/reagent_containers/food/snacks/egg/gland", o.getTurf());
  }
}

/** Electron accumulator/discharger: shock immunity, and bursts of lightning */
class ElectricGland extends Gland {
  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    M.traits.add(Trait.ShockImmune, "abductor_gland");
  }
  override remove(M: Carbon, special = false) {
    M.traits.delete(Trait.ShockImmune, "abductor_gland");
    super.remove(M, special);
  }
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.visibleMessage(`<span class='danger'>${e(o.name)}'s skin starts emitting electric arcs!</span>`, "<span class='warning'>You feel electric energy building up inside you!</span>");
    o.getTurf()?.playSound("sparks", 100, true, -1);
    this.addTimer(() => this.zap(), rand(30, 100) * 100);
  }
  zap() {
    const o = this.owner;
    if (!o) return;
    teslaZap(o, 4, 8000, TESLA.MOB_DAMAGE | TESLA.OBJ_DAMAGE | TESLA.MOB_STUN);
    o.getTurf()?.playSound("sound/magic/lightningshock.ogg", 50, true);
  }
}

/** Organic replicator: rejects implants and replaces whatever is damaged or artificial with new flesh */
class HealGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    if (!biotypesOf(o).includes("organic")) return;
    for (const organ of organs(o)) if (organ.isType("/obj/item/organ/cyberimp")) return void this.rejectImplant(organ);
    const liver = getOrgan(o, "liver");
    if (!liver || liver.damage > liver.maxHealth / 2 || liver.isType("/obj/item/organ/liver/cybernetic")) return void this.replaceLiver(liver);
    const lungs = getOrgan(o, "lungs");
    if ((!lungs && !o.hasTrait(Trait.NoBreath)) || (lungs && lungs.isType("/obj/item/organ/lungs/cybernetic"))) return void this.replaceLungs(lungs);
    const eyes = getOrgan(o, "eye_sight");
    if (!eyes || o.traits.hasFrom(Trait.Nearsight, EYE_DAMAGE) || o.traits.hasFrom(Trait.Blind, EYE_DAMAGE) || eyes.isType("/obj/item/organ/eyes/robotic")) return void this.replaceEyes(eyes);
    for (const zone of ["l_arm", "r_arm", "l_leg", "r_leg"]) {
      const limb = getBodypart(o, zone);
      if (!limb) return void this.replaceLimb(zone, null);
      if (limb.getDamage() >= limb.maxDamage / 2 || limb.status === BODYPART_ROBOTIC) return void this.replaceLimb(zone, limb);
    }
    if (o.toxLoss > 40) return void this.replaceBlood();
    let toxAmount = 0;
    for (const R of o.reagents.list) if (R.type.startsWith("/datum/reagent/toxin")) toxAmount += R.volume;
    if (toxAmount > 10) return void this.replaceBlood();
    if (o.bloodVolume < BLOOD_VOLUME_OKAY) {
      o.bloodVolume = BLOOD_VOLUME_NORMAL;
      o.toChat("<span class='warning'>You feel your blood pulsing within you.</span>");
      return;
    }
    const chest = getBodypart(o, "chest");
    if (chest && (chest.getDamage() >= chest.maxDamage / 4 || chest.status === BODYPART_ROBOTIC)) this.replaceChest(chest);
  }
  /** vomit(0, TRUE, TRUE, 1, FALSE, FALSE, FALSE, TRUE): blood, with no message and no harm */
  bloodVomit(o: Human, distance = 1, stun = true) {
    o.vomit(0, true, stun, distance, false, false, false, true);
  }
  rejectImplant(implant: Organ) {
    const o = this.owner as Human;
    o.visibleMessage(`<span class='warning'>${e(o.name)} vomits up his ${e(implant.name)}!</span>`, `<span class='userdanger'>You suddenly vomit up your ${e(implant.name)}!</span>`);
    this.bloodVomit(o);
    implant.remove(o);
    implant.forceMove(o.getTurf());
  }
  speciesOrgan(o: Human, varName: string, fallback: string): string {
    const v = (o.species as unknown as Record<string, unknown>)[varName];
    const p = typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null;
    return p && typeExists(p) ? p : fallback;
  }
  replaceLiver(liver: Organ | null) {
    const o = this.owner as Human;
    if (liver) {
      o.visibleMessage(`<span class='warning'>${e(o.name)} vomits up his ${e(liver.name)}!</span>`, `<span class='userdanger'>You suddenly vomit up your ${e(liver.name)}!</span>`);
      this.bloodVomit(o);
      liver.remove(o);
      liver.forceMove(o.getTurf());
    } else o.toChat("<span class='warning'>You feel a weird rumble in your bowels...</span>");
    world.spawn<Organ>(this.speciesOrgan(o, "mutantliver", "/obj/item/organ/liver"), null).insert(o);
  }
  replaceLungs(lungs: Organ | null) {
    const o = this.owner as Human;
    if (lungs) {
      o.visibleMessage(`<span class='warning'>${e(o.name)} vomits up his ${e(lungs.name)}!</span>`, `<span class='userdanger'>You suddenly vomit up your ${e(lungs.name)}!</span>`);
      this.bloodVomit(o);
      lungs.remove(o);
      lungs.forceMove(o.getTurf());
    } else o.toChat("<span class='warning'>You feel a weird rumble inside your chest...</span>");
    world.spawn<Organ>(this.speciesOrgan(o, "mutantlungs", "/obj/item/organ/lungs"), null).insert(o);
  }
  replaceEyes(eyes: Organ | null) {
    const o = this.owner as Human;
    if (eyes) {
      o.visibleMessage(`<span class='warning'>${e(o.name)}'s ${e(eyes.name)} fall out of their sockets!</span>`, `<span class='userdanger'>Your ${e(eyes.name)} fall out of their sockets!</span>`);
      o.playSound("sound/effects/splat.ogg", 50, true);
      eyes.remove(o);
      eyes.forceMove(o.getTurf());
    } else o.toChat("<span class='warning'>You feel a weird rumble behind your eye sockets...</span>");
    this.addTimer(() => this.finishReplaceEyes(), rand(100, 200) * 100);
  }
  finishReplaceEyes() {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    world.spawn<Organ>(this.speciesOrgan(o, "mutanteyes", "/obj/item/organ/eyes"), null).insert(o);
    o.visibleMessage(`<span class='warning'>A pair of new eyes suddenly inflates into ${e(o.name)}'s eye sockets!</span>`, "<span class='userdanger'>A pair of new eyes suddenly inflates into your eye sockets!</span>");
  }
  replaceLimb(zone: string, limb: ReturnType<typeof getBodypart>) {
    const o = this.owner as Human;
    if (limb) {
      o.visibleMessage(`<span class='warning'>${e(o.name)}'s ${e(limb.name)} suddenly detaches from ${pronounTheir(o)} body!</span>`, `<span class='userdanger'>Your ${e(limb.name)} suddenly detaches from your body!</span>`);
      o.playSound(pick(["sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-01.ogg"]), 50, true, -1);
      limb.dropLimb();
    } else o.toChat(`<span class='warning'>You feel a weird tingle in your ${parseZone(zone)}... even if you don't have one.</span>`);
    this.addTimer(() => this.finishReplaceLimb(zone), rand(150, 300) * 100);
  }
  finishReplaceLimb(zone: string) {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    o.visibleMessage(`<span class='warning'>With a loud snap, ${e(o.name)}'s ${parseZone(zone)} rapidly grows back from ${pronounTheir(o)} body!</span>`, `<span class='userdanger'>With a loud snap, your ${parseZone(zone)} rapidly grows back from your body!</span>`);
    o.playSound("sound/magic/demon_consume.ogg", 50, true);
    regenerateLimb(o, zone);
  }
  replaceBlood() {
    const o = this.owner as Human;
    o.visibleMessage(`<span class='warning'>${e(o.name)} starts vomiting huge amounts of blood!</span>`, "<span class='userdanger'>You suddenly start vomiting huge amounts of blood!</span>");
    this.keepReplacingBlood();
  }
  keepReplacingBlood() {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    let keepGoing = false;
    this.bloodVomit(o, 3, false);
    o.stun(1500);
    o.adjustToxLoss(-15, true);
    o.bloodVolume = Math.min(BLOOD_VOLUME_NORMAL, o.bloodVolume + 20);
    if (o.bloodVolume < BLOOD_VOLUME_NORMAL) keepGoing = true;
    if (o.toxLoss) keepGoing = true;
    for (const R of [...o.reagents.list]) {
      if (!R.type.startsWith("/datum/reagent/toxin")) continue;
      o.reagents.remove(R.type, 4);
      if (o.reagents.has(R.type)) keepGoing = true;
    }
    if (keepGoing) this.addTimer(() => this.keepReplacingBlood(), 3000);
  }
  replaceChest(chest: NonNullable<ReturnType<typeof getBodypart>>) {
    const o = this.owner as Human;
    if (chest.status === BODYPART_ROBOTIC) {
      o.visibleMessage(`<span class='warning'>${e(o.name)}'s ${e(chest.name)} rapidly expels its mechanical components, replacing them with flesh!</span>`, `<span class='userdanger'>Your ${e(chest.name)} rapidly expels its mechanical components, replacing them with flesh!</span>`);
      o.playSound("sound/magic/clockwork/anima_fragment_attack.ogg", 50, true);
      for (let i = 0; i < 3; i++) world.spawn<Gibs>("/obj/effect/decal/cleanable/robot_debris", o.getTurf()).streak(ALL_DIRS);
    } else {
      o.visibleMessage(`<span class='warning'>${e(o.name)}'s ${e(chest.name)} sheds off its damaged flesh, rapidly replacing it!</span>`, `<span class='warning'>Your ${e(chest.name)} sheds off its damaged flesh, rapidly replacing it!</span>`);
      o.playSound("sound/effects/splat.ogg", 50, true);
      for (let i = 0; i < 3; i++) world.spawn<Gibs>("/obj/effect/decal/cleanable/blood/gibs", o.getTurf()).streak(ALL_DIRS);
    }
    const newChest = world.spawn<ChestPart>("/obj/item/bodypart/chest", null);
    newChest.replaceLimb(o, true);
    chest.qdel();
  }
}
const pronounTheir = (A: Atom) => {
  const g = (A as Atom & { gender?: string }).gender;
  return g === "male" ? "his" : g === "female" ? "her" : g === "neuter" ? "its" : "their";
};
/** parse_zone() */
function parseZone(zone: string): string {
  return ({ r_arm: "right arm", l_arm: "left arm", r_leg: "right leg", l_leg: "left leg", chest: "chest", head: "head" } as Record<string, string>)[zone] ?? zone;
}

/** Neural crosstalk uninhibitor: headaches and worse for everyone around; its command reaches everyone in view */
class MindshockGland extends Gland {
  broadcastedMobs: Human[] = [];
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='notice'>You get a headache.</span>");
    const T = o.getTurf();
    if (!T) return;
    for (const H of [...world.turfsInRange(T, 4)].flatMap((t) => t.contents)) {
      if (!(H instanceof Carbon) || H === o) continue;
      // pick(1,3): only the first and last ever happen
      switch (pick([1, 3])) {
        case 1:
          H.toChat("<span class='userdanger'>You hear a loud buzz in your head, silencing your thoughts!</span>");
          H.stun(5000);
          break;
        case 2:
          H.toChat("<span class='warning'>You hear an annoying buzz in your head.</span>");
          H.confused += 15;
          H.adjustOrganLoss("brain", 10, 160);
          break;
        case 3:
          H.hallucination += 60;
          break;
      }
    }
  }
  override mindControl(command: string, user: Mob): boolean {
    const o = this.owner;
    if (!this.ownerCheck() || !this.mindControlUses || this.activeMindControl || !o) return false;
    this.mindControlUses--;
    for (const M of world.mobsInView(o, 7)) {
      if (!(M instanceof Human) || M === o || M.stat) continue;
      this.broadcastedMobs.push(M);
      M.toChat("<span class='userdanger'>You suddenly feel an irresistible compulsion to follow an order...</span>");
      M.toChat(`<span class='mind_control'>${e(command)}</span>`);
      messageAdminsHtml(`${e(user.userkey ?? user.name)} broadcasted an abductor mind control message from ${e(o.userkey ?? o.name)} to ${e(M.userkey ?? M.name)}: ${e(command)}`);
      throwMindControl(M, command);
    }
    if (this.broadcastedMobs.length) {
      this.activeMindControl = true;
      this.addTimer(() => this.clearMindControl(), this.mindControlDuration);
    }
    o.updateHud();
    return true;
  }
  override clearMindControl(): boolean {
    if (!this.activeMindControl || !this.broadcastedMobs.length) return false;
    for (const H of this.broadcastedMobs) {
      H.toChat("<span class='userdanger'>You feel the compulsion fade, and you <i>completely forget</i> about your previous orders.</span>");
      H.clearAlert("mind_control");
    }
    this.activeMindControl = false;
    return true;
  }
}

/** Effluvium sanguine-synonym emitter: vomits a cloud of plasma */
class PlasmaGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='warning'>You feel bloated.</span>");
    this.addTimer(() => o.toChat("<span class='userdanger'>A massive stomachache overcomes you.</span>"), 15000);
    this.addTimer(() => this.vomitPlasma(), 20000);
  }
  vomitPlasma() {
    const o = this.owner;
    if (!o) return;
    o.visibleMessage(`<span class='danger'>${e(o.name)} vomits a cloud of plasma!</span>`);
    const T = o.getTurf();
    if (T && T.isType("/turf/open")) atmosSpawnAir(T, `plasma=50;TEMP=${T20C}`);
    o.vomit();
  }
}

/** Quantic de-observation matrix: swaps places with someone it saw, some time later */
class QuantumGland extends Gland {
  entangledMob: Carbon | null = null;
  override activate() {
    const o = this.owner;
    if (!o || this.entangledMob) return;
    for (const M of world.mobsInView(o, 7)) {
      if (!(M instanceof Carbon) || M === o) continue;
      this.entangledMob = M;
      this.addTimer(() => this.quantumSwap(), rand(600, 2400) * 100);
      return;
    }
  }
  quantumSwap() {
    const o = this.owner;
    const E = this.entangledMob;
    if (!E || E.destroyed) {
      this.entangledMob = null;
      return;
    }
    if (!o) return;
    const T = o.getTurf();
    const ET = E.getTurf();
    if (ET) doTeleport(o, ET, { forceMove: true, channel: TELEPORT_CHANNEL_QUANTUM });
    if (T) doTeleport(E, T, { forceMove: true, channel: TELEPORT_CHANNEL_QUANTUM });
    o.toChat("<span class='warning'>You suddenly find yourself somewhere else!</span>");
    E.toChat("<span class='warning'>You suddenly find yourself somewhere else!</span>");
    // Do not reset the entangled mob while mind control is active
    if (!this.activeMindControl) this.entangledMob = null;
  }
  override mindControl(command: string, user: Mob): boolean {
    if (!super.mindControl(command, user)) return false;
    const E = this.entangledMob;
    if (E instanceof Human && E.stat < Stat.Dead) {
      E.toChat("<span class='userdanger'>You suddenly feel an irresistible compulsion to follow an order...</span>");
      E.toChat(`<span class='mind_control'>${e(command)}</span>`);
      throwMindControl(E, command);
      messageAdminsHtml(`${e(this.owner?.userkey ?? "?")} mirrored an abductor mind control message to ${e(E.userkey ?? E.name)}: ${e(command)}`);
      this.owner?.updateHud();
    }
    return true;
  }
  override clearMindControl(): boolean {
    if (this.activeMindControl && this.entangledMob) {
      this.entangledMob.toChat("<span class='userdanger'>You feel the compulsion fade, and you completely forget about your previous orders.</span>");
      this.entangledMob.clearAlert("mind_control");
    }
    return super.clearMindControl();
  }
}

/** Gastric animation galvanizer: slimes are friends, and come out when you vomit */
class SlimeGland extends Gland {
  override insert(M: Carbon, special = false, dropIfReplaced = true) {
    super.insert(M, special, dropIfReplaced);
    const f = (M as Carbon & { faction?: string[] }).faction;
    if (f && !f.includes("slime")) f.push("slime");
    M.grantLanguage("slime");
  }
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='warning'>You feel nauseated!</span>");
    o.vomit(20);
    const S = world.spawn<Living & { friends: Map<Mob, number>; leader: Mob | null; setColour(c: string): void }>("/mob/living/simple_animal/slime", o.getTurf());
    S.setColour("grey");
    S.friends = new Map([[o, 1]]);
    S.leader = o;
  }
}

/** Araneae cloister accelerator: spiderlings crawl out to protect their nest */
class SpiderGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='warning'>You feel something crawling in your skin.</span>");
    const f = (o as Carbon & { faction?: string[] }).faction;
    if (f && !f.includes("spiders")) f.push("spiders");
    const S = world.spawn<Atom & { directive: string }>("/obj/structure/spider/spiderling", o.getTurf());
    S.directive = `Protect your nest inside ${o.realName}.`;
  }
}

/** Anthropmorphic transmorphosizer: a new look and a new species */
class TransformGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    o.toChat("<span class='notice'>You feel unlike yourself.</span>");
    randomizeHuman(o);
    o.setSpecies(pick(["human", "lizard", "fly"]));
  }
}

/** White matter randomiser: brain traumas */
class TraumaGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!(o instanceof Human)) return;
    o.toChat("<span class='warning'>You feel a spike of pain in your head.</span>");
    const resilience = rand(TRAUMA_RESILIENCE_BASIC, TRAUMA_RESILIENCE_LOBOTOMY);
    if (prob(33)) gainTraumaType(o, "/datum/brain_trauma/special", resilience);
    else if (prob(20)) gainTraumaType(o, "/datum/brain_trauma/severe", resilience);
    else gainTraumaType(o, "/datum/brain_trauma/mild", resilience);
  }
}

/** Pliant cartilage enabler: ventcrawling */
class VentcrawlGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='notice'>You feel very stretchy.</span>");
    (o as Carbon & { ventcrawler?: number }).ventcrawler = 2;
  }
}

/** Contamination incubator: a random advanced disease, carried without symptoms */
class ViralGland extends Gland {
  override activate() {
    const o = this.owner;
    if (!o) return;
    o.toChat("<span class='warning'>You feel sick.</span>");
    const A = this.randomVirus(pick([2, 6]), 6);
    A.carrier = true;
    forceContractDisease(o, A, false);
  }
  randomVirus(maxSymptoms: number, maxLevel: number): AdvanceDisease {
    if (maxSymptoms > VIRUS_SYMPTOM_LIMIT) maxSymptoms = VIRUS_SYMPTOM_LIMIT;
    const A = new AdvanceDisease("/datum/disease/advance", []);
    const possible = symptomTypes().filter((p) => {
      const lvl = Number(resolvedVars(p).level ?? 0);
      return lvl > 0 && lvl <= maxLevel;
    });
    for (let i = 0; i < maxSymptoms && possible.length; i++) A.symptoms.push(makeSymptom(possible.splice(Math.floor(Math.random() * possible.length), 1)[0]));
    // Just in case someone already made and named the same disease
    A.refresh();
    return A;
  }
}

/** DATA_HUD_ABDUCTOR: the abductor species sees each specimen's gland */
export function glandHudFor(viewer: Mob, target: Atom): Overlay | null {
  if (!(viewer instanceof Human) || viewer.speciesId !== "abductor" || !(target instanceof Carbon)) return null;
  const G = getOrgan(target, "heart");
  if (!(G instanceof Gland)) return null;
  return { icon: "icons/mob/hud", state: G.hudState(), layer: 40.3, py: 0 };
}
extraHudOverlays.push(glandHudFor);

const GLANDS: [string, new () => Gland][] = [
  ["/obj/item/organ/heart/gland", Gland],
  ["/obj/item/organ/heart/gland/access", AccessGland],
  ["/obj/item/organ/heart/gland/blood", BloodGland],
  ["/obj/item/organ/heart/gland/chem", ChemGland],
  ["/obj/item/organ/heart/gland/egg", EggGland],
  ["/obj/item/organ/heart/gland/electric", ElectricGland],
  ["/obj/item/organ/heart/gland/heal", HealGland],
  ["/obj/item/organ/heart/gland/mindshock", MindshockGland],
  ["/obj/item/organ/heart/gland/plasma", PlasmaGland],
  ["/obj/item/organ/heart/gland/quantum", QuantumGland],
  ["/obj/item/organ/heart/gland/slime", SlimeGland],
  ["/obj/item/organ/heart/gland/spiderman", SpiderGland],
  ["/obj/item/organ/heart/gland/transform", TransformGland],
  ["/obj/item/organ/heart/gland/trauma", TraumaGland],
  ["/obj/item/organ/heart/gland/ventcrawling", VentcrawlGland],
  ["/obj/item/organ/heart/gland/viral", ViralGland],
];
for (const [path, C] of GLANDS) registerType(path, C);

// ---- abduction_surgery.dm: the last step of the experimental organ replacement ----
registerStep("/datum/surgery_step/gland_insert", {
  preop: (_s, user, target, _zone, tool) => {
    user.visibleMessage(`${e(user.name)} starts to insert ${e(tool?.name ?? "")} into ${e(target.name)}.`, `<span class='notice'>You start to insert ${e(tool?.name ?? "")} into ${e(target.name)}...</span>`);
  },
  success: (_s, user, target, _zone, tool) => {
    user.visibleMessage(`${e(user.name)} inserts ${e(tool?.name ?? "")} into ${e(target.name)}.`, `<span class='notice'>You insert ${e(tool?.name ?? "")} into ${e(target.name)}.</span>`);
    if (!(tool instanceof Gland) || !(target instanceof Carbon)) return true;
    user.unequip(tool, true);
    // Special 2: abductor surgery, so the gland waits for the experimentation machine to start it
    tool.insertGland(target, 2);
    return true;
  },
});
