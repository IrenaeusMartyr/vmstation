// Meteors and the meteor game mode, from code/game/gamemodes/meteor/meteors.dm and meteor.dm.
// A meteor flies from one edge of the station level towards the far edge, ramming (ex_act) everything it passes
// through. Each ram can cost it a hit; when it runs out it drops its ore, goes off with its own effect (an explosion,
// a radiation pulse, a shower of gibs) and is gone. The wave tables decide which kinds a wave is made of.
// The meteor mode is NOT in the secret rotation (probability 0); admins force it with `mode meteor`.
import { world } from "../../engine/world";
import { Movable, PASSTABLE } from "../../engine/movable";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { subtypesOf, typeExists } from "../../engine/typetree";
import { GameMode, registerGameMode, roundStartTime, type RoundResult } from "./game_mode";
import { onCentCom, onSyndieBase } from "../levels";
import { Subsystem, Master } from "../../controllers/master";
import { explosion } from "../explosion";
import { radiationPulse } from "../radiation";
import { SSair } from "../atmos/air";
import { Space } from "../turfs/turfs";
import { Living } from "../mobs/living";
import { pick, rand, prob } from "../util";

/** DEFAULT_METEOR_LIFETIME, in deciseconds */
const DEFAULT_METEOR_LIFETIME = 1800;
/** TRANSITIONEDGE */
const TRANSITIONEDGE = 7;

// The wave tables (type -> weight)
export const METEORS_NORMAL: Record<string, number> = { "/obj/effect/meteor/dust": 3, "/obj/effect/meteor/medium": 8, "/obj/effect/meteor/big": 3, "/obj/effect/meteor/flaming": 1, "/obj/effect/meteor/irradiated": 3 };
export const METEORS_THREATENING: Record<string, number> = { "/obj/effect/meteor/medium": 4, "/obj/effect/meteor/big": 8, "/obj/effect/meteor/flaming": 3, "/obj/effect/meteor/irradiated": 3 };
export const METEORS_CATASTROPHIC: Record<string, number> = { "/obj/effect/meteor/medium": 5, "/obj/effect/meteor/big": 75, "/obj/effect/meteor/flaming": 10, "/obj/effect/meteor/irradiated": 10, "/obj/effect/meteor/tunguska": 1 };
/** meteorsB: the meaty ore event */
export const METEORS_MEATY: Record<string, number> = { "/obj/effect/meteor/meaty": 5, "/obj/effect/meteor/meaty/xeno": 1 };
/** meteorsC: space dust */
export const METEORS_DUST: Record<string, number> = { "/obj/effect/meteor/dust": 1 };
export const METEORS_SPOOKY: Record<string, number> = { "/obj/effect/meteor/pumpkin": 1 };

function pickWeight(table: Record<string, number>) {
  const entries = Object.entries(table);
  let r = Math.random() * entries.reduce((a, [, w]) => a + w, 0);
  for (const [k, w] of entries) if ((r -= w) <= 0) return k;
  return entries[entries.length - 1][0];
}

