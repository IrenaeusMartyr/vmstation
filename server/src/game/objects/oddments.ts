// Odds and ends found around the station. Ported from game/machinery/ai_slipper.dm, beds_chairs/chair.dm (the
// folded chair item), items/shooting_range.dm and structures/target_stake.dm, and items/cardboard_cutouts.dm.
//
// The AI's foam dispensers squirt slippery foam on command. Chairs fold up into something to swing at people (and
// smash), and set back down where you stand. Shooting targets on their stakes collect scorch marks and dents until
// they fall apart. Cardboard cutouts can be crayoned into a convincing-ish crewmember, and pushed over
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Structure } from "./structures";
import { Crayon } from "../items/crayons";
import { namesFile } from "../strings";
import { registerUI } from "../ui";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;

// ---- the AI's foam dispenser ----
export class AiSlipper extends Machinery {
  override type = "/obj/machinery/ai_slipper";
  uses = 20;
  cooldownTime = 10000;
  readyAt = 0;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It has <b>${this.uses}</b> uses of foam remaining.</span>`);
    return out;
  }
  override updateIconState() {
    this.iconState = this.stat & (NOPOWER | BROKEN) || world.time < this.readyAt || !this.uses ? "ai-slipper0" : "ai-slipper1";
  }
  override attackHand(user: Mob) {
    return this.interact(user);
  }
  /** The AI clicks it */
  override attackAI(user: Mob) {
    this.interact(user);
    return true;
  }
  interact(user: Mob) {
    if (!this.allowed(user)) return user.toChat("<span class='danger'>Access denied.</span>"), true;
    if (!this.uses) return user.toChat(`<span class='warning'>${e(this.name)} is out of foam and cannot be activated!</span>`), true;
    if (world.time < this.readyAt) return user.toChat(`<span class='warning'>${e(this.name)} cannot be activated for <b>${Math.ceil((this.readyAt - world.time) / 1000)} seconds</b>!</span>`), true;
    world.spawn("/obj/effect/particle_effect/foam", this.getTurf());
    this.uses--;
    user.toChat(`<span class='notice'>You activate ${e(this.name)}. It now has <b>${this.uses}</b> uses of foam remaining.</span>`);
    log(LogCategory.Game, `${user.userkey} activated a foam dispenser at ${this.x},${this.y},${this.z}`);
    this.readyAt = world.time + this.cooldownTime;
    this.updateIcon();
    this.addTimer(() => this.updateIcon(), this.cooldownTime);
    return true;
  }
}

// ---- shooting targets ----
const OBJ_LAYER = 3;
export class Target extends Item {
  override type = "/obj/item/target";
  hp = 1800;
  /** pinnedLoc */
  stake: TargetStake | null = null;
  holes: { state: string; px: number; py: number; dir: number }[] = [];
  override buildOverlays() {
    return this.holes.map((h) => ({ icon: "icons/effects/effects", state: h.state, px: h.px, py: h.py, dir: h.dir, layer: 0.5 }));
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("welder")) {
      return item.useTool(this, user, 0, 40).then((ok) => {
        if (!ok) return true;
        this.holes = [];
        this.updateIcon();
        user.toChat(`<span class='notice'>You slice off ${e(this.name)}'s uneven chunks of aluminium and scorch marks.</span>`);
        return true;
      });
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    // It comes out of the stake before it can be picked up
    if (this.stake) {
      this.stake.removeTarget(user);
      return true;
    }
    return super.attackHand(user);
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.stake?.forceMove(this.loc);
  }
  override bulletAct(P: Projectile): BulletAct | false {
    // If it's a foam dart, don't bother with any of this other shit
    if (P.isType("/obj/item/projectile/bullet/reusable")) return P.onHit(this, 0);
    // really ugly way of coding "sometimes offset P.p_x!"
    const pX = P.pX + pick([0, 0, 0, 0, 0, -1, 1]);
    const pY = P.pY + pick([0, 0, 0, 0, 0, -1, 1]);
    if (P.original === this && this.holes.length <= 35) {
      this.hp -= P.damage;
      if (this.hp <= 0) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} breaks into tiny pieces and collapses!</span>`);
        this.qdel();
      }
      let state = "dent";
      if (!P.isType("/obj/item/projectile/bullet")) state = P.damage >= 20 || P.isType("/obj/item/projectile/beam/practice") ? "scorch" : "light_scorch";
      // offset correction
      this.holes.push({ state, px: pX - 1, py: pY - 1, dir: pick([1, 2, 4, 8]) });
      this.updateIcon();
      return BulletAct.Hit;
    }
    return BulletAct.ForcePierce;
  }
  override destroy() {
    this.stake?.unpin();
    super.destroy();
  }
}
/** /obj/item/target/clown: honks when hit */
export class ClownTarget extends Target {
  override type = "/obj/item/target/clown";
  override bulletAct(P: Projectile): BulletAct | false {
    const result = super.bulletAct(P);
    this.playSound("sound/items/bikehorn.ogg", 50, true);
    return result;
  }
}
export class TargetStake extends Structure {
  override type = "/obj/structure/target_stake";
  override canBuckle = true;
  override buckleLying = 0;
  /** pinned_target */
  target: Target | null = null;
  override destroy() {
    const T = this.target;
    if (T) {
      T.stake = null;
      T.density = false;
    }
    super.destroy();
  }
  private handleDensity() {
    this.density = this.hasBuckledMobs() || !!this.target;
  }
  /** nullPinnedTarget() */
  unpin() {
    this.target = null;
    this.handleDensity();
  }
  override postBuckleMob(_M: Mob) {
    this.handleDensity();
  }
  override postUnbuckleMob(_M: Mob) {
    this.handleDensity();
  }
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    this.target?.forceMove(this.loc);
  }
  override attackBy(item: Item, user: Mob) {
    if (this.target || !(item instanceof Target) || !user.transferItemTo(item, this.getTurf()!)) return true;
    this.target = item;
    item.stake = this;
    item.density = true;
    item.layer = OBJ_LAYER + 0.01;
    this.handleDensity();
    user.toChat("<span class='notice'>You slide the target into the stake.</span>");
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (this.target) this.removeTarget(user);
    return !!this.target;
  }
  removeTarget(user: Mob) {
    const T = this.target;
    if (!T) return;
    T.layer = OBJ_LAYER;
    T.stake = null;
    T.density = false;
    this.unpin();
    T.forceMove(user.getTurf());
    if (user.isType("/mob/living/carbon/human")) {
      if (user.getActiveHeld()) return;
      user.putInHands(T);
    }
    user.toChat("<span class='notice'>You take the target out of the stake.</span>");
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    return this.target ? this.target.bulletAct(P) : super.bulletAct(P, defZone);
  }
}

// ---- cardboard cutouts ----
const LOOKS: Record<string, () => [string, string, string]> = {
  Assistant: () => [`${pick(namesFile("first_male"))} ${pick(namesFile("last"))}`, "A cardboat cutout of an assistant.", "cutout_greytide"],
  Clown: () => [pick(namesFile("clown")), "A cardboard cutout of a clown. You get the feeling that it should be in a corner.", "cutout_clown"],
  Mime: () => [pick(namesFile("mime")), "...(A cardboard cutout of a mime.)", "cutout_mime"],
  Traitor: () => [pick(["Unknown", "Captain"]), "A cardboard cutout of a traitor.", "cutout_traitor"],
  "Nuke Op": () => [pick(["Unknown", "COMMS", "Telecomms", "AI", "stealthy op", "STEALTH", "sneakybeaky", "MEDIC", "Medic"]), "A cardboard cutout of a nuclear operative.", "cutout_fluke"],
  Cultist: () => ["Unknown", "A cardboard cutout of a cultist.", "cutout_cultist"],
  "Clockwork Cultist": () => [`${pick(namesFile("first_male"))} ${pick(namesFile("last"))}`, "A cardboard cutout of a servant of Ratvar.", "cutout_servant"],
  Revolutionary: () => ["Unknown", "A cardboard cutout of a revolutionary.", "cutout_viva"],
  Wizard: () => [`${pick(namesFile("wizardfirst"))}, ${pick(namesFile("wizardsecond"))}`, "A cardboard cutout of a wizard.", "cutout_wizard"],
  Shadowling: () => ["Unknown", "A cardboard cutout of a shadowling.", "cutout_shadowling"],
  Xenomorph: () => [`alien hunter (${rand(1, 999)})`, "A cardboard cutout of a xenomorph.", "cutout_fukken_xeno"],
  "Xenomorph Maid": () => [`lusty xenomorph maid (${rand(1, 999)})`, "A cardboard cutout of a xenomorph maid.", "cutout_lusty"],
  Swarmer: () => [`Swarmer (${rand(1, 999)})`, "A cardboard cutout of a swarmer.", "cutout_swarmer"],
  "Ash Walker": () => [pick(namesFile("lizard_male")), "A cardboard cutout of an ash walker.", "cutout_free_antag"],
  "Deathsquad Officer": () => [pick(namesFile("death_commando")), "A cardboard cutout of a death commando.", "cutout_deathsquad"],
  Ian: () => ["Ian", "A cardboard cutout of the HoP's beloved corgi.", "cutout_ian"],
  "Slaughter Demon": () => ["slaughter demon", "A cardboard cutout of a slaughter demon.", "daemon"],
  "Laughter Demon": () => ["laughter demon", "A cardboard cutout of a laughter demon.", "bowmon"],
  "Private Security Officer": () => ["Private Security Officer", "A cardboard cutout of a private security officer.", "cutout_ntsec"],
};
export class CardboardCutout extends Item {
  override type = "/obj/item/cardboard_cutout";
  pushedOver = false;
  /** Deceptive ones look like the real thing, not a discoloured copy */
  deceptive = false;
  pendingCrayon: Crayon | null = null;
  override attackHand(user: Mob) {
    if (user.intent === "help" || this.pushedOver) return super.attackHand(user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} pushes over ${e(this.name)}!</span>`, `<span class='danger'>You push over ${e(this.name)}!</span>`);
    this.playSound("sound/weapons/genhit.ogg", 50, true);
    this.pushOver();
    return true;
  }
  pushOver() {
    const v = resolvedVars(this.type) as { name?: string; desc?: string };
    this.name = v.name ?? "cardboard cutout";
    this.desc = `${v.desc ?? ""} It's been pushed over.`;
    this.iconState = "cutout_pushed_over";
    this.color = null;
    this.pushedOver = true;
  }
  override attackSelf(user: Mob) {
    if (!this.pushedOver) return;
    user.toChat(`<span class='notice'>You right ${e(this.name)}.</span>`);
    const v = resolvedVars(this.type) as { desc?: string; iconState?: string };
    this.desc = v.desc ?? this.desc;
    this.iconState = v.iconState ?? "cutout_basic";
    this.pushedOver = false;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Crayon) {
      if (this.pushedOver) return user.toChat(`<span class='warning'>Right ${e(this.name)} first!</span>`), true;
      if (item.isCapped) return user.toChat("<span class='warning'>Take the cap off first!</span>"), true;
      if (item.checkEmpty(user)) return true;
      this.pendingCrayon = item;
      user.client?.openWindow({ id: `picker:cutout${this.id}`, kind: "picker", title: "26th Century Deception", width: 280, height: 420, data: { ui: "cutout", action: "look", arg: "look", extra: { c: this.id }, options: Object.keys(LOOKS).map((k) => ({ id: k, name: k })) } });
      return true;
    }
    if (item.force) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} hits ${e(this.name)} with ${e(item.name)}!</span>`, `<span class='danger'>You hit ${e(this.name)} with ${e(item.name)}!</span>`);
      if (prob(item.force)) this.pushOver();
    } else this.playSound("sound/weapons/tap.ogg", 30, true);
    return true;
  }
  override bulletAct(P: Projectile): BulletAct | false {
    if (P.isType("/obj/item/projectile/bullet/reusable")) P.onHit(this, 0);
    this.visibleMessage(`<span class='danger'>${e(this.name)} is hit by ${e(P.name)}!</span>`);
    this.playSound("sound/weapons/slice.ogg", 50, true);
    if (prob(P.damage)) this.pushOver();
    return BulletAct.Hit;
  }
  restyle(look: string, user: Mob) {
    const make = LOOKS[look];
    const c = this.pendingCrayon;
    if (!make || !c || c.destroyed || this.pushedOver) return;
    void user.doAfter(1000, this).then((ok) => {
      if (!ok || this.destroyed) return;
      c.useCharges(user, 1);
      c.checkEmpty(user);
      const [name, desc, state] = make();
      this.name = name;
      this.desc = desc;
      this.iconState = state;
      if (!this.deceptive) this.color = "#FFD7A7";
      user.visibleMessage(`<span class='notice'>${e(user.name)} gives ${e(this.name)} a new look.</span>`, `<span class='notice'>Voila! You give ${e(this.name)} a new look.</span>`);
    });
  }
}
registerUI("cutout", (p, _a, params) => {
  const c = world.get(Number(params.c));
  if (c instanceof CardboardCutout && p.mob?.adjacent(c)) c.restyle(String(params.look), p.mob);
});

registerType("/obj/machinery/ai_slipper", AiSlipper);
registerType("/obj/item/target", Target);
registerType("/obj/item/target/clown", ClownTarget);
registerType("/obj/structure/target_stake", TargetStake);
registerType("/obj/item/cardboard_cutout", CardboardCutout);
