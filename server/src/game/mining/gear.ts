// Mining odds and ends. Ported from modules/mining/equipment/{lazarus_injector,wormhole_jaunter,goliath_hide}.dm and
// datums/components/armor_plate.dm.
//
// The lazarus injector brings a dead animal back as your friend (an EMP'd one makes it loyal to you alone and
// vicious to everything else). The wormhole jaunter rips open a rough tunnel to a random beacon on the station, and
// worn on the belt it saves you from falling into a chasm. Goliath hide plates strap onto explorer suits, mining
// hardsuits and Ripleys for extra armour
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Obj } from "../../engine/obj";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { SimpleAnimal, HostileAnimal, RetaliateAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Portal, tryMoveAdjacent } from "../effects/portals";
import { Stack } from "../items/items";
import { pick, prob } from "../util";
import { log, LogCategory } from "../../log";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

// ---- lazarus injector ----
export class LazarusInjector extends Item {
  override type = "/obj/item/lazarus_injector";
  loaded = true;
  malfunctioning = false;
  /** SENTIENCE_ORGANIC: no reviving bosses or robots */
  reviveType = 1;
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!this.loaded || !proximity || !(target instanceof Living)) return;
    if (!(target instanceof SimpleAnimal)) return user.toChat(`<span class='info'>${e(this.name)} is only effective on lesser beings.</span>`);
    const kind = Number((resolvedVars(target.type) as { sentienceType?: number }).sentienceType ?? 1);
    if (kind !== this.reviveType) return user.toChat(`<span class='info'>${e(this.name)} does not work on this sort of creature.</span>`);
    if (target.stat !== Stat.Dead) return user.toChat(`<span class='info'>${e(this.name)} is only effective on the dead.</span>`);
    target.faction = ["neutral"];
    target.revive(true);
    if (target instanceof HostileAnimal) {
      target.target = null;
      if (this.malfunctioning) {
        // Loyal to whoever revived it, and it turns on its own kind
        target.faction.push("lazarus", `ref_${user.id}`);
        if (target instanceof RetaliateAnimal) target.attackSame = 1;
        (target as HostileAnimal & { lazarusMaster?: Mob }).lazarusMaster = user;
        log(LogCategory.Game, `${user.ckey} revived hostile mob ${target.name} with a malfunctioning lazarus injector`);
      } else if (target instanceof RetaliateAnimal) target.attackSame = 0;
    }
    this.loaded = false;
    user.visibleMessage(`<span class='notice'>${e(user.name)} injects ${e(target.name)} with ${e(this.name)}, reviving it.</span>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "lazarus_injector", 1, target.type);
    this.playSound("sound/effects/refill.ogg", 50, true);
    this.iconState = "lazarus_empty";
  }
  override empAct(severity: number) {
    super.empAct(severity);
    this.malfunctioning = true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (!this.loaded) out.push(`<span class='info'>${e(this.name)} is empty.</span>`);
    if (this.malfunctioning) out.push(`<span class='info'>The display on ${e(this.name)} seems to be flickering.</span>`);
    return out;
  }
}
// A malfunctioning revival never targets its master (robust_searching with them as a friend)
world.events.on("hostileTargetFilter", (mob: HostileAnimal, candidate: Living, out: { skip: boolean }) => {
  if ((mob as HostileAnimal & { lazarusMaster?: Mob }).lazarusMaster === candidate) out.skip = true;
});

// ---- wormhole jaunter ----
/** /obj/effect/portal/jaunt_tunnel: always gets you somewhere near a beacon, roughly */
export class JauntTunnel extends Portal {
  override type = "/obj/effect/portal/jaunt_tunnel";
  override mechSized = true; // save your ripley
  override innateAccuracyPenalty = 6;

  override teleport(M: Movable, force = false): boolean {
    if (!super.teleport(M, force)) {
      return false;
    }
    // KERPLUNK
    M.playSound("sound/weapons/resonator_blast.ogg", 50, true);
    if (M instanceof Carbon) {
      M.paralyze(60);
      if (M instanceof Human) {
        world.fx({ kind: "shake", duration: 2000 }, M);
        M.addTimer(() => M.vomit(), 20);
      }
    }
    return true;
  }
}
export class WormholeJaunter extends Item {
  override type = "/obj/item/wormhole_jaunter";
  override attackSelf(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} activates the ${e(this.name)}!</span>`);
    SSblackbox.recordFeedback(FeedbackType.Tally, "jaunter", 1, "User");
    this.activate(user, true);
  }
  turfCheck(user: Mob) {
    const t = user.getTurf();
    // No CentCom, no reserved transit space
    if (!t || t.z === 1 || world.level(t.z)?.trait === "transit") {
      user.toChat(`<span class='notice'>You're having difficulties getting the ${e(this.name)} to work.</span>`);
      return false;
    }
    return true;
  }
  destinations() {
    return [...world.atoms.values()].filter((a) => a.isType("/obj/item/beacon") && a.getTurf()?.z === world.stationZ);
  }
  activate(user: Mob, adjacent: boolean) {
    if (!this.turfCheck(user)) return;
    const dests = this.destinations();
    if (!dests.length) return user.toChat(`<span class='notice'>The ${e(this.name)} found no beacons in the world to anchor a wormhole to.</span>`);
    const here = this.getTurf();
    if (!here) return;
    const J = world.spawn<JauntTunnel>("/obj/effect/portal/jaunt_tunnel", here);
    J.setUp(null, 100, null, false, pick(dests).getTurf());
    log(LogCategory.Game, `${user.ckey} opened a jaunt tunnel at ${here.x},${here.y},${here.z}`);
    if (adjacent) {
      tryMoveAdjacent(J);
    }
    this.playSound("sound/effects/sparks4.ogg", 50, true);
    this.qdel();
  }
  wornOnBelt(m: Mob) {
    return (m as Mob & { slots?: Record<string, Item | null> }).slots?.belt === this;
  }
  override empAct(severity: number) {
    super.empAct(severity);
    const m = this.loc as Mob | null;
    if (!m?.isType("/mob") || !this.wornOnBelt(m)) return;
    if (severity === 1 || (severity === 2 && prob(50))) {
      m.visibleMessage(`<span class='warning'>${e(this.name)} overloads and activates!</span>`);
      SSblackbox.recordFeedback(FeedbackType.Tally, "jaunter", 1, "EMP");
      this.activate(m, false);
    }
  }
  /** chasm_react(): on the belt, it pulls you out of a fall */
  chasmReact(user: Mob) {
    if (this.wornOnBelt(user)) {
      user.toChat(`Your ${e(this.name)} activates, saving you from the chasm!`);
      SSblackbox.recordFeedback(FeedbackType.Tally, "jaunter", 1, "Chasm");
      this.activate(user, false);
      return true;
    }
    user.toChat(`${e(this.name)} is not attached to your belt, preventing it from saving you from the chasm. RIP.`);
    return false;
  }
}
world.events.on("chasmFall", (m: Living, out: { saved: boolean }) => {
  const jaunter = (m as Living & { allItems?(): Item[] }).allItems?.().find((i): i is WormholeJaunter => i instanceof WormholeJaunter);
  if (jaunter && jaunter.chasmReact(m)) out.saved = true;
});

