// The Honorbound God, from the newer /tg/station (religion_sects.dm, rites.dm and datums/mutations/holy_mutation/
// honorbound.dm at tgstation 09ab61ae0): the chaplain and their crusaders can't attack the unready, the just or the
// innocent. Those who attack them first become guilty, and favor (earned by bringing others into the crusade) buys a
// declaration of evil against someone who hasn't.
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Mob, Stat, Intent, NOBLUDGEON, inRange } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Mutation, MUT_OTHER, POSITIVE, registerMutation } from "../genetics/mutation";
import { getDNA, hasDNA } from "../genetics/dna";
import { PointedSpell, registerSpell } from "../spells/spell";
import { addMoodEvent, clearMoodEvent } from "../mood";
import { HolyRole, mindOf } from "../mind";
import { MEDICAL_POSITIONS, SECURITY_POSITIONS } from "../jobs";
import { Paper } from "../items/paperwork";
import { isCultist } from "../antag/cult";
import { beam } from "../effects/beam";
import { prompts } from "../input";
import { rand } from "../util";
import { Trait } from "../../engine/traits";
import { Alignment, ReligionRite, ReligionSect, registerSect, religiousSect } from "./sects";
import { SECT_ALTARS } from "./greed";
import { religion } from "./religion";

export const HONORBOUND = "/datum/mutation/human/honorbound";
/** The favor a declaration of evil costs */
const DECLARATION_FAVOR_COST = 150;
/** LIGHTNING_BOLT_DAMAGE and LIGHTNING_BOLT_ELECTROCUTION_ANIMATION_LENGTH */
const LIGHTNING_BOLT_DAMAGE = 20;
const LIGHTNING_BOLT_ELECTROCUTION_ANIMATION_LENGTH = 30;
/** SCHOOL_NECROMANCY and SCHOOL_FORBIDDEN: magic that excommunicates */
const FORBIDDEN_SCHOOLS = new Set(["necromancy", "forbidden"]);
/** The schools the holy writ allows: holy magic, holy mimery and restoration */
const ALLOWED_SCHOOLS = new Set(["holy", "mime", "restoration"]);
/** The projectiles whose firer becomes guilty */
const GUILTY_PROJECTILES = ["/obj/item/projectile/beam", "/obj/item/projectile/bullet", "/obj/item/projectile/magic"];

const deity = () => religion.deity ?? "";

/** dna.check_mutation(HONORBOUND) */
export function honorboundOf(H: Mob | null | undefined): HonorboundMutation | null {
  if (!(H instanceof Human) || !hasDNA(H)) return null;
  const mut = getDNA(H).checkMutation(HONORBOUND);
  return mut instanceof HonorboundMutation ? mut : null;
}

/** TRAIT_GENELESS in the species' inherent_traits */
const isGeneless = (H: Human) => H.species.inherentTraits.includes(Trait.Geneless);

/** Honorbound prevents you from attacking the unready, the just, or the innocent */
export class HonorboundMutation extends Mutation {
  override type = HONORBOUND;
  override name = "Honorbound";
  override desc =
    'Less of a genome and more of a forceful rewrite of genes. Nothing Nanotrasen supplies allows for a genetic restructure like this... The user feels compelled to follow supposed "rules of combat" but in reality they physically are unable to. Their brain is rewired to excuse any curious inabilities that arise from this odd effect.';
  // so it gets carried over on revives
  override quality = POSITIVE;
  override power: string | null = "/obj/effect/proc_holder/spell/pointed/declare_evil";
  override locked = true;
  override textGainIndication = "<span class='notice'>You feel honorbound!</span>";
  override textLoseIndication = "<span class='warning'>You feel unshackled from your code of honor!</span>";
  /** list of guilty people */
  readonly guilty = new Set<Living>();
  private readonly listeners: [string, (...args: any[]) => void][] = [];

