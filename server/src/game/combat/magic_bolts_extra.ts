// The bolts of bounty and possession from modules/projectiles/projectile/magic.dm, with the bounty status effect
// (datums/status_effects/neutral.dm) and the trapped owner trauma (datums/brain_damage/imaginary_friend.dm).
import { world } from "../../engine/world";
import { escapeHtml, BulletAct, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Carbon } from "../mobs/human";
import { MagicBolt } from "./magic";
import { TrappedOwner } from "../medical/traumas_special";
import { gainTrauma, traumasOf } from "../medical/traumas";
import { setUserkey } from "../mind";
import { allSpellsOf } from "../spells/spell";
import { pollGhostCandidates } from "../ghost_poll";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { antiMagicCheck } from "./anti_magic";

const e = escapeHtml;

// ---- bounty: whoever fired it is rewarded when the target dies ----
const bounties = new WeakMap<Living, Living>();
export class BountyBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/bounty";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (!(target instanceof Living)) return r;
    const firer = this.firer;
    if (antiMagicCheck(target) || !firer) {
      target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
      return BulletAct.Block;
    }
    // STATUS_EFFECT_BOUNTY: unique, so a second mark changes nothing
    if (!(firer instanceof Living) || bounties.has(target)) return r;
    bounties.set(target, firer);
    target.toChat(`<span class='boldnotice'>You hear something behind you talking...</span> <span class='notice'>You have been marked for death by ${e(firer.name)}. If you die, they will be rewarded.</span>`);
    target.playSound("sound/weapons/shotgunpump.ogg", 75);
    return r;
  }
}
world.events.on("mobDeath", (m: Mob) => {
  if (!(m instanceof Living)) return;
  const hunter = bounties.get(m);
  if (!hunter) return;
  bounties.delete(m);
  if (hunter.destroyed || hunter.stat === Stat.Dead || !hunter.userkey) return;
  m.toChat("<span class='boldnotice'>You hear something behind you talking...</span> <span class='notice'>Bounty claimed.</span>");
  m.playSound("sound/weapons/shotgunshot.ogg", 75);
  hunter.toChat("<span class='greentext'>You feel a surge of mana flow into you!</span>");
  // Every spell recharged at once
  for (const S of allSpellsOf(hunter)) {
    S.chargeCounter = S.chargeMax;
    S.recharging = false;
    S.updateButtonIcon();
  }
  hunter.adjustBruteLoss(-25, false);
  hunter.adjustFireLoss(-25, false);
  hunter.adjustToxLoss(-25, false);
  hunter.adjustOxyLoss(-25, false);
  hunter.adjustCloneLoss(-25, false);
  hunter.updateHealth();
});

// ---- possession: a ghost takes the body, and the owner is left as a figment of its imagination ----
export class WipeBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/wipe";
  override onHit(target: Atom, blocked = 0): BulletAct | false {
    const r = super.onHit(target, blocked);
    if (!(target instanceof Carbon)) return r;
    if (antiMagicCheck(target)) {
      target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
      return BulletAct.Block;
    }
    // Checks to see if the victim is already going through possession
    if (traumasOf(target).some((x) => x instanceof TrappedOwner)) {
      target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
      return BulletAct.Block;
    }
    target.toChat("<span class='warning'>Your mind has been opened to possession!</span>");
    void possessionTest(target);
    return BulletAct.Hit;
  }
}
/** possession_test() */
async function possessionTest(M: Carbon) {
  const trauma = gainTrauma(M, "/datum/brain_trauma/special/imaginary_friend/trapped_owner") as TrappedOwner | null;
  let pollMessage = `Do you want to play as ${M.realName}?`;
  if (M.mind?.assignedRole) pollMessage += ` Job:${M.mind.assignedRole}.`;
  if (M.mind?.specialRole) pollMessage += ` Status:${M.mind.specialRole}.`;
  else if (M.mind) {
    const A = M.mind.antagDatums[0];
    if (A) pollMessage += ` Status:${A.name}.`;
  }
  let candidates = await pollGhostCandidates(pollMessage, "pAI", { pollTime: 10000 });
  if (M.destroyed || !M.loc) candidates = [];
  // Boo
  if (M.stat === Stat.Dead) return;
  if (candidates.length) {
    const C = pick(candidates);
    M.toChat("You have been noticed by a ghost, and it has possessed you!");
    const oldUserkey = M.userkey;
    M.ghostize(false);
    setUserkey(M, C.userkey);
    // The trauma can be gone already (no one was playing the body): the figment's key goes nowhere
    const friend = trauma?.friend;
    if (!trauma || !friend) return;
    setUserkey(friend, oldUserkey);
    friend.show();
    trauma.friendInitialized = true;
    log(LogCategory.Attack, `${C.userkey} possessed ${oldUserkey ?? "npc"}/${M.realName} with a bolt of possession`);
  } else {
    M.toChat("<span class='notice'>Your mind has managed to go unnoticed in the spirit world.</span>");
    trauma?.qdel();
  }
}

registerType("/obj/item/projectile/magic/bounty", BountyBolt);
registerType("/obj/item/projectile/magic/wipe", WipeBolt);
