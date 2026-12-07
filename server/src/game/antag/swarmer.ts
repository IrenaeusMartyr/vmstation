// Swarmers. Ported from modules/antagonists/swarmer/{swarmer,swarmer_event}.dm: a dormant shell turns up at the
// station's gateway and a ghost can wake it. Swarmers consume metal and glass for resources, dismantle
// machines, and use what they gather to build traps, barricades and more swarmers. They don't kill: anyone in
// their way gets energy-cuffed and teleported somewhere else on the station. They refuse to touch anything that
// would wreck the station outright (the engine, the AI's comms, the nuke, airlocks to space...)
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer, notifyGhosts } from "../mobs/observer";
import { registerSpawner, unregisterSpawner } from "../mob_spawn";
import { Machinery } from "../machinery/machinery";
import { registerUI } from "../ui";
import { registerEvent } from "../events/events";
import { printCommandReport } from "../machinery/comms";
import { commandName } from "../station_name";
import { theGateway } from "../machinery/gateway";
import { RoundEvent } from "../events/round_event";
import { doSparks } from "../effects/effects";
import { prob } from "../util";
import { doTeleport, findSafeTurf, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { isMiningLevel, isStationLevel } from "../levels";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const SWARMER = "/mob/living/simple_animal/hostile/swarmer";

/** Machines and things swarmers won't touch, with their reason (the swarmer_act overrides) */
const REFUSE: [string, string][] = [
  ["/obj/item/gun", "This object is an energy or projectile weapon. Interaction would be dangerous."],
  ["/obj/structure/cable", "Disrupting the power grid would bring no benefit to us. Aborting."],
  ["/obj/item/stack/cable_coil", "This object does not contain enough materials to work with."],
  ["/obj/machinery/atmospherics", "Destroying this object would compromise the atmosphere. Aborting."],
  ["/obj/structure/disposalpipe", "Destroying this object would compromise the disposal network. Aborting."],
  ["/obj/machinery/door", "Disrupting this would endanger the station's atmosphere. Aborting."],
  ["/obj/machinery/camera", "Disrupting this would alert the station's security. Aborting."],
  ["/obj/machinery/particle_accelerator/control_box", "Disrupting the power grid would bring no benefit to us. Aborting."],
  ["/obj/machinery/field/generator", "Destroying this object would cause a catastrophic chain reaction. Aborting."],
  ["/obj/machinery/gravity_generator", "Destroying this object would cause a catastrophic chain reaction. Aborting."],
  ["/obj/machinery/turretid", "Disrupting this would endanger us. Aborting."],
  ["/obj/machinery/chem_dispenser", "The volatile chemicals in this machine would destroy us. Aborting."],
  ["/obj/machinery/nuclearbomb", "This device's destruction would result in the extermination of everything in the area. Aborting."],
  ["/obj/effect/rune", "Searching... sensor malfunction! Target lost. Aborting."],
  ["/obj/structure/reagent_dispensers/fueltank", "Destroying this object would cause a chain reaction. Aborting."],
  ["/obj/machinery/portable_atmospherics/canister", "An inhospitable area may be created as a result of destroying this object. Aborting."],
  ["/obj/machinery/telecomms", "This communications relay should be preserved, it will be a useful resource to our masters in the future. Aborting."],
  ["/obj/machinery/deepfryer", "This kitchen appliance should be preserved, it will make delicious unhealthy snacks for our masters in the future. Aborting."],
  ["/obj/machinery/power", "Disrupting the power grid would bring no benefit to us. Aborting."],
  ["/obj/machinery/gateway", "This bluespace source will be important to us later. Aborting."],
  ["/obj/machinery/porta_turret", "Attempting to dismantle this machine would result in an immediate counterattack. Aborting."],
  ["/obj/machinery/light", "Disrupting the power grid would bring no benefit to us. Aborting."],
  ["/obj/structure/swarmer", "We cannot integrate our own structures."],
];

export class Swarmer extends HostileAnimal {
  override type = SWARMER;
  resources = 0;
  maxResources = 100;
  lightOn = false;
  override initialize() {
    super.initialize();
    this.actions.push(
      act("trap", "Create trap (5)", "trap", (m) => (m as Swarmer).fabricate("/obj/structure/swarmer/trap", 5)),
      act("barricade", "Create barricade (5)", "barricade", (m) => void (m as Swarmer).createBarricade()),
      act("replicate", "Replicate (50)", "replicate", (m) => void (m as Swarmer).replicate()),
      act("repair", "Self repair", "repair", (m) => void (m as Swarmer).repairSelf()),
      act("light", "Toggle light", "toggle_light", (m) => (m as Swarmer).toggleLight()),
      act("contact", "Contact swarmers", "contact_swarmers", (m) => m.client?.openWindow({ id: "swarmerchat", kind: "textinput", title: "Contact swarmers", width: 320, height: 160, data: { ui: "swarmer", action: "chat", arg: "text", prompt: "Message all other swarmers", maxLength: 256 } })),
    );
  }
  /** Swarmers pass through each other */
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    return mover instanceof Swarmer || super.canPass(mover, target, from);
  }
  /** swarmer_act(): what happens when a swarmer goes for something */
  async swarmerAct(t: Atom) {
    if (t === this) return;
    const refusal = REFUSE.find(([p]) => t.isType(p));
    if (refusal) return this.toChat(`<span class='warning'>${refusal[1]}</span>`);
    if (t instanceof Living) return this.disperse(t);
    if (t.isType("/obj/structure/window")) {
      const nearSpace = (t.getTurf() ? [1, 2, 4, 8].some((d) => t.getTurf()!.getStep(d)?.isType("/turf/open/space")) : false);
      if (nearSpace) return this.toChat("<span class='warning'>Destroying this object has the potential to cause a hull breach. Aborting.</span>");
    }
    if (t instanceof Machinery) return this.dismantle(t);
    if (t instanceof Item || t.isType("/obj/structure")) return this.integrate(t as Obj);
  }
  integrateAmount(t: Atom) {
    if (t.isType("/obj/item/stack/sheet/metal") || t.isType("/obj/item/stack/sheet/glass") || t.isType("/obj/item/stack/rods")) return (t as Atom & { amount?: number }).amount ?? 1;
    const mats = (t as Atom & { materials?: Record<string, number> }).materials;
    if (mats && Object.keys(mats).length) return Math.max(1, Math.round(Object.values(mats).reduce((a, b) => a + Number(b), 0) / 2000));
    if (t.isType("/obj/structure/window") || t.isType("/obj/structure/grille") || t.isType("/obj/structure/table") || t.isType("/obj/structure/rack")) return 2;
    return 0;
  }
  integrate(t: Obj) {
    const gain = this.integrateAmount(t);
    if (!gain) return this.toChat("<span class='warning'>This object does not contain enough materials to work with.</span>");
    if (this.resources + gain > this.maxResources) return this.toChat("<span class='warning'>We cannot hold more materials!</span>");
    this.resources += gain;
    this.doAttackAnimation(t);
    this.visibleMessage(`<span class='notice'>${e(this.name)} disintegrates ${e(t.name)}.</span>`);
    const fx = world.spawn<Atom>("/obj/effect/temp_visual/swarmer/integrate", t.getTurf());
    fx.addTimer?.(() => fx.qdel(), 5);
    t.qdel();
    return true;
  }
  /** Take a machine apart into sheets, which can then be eaten */
  async dismantle(t: Machinery) {
    this.doAttackAnimation(t);
    this.toChat("<span class='info'>We begin to dismantle this machine. We will need to be uninterrupted.</span>");
    const fx = world.spawn<Atom>("/obj/effect/temp_visual/swarmer/dismantle", t.getTurf());
    fx.addTimer?.(() => fx.qdel(), 100);
    if (!(await this.doAfter(100, t, { needHands: false })) || t.destroyed) return;
    const turf = t.getTurf();
    const sheets = world.spawn<Atom & { amount?: number }>("/obj/item/stack/sheet/metal", turf);
    sheets.amount = 5;
    const board = (t as Machinery & { circuit?: string | null }).circuit;
    if (board) world.spawn(board, turf);
    doSparks(3, t);
    this.visibleMessage(`<span class='warning'>${e(this.name)} dismantles ${e(t.name)}.</span>`);
    t.qdel();
  }
  /** Not killing, just removing: energy cuffs and a bluespace hop somewhere else on the station */
  async disperse(t: Living) {
    if (t === this) return;
    if (!isStationLevel(this.z) && !isMiningLevel(this.z)) return this.toChat("<span class='warning'>Our bluespace transceiver cannot locate a viable bluespace link, our teleportation abilities are useless in this area.</span>");
    this.toChat("<span class='info'>Attempting to remove this being from our presence.</span>");
    if (!(await this.doAfter(30, t, { needHands: false }))) return;
    const F = findSafeTurf(this.z, null, true);
    if (!F) return;
    if (t instanceof Human && !t.handcuffed) {
      const cuffs = world.spawn<Item>("/obj/item/restraints/handcuffs/energy/used", t);
      t.handcuffed = cuffs;
      t.updateIcon();
      log(LogCategory.Attack, `${this.ckey}/${this.name} (swarmer) energy-cuffed ${t.ckey ?? "npc"}/${t.name}`);
    }
    doSparks(4, t);
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    doTeleport(t, F, { channel: TELEPORT_CHANNEL_BLUESPACE });
  }
  fabricate(path: string, cost: number) {
    if (this.resources < cost) return this.toChat("<span class='warning'>You do not have the necessary resources to fabricate this object.</span>"), null;
    this.resources -= cost;
    return world.spawn(path, this.getTurf());
  }
  async createBarricade() {
    if (this.resources < 5) return this.toChat("<span class='warning'>We do not have the resources for this!</span>");
    if (await this.doAfter(10, this.getTurf(), { needHands: false })) this.fabricate("/obj/structure/swarmer/blockade", 5);
  }
  async replicate() {
    if (this.resources < 50) return this.toChat("<span class='warning'>We do not have the resources for this!</span>");
    if (await this.doAfter(100, this.getTurf(), { needHands: false })) this.fabricate("/obj/effect/mob_spawn/swarmer", 50);
  }
  async repairSelf() {
    if (!this.loc?.isTurf()) return;
    this.toChat("<span class='info'>Attempting to repair damage to our body, stand by...</span>");
    if (await this.doAfter(100, this, { needHands: false })) {
      this.adjustBruteLoss(-100);
      this.toChat("<span class='info'>We successfully repaired ourselves.</span>");
    }
  }
  toggleLight() {
    this.lightOn = !this.lightOn;
    this.lightRange = this.lightOn ? 3 : 0;
  }
  override emagAct() {
    return false;
  }
}

