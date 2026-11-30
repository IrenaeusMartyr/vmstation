// Limbs and dismemberment. Ported (simplified) from modules/surgery/bodyparts. sharp weapons on a badly
// hurt limb, or a big explosion, can take an arm, a leg or (oof) the head off. A missing arm can't hold
// anything, missing legs slow you down (no legs = crawling), no head = dead. limb attachment surgery
// sticks a limb back on, organic or robotic
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "./human";
import { organs, ORGAN_ZONE } from "../medical/organs";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

export const LIMBS = ["head", "l_arm", "r_arm", "l_leg", "r_leg"] as const;
const LIMB_NAME: Record<string, string> = { head: "head", l_arm: "left arm", r_arm: "right arm", l_leg: "left leg", r_leg: "right leg" };
/** Which hand index each arm holds */
const ARM_HAND: Record<string, number> = { l_arm: 0, r_arm: 1 };

export class Bodypart extends Item {
  override type = "/obj/item/bodypart";
  /** Whose it was, for flavour */
  ownerName = "";
  get limb(): string | null {
    const m = this.type.match(/^\/obj\/item\/bodypart\/(head|l_arm|r_arm|l_leg|r_leg)/);
    return m ? m[1] : null;
  }
  get robotic() {
    return this.type.includes("/robot");
  }
}

export function dismember(h: Human, limb: string, cause: string) {
  if (!LIMBS.includes(limb as never) || h.missingLimbs.has(limb)) return;
  const t = h.getTurf();
  h.missingLimbs.add(limb);
  const wasRobotic = h.roboticLimbs.delete(limb);
  // Drop whatever that hand was holding
  if (limb in ARM_HAND) {
    const held = h.held[ARM_HAND[limb]];
    if (held) h.dropItem(held);
  }
  const part = world.spawn<Bodypart>(`/obj/item/bodypart/${limb}${wasRobotic ? "/robot" : ""}`, t);
  part.name = `${h.realName}'s ${LIMB_NAME[limb]}`;
  part.ownerName = h.realName;
  if (limb === "head") {
    // The brain and friends go with the head
    for (const o of organs(h)) if (ORGAN_ZONE[o.slot] === "head") o.forceMove(part);
    if (h.stat !== Stat.Dead) h.death();
  }
  h.visibleMessage(`<span class='danger'><b>${escapeHtml(h.name)}'s ${LIMB_NAME[limb]} is ${cause}!</b></span>`);
  h.playSound("sound/effects/splat.ogg", 60, true);
  if (t) world.spawn("/obj/effect/decal/cleanable/blood", t);
  h.updateIcon();
  h.updateHud();
  log(LogCategory.Attack, `${h.ckey ?? "npc"}/${h.realName} lost their ${limb} (${cause})`);
}

export function attachLimb(h: Human, part: Bodypart, user: Mob | null) {
  const limb = part.limb;
  if (!limb || !h.missingLimbs.has(limb)) return false;
  user?.unequip(part, true);
  // A head brings its brain back (good luck with the defib)
  for (const c of [...part.contents]) c.forceMove(h);
  h.missingLimbs.delete(limb);
  if (part.robotic) h.roboticLimbs.add(limb);
  part.qdel();
  h.updateIcon();
  return true;
}

// sharp things chop. Only when the target's already pretty beat up, and only sometimes
world.events.on("meleeHit", (target: Atom, item: Item, user: Mob, zone: string) => {
  if (!(target instanceof Human)) return;
  const limb = zone === "eyes" || zone === "mouth" ? "head" : zone;
  if (!LIMBS.includes(limb as never)) return;
  const sharp = Number((item as Item & { sharpness?: number }).sharpness ?? 0) > 0;
  if (!sharp || item.force < 15 || target.bruteLoss < 100) return;
  if (prob(limb === "head" ? (item.force - 10) / 3 : item.force - 10)) dismember(target, limb, "sliced clean off");
});

// Big booms goodbye things off
world.events.on("mobExploded", (m: Atom, severity: number) => {
  if (!(m instanceof Human) || m.destroyed || severity > 2) return;
  for (const limb of ["l_arm", "r_arm", "l_leg", "r_leg"]) if (prob(severity === 1 ? 50 : 15)) dismember(m, limb, "blown off");
});

/** No legs = slow, robot legs = a bit faster than nothing */
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  const legs = ["l_leg", "r_leg"].filter((l) => !h.missingLimbs.has(l)).length;
  if (legs === 1) out.delay += 2;
  if (legs === 0) out.delay += 6;
});

/** No arm, no holding stuff with that hand */
world.events.on("tryPutInHand", (h: Mob, hand: number, result: { blocked: boolean }) => {
  if (!(h instanceof Human)) return;
  const arm = hand === 0 ? "l_arm" : "r_arm";
  if (h.missingLimbs.has(arm)) result.blocked = true;
});

world.events.on("healthScan", (m: Atom, lines: string[]) => {
  if (!(m instanceof Human)) return;
  if (m.missingLimbs.size) lines.push(`<span class='danger'>Missing limbs: ${[...m.missingLimbs].map((l) => LIMB_NAME[l]).join(", ")}.</span>`);
  if (m.roboticLimbs.size) lines.push(`<span class='notice'>Prosthetics: ${[...m.roboticLimbs].map((l) => LIMB_NAME[l]).join(", ")}.</span>`);
});

registerType("/obj/item/bodypart", Bodypart);
