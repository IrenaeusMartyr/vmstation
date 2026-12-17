// Nar'Sie herself and what her presence does to the world. Ported from modules/power/singularity/narsie.dm,
// the cult ending in cinematic.dm, and the narsie_act() procs scattered across turfs, mobs and objects:
// floors become engraved, walls runed, airlocks cult airlocks, tables and chairs wooden, and every
// living thing she touches either joins her as a Harvester or is dust.
import type { Obj } from "../../engine/obj";
import { Trait } from "../../engine/traits";
import { deltimer } from "../../engine/datum";
import { playCinematic } from "../cinematic";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Singularity } from "../power/singularity";
import { Living } from "../mobs/living";
import type { Mecha } from "../mecha/mecha";
import { Carbon, Human } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { Observer, notifyGhosts } from "../mobs/observer";
import { Airlock } from "../machinery/airlock";
import { Stack } from "../items/items";
import { SSshuttle } from "../shuttle/emergency";
import { SSticker } from "../ticker";
import { priorityAnnounce, setSecurityLevel } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Cultist, CultTeam, isCultist } from "./cult";
import { allAntags } from "./antag";
import { Construct, makeNewConstruct, cultHooks } from "./constructs";
import { isServant } from "./clockcult";

const e = escapeHtml;
const DIRS = [1, 2, 4, 8, 5, 6, 9, 10];
/** GLOB.cult_narsie: the one that ends the round */
export let cultNarsie: CultNarsie | null = null;
cultHooks.cultNarsie = () => (cultNarsie && !cultNarsie.destroyed ? cultNarsie : null);
const narsieOnStation = () => !!cultNarsie && !cultNarsie.destroyed;

/** /obj/machinery/door/airlock/narsie_act(): a brittle cult airlock; with the Geometer here, a proper one */
function airlockNarsieAct(a: Airlock): boolean {
  const T = a.getTurf();
  // cult airlocks and the large glass ones have narsie_act() return
  if (!T || a.isType("/obj/machinery/door/airlock/cult") || a.isType("/obj/machinery/door/airlock/glass_large")) return false;
  let A: Airlock;
  if (narsieOnStation()) {
    const runed = prob(20);
    if (a.glass) A = world.spawn<Airlock>(runed ? "/obj/machinery/door/airlock/cult/glass" : "/obj/machinery/door/airlock/cult/unruned/glass", T);
    else A = world.spawn<Airlock>(runed ? "/obj/machinery/door/airlock/cult" : "/obj/machinery/door/airlock/cult/unruned", T);
    A.name = a.name;
  } else world.spawn<Airlock>("/obj/machinery/door/airlock/cult/weak", T);
  a.qdel();
  return true;
}

// ---- narsie_act() ----
/** What Nar'Sie's touch does to a thing. Turfs pass it on to their contents (mobs always, the rest by chance) */
export function narsieAct(a: Atom, force = false, ignoreMobs = false, probability = 20): boolean {
  if (a.destroyed) return false;
  if (a.isTurf()) {
    const t = a as Turf;
    // plasteel/cult/narsie_act(): nothing at all
    if (t.isType("/turf/open/floor/plasteel/cult")) return false;
    const hit = force || prob(probability);
    for (const c of [...t.contents]) {
      if (ignoreMobs && c instanceof Mob) continue;
      if (c instanceof Mob || hit) narsieAct(c);
    }
    // clockwork/narsie_act(): still clockwork, it flashes red
    if (!hit) return (t as Turf & { narsieFlash?(): void }).narsieFlash?.(), false;
    if (t.isType("/turf/open/floor/carpet") || t.isType("/turf/open/floor/engine/cult")) return true;
    if (t.isType("/turf/open/floor")) t.changeTurf("/turf/open/floor/engine/cult");
    else if (t.isType("/turf/closed/wall") && !t.isType("/turf/closed/wall/mineral/cult")) t.changeTurf("/turf/closed/wall/mineral/cult");
    return true;
  }
  if (a instanceof Observer) {
    const old = a.color;
    a.color = "#960000";
    a.addTimer(() => (a.color = old), 10);
    return true;
  }
  if (a instanceof Living) return narsieActLiving(a);
  const t = a.getTurf();
  if (!t) return false;
  const own = a as Atom & { narsieAct?(): void };
  if (own.narsieAct && !a.isType("/obj/mecha")) return own.narsieAct(), true;
  const swap = (path: string) => {
    const dir = a.dir;
    a.qdel();
    const n = world.spawn(path, t);
    n.dir = dir;
    return true;
  };
  if (a instanceof Airlock) return airlockNarsieAct(a);
  // A stool is sturdy enough to ignore a god
  for (const chair of ["/obj/structure/chair", "/obj/item/chair"]) if (a.isType(chair) && !a.isType(`${chair}/wood`) && !a.isType(`${chair}/stool`)) return swap(`${chair}/wood`);
  // the brass windoor buckles, flashing red
  if (a.isType("/obj/machinery/door/window/clockwork")) {
    (a as Obj).takeDamage(rand(30, 60), "brute");
    if (!a.destroyed) {
      const previouscolor = a.color;
      a.color = "#960000";
      a.addTimer(() => void (a.color = previouscolor), 8);
    }
    return true;
  }
  if (a.isType("/obj/machinery/door/window")) return void (a.color = "#7D1919"), true;
  if (a instanceof Stack && a.isType("/obj/item/stack/sheet/metal")) {
    const n = a.amount;
    a.qdel();
    world.spawn("/obj/item/stack/sheet/runed_metal", t, { amount: n });
    return true;
  }
  if (a.isType("/obj/mecha")) return (a as Mecha).narsieAct(), false;
  return false;
}

