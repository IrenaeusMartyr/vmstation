// The armed humanoid hostiles and their kin: the Syndicate operatives (syndicate.dm) with their helmet lights in space,
// shields that block shots and energy swords that glow, the civilians calling the guards, the viscerators swarming
// together (datums/components/swarming.dm); the pirate swashbucklers (pirate.dm), the Russian officer calling for
// backup (russian.dm), the glowing plasma miners (skeleton.dm), and the netherworld (netherworld.dm): the mi-go making
// any noise it likes and the netherworld link pulling people through to come back as blank bodies
import { BulletAct } from "../../../engine/atom";
import type { Projectile } from "../../combat/weapons";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { Effect } from "../../effects/effects";
import { HostileAnimal } from "../simple";
import { Living } from "../living";
import { Human } from "../human";
import { Spawner } from "../../mining/necropolis";
import { isZombie } from "../zombies";
import { SSprocessing } from "../../../controllers/subsystems";
import { pick, prob, rand, pTheir } from "../../util";

const SYNDICATE = "/mob/living/simple_animal/hostile/syndicate";
const RED_ENERGY_SWORD_LIGHT = "/obj/effect/light_emitter/red_energy_sword";

/** /obj/effect/light_emitter: an invisible light (the red glow of an energy sword, on top of a helmet light) */
export class LightEmitter extends Effect {
  override type = "/obj/effect/light_emitter";
  setLuminosity = 8;
  setCap = 0;
  override initialize() {
    super.initialize();
    this.lightRange = this.setLuminosity;
    this.lightPower = this.setCap;
  }
}

/** set_light(range): a light of its own, keeping its power and colour */
function setLight(A: Atom, range: number, power?: number) {
  A.lightRange = range;
  if (power !== undefined) A.lightPower = power;
}

// ---- the Syndicate ----
/** /mob/living/simple_animal/hostile/syndicate/space: a Syndicate commando with its helmet light on */
export class SyndicateSpace extends HostileAnimal {
  override type = `${SYNDICATE}/space`;
  override initialize() {
    super.initialize();
    setLight(this, 4);
  }
}

/** /mob/living/simple_animal/hostile/syndicate/melee: a knife, and a shield that may block shots */
export class SyndicateMelee extends HostileAnimal {
  override type = `${SYNDICATE}/melee`;
  projectileDeflectChance = 0;
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (prob(this.projectileDeflectChance)) {
      this.visibleMessage(`<span class='danger'>${escapeHtml(this.name)} blocks ${escapeHtml(P.name)} with its shield!</span>`);
      return BulletAct.Block;
    }
    return super.bulletAct(P, defZone);
  }
}

/** /mob/living/simple_animal/hostile/syndicate/melee/space */
export class SyndicateMeleeSpace extends SyndicateMelee {
  override type = `${SYNDICATE}/melee/space`;
  override initialize() {
    super.initialize();
    setLight(this, 4);
  }
}

/** /mob/living/simple_animal/hostile/syndicate/melee/sword: a glowing energy sword */
export class SyndicateSword extends SyndicateMelee {
  override type = `${SYNDICATE}/melee/sword`;
  sord: Atom | null = null;
  override initialize() {
    super.initialize();
    setLight(this, 2);
  }
  override destroy() {
    this.sord?.qdel();
    this.sord = null;
    super.destroy();
  }
}

/** /mob/living/simple_animal/hostile/syndicate/melee/sword/space: the sword's red light along with its helmet's */
export class SyndicateSwordSpace extends SyndicateSword {
  override type = `${SYNDICATE}/melee/sword/space`;
  override initialize() {
    super.initialize();
    this.sord = world.spawn(RED_ENERGY_SWORD_LIGHT, this);
    setLight(this, 4);
  }
}

/** The space-suited gunmen: /syndicate/ranged/space, /ranged/smg/space and /ranged/shotgun/space, helmet lights on */
export class SyndicateGunnerSpace extends HostileAnimal {
  override type = `${SYNDICATE}/ranged/space`;
  override initialize() {
    super.initialize();
    setLight(this, 4);
  }
}

/** /mob/living/simple_animal/hostile/syndicate/civilian: keeps its distance and calls the guards */
export class SyndicateCivilian extends HostileAnimal {
  override type = `${SYNDICATE}/civilian`;
  override aggro() {
    super.aggro();
    this.summonBackup(15);
    this.say("GUARDS!!");
  }
}

// ---- viscerators and swarming ----
/**
 * /datum/component/swarming: things that swarm spread out over each other's tiles by a random offset when they meet,
 * and back again when the last of them leaves
 */
