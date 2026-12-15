// The nightmare and the shadow people, from species_types/shadowpeople.dm, antagonists/nightmare,
// spells/shadow_walk.dm and events/nightmare.dm. Shadow people heal in the dark and burn in the light. A nightmare
// also walks unseen through the dark (shadow walk), dodges bullets in the shadows, eats lights with its arm blade,
// and its heart of darkness brings it back from the dead if the body is left in the dark. Eat the heart and you
// get the blade; let it revive you and you become one of the shadow people.
import { Effect } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";

import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Species, registerSpecies, holidayHooks } from "../mobs/species";
import { BulletAct } from "../mobs/species_defines";
import { fullyReplaceCharacterName } from "../mobs/naming";
import type { Projectile } from "../combat/weapons";
import type { Turf } from "../../engine/turf";
import { Brain } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { getLumcount } from "../lighting";
import { Obj } from "../../engine/obj";
import { SSobj } from "../../controllers/subsystems";
import { takeOverallDamage, healOverallDamage, BODYPART_ORGANIC } from "../mobs/bodyparts";
import { type Spell, TargetedSpell, registerSpell, createSpell, addSpell, removeSpell } from "../spells/spell";
import { Space } from "../turfs/turfs";
import { AntagDatum, registerAntag } from "./antag";
import { registerEvent } from "../events/events";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { landmarks } from "../jobs";
import { messageAdmins } from "../announce";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { mindOf } from "../mind";

const SHADOW_SPECIES_LIGHT_THRESHOLD = 0.2;
/** get_lumcount() of the turf something is on, or -1 off a turf */
const lumcountOf = (a: Atom) => {
  const t = a.getTurf();
  return t ? getLumcount(t) : -1;
};
const inDark = (a: Atom) => {
  const L = lumcountOf(a);
  return L >= 0 && L < SHADOW_SPECIES_LIGHT_THRESHOLD;
};
/** HEART_RESPAWN_THRESHHOLD */
const HEART_RESPAWN_THRESHOLD = 40;

const NIGHTMARE_INFO = "You are a <span class='danger'>Nightmare</span>. The ability <span class='warning'>shadow walk</span> allows unlimited, unrestricted movement in the dark while activated. Your <span class='warning'>light eater</span> will destroy any light producing objects you attack, as well as destroy any lights a living creature may be holding. You will automatically dodge gunfire and melee attacks when on a dark tile. If killed, you will eventually revive if left in darkness.";

/** /datum/species/shadow: humans cursed to stay in the darkness, lest their life forces drain. They regain health in shadow and die in light */
export class ShadowSpecies extends Species {
  override specLife(H: Human) {
    const T = H.loc;
    if (!T?.isTurf()) return;
    const lightAmount = getLumcount(T as Turf);
    // if there's enough light, start dying
    if (lightAmount > SHADOW_SPECIES_LIGHT_THRESHOLD) takeOverallDamage(H, 1, 1, 0, true, BODYPART_ORGANIC);
    // heal in the dark
    else if (lightAmount < SHADOW_SPECIES_LIGHT_THRESHOLD) healOverallDamage(H, 1, 1, 0, BODYPART_ORGANIC);
  }
  override checkRoundstartEligible(): boolean {
    return holidayHooks.isHalloween() || super.checkRoundstartEligible();
  }
}
registerSpecies("/datum/species/shadow", ShadowSpecies);

/** /datum/species/shadow/nightmare */
export class NightmareSpecies extends ShadowSpecies {
  readonly infoText = NIGHTMARE_INFO;
  override onSpeciesGain(C: Human, oldSpecies: Species | null, prefLoad = false) {
    super.onSpeciesGain(C, oldSpecies, prefLoad);
    C.toChat(this.infoText);
    fullyReplaceCharacterName(C, C.realName, pick(namesFile("nightmare")));
  }
  override bulletAct(P: Projectile, H: Human): BulletAct | null {
    const T = H.loc;
    if (T?.isTurf()) {
      const lightAmount = getLumcount(T as Turf);
      if (lightAmount < SHADOW_SPECIES_LIGHT_THRESHOLD) {
        H.visibleMessage(`<span class='danger'>${e(H.name)} dances in the shadows, evading ${e(P.name)}!</span>`);
        T.playSound("bullet_miss", 75, true);
        return BulletAct.ForcePierce;
      }
    }
    return super.bulletAct(P, H);
  }
  override checkRoundstartEligible(): boolean {
    return false;
  }
}
registerSpecies("/datum/species/shadow/nightmare", NightmareSpecies);

