// Soulstones, shades and constructs. Ported from modules/antagonists/wizard/equipment/soulstone.dm,
// modules/mob/living/simple_animal/shade.dm and constructs.dm.
//
// A soulstone rips the soul out of someone unconscious (or anyone, on an Offer rune) and holds it as a shade. Let the
// shade out to fight for you, or put the stone into a construct shell and pick its new body: the Juggernaut (slow,
// armoured, walls of force, smashes walls), the Wraith (fast and fragile, shifts through walls), or the Artificer
// (builds walls, floors, soulstones and more shells, and mends other constructs). Harvesters herald Nar'Sie.
// Constructs and shades follow whoever made them, or the cult. Purified stones make angelic constructs instead
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { SimpleAnimal, HostileAnimal } from "../mobs/simple";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Structure } from "../objects/structures";
import { fireProjectile } from "../combat/weapons";
import { beam } from "../effects/beam";
import { dismember } from "../mobs/limbs";
import { pollGhosts } from "../ghost_poll";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick } from "../util";

const e = escapeHtml;
/** These are set by the cult module so this one doesn't depend on it */
export const cultHooks = {
  isCultist: (_m: Mob | null | undefined) => false,
  makeCultist: (_m: Living) => {},
  isSacrificeTarget: (_m: Mob) => false,
};
const isWizard = (m: Mob | null | undefined) => m instanceof Human && m.antags.has("wizard");
const playerOf = (m: Mob) => [...world.players].find((p) => p.mob === m) ?? null;

