// Limbs and dismemberment. Ported (simplified) from modules/surgery/bodyparts. sharp weapons on a badly
// hurt limb, or a big explosion, can take an arm, a leg or (oof) the head off. A missing arm can't hold
// anything, missing legs slow you down (no legs = crawling), no head = dead. limb attachment surgery
// sticks a limb back on, organic or robotic
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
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
  /** The augment style icon a robotic limb is drawn from (the augment manipulator sets it) */
  augIcon: string | null = null;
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
  const augIcon = h.augIcons.get(limb) ?? null;
  h.augIcons.delete(limb);
  // Drop whatever that hand was holding
  if (limb in ARM_HAND) {
    const held = h.held[ARM_HAND[limb]];
    if (held) h.dropItem(held);
  }
  const part = world.spawn<Bodypart>(`/obj/item/bodypart/${limb}${wasRobotic ? "/robot" : ""}`, t);
  part.name = `${h.realName}'s ${LIMB_NAME[limb]}`;
  part.ownerName = h.realName;
  if (augIcon) part.augIcon = part.icon = augIcon;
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
  if (part.robotic && part.augIcon) h.augIcons.set(limb, part.augIcon);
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

// ---- per-limb damage and disabled limbs (bodyparts.dm update_disabled) ----
// The total damage stays the mob's own bruteLoss/fireLoss. Each limb remembers the aimed damage it took; damage
// that wasn't aimed anywhere (gas, toxins turning to brute...) is shared out evenly, and healing shrinks every
// limb's share in proportion
const PARTS = ["head", "chest", "l_arm", "r_arm", "l_leg", "r_leg"] as const;
const MAX_DAMAGE: Record<string, number> = { head: 200, chest: 200, l_arm: 50, r_arm: 50, l_leg: 50, r_leg: 50 };
const ZONE_PART: Record<string, string> = { eyes: "head", mouth: "head", groin: "chest", l_hand: "l_arm", r_hand: "r_arm", l_foot: "l_leg", r_foot: "r_leg" };
const EASY_LIMB_DISABLE = Trait.EasyLimbDisable;
type LimbRecord = Record<string, { brute: number; burn: number }>;
const records = new WeakMap<Human, LimbRecord>();
const disabledLimbs = new WeakMap<Human, Set<string>>();
function record(h: Human): LimbRecord {
  let r = records.get(h);
  if (!r) records.set(h, (r = Object.fromEntries(PARTS.map((p) => [p, { brute: 0, burn: 0 }]))));
  return r;
}
/** A limb's damage right now: its aimed share plus an even cut of the rest */
export function limbDamage(h: Human, part: string): { brute: number; burn: number } {
  const r = record(h);
  const present = PARTS.filter((p) => !h.missingLimbs.has(p));
  const out = { brute: 0, burn: 0 };
  for (const kind of ["brute", "burn"] as const) {
    const total = kind === "brute" ? h.bruteLoss : h.fireLoss;
    let aimed = 0;
    for (const p of present) aimed += r[p][kind];
    // Healed below what was aimed: everyone's share shrinks together
    if (aimed > total && aimed > 0) {
      for (const p of PARTS) r[p][kind] *= total / aimed;
      aimed = total;
    }
    if (h.missingLimbs.has(part)) continue;
    out[kind] = r[part][kind] + (total - aimed) / Math.max(1, present.length);
  }
  return out;
}
Human.limbBrute = (h, part) => limbDamage(h, part).brute;
/** bodypart/heal_damage(): heal one limb, returns whether anything was healed */
export function healLimb(h: Human, part: string, brute: number, burn: number): boolean {
  const now = limbDamage(h, part);
  const r = record(h)[part];
  const b = Math.min(brute, now.brute), f = Math.min(burn, now.burn);
  if (!r || (b <= 0 && f <= 0)) return false;
  r.brute = Math.max(0, r.brute - b);
  r.burn = Math.max(0, r.burn - f);
  if (b > 0) h.adjustBruteLoss(-b);
  if (f > 0) h.adjustFireLoss(-f);
  return true;
}
/** item_heal_robotic(): cable coils mend burnt wiring and welders mend dents on the robotic part being aimed at */
export function itemHealRobotic(H: Human, user: Mob, bruteHeal: number, burnHeal: number): boolean {
  const part = checkZoneOf(user.zoneSelected);
  if (part === "chest" || H.missingLimbs.has(part) || !H.roboticLimbs.has(part)) return false;
  const name = LIMB_NAME[part] ?? part;
  const dents = bruteHeal > burnHeal;
  const dmg = limbDamage(H, part);
  if ((bruteHeal > 0 && dmg.brute > 0) || (burnHeal > 0 && dmg.burn > 0)) {
    healLimb(H, part, bruteHeal, burnHeal);
    user.visibleMessage(`${escapeHtml(user.name)} has fixed some of the ${dents ? "dents on" : "burnt wires in"} ${escapeHtml(H.name)}'s ${name}.`, `<span class='notice'>You fix some of the ${dents ? "dents on" : "burnt wires in"} ${H === user ? "your" : `${escapeHtml(H.name)}'s`} ${name}.</span>`);
    return true;
  }
  user.toChat(`<span class='warning'>The ${name} is already in good condition!</span>`);
  return false;
}
/** check_zone() */
function checkZoneOf(z: string): string {
  const map: Record<string, string> = { eyes: "head", mouth: "head", groin: "chest", l_hand: "l_arm", r_hand: "r_arm", l_foot: "l_leg", r_foot: "r_leg" };
  return map[z] ?? z;
}
export function isLimbDisabled(h: Human, part: string) {
  return disabledLimbs.get(h)?.has(part) ?? false;
}
/** is_disabled(): past max damage (60% of it with frail bones), and it stays useless until it's back under half */
function updateDisabled(h: Human) {
  let set = disabledLimbs.get(h);
  if (!set) disabledLimbs.set(h, (set = new Set()));
  for (const part of ["l_arm", "r_arm", "l_leg", "r_leg"]) {
    if (h.missingLimbs.has(part)) {
      set.delete(part);
      continue;
    }
    const d = limbDamage(h, part);
    const dmg = d.brute + d.burn;
    const max = MAX_DAMAGE[part];
    const was = set.has(part);
    let now = dmg >= max || (h.traits.has(EASY_LIMB_DISABLE) && dmg >= max * 0.6);
    if (was && !now) now = dmg > max * 0.5; // Inertia: a scratch healed doesn't bring it straight back
    if (now === was) continue;
    if (now) {
      set.add(part);
      h.toChat(`<span class='userdanger'>Your ${LIMB_NAME[part]} ${part.includes("arm") ? "goes limp" : "gives out"}!</span>`);
      if (part in ARM_HAND) {
        const held = h.held[ARM_HAND[part]];
        if (held) h.dropItem(held);
      }
    } else {
      set.delete(part);
      h.toChat(`<span class='notice'>You can feel your ${LIMB_NAME[part]} again.</span>`);
    }
    h.updateHud();
  }
}
world.events.on("damageApplied", (m: Atom, kind: string, dmg: number, zone: string | null) => {
  if (!(m instanceof Human)) return;
  if ((kind === "brute" || kind === "burn" || kind === "fire") && zone) {
    const part = ZONE_PART[zone] ?? zone;
    if ((PARTS as readonly string[]).includes(part) && !m.missingLimbs.has(part)) {
      // A limb soaks no more than it can hold; the rest of the hit still counts against the body
      const r = record(m)[part];
      const k = kind === "brute" ? "brute" : "burn";
      r[k] = Math.min(MAX_DAMAGE[part], r[k] + dmg);
    }
  }
  updateDisabled(m);
});
// Healing over time (or a toxin turning into brute) can change things between hits
world.events.on("lifeEnvironment", (m: Atom) => m instanceof Human && updateDisabled(m));
/** A disabled leg drags like a missing one */
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  const usable = ["l_leg", "r_leg"].filter((l) => !h.missingLimbs.has(l)).length;
  const limp = ["l_leg", "r_leg"].filter((l) => isLimbDisabled(h, l)).length;
  if (!limp) return;
  // Count only the difference from what missing legs already cost
  const delay = (n: number) => (n === 1 ? 2 : n === 0 ? 6 : 0);
  out.delay += delay(usable - limp) - delay(usable);
});
world.events.on("tryPutInHand", (h: Mob, hand: number, result: { blocked: boolean }) => {
  if (h instanceof Human && isLimbDisabled(h, hand === 0 ? "l_arm" : "r_arm")) result.blocked = true;
});
world.events.on("healthScan", (m: Atom, lines: string[]) => {
  if (!(m instanceof Human)) return;
  const hurt: string[] = [];
  for (const p of PARTS) {
    if (m.missingLimbs.has(p)) continue;
    const d = limbDamage(m, p);
    if (d.brute + d.burn < 1) continue;
    hurt.push(`${p === "chest" ? "chest" : LIMB_NAME[p]}: <font color='red'>${Math.round(d.brute)}</font>/<font color='#FF8000'>${Math.round(d.burn)}</font>${isLimbDisabled(m, p) ? " <span class='danger'>(disabled)</span>" : ""}`);
  }
  if (hurt.length) lines.push(`<span class='info'>Localized damage, brute/burn:</span><br>${hurt.join("<br>")}`);
});

registerType("/obj/item/bodypart", Bodypart);