// ---- shadow_walk.dm ----

const SHADOWWALK = "/obj/effect/proc_holder/spell/targeted/shadowwalk";

/** /obj/effect/proc_holder/spell/targeted/shadowwalk: unlimited movement in darkness */
export class ShadowWalkSpell extends TargetedSpell {
  override type = SHADOWWALK;
  override name = "Shadow Walk";
  override desc = "Grants unlimited movement in darkness.";
  override chargeMax = 0;
  override clothesReq = false;
  override antimagicAllowed = true;
  override phaseAllowed = true;
  override selectionType: Spell["selectionType"] = "range";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 0;
  override overlay = 0;
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionIconState = "ninja_cloak";
  override actionBackgroundIconState = "bg_alien";
  override cast(_targets: Atom[], user: Mob | null) {
    if (!(user instanceof Living)) return;
    if (user.loc instanceof ShadowPhase) return void user.loc.endJaunt(false);
    const T = user.getTurf();
    if (!T) return;
    if (getLumcount(T) < SHADOW_SPECIES_LIGHT_THRESHOLD) {
      T.playSound("sound/magic/ethereal_enter.ogg", 50, true, -1);
      user.visibleMessage(`<span class='boldwarning'>${e(user.name)} melts into the shadows!</span>`);
      // SetAllImmobility(0)
      user.stunnedUntil = user.knockdownUntil = user.paralyzedUntil = user.immobilizedUntil = 0;
      user.updateMobility();
      user.staminaLoss = 0;
      const S2 = world.spawn<ShadowPhase>("/obj/effect/dummy/phased_mob/shadow", T);
      user.forceMove(S2);
      S2.jaunter = user;
    } else user.toChat("<span class='warning'>It isn't dark enough here!</span>");
  }
}
registerSpell(SHADOWWALK, ShadowWalkSpell as unknown as new () => Spell);