// ---- the soulstone ----
export class Soulstone extends Item {
  override type = "/obj/item/soulstone";
  usability = false;
  oldShard = false;
  spent = false;
  purified = false;
  canUse(user: Mob) {
    return this.usability || cultHooks.isCultist(user) || isWizard(user);
  }
  shade(): Shade | null {
    return this.contents.find((c): c is Shade => c instanceof Shade) ?? null;
  }
  wasUsed() {
    if (!this.oldShard) return;
    this.spent = true;
    this.name = `dull ${this.name}`;
    this.desc = "A fragment of the legendary treasure known simply as the 'Soul Stone'. The shard lies still, dull and lifeless; whatever spark it once held long extinguished.";
  }
  override pickup(user: Mob) {
    const r = super.pickup(user);
    if (!this.canUse(user)) user.toChat("<span class='danger'>An overwhelming feeling of dread comes over you as you pick up the soulstone. It would be wise to be rid of this quickly.</span>");
    return r;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.canUse(user) || user instanceof Observer) {
      out.push(`<span class='cult'>A soulstone, used to capture ${this.oldShard ? "a soul, either from dead humans" : "souls, either from unconscious or sleeping humans"} or from freed shades.</span>`);
      out.push("<span class='cult'>The captured soul can be placed into a construct shell to produce a construct, or released from the stone as a shade.</span>");
      if (this.spent) out.push("<span class='cult'>This shard is spent; it is now just a creepy rock.</span>");
    }
    return out;
  }
  /** Debilitating pain for anyone not meant to touch it */
  punish(user: Mob) {
    (user as Living).unconscious?.(100);
    user.toChat("<span class='userdanger'>Your body is wracked with debilitating pain!</span>");
  }
  override attack(target: Mob, user: Mob) {
    if (!this.canUse(user)) return this.punish(user);
    if (this.spent) return user.toChat("<span class='warning'>There is no power left in the shard.</span>");
    if (!(target instanceof Human)) return super.attack(target, user);
    if (cultHooks.isCultist(target) && cultHooks.isCultist(user)) return user.toChat("<span class='cultlarge'>\"Come now, do not capture your bretheren's soul.\"</span>");
    if (this.purified && cultHooks.isCultist(user)) return user.toChat("<span class='warning'>Holy magic resides within the stone, you cannot use it.</span>");
    log(LogCategory.Attack, `${user.ckey} used a soulstone on ${target.ckey ?? "npc"}/${target.realName}`);
    void this.captureVictim(target, user);
  }
  override attackSelf(user: Mob) {
    if (!this.canUse(user)) return this.punish(user);
    if (this.purified && cultHooks.isCultist(user)) return user.toChat("<span class='warning'>Holy magic resides within the stone, you cannot use it.</span>");
    this.releaseShades(user);
  }
  releaseShades(user: Mob) {
    const s = this.shade();
    if (!s) return;
    s.traits.delete(Trait.Godmode);
    s.forceMove(user.getTurf());
    if (this.purified) {
      s.iconState = "ghost1";
      s.name = `Purified ${s.name}`;
    }
    this.iconState = this.purified ? "purified_soulstone" : "soulstone";
    this.name = "soulstone shard";
    if (isWizard(user) || this.usability) s.toChat(`<b>You have been released from your prison, but you are still bound to ${e(user.name)}'s will. Help them succeed in their goals at all costs.</b>`);
    else if (cultHooks.isCultist(user)) s.toChat("<b>You have been released from your prison, but you are still bound to the cult's will. Help them succeed in their goals at all costs.</b>");
    this.wasUsed();
  }
  /** transfer_soul("VICTIM"): out of a body that's down (or dead, for old shards) */
  async captureVictim(t: Human, user: Mob) {
    if (cultHooks.isSacrificeTarget(t)) {
      if (cultHooks.isCultist(user)) user.toChat("<span class='cult'><b>\"This soul is mine.</b></span> <span class='cultlarge'>SACRIFICE THEM!\"</span>");
      else user.toChat("<span class='danger'>The soulstone seems to reject this soul.</span>");
      return false;
    }
    if (this.shade()) return user.toChat("<span class='userdanger'>Capture failed!</span>: The soulstone is full! Free an existing soul to make room."), false;
    const ok = this.oldShard ? t.stat === Stat.Dead : t.stat !== Stat.Conscious;
    if (!ok) return user.toChat("<span class='userdanger'>Capture failed!</span>: Kill or maim the victim first!"), false;
    if (!playerOf(t) && !(await this.fetchGhost(t, user))) return false;
    this.initShade(t, user, true);
    return true;
  }
  /** transfer_soul("FORCE"): the Offer rune takes it whether they like it or not */
  async forceCapture(t: Human, user: Mob | null) {
    if (this.shade()) return false;
    if (!playerOf(t) && !(await this.fetchGhost(t, user))) return false;
    this.initShade(t, user, false);
    return true;
  }
  /** getCultGhost(): their own ghost if it's about, otherwise a volunteer */
  async fetchGhost(t: Human, user: Mob | null) {
    if (user) user.toChat("<span class='userdanger'>Capture failed!</span>: The soul has already fled its mortal frame. You attempt to bring it back...");
    let p = [...world.players].find((x) => x.mob instanceof Observer && (x.mob as Observer).body === t) ?? null;
    if (!p) p = (await pollGhosts("Would you like to play as a Shade?", 5)).find((x) => x.mob instanceof Observer) ?? null;
    if (!p || t.destroyed || this.shade()) {
      if (!p) user?.toChat("<span class='danger'>There were no spirits willing to become a shade.</span>");
      return false;
    }
    p.setMob(t);
    return true;
  }
  /** init_shade(): the body crumbles to bones, the soul goes in the stone */
  initShade(t: Human, user: Mob | null, victim: boolean) {
    const at = t.getTurf();
    for (const i of [...t.contents]) if (i instanceof Item && !i.isType("/obj/item/organ")) {
      t.unequip(i, true);
      i.forceMove(at);
    }
    if (at) world.spawn("/obj/effect/decal/remains/human", at);
    const s = world.spawn<Shade>("/mob/living/simple_animal/shade", this);
    s.traits.add(Trait.Godmode);
    s.name = s.realName = `Shade of ${t.realName}`;
    for (const l of t.languages) s.grantLanguage(l);
    if (user) s.faction.push(`ref_${user.id}`);
    s.master = user;
    playerOf(t)?.setMob(s);
    if (user && cultHooks.isCultist(user)) cultHooks.makeCultist(s);
    this.name = `soulstone: Shade of ${t.realName}`;
    this.iconState = this.purified ? "purified_soulstone2" : "soulstone2";
    if (user && (isWizard(user) || this.usability)) s.toChat(`Your soul has been captured! You are now bound to ${e(user.name)}'s will. Help them succeed in their goals at all costs.`);
    else if (user && cultHooks.isCultist(user)) s.toChat("Your soul has been captured! You are now bound to the cult's will. Help them succeed in their goals at all costs.");
    if (victim && user) user.toChat(`<span class='info'><b>Capture successful!</b>:</span> ${e(t.realName)}'s soul has been ripped from their body and stored within the soul stone.`);
    log(LogCategory.Attack, `${user?.ckey ?? "a rune"} trapped ${t.ckey ?? "npc"}/${t.realName}'s soul in a soulstone`);
    t.qdel();
  }
  /** transfer_soul("SHADE"): a freed shade goes back in */
  captureShade(s: Shade, user: Mob) {
    if (this.shade()) return user.toChat("<span class='userdanger'>Capture failed!</span>: The soulstone is full! Free an existing soul to make room.");
    s.forceMove(this);
    s.traits.add(Trait.Godmode);
    s.health = s.maxHealth;
    s.bruteLoss = s.fireLoss = 0;
    this.iconState = this.purified ? "purified_soulstone2" : "soulstone2";
    this.name = `soulstone: ${s.realName}`;
    s.toChat("<span class='notice'>Your soul has been captured by the soulstone. Its arcane energies are reknitting your ethereal form.</span>");
    if (user !== s) user.toChat(`<span class='info'><b>Capture successful!</b>:</span> ${e(s.realName)}'s soul has been captured and stored within the soulstone.`);
  }
  override qdel() {
    // Don't send the shade back to the lobby; it just dies
    this.shade()?.death();
    super.qdel();
  }
}

