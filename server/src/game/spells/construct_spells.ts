// The constructs' spells (modules/spells/spell_types/construct_spells.dm): the Artificer's lesser construct shells,
// cult floors and walls, soulstones and lesser magic missiles; the Juggernaut's shield and gauntlet echo; the Wraith's
// phase shift; the Harvester's area conversion; and the cult's paralysing smoke, abyssal gaze and dominate.
import { Effect } from "../effects/effects";
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Obj } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { SimpleAnimal } from "../mobs/simple";
import { antiMagicCheck } from "../combat/anti_magic";
import { type Spell, TargetedSpell, AoeTurfSpell, registerSpell } from "./spell";
import { Artificer, ConjureSpell, Forcewall, EtherealJaunt, MagicMissile, MagicMissileProjectile, SpellProjectile, DumbfireProjectileSpell, SmokeSpell } from "./wizard_spells";

const SPELL = "/obj/effect/proc_holder/spell";
const CULT = "icons/mob/actions/actions_cult";

export class LesserConstruct extends Artificer {
  override type = `${SPELL}/aoe_turf/conjure/construct/lesser`;
  override chargeMax = 1800;
  override actionIcon = CULT;
  override actionIconState = "artificer";
  override actionBackgroundIconState = "bg_demon";
}
export class LesserConstructCult extends LesserConstruct {
  override type = `${SPELL}/aoe_turf/conjure/construct/lesser/cult`;
  override clothesReq = true;
  override chargeMax = 2500;
}

export class AreaConversion extends AoeTurfSpell {
  override type = `${SPELL}/aoe_turf/area_conversion`;
  override name = "Area Conversion";
  override desc = "This spell instantly converts a small area around you.";
  override school = "transmutation";
  override chargeMax = 50;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = 2;
  override actionIcon = CULT;
  override actionIconState = "areaconvert";
  override actionBackgroundIconState = "bg_cult";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    world.playSound(user.getTurf()!, "sound/items/welder.ogg", 75, true);
    for (const T of targets) world.events.emit("narsieAct", T, false, true, 100 - Math.max(Math.abs(user.x - T.x), Math.abs(user.y - T.y)) * 25);
  }
}

export class SummonCultFloor extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/floor`;
  override name = "Summon Cult Floor";
  override desc = "This spell constructs a cult floor.";
  override school = "conjuration";
  override chargeMax = 20;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = 0;
  override summonType = ["/turf/open/floor/engine/cult"];
  override actionIcon = CULT;
  override actionIconState = "floorconstruct";
  override actionBackgroundIconState = "bg_cult";
}
export class SummonCultWall extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/wall`;
  override name = "Summon Cult Wall";
  override desc = "This spell constructs a cult wall.";
  override school = "conjuration";
  override chargeMax = 100;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = 0;
  override actionIcon = CULT;
  override actionIconState = "lesserconstruct";
  override actionBackgroundIconState = "bg_cult";
  // No runed metal farms from artificer walls
  override summonType = ["/turf/closed/wall/mineral/cult/artificer"];
}
export class GreaterConstruction extends SummonCultWall {
  override type = `${SPELL}/aoe_turf/conjure/wall/reinforced`;
  override name = "Greater Construction";
  override desc = "This spell constructs a reinforced metal wall.";
  override chargeMax = 300;
  override summonType = ["/turf/closed/wall/r_wall"];
}
export class SummonSoulstone extends ConjureSpell {
  override type = `${SPELL}/aoe_turf/conjure/soulstone`;
  override name = "Summon Soulstone";
  override desc = "This spell reaches into Nar'Sie's realm, summoning one of the legendary fragments across time and space.";
  override school = "conjuration";
  override chargeMax = 2400;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = 0;
  override actionIcon = CULT;
  override actionIconState = "summonsoulstone";
  override actionBackgroundIconState = "bg_demon";
  override summonType = ["/obj/item/soulstone"];
}
export class SummonSoulstoneCult extends SummonSoulstone {
  override type = `${SPELL}/aoe_turf/conjure/soulstone/cult`;
  override clothesReq = true;
  override chargeMax = 3600;
}
export class SummonSoulstoneNoncult extends SummonSoulstone {
  override type = `${SPELL}/aoe_turf/conjure/soulstone/noncult`;
  override summonType = ["/obj/item/soulstone/anybody"];
}
export class SummonSoulstonePurified extends SummonSoulstoneNoncult {
  override type = `${SPELL}/aoe_turf/conjure/soulstone/noncult/purified`;
  override summonType = ["/obj/item/soulstone/anybody/purified"];
}