function act(id: string, name: string, state: string, use: (m: Mob) => void): MobAction {
  return { id, name, icon: "icons/mob/actions/actions_swarmer.dmi", state, bg: "bg_alien", use };
}

// A swarmer's clicks go to swarmer_act, not the usual interactions
world.events.on("preClick", (m: Mob, target: Atom, pre: { handled: boolean }) => {
  if (!(m instanceof Swarmer) || m.stat !== Stat.Conscious) return;
  if (target.isTurf() || !m.adjacent(target)) return;
  pre.handled = true;
  void m.swarmerAct(target);
});
registerUI("swarmer", (p, action, params) => {
  const m = p.mob;
  if (!(m instanceof Swarmer) || action !== "chat") return;
  const text = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 256);
  if (!text) return;
  for (const o of world.mobs) if (o instanceof Swarmer || o instanceof Observer) o.toChat(`<b>Swarm communication</b> - ${e(m.name)}: ${e(text)}`);
});

/** The dormant shell a ghost wakes up */
export class SwarmerShell extends Obj {
  override type = "/obj/effect/mob_spawn/swarmer";
  flavourText = "<b>You are a swarmer, a weapon of a long dead civilization. Until further orders from your original masters are received, you must continue to consume and replicate.</b>";
  override initialize() {
    super.initialize();
    registerSpawner(this);
    const a = this.getTurf()?.area;
    if (a && !world.loading) notifyGhosts(`A swarmer shell has been created in ${e(a.name)}.`, { sound: "sound/effects/bin_close.ogg", source: this, action: "attack", ignoreKey: "swarmer" });
  }
  override destroy() {
    unregisterSpawner(this);
    super.destroy();
  }
  override attackHand(user: Mob) {
    user.toChat("<span class='notice'>Picking up the swarmer may cause it to activate. You should be careful about this.</span>");
    return super.attackHand(user);
  }
  override attackGhost(user: Mob) {
    const player = [...world.players].find((p) => p.mob === user);
    if (!player || !(user instanceof Observer)) return false;
    const s = world.spawn<Swarmer>(SWARMER, this.getTurf());
    player.setMob(s);
    s.toChat("<b>You are a swarmer, a weapon of a long dead civilization. Until further orders from your original masters are received, you must continue to consume and replicate.</b>");
    s.toChat("<b>Clicking on any object will try to consume it, either deconstructing it into its components, destroying it, or integrating any materials it has into you if successful.</b>");
    s.toChat("<b>Clicking on a living being will try to remove it from your presence.</b>");
    s.toChat("<b>Objectives:</b><br>1. Consume resources and replicate until there are no more resources left.<br>2. Ensure that this location is fit for invasion at a later date; do not perform actions that would render it dangerous or inhospitable.<br>3. Biological resources will be harvested at a later date; do not harm them.");
    log(LogCategory.Game, `${player.ckey} became a swarmer`);
    this.qdel();
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("screwdriver")) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} deactivates ${e(this.name)}.</span>`, `<span class='notice'>After some fiddling, you find a way to disable ${e(this.name)}'s power source.</span>`);
      world.spawn("/obj/item/deactivated_swarmer", this.getTurf());
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** A trap that zaps (and stuns) anything that isn't a swarmer, then falls apart */
export class SwarmerTrap extends Obj {
  override type = "/obj/structure/swarmer/trap";
  override crossed(thing: Movable) {
    if (!(thing instanceof Living) || thing instanceof Swarmer) return;
    thing.visibleMessage(`<span class='danger'>${e(thing.name)} is electrocuted by ${e(this.name)}!</span>`, "<span class='userdanger'>You're electrocuted by the trap!</span>");
    thing.paralyze(100);
    thing.adjustFireLoss(5);
    doSparks(3, this);
    this.qdel();
  }
}
/** Barricades: walls to everyone but swarmers */
export class SwarmerBlockade extends Obj {
  override type = "/obj/structure/swarmer/blockade";
  override canPass(mover: Movable) {
    return mover instanceof Swarmer || mover.isType("/obj/item/projectile/beam/disabler");
  }
}