  override onAcquiring(owner: Human): boolean {
    if (super.onAcquiring(owner)) return true;
    // moodlet
    addMoodEvent(owner, "honorbound", "honorbound");
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const listen = (event: string, fn: (...args: any[]) => void) => {
      world.events.on(event, fn);
      this.listeners.push([event, fn]);
    };
    // checking spells cast by honorbound
    listen("mobCastSpell", (user: Mob, spell: { school: string }) => {
      if (user === this.owner) this.punishment(user as Human, spell.school);
    });
    listen("mobFiredGun", (user: Mob, gun: Item & { school?: string }) => {
      if (user === this.owner && gun.isType("/obj/item/gun/magic")) this.punishment(user as Human, gun.school ?? "evocation");
    });
    // signals that check for guilt
    listen("itemAttack", (I: Item, target: Mob, attacker: Mob) => {
      if (target === this.owner && I.force && I.damtype !== "stamina" && attacker instanceof Living) this.makeGuilty(attacker);
    });
    listen("hulkAttacked", (target: Atom, attacker: Mob) => {
      if (target === this.owner && attacker instanceof Living) this.makeGuilty(attacker);
    });
    listen("preAttackHand", (target: Atom, attacker: Mob) => {
      if (target === this.owner && attacker instanceof Living && attacker.intent === Intent.Harm) this.makeGuilty(attacker);
    });
    listen("attackPaw", (target: Atom, attacker: Mob) => {
      if (target === this.owner && attacker instanceof Living) this.makeGuilty(attacker);
    });
    listen("bulletAct", (target: Atom, proj: Item & { damage: number; damageType: string; nodamage: boolean; firer: Atom | null }) => {
      if (target !== this.owner) return;
      if (!GUILTY_PROJECTILES.some((p) => proj.isType(p))) return;
      if (proj.damageType === "stamina") return;
      if (!proj.nodamage && proj.damage < this.owner.health && proj.firer instanceof Living) this.makeGuilty(proj.firer);
    });
    listen("thrownItemHit", (target: Atom, thrownItem: Item) => {
      if (target !== this.owner) return;
      const thrower = (thrownItem as Movable).thrownBy;
      if (thrownItem.throwforce < this.owner.health && thrower instanceof Human) this.makeGuilty(thrower);
    });
    // signal that checks for dishonorable attacks
    listen("mobClickOn", (honorbound: Mob, clickingon: Atom, params: Record<string, unknown>, cancel: { cancelled: boolean }) => {
      if (honorbound === this.owner && !this.attackHonor(honorbound as Human, clickingon, params)) cancel.cancelled = true;
    });
    return false;
  }

  override onLosing(owner: Human | null): boolean {
    clearMoodEvent(owner, "honorbound");
    for (const [event, fn] of this.listeners) world.events.off(event, fn);
    this.listeners.length = 0;
    return super.onLosing(owner);
  }

  /** attack_honor(): false cancels the click (COMSIG_MOB_CANCEL_CLICKON) */
  private attackHonor(honorbound: Human, clickingon: Atom, params: Record<string, unknown>): boolean {
    const weapon = honorbound.getActiveHeld();
    if (!(clickingon instanceof Living)) return true;
    if (weapon && weapon.itemFlags & NOBLUDGEON) return true;
    if (honorbound.intent !== Intent.Harm && (!weapon || !weapon.force) && params.button !== "right") return true;
    return this.isHonorable(honorbound, clickingon);
  }

  /** guilty(): the attacker (or the declared) is no longer innocent */
  makeGuilty(user: Living, declaration = false) {
    if (this.guilty.has(user)) return;
    const guiltyConscience = user.mind;
    // sec and medical are immune to becoming guilty through attack (we don't check holy because holy shouldn't be able to attack eachother anyways)
    if (guiltyConscience) {
      const job = guiltyConscience.assignedRole ?? "";
      if (SECURITY_POSITIONS.includes(job) || MEDICAL_POSITIONS.includes(job)) return;
    }
    if (declaration) this.owner?.toChat(`<span class='notice'>${e(user.name)} is now considered guilty by ${e(deity())} from your declaration.</span>`);
    else this.owner?.toChat(`<span class='notice'>${e(user.name)} is now considered guilty by ${e(deity())} for attacking you first.</span>`);
    user.toChat(`<span class='danger'>${e(deity())} no longer considers you innocent!</span>`);
    this.guilty.add(user);
  }

