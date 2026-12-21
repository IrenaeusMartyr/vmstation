// The holodeck, from modules/holodeck: computer.dm, area_copy.dm, holo_effect.dm and items.dm.
// The programs are areas on the CentCom level (subtypes of /area/holodeck/rec_center). Loading one copies its
// turfs (with their air) and duplicates everything on them into the station's holodeck room as holograms that
// can't be taken apart, items doing stamina damage while the safeties are on. Holodeck effects (card decks,
// sparks, holographic animals) come to life three seconds after loading. With the safeties on, holograms that
// leave the room vanish. A breach in the floor overloads the holodeck: it shuts down, sparks and takes a while
// to recover. Emagging the console unlocks the restricted programs and corrupts the derezzing; silicons and admin
// ghosts can toggle the safeties from the console.
import { BeachBall } from "../items/toys";
import { world } from "../../engine/world";
import { escapeHtml as e, HOLOGRAM_1 } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { Area, type PowerChannel, type StaticPowerChannel, type UsageChannel } from "../../engine/area";
import { Mob } from "../../engine/mob";
import { Item, type AttackType } from "../../engine/item";
import { Movable, type ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { subtypesOf, resolvedVars } from "../../engine/typetree";
import { ACID_PROOF, EMAGGED, FIRE_PROOF, LAVA_PROOF, UNACIDABLE } from "../../engine/obj";
import { Computer } from "./computer";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { NODECONSTRUCT_1 } from "./construction";
import { Conveyor } from "./conveyors";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Silicon } from "../mobs/silicon";
import { Observer } from "../mobs/observer";
import { Effect, doSparks } from "../effects/effects";
import { updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";
import type { CardDeck } from "../items/toys";
import type { Player } from "../../net/player";

const HOLODECK_CD = 25;
const HOLODECK_DMG_CD = 500;
/** holoitems do not burn */
const HOLO_RESISTANCE = LAVA_PROOF | FIRE_PROOF | UNACIDABLE | ACID_PROOF;
/** Vars that /DuplicateObject never copies */
const FORBIDDEN = new Set(["tag", "datumComponents", "area", "type", "loc", "locs", "vars", "parent", "parentType", "verbs", "userkey", "key", "powerSupply", "contents", "reagents", "stat", "x", "y", "z", "group", "atmosAdjacentTurfs", "compLookup", "id", "destroyed", "client", "_overlays", "appearanceVersion"]);

/** DuplicateObject(): a copy of an object with all its simple vars, made a hologram */
export function duplicateObject(original: Atom, newloc: Atom | null, nerf: boolean, holoitem: boolean): Atom {
  const O = world.spawn<Atom>(original.type, newloc);
  const src = original as unknown as Record<string, unknown>;
  const dst = O as unknown as Record<string, unknown>;
  for (const k of Object.keys(src)) {
    if (FORBIDDEN.has(k) || k.startsWith("_")) continue;
    const v = src[k];
    if (Array.isArray(v)) {
      if (v.every((x) => x === null || typeof x !== "object")) dst[k] = [...v];
    } else if (v === null || typeof v !== "object") {
      if (typeof v !== "function") dst[k] = v;
    }
  }
  O.dir = original.dir;
  O.iconState = original.iconState;
  O.name = original.name;
  if (holoitem) (O as Atom & { resistanceFlags?: number }).resistanceFlags = HOLO_RESISTANCE;
  if (nerf && O instanceof Item) O.damtype = "stamina";
  O.updateIcon();
  if (O instanceof Machinery) O.powerChange();
  if (holoitem) {
    O.flags1 |= HOLOGRAM_1;
    for (const thing of O.contents) thing.flags1 |= HOLOGRAM_1;
  }
  return O;
}

/** area/copy_contents_to(): turf by turf from the lower left corner, returning every copied thing */
function copyContentsTo(from: Area, to: Area, platingRequired: boolean, nerf: boolean): Atom[] {
  const min = (a: Area) => a.turfs.reduce((m, t) => [Math.min(m[0], t.x), Math.min(m[1], t.y)], [Infinity, Infinity]);
  const [sx, sy] = min(from);
  const [tx, ty] = min(to);
  const targets = new Map<string, Turf>();
  for (const T of to.turfs) targets.set(`${T.x - tx}.${T.y - ty}`, T);
  const copied: Atom[] = [];
  for (const T of [...from.turfs]) {
    let B = targets.get(`${T.x - sx}.${T.y - sy}`);
    if (!B) continue;
    if (platingRequired && B.isType("/turf/open/space")) continue;
    B = world.changeTurf(B, T.type);
    B.dir = T.dir;
    B.icon = T.icon;
    B.iconState = T.iconState;
    // the air comes along with the turf
    const srcAir = (T as Turf & { air?: { copy(): unknown } }).air;
    if (srcAir) (B as Turf & { air?: unknown }).air = srcAir.copy();
    for (const O of [...T.contents]) {
      if (O instanceof Mob && (O.isType("/mob/camera") || O instanceof Observer || O.client)) continue;
      const O2 = duplicateObject(O, B, nerf && !(O instanceof Mob), true);
      copied.push(O2, ...allContents(O2));
    }
    B.changed();
  }
  return copied;
}
function allContents(a: Atom): Atom[] {
  const out: Atom[] = [];
  for (const c of a.contents) out.push(c, ...allContents(c));
  return out;
}

/** Silicons and admin ghosts may work the safeties */
const canToggleSafety = (user: Mob) => user instanceof Silicon || (user instanceof Observer && !!user.client?.isAdmin());

/**
 * Programs that play music to those inside while they run, as Baystation12's holodeck programs play their ambience: the
 * Thunderdome Arena plays the Thunderdome song (client/public/assets/sound/music/attribution.txt). A departure
 */
const PROGRAM_MUSIC: Record<string, string> = { "/area/holodeck/rec_center/thunderdome": "sound/music/THUNDERDOME" };
const PROGRAM_MUSIC_CHANNEL = "holodeck_music";

export class HolodeckComputer extends Computer implements UIHost {
  override type = "/obj/machinery/computer/holodeck";
  /** blob_act(): the program shuts down first */
  override blobAct(B: import("../../engine/atom").Atom | null): unknown {
    this.emergencyShutdown();
    return super.blobAct(B);
  }
  uiKind = "holodeck";
  uiSize: [number, number] = [400, 500];
  linked: Area | null = null;
  program: Area | null = null;
  lastProgram: Area | null = null;
  offlineProgram: Area | null = null;
  programCache: { name: string; type: string }[] = [];
  emagPrograms: { name: string; type: string }[] = [];
  holodeckType = "/area/holodeck/rec_center";
  programType = "/area/holodeck/rec_center";
  active = false;
  damaged = false;
  spawned: Atom[] = [];
  effects: HolodeckEffect[] = [];
  currentCd = 0;
  /** Who is hearing the program's music, and what */
  private listening = new Map<Player, string>();

  override initialize() {
    super.initialize();
    // INITIALIZE_HINT_LATELOAD: the map's second pass calls LateInitialize(); built later, it runs straight away
    if (!world.mapload) this.lateInitialize();
  }
  lateInitialize() {
    if (this.destroyed) return;
    this.linked = world.areas.get(this.holodeckType) ?? null;
    this.offlineProgram = world.areas.get("/area/holodeck/rec_center/offline") ?? null;
    if (!this.linked || !this.offlineProgram) {
      log(LogCategory.Game, "No matching holodeck area found");
      this.qdel();
      return;
    }
    if (this.getTurf()?.area.isType("/area/holodeck")) {
      log(LogCategory.Game, "Holodeck computer cannot be in a holodeck, This would cause circular power dependency.");
      this.qdel();
      return;
    }
    if (this.linked instanceof HolodeckArea) this.linked.linked = this;
    this.generateProgramList();
    this.loadProgram(this.offlineProgram, false, false);
  }
  /** A departure: a program with a song (the Thunderdome) loops it for whoever is in the holodeck and hears
   *  ambience, and stops it when they leave, the program changes or the holodeck goes off */
  updateMusic(off = false) {
    const song = !off && this.active && this.linked && !(this.stat & (NOPOWER | BROKEN)) && this.program
      ? PROGRAM_MUSIC[this.program.type] : undefined;
    for (const [p, playing] of [...this.listening]) {
      const there = p.connected && p.mob?.getTurf()?.area === this.linked && p.prefs.hearAmbience;
      if (playing === song && there) continue;
      p.sendSound({ file: "", volume: 0, channel: PROGRAM_MUSIC_CHANNEL, stop: true });
      this.listening.delete(p);
    }
    if (!song) return;
    for (const p of world.players) {
      if (this.listening.has(p) || !p.connected || !p.prefs.hearAmbience) continue;
      if (p.mob?.getTurf()?.area !== this.linked) continue;
      p.sendSound({ file: song, volume: 50, channel: PROGRAM_MUSIC_CHANNEL, loop: true });
      this.listening.set(p, song);
    }
  }

  override destroy() {
    this.emergencyShutdown();
    this.updateMusic(true);
    if (this.linked instanceof HolodeckArea) this.linked.linked = null;
    super.destroy();
  }
  override powerChange() {
    super.powerChange();
    this.togglePower(!this.stat);
  }
  generateProgramList() {
    for (const typekey of subtypesOf(this.programType)) {
      const A = world.areas.get(typekey);
      if (!A || !A.turfs.length) continue;
      const info = { name: A.name, type: A.type };
      if (resolvedVars(typekey).restricted) this.emagPrograms.push(info);
      else this.programCache.push(info);
    }
  }
  uiTitle() {
    return this.name;
  }
  uiData(user: Mob) {
    return {
      default_programs: this.programCache,
      emagged: this.emagged,
      emag_programs: this.emagged ? this.emagPrograms : [],
      program: this.program?.type ?? null,
      can_toggle_safety: canToggleSafety(user),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "load_program") {
      const type = String(params.type ?? "");
      const checked = this.emagged ? [...this.programCache, ...this.emagPrograms] : this.programCache;
      if (!checked.some((p) => p.type === type)) return false;
      const A = world.areas.get(type);
      if (A) this.loadProgram(A);
    } else if (action === "safety") {
      if (!canToggleSafety(user)) return false;
      this.objFlags ^= EMAGGED;
      if (this.emagged && this.program && this.emagPrograms.some((p) => p.name === this.program!.name)) this.emergencyShutdown();
      this.nerf(this.emagged);
    }
    updateUIs(this);
    return true;
  }
  override process(seconds: number) {
    if (this.damaged && prob(10) && this.linked) {
      for (const T of this.linked.turfs) if (prob(5)) {
        doSparks(2, true, T);
        break;
      }
    }
    super.process(seconds);
    this.updateMusic();
    if (this.stat & (NOPOWER | BROKEN) || !this.active || !this.linked) return undefined;
    if (!this.floorcheck()) {
      this.emergencyShutdown();
      this.damaged = true;
      for (const M of world.mobsInView(this, 10)) M.toChat("The holodeck overloads!");
      for (const T of [...this.linked.turfs]) {
        if (prob(30)) doSparks(2, true, T);
        T.exAct(3);
        world.events.emit("hotspotExpose", T, 1000, 500, true);
      }
    }
    if (!this.emagged) for (const item of [...this.spawned]) if (!item.getTurf() || item.getTurf()!.area !== this.linked) this.derez(item, false);
    for (const HE of this.effects) HE.tick(this);
    this.activePowerUsage = 50 + this.spawned.length * 3 + this.effects.length * 5;
    return undefined;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    if (!this.emagPrograms.length) {
      user?.toChat(`${e(this.name)} does not seem to have a card swipe port. It must be an inferior model.`);
      return false;
    }
    this.playSound("sparks", 75, true);
    this.objFlags |= EMAGGED;
    user?.toChat("<span class='warning'>You vastly increase projector power and override the safety and security protocols.</span>");
    this.say("Warning. Automatic shutoff and derezzing protocols have been corrupted. Please call Nanotrasen maintenance and do not use the simulator.");
    log(LogCategory.Game, `${user?.userkey ?? "?"} emagged the Holodeck Control Console`);
    this.nerf(!this.emagged);
    return true;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.emergencyShutdown();
  }
  override exAct(severity: number, target?: Atom) {
    this.emergencyShutdown();
    super.exAct(severity);
  }
  togglePower(on: boolean) {
    if (this.active === on) return;
    if (on) {
      if (this.lastProgram && this.lastProgram !== this.offlineProgram) {
        const last = this.lastProgram;
        this.addTimer(() => this.loadProgram(last, true), 25);
      }
      this.active = true;
    } else {
      this.lastProgram = this.program;
      if (this.offlineProgram) this.loadProgram(this.offlineProgram, true);
      this.active = false;
    }
  }
  emergencyShutdown() {
    this.lastProgram = this.program;
    if (this.offlineProgram) this.loadProgram(this.offlineProgram, true);
    this.active = false;
  }
  floorcheck() {
    for (const T of this.linked?.turfs ?? []) if (T.isType("/turf/open/space") || !T.isType("/turf/open/floor")) return false;
    return true;
  }
  /** nerf(): items do stamina damage while the safeties are on, and effects play nice */
  nerf(on: boolean) {
    for (const I of this.spawned) if (I instanceof Item) I.damtype = on ? "stamina" : ((resolvedVars(I.type).damtype as Item["damtype"]) ?? "brute");
    for (const HE of this.effects) HE.safety(on);
  }
  loadProgram(A: Area, force = false, addDelay = true) {
    if (this.stat & (NOPOWER | BROKEN) && this.offlineProgram) {
      A = this.offlineProgram;
      force = true;
    }
    if (this.program === A || !this.linked) return;
    const now = world.time;
    if (this.currentCd > now && !force) return void this.say("ERROR. Recalibrating projection apparatus.");
    if (addDelay) {
      this.currentCd = now + HOLODECK_CD;
      if (this.damaged) this.currentCd += HOLODECK_DMG_CD;
    }
    this.active = A !== this.offlineProgram;
    this.usePower = (this.active ? 1 : 0) + 1;
    for (const HE of [...this.effects]) HE.deactivate(this);
    for (const item of [...this.spawned]) this.derez(item, !force);
    this.program = A;
    this.spawned = copyContentsTo(A, this.linked, true, !this.emagged);
    for (const S of this.spawned) if (S instanceof Machinery || S instanceof Structure) S.flags1 |= NODECONSTRUCT_1;
    this.effects = [];
    this.updateMusic();
    this.addTimer(() => this.finishSpawn(), 30);
  }
  finishSpawn() {
    const added: Atom[] = [];
    for (const HE of [...this.spawned]) {
      if (!(HE instanceof HolodeckEffect)) continue;
      this.effects.push(HE);
      this.spawned.splice(this.spawned.indexOf(HE), 1);
      const x = HE.activate(this);
      if (x) {
        this.spawned.push(x);
        added.push(x);
      }
    }
    for (const S of added) if (S instanceof Machinery || S instanceof Structure) S.flags1 |= NODECONSTRUCT_1;
  }
  /** derez(): a hologram fades. An emagged holodeck sometimes keeps people's holograms around a while longer */
  derez(O: Atom, silent = true, forced = false) {
    if (O && this.emagged && !this.stat && !forced) {
      if ((O instanceof Mob || O.loc instanceof Mob) && prob(50)) {
        this.addTimer(() => this.derez(O, silent), 50);
        return;
      }
    }
    const i = this.spawned.indexOf(O);
    if (i >= 0) this.spawned.splice(i, 1);
    if (!O || O.destroyed) return;
    const T = O.getTurf();
    for (const AM of [...O.contents]) {
      if (!(AM instanceof Movable)) continue;
      AM.forceMove(T);
      if (AM instanceof Mob) silent = false;
    }
    if (!silent) O.visibleMessage(`${e(O.name)} fades away!`);
    O.qdel();
  }
}

// ---- holo_effect.dm ----
export class HolodeckEffect extends Effect {
  override type = "/obj/effect/holodeck_effect";
  activate(_HC: HolodeckComputer): Atom | null {
    return null;
  }
  deactivate(_HC: HolodeckComputer) {
    this.qdel();
  }
  tick(_HC: HolodeckComputer) {}
  safety(_on: boolean) {}
}
/** A holodeck-tracked card deck: harmless with the safeties on, sharp without */
export class HolodeckCards extends HolodeckEffect {
  override type = "/obj/effect/holodeck_effect/cards";
  D: CardDeck | null = null;
  override activate(HC: HolodeckComputer) {
    this.D = world.spawn<CardDeck>("/obj/item/toy/cards/deck", this.loc);
    this.safety(!HC.emagged);
    this.D.holo = HC;
    return this.D;
  }
  override safety(on: boolean) {
    const D = this.D;
    if (!D) return;
    D.cardHitsound = on ? null : "sound/weapons/bladeslice.ogg";
    D.cardForce = on ? 0 : 5;
    D.cardThrowforce = on ? 0 : 10;
    D.cardThrowSpeed = 3;
    D.cardThrowRange = 7;
    D.cardAttackVerb = on ? ["attacked"] : ["attacked", "sliced", "diced", "slashed", "cut"];
  }
}
/** Sparks and a burst of heat when the program loads */
export class HolodeckSparks extends HolodeckEffect {
  override type = "/obj/effect/holodeck_effect/sparks";
  override activate() {
    const T = this.getTurf();
    if (T) {
      doSparks(3, true, T);
      world.events.emit("hotspotExpose", T, 50000, 50000, true);
    }
    return null;
  }
}
/** Holographic animals; they leave nothing behind when they die */
export class HolodeckMobspawner extends HolodeckEffect {
  override type = "/obj/effect/holodeck_effect/mobspawner";
  mobtype: unknown = "/mob/living/simple_animal/hostile/carp/holocarp";
  mob: Mob | null = null;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/effect/holodeck_effect/mobspawner/penguin") && !this.isType("/obj/effect/holodeck_effect/mobspawner/penguin_baby") && prob(1)) this.mobtype = "/mob/living/simple_animal/pet/penguin/emperor/shamebrero";
  }
  override activate() {
    const types = Array.isArray(this.mobtype) ? (this.mobtype as string[]) : [String(this.mobtype)];
    const t = pick(types);
    this.mob = world.spawn<Mob>(t, this.loc);
    const m = this.mob as Mob & Record<string, unknown>;
    for (const v of ["butcherResults", "corpse", "weapon1", "weapon2", "bloodVolume"]) if (v in m) m[v] = Array.isArray(m[v]) ? [] : null;
    return this.mob;
  }
  override deactivate(HC: HolodeckComputer) {
    if (this.mob) HC.derez(this.mob);
    this.qdel();
  }
}