class Swarming {
  offsetX: number;
  offsetY: number;
  isSwarming = false;
  swarmMembers = new Set<Swarming>();
  constructor(readonly parent: Movable, maxX = 24, maxY = 24) {
    this.offsetX = rand(-maxX, maxX);
    this.offsetY = rand(-maxY, maxY);
  }
  /** join_swarm() */
  joinSwarm(AM: Movable) {
    const other = swarmingOf(AM);
    if (!other) return;
    this.swarm();
    this.swarmMembers.add(other);
    other.swarm();
    other.swarmMembers.add(this);
  }
  /** leave_swarm() */
  leaveSwarm(AM: Movable) {
    const other = swarmingOf(AM);
    if (!other || !this.swarmMembers.has(other)) return;
    this.swarmMembers.delete(other);
    if (!this.swarmMembers.size) this.unswarm();
    other.swarmMembers.delete(this);
    if (!other.swarmMembers.size) other.unswarm();
  }
  swarm() {
    if (this.isSwarming) return;
    this.isSwarming = true;
    this.parent.pixelX += this.offsetX;
    this.parent.pixelY += this.offsetY;
  }
  unswarm() {
    if (!this.isSwarming) return;
    this.parent.pixelX -= this.offsetX;
    this.parent.pixelY -= this.offsetY;
    this.isSwarming = false;
  }
  /** Destroy() */
  destroy() {
    for (const other of this.swarmMembers) {
      other.swarmMembers.delete(this);
      if (!other.swarmMembers.size) other.unswarm();
    }
    this.swarmMembers.clear();
  }
}
function swarmingOf(AM: Movable): Swarming | null {
  return AM instanceof Viscerator ? AM.swarming : null;
}

/** /mob/living/simple_animal/hostile/viscerator: a small twin-bladed machine that swarms with its fellows */
export class Viscerator extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/viscerator";
  swarming: Swarming = new Swarming(this);
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    this.swarming.joinSwarm(AM);
  }
  override uncrossed(AM: Movable) {
    super.uncrossed(AM);
    this.swarming.leaveSwarm(AM);
  }
  override destroy() {
    this.swarming.destroy();
    super.destroy();
  }
}

// ---- pirates, the Russian officer and the plasma miners ----
/** /mob/living/simple_animal/hostile/pirate/melee: an energy cutlass glowing red */
export class PirateMelee extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/pirate/melee";
  sord: Atom | null = null;
  override initialize() {
    super.initialize();
    this.sord = world.spawn(RED_ENERGY_SWORD_LIGHT, this);
    setLight(this, 2);
  }
  override destroy() {
    this.sord?.qdel();
    this.sord = null;
    super.destroy();
  }
}

/** /mob/living/simple_animal/hostile/russian/ranged/officer: calls for backup when it spots you */
export class RussianOfficer extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/russian/ranged/officer";
  override aggro() {
    super.aggro();
    this.summonBackup(15);
    this.say("V BOJ!!");
  }
}

/** /mob/living/simple_animal/hostile/skeleton/plasmaminer: its plasma bones glow */
export class PlasmaMiner extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/skeleton/plasmaminer";
  override initialize() {
    super.initialize();
    setLight(this, 2);
  }
}