  /** is_honorable(): whether an attack on the target should be allowed */
  isHonorable(honorboundHuman: Human, targetCreature: Living): boolean {
    const isGuilty = this.guilty.has(targetCreature);
    // THE UNREADY (Applies over ANYTHING else!)
    // oh come on now
    if (honorboundHuman === targetCreature) return true;
    if (targetCreature.isSleeping() || targetCreature.unconsciousUntil > Date.now() || targetCreature.restrained()) {
      honorboundHuman.toChat("<span class='warning'>There is no honor in attacking the <b>unready</b>.</span>");
      return false;
    }
    // THE JUST (Applies over guilt except for med, so you best be careful!)
    if (targetCreature instanceof Human) {
      const job = targetCreature.mind?.assignedRole ?? "";
      const isHoly = !!targetCreature.mind && mindOf(targetCreature).holyRole !== HolyRole.None;
      if (SECURITY_POSITIONS.includes(job) || isHoly) {
        honorboundHuman.toChat("<span class='warning'>There is nothing righteous in attacking the <b>just</b>.</span>");
        return false;
      }
      if (MEDICAL_POSITIONS.includes(job)) {
        honorboundHuman.toChat("<span class='warning'>If you truly think this healer is not <b>innocent</b>, declare them guilty.</span>");
        return false;
      }
    }
    // THE INNOCENT
    if (!isGuilty) {
      honorboundHuman.toChat("<span class='warning'>There is nothing righteous in attacking the <b>innocent</b>.</span>");
      return false;
    }
    return true;
  }

  /**
   * punishment(): a spell cast or a magic gun fired. Holy magic, holy mimery and restoration are allowed, as the holy
   * writ says (this version's switch left them out, so its own Declare Evil angered the deity; tg fixed it soon after)
   */
  private punishment(user: Human, school: string) {
    if (ALLOWED_SCHOOLS.has(school)) return;
    if (FORBIDDEN_SCHOOLS.has(school)) {
      user.toChat(`<span class='userdanger'>${e(deity())} is enraged by your use of forbidden magic!</span>`);
      this.lightningbolt(user);
      addMoodEvent(this.owner, "honorbound", "banished");
      getDNA(user).removeMutation(HONORBOUND);
      if (user.mind) mindOf(user).holyRole = HolyRole.None;
      user.toChat("<span class='userdanger'>You have been excommunicated! You are no longer holy!</span>");
    } else {
      user.toChat(`<span class='userdanger'>${e(deity())} is angered by your use of ${e(school)} magic!</span>`);
      this.lightningbolt(user);
      // permanently lose your moodlet after this
      addMoodEvent(this.owner, "honorbound", "holy_smite");
    }
  }

  private lightningbolt(user: Living) {
    const lightningSource = user.getTurf()?.getStep(1)?.getStep(1) ?? user.getTurf();
    if (lightningSource) beam(lightningSource, user, `lightning${rand(1, 12)}`, undefined, 5);
    user.adjustFireLoss(LIGHTNING_BOLT_DAMAGE);
    user.getTurf()?.playSound("sound/magic/lightningbolt.ogg", 50, true);
    if (user instanceof Human) user.electrocutionAnimation(LIGHTNING_BOLT_ELECTROCUTION_ANIMATION_LENGTH);
  }
}
registerMutation(HonorboundMutation);

/** Declare Evil: if someone is so obviously an evil of this world you can spend a huge amount of favor to declare them guilty */
class DeclareEvil extends PointedSpell {
  override type = "/obj/effect/proc_holder/spell/pointed/declare_evil";
  override name = "Declare Evil";
  override desc = "If someone is so obviously an evil of this world you can spend a huge amount of favor to declare them guilty.";
  override school = "holy";
  override chargeMax = 0;
  override clothesReq = false;
  override range = 7;
  override cooldownMin = 0;
  override rangedMousepointer = "icons/vm/sects/effects/mouse_pointers/honorbound.dmi";
  override actionIcon = "icons/vm/sects/mob/actions/actions_spells";
  override actionIconState = "declaration";
  override activeMsg = "You prepare to declare a sinner...";
  override deactiveMsg = "You decide against a declaration.";