// ---- items.dm ----
/** A holographic energy sword: 3 force folded, 30 on */
export class HoloEsword extends Item {
  override type = "/obj/item/holo/esword";
  active = 0;
  itemColor = "red";
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/holo/esword/green")) this.itemColor = "green";
    else if (this.isType("/obj/item/holo/esword/red")) this.itemColor = "red";
    else this.itemColor = pick(["red", "blue", "green", "purple"]);
  }
  /** hit_reaction(): only blocks while lit */
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    return this.active ? super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType) : false;
  }
  override attackSelf(user: Mob) {
    this.active = this.active ? 0 : 1;
    if (this.active) {
      this.force = 30;
      this.iconState = `sword${this.itemColor}`;
      this.wClass = 4;
      this.hitsound = "sound/weapons/blade1.ogg";
      user.playSound("sound/weapons/saberon.ogg", 20, true);
      user.toChat(`<span class='warning'>${e(this.name)} is now active.</span>`);
    } else {
      this.force = 3;
      this.iconState = "sword0";
      this.wClass = 2;
      this.hitsound = "swing_hit";
      user.playSound("sound/weapons/saberoff.ogg", 20, true);
      user.toChat(`<span class='warning'>${e(this.name)} can now be concealed.</span>`);
    }
    this.changed();
    user.updateInhands();
  }
}
/** Dodgeballs sting and sometimes floor people */
export class Dodgeball extends BeachBall {
  override type = "/obj/item/toy/beach_ball/holoball/dodgeball";
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    super.throwImpact(hit, TT);
    if (!(hit instanceof Human)) return false;
    this.playSound("sound/items/dodgeball.ogg", 50, true);
    hit.applyDamage(10, "stamina");
    if (prob(5)) {
      hit.paralyze(60);
      this.visibleMessage(`<span class='danger'>${e(hit.name)} is knocked right off ${hit.gender === "female" ? "her" : hit.gender === "male" ? "his" : "their"} feet!</span>`);
    }
    return false;
  }
}
/** The ready button: when every button in the area is pressed, the holo-windows vanish. FIGHT! */
export class ReadyButton extends Machinery {
  override type = "/obj/machinery/readybutton";
  ready = 0;
  eventstarted = false;
  override attackAI(user: Mob) {
    user.toChat("The station AI is not to interact with these devices.");
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    user.toChat("The device is a solid button, there's nothing you can do with it!");
    return true;
  }
  override attackHand(user: Mob) {
    if (user.isType("/mob/living/carbon/monkey")) return user.toChat("<span class='warning'>You are too primitive to use this device!</span>"), true;
    if (user.stat || this.stat & (NOPOWER | BROKEN)) return user.toChat("<span class='warning'>This device is not powered!</span>"), true;
    const area = this.getTurf()?.area;
    if (!area) {
      this.qdel();
      return true;
    }
    if (this.eventstarted) return user.toChat("<span class='warning'>The event has already begun!</span>"), true;
    this.ready = this.ready ? 0 : 1;
    this.updateIcon();
    let buttons = 0;
    let ready = 0;
    for (const t of area.turfs) for (const b of t.contents) if (b instanceof ReadyButton) {
      buttons++;
      if (b.ready) ready++;
    }
    if (buttons === ready) this.beginEvent(area);
    return true;
  }
  override updateIconState() {
    this.iconState = this.ready ? "auth_on" : "auth_off";
  }
  beginEvent(area: Area) {
    this.eventstarted = true;
    for (const t of area.turfs) for (const W of [...t.contents]) if (W.isType("/obj/structure/window") && W.flags1 & NODECONSTRUCT_1) W.qdel();
    for (const t of area.turfs) for (const M of t.contents) if (M instanceof Mob) M.toChat("FIGHT!");
  }
}
/** Holodeck conveyors: whatever you hit them with goes on the belt */
export class HoloConveyor extends Conveyor {
  override type = "/obj/machinery/conveyor/holodeck";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (user.transferItemTo(item, this.getTurf()!)) return true;
    return super.attackBy(item, user, params);
  }
}

