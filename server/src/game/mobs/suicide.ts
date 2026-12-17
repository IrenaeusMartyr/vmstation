// Suicide, from modules/client/verbs/suicide.dm: the hidden suicide verb each kind of mob has, set_suicide() marking
// the mob (and a carbon's brain, a cyborg's MMI) so cloning, defibrillation and revival refuse it, and canSuicide().
// A human holding something lets the item's suicide_act() decide how they die: the damage types it names split two
// hundred points between them, a shameful one fails, and some items do the killing themselves.
import { escapeHtml as e } from "../../engine/atom";
import { Mob, Stat, Intent } from "../../engine/mob";
import { SuicideDamage } from "../../engine/item";
import { addVerb } from "../verb_registry";
import { prompts } from "../input";
import { log, LogCategory } from "../../log";
import { keyName } from "../investigate";
import { addMoodEvent } from "../mood";
import { pick, pS, pThey, pTheyre, pTheyve, pThem, pTheir } from "../util";
import { Living, GRAB_KILL } from "./living";
import { Carbon, Human } from "./human";
import { Monkey } from "./monkey";
import { BrainMob } from "./brain";
import { AI, Cyborg } from "./silicon";
import { Pai } from "./pai";
import { SimpleAnimal } from "./simple";
import { AlienHumanoid } from "../antag/xeno";
import { VirtualHuman } from "../vr";
import type { MMI } from "../silicon/mmi";
import { cluwneDenied } from "../cluwne";
import { world } from "../../engine/world";

/** set_suicide(): a carbon's brain and a cyborg's MMI remember it too */
export function setSuicide(M: Living, state: boolean) {
  // Virtual reality bodies don't count
  if (M instanceof VirtualHuman) return;
  M.suiciding = state;
  if (M instanceof Carbon) {
    const B = M.contents.find((c) => c.isType("/obj/item/organ/brain") && (c as typeof c & { owner?: unknown }).owner === M) as ({ suicided: boolean } & object) | undefined;
    if (B) B.suicided = state;
  } else if (M instanceof Cyborg) {
    const mmi = M.mmi as MMI | null;
    if (mmi?.brain) mmi.brain.suicided = state;
    if (mmi?.brainmob) mmi.brainmob.suiciding = state;
  }
}

world.events.on("setSuicide", setSuicide);

/** canSuicide(): conscious, and for carbons, able to use their hands */
export function canSuicide(M: Living): boolean {
  // guardian/canSuicide()
  if (M.isType("/mob/living/simple_animal/hostile/guardian")) return false;
  if (M instanceof VirtualHuman) {
    M.toChat(`<span class='warning'>I'm sorry ${e((M.realName || M.name).split(" ")[0])}, I'm afraid you can't do that.</span>`);
    return false;
  }
  switch (M.stat) {
    case Stat.Conscious:
      break;
    case Stat.SoftCrit:
      M.toChat("<span class='warning'>You can't commit suicide while in a critical condition!</span>");
      return false;
    case Stat.Unconscious:
      M.toChat("<span class='warning'>You need to be conscious to commit suicide!</span>");
      return false;
    case Stat.Dead:
      M.toChat("<span class='warning'>You're already dead!</span>");
      return false;
  }
  if (M instanceof Carbon && !canUseItems(M)) {
    // To prevent metagaming via suicide
    M.toChat("<span class='warning'>You can't commit suicide whilst immobile! ((You can type Ghost instead however.))</span>");
    return false;
  }
  return true;
}

/** MOBILITY_USE: not paralyzed, stunned or choked, and with arms */
function canUseItems(C: Carbon): boolean {
  const now = Date.now();
  if (C.paralyzedUntil > now || C.stunnedUntil > now) return false;
  if (C.pulledBy instanceof Living && C.pulledBy.grabState >= GRAB_KILL) return false;
  return C.getNumArms() > 0;
}