export class Meteor extends Movable {
  override type = "/obj/effect/meteor";
  hits = 4;
  /** Level of ex_act to call on whatever it rams */
  hitpwr = 2;
  heavy = 0;
  meteorsound = "sound/effects/meteorimpact.ogg";
  meteordrop: string[] = ["/obj/item/stack/ore/iron"];
  dropamt = 2;
  threat = 0;
  lifetime = DEFAULT_METEOR_LIFETIME;
  /** walk_towards() */
  dest: Turf | null = null;
  zOriginal = 0;
  private fx = 0;
  private fy = 0;
  private vx = 0;
  private vy = 0;
  override initialize() {
    super.initialize();
    this.density = true;
    this.anchored = true;
    this.zOriginal = this.z;
    meteors.add(this);
    this.addTimer(() => this.qdel(), this.lifetime);
  }
  /** chase_target(): head for the goal in a straight line */
  launch(from: Turf, to: Turf) {
    this.forceMove(from);
    this.zOriginal = from.z;
    this.dest = to;
    const dx = to.x - from.x, dy = to.y - from.y;
    const len = Math.max(Math.abs(dx), Math.abs(dy)) || 1;
    this.vx = dx / len;
    this.vy = dy / len;
    this.fx = from.x;
    this.fy = from.y;
  }
  /** One step of walk_towards(); Move() rams the new turf, Bump() rams what blocks it */
  stepOnce() {
    const here = this.getTurf();
    if (!here || here.z !== this.zOriginal || here === this.dest || !this.dest) return false;
    const nx = Math.round(this.fx + this.vx), ny = Math.round(this.fy + this.vy);
    const next = world.turfAt(nx, ny, here.z);
    if (!next) return false;
    const blocker = next.density ? next : next.contents.find((c) => c.density && c !== this && !this.passes(c));
    if (blocker) {
      this.bumpInto(blocker);
      return !this.destroyed;
    }
    this.fx += this.vx;
    this.fy += this.vy;
    this.glideMs = 100;
    this.setLoc(next, true);
    this.moved(next);
    return !this.destroyed;
  }
  /** pass_flags: PASSTABLE for all, dust also slips through grilles */
  passes(a: Atom) {
    return a.isType("/obj/structure/table");
  }
  moved(t: Turf) {
    this.ramTurf(t);
    // randomly takes a 'hit' from ramming
    if (prob(10) && !(t instanceof Space)) this.getHit();
  }
  bumpInto(a: Atom) {
    this.ramTurf(a.getTurf());
    this.playSound(this.meteorsound, 40, true);
    this.getHit();
  }
  /** ram_turf(): bust everything on the turf, then the turf */
  ramTurf(t: Turf | null) {
    if (!t) return;
    for (const a of [...t.contents]) {
      if (a === this) continue;
      if (a instanceof Living) a.visibleMessage(`<span class='warning'>${e(this.name)} slams into ${e(a.name)}.</span>`, `<span class='userdanger'>${e(this.name)} slams into you!.</span>`);
      a.exAct(this.hitpwr);
    }
    t.exAct(this.hitpwr);
  }
  /** get_hit() */
  getHit() {
    if (--this.hits > 0) return;
    this.makeDebris();
    this.meteorEffect();
    this.qdel();
  }
  override exAct() {}
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "mining") {
      this.makeDebris();
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
  makeDebris() {
    const t = this.getTurf();
    if (!t) return;
    for (let i = 0; i < this.dropamt; i++) {
      const path = pick(this.meteordrop);
      if (typeExists(path)) world.spawn(path, t);
    }
  }
  /** meteor_effect(): heavy ones shake everyone on the level */
  meteorEffect() {
    if (!this.heavy) return;
    const t = this.getTurf();
    if (!t) return;
    for (const m of world.mobs) {
      const mt = m.getTurf();
      if (!m.client || !mt || mt.z !== t.z) continue;
      const dist = Math.max(Math.abs(mt.x - t.x), Math.abs(mt.y - t.y));
      m.client.sendFx({ kind: "shake", duration: (dist > 20 ? 2 : 4) * 100 } as never);
      m.client.sendSound({ file: this.meteorsound.replace(/\.ogg$/, ""), volume: 50, x: t.x, y: t.y } as never);
    }
  }
  override destroy() {
    meteors.delete(this);
    super.destroy();
  }
}

