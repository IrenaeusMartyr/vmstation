// The morph, from code/modules/antagonists/morph/morph.dm. A shapeshifting pile of flesh: shift-click anything to
// look exactly like it (once every five seconds, and anyone close enough who examines it notices something off),
// shift-click itself to change back. Disguised it moves faster but can't eat or bite. It eats items, and corpses to
// heal. When it dies it spits out everything it swallowed.
import { world } from "../../../engine/world";
import { escapeHtml as e } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import { Movable } from "../../../engine/movable";
import { Item } from "../../../engine/item";
import { Obj } from "../../../engine/obj";
import { Mob, Stat } from "../../../engine/mob";
import type { Appearance } from "@vmstation/shared";
import { ALL_DIRS } from "@vmstation/shared";
import { registerType } from "../../../engine/registry";
import { HostileAnimal } from "../simple";
import { Living } from "../living";
import { AntagDatum, registerAntag } from "../../antag/antag";
import { registerEvent } from "../../events/events";
import { GhostRole, SpawnStatus } from "../../events/round_event";
import { SpecialRole } from "../../antag/roles";
import { landmarks } from "../../jobs";
import { messageAdmins } from "../../announce";
import { log, LogCategory } from "../../../log";
import { pick, pickNTake, prob } from "../../util";
import { mindOf } from "../../mind";

/** MORPH_COOLDOWN, in milliseconds */
const MORPH_COOLDOWN = 5000;

export const MORPH_PLAYSTYLE = "<span class='big bold'>You are a morph,</span></b> an abomination of science created primarily with changeling cells. You may take the form of anything nearby by shift-clicking it. This process will alert any nearby observers, and can only be performed once every five seconds. While morphed, you move faster, but do less damage. In addition, anyone within three tiles will note an uncanny wrongness if examining you. You can attack any item or dead creature to consume it - creatures will restore your health. Finally, you can restore yourself to your original form while morphed by shift-clicking yourself.</b>";

