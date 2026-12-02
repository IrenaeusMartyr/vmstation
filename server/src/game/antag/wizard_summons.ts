// The things a wizard can summon from the spellbook's Assistance section. Ported from
// modules/antagonists/_common/antag_spawner.dm (the contract of apprenticeship and the bottles of blood and
// tickles), the apprentice in wizard.dm, modules/antagonists/slaughter/*.dm, and blood crawling from
// modules/mob/living/bloodcrawl.dm and modules/spells/spell_types/bloodcrawl.dm.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { HostileAnimal } from "../mobs/simple";
import { Observer } from "../mobs/observer";
import { equipOutfit } from "../jobs";
import { applyPrefsToHuman } from "../preferences";
import { pollGhosts } from "../ghost_poll";
import { registerUI } from "../ui";
import { findSafeTurf } from "../combat/magic";
import { getOrgan, Organ } from "../medical/organs";
import { Heart } from "../medical/internal_organs/heart";
import { AntagDatum, Objective } from "./antag";
import { Wizard, grantSpell } from "./wizard";
import { log, LogCategory } from "../../log";
import { registerEvent } from "../events/events";
import { messageAdmins } from "../announce";
import { pick } from "../util";

const e = escapeHtml;
const testing = () => process.env.VMSTATION_ENV === "testing";

// ---- the apprentice ----
export const APPRENTICE_SCHOOLS: Record<string, { name: string; desc: string; spells: string[]; robeless?: boolean; learned: string; extra?: string }> = {
  destruction: { name: "Destruction", desc: "Your apprentice is skilled in offensive magic. They know Magic Missile and Fireball.", spells: ["missile", "fireball"], learned: "you have learned powerful, destructive spells. You are able to cast magic missile and fireball." },
  bluespace: { name: "Bluespace Manipulation", desc: "Your apprentice is able to defy physics, melting through solid objects and travelling great distances in the blink of an eye. They know Teleport and Ethereal Jaunt.", spells: ["teleport", "jaunt"], learned: "you have learned reality-bending mobility spells. You are able to cast teleport and ethereal jaunt." },
  healing: { name: "Healing", desc: "Your apprentice is training to cast spells that will aid your survival. They know Forcewall and Charge and come with a Staff of Healing.", spells: ["charge", "forcewall"], learned: "you have learned life-saving survival spells. You are able to cast charge and forcewall.", extra: "/obj/item/gun/magic/staff/healing" },
  robeless: { name: "Robeless", desc: "Your apprentice is training to cast spells without their robes. They know Knock and Mindswap.", spells: ["knock", "mindswap"], robeless: true, learned: "you have learned stealthy, robeless spells. You are able to cast knock and mindswap." },
};
export class ProtectMasterObjective extends Objective {
  explanation: string;
  constructor(owner: AntagDatum, readonly master: Human) {
    super(owner);
    this.explanation = `Protect ${master.realName}, the wizard.`;
  }
  check() {
    return !this.master.destroyed && this.master.stat !== Stat.Dead;
  }
}
export class Apprentice extends AntagDatum {
  override id = "apprentice";
  override name = "Wizard Apprentice";
  override roleColor = "#7b2cbf";
  constructor(body: Human, readonly master: Human, readonly school: string) {
    super(body);
  }
  override onGain() {
    super.onGain();
    this.objectives.push(new ProtectMasterObjective(this, this.master));
    this.equip();
  }
  equip() {
    const h = this.body!;
    equipOutfit(h, "/datum/outfit/wizard/apprentice");
    const s = APPRENTICE_SCHOOLS[this.school] ?? APPRENTICE_SCHOOLS.destruction;
    for (const id of s.spells) grantSpell(h, id, !!s.robeless);
    if (s.extra) h.putInHands(world.spawn<Item>(s.extra, h.getTurf()));
  }
  override greet() {
    this.body?.toChat(`<b>You are ${e(this.master.realName)}'s apprentice! You are bound by magic contract to follow their orders and help them in accomplishing their goals.</b>`);
    super.greet();
    const s = APPRENTICE_SCHOOLS[this.school] ?? APPRENTICE_SCHOOLS.destruction;
    this.body?.toChat(`<b>Your service has not gone unrewarded, however. Studying under ${e(this.master.realName)}, ${s.learned}</b>`);
  }
}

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
    const old = p.mob;
    p.setMob(m);
    if (old && old !== m && old.isType("/mob/dead")) old.qdel();
    const app = new Apprentice(m, user, school);
    app.onGain();
    app.greet();
    m.client?.sendSound({ file: "sound/effects/magic.ogg", volume: 100 });
    log(LogCategory.Game, `${user.ckey} summoned ${m.ckey} as a ${school} apprentice`);
  }
}
// Feeding an unused contract back to the spellbook refunds it
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof ApprenticeContract) || !target.isType("/obj/item/spellbook") || !(user instanceof Human)) return;
  out.handled = true;
  const w = user.antags.get("wizard") as Wizard | undefined;
  if (!w) return;
  if (item.used) return user.toChat("<span class='warning'>The contract has been used, you can't get your points back now!</span>");
  user.toChat(`<span class='notice'>You feed the contract back into the spellbook, refunding your points.</span>`);
  w.points += 2;
  w.itemCounts.set("contract", Math.max(0, (w.itemCounts.get("contract") ?? 1) - 1));
  item.qdel();
});