/** /obj/effect/dummy/phased_mob/shadow: the darkness a shadow walker moves through */
export class ShadowPhase extends Effect {
  override type = "/obj/effect/dummy/phased_mob/shadow";
  override anchored = true;
  override density = false;
  canmove = true;
  jaunter: Living | null = null;
  override initialize() {
    super.initialize();
    this.name = "darkness";
    this.icon = "icons/effects/effects";
    this.iconState = "nothing";
    this.invisibility = 60;
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  relaymove(user: Mob, direction: number) {
    const newLoc = this.getTurf()?.getStep(direction);
    if (!newLoc) return 0;
    if (newLoc instanceof Space) {
      user.toChat("<span class='warning'>It really would not be wise to go into space.</span>");
      return 0;
    }
    this.forceMove(newLoc);
    this.checkLightLevel();
    return 0;
  }
  checkLightLevel() {
    const lightAmount = lumcountOf(this);
    // The light ends it; the dark heals
    if (lightAmount > 0.2) this.endJaunt(true);
    else if (lightAmount < 0.2 && this.jaunter && !this.jaunter.destroyed) healOverallDamage(this.jaunter as never, 1, 1, 0, BODYPART_ORGANIC);
  }
  endJaunt(forced = false) {
    const J = this.jaunter;
    if (J) {
      if (forced) this.visibleMessage(`<span class='boldwarning'>${e(J.name)} is revealed by the light!</span>`);
      else this.visibleMessage(`<span class='boldwarning'>${e(J.name)} emerges from the darkness!</span>`);
      J.forceMove(this.getTurf());
      J.getTurf()?.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
      this.jaunter = null;
    }
    this.qdel();
  }
  process() {
    if (!this.jaunter || this.jaunter.loc !== this) return void this.qdel();
    this.checkLightLevel();
  }
  override exAct() {}
  /** bullet_act(): BULLET_ACT_FORCE_PIERCE */
  override bulletAct(): BulletAct | false {
    return BulletAct.ForcePierce;
  }
}

// ---- organs ----
export class NightmareBrain extends Brain {
  override type = "/obj/item/organ/brain/nightmare";
  shadowwalk: Spell | null = null;
  override onInsert(h: Human) {
    super.onInsert(h);
    if (h.species.id !== "nightmare") {
      h.setSpecies("/datum/species/shadow/nightmare");
      h.visibleMessage(`<span class='warning'>${e(h.name)} thrashes as ${e(this.name)} takes root in their body!</span>`);
    }
    this.shadowwalk = createSpell(SHADOWWALK);
    addSpell(h, this.shadowwalk);
  }
  override onRemove(h: Human) {
    if (this.shadowwalk) removeSpell(h, SHADOWWALK);
    super.onRemove(h);
  }
}

export class NightmareHeart extends Heart {
  override type = "/obj/item/organ/heart/nightmare";
  respawnProgress = 0;
  blade: Item | null = null;
  /** HEART_SPECIAL_SHADOWIFY: moving between bodies without growing a new blade */
  private shadowify = false;
  override initialize() {
    super.initialize();
    this.slot = "heart";
    this.decayFactor = 0;
  }
  /** attack(): eat it yourself */
  override attack(target: Mob, user: Mob) {
    if (target !== user || !(user instanceof Human)) return super.attack(target, user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} raises ${e(this.name)} to their mouth and tears into it with their teeth!</span>`, `<span class='danger'>${e(this.name)} feels unnaturally cold in your hands. You raise ${e(this.name)} your mouth and devour it!</span>`);
    user.playSound("sound/magic/demon_consume.ogg", 50, true);
    user.visibleMessage(`<span class='warning'>Blood erupts from ${e(user.name)}'s arm as it reforms into a weapon!</span>`, "<span class='userdanger'>Icy blood pumps through your veins as your arm reforms itself!</span>");
    user.unequip(this, true);
    this.insert(user);
    return true;
  }
  override onInsert(h: Human) {
    if (this.shadowify) return;
    this.blade = world.spawn<Item>("/obj/item/light_eater", h.getTurf());
    if (!h.putInHands(this.blade)) this.blade.forceMove(h.getTurf());
  }
  override onRemove(h: Human) {
    this.respawnProgress = 0;
    if (this.blade && !this.shadowify) {
      h.visibleMessage(`<span class='warning'>${e(this.blade.name)} disintegrates!</span>`);
      this.blade.qdel();
      this.blade = null;
    }
  }
  /** Stop(): it never stops */
  override stop() {
    return false;
  }
  /** process(): in place of decay, it brings a dead nightmare back in the dark */
  override process() {
    if (this.destroyed) return;
    const o = this.owner instanceof Human ? this.owner : null;
    if (!o || o.stat !== Stat.Dead) {
      this.respawnProgress = 0;
      return;
    }
    if (o.loc?.isTurf() && inDark(o)) {
      this.respawnProgress++;
      o.playSound("sound/effects/singlebeat.ogg", 40, true);
    }
    if (this.respawnProgress < HEART_RESPAWN_THRESHOLD) return;
    o.revive(true);
    if (o.species.id !== "shadow" && o.species.id !== "nightmare") {
      this.shadowify = true;
      o.setSpecies("/datum/species/shadow");
      this.shadowify = false;
      o.toChat("<span class='userdanger'>You feel the shadows invade your skin, leaping into the center of your chest! You're alive!</span>");
      o.client?.sendSound({ file: "sound/effects/ghost", volume: 100 });
    }
    o.visibleMessage(`<span class='warning'>${e(o.name)} staggers to their feet!</span>`);
    o.playSound("sound/hallucinations/far_noise.ogg", 50, true);
    this.respawnProgress = 0;
  }
}

/** The light eater: as opposed to heavy eater */
export class LightEater extends Item {
  override type = "/obj/item/light_eater";
  override initialize() {
    super.initialize();
    this.force = 25;
    this.sharpness = 1;
    // ABSTRACT | DROPDEL, TRAIT_NODROP
    this.itemFlags |= 2;
    (this as Item & { armourPenetration?: number }).armourPenetration = 35;
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.qdel();
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || target.isTurf()) return;
    if (target instanceof Living) {
      if ((target as Human).species?.id === "ethereal") target.empAct(2);
      if (target.isType("/mob/living/silicon/robot")) {
        const borg = target as Living & { lampFried?: boolean; lightRange: number };
        if (!borg.lampFried) {
          borg.lampFried = true;
          borg.lightRange = 0;
          borg.toChat("<span class='danger'>Your headlamp is fried! You'll need a human to help replace it.</span>");
        }
      } else for (const o of [...target.contents]) if (o instanceof Item && o.lightRange > 0 && o.lightPower) this.disintegrate(o);
      const pulled = target.pulling;
      if (pulled instanceof Item && pulled.lightRange > 0) this.disintegrate(pulled);
    } else if (target instanceof Item && target.lightRange > 0 && target.lightPower) this.disintegrate(target);
  }
  disintegrate(o: Item) {
    if (o.isType("/obj/item/pda")) {
      o.lightRange = 0;
      (o as Item & { fon?: boolean }).fon = false;
      o.updateIcon();
      this.visibleMessage(`<span class='danger'>The light in ${e(o.name)} shorts out!</span>`);
    } else {
      this.visibleMessage(`<span class='danger'>${e(o.name)} is disintegrated by ${e(this.name)}!</span>`);
      o.qdel();
    }
    this.playSound("sound/items/welder.ogg", 50, true);
  }
}