// ---- the netherworld ----
/** Everything a mi-go might sound like (hahahaha fuck you code divers) */
const MIGO_SOUNDS = ["sound/items/bubblewrap.ogg", "sound/items/change_jaws.ogg", "sound/items/crowbar.ogg", "sound/items/drink.ogg", "sound/items/deconstruct.ogg", "sound/items/carhorn.ogg", "sound/items/change_drill.ogg", "sound/items/dodgeball.ogg", "sound/items/eatfood.ogg", "sound/items/megaphone.ogg", "sound/items/screwdriver.ogg", "sound/items/weeoo1.ogg", "sound/items/wirecutter.ogg", "sound/items/welder.ogg", "sound/items/zip.ogg", "sound/items/rped.ogg", "sound/items/ratchet.ogg", "sound/items/polaroid1.ogg", "sound/items/pshoom.ogg", "sound/items/airhorn.ogg", "sound/items/geiger/high1.ogg", "sound/items/geiger/high2.ogg", "sound/voice/beepsky/creep.ogg", "sound/voice/beepsky/iamthelaw.ogg", "sound/voice/ed209_20sec.ogg", "sound/voice/hiss3.ogg", "sound/voice/hiss6.ogg", "sound/voice/medbot/patchedup.ogg", "sound/voice/medbot/feelbetter.ogg", "sound/voice/human/manlaugh1.ogg", "sound/voice/human/womanlaugh.ogg", "sound/weapons/sear.ogg", "sound/ambience/antag/clockcultalr.ogg", "sound/ambience/antag/ling_aler.ogg", "sound/ambience/antag/tatoralert.ogg", "sound/ambience/antag/monkey.ogg", "sound/mecha/nominal.ogg", "sound/mecha/weapdestr.ogg", "sound/mecha/critdestr.ogg", "sound/mecha/imag_enh.ogg", "sound/effects/adminhelp.ogg", "sound/effects/alert.ogg", "sound/effects/attackblob.ogg", "sound/effects/bamf.ogg", "sound/effects/blobattack.ogg", "sound/effects/break_stone.ogg", "sound/effects/bubbles.ogg", "sound/effects/bubbles2.ogg", "sound/effects/clang.ogg", "sound/effects/clockcult_gateway_disrupted.ogg", "sound/effects/clownstep2.ogg", "sound/effects/curse1.ogg", "sound/effects/dimensional_rend.ogg", "sound/effects/doorcreaky.ogg", "sound/effects/empulse.ogg", "sound/effects/explosion_distant.ogg", "sound/effects/explosionfar.ogg", "sound/effects/explosion1.ogg", "sound/effects/grillehit.ogg", "sound/effects/genetics.ogg", "sound/effects/heart_beat.ogg", "sound/effects/hyperspace_begin.ogg", "sound/effects/hyperspace_end.ogg", "sound/effects/his_grace_awaken.ogg", "sound/effects/pai_boot.ogg", "sound/effects/phasein.ogg", "sound/effects/picaxe1.ogg", "sound/effects/ratvar_reveal.ogg", "sound/effects/sparks1.ogg", "sound/effects/smoke.ogg", "sound/effects/splat.ogg", "sound/effects/snap.ogg", "sound/effects/tendril_destroyed.ogg", "sound/effects/supermatter.ogg", "sound/misc/desceration-01.ogg", "sound/misc/desceration-02.ogg", "sound/misc/desceration-03.ogg", "sound/misc/bloblarm.ogg", "sound/misc/airraid.ogg", "sound/misc/bang.ogg", "sound/misc/highlander.ogg", "sound/misc/interference.ogg", "sound/misc/notice1.ogg", "sound/misc/notice2.ogg", "sound/misc/sadtrombone.ogg", "sound/misc/slip.ogg", "sound/misc/splort.ogg", "sound/weapons/armbomb.ogg", "sound/weapons/beam_sniper.ogg", "sound/weapons/chainsawhit.ogg", "sound/weapons/emitter.ogg", "sound/weapons/emitter2.ogg", "sound/weapons/blade1.ogg", "sound/weapons/bladeslice.ogg", "sound/weapons/blastcannon.ogg", "sound/weapons/blaster.ogg", "sound/weapons/bulletflyby3.ogg", "sound/weapons/circsawhit.ogg", "sound/weapons/cqchit2.ogg", "sound/weapons/drill.ogg", "sound/weapons/genhit1.ogg", "sound/weapons/gunshot_silenced.ogg", "sound/weapons/gunshot.ogg", "sound/weapons/handcuffs.ogg", "sound/weapons/homerun.ogg", "sound/weapons/kenetic_accel.ogg", "sound/machines/clockcult/steam_whoosh.ogg", "sound/machines/fryer/deep_fryer_emerge.ogg", "sound/machines/airlock.ogg", "sound/machines/airlock_alien_prying.ogg", "sound/machines/airlockclose.ogg", "sound/machines/airlockforced.ogg", "sound/machines/airlockopen.ogg", "sound/machines/alarm.ogg", "sound/machines/blender.ogg", "sound/machines/boltsdown.ogg", "sound/machines/boltsup.ogg", "sound/machines/buzz-sigh.ogg", "sound/machines/buzz-two.ogg", "sound/machines/chime.ogg", "sound/machines/cryo_warning.ogg", "sound/machines/defib_charge.ogg", "sound/machines/defib_failed.ogg", "sound/machines/defib_ready.ogg", "sound/machines/defib_zap.ogg", "sound/machines/deniedbeep.ogg", "sound/machines/ding.ogg", "sound/machines/disposalflush.ogg", "sound/machines/door_close.ogg", "sound/machines/door_open.ogg", "sound/machines/engine_alert1.ogg", "sound/machines/engine_alert2.ogg", "sound/machines/hiss.ogg", "sound/machines/honkbot_evil_laugh.ogg", "sound/machines/juicer.ogg", "sound/machines/ping.ogg", "sound/ambience/signal.ogg", "sound/machines/synth_no.ogg", "sound/machines/synth_yes.ogg", "sound/machines/terminal_alert.ogg", "sound/machines/triple_beep.ogg", "sound/machines/twobeep.ogg", "sound/machines/ventcrawl.ogg", "sound/machines/warning-buzzer.ogg", "sound/ai/outbreak5.ogg", "sound/ai/outbreak7.ogg", "sound/ai/poweroff.ogg", "sound/ai/radiation.ogg", "sound/ai/shuttlecalled.ogg", "sound/ai/shuttledock.ogg", "sound/ai/shuttlerecalled.ogg", "sound/ai/aimalf.ogg"];