/** suicide_log() */
export function suicideLog(M: Living) {
  const where = `${M.getTurf()?.area.name ?? "nullspace"} (${M.x}, ${M.y}, ${M.z})`;
  if (M instanceof Human) log(LogCategory.Game, `${keyName(M)} (job: ${M.job ?? "None"}) committed suicide at ${where}.`);
  else log(LogCategory.Game, `${keyName(M)} committed suicide at ${where} as ${M.type}.`);
}

/** What's left to two hundred damage */
const rest = (M: Living, withTox = true) => Math.max(200 - (withTox ? M.getToxLoss() : 0) - M.getFireLoss() - M.getBruteLoss() - M.getOxyLoss(), 0);

/** human/suicide(): the held item's suicide_act, or a message picked by intent */
async function humanSuicide(H: Human) {
  // Needs to be set before suicide_act, which may do anything with the suicider
  setSuicide(H, true);
  const held = H.getActiveHeld();
  if (held) {
    const damagetype = await held.suicideAct(H);
    if (H.destroyed) return;
    if (damagetype) {
      if (damagetype & SuicideDamage.Shame) {
        H.adjustStaminaLoss(200);
        setSuicide(H, false);
        addMoodEvent(H, "shameful_suicide", "/datum/mood_event/shameful_suicide");
        return;
      }
      // Whatever kills it later calls what it needs
      if (damagetype & SuicideDamage.ManualNonlethal) {
        setSuicide(H, false);
        return;
      }
      suicideLog(H);
      const kinds = [SuicideDamage.Brute, SuicideDamage.Fire, SuicideDamage.Tox, SuicideDamage.Oxy];
      const damageMod = Math.max(1, kinds.filter((k) => damagetype & k).length);
      // Two hundred damage split between the damage types
      if (damagetype & SuicideDamage.Brute) H.adjustBruteLoss(200 / damageMod);
      if (damagetype & SuicideDamage.Fire) H.adjustFireLoss(200 / damageMod);
      if (damagetype & SuicideDamage.Tox) H.adjustToxLoss(200 / damageMod);
      if (damagetype & SuicideDamage.Oxy) H.adjustOxyLoss(200 / damageMod);
      // The object handles the death
      if (damagetype & SuicideDamage.Manual) return;
      // If something went wrong, just do normal oxyloss
      if (!kinds.some((k) => damagetype & k)) H.adjustOxyLoss(rest(H));
      H.death(false);
      return;
    }
  }
  let suicideMessage: string;
  const n = e(H.name);
  // Only help intent keeps its own message: the disarm and grab ones are picked, then replaced
  if (H.intent === Intent.Disarm) suicideMessage = pick([`${n} is attempting to push ${pTheir(H)} own head off ${pTheir(H)} shoulders! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is pushing ${pTheir(H)} thumbs into ${pTheir(H)} eye sockets! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is ripping ${pTheir(H)} own arms off! It looks like ${pTheyre(H)} trying to commit suicide.`]);
  if (H.intent === Intent.Grab) suicideMessage = pick([`${n} is attempting to pull ${pTheir(H)} own head off! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is aggressively grabbing ${pTheir(H)} own neck! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is pulling ${pTheir(H)} eyes out of their sockets! It looks like ${pTheyre(H)} trying to commit suicide.`]);
  if (H.intent === Intent.Help) suicideMessage = pick([`${n} is hugging ${pThem(H)}self to death! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is high-fiving ${pThem(H)}self to death! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is getting too high on life! It looks like ${pTheyre(H)} trying to commit suicide.`]);
  else suicideMessage = pick([`${n} is attempting to bite ${pTheir(H)} tongue off! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is jamming ${pTheir(H)} thumbs into ${pTheir(H)} eye sockets! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is twisting ${pTheir(H)} own neck! It looks like ${pTheyre(H)} trying to commit suicide.`, `${n} is holding ${pTheir(H)} breath! It looks like ${pTheyre(H)} trying to commit suicide.`]);
  H.visibleMessage(`<span class='danger'>${suicideMessage}</span>`, `<span class='userdanger'>${suicideMessage}</span>`);
  suicideLog(H);
  H.adjustOxyLoss(rest(H));
  H.death(false);
}