registerType("/obj/effect/dummy/phased_mob/shadow", ShadowPhase);
registerType("/obj/item/organ/brain/nightmare", NightmareBrain);
registerType("/obj/item/organ/heart/nightmare", NightmareHeart);
registerType("/obj/item/light_eater", LightEater);

export class NightmareAntag extends AntagDatum {
  override type = "/datum/antagonist/nightmare";
  override showNameInCheckAntagonists = true;
  override name = "Nightmare";
}

class NightmareEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/nightmare";
  override minimumRequired = 1;
  override roleName = "nightmare";
  override fakeable = false;

  /** Somewhere dark on the station */
  protected override async spawnRole(): Promise<SpawnStatus> {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pick(candidates);
    const spawnLocs = landmarks("/obj/effect/landmark/xeno_spawn").flatMap((X) => X.getTurf() ?? []).filter((T) => getLumcount(T) < SHADOW_SPECIES_LIGHT_THRESHOLD);
    if (!spawnLocs.length) {
      messageAdmins("No valid spawn locations found, aborting...");
      return SpawnStatus.MapError;
    }
    const S = world.spawn<Human>("/mob/living/carbon/human", pick(spawnLocs));
    selected.setMob(S);
    const mind = mindOf(S);
    mind.active = true;
    mind.assignedRole = "Nightmare";
    mind.specialRole = "Nightmare";
    mind.addAntagDatum(new NightmareAntag());
    S.setSpecies("/datum/species/shadow/nightmare");
    S.playSound("sound/magic/ethereal_exit.ogg", 50, true, -1);
    messageAdmins(`${e(selected.userkey)} has been made into a Nightmare by an event.`);
    log(LogCategory.Game, `${selected.userkey} was spawned as a Nightmare by an event.`);
    this.spawnedMobs.push(S);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "nightmare", name: "Spawn Nightmare", path: "/datum/round_event_control/nightmare", fallbackWeight: 10, maxOccurrences: 1, minPlayers: 20, event: NightmareEvent });
registerAntag(NightmareAntag);
