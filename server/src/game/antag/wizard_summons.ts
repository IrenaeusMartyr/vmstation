// The things a wizard can summon from the spellbook's Assistance section. Ported from
// modules/antagonists/_common/antag_spawner.dm (the contract of apprenticeship and the bottles of blood and
// tickles), the apprentice in wizard.dm, modules/antagonists/slaughter/*.dm, and blood crawling from
// modules/mob/living/bloodcrawl.dm and modules/spells/spell_types/bloodcrawl.dm.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { Obj } from "../../engine/obj";
import { Spell, registerSpell, createSpell, addSpell, spellsOf, mindAddSpell, mindRemoveSpell } from "../spells/spell";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { Observer } from "../mobs/observer";
import { landmarks } from "../jobs";
import { applyPrefsToHuman } from "../preferences";
import { pollGhosts, pollGhostCandidates } from "../ghost_poll";
import { SpecialRole } from "./roles";
import { isStationLevel } from "../levels";
import { resolvedVars } from "../../engine/typetree";
import type { Player } from "../../net/player";
import { AssassinateObjective, CustomObjective } from "./objective";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { registerUI } from "../ui";
import { findSafeTurf } from "../effects/teleport";
import { getOrgan, Organ } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { AntagDatum, registerAntag } from "./antag";
import { Apprentice, Wizard, APPRENTICE_DESTRUCTION, APPRENTICE_BLUESPACE, APPRENTICE_HEALING, APPRENTICE_ROBELESS } from "./wizard";
import { log, LogCategory } from "../../log";
import { registerEvent } from "../events/events";
import { messageAdmins } from "../announce";
import { pick, pickNTake } from "../util";
import { mindOf, type Mind } from "../mind";

const e = escapeHtml;
const testing = () => process.env.VMSTATION_ENV === "testing";

// ---- the apprentice ----
/** The contract's choices: each school of magic */
export const APPRENTICE_SCHOOLS: Record<string, { name: string; desc: string }> = {
  [APPRENTICE_DESTRUCTION]: { name: "Destruction", desc: "Your apprentice is skilled in offensive magic. They know Magic Missile and Fireball." },
  [APPRENTICE_BLUESPACE]: { name: "Bluespace Manipulation", desc: "Your apprentice is able to defy physics, melting through solid objects and travelling great distances in the blink of an eye. They know Teleport and Ethereal Jaunt." },
  [APPRENTICE_HEALING]: { name: "Healing", desc: "Your apprentice is training to cast spells that will aid your survival. They know Forcewall and Charge and come with a Staff of Healing." },
  [APPRENTICE_ROBELESS]: { name: "Robeless", desc: "Your apprentice is training to cast spells without their robes. They know Knock and Mindswap." },
};
export class ApprenticeContract extends Item {
  override type = "/obj/item/antag_spawner/contract";
  used = false;
  polling = false;
  override attackSelf(user: Mob) {
    if (this.used) return user.toChat("<b>You have already summoned your apprentice.</b>");
    user.client?.openWindow({ id: "picker:contract", kind: "picker", title: "Contract of Apprenticeship", width: 420, height: 360, data: { ui: "wizsummons", action: "contract", arg: "school", extra: { c: this.id }, prompt: "Using this contract, you may summon an apprentice to aid you on your mission. If you are unable to establish contact with your apprentice, you can feed the contract back to the spellbook to refund your points. Which school of magic is your apprentice studying?", options: Object.entries(APPRENTICE_SCHOOLS).map(([id, s]) => ({ id, name: `${s.name}: ${s.desc}` })) } });
  }
  async summon(user: Human, school: string) {
    if (!APPRENTICE_SCHOOLS[school] || this.polling) return;
    if (this.used) return user.toChat("You already used this contract!");
    this.polling = true;
    const candidates = await pollGhosts(`Do you want to play as a wizard's ${APPRENTICE_SCHOOLS[school].name.toLowerCase()} apprentice?`, 15);
    this.polling = false;
    if (this.destroyed) return;
    if (this.used) return user.toChat("You already used this contract!");
    const p = candidates.length ? pick(candidates) : null;
    if (!p) return user.toChat("Unable to reach your apprentice! You can either attack the spellbook with the contract to refund your points, or wait and try again later.");
    this.used = true;
    const t = this.getTurf()!;
    world.spawn("/obj/effect/particle_effect/smoke", t);
    const m = world.spawn<Human>("/mob/living/carbon/human", t);
    applyPrefsToHuman(m, p);
    p.setMob(m);
    const appMind = mindOf(m);
    const app = new Apprentice(user, school);
    const masterWizard = user.mind?.hasAntagDatum(Wizard);
    if (masterWizard) {
      if (!masterWizard.wizTeam) masterWizard.createWizTeam();
      app.wizTeam = masterWizard.wizTeam;
      masterWizard.wizTeam!.addMember(appMind);
    }
    appMind.addAntagDatum(app);
    m.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 100 });
    log(LogCategory.Game, `${user.ckey} summoned ${m.ckey} as a ${school} apprentice`);
  }
}
// ---- bloodcrawl.dm: blood crawling ----