  override cast(targets: Atom[], user: Mob | null) {
    if (!(user instanceof Human)) return false;
    const honormut = honorboundOf(user);
    const honorsect = religiousSect.current;
    if (!honorsect || honorsect.favor < DECLARATION_FAVOR_COST) {
      user.toChat(`<span class='warning'>You need at least ${DECLARATION_FAVOR_COST} favor to declare someone evil!</span>`);
      return false;
    }
    if (!honormut) return false;
    if (!targets.length) {
      user.toChat("<span class='warning'>Nobody to declare evil here!</span>");
      return false;
    }
    if (targets.length > 1) {
      user.toChat("<span class='warning'>Too many people to declare! Pick ONE!</span>");
      return false;
    }
    const target = targets[0];
    const declarationMessage = `${target.name}! By the divine light of ${deity()}, You are an evil of this world that must be wrought low!`;
    if (!user.canSpeak()) {
      user.toChat("<span class='warning'>You can't get the declaration out!</span>");
      return false;
    }
    if (!this.canTargetBy(target, user, false) || !(target instanceof Living)) return false;
    honorsect.adjustFavor(-DECLARATION_FAVOR_COST, user);
    user.say(declarationMessage);
    honormut.makeGuilty(target, true);
    return true;
  }

  override canTargetBy(target: Atom, user: Mob, silent: boolean): boolean {
    if (!(target instanceof Living)) {
      if (!silent) user.toChat("<span class='warning'>You can only declare living beings evil!</span>");
      return false;
    }
    const victim = target;
    if (victim.stat === Stat.Dead) {
      if (!silent) user.toChat("<span class='warning'>Declaration on the dead? Really?</span>");
      return false;
    }
    const guiltyConscience = victim.mind;
    if (!victim.userkey || !guiltyConscience) {
      if (!silent) user.toChat("<span class='warning'>There is no evil a vacant mind can do.</span>");
      return false;
    }
    // also handles any kind of issues with self declarations
    if (mindOf(victim).holyRole !== HolyRole.None) {
      if (!silent) user.toChat(`<span class='warning'>Followers of ${e(deity())} cannot be evil!</span>`);
      return false;
    }
    if (SECURITY_POSITIONS.includes(guiltyConscience.assignedRole ?? "")) {
      if (!silent) user.toChat("<span class='warning'>Members of security are uncorruptable! You cannot declare one evil!</span>");
      return false;
    }
    return true;
  }
}
registerSpell("/obj/effect/proc_holder/spell/pointed/declare_evil", DeclareEvil);

// ---- the sect ----

/** Honorbound God */
export class HonorboundSect extends ReligionSect {
  readonly path = "/datum/religion_sect/honorbound";
  override name = "Honorbound God";
  override quote = "A good, honorable crusade against evil is required.";
  override desc =
    "Your deity requires fair fights from you. You may not attack the unready, the just, or the innocent. You earn favor by getting others to join the crusade, and you may spend favor to announce a battle, bypassing some conditions to attack.";
  override tguiIcon = "scroll";
  override altarIcon = SECT_ALTARS;
  override altarIconState = "convertaltar-white";
  override alignment = Alignment.Good;
  override invalidatingQualities = Trait.Geneless;
  override ritesList = [Deaconize, Forgive, SummonRules];
  /** people who have agreed to join the crusade, and can be deaconized */
  readonly possibleCrusaders = new Set<Human>();
  /** people who have been offered an invitation, they haven't finished the alert though. */
  readonly currentlyAsking = new Set<Human>();

  /** invite_crusader(): waits for a response on joining the sect; a yes lets the deaconize rite recruit them */
  async inviteCrusader(invited: Human) {
    this.currentlyAsking.add(invited);
    const ask = await prompts.alert(invited, `Join ${deity()}? You will be bound to a code of honor.`, "Invitation", ["Yes", "No"]);
    this.currentlyAsking.delete(invited);
    if (ask === "Yes") this.possibleCrusaders.add(invited);
  }

  override onConversion(newConvert: Living) {
    super.onConversion(newConvert);
    // As written, these two warnings go to no one
    if (!(newConvert instanceof Human)) return;
    if (isGeneless(newConvert)) return;
    getDNA(newConvert).addMutation(HONORBOUND, MUT_OTHER);
  }
}
registerSect(HonorboundSect);