export class Morph extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/morph";
  morphed = false;
  meleeDamageDisguised = 0;
  eatWhileDisguised = false;
  form: Movable | null = null;
  morphTime = 0;
  private baseSpeed = 2;
  /** The copied thing's appearance at the moment of the change, its name included */
  private disguise: Appearance | null = null;
  /** The AI has gone idle (AI_IDLE) since it last had a target */
  private aiIdle = false;
  override initialize() {
    super.initialize();
    this.faction = ["hostile"];
    this.wander = 0;
    this.visionRange = this.baseVisionRange = 1;
  }

  /** appearance = target.appearance: the copied look, still turning with the morph */
  override appearance(): Appearance {
    if (!this.morphed || !this.disguise) return super.appearance();
    return { ...this.disguise, dir: this.dir };
  }
  override examine(user: Mob): string[] {
    if (!this.morphed || !this.form) return super.examine(user);
    const l = this.form.examine(user);
    if (Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) <= 3) l.push("<span class='warning'>It doesn't look quite right...</span>");
    return l;
  }

  /** allowed(): objects and mobs, but no effects, screen objects or other morphs */
  allowed(a: Atom): a is Movable {
    return a instanceof Movable && (a instanceof Obj || a instanceof Mob) && !a.isType("/obj/effect") && !a.isType("/obj/singularity") && !(a instanceof Morph);
  }

  /** ShiftClickOn(): only while the skin is still repairing does the click go on to examine */
  shiftClickOn(a: Atom): boolean {
    if (this.morphTime > Date.now() || this.stat) {
      this.toChat("<span class='warning'>Your chameleon skin is still repairing itself!</span>");
      return false;
    }
    if (a === this) this.restore();
    else if (this.allowed(a)) this.assume(a);
    return true;
  }

  assume(target: Movable) {
    if (this.morphed) return this.toChat("<span class='warning'>You must restore to your original form first!</span>");
    this.morphed = true;
    this.form = target;
    this.visibleMessage(`<span class='warning'>${e(this.name)} suddenly twists and changes shape, becoming a copy of ${e(target.name)}!</span>`, `<span class='notice'>You twist your body and assume the form of ${e(target.name)}.</span>`);
    // The appearance carries the name, but not the light, and the transform and pixel offsets go back to the morph's
    const look: Appearance = { ...target.appearance() };
    delete look.light;
    delete look.lights;
    delete look.opaque;
    delete look.turn;
    delete look.scale;
    delete look.resize;
    delete look.px;
    delete look.py;
    // Fucking chameleons
    look.alpha = Math.max(look.alpha ?? 255, 150);
    this.disguise = look;
    this.name = target.name;
    // Morphed is weaker, and faster
    this.meleeDamageLower = this.meleeDamageUpper = this.meleeDamageDisguised;
    this.speed = 0;
    this.morphTime = Date.now() + MORPH_COOLDOWN;
    this.changed();
  }

  restore() {
    if (!this.morphed) return this.toChat("<span class='warning'>You're already in your normal form!</span>");
    this.morphed = false;
    this.form = null;
    this.disguise = null;
    // Still under the disguise's name
    this.visibleMessage("<span class='warning'>" + e(this.name) + " suddenly collapses in on itself, dissolving into a pile of green flesh!</span>", "<span class='notice'>You reform to your normal body.</span>");
    this.name = "morph";
    this.meleeDamageLower = this.meleeDamageUpper = 20;
    this.speed = this.baseSpeed;
    this.morphTime = Date.now() + MORPH_COOLDOWN;
    this.changed();
  }

  /** eat(): swallow it whole */
  eat(a: Movable) {
    if (this.morphed && !this.eatWhileDisguised) {
      this.toChat("<span class='warning'>You can not eat anything while you are disguised!</span>");
      return false;
    }
    if (a.loc === this) return false;
    this.visibleMessage(`<span class='warning'>${e(this.name)} swallows ${e(a.name)} whole!</span>`);
    a.forceMove(this);
    return true;
  }

  /** AttackingTarget(): corpses heal it, items just vanish, the living get bitten */
  async eatOrAttack(target: Atom): Promise<boolean> {
    if (this.morphed && !this.meleeDamageDisguised) {
      this.toChat("<span class='warning'>You can not attack while disguised!</span>");
      return true;
    }
    if (target instanceof Living && target.stat === Stat.Dead) {
      if ((await this.doAfter(30, target)) && this.eat(target)) {
        this.adjustBruteLoss(-50);
        this.updateHealth();
      }
      return true;
    }
    if (target instanceof Item && !target.anchored) {
      if (await this.doAfter(20, target)) this.eat(target);
      return true;
    }
    return false;
  }
  override unarmedAttackSpecial(target: Atom): boolean {
    if (this.morphed && !this.meleeDamageDisguised) {
      this.toChat("<span class='warning'>You can not attack while disguised!</span>");
      return true;
    }
    if ((target instanceof Living && target.stat === Stat.Dead) || (target instanceof Item && !target.anchored)) {
      void this.eatOrAttack(target);
      return true;
    }
    return super.unarmedAttackSpecial(target);
  }
  override attackTarget(t: Living) {
    if (t.stat === Stat.Dead) return void this.eatOrAttack(t);
    if (this.morphed && !this.meleeDamageDisguised) return;
    super.attackTarget(t);
  }
  /** Aggro(), automated only: drop the disguise to fight */
  override aggro() {
    this.aiIdle = false;
    super.aggro();
    this.restore();
  }
  /** LoseAggro() only narrows the vision again. With no target the AI goes idle, which is AIShouldSleep() */
  override loseAggro() {
    this.visionRange = 1;
    if (this.client || this.aiIdle) return;
    this.aiIdle = true;
    this.aiShouldSleep();
  }
  /** AIShouldSleep(): before dozing off, disguise as something in view */
  private aiShouldSleep() {
    const things = [...world.inRange(this, 7)].filter((a): a is Movable => this.allowed(a));
    if (things.length) this.assume(pick(things));
  }
  /** wabbajack_act(): everything swallowed comes back up first */
  override wabbajackAct() {
    this.barfContents();
  }
  override death(gibbed = false) {
    if (this.morphed) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} twists and dissolves into a pile of green flesh!</span>`, "<span class='userdanger'>Your skin ruptures! Your flesh breaks apart! No disguise can ward off de--</span>");
      this.restore();
    }
    this.barfContents();
    super.death(gibbed);
  }
  barfContents() {
    const t = this.getTurf();
    for (const a of [...this.contents]) {
      if (!(a instanceof Movable) || a === (this as unknown as Movable)) continue;
      a.forceMove(t);
      if (prob(90)) a.step(pick(ALL_DIRS));
    }
  }
}
registerType("/mob/living/simple_animal/hostile/morph", Morph);
// can_track(): the AI's cameras can't follow a disguised morph
world.events.on("canTrack", (L: Living, block: { blocked: boolean }) => {
  if (L instanceof Morph && L.morphed) block.blocked = true;
});

/** /datum/antagonist/morph: it does nothing! (Besides tracking) */
export class MorphAntag extends AntagDatum {
  override type = "/datum/antagonist/morph";
  override showNameInCheckAntagonists = true;
  override name = "Morph";
}

class MorphEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/morph";
  override minimumRequired = 1;
  override roleName = "morphling";

  protected override async spawnRole(): Promise<SpawnStatus> {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pickNTake(candidates)!;
    const xenoSpawn = landmarks("/obj/effect/landmark/xeno_spawn").flatMap((L) => L.getTurf() ?? []);
    if (!xenoSpawn.length) return SpawnStatus.MapError;
    const S = world.spawn<Morph>("/mob/living/simple_animal/hostile/morph", pick(xenoSpawn));
    selected.setMob(S);
    const mind = mindOf(S);
    mind.active = true;
    mind.assignedRole = "Morph";
    mind.specialRole = "Morph";
    mind.addAntagDatum(new MorphAntag());
    S.toChat(MORPH_PLAYSTYLE);
    S.client?.sendSound({ file: "sound/magic/mutate", volume: 100 });
    messageAdmins(`${e(selected.ckey)} has been made into a morph by an event.`);
    log(LogCategory.Game, `${selected.ckey} was spawned as a morph by an event.`);
    this.spawnedMobs.push(S);
    return SpawnStatus.Successful;
  }
}

/** Spawn Morph: admin only (weight 0) */
registerEvent({ id: "morph", name: "Spawn Morph", path: "/datum/round_event_control/morph", fallbackWeight: 0, maxOccurrences: 1, event: MorphEvent });
registerAntag(MorphAntag);