export const BLOODCRAWL = 1;
export const BLOODCRAWL_EAT = 2;
const BLOODCRAWL_SPELL = "/obj/effect/proc_holder/spell/bloodcrawl";

/** can_bloodcrawl_in(): any blood, alien blood or blood trail. Oil doesn't count */
export function canBloodcrawlIn(a: Atom) {
  return (a.isType("/obj/effect/decal/cleanable/blood") || a.isType("/obj/effect/decal/cleanable/xenoblood") || a.isType("/obj/effect/decal/cleanable/trail_holder")) && !a.destroyed;
}

/** /obj/effect/dummy/phased_mob/slaughter: the holder a crawler moves around in, inside the blood */
export class SlaughterPhase extends Obj {
  override type = "/obj/effect/dummy/phased_mob/slaughter";
  override anchored = true;
  override density = false;
  canmove = true;
  override initialize() {
    super.initialize();
    this.name = "water";
    this.icon = "icons/effects/effects";
    this.iconState = "nothing";
    this.invisibility = 60;
  }
  relaymove(_user: Mob, direction: number) {
    const T = this.getTurf()?.getStep(direction);
    if (T) this.forceMove(T);
    return 0;
  }
  override exAct() {}
  /** bullet_act(): BULLET_ACT_FORCE_PIERCE */
  override bulletAct() {
    return false;
  }
}

/** The holder each crawler is in */
const holders = new WeakMap<Living, SlaughterPhase>();
export const isBloodcrawling = (m: Mob) => m instanceof Living && holders.has(m);

/** /obj/effect/proc_holder/spell/bloodcrawl: sink into a nearby pool of blood, or rise out of one */
export class BloodcrawlSpell extends Spell {
  override type = BLOODCRAWL_SPELL;
  override name = "Blood Crawl";
  override desc = "Use pools of blood to phase out of existence.";
  override chargeMax = 0;
  override clothesReq = false;
  // It has to be castable while phased
  override phaseAllowed = true;
  override selectionType: Spell["selectionType"] = "range";
  override range = 1;
  override cooldownMin = 0;
  override overlay = 0;
  override actionIcon = "icons/mob/actions/actions_minor_antag";
  override actionIconState = "bloodcrawl";
  override actionBackgroundIconState = "bg_demon";
  phased = false;
  override chooseTargets(user: Mob) {
    const T = user.getTurf();
    if (T) {
      for (const turf of world.turfsInRange(T, this.range)) {
        for (const target of turf.contents) {
          if (target.isType("/obj/effect/decal/cleanable") && canBloodcrawlIn(target)) return void this.performCrawl(target, user);
        }
      }
    }
    this.revertCast(user);
    user.toChat("<span class='warning'>There must be a nearby source of blood!</span>");
  }
  async performCrawl(target: Atom, user: Mob) {
    if (user instanceof Living) {
      if (this.phased) {
        if (await phasein(user, target)) this.phased = false;
      } else if (phaseout(user, target)) this.phased = true;
      this.startRecharge();
      return;
    }
    this.revertCast(user);
    user.toChat("<span class='warning'>You are unable to blood crawl!</span>");
  }
}
registerSpell(BLOODCRAWL_SPELL, BloodcrawlSpell as unknown as new () => Spell);