// ---- armour plates ----
interface PlateSpec {
  max: number;
  armor: Record<string, number>;
}
const PLATED: [string, PlateSpec][] = [
  ["/obj/mecha/working/ripley", { max: 3, armor: { melee: 10, bullet: 5, laser: 5 } }],
  ["/obj/item/clothing/suit/hooded/explorer", { max: 3, armor: { melee: 10 } }],
  ["/obj/item/clothing/head/hooded/explorer", { max: 3, armor: { melee: 10 } }],
  ["/obj/item/clothing/suit/space/hardsuit/mining", { max: 3, armor: { melee: 10 } }],
  ["/obj/item/clothing/head/helmet/space/hardsuit/mining", { max: 3, armor: { melee: 10 } }],
];
const plateSpec = (o: Atom) => PLATED.find(([p]) => o.isType(p))?.[1] ?? null;
type Plated = Obj & { hidePlates?: number };
const HIDE = "/obj/item/stack/sheet/animalhide/goliath_hide";

world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!item.isType(HIDE) || !(target instanceof Obj)) return;
  const spec = plateSpec(target);
  if (!spec) return;
  out.handled = true;
  const o = target as Plated;
  if ((o.hidePlates ?? 0) >= spec.max) return user.toChat(`<span class='warning'>You can't improve ${e(o.name)} any further!</span>`);
  if (item instanceof Stack) item.use(1);
  else item.qdel();
  o.hidePlates = (o.hidePlates ?? 0) + 1;
  // A copy, so other suits of the same kind keep their own armour
  const armor = { ...(o.armor ?? {}) } as Record<string, number>;
  for (const [k, v] of Object.entries(spec.armor)) armor[k] = (armor[k] ?? 0) + v;
  o.armor = armor as Obj["armor"];
  const mech = o.isType("/obj/mecha");
  user.toChat(`<span class='info'>You strengthen ${e(o.name)}, improving its resistance against ${mech ? "melee, bullet and laser damage" : "melee attacks"}.</span>`);
  o.updateIcon();
});
world.events.on("examineExtra", (target: Atom, _user: Mob, lines: string[]) => {
  const spec = target instanceof Obj ? plateSpec(target) : null;
  if (!spec) return;
  const n = (target as Plated).hidePlates ?? 0;
  if (target.isType("/obj/mecha")) {
    lines.push(n ? (n < spec.max ? `<span class='notice'>Its armor is enhanced with ${n} goliath hide plates.</span>` : "<span class='notice'>It's wearing a fearsome carapace entirely composed of goliath hide plates - its pilot must be an experienced monster hunter.</span>") : "<span class='notice'>It has attachment points for strapping monster hide on for added protection.</span>");
  } else lines.push(n ? `<span class='notice'>It has been strengthened with ${n}/${spec.max} goliath hide plates.</span>` : `<span class='notice'>It can be strengthened with up to ${spec.max} goliath hide plates.</span>`);
});
// A destroyed Ripley drops its plates
world.events.on("objDestroyed", (o: Atom) => {
  if (!o.isType("/obj/mecha")) return;
  const n = (o as Plated).hidePlates ?? 0;
  for (let i = 0; i < n; i++) world.spawn(HIDE, o.getTurf());
});

registerType("/obj/item/lazarus_injector", LazarusInjector);
registerType("/obj/effect/portal/jaunt_tunnel", JauntTunnel);
registerType("/obj/item/wormhole_jaunter", WormholeJaunter);