/** Join Crusade: makes the person holy, but they now also have to follow the honorbound code */
class Deaconize extends ReligionRite {
  readonly path = "/datum/religion_rites/deaconize";
  override name = "Join Crusade";
  override desc =
    "Converts someone to your sect. They must be willing, so the first invocation will instead prompt them to join. They will become honorbound like you, and you will gain a massive favor boost!";
  override ritualLength = 300;
  override ritualInvocations = ["A good, honorable crusade against evil is required.", "We need the righteous ...", "... the unflinching ...", "... and the just.", "Sinners must be silenced ..."];
  override invokeMsg = "... And the code must be upheld!";
  /** the invited crusader */
  private newCrusader: Human | null = null;

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    const sect = religiousSect.current as HonorboundSect;
    const buckled = (religiousTool as Movable).buckledMobs as Living[] | undefined;
    if (!buckled) {
      user.toChat("<span class='warning'>This rite requires a religious device that individuals can be buckled to.</span>");
      return false;
    }
    if (!buckled.length) {
      user.toChat("<span class='warning'>Nothing is buckled to the altar!</span>");
      return false;
    }
    for (const possibleCrusader of buckled) {
      if (!(possibleCrusader instanceof Human)) continue;
      if (possibleCrusader.stat !== Stat.Conscious) {
        user.toChat(`<span class='warning'>${e(possibleCrusader.name)} needs to be alive and conscious to join the crusade!</span>`);
        return false;
      }
      if (isGeneless(possibleCrusader)) {
        user.toChat(`<span class='warning'>This species disgusts ${e(deity())}! They would never be allowed to join the crusade!</span>`);
        return false;
      }
      if (sect.currentlyAsking.has(possibleCrusader)) {
        user.toChat("<span class='warning'>Wait for them to decide on whether to join or not!</span>");
        return false;
      }
      if (!sect.possibleCrusaders.has(possibleCrusader)) {
        void sect.inviteCrusader(possibleCrusader);
        user.toChat("<span class='notice'>They have been given the option to consider joining the crusade against evil. Wait for them to decide and try again.</span>");
        return false;
      }
      this.newCrusader = possibleCrusader;
      return super.performRite(user, religiousTool);
    }
    return false;
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const joiningNow = this.newCrusader;
    this.newCrusader = null;
    // checks one last time if the right corpse is still buckled
    if (!joiningNow || !((religiousTool as Movable).buckledMobs ?? []).includes(joiningNow)) {
      user.toChat("<span class='warning'>The new member is no longer on the altar!</span>");
      return false;
    }
    if (joiningNow.stat !== Stat.Conscious) {
      user.toChat("<span class='warning'>The new member has to stay alive for the rite to work!</span>");
      return false;
    }
    if (!joiningNow.mind) {
      user.toChat("<span class='warning'>The new member has no mind!</span>");
      return false;
    }
    // what the fuck?!
    if (isCultist(joiningNow)) {
      user.toChat(`<span class='warning'>${e(deity())} has seen a true, dark evil in ${e(joiningNow.name)}'s heart, and they have been smitten!</span>`);
      religiousTool.getTurf()?.playSound("sound/effects/pray.ogg", 50, true);
      joiningNow.gib(true);
      return false;
    }
    honorboundOf(user)?.guilty.delete(joiningNow);
    religiousSect.current?.adjustFavor(200, user);
    user.toChat(`<span class='notice'>${e(deity())} has bound ${e(joiningNow.name)} to the code! They are now a holy role! (albeit the lowest level of such)</span>`);
    mindOf(joiningNow).holyRole = HolyRole.Deacon;
    religiousSect.current?.onConversion(joiningNow);
    religiousTool.getTurf()?.playSound("sound/effects/pray.ogg", 50, true);
    return true;
  }
}