/** phaseout(): carbons can't take held items in with them */
export function phaseout(L: Living, B: Atom) {
  if (L instanceof Human) {
    if (L.held.some((I) => I)) {
      // Only an option for carbons: refuse while holding things
      L.toChat("<span class='warning'>You may not hold items while blood crawling!</span>");
      return false;
    }
    for (const side of ["left", "right"]) {
      const hand = world.spawn<Item>("/obj/item/bloodcrawl", L);
      hand.iconState = `bloodhand_${side}`;
      hand.itemFlags |= NODROP;
      L.putInHands(hand, false);
    }
    L.updateIcon();
  }
  L.notransform = true;
  void (async () => {
    await bloodpoolSink(L, B);
    L.notransform = false;
  })();
  return true;
}

/** bloodpool_sink(): into the holder, dragging whoever's being pulled along if this crawler eats */
async function bloodpoolSink(L: Living, _B: Atom) {
  const mobloc = L.getTurf();
  L.visibleMessage(`<span class='warning'>${e(L.name)} sinks into the pool of blood!</span>`);
  L.playSound("sound/magic/enter_blood.ogg", 50, true, -1);
  const holder = world.spawn<SlaughterPhase>("/obj/effect/dummy/phased_mob/slaughter", mobloc);
  (L as Living & { extinguish?(): void }).extinguish?.();
  // forceMove() stops the pull, so remember who it was
  const pullee = L.pulling;
  holders.set(L, holder);
  L.forceMove(holder);
  if (!pullee || L.bloodcrawl !== BLOODCRAWL_EAT) return;
  if (!(pullee instanceof Living)) return;
  const victim = pullee;
  let kidnapped = false;
  if (victim.stat === Stat.Conscious) L.visibleMessage(`<span class='warning'>${e(victim.name)} kicks free of the blood pool just before entering it!</span>`, undefined, "<span class='notice'>You hear splashing and struggling.</span>");
  else if ((victim as Living & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/consumable/ethanol/demonsblood")) {
    L.visibleMessage(`<span class='warning'>Something prevents ${e(victim.name)} from entering the pool!</span>`, `<span class='warning'>A strange force is blocking ${e(victim.name)} from entering!</span>`, "<span class='notice'>You hear a splash and a thud.</span>");
  } else {
    victim.forceMove(L);
    victim.emote?.("scream");
    L.visibleMessage(`<span class='warning'><b>${e(L.name)} drags ${e(victim.name)} into the pool of blood!</b></span>`, undefined, "<span class='notice'>You hear a splash.</span>");
    kidnapped = true;
  }
  if (kidnapped && !(await bloodcrawlConsume(L, victim))) L.toChat("<span class='danger'>You happily devour... nothing? Your meal vanished at some point!</span>");
}

/** bloodcrawl_consume(): three bites, then a full heal; devil's kiss burns */
async function bloodcrawlConsume(L: Living, victim: Living) {
  L.toChat(`<span class='danger'>You begin to feast on ${e(victim.name)}. You can not move while you are doing this.</span>`);
  const sound = L instanceof SlaughterDemon ? L.feastSound : "sound/magic/demon_consume.ogg";
  for (let i = 1; i <= 3; i++) {
    L.getTurf()?.playSound(sound, 50, true);
    await new Promise((r) => setTimeout(r, testing() ? 1 : 3000));
  }
  if (victim.destroyed) return false;
  if ((victim as Living & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/consumable/ethanol/devilskiss")) {
    L.toChat("<span class='warning'><b>AAH! THEIR FLESH! IT BURNS!</b></span>");
    L.adjustBruteLoss(25);
    let foundBloodpool = false;
    const VT = victim.getTurf();
    if (VT) for (const turf of world.turfsInRange(VT, 1)) for (const target of turf.contents) {
      if (!target.isType("/obj/effect/decal/cleanable") || !canBloodcrawlIn(target)) continue;
      victim.forceMove(target.getTurf());
      victim.visibleMessage(`<span class='warning'>${e(target.name)} violently expels ${e(victim.name)}!</span>`);
      exitBloodEffect(victim, target);
      foundBloodpool = true;
    }
    if (!foundBloodpool) {
      // Ejected anyway, thanks to some split-second cleaning
      victim.forceMove(victim.getTurf());
      victim.visibleMessage(`<span class='warning'>${e(victim.name)} appears from nowhere, covered in blood!</span>`);
      exitBloodEffect(victim);
    }
    return true;
  }
  L.toChat(`<span class='danger'>You devour ${e(victim.name)}. Your health is fully restored.</span>`);
  L.revive(true);
  // No defib possible after laughter
  victim.adjustBruteLoss(1000);
  victim.death();
  log(LogCategory.Attack, `${L.ckey ?? L.name} devoured ${victim.ckey ?? "npc"}/${victim.name} through blood crawl`);
  bloodcrawlSwallow(L, victim);
  return true;
}

/** bloodcrawl_swallow(): gone, unless a laughter demon keeps them */
function bloodcrawlSwallow(L: Living, victim: Living) {
  if (L instanceof LaughterDemon) return L.bloodcrawlSwallow(victim);
  victim.qdel();
}

/** exit_blood_effect(): tinted the colour of the pool for a few seconds */
export function exitBloodEffect(L: Living, B?: Atom | null) {
  L.playSound("sound/magic/exit_blood.ogg", 50, true, -1);
  const newcolor = B?.isType("/obj/effect/decal/cleanable/xenoblood") ? "#2bba00" : "#950a0a";
  L.color = newcolor;
  L.addTimer(() => {
    if (L.color === newcolor) L.color = null;
  }, 60);
}

/** phasein(): out of a pool after a moment of bubbling */
export async function phasein(L: Living, B: Atom) {
  if (L.notransform) {
    L.toChat("<span class='warning'>Finish eating first!</span>");
    return false;
  }
  B.visibleMessage(`<span class='warning'>${e(B.name)} starts to bubble...</span>`);
  if (!(await L.doAfter(20, B, { ignoreMove: true })) || B.destroyed) return false;
  L.forceMove(B.loc);
  L.visibleMessage(`<span class='warning'><B>${e(L.name)} rises out of the pool of blood!</B></span>`);
  exitBloodEffect(L, B);
  if (L instanceof Human) for (const BC of [...L.held]) if (BC?.isType("/obj/item/bloodcrawl")) {
    BC.itemFlags &= ~NODROP;
    L.unequip(BC, true);
    BC.qdel();
  }
  holders.get(L)?.qdel();
  holders.delete(L);
  if (L instanceof SlaughterDemon) L.phasedIn();
  return true;
}

// ---- the demons ----
export class SlaughterDemon extends HostileAnimal {
  override type = "/mob/living/simple_animal/slaughter";
  feastSound = "sound/magic/demon_consume.ogg";
  playstyle = "<span class='big bold'>You are a slaughter demon,</span><b> a terrible creature from another realm. You have a single desire: To kill. You may use the \"Blood Crawl\" ability near blood pools to travel through them, appearing and disappearing from the station at will. Pulling a dead or unconscious mob while you enter a pool will pull them in with you, allowing you to feast and regain your health. You move quickly upon leaving a pool of blood, but the material world will soon sap your strength and leave you sluggish.</b>";
  speedUntil = 0;
  override initialize() {
    super.initialize();
    this.faction = ["slaughter"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.delOnDeath = 1;
    this.bloodcrawl = BLOODCRAWL_EAT;
    addSpell(this, createSpell<BloodcrawlSpell>(BLOODCRAWL_SPELL));
    if (this.loc instanceof SlaughterPhase) this.enteredHolder(this.loc);
  }
  /** Player demons only; an unclaimed one sits in the blood */
  override aiTick() {
    if (this.ckey) return;
    super.aiTick();
  }
  /** Initialize() inside a holder: already phased out */
  enteredHolder(holder: SlaughterPhase) {
    holders.set(this, holder);
    const S = spellsOf(this).mob.find((sp) => sp instanceof BloodcrawlSpell) as BloodcrawlSpell | undefined;
    if (S) S.phased = true;
  }
  /** phasein(): faster for six seconds after leaving the pool */
  phasedIn() {
    this.speedUntil = Date.now() + 6000;
  }
  override movementDelay() {
    return super.movementDelay() - (Date.now() < this.speedUntil ? 1 : 0);
  }
  override death(gibbed = false) {
    const t = this.getTurf();
    if (t) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} screams in anger as it collapses into a puddle of viscera!</span>`);
      this.playSound("sound/magic/demon_dies.ogg", 50, true);
      this.dropLoot(t);
    }
    super.death(gibbed);
  }
  dropLoot(t: Turf) {
    for (const p of ["/obj/effect/decal/cleanable/blood", "/obj/effect/decal/cleanable/blood/innards", "/obj/item/organ/heart/demon"]) world.spawn(p, t);
  }

}
export class LaughterDemon extends SlaughterDemon {
  override type = "/mob/living/simple_animal/slaughter/laughter";
  override feastSound = "sound/spookoween/scary_horn2.ogg";
  override playstyle = "<span class='big bold'>You are a laughter demon,</span><b> a wonderful creature from another realm. You have a single desire: <span class='clown'>To hug and tickle.</span><br>You may use the \"Blood Crawl\" ability near blood pools to travel through them, appearing and disappearing from the station at will. Pulling a dead or unconscious mob while you enter a pool will pull them in with you, allowing you to hug them and regain your health.<br>You move quickly upon leaving a pool of blood, but the material world will soon sap your strength and leave you sluggish.<br>What makes you a little sad is that people seem to die when you tickle them; but don't worry! When you die, everyone you hugged will be released and fully healed, because in the end it's just a jape, sibling!</b>";
  /** Everyone it hugged, kept safe until it dies */
  consumed: Living[] = [];
  override death(gibbed = false) {
    this.visibleMessage(`<span class='danger'>${e(this.name)} fades out, as all of its friends are released from its prison of hugs.</span>`);
    this.releaseFriends();
    super.death(gibbed);
  }
  override dropLoot(t: Turf) {
    world.spawn("/mob/living/simple_animal/pet/cat/kitten", t, { name: "Laughter" });
  }
  override exAct(severity: number) {
    if (severity === 1) this.death();
    else this.adjustBruteLoss(severity === 2 ? 60 : 30);
  }
  /** bloodcrawl_swallow(): the corpse is kept, so it can be rescued */
  bloodcrawlSwallow(victim: Living) {
    if (this.consumed) {
      this.consumed.push(victim);
      return;
    }
    // Be safe and eject the corpse
    victim.forceMove(victim.getTurf());
    exitBloodEffect(victim);
    victim.visibleMessage(`${e(victim.name)} falls out of the air, covered in blood, looking highly confused. And dead.`);
  }
  releaseFriends() {
    for (const m of this.consumed.splice(0)) {
      if (m.destroyed) continue;
      const t = findSafeTurf() ?? this.getTurf();
      if (!t) continue;
      m.forceMove(t);
      if (m.revive(true)) {
        // grab_ghost(): back into the body they were hugged out of
        const ghost = [...world.players].find((pl) => pl.mob instanceof Observer && (pl.mob as Observer).body === m);
        if (ghost) {
          const g = ghost.mob;
          ghost.setMob(m);
          g?.qdel();
        }
        t.playSound(this.feastSound, 50, true, -1);
        m.toChat(`<span class='clown'>You leave ${e(this.name)}'s warm embrace, and feel ready to take on the world.</span>`);
      }
    }
  }
}