/** /obj/effect/forcefield/cult: a short-lived barrier */
export class CultForcefield extends Effect {
  override type = "/obj/effect/forcefield/cult";
  override anchored = true;
  override density = true;
  override initialize() {
    super.initialize();
    // Forcefields last thirty seconds
    this.addTimer(() => this.qdel(), 300);
  }
}
export class CultShield extends Forcewall {
  override type = `${SPELL}/targeted/forcewall/cult`;
  override name = "Shield";
  override desc = "This spell creates a temporary forcefield to shield yourself and allies from incoming fire.";
  override school = "transmutation";
  override chargeMax = 400;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override wallType = "/obj/effect/forcefield/cult";
  override actionIcon = CULT;
  override actionIconState = "cultforcewall";
  override actionBackgroundIconState = "bg_demon";
}

export class PhaseShift extends EtherealJaunt {
  override type = `${SPELL}/targeted/ethereal_jaunt/shift`;
  override name = "Phase Shift";
  override desc = "This spell allows you to pass through walls.";
  override school = "transmutation";
  override chargeMax = 250;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = -1;
  override includeUser = true;
  override jauntDuration = 50;
  override actionIcon = CULT;
  override actionIconState = "phaseshift";
  override actionBackgroundIconState = "bg_demon";
  override jauntInTime = 12;
  override jauntInType = "/obj/effect/temp_visual/dir_setting/wraith";
  override jauntOutType = "/obj/effect/temp_visual/dir_setting/wraith/out";
  override jauntSteam() {}
}
export class PhaseShiftGolem extends PhaseShift {
  override type = `${SPELL}/targeted/ethereal_jaunt/shift/golem`;
  override chargeMax = 800;
  override jauntInType = "/obj/effect/temp_visual/dir_setting/cult/phase";
  override jauntOutType = "/obj/effect/temp_visual/dir_setting/cult/phase/out";
}

export class LesserMagicMissile extends MagicMissile {
  override type = `${SPELL}/targeted/projectile/magic_missile/lesser`;
  override name = "Lesser Magic Missile";
  override desc = "This spell fires several, slow moving, magic projectiles at nearby targets.";
  override school = "evocation";
  override chargeMax = 400;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override maxTargets = 6;
  override actionIconState = "magicm";
  override actionBackgroundIconState = "bg_demon";
  override projType = "/obj/item/projectile/magic/spell/magic_missile/lesser";
}
export class LesserMagicMissileProjectile extends MagicMissileProjectile {
  override type = "/obj/item/projectile/magic/spell/magic_missile/lesser";
  override range = 10;
  override initialize() {
    super.initialize();
    // More culty this way
    this.color = "red";
  }
}

export class ParalysingSmoke extends SmokeSpell {
  override type = `${SPELL}/targeted/smoke/disable`;
  override name = "Paralysing Smoke";
  override desc = "This spell spawns a cloud of paralysing smoke.";
  override school = "conjuration";
  override chargeMax = 200;
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override range = -1;
  override includeUser = true;
  override cooldownMin = 20;
  override smokeSpread = 3;
  override smokeAmt = 4;
  override actionIconState = "smoke";
  override actionBackgroundIconState = "bg_cult";
}

/** ABYSSAL_GAZE_BLIND */
const ABYSSAL_GAZE_BLIND = "abyssal_gaze";
export class AbyssalGaze extends TargetedSpell {
  override type = `${SPELL}/targeted/abyssal_gaze`;
  override name = "Abyssal Gaze";
  override desc = "This spell instills a deep terror in your target, temporarily chilling and blinding it.";
  override chargeMax = 750;
  override range = 5;
  override includeUser = false;
  override selectionType: Spell["selectionType"] = "range";
  override statAllowed = false;
  override school = "evocation";
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override actionIcon = CULT;
  override actionBackgroundIconState = "bg_demon";
  override actionIconState = "abyssal_gaze";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    if (!targets.length) {
      user.toChat("<span class='warning'>No target found in range!</span>");
      return void this.revertCast(user);
    }
    const target = targets[0] as Carbon;
    if (!(target !== user && Math.max(Math.abs(target.x - user.x), Math.abs(target.y - user.y)) <= this.range && world.inView(user, target, this.range))) {
      user.toChat(`<span class='warning'>${e(target.name)} is too far away!</span>`);
      return void this.revertCast(user);
    }
    if (antiMagicCheck(target, true, true)) return void target.toChat("<span class='warning'>You feel a freezing darkness closing in on you, but it rapidly dissipates.</span>");
    target.toChat("<span class='userdanger'>A freezing darkness surrounds you...</span>");
    target.client?.sendSound({ file: "sound/hallucinations/i_see_you1.ogg", volume: 50 });
    user.client?.sendSound({ file: "sound/effects/ghost2.ogg", volume: 50 });
    target.becomeBlind(ABYSSAL_GAZE_BLIND);
    this.addTimer(() => target.cureBlind(ABYSSAL_GAZE_BLIND), 40);
    target.bodytemperature -= 200;
  }
}

