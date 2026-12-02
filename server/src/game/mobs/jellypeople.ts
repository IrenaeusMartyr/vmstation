// Jellypeople and their branches, from species_types/jellypeople.dm: jellypeople live on their slime jelly blood,
// regrow limbs from it and eat their own limbs when it runs low. Slimepeople split into spare bodies and hop
// between them, even after death. Stargazers send thoughts and link minds. Luminescents are in luminescents.ts.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { Human } from "./human";
import { Living, GRAB_AGGRESSIVE } from "./living";
import { addSpecies, speciesBase, type Species } from "./species";
import { getNumLegs } from "./limbs";
import { getBodypart, regenerateLimb, regenerateLimbs } from "./bodyparts";
import { languageByPath } from "../languages";
import { getDNA } from "../genetics/dna";
import { registerUI } from "../ui";
import type { AntagDatum } from "../antag/antag";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

export const BLOOD_VOLUME_SLIME_SPLIT = 1120;
const BLOOD_VOLUME_NORMAL = 560;
const BLOOD_VOLUME_OKAY = 336;
const BLOOD_VOLUME_BAD = 224;
const NUTRITION_LEVEL_STARVING = 150;
const NUTRITION_LEVEL_WELL_FED = 450;
const SLIME_ICONS = "icons/mob/actions/actions_slime";

const JELLY_IDS = new Set(["jelly", "slime", "lum", "stargazer"]);
export const isJelly = (m: Mob): m is Human => m instanceof Human && JELLY_IDS.has(m.speciesId);

/** Move a mind (the player and their antagonist roles) from one body to another */
export function moveMind(from: Human, to: Human) {
  for (const [id, a] of [...from.antags]) {
    from.antags.delete(id);
    to.antags.set(id, a);
    (a as AntagDatum).body = to;
  }
  const player = [...world.players].find((p) => p.mob === from);
  player?.setMob(to);
  world.events.emit("mindTransferred", from, to);
}

// ---- jellypeople ----
/** The regenerate_limbs action: grow back what's missing out of jelly */
function regenerateLimbsAction(h: Human) {
  if (h.stat !== Stat.Conscious) return;
  let limbsToHeal = getMissingLimbs(h);
  if (limbsToHeal.length < 1) return h.toChat("<span class='notice'>You feel intact enough as it is.</span>");
  h.toChat(`<span class='notice'>You focus intently on your missing ${limbsToHeal.length >= 2 ? "limbs" : "limb"}...</span>`);
  if (h.bloodVolume >= 40 * limbsToHeal.length + BLOOD_VOLUME_OKAY) {
    regenerateLimbs(h);
    h.bloodVolume -= 40 * limbsToHeal.length;
    return h.toChat("<span class='notice'>...and after a moment you finish reforming!</span>");
  }
  if (h.bloodVolume >= 40) {
    // Some limbs can be partially healed; as in the original, the loop runs on the blood alone
    while (h.bloodVolume >= BLOOD_VOLUME_OKAY + 40) {
      const healedLimb = limbsToHeal.length ? pick(limbsToHeal) : null;
      if (healedLimb) regenerateLimb(h, healedLimb);
      limbsToHeal = limbsToHeal.filter((x) => x !== healedLimb);
      h.bloodVolume -= 40;
    }
    return h.toChat("<span class='warning'>...but there is not enough of you to fix everything! You must attain more mass to heal completely!</span>");
  }
  h.toChat("<span class='warning'>...but there is not enough of you to go around! You must attain more mass to heal!</span>");
}

/** get_missing_limbs() */
function getMissingLimbs(h: Human): string[] {
  return ["head", "chest", "l_arm", "r_arm", "l_leg", "r_leg"].filter((z) => !getBodypart(h, z));
}

/** Cannibalize_Body(): out of jelly, a limb is drawn back in to keep going. Legs go before arms */
function cannibalizeBody(h: Human) {
  let limbsToConsume = ["r_arm", "l_arm", "r_leg", "l_leg"].filter((l) => getBodypart(h, l));
  if (!limbsToConsume.length) {
    h.losebreath++;
    return;
  }
  if (getNumLegs(h, false)) limbsToConsume = limbsToConsume.filter((l) => l !== "r_arm" && l !== "l_arm");
  const consumedLimb = getBodypart(h, pick(limbsToConsume))!;
  consumedLimb.dropLimb();
  h.toChat(`<span class='userdanger'>Your ${e(consumedLimb.name)} is drawn back into your body, unable to maintain its shape!</span>`);
  consumedLimb.qdel();
  h.bloodVolume += 20;
}