class Dust extends Meteor {
  override type = "/obj/effect/meteor/dust";
  override hits = 1;
  override hitpwr = 3;
  override meteorsound = "sound/weapons/gunshot_smg.ogg";
  override meteordrop = ["/obj/item/stack/ore/glass"];
  override threat = 1;
  override passes(a: Atom) {
    return super.passes(a) || a.isType("/obj/structure/grille");
  }
}
class Medium extends Meteor {
  override type = "/obj/effect/meteor/medium";
  override dropamt = 3;
  override threat = 5;
  override meteorEffect() {
    super.meteorEffect();
    explosion(this, 0, 1, 2, 3, false);
  }
}
class Big extends Meteor {
  override type = "/obj/effect/meteor/big";
  override hits = 6;
  override heavy = 1;
  override dropamt = 4;
  override threat = 10;
  override meteorEffect() {
    super.meteorEffect();
    explosion(this, 1, 2, 3, 4, false);
  }
}
class Flaming extends Meteor {
  override type = "/obj/effect/meteor/flaming";
  override hits = 5;
  override heavy = 1;
  override meteorsound = "sound/effects/bamf.ogg";
  override meteordrop = ["/obj/item/stack/ore/plasma"];
  override threat = 20;
  override meteorEffect() {
    super.meteorEffect();
    const t = this.getTurf();
    explosion(this, 1, 2, 3, 4, false);
    // flame_range 5
    if (t) for (const n of world.turfsInRange(t, 5)) if (!n.density && !(n instanceof Space)) SSair.hotspotExpose(n, 1000, 125);
  }
}
class Irradiated extends Meteor {
  override type = "/obj/effect/meteor/irradiated";
  override heavy = 1;
  override meteordrop = ["/obj/item/stack/ore/uranium"];
  override threat = 15;
  override meteorEffect() {
    super.meteorEffect();
    const t = this.getTurf();
    explosion(this, 0, 0, 4, 3, false);
    if (t && typeExists("/obj/effect/decal/cleanable/greenglow")) world.spawn("/obj/effect/decal/cleanable/greenglow", t);
    radiationPulse(this, 500);
  }
}
class Meaty extends Meteor {
  override type = "/obj/effect/meteor/meaty";
  override hits = 2;
  override heavy = 1;
  override meteorsound = "sound/effects/blobattack.ogg";
  override threat = 2;
  meteorgibs = "/obj/effect/gibspawner/generic";
  blood = "/obj/effect/decal/cleanable/blood";
  override initialize() {
    super.initialize();
    // One random mutant slab and one random tongue among the meat
    const mutant = subtypesOf("/obj/item/reagent_containers/food/snacks/meat/slab/human/mutant").filter((p) => p !== "/obj/item/reagent_containers/food/snacks/meat/slab/human/mutant");
    const tongues = subtypesOf("/obj/item/organ/tongue");
    this.meteordrop = ["/obj/item/reagent_containers/food/snacks/meat/slab/human", ...(mutant.length ? [pick(mutant)] : []), "/obj/item/organ/heart", "/obj/item/organ/lungs", ...(tongues.length ? [pick(tongues)] : []), "/obj/item/organ/appendix"];
  }
  override makeDebris() {
    super.makeDebris();
    const t = this.getTurf();
    if (t && typeExists(this.meteorgibs)) world.spawn(this.meteorgibs, t);
  }
  override ramTurf(t: Turf | null) {
    if (t && !(t instanceof Space) && typeExists(this.blood)) world.spawn(this.blood, t);
  }
  override bumpInto(a: Atom) {
    a.exAct(this.hitpwr);
    this.getHit();
  }
}
class MeatyXeno extends Meaty {
  override type = "/obj/effect/meteor/meaty/xeno";
  override meteorgibs = "/obj/effect/gibspawner/xeno";
  override blood = "/obj/effect/decal/cleanable/xenoblood";
  override initialize() {
    super.initialize();
    this.color = "#5EFF00";
    this.meteordrop = ["/obj/item/reagent_containers/food/snacks/meat/slab/xeno", "/obj/item/organ/tongue/alien", ...subtypesOf("/obj/item/organ/alien").filter((p) => p !== "/obj/item/organ/alien")];
  }
}
class Tunguska extends Meteor {
  override type = "/obj/effect/meteor/tunguska";
  override hits = 30;
  override hitpwr = 1;
  override heavy = 1;
  override meteorsound = "sound/effects/bamf.ogg";
  override meteordrop = ["/obj/item/stack/ore/plasma"];
  override threat = 50;
  override moved(t: Turf) {
    super.moved(t);
    if (!this.destroyed && typeExists("/obj/effect/temp_visual/revenant")) world.spawn("/obj/effect/temp_visual/revenant", t);
  }
  override meteorEffect() {
    super.meteorEffect();
    explosion(this, 5, 10, 15, 20, false);
  }
  override bumpInto(a: Atom) {
    super.bumpInto(a);
    if (!this.destroyed && prob(20)) explosion(this, 2, 4, 6, 8);
  }
}
class Pumpkin extends Meteor {
  override type = "/obj/effect/meteor/pumpkin";
  override hits = 10;
  override heavy = 1;
  override dropamt = 1;
  override meteordrop = ["/obj/item/clothing/head/hardhat/pumpkinhead", "/obj/item/reagent_containers/food/snacks/grown/pumpkin"];
  override threat = 100;
  override initialize() {
    super.initialize();
    this.meteorsound = pick(["sound/hallucinations/im_here1.ogg", "sound/hallucinations/im_here2.ogg"]);
  }
}

export const meteors = new Set<Meteor>();

/** Meteors fly one tile per tick (walk_towards with delay 1) */
class MeteorSubsystem extends Subsystem {
  override name = "meteors";
  override wait = 1;
  override priority = 70;
  override fire() {
    for (const m of [...meteors]) if (!m.destroyed && !m.stepOnce() && !m.destroyed) m.qdel();
  }
}
export const SSmeteors = Master.add(new MeteorSubsystem());

/** spaceDebrisStartLoc / spaceDebrisFinishLoc: start just inside one edge, aim at the opposite one */
export function debrisLocs(side: number, z: number): [Turf | null, Turf | null] {
  const l = world.level(z);
  if (!l) return [null, null];
  const lo = TRANSITIONEDGE + 1, hiX = l.width - (TRANSITIONEDGE + 1), hiY = l.height - (TRANSITIONEDGE + 1);
  const rx = () => rand(lo, hiX), ry = () => rand(lo, hiY);
  switch (side) {
    case 1: return [world.turfAt(rx(), hiY, z), world.turfAt(rx(), lo, z)]; // NORTH
    case 2: return [world.turfAt(rx(), lo, z), world.turfAt(rx(), hiY, z)]; // SOUTH
    case 4: return [world.turfAt(hiX, ry(), z), world.turfAt(lo, ry(), z)]; // EAST
    default: return [world.turfAt(lo, ry(), z), world.turfAt(hiX, ry(), z)]; // WEST
  }
}