export class Dominate extends TargetedSpell {
  override type = `${SPELL}/targeted/dominate`;
  override name = "Dominate";
  override desc = "This spell dominates the mind of a lesser creature to the will of Nar'Sie, allying it only to her direct followers.";
  override chargeMax = 600;
  override range = 7;
  override includeUser = false;
  override selectionType: Spell["selectionType"] = "range";
  override statAllowed = false;
  override school = "evocation";
  override clothesReq = false;
  override invocation = "none";
  override invocationType: Spell["invocationType"] = "none";
  override actionIcon = CULT;
  override actionBackgroundIconState = "bg_demon";
  override actionIconState = "dominate";
  override cast(targets: Atom[], user: Mob | null) {
    if (!user) return;
    if (!targets.length) {
      user.toChat("<span class='notice'>No target found in range.</span>");
      return void this.revertCast(user);
    }
    const S = targets[0] as SimpleAnimal;
    if (S.userkey) {
      user.toChat(`<span class='warning'>${e(S.name)} is too intelligent to dominate!</span>`);
      return void this.revertCast(user);
    }
    if (S.stat) {
      user.toChat(`<span class='warning'>${e(S.name)} is dead!</span>`);
      return void this.revertCast(user);
    }
    if ((S as SimpleAnimal & { sentienceType?: string }).sentienceType && (S as SimpleAnimal & { sentienceType?: string }).sentienceType !== "organic") {
      user.toChat(`<span class='warning'>${e(S.name)} cannot be dominated!</span>`);
      return void this.revertCast(user);
    }
    if (!(S !== user && Math.max(Math.abs(S.x - user.x), Math.abs(S.y - user.y)) <= this.range && world.inView(user, S, this.range))) {
      user.toChat(`<span class='warning'>${e(S.name)} is too far away!</span>`);
      return void this.revertCast(user);
    }
    S.color = "#990000";
    S.faction = ["cult"];
    S.playSound("sound/effects/ghost.ogg", 100, true);
    world.spawn("/obj/effect/temp_visual/cult/sac", S.getTurf());
  }
  override canTarget(target: Atom) {
    if (!(target instanceof SimpleAnimal) || target.stat) return false;
    if (target.faction.includes("cult")) return false;
    return true;
  }
}

export class GauntletEcho extends DumbfireProjectileSpell {
  override type = `${SPELL}/targeted/projectile/dumbfire/juggernaut`;
  override name = "Gauntlet Echo";
  override desc = "Channels energy into your gauntlet - firing its essence forward in a slow moving, yet devastating, attack.";
  override projType = "/obj/item/projectile/magic/spell/juggernaut";
  override chargeMax = 350;
  override clothesReq = false;
  override actionIcon = CULT;
  override actionIconState = "cultfist";
  override actionBackgroundIconState = "bg_demon";
  override sound = "sound/weapons/resonator_blast.ogg";
}
/** The juggernaut's echo: a heavy punch that wrecks everything dense around where it lands */
export class JuggernautProjectile extends SpellProjectile {
  override type = "/obj/item/projectile/magic/spell/juggernaut";
  override damage = 30;
  override damageType = "brute" as const;
  override knockdown = 50;
  override hitsound = "sound/weapons/punch3.ogg";
  override triggerRange = 0;
  override checkHoly = true;
  override ignoredFactions = ["cult"];
  override range = 15;
  override speed = 7;
  override initialize() {
    super.initialize();
    this.alpha = 180;
  }
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    const T = this.getTurf();
    if (!T) return r;
    world.playSound(T, "sound/weapons/resonator_blast.ogg", 100, false);
    world.spawn("/obj/effect/temp_visual/cult/sac", T);
    for (const t of world.turfsInRange(T, 1)) {
      for (const O of [...t.contents]) {
        if (!(O instanceof Obj) || !O.density || O.isType("/obj/structure/destructible/cult")) continue;
        (O as Obj & { takeDamage?(n: number, kind: string, flag: string, sound: boolean): void }).takeDamage?.(90, "brute", "melee", false);
        world.spawn("/obj/effect/temp_visual/cult/turf/floor", O.getTurf());
      }
    }
    return r;
  }
}

registerType("/obj/effect/forcefield/cult", CultForcefield);
registerType("/obj/item/projectile/magic/spell/magic_missile/lesser", LesserMagicMissileProjectile);
registerType("/obj/item/projectile/magic/spell/juggernaut", JuggernautProjectile);

for (const C of [
  LesserConstruct, LesserConstructCult, AreaConversion, SummonCultFloor, SummonCultWall, GreaterConstruction, SummonSoulstone,
  SummonSoulstoneCult, SummonSoulstoneNoncult, SummonSoulstonePurified, CultShield, PhaseShift, PhaseShiftGolem, LesserMagicMissile,
  ParalysingSmoke, AbyssalGaze, Dominate, GauntletEcho,
]) registerSpell(new C().type, C as unknown as new () => Spell);

void Living;