/** The verb for everything else that has one: a message, then death */
function otherSuicide(M: Living) {
  const n = e(M.name);
  setSuicide(M, true);
  if (M instanceof BrainMob) {
    const msg = `${n}'s brain is growing dull and lifeless. ${pThey(M, true)} look${pS(M)} like ${pTheyve(M)} lost the will to live.`;
    M.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
    suicideLog(M);
    M.death(false);
    return;
  }
  if (M instanceof Monkey) {
    const msg = `${n} is attempting to bite ${pTheir(M)} tongue. It looks like ${pTheyre(M)} trying to commit suicide.`;
    M.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
    suicideLog(M);
    M.adjustOxyLoss(rest(M));
    M.death(false);
    return;
  }
  if (M instanceof AI || M instanceof Cyborg) {
    const msg = `${n} is powering down. It looks like ${pTheyre(M)} trying to commit suicide.`;
    M.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
    suicideLog(M);
    // Put them at -175
    M.adjustOxyLoss(Math.max(M.maxHealth * 2 - M.getToxLoss() - M.getFireLoss() - M.getBruteLoss() - M.getOxyLoss(), 0));
    M.death(false);
    return;
  }
  if (M instanceof AlienHumanoid) {
    const msg = `${n} is thrashing wildly! It looks like ${pTheyre(M)} trying to commit suicide.`;
    M.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`, "<span class='italics'>You hear thrashing.</span>");
    suicideLog(M);
    M.adjustOxyLoss(rest(M, false));
    M.death(false);
    return;
  }
  const msg = `${n} begins to fall down. It looks like ${pTheyve(M)} lost the will to live.`;
  M.visibleMessage(`<span class='danger'>${msg}</span>`, `<span class='userdanger'>${msg}</span>`);
  suicideLog(M);
  M.death(false);
}

/** Which mobs have the verb */
function hasSuicideVerb(M: Mob | null): M is Living {
  return M instanceof Human || M instanceof BrainMob || M instanceof Monkey || M instanceof AI || M instanceof Cyborg || M instanceof Pai || M instanceof AlienHumanoid || M instanceof SimpleAnimal;
}

/** pai/suicide(): no checks; the card wipes its core files */
async function paiSuicide(P: Pai) {
  const confirm = await prompts.alert(P, "Are you sure you want to commit suicide?", "Confirm Suicide", ["Yes", "No"]);
  if (confirm !== "Yes") {
    P.toChat("Aborting suicide attempt.");
    return;
  }
  P.getTurf()?.visibleMessage(`<span class='notice'>${e(P.name)} flashes a message across its screen, "Wiping core files. Please acquire a new personality to continue using pAI device functions."</span>`, undefined, `<span class='notice'>${e(P.name)} bleeps electronically.</span>`);
  suicideLog(P);
  P.death(false);
}

/** suicide(): a hidden verb in the original, here in the IC tab */
export async function suicide(M: Living) {
  if (M instanceof Pai) return paiSuicide(M);
  if (!canSuicide(M)) return;
  const oldUserkey = M.userkey;
  const confirm = await prompts.alert(M, "Are you sure you want to commit suicide?", "Confirm Suicide", ["Yes", "No"]);
  // Humans who swapped bodies while deciding don't kill the new one
  if (M instanceof Human && M.userkey !== oldUserkey) return;
  if (!canSuicide(M)) return;
  if (confirm !== "Yes") return;
  if (M instanceof Human) await humanSuicide(M);
  else otherSuicide(M);
}

addVerb({ name: "suicide", label: "Suicide", category: "IC", available: (p) => hasSuicideVerb(p.mob), run: (p) => {
  if (cluwneDenied(p, "suicide")) return;
  if (hasSuicideVerb(p.mob)) void suicide(p.mob);
} });