function jellyLife(h: Human) {
  // can't farm slime jelly from a dead jellyperson indefinitely
  if (h.stat === Stat.Dead) return;
  if (!h.bloodVolume) {
    h.bloodVolume += 5;
    h.adjustBruteLoss(5);
    h.toChat("<span class='danger'>You feel empty!</span>");
  }
  if (h.bloodVolume < BLOOD_VOLUME_NORMAL && h.nutrition >= NUTRITION_LEVEL_STARVING) {
    h.bloodVolume += 3;
    h.nutrition -= 2.5;
  }
  if (h.bloodVolume < BLOOD_VOLUME_OKAY && prob(5)) h.toChat("<span class='danger'>You feel drained!</span>");
  if (h.bloodVolume < BLOOD_VOLUME_BAD) cannibalizeBody(h);
}

function jellyGain(h: Human) {
  const lang = languageByPath("/datum/language/slime");
  if (lang) h.grantLanguage(lang);
  if (!h.faction.includes("slime")) h.faction.push("slime");
  h.addAction({ id: "regenerate_limbs", name: "Regenerate Limbs", icon: SLIME_ICONS, state: "slimeheal", bg: "bg_alien", use: () => regenerateLimbsAction(h) });
}
function jellyLose(h: Human) {
  h.removeAction("regenerate_limbs");
  const lang = languageByPath("/datum/language/slime");
  if (lang) h.removeLanguage(lang);
  h.faction = h.faction.filter((f) => f !== "slime");
}

/** The base jellyperson, which the other branches build on */
function jelly(over: Partial<Species> & { id: string; name: string }): Species {
  const { onGain, onLose, life, ...rest } = over;
  return speciesBase({
    useMutantColor: true,
    fixedColor: "#00ff90",
    sayMod: "chirps",
    traits: ["toxinlover" as Trait, "noblood" as Trait],
    mutantOrgans: ["/obj/item/organ/lungs/slime"],
    coldMod: 6,
    heatMod: 0.5,
    burnMod: 0.5,
    ...rest,
    onGain: (h) => {
      jellyGain(h);
      onGain?.(h);
    },
    onLose: (h) => {
      onLose?.(h);
      jellyLose(h);
    },
    life: (h, s) => {
      life?.(h, s);
      jellyLife(h);
    },
  });
}
addSpecies(jelly({ id: "jelly", name: "Jellyperson" }));

// ---- slimepeople ----
/** bodies: every body sharing one slimeperson's mind, shared between them */
const bodyPools = new WeakMap<Human, Set<Human>>();
function poolOf(h: Human): Set<Human> {
  let s = bodyPools.get(h);
  if (!s) {
    s = new Set([h]);
    bodyPools.set(h, s);
  }
  return s;
}
const occupied = (h: Human) => !!h.client || [...world.players].some((p) => p.mob === h);

/** can_swap() */
export function canSwap(owner: Human, dupe: Human) {
  const pool = poolOf(owner);
  if (dupe.destroyed || dupe.speciesId !== "slime") {
    pool.delete(dupe);
    return false;
  }
  if (dupe.stat !== Stat.Conscious) return false;
  if (occupied(dupe)) return false;
  return pool.has(dupe);
}
/** swap_to_dupe() */
export function swapToDupe(from: Human, dupe: Human) {
  if (!canSwap(from, dupe)) return;
  if (from.stat === Stat.Conscious) from.visibleMessage(`<span class='notice'>${e(from.name)} stops moving and starts staring vacantly into space.</span>`, "<span class='notice'>You stop moving this body...</span>");
  else from.toChat("<span class='notice'>You abandon this body...</span>");
  moveMind(from, dupe);
  dupe.visibleMessage(`<span class='notice'>${e(dupe.name)} blinks and looks around.</span>`, "<span class='notice'>...and move this one instead.</span>");
}