/** From the alarm to the ending: 12 seconds, which tests don't wait out */
const CULT_ENDING_DELAY = process.env.VMSTATION_ENV === "testing" ? 12 : 12_000;

/** /mob/living/narsie_act(): a soul for the Geometer, and a Harvester (or a body for the hungry constructs) */
function narsieActLiving(l: Living): boolean {
  if (l.traits.has(Trait.Godmode) || l.destroyed) return false;
  if (l instanceof Construct) return false;
  // Ian becomes something else entirely
  if (l.isType("/mob/living/simple_animal/pet/dog/corgi/Ian")) {
    l.playSound("sound/magic/demon_dies.ogg", 75, true);
    const n = world.spawn("/mob/living/simple_animal/pet/dog/corgi/narsie", l.getTurf()!);
    n.dir = l.dir;
    l.gib();
    return true;
  }
  // Nars-Ian is healed
  if (l.isType("/mob/living/simple_animal/pet/dog/corgi/narsie")) {
    l.adjustBruteLoss(-l.maxHealth);
    return true;
  }
  if (isServant(l) && !l.stat) {
    l.toChat("<span class='userdanger'>You resist Nar'Sie's influence... but not all of it. <i>Run!</i></span>");
    l.adjustBruteLoss(35);
    if (l instanceof Carbon) l.reagents?.add("/datum/reagent/toxin/heparin", 5);
    return false;
  }
  const n = cultNarsie;
  if (n && !n.destroyed && n.soulsNeeded.has(l)) {
    n.soulsNeeded.delete(l);
    n.souls++;
    if (n.souls === n.soulGoal && !n.resolved) {
      n.resolved = true;
      for (const p of world.players) p.playSoundLocal({ file: "sound/machines/alarm.ogg", volume: 100 });
      setTimeout(() => cultEnding(false), CULT_ENDING_DELAY);
    }
  }
  const t = l.getTurf();
  const hasPlayer = [...world.players].some((p) => p.mob === l);
  if (hasPlayer) makeNewConstruct("/mob/living/simple_animal/hostile/construct/harvester", l, null, true, t);
  else if (t) {
    const roll = rand(1, 6);
    world.spawn(roll === 1 ? "/mob/living/simple_animal/hostile/construct/armored/hostile" : roll === 2 ? "/mob/living/simple_animal/hostile/construct/wraith/hostile" : "/mob/living/simple_animal/hostile/construct/builder/hostile", t);
  }
  if (!l.destroyed) {
    if (t) world.spawn("/obj/effect/decal/cleanable/ash", t);
    l.gib();
  }
  return true;
}

