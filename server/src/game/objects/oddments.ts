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
import { Item, type AttackType } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Structure, Chair } from "./structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Crayon } from "../items/crayons";
import { namesFile } from "../strings";
import { registerUI } from "../ui";
import { pick, prob, rand } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);

// ---- the AI's foam dispenser ----
export class AiSlipper extends Machinery {
  override type = "/obj/machinery/ai_slipper";
  uses = 20;
  cooldownTime = 100;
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
    if (world.time < this.readyAt) return user.toChat(`<span class='warning'>${e(this.name)} cannot be activated for <b>${Math.ceil((this.readyAt - world.time) / 10)} seconds</b>!</span>`), true;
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

// ---- folding chairs ----
/** The chair you can carry: swing it, block with it, set it down again */
export class ChairItem extends Item {
  override type = "/obj/item/chair";
  breakChance = 5;
  hitReactionChance = 50;
  originType(): string {
    return pathOf(resolvedVars(this.type).originType) ?? "/obj/structure/chair";
  }
  override attackSelf(user: Mob) {
    this.plant(user);
  }
  plant(user: Mob) {
    const t = user.getTurf();
    if (!t) return;
    for (const a of t.contents) {
      if (a instanceof Chair) return user.toChat("<span class='danger'>There is already a chair here.</span>");
      if (a.density && !(a as Atom & { flagsBorder?: boolean }).flagsBorder && a !== (user as Atom)) return user.toChat("<span class='danger'>There is already something here.</span>");
    }
    user.visibleMessage(`<span class='notice'>${e(user.name)} rights the ${e(this.name)}.</span>`, `<span class='notice'>You right the ${e(this.name)}.</span>`);
    const c = world.spawn<Chair>(this.originType(), t);
    c.dir = user.dir;
    this.qdel();
  }
  /** Bits of it come off when it breaks */
  smash() {
    const v = resolvedVars(this.originType()) as { buildstacktype?: unknown; buildstackamount?: number };
    const stack = pathOf(v.buildstacktype);
    const left = Number(v.buildstackamount ?? 1) - 1;
    if (stack && typeExists(stack) && left > 0) for (let i = 0; i < left; i++) world.spawn(stack, this.getTurf());
    else world.spawn("/obj/item/stack/rods", this.getTurf());
    this.qdel();
  }
  /** hit_reaction(): fend off fists */
  override hitReaction(owner: Mob, _hitby: Atom, attackText: string, _finalBlockChance: number, _damage: number, attackType: AttackType): boolean {
    if (attackType === "unarmed" && prob(this.hitReactionChance)) {
      owner.visibleMessage(`<span class='danger'>${e(owner.name)} fends off ${attackText} with ${e(this.name)}!</span>`);
      return true;
    }
    return false;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !prob(this.breakChance)) return;
    this.chairBreaks(target, user);
  }
  override attack(target: Mob, user: Mob) {
    super.attack(target, user);
    if (prob(this.breakChance) && !this.destroyed) this.chairBreaks(target, user);
  }
  chairBreaks(target: Atom, user: Mob) {
    user.visibleMessage(`<span class='danger'>${e(user.name)} smashes the ${e(this.name)} to pieces against ${e(target.name)}</span>`);
    if (target instanceof Living && target.isType("/mob/living/carbon") && target.health < target.maxHealth * 0.5) target.paralyze(20);
    this.smash();
  }
}
/** Drag a chair onto yourself to pick it up */
world.events.on("mouseDropOnto", (from: Atom, to: Atom, user: Mob, out: { handled: boolean }) => {
  if (!(from instanceof Chair) || to !== user || !user.adjacent(from) || !(user instanceof Human)) return;
  const item = pathOf(resolvedVars(from.type).itemChair);
  if (!item || !typeExists(item) || from.buckledMobs.length) return;
  out.handled = true;
  if (user.held.every((h) => h)) return user.toChat("<span class='warning'>You need a free hand!</span>");
  user.visibleMessage(`<span class='notice'>${e(user.name)} grabs ${e(from.name)}.</span>`, `<span class='notice'>You grab ${e(from.name)}.</span>`);
  const c = world.spawn<Item>(item, from.getTurf());
  user.putInHands(c);
  from.qdel();
});

// ---- shooting targets ----
export class Target extends Item {
  override type = "/obj/item/target";
  hp = 1800;
  stake: TargetStake | null = null;
  holes: { state: string; px: number; py: number; dir: number }[] = [];
  override buildOverlays() {
    return this.holes.map((h) => ({ icon: "icons/effects/effects.dmi", state: h.state, px: h.px, py: h.py, dir: h.dir, layer: 0.5 }));
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("welder")) {
      this.holes = [];
      this.updateIcon();
      user.toChat(`<span class='notice'>You slice off ${e(this.name)}'s uneven chunks of aluminium and scorch marks.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.stake) {
      this.stake.removeTarget(user);
      return true;
    }
    return super.attackHand(user);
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
  override qdel() {
    if (this.stake) this.stake.target = null;
    super.qdel();
  }
}
export class TargetStake extends Structure {
  override type = "/obj/structure/target_stake";
  target: Target | null = null;
  override attackBy(item: Item, user: Mob) {
    if (this.target || !(item instanceof Target)) return super.attackBy(item, user);
    if (!user.transferItemTo(item, this.getTurf()!)) return true;
    this.target = item;
    item.stake = this;
    item.density = true;
    item.anchored = true;
    this.density = true;
    user.toChat("<span class='notice'>You slide the target into the stake.</span>");
    return true;
  }
  override attackHand(user: Mob) {
    if (this.target) {
      this.removeTarget(user);
      return true;
    }
    return super.attackHand(user);
  }
  removeTarget(user: Mob) {
    const t = this.target;
    if (!t) return;
    t.stake = null;
    t.density = false;
    t.anchored = false;
    this.target = null;
    this.density = false;
    user.putInHands(t);
    user.toChat("<span class='notice'>You take the target out of the stake.</span>");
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
    void user.doAfter(10, this).then((ok) => {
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
registerType("/obj/item/chair", ChairItem);
registerType("/obj/item/target", Target);
registerType("/obj/structure/target_stake", TargetStake);
registerType("/obj/item/cardboard_cutout", CardboardCutout);