/** make_dupe(): a new body steps out, and you go with it */
export function makeDupe(h: Human): Human {
  const spare = world.spawn<Human>("/mob/living/carbon/human", h.getTurf());
  spare.underwear = "Nude";
  // transfer_identity()
  spare.realName = spare.name = h.realName;
  spare.gender = h.gender;
  spare.age = h.age;
  spare.skinTone = h.skinTone;
  spare.hairStyle = h.hairStyle;
  spare.hairColor = h.hairColor;
  spare.facialHairStyle = h.facialHairStyle;
  spare.facialHairColor = h.facialHairColor;
  spare.eyeColor = h.eyeColor;
  spare.features = { ...h.features };
  const from = getDNA(h);
  const to = getDNA(spare);
  to.uniIdentity = from.uniIdentity;
  to.mutationIndex = new Map(from.mutationIndex);
  spare.setSpecies("slime");
  spare.mutantColor = "#" + pick(["FFFFFF", "7F7F7F", "7FFF7F", "7F7FFF", "FF7F7F", "7FFFFF", "FF7FFF", "FFFF7F"]);
  spare.updateIcon();
  spare.step(pick([1, 2, 4, 8]));
  h.bloodVolume *= 0.45;
  // Share the pool
  const pool = poolOf(h);
  pool.add(spare);
  bodyPools.set(spare, pool);
  moveMind(h, spare);
  spare.visibleMessage(`<span class='warning'>${e(h.name)} distorts as a new body "steps out" of them.</span>`, "<span class='notice'>...and after a moment of disorentation, you're besides yourself!</span>");
  log(LogCategory.Game, `${spare.ckey ?? "?"}/${spare.realName} split into a new slime body`);
  return spare;
}

async function splitBody(h: Human) {
  if (h.speciesId !== "slime") return;
  if (h.bloodVolume < BLOOD_VOLUME_SLIME_SPLIT) return h.toChat("<span class='warning'>...but there is not enough of you to go around! You must attain more mass to split!</span>");
  h.visibleMessage(`<span class='notice'>${e(h.name)} gains a look of concentration while standing perfectly still.</span>`, "<span class='notice'>You focus intently on moving your body while standing perfectly still...</span>");
  if (await h.doAfter(60, h, { needHands: false })) {
    if (h.bloodVolume >= BLOOD_VOLUME_SLIME_SPLIT) makeDupe(h);
    else h.toChat("<span class='warning'>...but there is not enough of you to go around! You must attain more mass to split!</span>");
  } else h.toChat("<span class='warning'>...but fail to stand perfectly still!</span>");
}

/** The swap body menu: every body in the pool, its state and whether you can hop into it */
function openSwapMenu(h: Human) {
  const options = [...poolOf(h)].filter((b) => !b.destroyed && b.speciesId === "slime").map((b) => {
    const stat = b.stat === Stat.Conscious ? "Conscious" : b.stat === Stat.Dead ? "Dead" : "Unconscious";
    const who = b === h ? "you" : occupied(b) ? "occupied" : canSwap(h, b) ? "available" : "unavailable";
    return { id: String(b.id), name: `${b.name}: ${stat}, ${b.getTurf()?.area?.name ?? "somewhere"}, ${Math.round(b.bloodVolume)} jelly (${who})` };
  });
  h.client?.openWindow({ id: "picker:slimeswap", kind: "picker", title: "Swap Body", width: 400, height: 400, data: { ui: "slimeswap", action: "swap", arg: "ref", options } });
}
registerUI("slimeswap", (p, action, params) => {
  const h = p.mob;
  if (action !== "swap" || !(h instanceof Human) || h.speciesId !== "slime") return;
  const target = [...poolOf(h)].find((b) => String(b.id) === String(params.ref));
  if (target && target !== h) swapToDupe(h, target);
});