// ---- the Geometer ----
export class Narsie extends Singularity {
  override type = "/obj/singularity/narsie";
  override density = false;
  override currentSize = 9;
  override dissipate = 0;
  override moveSelf = 1;
  override gravPull = 5;
  override consumeRange = 6;
  clashing = false;
  override initialize() {
    super.initialize();
    this.lightRange = 15;
    this.lightColor = "#ff0000";
  }
  override adminSetup() {
    const t = this.getTurf();
    log(LogCategory.Game, `${this.name} appeared at ${t?.area.name ?? "?"} (${this.x},${this.y},${this.z})`);
  }
  override process(): unknown {
    if (this.destroyed) return super.process();
    if (this.clashing) return undefined;
    this.eat();
    if (!this.target || this.target.destroyed || prob(5)) this.pickCultist();
    this.move();
    if (prob(25)) this.mezzer();
    return undefined;
  }
  override checkEnergy() {
    return true;
  }
  /** She eats turfs, and the turf decides what happens to what's on it */
  override consume(a: Atom) {
    if (a.isTurf()) narsieAct(a);
  }
  override move(force = 0) {
    if (!this.moveSelf) return false;
    let dir = force || pick(DIRS);
    if (this.target && !this.target.destroyed && this.target.z === this.z) {
      const dx = Math.sign(this.target.x - this.x);
      const dy = Math.sign(this.target.y - this.y);
      dir = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0) || dir;
    }
    const here = this.getTurf();
    if (!here) return false;
    const [dx, dy] = [dir & 4 ? 1 : dir & 8 ? -1 : 0, dir & 1 ? 1 : dir & 2 ? -1 : 0];
    const next = world.turfAt(here.x + dx, here.y + dy, here.z);
    if (!next) return false;
    // Nothing stops her
    this.forceMove(next);
    return true;
  }
  /** Gazing upon her stuns anyone who isn't hers */
  mezzer() {
    for (const m of world.mobsInView(this, this.consumeRange)) {
      if (!(m instanceof Carbon) || m.stat !== Stat.Conscious || isCultist(m)) continue;
      m.toChat(`<span class='cult small'>You feel conscious thought crumble away in an instant as you gaze upon ${e(this.name)}...</span>`);
      m.stun(60);
    }
  }
  /** Cultists are rewarded with being devoured first; then everyone else; then a ghost to follow */
  pickCultist() {
    const cult: Atom[] = [];
    const food: Atom[] = [];
    for (const m of world.mobs) {
      if (!(m instanceof Carbon) || m.stat === Stat.Dead || m.z !== this.z) continue;
      (isCultist(m) ? cult : food).push(m);
    }
    if (cult.length) return this.acquire(pick(cult));
    if (food.length) return this.acquire(pick(food));
    const ghosts = [...world.players].map((p) => p.mob).filter((m): m is Observer => m instanceof Observer && m.z === this.z);
    if (ghosts.length) this.acquire(pick(ghosts));
  }
  acquire(food: Atom) {
    if (food === this.target) return;
    if (this.target instanceof Mob) this.target.toChat("<span class='cult small'>NAR'SIE HAS LOST INTEREST IN YOU.</span>");
    this.target = food;
    if (food instanceof Human) food.toChat("<span class='cult'>NAR'SIE HUNGERS FOR YOUR SOUL.</span>");
    else if (food instanceof Mob) food.toChat("<span class='cult'>NAR'SIE HAS CHOSEN YOU TO LEAD HER TO HER NEXT MEAL.</span>");
  }
  override exAct() {}
  override attackHand(_user: Mob) {
    return true;
  }
  override bumpedBy() {}
}

export class NarsieLarge extends Narsie {
  override type = "/obj/singularity/narsie/large";
  override currentSize = 12;
  override gravPull = 10;
  override consumeRange = 12;
  override initialize() {
    super.initialize();
    for (const p of world.players) {
      p.toChat("<span class='narsie'>NAR'SIE HAS RISEN</span>");
      p.playSoundLocal({ file: "sound/creatures/narsie_rises.ogg", volume: 100 });
    }
    const area = this.getTurf()?.area;
    if (area) notifyGhosts(`Nar'Sie has risen in ${/^[A-Z]/.test(area.name) ? "" : "the "}${e(area.name)}. Reach out to the Geometer to be given a new shell for your soul.`, { source: this, action: "attack", overlay: { icon: "icons/effects/cult_effects", state: "ghostalertsie" } });
    this.spawnAnimation();
  }
  /** Ghosts who touch her get a Harvester body */
  override attackGhost(user: Mob) {
    makeNewConstruct("/mob/living/simple_animal/hostile/construct/harvester", user, null, true, this.getTurf());
    return true;
  }
  spawnAnimation() {
    const icon = this.icon;
    this.icon = "icons/obj/narsie_spawn_anim";
    this.iconState = "narsie_spawn_anim";
    this.dir = 2;
    this.moveSelf = 0;
    this.addTimer(() => {
      this.moveSelf = 1;
      this.icon = icon;
      this.iconState = "";
    }, 11);
  }
}