// ---- blood crawling ----
/** can_bloodcrawl_in(): any blood, alien blood or blood trail. Oil doesn't count */
export function canBloodcrawlIn(a: Atom) {
  return (a.isType("/obj/effect/decal/cleanable/blood") || a.isType("/obj/effect/decal/cleanable/xenoblood") || a.isType("/obj/effect/decal/cleanable/trail_holder")) && !a.destroyed;
}
export function nearbyBlood(m: Mob): Atom | null {
  const t = m.getTurf();
  if (!t) return null;
  for (const n of world.turfsInRange(t, 1)) for (const c of n.contents) if (canBloodcrawlIn(c)) return c;
  return null;
}
const crawling = new WeakSet<Living>();
const feasting = new WeakSet<Living>();
export const isBloodcrawling = (m: Mob) => m instanceof Living && crawling.has(m);

/** The Blood Crawl action: sink into a pool, or rise out of one */
export async function bloodCrawl(m: Living) {
  const pool = nearbyBlood(m);
  if (!pool) return m.toChat("<span class='warning'>There must be a nearby source of blood!</span>");
  if (crawling.has(m)) return phaseIn(m, pool);
  return phaseOut(m, pool);
}
function phaseOut(m: Living, pool: Atom) {
  if (m instanceof Human) {
    if (m.held.some((h) => h)) return m.toChat("<span class='warning'>You may not hold items while blood crawling!</span>");
    for (const side of ["left", "right"]) {
      const hand = world.spawn<Item>("/obj/item/bloodcrawl", m.getTurf());
      hand.iconState = `bloodhand_${side}`;
      hand.itemFlags |= NODROP;
      m.putInHands(hand, false);
    }
  }
  const pullee = m.pulling;
  m.visibleMessage(`<span class='warning'>${e(m.name)} sinks into the pool of blood!</span>`);
  m.playSound("sound/magic/enter_blood.ogg", 50, true, -1);
  (m as Living & { extinguish?(): void }).extinguish?.();
  m.stopPulling();
  crawling.add(m);
  m.invisibility = 60;
  m.density = false;
  m.traits.add(Trait.Jaunting);
  // Pulling someone in: a meal, if they're down
  if (!(pullee instanceof Living) || !(m instanceof SlaughterDemon || (m as Living & { bloodcrawlEats?: boolean }).bloodcrawlEats)) return;
  if (pullee.stat === Stat.Conscious) {
    m.visibleMessage(`<span class='warning'>${e(pullee.name)} kicks free of the blood pool just before entering it!</span>`, undefined, "<span class='notice'>You hear splashing and struggling.</span>");
    return;
  }
  if ((pullee as Living & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/consumable/ethanol/demonsblood")) {
    m.visibleMessage(`<span class='warning'>Something prevents ${e(pullee.name)} from entering the pool!</span>`);
    return;
  }
  pullee.forceMove(m);
  pullee.emote?.("scream");
  pool.visibleMessage(`<span class='warning'><b>${e(m.name)} drags ${e(pullee.name)} into the pool of blood!</b></span>`);
  void consume(m, pullee);
}
async function consume(m: Living, victim: Living) {
  m.toChat(`<span class='danger'>You begin to feast on ${e(victim.name)}. You can not move while you are doing this.</span>`);
  feasting.add(m);
  const sound = m instanceof SlaughterDemon ? m.feastSound : "sound/magic/demon_consume.ogg";
  for (let i = 0; i < 3; i++) {
    m.playSound(sound, 50, true);
    await new Promise((r) => setTimeout(r, testing() ? 1 : 3000));
  }
  feasting.delete(m);
  if (victim.destroyed) return m.toChat("<span class='danger'>You happily devour... nothing? Your meal vanished at some point!</span>");
  if ((victim as Living & { reagents?: { amount(p: string): number } }).reagents?.amount("/datum/reagent/consumable/ethanol/devilskiss")) {
    m.toChat("<span class='warning'><b>AAH! THEIR FLESH! IT BURNS!</b></span>");
    m.adjustBruteLoss(25);
    victim.forceMove(m.getTurf());
    victim.visibleMessage(`<span class='warning'>${e(victim.name)} appears from nowhere, covered in blood!</span>`);
    exitBloodEffect(victim);
    return;
  }
  m.toChat(`<span class='danger'>You devour ${e(victim.name)}. Your health is fully restored.</span>`);
  m.revive(true);
  // No defib possible after this
  victim.adjustBruteLoss(1000);
  victim.death();
  log(LogCategory.Attack, `${m.ckey ?? m.name} devoured ${victim.ckey ?? "npc"}/${victim.name} through blood crawl`);
  if (m instanceof LaughterDemon) m.consumed.push(victim);
  else victim.qdel();
}
async function phaseIn(m: Living, pool: Atom) {
  if (feasting.has(m)) return m.toChat("<span class='warning'>Finish eating first!</span>");
  pool.visibleMessage(`<span class='warning'>${e(pool.name)} starts to bubble...</span>`);
  if (!(await m.doAfter(20, pool, { ignoreMove: true })) || pool.destroyed) return;
  m.forceMove(pool.getTurf());
  crawling.delete(m);
  m.invisibility = 0;
  m.density = true;
  m.traits.delete(Trait.Jaunting);
  m.visibleMessage(`<span class='warning'><b>${e(m.name)} rises out of the pool of blood!</b></span>`);
  exitBloodEffect(m, pool);
  if (m instanceof Human) for (const h of [...m.held]) if (h?.isType("/obj/item/bloodcrawl")) {
    m.unequip(h, true);
    h.qdel();
  }
  if (m instanceof SlaughterDemon) m.phasedIn();
}
function exitBloodEffect(m: Living, pool?: Atom) {
  m.playSound("sound/magic/exit_blood.ogg", 50, true, -1);
  const old = m.color;
  m.color = pool?.isType("/obj/effect/decal/cleanable/xenoblood") ? "#2bba00" : "#950a0a";
  m.addTimer(() => (m.color = old), 60);
}
// While crawling, there's nothing to click on
world.events.on("preClick", (user: Mob, _t: Atom, result: { handled: boolean }) => {
  if (isBloodcrawling(user)) result.handled = true;
});
const grantCrawl = (m: Living) => m.addAction({ id: "bloodcrawl", name: "Blood Crawl", icon: "icons/mob/actions/actions_minor_antag", state: "bloodcrawl", bg: "bg_demon", use: () => void bloodCrawl(m) });

// ---- the demons ----
export class SlaughterDemon extends HostileAnimal {
  override type = "/mob/living/simple_animal/slaughter";
  feastSound = "sound/magic/demon_consume.ogg";
  playstyle = "<span class='big bold'>You are a slaughter demon,</span><b> a terrible creature from another realm. You have a single desire: To kill. You may use the \"Blood Crawl\" ability near blood pools to travel through them, appearing and disappearing from the station at will. Pulling a dead or unconscious mob while you enter a pool will pull them in with you, allowing you to feast and regain your health. You move quickly upon leaving a pool of blood, but the material world will soon sap your strength and leave you sluggish.</b>";
  objectiveVerb = "Kill";
  speedUntil = 0;
  override initialize() {
    super.initialize();
    this.faction = ["slaughter"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.delOnDeath = 1;
    grantCrawl(this);
  }
  /** Player demons only; an unclaimed one sits in the blood */
  override aiTick() {
    if (this.ckey) return;
    super.aiTick();
  }
  phasedIn() {
    // A burst of speed after leaving the pool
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
  greetDemon(summoner: Mob | null) {
    this.toChat(this.playstyle);
    this.toChat("<b>You are currently not currently in the same plane of existence as the station. Use Blood Crawl near a blood pool to manifest.</b>");
    const lines = [`<b>Objective #1</b>: ${summoner ? `${this.objectiveVerb} ${e(summoner.realName)}, the one who summoned you.` : `${this.objectiveVerb} everyone.`}`];
    if (summoner) lines.push(`<b>Objective #2</b>: ${this.objectiveVerb} everyone else while you're at it.`);
    this.toChat(lines.join("<br>"));
  }
}
export class LaughterDemon extends SlaughterDemon {
  override type = "/mob/living/simple_animal/slaughter/laughter";
  override feastSound = "sound/spookoween/scary_horn2.ogg";
  override objectiveVerb = "Hug and Tickle";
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
  veilMsg = "<span class='warning'>You sense a dark presence lurking just beyond the veil...</span>";
  used = false;
  polling = false;
  override async attackSelf(user: Mob) {
    if (user.z !== world.stationZ) return user.toChat("<span class='warning'>You should probably wait until you reach the station.</span>");
    if (this.used || this.polling) return;
    this.polling = true;
    const candidates = await pollGhosts(`Do you want to play as a ${this.demonName}?`, 5);
    this.polling = false;
    if (this.used || this.destroyed) return;
    const p = candidates.length ? pick(candidates) : null;
    if (!p) return user.toChat("<span class='warning'>You can't seem to work up the nerve to shatter the bottle! Perhaps you should try again later.</span>");
    this.used = true;
    const demon = this.spawnDemon(this.getTurf()!, user);
    const old = p.mob;
    p.setMob(demon);
    if (old && old !== demon && old.isType("/mob/dead")) old.qdel();
    demon.greetDemon(user);
    user.toChat("<span class='notice'>You shatter the bottle, no turning back now!</span>");
    user.toChat(this.veilMsg);
    user.playSound("sound/effects/glassbr1.ogg", 100, true);
    log(LogCategory.Game, `${user.ckey} summoned a ${this.demonName} (${demon.ckey})`);
    this.qdel();
  }
  /** The demon arrives already phased out, waiting for blood */
  spawnDemon(t: Turf, _summoner: Mob | null): SlaughterDemon {
    const d = world.spawn<SlaughterDemon>(this.demonType, t);
    crawling.add(d);
    d.invisibility = 60;
    d.density = false;
    d.traits.add(Trait.Jaunting);
    return d;
  }
}
export class TickleBottle extends DemonBottle {
  override type = "/obj/item/antag_spawner/slaughter_demon/laughter";
  override demonType = "/mob/living/simple_animal/slaughter/laughter";
  override demonName = "laughter demon";
  override veilMsg = "<span class='warning'>You sense an adorable presence lurking just beyond the veil...</span>";
}

/** The demon heart: eat it and gain the power to blood crawl */
export class DemonHeart extends Heart {
  override type = "/obj/item/organ/heart/demon";
  override attack(target: Mob, user: Mob) {
    if (target !== user || !(user instanceof Human)) return super.attack(target, user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} raises ${e(this.name)} to their mouth and tears into it with their teeth!</span>`, `<span class='danger'>An unnatural hunger consumes you. You raise ${e(this.name)} your mouth and devour it!</span>`);
    user.playSound("sound/magic/demon_consume.ogg", 50, true);
    if (user.actions.some((a) => a.id === "bloodcrawl")) {
      user.toChat("<span class='warning'>...and you don't feel any different.</span>");
      user.unequip(this, true);
      return this.qdel();
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)}'s eyes flare a deep crimson!</span>`, "<span class='userdanger'>You feel a strange power seep into your body... you have absorbed the demon's blood-travelling powers!</span>");
    user.unequip(this, true);
    // Consuming the heart literally replaces yours with it
    getOrgan(user, "heart")?.qdel();
    this.forceMove(user);
    grantCrawl(user);
  }
}
// Losing the demon heart takes the power with it
world.events.on("organRemoved", (h: Human, o: Organ) => {
  if (o instanceof DemonHeart) h.removeAction("bloodcrawl");
});

registerUI("wizsummons", async (p, action, params) => {
  const u = p.mob;
  if (!(u instanceof Human) || u.incapacitated()) return;
  if (action === "contract") {
    const c = world.get(Number(params.c));
    if (c instanceof ApprenticeContract && (u.holds(c) || u.adjacent(c))) await c.summon(u, String(params.school));
  }
});

// The Spawn Slaughter Demon event (slaughterevent.dm): very rare, and never early
registerEvent({ id: "slaughter", name: "Spawn Slaughter Demon", path: "/datum/round_event_control/slaughter", fallbackWeight: 1, maxOccurrences: 1, earliest: 60, minPlayers: 20, run: () => void (async () => {
  const candidates = await pollGhosts("Do you want to play as a slaughter demon?", 15);
  const p = candidates.length ? pick(candidates) : null;
  const spots = [...world.atoms.values()].filter((a) => a.isType("/obj/effect/landmark/carpspawn") && a.loc?.isTurf());
  if (!p) return;
  if (!spots.length) return messageAdmins("No valid spawn locations found, aborting...");
  const bottle = world.spawn<DemonBottle>("/obj/item/antag_spawner/slaughter_demon", null);
  const demon = bottle.spawnDemon(pick(spots).getTurf()!, null);
  bottle.qdel();
  const old = p.mob;
  p.setMob(demon);
  if (old && old !== demon && old.isType("/mob/dead")) old.qdel();
  demon.greetDemon(null);
  demon.client?.sendSound({ file: "sound/magic/demon_dies.ogg", volume: 100 });
  messageAdmins(`${demon.ckey} has been made into a slaughter demon by an event.`);
  log(LogCategory.Game, `${demon.ckey} was spawned as a slaughter demon by an event`);
})() });

registerType("/obj/item/antag_spawner/contract", ApprenticeContract);
registerType("/obj/item/antag_spawner/slaughter_demon", DemonBottle);
registerType("/obj/item/antag_spawner/slaughter_demon/laughter", TickleBottle);
registerType("/mob/living/simple_animal/slaughter", SlaughterDemon);
registerType("/mob/living/simple_animal/slaughter/laughter", LaughterDemon);
registerType("/obj/item/organ/heart/demon", DemonHeart);