/** Forgive: mostly useless funny rite for forgiving someone, making them innocent once again */
class Forgive extends ReligionRite {
  readonly path = "/datum/religion_rites/forgive";
  override name = "Forgive";
  override desc = "Forgives someone, making them no longer considered guilty. A kind gesture, all things considered!";
  override invokeMsg = "You are absolved of sin.";
  private who: Living | null = null;

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    if (!(user instanceof Human)) return false;
    const honormut = honorboundOf(user);
    if (!honormut) return false;
    if (!honormut.guilty.size) {
      user.toChat(`<span class='warning'>${e(deity())} is holding no grudges to forgive.</span>`);
      return false;
    }
    const guilty = [...honormut.guilty];
    const names = guilty.map((g) => g.name);
    const forgivenChoice = await prompts.choose(user, `Choose one of ${deity()}'s guilty to forgive.`, names);
    if (!forgivenChoice) return false;
    this.who = guilty[names.indexOf(forgivenChoice)] ?? null;
    return super.performRite(user, religiousTool);
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    // As written this returned when the user was still beside the altar, which they always are after the rite
    if (!inRange(user, religiousTool, 1)) return false;
    const honormut = honorboundOf(user);
    // edge case
    if (!honormut) return false;
    if (this.who) honormut.guilty.delete(this.who);
    this.who = null;
    religiousTool.getTurf()?.playSound("sound/effects/pray.ogg", 50, true);
    return true;
  }
}

/** Summon Honorbound Rules: enscribes a paper with the honorbound rules and regulations */
class SummonRules extends ReligionRite {
  readonly path = "/datum/religion_rites/summon_rules";
  override name = "Summon Honorbound Rules";
  override desc = "Enscribes a paper with the honorbound rules and regulations.";
  override invokeMsg = "Bring forth the holy writ!";
  /** paper to turn into holy writ */
  private writTarget: Paper | null = null;

  override async performRite(user: Living, religiousTool: Atom): Promise<boolean> {
    for (const couldWrit of religiousTool.getTurf()?.contents ?? []) {
      if (!(couldWrit instanceof Paper)) continue;
      if (couldWrit instanceof HolyWrit) continue;
      // blank paper pls
      if (couldWrit.info) continue;
      // PLEASE SIGN MY AUTOGRAPH
      this.writTarget = couldWrit;
      return super.performRite(user, religiousTool);
    }
    user.toChat(`<span class='warning'>You need to place blank paper on ${e(religiousTool.name)} to do this!</span>`);
    return false;
  }

  override invokeEffect(user: Living, religiousTool: Atom): boolean {
    super.invokeEffect(user, religiousTool);
    const autograph = this.writTarget;
    const toolTurf = religiousTool.getTurf();
    this.writTarget = null;
    // check if the same food is still there
    if (!autograph || autograph.destroyed || toolTurf !== autograph.loc) {
      user.toChat("<span class='warning'>Your target left the altar!</span>");
      return false;
    }
    autograph.visibleMessage(`<span class='notice'>words magically form on ${e(autograph.name)}!</span>`);
    toolTurf?.playSound("sound/effects/pray.ogg", 50, true);
    world.spawn("/obj/item/paper/holy_writ", toolTurf);
    autograph.qdel();
    return true;
  }
}

/** /obj/item/paper/holy_writ: the honorbound rules, outlined in gold */
export class HolyWrit extends Paper {
  override type = "/obj/item/paper/holy_writ";

  override initialize() {
    this.outline = "#fdff6c";
    // info set in here because we need GLOB.deity
    this.name = `${deity()}'s honorbound rules`;
    this.info = `${deity()}'s honorbound rules:
	<br>
	1.) Thou shalt not attack the unready!<br>
	Those who are not ready for battle should not be wrought low. The evil of this world must lose
	in a fair battle if you are to conquer them completely.
	<br>
	<br>
	2.) Thou shalt not attack the just!<br>
	Those who fight for justice and good must not be harmed. Security is uncorruptable and must
	be respected. Healers are mostly uncorruptable and if you are truly sure Medical has fallen
	to the scourge of evil, use a declaration of evil.
	<br>
	<br>
	3.) Thou shalt not attack the innocent!<br>
	There is no honor on a pre-emptive strike, unless they are truly evil vermin.
	Those who are guilty will either lay a hand on you first, or you may declare their evil.
	<br>
	<br>
	4.) Thou shalt not use profane magicks!<br>
	You are not a warlock, you are an honorable warrior. There is nothing more corruptive than
	the vile magicks used by witches, warlocks, and necromancers. There are exceptions to this rule.<br>
	You may use holy magic, and, if you recruit one, the mime may use holy mimery. Restoration has also
	been allowed as it is a school focused on the light and mending of this world.
	`;
    super.initialize();
  }

  /** show_written_words = FALSE: it stays a scroll */
  override updateIconState() {}
}
registerType("/obj/item/paper/holy_writ", HolyWrit);