addSpecies(jelly({
  id: "slime",
  name: "Slimeperson",
  fixedColor: "#00ffff",
  hasHair: true,
  sayMod: "says",
  onGain: (h) => {
    poolOf(h);
    h.addAction({ id: "slime_split", name: "Split Body", icon: SLIME_ICONS, state: "slimesplit", bg: "bg_alien", use: () => void splitBody(h) });
    h.addAction({ id: "slime_swap", name: "Swap Body", icon: SLIME_ICONS, state: "slimeswap", bg: "bg_alien", use: () => openSwapMenu(h) });
  },
  onLose: (h) => {
    h.removeAction("slime_split");
    h.removeAction("slime_swap");
    // the other bodies keep their link
    bodyPools.get(h)?.delete(h);
    bodyPools.delete(h);
    h.bloodVolume = Math.min(h.bloodVolume, BLOOD_VOLUME_NORMAL);
  },
  life: (h) => {
    if (h.bloodVolume >= BLOOD_VOLUME_SLIME_SPLIT) {
      if (prob(5)) h.toChat("<span class='notice'>You feel very bloated!</span>");
    } else if (h.nutrition >= NUTRITION_LEVEL_WELL_FED) {
      h.bloodVolume += 3;
      h.nutrition -= 2.5;
    }
  },
  // spec_death(): hop to a spare body if there is one
  onDeath: (h) => {
    if (!occupied(h)) return;
    const spare = [...poolOf(h)].filter((b) => b !== h && canSwap(h, b));
    if (spare.length) swapToDupe(h, pick(spare));
  },
}));

// ---- stargazers ----
interface SlimeLink {
  owner: Human;
  linked: Set<Living>;
}
const links = new WeakMap<Human, SlimeLink>();
const memberOf = new WeakMap<Living, Set<SlimeLink>>();
const blocksTelepathy = (m: Living) => m.hasTrait(Trait.Mindshield) || m.hasTrait("tinfoil" as Trait) || !!(m as Living & { antiMagicCheck?(a: boolean, b: boolean, c: boolean): unknown }).antiMagicCheck?.(false, false, true);

/** link_mob() */
export function linkMob(link: SlimeLink, m: Living) {
  if (m.destroyed || m.stat === Stat.Dead || m.hasTrait(Trait.Mindshield) || blocksTelepathy(m) || link.linked.has(m)) return false;
  link.linked.add(m);
  let mine = memberOf.get(m);
  if (!mine) memberOf.set(m, (mine = new Set()));
  mine.add(link);
  m.toChat(`<span class='notice'>You are now connected to ${e(link.owner.realName)}'s Slime Link.</span>`);
  m.addAction({ id: `slimelink_${link.owner.id}`, name: "Slimelink", icon: SLIME_ICONS, state: "link_speech", bg: "bg_alien", use: () => {
    m.client?.openWindow({ id: "textinput:slimelink", kind: "textinput", title: "Slime Telepathy", width: 340, height: 170, data: { ui: "slimelink", action: String(link.owner.id), arg: "text", prompt: "Message:", maxLength: 300 } });
  } });
  return true;
}
/** unlink_mob() */
export function unlinkMob(link: SlimeLink, m: Living) {
  if (!link.linked.delete(m)) return;
  memberOf.get(m)?.delete(link);
  m.removeAction(`slimelink_${link.owner.id}`);
  m.toChat(`<span class='notice'>You are no longer connected to ${e(link.owner.realName)}'s Slime Link.</span>`);
}
/** linked_speech: everyone on the link hears it */
export function slimeLinkSay(link: SlimeLink, speaker: Living, text: string) {
  text = text.trim().slice(0, 300);
  if (!text) return;
  if (!link.linked.has(speaker)) return speaker.toChat("<span class='warning'>The link seems to have been severed...</span>");
  if (speaker.destroyed || speaker.stat === Stat.Dead) return unlinkMob(link, speaker);
  const msg = `<i><font color=#008CA2>[${e(link.owner.realName)}'s Slime Link] <b>${e(speaker.name)}:</b> ${e(text)}</font></i>`;
  log(LogCategory.Say, `${speaker.ckey ?? "npc"}/${speaker.name} (slime link of ${link.owner.realName}): ${text}`);
  for (const m of link.linked) m.toChat(msg);
  for (const p of world.players) if (p.mob?.isType("/mob/dead/observer")) p.toChat(msg);
}
registerUI("slimelink", (p, action, params) => {
  const m = p.mob;
  if (!(m instanceof Living)) return;
  const link = [...(memberOf.get(m) ?? [])].find((l) => String(l.owner.id) === action);
  if (!link) return m.toChat("<span class='warning'>The link seems to have been severed...</span>");
  slimeLinkSay(link, m, String(params.text ?? ""));
});

