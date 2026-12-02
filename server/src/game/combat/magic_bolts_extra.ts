// The bolts of bounty and possession from modules/projectiles/projectile/magic.dm, with the bounty status effect
// (datums/status_effects/neutral.dm) and the trapped owner trauma (datums/brain_damage/imaginary_friend.dm).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { MagicBolt } from "./magic";
import { ImaginaryFriend } from "../medical/traumas_special";
import { allSpellsOf } from "../spells/spell";
import { pollGhosts } from "../ghost_poll";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

const e = escapeHtml;

// ---- bounty: whoever fired it is rewarded when the target dies ----
const bounties = new WeakMap<Living, Living>();
export class BountyBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/bounty";
  override onHit(target: Atom) {
    if (!(target instanceof Living)) return;
    const firer = this.firer;
    if (!(firer instanceof Living)) return target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
    if (bounties.has(target)) return;
    bounties.set(target, firer);
    target.toChat(`<span class='boldnotice'>You hear something behind you talking...</span> <span class='notice'>You have been marked for death by ${e(firer.name)}. If you die, they will be rewarded.</span>`);
    target.playSound("sound/weapons/shotgunpump.ogg", 75);
  }
}
world.events.on("mobDeath", (m: Mob) => {
  if (!(m instanceof Living)) return;
  const hunter = bounties.get(m);
  if (!hunter) return;
  bounties.delete(m);
  if (hunter.destroyed || hunter.stat === Stat.Dead || !hunter.ckey) return;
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
const trapped = new WeakSet<Human>();
export class WipeBolt extends MagicBolt {
  override type = "/obj/item/projectile/magic/wipe";
  override onHit(target: Atom) {
    if (!(target instanceof Human)) return;
    if (trapped.has(target)) return target.visibleMessage(`<span class='warning'>${e(this.name)} vanishes on contact with ${e(target.name)}!</span>`);
    target.toChat("<span class='warning'>Your mind has been opened to possession!</span>");
    void possessionTest(target);
  }
}
export async function possessionTest(m: Human) {
  trapped.add(m);
  let question = `Do you want to play as ${m.realName}?`;
  if (m.job) question += ` Job:${m.job}.`;
  const antag = [...m.antags.values()][0] as { name?: string } | undefined;
  if (antag?.name) question += ` Status:${antag.name}.`;
  const candidates = await pollGhosts(question, 10);
  if (m.destroyed || m.stat === Stat.Dead || !candidates.length) {
    trapped.delete(m);
    return false;
  }
  const ghost = pick(candidates);
  const owner = [...world.players].find((p) => p.mob === m) ?? null;
  m.toChat("You have been noticed by a ghost, and it has possessed you!");
  // The previous owner hangs on as a figment of the new host's imagination
  const friend = world.spawn<ImaginaryFriend>("/mob/camera/imaginary_friend", m.getTurf());
  friend.owner = m;
  friend.name = friend.realName = `${m.realName}?`;
  friend.desc = "The previous host of this body.";
  friend.icon = "icons/mob/lavaland/lavaland_monsters.dmi";
  friend.iconState = "curseblob";
  friend.copied = [];
  const oldGhost = ghost.mob;
  ghost.setMob(m);
  if (oldGhost && oldGhost !== m && oldGhost.isType("/mob/dead")) oldGhost.qdel();
  if (owner) {
    owner.setMob(friend);
    friend.toChat("<span class='notice'><b>You have managed to hold on as a figment of the new host's imagination!</b></span>");
    friend.toChat("<span class='notice'>All hope is lost for you, but at least you may interact with your host. You do not have to be loyal to them.</span>");
    friend.toChat("<span class='notice'>You cannot directly influence the world around you, but you can see what the host cannot.</span>");
  } else friend.qdel();
  log(LogCategory.Attack, `${ghost.ckey} possessed ${owner?.ckey ?? "npc"}/${m.realName} with a bolt of possession`);
  return true;
}

registerType("/obj/item/projectile/magic/bounty", BountyBolt);
registerType("/obj/item/projectile/magic/wipe", WipeBolt);