/** Bottles of blood and tickles: break one to call a demon */
export class DemonBottle extends Item {
  override type = "/obj/item/antag_spawner/slaughter_demon";
  demonType = "/mob/living/simple_animal/slaughter";
  demonName = "slaughter demon";
  shatterMsg = "<span class='notice'>You shatter the bottle, no turning back now!</span>";
  veilMsg = "<span class='warning'>You sense a dark presence lurking just beyond the veil...</span>";
  antagType: new () => SlaughterAntag = SlaughterAntag;
  used = false;
  override async attackSelf(user: Mob) {
    if (!isStationLevel(user.z)) return user.toChat("<span class='warning'>You should probably wait until you reach the station.</span>");
    if (this.used) return;
    const candidates = await pollGhostCandidates(`Do you want to play as a ${resolvedVars(this.demonType).name ?? this.demonName}?`, SpecialRole.Alien, SpecialRole.Alien, 5);
    if (!candidates.length) return user.toChat("<span class='warning'>You can't seem to work up the nerve to shatter the bottle! Perhaps you should try again later.</span>");
    if (this.used || this.destroyed) return;
    this.used = true;
    const C = pick(candidates);
    this.spawnAntag(C, this.getTurf()!);
    user.toChat(this.shatterMsg);
    user.toChat(this.veilMsg);
    user.getTurf()?.playSound("sound/effects/glassbr1.ogg", 100, true);
    log(LogCategory.Game, `${user.ckey} summoned a ${this.demonName} (${C.ckey})`);
    this.qdel();
  }
  /** spawn_antag(): the demon, phased out, with its role. The summoner isn't made its target */
  spawnAntag(C: Player, T: Turf) {
    const S = this.spawnDemon(T, null);
    C.setMob(S);
    const mind = mindOf(S);
    mind.assignedRole = S.name;
    mind.specialRole = S.name;
    mind.addAntagDatum(new this.antagType());
    S.toChat(S.playstyle);
    S.toChat("<B>You are currently not currently in the same plane of existence as the station. Ctrl+Click a blood pool to manifest.</B>");
    return S;
  }
  /** The demon arrives already phased out, in a holder, waiting for blood */
  spawnDemon(t: Turf, _summoner: Mob | null): SlaughterDemon {
    const holder = world.spawn<SlaughterPhase>("/obj/effect/dummy/phased_mob/slaughter", t);
    const d = world.spawn<SlaughterDemon>(this.demonType, holder);
    d.enteredHolder(holder);
    return d;
  }
}
export class TickleBottle extends DemonBottle {
  override type = "/obj/item/antag_spawner/slaughter_demon/laughter";
  override demonType = "/mob/living/simple_animal/slaughter/laughter";
  override demonName = "laughter demon";
  override veilMsg = "<span class='warning'>You sense an adorable presence lurking just beyond the veil...</span>";
  override antagType: new () => SlaughterAntag = LaughterAntag;
}