// ---- construct shells ----
const CONSTRUCTS: Record<string, { cult: string; angelic: string; noncult: string }> = {
  Juggernaut: { cult: "/mob/living/simple_animal/hostile/construct/armored", angelic: "/mob/living/simple_animal/hostile/construct/armored/angelic", noncult: "/mob/living/simple_animal/hostile/construct/armored/noncult" },
  Wraith: { cult: "/mob/living/simple_animal/hostile/construct/wraith", angelic: "/mob/living/simple_animal/hostile/construct/wraith/angelic", noncult: "/mob/living/simple_animal/hostile/construct/wraith/noncult" },
  Artificer: { cult: "/mob/living/simple_animal/hostile/construct/builder", angelic: "/mob/living/simple_animal/hostile/construct/builder/angelic", noncult: "/mob/living/simple_animal/hostile/construct/builder/noncult" },
};
export class ConstructShell extends Structure {
  override type = "/obj/structure/constructshell";
  pendingStone: Soulstone | null = null;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (cultHooks.isCultist(user) || isWizard(user) || user instanceof Observer) out.push("<span class='cult'>A construct shell, used to house bound souls from a soulstone.\nPlacing a soulstone with a soul into this shell allows you to produce your choice of the following:\nAn <b>Artificer</b>, which can produce <b>more shells and soulstones</b>, as well as fortifications.\nA <b>Wraith</b>, which does high damage and can jaunt through walls, though it is quite fragile.\nA <b>Juggernaut</b>, which is very hard to kill and can produce temporary walls, but is slow.</span>");
    return out;
  }
  override attackBy(item: Item, user: Mob) {
    if (!(item instanceof Soulstone)) return super.attackBy(item, user);
    if (!cultHooks.isCultist(user) && !isWizard(user) && !item.purified) {
      user.toChat("<span class='danger'>An overwhelming feeling of dread comes over you as you attempt to place the soulstone into the shell. It would be wise to be rid of this quickly.</span>");
      (user as Living).dizziness = ((user as Living).dizziness ?? 0) + 30;
      return true;
    }
    if (item.purified && cultHooks.isCultist(user)) return user.toChat("<span class='warning'>Holy magic resides within the stone, you cannot use it.</span>"), true;
    if (!item.shade()) return user.toChat("<span class='userdanger'>Creation failed!</span>: The soul stone is empty! Go kill someone!"), true;
    this.pendingStone = item;
    user.client?.openWindow({ id: `picker:shell${this.id}`, kind: "picker", title: "Please choose which type of construct you wish to create.", width: 300, height: 220, data: { ui: "constructshell", action: "make", arg: "kind", extra: { s: this.id }, options: Object.keys(CONSTRUCTS).map((k) => ({ id: k, name: k })) } });
    return true;
  }
  build(kind: string, user: Mob) {
    const stone = this.pendingStone;
    const shade = stone?.shade();
    const c = CONSTRUCTS[kind];
    if (!stone || !shade || !c || this.destroyed || !user.adjacent(this)) return;
    const path = cultHooks.isCultist(user) || isWizard(user) ? c.cult : stone.purified ? c.angelic : c.noncult;
    makeNewConstruct(path, shade, user, false, this.getTurf());
    stone.wasUsed();
    this.qdel();
    stone.qdel();
  }
}
registerUI("constructshell", (p, _a, params) => {
  const s = world.get(Number(params.s));
  if (s instanceof ConstructShell && p.mob) s.build(String(params.kind), p.mob);
});