/** /area/holodeck: runs off the power of the holodeck computer's area. The computer refuses to sit in a holodeck,
 * so this can't loop */
export class HolodeckArea extends Area {
  override type = "/area/holodeck";
  linked: HolodeckComputer | null = null;

  private linkedArea(): Area | null {
    const A = this.linked?.getTurf()?.area ?? null;
    if (A instanceof HolodeckArea) throw new Error("holodeck area powered from a holodeck");
    return A;
  }
  override powered(chan: PowerChannel): boolean {
    if (!this.requiresPower) return true;
    if (this.alwaysUnpowered) return false;
    if (!this.linked) return false;
    return this.linkedArea()?.powered(chan) ?? false;
  }
  override usage(chan: UsageChannel): number {
    if (!this.linked) return 0;
    return this.linkedArea()?.usage(chan) ?? 0;
  }
  override addStaticPower(value: number, chan: StaticPowerChannel) {
    if (!this.linked) return;
    this.linkedArea()?.addStaticPower(value, chan);
  }
  override usePower(amount: number, chan: PowerChannel) {
    if (!this.linked) return;
    this.linkedArea()?.usePower(amount, chan);
  }
}

registerType("/obj/machinery/computer/holodeck", HolodeckComputer);
registerType("/area/holodeck", HolodeckArea);
registerType("/obj/effect/holodeck_effect", HolodeckEffect);
registerType("/obj/effect/holodeck_effect/cards", HolodeckCards);
registerType("/obj/effect/holodeck_effect/sparks", HolodeckSparks);
registerType("/obj/effect/holodeck_effect/mobspawner", HolodeckMobspawner);
registerType("/obj/item/holo/esword", HoloEsword);
registerType("/obj/item/toy/beach_ball/holoball/dodgeball", Dodgeball);
registerType("/obj/machinery/readybutton", ReadyButton);
registerType("/obj/machinery/conveyor/holodeck", HoloConveyor);
void Living;