/** /datum/antagonist/slaughter */
export class SlaughterAntag extends AntagDatum {
  override type = "/datum/antagonist/slaughter";
  override name = "Slaughter demon";
  override showNameInCheckAntagonists = true;
  objectiveVerb = "Kill";
  summoner: Mind | null = null;
  override onGain() {
    this.forgeObjectives();
    super.onGain();
  }
  override greet() {
    this.owner?.announceObjectives();
  }
  /** forge_objectives() */
  private forgeObjectives() {
    if (this.summoner) {
      const newObjective = new AssassinateObjective(this.owner);
      newObjective.target = this.summoner;
      newObjective.explanationText = `${this.objectiveVerb} ${this.summoner.name}, the one who summoned you.`;
      this.objectives.push(newObjective);
    }
    this.objectives.push(new CustomObjective(this.owner, `${this.objectiveVerb} everyone${this.summoner ? " else while you're at it" : ""}.`));
  }
}
/** /datum/antagonist/slaughter/laughter */
export class LaughterAntag extends SlaughterAntag {
  override type = "/datum/antagonist/slaughter/laughter";
  override name = "Laughter demon";
  override objectiveVerb = "Hug and Tickle";
}

/** The demon heart: eat it and gain the power to blood crawl */
export class DemonHeart extends Heart {
  override type = "/obj/item/organ/heart/demon";
  override attack(target: Mob, user: Mob) {
    if (target !== user || !(user instanceof Human)) return super.attack(target, user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} raises ${e(this.name)} to their mouth and tears into it with their teeth!</span>`, `<span class='danger'>An unnatural hunger consumes you. You raise ${e(this.name)} your mouth and devour it!</span>`);
    user.playSound("sound/magic/demon_consume.ogg", 50, true);
    if (spellsOf(user).mind.some((S) => S.type === BLOODCRAWL_SPELL)) {
      user.toChat("<span class='warning'>...and you don't feel any different.</span>");
      user.unequip(this, true);
      return this.qdel();
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s eyes flare a deep crimson!</span>`, "<span class='userdanger'>You feel a strange power seep into your body... you have absorbed the demon's blood-travelling powers!</span>");
    user.unequip(this, true);
    // Consuming the heart literally replaces yours with it
    getOrgan(user, "heart")?.qdel();
    this.forceMove(user);
    mindAddSpell(user, createSpell(BLOODCRAWL_SPELL));
  }
}
// Remove(): losing the demon heart takes the power with it
world.events.on("organRemoved", (h: Human, o: Organ) => {
  if (o instanceof DemonHeart) mindRemoveSpell(h, BLOODCRAWL_SPELL);
});