/** spawn_meteor() */
export function spawnMeteor(table: Record<string, number>): Meteor | null {
  let start: Turf | null = null, goal: Turf | null = null;
  for (let tries = 0; tries < 10 && !(start instanceof Space); tries++) {
    const z = pick(world.levelsWithTrait("station")).z;
    [start, goal] = debrisLocs(pick([1, 2, 4, 8]), z);
  }
  if (!(start instanceof Space) || !goal) return null;
  const m = world.spawn<Meteor>(pickWeight(table), start);
  m.launch(start, goal);
  return m;
}
/** spawn_meteors() */
export function spawnMeteors(n: number, table: Record<string, number> = METEORS_NORMAL) {
  for (let i = 0; i < n; i++) spawnMeteor(table);
}

registerType("/obj/effect/meteor", Meteor);
registerType("/obj/effect/meteor/dust", Dust);
registerType("/obj/effect/meteor/medium", Medium);
registerType("/obj/effect/meteor/big", Big);
registerType("/obj/effect/meteor/flaming", Flaming);
registerType("/obj/effect/meteor/irradiated", Irradiated);
registerType("/obj/effect/meteor/meaty", Meaty);
registerType("/obj/effect/meteor/meaty/xeno", MeatyXeno);
registerType("/obj/effect/meteor/tunguska", Tunguska);
registerType("/obj/effect/meteor/pumpkin", Pumpkin);

/** /datum/game_mode/meteor: after the delay, a wave every process(), getting worse the longer it goes */
export class MeteorMode extends GameMode {
  readonly name = "meteor";
  override type = "/datum/game_mode/meteor";
  readonly configTag = "meteor";
  override reportType = "meteor";
  override falseReportWeight = 1;
  override requiredPlayers = 0;
  override announceSpan = "danger";
  override announceText = "A major meteor shower is bombarding the station! The crew needs to evacuate or survive the onslaught.";
  /** meteordelay, in deciseconds */
  private readonly meteordelay = 2000;
  nometeors = false;
  private readonly rampupdelta = 5;

  override process(): void {
    const elapsed = (Date.now() - roundStartTime()) / 100;
    if (this.nometeors || this.meteordelay > elapsed) return;
    let wavetype = METEORS_NORMAL;
    const meteorminutes = (elapsed - this.meteordelay) / 10 / 60;
    if (prob(meteorminutes)) wavetype = METEORS_THREATENING;
    if (prob(meteorminutes / 2)) wavetype = METEORS_CATASTROPHIC;
    const rampUpFinal = Math.max(1, Math.min(10, Math.round(meteorminutes / this.rampupdelta)));
    spawnMeteors(rampUpFinal, wavetype);
  }

  override specialReport(): string {
    const survivorList: string[] = [];
    for (const p of world.players) {
      const player = p.mob;
      if (!(player instanceof Living) || player.stat === Stat.Dead) continue;
      if (onCentCom(player)) survivorList.push(`<span class='greentext'>${e(player.realName)} escaped to the safety of CentCom.</span>`);
      else if (onSyndieBase(player)) survivorList.push(`<span class='greentext'>${e(player.realName)} escaped to the (relative) safety of Syndicate Space.</span>`);
      else survivorList.push(`<span class='neutraltext'>${e(player.realName)} survived but is stranded without any hope of rescue.</span>`);
    }
    if (survivorList.length) return `<div class='panel greenborder'><span class='header'>The following survived the meteor storm:</span><br>${survivorList.join("<br>")}</div>`;
    return "<div class='panel redborder'><span class='redtext big'>Nobody survived the meteor storm!</span></div>";
  }

  override setRoundResult(): RoundResult {
    const result = super.setRoundResult();
    result.modeResult = "end - evacuation";
    return result;
  }

  override generateReport(): string {
    return `${pick(["Asteroids have", "Meteors have", "Large rocks have", "Stellar minerals have", "Space hail has", "Debris has"])} been detected near your station, and a collision is possible, though unlikely.  Be prepared for largescale impacts and destruction.  Please note that the debris will prevent the escape shuttle from arriving quickly.`;
  }
}
registerGameMode(MeteorMode);