/** makeNewConstruct(): the soul moves into its new body, loyal to its maker (and the cult, if they're of it) */
export function makeNewConstruct(path: string, soul: Mob, maker: Mob | null, cultOverride = false, at: Atom | null = null): Construct | null {
  if (soul.destroyed || !typeExists(path)) return null;
  const c = world.spawn<Construct>(path, at ?? soul.getTurf());
  if (maker) {
    c.faction.push(`ref_${maker.id}`);
    c.master = maker;
  }
  playerOf(soul)?.setMob(c);
  soul.qdel();
  if ((maker && cultHooks.isCultist(maker)) || cultOverride) {
    cultHooks.makeCultist(c);
    c.toChat(`<b>You are still bound to serve the cult${maker ? ` and ${e(maker.name)}` : ""}, follow their orders and help them complete their goals at all costs.</b>`);
  } else if (maker) c.toChat(`<b>You are still bound to serve your creator, ${e(maker.name)}, follow their orders and help them complete their goals at all costs.</b>`);
  c.toChat(c.playstyle);
  return c;
}

// ---- shades ----
export class Shade extends SimpleAnimal {
  override type = "/mob/living/simple_animal/shade";
  master: Mob | null = null;
  override initialize() {
    super.initialize();
    this.faction = ["cult"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.traits.add(Trait.NegatesGravity);
  }
  override death(gibbed = false) {
    this.visibleMessage(`<span class='danger'>${e(this.name)} lets out a contented sigh as their form unwinds.</span>`);
    world.spawn("/obj/item/ectoplasm", this.getTurf());
    super.death(gibbed);
    this.addTimer(() => this.destroyed || this.qdel(), 1);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Soulstone) {
      item.captureShade(this, user);
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- constructs ----
interface ConstructAbility { id: string; name: string; icon: string; state: string; cooldown: number; use(c: Construct): void }
export class Construct extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/construct";
  master: Mob | null = null;
  holy = false;
  canRepairConstructs = false;
  canRepairSelf = false;
  playstyle = "<span class='big bold'>You are a generic construct!</span><b> Your job is to not exist, and you should probably adminhelp this.</b>";
  abilities: ConstructAbility[] = [];
  cooldowns = new Map<string, number>();
  override initialize() {
    super.initialize();
    this.faction = ["cult"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.traits.add(Trait.NegatesGravity);
    this.traits.add(Trait.ShockImmune);
    this.delOnDeath = 1;
    this.holy = this.type.endsWith("/angelic");
    this.setupAbilities();
    for (const a of this.abilities) this.addAction({ id: `construct_${a.id}`, name: a.name, icon: a.icon, state: a.state, bg: "bg_cult", use: () => this.useAbility(a) });
    // The rune each kind can summon (cult_runes.ts)
    world.events.emit("constructCreated", this);
  }
  setupAbilities() {}
  useAbility(a: ConstructAbility) {
    if (this.stat !== Stat.Conscious) return;
    const ready = this.cooldowns.get(a.id) ?? 0;
    if (world.time < ready) return this.toChat(`<span class='warning'>${e(a.name)} is still recharging.</span>`);
    this.cooldowns.set(a.id, world.time + a.cooldown);
    a.use(this);
  }
  override aiTick() {
    // Player constructs only; the "hostile" variants think for themselves
    if (!this.type.endsWith("/hostile")) return;
    super.aiTick();
  }
  override examine(user: Mob) {
    const out = [`<span class='cult'>*---------*\nThis is <b>${e(this.name)}</b>!\n${e(this.desc ?? "")}`];
    if (this.health < this.maxHealth) out.push(this.health >= this.maxHealth / 2 ? "<span class='warning'>It looks slightly dented.</span>" : "<span class='warning'><b>It looks severely dented!</b></span>");
    out.push("*---------*</span>");
    return out;
  }
  /** Clicking a construct or shade you can mend repairs it */
  override unarmedAttackSpecial(target: Atom): boolean {
    // Artificers also mend the cult's structures
    const structure = target as Atom & { cultRepairable?: boolean; cultRepair?(by: Living): void };
    if (this.canRepairConstructs && structure.cultRepairable && !this.holy) {
      structure.cultRepair?.(this);
      return true;
    }
    if (!this.canRepairConstructs || !(target instanceof Construct || target instanceof Shade)) return super.unarmedAttackSpecial(target);
    if (target === (this as Atom) && !this.canRepairSelf) return super.unarmedAttackSpecial(target);
    if (target instanceof Construct && target.holy !== this.holy) return super.unarmedAttackSpecial(target);
    const t = target as Living;
    if (t.health >= t.maxHealth) {
      this.toChat(target === (this as Atom) ? "<span class='cult'>You cannot repair your own dents, as you have none!</span>" : `<span class='cult'>You cannot repair <b>${e(t.name)}'s</b> dents, as they have none!</span>`);
      return true;
    }
    t.adjustBruteLoss(target instanceof Shade ? -25 : -5);
    if (target !== (this as Atom)) {
      beam(this, t, "sendbeam", "icons/effects/beam.dmi", 4);
      this.visibleMessage(`<span class='danger'>${e(this.name)} repairs some of <b>${e(t.name)}'s</b> dents.</span>`);
    }
    return true;
  }
  override death(gibbed = false) {
    this.visibleMessage(`<span class='danger'>${e(this.name)} collapses in a shattered heap.</span>`);
    world.spawn(this.holy ? "/obj/item/ectoplasm/angelic" : "/obj/item/ectoplasm", this.getTurf());
    super.death(gibbed);
  }
}
const ICON = "icons/mob/actions/actions_cult.dmi";
/** A temporary wall of force around the caster (forcewall/cult) */
function forcewall(c: Construct) {
  const t = c.getTurf();
  if (!t) return;
  for (const n of [t, t.getStep(c.dir === 1 || c.dir === 2 ? 4 : 1), t.getStep(c.dir === 1 || c.dir === 2 ? 8 : 2)]) {
    if (!n || n.density) continue;
    const w = world.spawn<Atom>("/obj/effect/forcefield/cult", n);
    w.addTimer?.(() => w.destroyed || w.qdel(), 200);
  }
}

export class Juggernaut extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/armored";
  override playstyle = "<b>You are a Juggernaut. Though slow, your shell can withstand heavy punishment, create shield walls, rip apart enemies and walls alike, and even deflect energy weapons.</b>";
  override setupAbilities() {
    this.abilities = [
      { id: "wall", name: "Shield", icon: ICON, state: "cultforcewall", cooldown: 400, use: forcewall },
      { id: "gauntlet", name: "Gauntlet Echo", icon: ICON, state: "cultfist", cooldown: 350, use: (c) => {
        // A slow, crushing bolt straight ahead
        const t = c.getTurf();
        const ahead = t ? world.turfAt(c.x + (c.dir & 4 ? 7 : c.dir & 8 ? -7 : 0), c.y + (c.dir & 1 ? 7 : c.dir & 2 ? -7 : 0), c.z) : null;
        if (t && ahead) fireProjectile("/obj/item/projectile/magic/spell/juggernaut", t, ahead, c);
      } },
    ];
  }
  /** Energy weapons glance off the armoured shell */
  override bulletAct(p: Atom) {
    const proj = p as Atom & { damage?: number; damageType?: string; vx?: number; vy?: number };
    if ((p.isType("/obj/item/projectile/energy") || p.isType("/obj/item/projectile/beam")) && Math.random() * 100 < 40 - Math.round((proj.damage ?? 0) / 3)) {
      this.adjustFireLoss((proj.damage ?? 0) * 0.5);
      this.visibleMessage(`<span class='danger'>The ${e(p.name)} is reflected by ${e(this.name)}'s armored shell!</span>`, `<span class='userdanger'>The ${e(p.name)} is reflected by your armored shell!</span>`);
      return true;
    }
    return super.bulletAct(p);
  }
}

export class Wraith extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/wraith";
  override playstyle = "<b>You are a Wraith. Though relatively fragile, you are fast, deadly, can phase through walls, and your attacks will lower the cooldown on phasing.</b>";
  override setupAbilities() {
    this.abilities = [{ id: "shift", name: "Phase Shift", icon: ICON, state: "phaseshift", cooldown: 250, use: (c) => {
      // ethereal_jaunt/shift: a short trip through walls
      c.invisibility = 60;
      c.density = false;
      c.traits.add(Trait.Jaunting);
      c.playSound("sound/magic/enter_blood.ogg", 50, true);
      c.addTimer(() => {
        c.invisibility = 0;
        c.density = true;
        c.traits.delete(Trait.Jaunting);
        c.playSound("sound/magic/exit_blood.ogg", 50, true);
      }, 25);
    } }];
  }
  /** Hits refund the phase cooldown: a second a hit, five for a crit, all of it for a kill */
  override attackTarget(t: Living) {
    const before = t.stat;
    super.attackTarget(t);
    let refund = 0;
    if (t.destroyed || (t.stat === Stat.Dead && before !== Stat.Dead)) refund += 250;
    else if (t.stat !== Stat.Conscious && before === Stat.Conscious) refund += 50;
    if (t.stat !== Stat.Dead && before !== Stat.Dead) refund += 10;
    this.cooldowns.set("shift", Math.max(world.time, (this.cooldowns.get("shift") ?? 0) - refund));
  }
}

export class Artificer extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/builder";
  override canRepairConstructs = true;
  override canRepairSelf = true;
  override playstyle = "<b>You are an Artificer. You are incredibly weak and fragile, but you are able to construct fortifications, use magic missile, repair allied constructs, shades, and yourself (by clicking on them), <i>and, most important of all,</i> create new constructs by producing soulstones to capture souls, and shells to place those soulstones into.</b>";
  override setupAbilities() {
    const conjure = (path: string) => (c: Construct) => {
      const t = c.getTurf()?.getStep(c.dir) ?? c.getTurf();
      if (t && typeExists(path)) world.spawn(path, t);
    };
    const angelic = this.holy;
    const noncult = this.type.endsWith("/noncult");
    this.abilities = [
      ...(angelic ? [] : [
        { id: "wall", name: "Summon Cult Wall", icon: ICON, state: "cultwall", cooldown: 100, use: (c: Construct) => {
          const t = c.getTurf()?.getStep(c.dir);
          if (t && !t.density && t.isType("/turf/open")) t.changeTurf("/turf/closed/wall/mineral/cult/artificer");
        } },
        { id: "floor", name: "Summon Cult Floor", icon: ICON, state: "floorconstruct", cooldown: 20, use: (c: Construct) => {
          const t = c.getTurf();
          if (t && t.isType("/turf/open/floor")) t.changeTurf("/turf/open/floor/engine/cult");
        } },
      ]),
      { id: "soulstone", name: "Summon Soulstone", icon: ICON, state: "summonsoulstone", cooldown: 2400, use: conjure(angelic ? "/obj/item/soulstone/anybody/purified" : noncult ? "/obj/item/soulstone/anybody" : "/obj/item/soulstone") },
      { id: "shell", name: "Summon Construct Shell", icon: ICON, state: "artificer", cooldown: 2400, use: conjure("/obj/structure/constructshell") },
      { id: "missile", name: "Lesser Magic Missile", icon: ICON, state: "magicm", cooldown: 400, use: (c: Construct) => {
        const from = c.getTurf();
        if (!from) return;
        for (const m of world.mobsInView(c, 7).filter((x) => x instanceof Living && x !== c && x.stat !== Stat.Dead && !cultHooks.isCultist(x)).slice(0, 5)) fireProjectile("/obj/item/projectile/magic/spell/magic_missile/lesser", from, m, c);
      } },
    ];
  }
}