/** project_thought: a private message to someone you can see */
const thoughtTargets = new WeakMap<Human, Living>();
export function projectThought(h: Human, target: Living, text: string) {
  text = text.trim().slice(0, 300);
  if (!text || h.stat === Stat.Dead) return;
  if (blocksTelepathy(target)) return h.toChat(`<span class='notice'>As you try to communicate with ${e(target.name)}, you're suddenly stopped by a vision of a massive tinfoil wall that streches beyond visible range. It seems you've been foiled.</span>`);
  log(LogCategory.Say, `${h.ckey ?? "npc"}/${h.name} -> ${target.ckey ?? "npc"}/${target.name} (slime telepathy): ${text}`);
  target.toChat(`<span class='notice'>You hear an alien voice in your head... </span><font color=#008CA2>${e(text)}</font>`);
  h.toChat(`<span class='notice'>You telepathically said: "${e(text)}" to ${e(target.name)}</span>`);
  for (const p of world.players) if (p.mob?.isType("/mob/dead/observer")) p.toChat(`<span class='name'>${e(h.name)}</span> <span class='alertalien'>Slime Telepathy --> </span> <span class='name'>${e(target.name)}</span> <span class='noticealien'>${e(text)}</span>`);
}
registerUI("slimethought", (p, action, params) => {
  const h = p.mob;
  if (!(h instanceof Human) || h.speciesId !== "stargazer") return;
  if (action === "target") {
    const t = world.mobsInView(h, 7).find((m) => String(m.id) === String(params.target));
    if (!(t instanceof Living) || t === h) return;
    thoughtTargets.set(h, t);
    h.client?.openWindow({ id: "textinput:slimethought", kind: "textinput", title: "Telepathy", width: 340, height: 170, data: { ui: "slimethought", action: "send", arg: "text", prompt: "Message:", maxLength: 300 } });
  } else if (action === "send") {
    const t = thoughtTargets.get(h);
    thoughtTargets.delete(h);
    if (t) projectThought(h, t, String(params.text ?? ""));
  }
});

/** link_minds: an aggressive grab and six seconds */
async function linkMinds(h: Human) {
  const link = links.get(h);
  const target = h.pulling;
  if (!link || !(target instanceof Living) || h.grabState < GRAB_AGGRESSIVE) return h.toChat("<span class='warning'>You need to aggressively grab someone to link minds!</span>");
  h.toChat(`<span class='notice'>You begin linking ${e(target.name)}'s mind to yours...</span>`);
  target.toChat("<span class='warning'>You feel a foreign presence within your mind...</span>");
  if (!(await h.doAfter(60, target))) return;
  if (h.pulling !== target || h.grabState < GRAB_AGGRESSIVE) return;
  if (linkMob(link, target)) h.toChat(`<span class='notice'>You connect ${e(target.name)}'s mind to your slime link!</span>`);
  else h.toChat(`<span class='warning'>You can't seem to link ${e(target.name)}'s mind...</span>`);
}

function dropLink(h: Human) {
  const link = links.get(h);
  if (!link) return;
  for (const m of [...link.linked]) unlinkMob(link, m);
}
addSpecies(jelly({
  id: "stargazer",
  name: "Stargazer",
  onGain: (h) => {
    const link: SlimeLink = { owner: h, linked: new Set() };
    links.set(h, link);
    linkMob(link, h);
    h.addAction({ id: "project_thought", name: "Send Thought", icon: SLIME_ICONS, state: "send_mind", bg: "bg_alien", use: () => {
      if (h.stat === Stat.Dead) return;
      const options = world.mobsInView(h, 7).filter((m) => m instanceof Living && m !== h).map((m) => ({ id: String(m.id), name: m.name }));
      h.client?.openWindow({ id: "picker:slimethought", kind: "picker", title: "Send thought to?", width: 300, height: 300, data: { ui: "slimethought", action: "target", arg: "target", options } });
    } });
    h.addAction({ id: "link_minds", name: "Link Minds", icon: SLIME_ICONS, state: "mindlink", bg: "bg_alien", use: () => void linkMinds(h) });
  },
  onLose: (h) => {
    dropLink(h);
    links.delete(h);
    h.removeAction("project_thought");
    h.removeAction("link_minds");
  },
  onDeath: (h) => dropLink(h),
}));
export const slimeLinkOf = (h: Human) => links.get(h) ?? null;