/** /mob/living/simple_animal/hostile/netherworld/migo: every word, and now and then nothing at all, comes with a random sound */
export class Migo extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/netherworld/migo";
  override say(message: string) {
    super.say(message);
    if (this.stat) return;
    this.playSound(pick(MIGO_SOUNDS), 50, true);
  }
  override life(seconds: number) {
    super.life(seconds);
    if (this.stat || this.destroyed) return;
    if (prob(10)) this.playSound(pick(MIGO_SOUNDS), 50, true);
  }
}

/** isskeleton() || iszombie() */
function isUndead(M: Mob): boolean {
  return (M instanceof Human && M.speciesId === "skeleton") || isZombie(M);
}

/** /obj/structure/spawner/nether: the netherworld link; whoever touches it is pulled in and comes back a blank body */
export class NetherSpawner extends Spawner {
  override type = "/obj/structure/spawner/nether";
  override initialize() {
    super.initialize();
    SSprocessing.processing.add(this);
  }
  override destroy() {
    SSprocessing.processing.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isUndead(user)) out.push("A direct link to another dimension full of creatures very happy to see you. <span class='nicegreen'>You can see your house from here!</span>");
    else out.push("A direct link to another dimension full of creatures not very happy to see you. <span class='warning'>Entering the link would be a very bad idea.</span>");
    return out;
  }
  override attackHand(user: Mob): boolean {
    super.attackHand(user);
    if (isUndead(user)) user.toChat("<span class='notice'>You don't feel like going home yet...</span>");
    else {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} is violently pulled into the link!</span>`, "<span class='userdanger'>Touching the portal, you are quickly pulled through into a world of unimaginable horror!</span>");
      user.forceMove(this);
    }
    return true;
  }
  process() {
    for (const M of [...this.contents]) {
      if (!(M instanceof Living)) continue;
      this.playSound("sound/magic/demon_consume.ogg", 50, true);
      M.adjustBruteLoss(60);
      world.spawn("/obj/effect/gibspawner/generic", M.getTurf(), { sourceMob: M });
      if (M.stat === Stat.Dead) {
        const blank = world.spawn<HostileAnimal>("/mob/living/simple_animal/hostile/netherworld/blankbody", this.loc);
        blank.name = M.name;
        blank.desc = `It's ${M.name}, but ${pTheir(M)} flesh has an ashy texture, and ${pTheir(M)} face is featureless save an eerie smile.`;
        this.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} reemerges from the link!</span>`);
        M.qdel();
      }
    }
  }
}

registerType("/obj/effect/light_emitter", LightEmitter);
registerType(`${SYNDICATE}/space`, SyndicateSpace);
registerType(`${SYNDICATE}/melee`, SyndicateMelee);
registerType(`${SYNDICATE}/melee/space`, SyndicateMeleeSpace);
registerType(`${SYNDICATE}/melee/sword`, SyndicateSword);
registerType(`${SYNDICATE}/melee/sword/space`, SyndicateSwordSpace);
registerType(`${SYNDICATE}/ranged/space`, SyndicateGunnerSpace);
registerType(`${SYNDICATE}/ranged/smg/space`, SyndicateGunnerSpace);
registerType(`${SYNDICATE}/ranged/shotgun/space`, SyndicateGunnerSpace);
registerType(`${SYNDICATE}/civilian`, SyndicateCivilian);
registerType("/mob/living/simple_animal/hostile/viscerator", Viscerator);
registerType("/mob/living/simple_animal/hostile/pirate/melee", PirateMelee);
registerType("/mob/living/simple_animal/hostile/russian/ranged/officer", RussianOfficer);
registerType("/mob/living/simple_animal/hostile/skeleton/plasmaminer", PlasmaMiner);
registerType("/mob/living/simple_animal/hostile/netherworld/migo", Migo);
registerType("/obj/structure/spawner/nether", NetherSpawner);