export class Harvester extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/harvester";
  override canRepairConstructs = true;
  override playstyle = "<B>You are a Harvester. You are incapable of directly killing humans, but your attacks will remove their limbs: Bring those who still cling to this world of illusion back to the Geometer so they may know Truth. Your form and any you are pulling can pass through runed walls effortlessly.</B>";
  override setupAbilities() {
    this.abilities = [{ id: "wall", name: "Shield", icon: ICON, state: "cultforcewall", cooldown: 400, use: forcewall }];
    this.sight |= 4; // SEE_MOBS
  }
  /** Takes limbs, not lives: an arm or a leg at a time, then they're left to the cult */
  override attackTarget(t: Living) {
    if (t instanceof Human) {
      const limbs = ["l_arm", "r_arm", "l_leg", "r_leg"].filter((l) => !t.missingLimbs.has(l));
      if (limbs.length) {
        dismember(t, pick(limbs), "torn away");
        this.lastAttack = Date.now();
        return;
      }
      // Nothing left to take: drag them to the Geometer instead
      this.target = null;
      return;
    }
    super.attackTarget(t);
  }
}

registerType("/obj/item/soulstone", Soulstone);
registerType("/obj/structure/constructshell", ConstructShell);
registerType("/mob/living/simple_animal/shade", Shade);
registerType("/mob/living/simple_animal/hostile/construct", Construct);
registerType("/mob/living/simple_animal/hostile/construct/armored", Juggernaut);
registerType("/mob/living/simple_animal/hostile/construct/wraith", Wraith);
registerType("/mob/living/simple_animal/hostile/construct/builder", Artificer);
registerType("/mob/living/simple_animal/hostile/construct/harvester", Harvester);