registerUI("wizsummons", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Human) || u.incapacitated()) return;
  if (action === "contract") {
    const c = world.get(Number(params.c));
    if (c instanceof ApprenticeContract && (u.holds(c) || u.adjacent(c))) await c.summon(u, String(params.school));
  }
});

/** The Spawn Slaughter Demon event (slaughterevent.dm): very rare, and never early */
class SlaughterEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/slaughter";
  override minimumRequired = 1;
  override roleName = "slaughter demon";

  protected override async spawnRole(): Promise<SpawnStatus> {
    const candidates = await this.getCandidates(SpecialRole.Alien, SpecialRole.Alien);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selected = pickNTake(candidates)!;
    const spawnLocs = landmarks("/obj/effect/landmark/carpspawn").flatMap((L) => (L.loc?.isTurf() ? [L.loc as Turf] : []));
    if (!spawnLocs.length) {
      messageAdmins("No valid spawn locations found, aborting...");
      return SpawnStatus.MapError;
    }
    const holder = world.spawn<SlaughterPhase>("/obj/effect/dummy/phased_mob/slaughter", pick(spawnLocs));
    const S = world.spawn<SlaughterDemon>("/mob/living/simple_animal/slaughter", holder);
    S.enteredHolder(holder);
    selected.setMob(S);
    const mind = mindOf(S);
    mind.active = true;
    mind.assignedRole = "Slaughter Demon";
    mind.specialRole = "Slaughter Demon";
    mind.addAntagDatum(new SlaughterAntag());
    S.toChat(S.playstyle);
    S.toChat("<B>You are currently not currently in the same plane of existence as the station. Blood Crawl near a blood pool to manifest.</B>");
    S.client?.sendSound({ file: "sound/magic/demon_dies", volume: 100 });
    messageAdmins(`${escapeHtml(S.ckey ?? "?")} has been made into a slaughter demon by an event.`);
    log(LogCategory.Game, `${S.ckey} was spawned as a slaughter demon by an event.`);
    this.spawnedMobs.push(S);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "slaughter", name: "Spawn Slaughter Demon", path: "/datum/round_event_control/slaughter", fallbackWeight: 1, maxOccurrences: 1, earliest: 60, minPlayers: 20, event: SlaughterEvent });

registerType("/obj/item/antag_spawner/contract", ApprenticeContract);
registerType("/obj/item/antag_spawner/slaughter_demon", DemonBottle);
registerType("/obj/item/antag_spawner/slaughter_demon/laughter", TickleBottle);
registerType("/mob/living/simple_animal/slaughter", SlaughterDemon);
registerType("/mob/living/simple_animal/slaughter/laughter", LaughterDemon);
registerType("/obj/item/organ/heart/demon", DemonHeart);
registerAntag(SlaughterAntag, LaughterAntag);