/** The cult's ending: whatever happens, the round is over within three minutes */
export class CultNarsie extends NarsieLarge {
  override type = "/obj/singularity/narsie/large/cult";
  soulsNeeded = new Set<Living>();
  soulGoal = 0;
  souls = 0;
  resolved = false;
  override initialize() {
    super.initialize();
    cultNarsie = this;
    // Every cult's blood mark becomes her, and every cult has summoned her
    const allCults = new Set<CultTeam>();
    for (const C of allAntags) if (C instanceof Cultist && C.owner && C.cultTeam) allCults.add(C.cultTeam);
    for (const T of allCults) {
      deltimer(T.bloodTargetResetTimer);
      T.bloodTarget = this;
      const summonObjective = T.summonObjective();
      if (summonObjective) summonObjective.summoned = true;
    }
    // Her own are taken first
    for (const cultMind of [...(SSticker.mode?.cult ?? [])]) if (cultMind.current instanceof Living) narsieAct(cultMind.current);
    for (const p of world.players) {
      const m = p.mob;
      if (m instanceof Living && m.stat !== Stat.Dead && m.z === world.stationZ && !isCultist(m) && !(m instanceof SimpleAnimal)) this.soulsNeeded.add(m);
    }
    this.soulGoal = Math.floor(1 + this.soulsNeeded.size * 0.75);
    void this.beginTheEnd();
  }
  async beginTheEnd() {
    const wait = (ds: number) => new Promise((r) => setTimeout(r, ds * (process.env.VMSTATION_ENV === "testing" ? 1 : 100)));
    await wait(50);
    priorityAnnounce("An acausal dimensional event has been detected in your sector. Event has been flagged EXTINCTION-CLASS. Directing all available assets toward simulating solutions. SOLUTION ETA: 60 SECONDS.", "Central Command Higher Dimensional Affairs", "sound/misc/airraid.ogg");
    await wait(500);
    priorityAnnounce("Simulations on acausal dimensional event complete. Deploying solution package now. Deployment ETA: ONE MINUTE. ", "Central Command Higher Dimensional Affairs");
    await wait(50);
    setSecurityLevel("delta");
    SSshuttle.registerHostileEnvironment(this);
    SSshuttle.lockdown = true;
    await wait(600);
    if (this.resolved) return;
    this.resolved = true;
    for (const p of world.players) p.playSoundLocal({ file: "sound/machines/alarm.ogg", volume: 100 });
    setTimeout(() => cultEnding(true), CULT_ENDING_DELAY);
  }
  override qdel() {
    if (cultNarsie === this) cultNarsie = null;
    SSshuttle.clearHostileEnvironment(this);
    super.qdel();
  }
}

/** cult_ending_helper(): Central Command's solution (a nuke), or the station simply corrupted */
export function cultEnding(nuke: boolean) {
  if (SSticker.phase !== "playing") return;
  log(LogCategory.Game, `The cult ending played out (${nuke ? "Central Command's nuke" : "the station was corrupted"})`);
  // ending_helper(): the round ends once the cinematic gets there
  void playCinematic(nuke ? "cult_nuke" : "cult", "world", () => {
    if (nuke) for (const m of [...world.mobs]) if (m.z === world.stationZ && !m.isType("/mob/dead")) (m as Living).gib?.();
    SSticker.endRound(nuke ? "Nar'Sie was summoned, and Central Command destroyed the station to contain her. The cult wins!" : "Nar'Sie has claimed enough souls to corrupt the station. The cult wins!");
  });
}

// The blood beam's corruption and anything else that asks
world.events.on("narsieAct", (a: Atom, force?: boolean, ignoreMobs?: boolean, probability?: number) => void narsieAct(a, !!force, !!ignoreMobs, probability ?? 20));

registerType("/obj/singularity/narsie", Narsie);
registerType("/obj/singularity/narsie/large", NarsieLarge);
registerType("/obj/singularity/narsie/large/cult", CultNarsie);