/** swarmer_event.dm: a shell turns up at the gateway, maybe with a report from Central Command */
class SpawnSwarmer extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spawn_swarmer";
  override start() {
    if (this.findSwarmer() || !theGateway) return;
    world.spawn("/obj/effect/mob_spawn/swarmer", theGateway.getTurf());
    // A 25% chance to tell the crew
    if (prob(25)) {
      let swarmerReport = `<span class='big bold'>${commandName()} High-Priority Update</span>`;
      swarmerReport += "<br><br>Our long-range sensors have detected an odd signal emanating from your station's gateway. We recommend immediate investigation of your gateway, as something may have come through.";
      printCommandReport(swarmerReport, "", true);
    }
  }
  /** find_swarmer(): a swarmer with a player already about */
  private findSwarmer() {
    return [...world.mobs].some((L) => L instanceof Swarmer && L.client);
  }
}
registerEvent({ id: "spawn_swarmer", name: "Spawn Swarmer Shell", path: "/datum/round_event_control/spawn_swarmer", fallbackWeight: 7, maxOccurrences: 1, earliest: 30, minPlayers: 15, event: SpawnSwarmer });

registerType(SWARMER, Swarmer);
registerType("/obj/effect/mob_spawn/swarmer", SwarmerShell);
registerType("/obj/structure/swarmer/trap", SwarmerTrap);
registerType("/obj/structure/swarmer/blockade", SwarmerBlockade);
