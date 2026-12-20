// Soulstones, shades and constructs. Ported from modules/antagonists/wizard/equipment/soulstone.dm,
// modules/mob/living/simple_animal/shade.dm and constructs.dm.
//
// A soulstone rips the soul out of someone unconscious (or anyone, on an Offer rune) and holds it as a shade. Let the
// shade out to fight for you, or put the stone into a construct shell and pick its new body: the Juggernaut (slow,
// armoured, walls of force, smashes walls), the Wraith (fast and fragile, shifts through walls), or the Artificer
// (builds walls, floors, soulstones and more shells, and mends other constructs). Harvesters herald Nar'Sie.
// Constructs and shades follow whoever made them, or the cult. Purified stones make angelic constructs instead
import { BulletAct } from "../../engine/atom";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Intent, type Mob } from "../../engine/mob";
import { dirTo, type HudPacket } from "@vmstation/shared";
import type { Bodypart } from "../mobs/bodyparts";
import { addSpell, createSpell, spellsOf } from "../spells/spell";
import "../spells/construct_spells";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, typeExists } from "../../engine/typetree";
import { SimpleAnimal, HostileAnimal } from "../mobs/simple";
import { Living, type ScreenAlert } from "../mobs/living";
import { Human, Carbon } from "../mobs/human";
import { Observer } from "../mobs/observer";
import { Structure } from "../objects/structures";
import { type Projectile } from "../combat/weapons";
import { beam } from "../effects/beam";
import { SpecialRole } from "./roles";
import { pollGhostCandidates } from "../ghost_poll";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, pTheir, pThem, own } from "../util";
import { Wizard } from "./wizard";

const e = escapeHtml;
/** These are set by the cult module so this one doesn't depend on it */
export const cultHooks = {
  isCultist: (_m: Mob | null | undefined) => false,
  makeCultist: (_m: Living) => {},
  /** The user's cult team has the victim as its sacrifice */
  isSacrificeTarget: (_victim: Mob, _user: Mob) => false,
  /** The summoning objective of the mob's cult is complete */
  narsieSummoned: null as ((m: Mob) => boolean) | null,
  /** The blood target of the mob's cult */
  bloodTarget: null as ((m: Mob) => Atom | null) | null,
  /** GLOB.cult_narsie */
  cultNarsie: null as (() => { soulsNeeded: Set<Living> } | null) | null,
};
const isWizard = (m: Mob | null | undefined) => m instanceof Human && !!m.mind?.hasAntagDatum(Wizard);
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
    (user as Living).unconscious?.(10000);
    user.toChat("<span class='userdanger'>Your body is wracked with debilitating pain!</span>");
  }
  override attack(target: Mob, user: Mob) {
    if (!this.canUse(user)) return this.punish(user);
    if (this.spent) return user.toChat("<span class='warning'>There is no power left in the shard.</span>");
    if (!(target instanceof Human)) return super.attack(target, user);
    if (cultHooks.isCultist(target) && cultHooks.isCultist(user)) return user.toChat("<span class='cultlarge'>\"Come now, do not capture your bretheren's soul.\"</span>");
    if (this.purified && cultHooks.isCultist(user)) return user.toChat("<span class='warning'>Holy magic resides within the stone, you cannot use it.</span>");
    log(LogCategory.Attack, `${user.userkey} used a soulstone on ${target.userkey ?? "npc"}/${target.realName}`);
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
      s.name = `Purified ${String(initial(s.type, "name") ?? "shade")}`;
    }
    this.iconState = this.purified ? "purified_soulstone" : "soulstone";
    this.name = "soulstone shard";
    if (isWizard(user) || this.usability) s.toChat(`<b>You have been released from your prison, but you are still bound to ${e(user.realName)}'s will. Help ${pThem(user)} succeed in ${pTheir(user)} goals at all costs.</b>`);
    else if (cultHooks.isCultist(user)) s.toChat("<b>You have been released from your prison, but you are still bound to the cult's will. Help them succeed in their goals at all costs.</b>");
    this.wasUsed();
  }
  /** transfer_soul("VICTIM"): out of a body that's down (or dead, for old shards) */
  async captureVictim(t: Human, user: Mob) {
    if (cultHooks.isSacrificeTarget(t, user)) {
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
    if (!p) p = (await pollGhostCandidates("Would you like to play as a Shade?", SpecialRole.Cultist, { beSpecialFlag: SpecialRole.Cultist, pollTime: 5000, ignoreCategory: "shade" })).at(0) ?? null;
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
    // The shade speaks what its captor's body does, not what it did
    if (user) s.languageHolder = user.getLanguageHolder(false).copy(s);
    if (user) s.faction.push(`ref_${user.id}`);
    s.master = user;
    playerOf(t)?.setMob(s);
    if (user && cultHooks.isCultist(user)) cultHooks.makeCultist(s);
    this.name = `soulstone: Shade of ${t.realName}`;
    this.iconState = this.purified ? "purified_soulstone2" : "soulstone2";
    if (user && (isWizard(user) || this.usability)) s.toChat(`Your soul has been captured! You are now bound to ${e(user.realName)}'s will. Help ${pThem(user)} succeed in ${pTheir(user)} goals at all costs.`);
    else if (user && cultHooks.isCultist(user)) s.toChat("Your soul has been captured! You are now bound to the cult's will. Help them succeed in their goals at all costs.");
    if (victim && user) user.toChat(`<span class='info'><b>Capture successful!</b>:</span> ${e(t.realName)}'s soul has been ripped from their body and stored within the soul stone.`);
    log(LogCategory.Attack, `${user?.userkey ?? "a rune"} trapped ${t.userkey ?? "npc"}/${t.realName}'s soul in a soulstone`);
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
    const c = own(CONSTRUCTS, kind);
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
    seekMasterAction(c);
  }
  playerOf(soul)?.setMob(c);
  soul.qdel();
  if ((maker && cultHooks.isCultist(maker)) || cultOverride) {
    cultHooks.makeCultist(c);
    c.toChat(`<b>You are still bound to serve the cult${maker ? ` and ${e(maker.name)}` : ""}, follow their orders and help them complete their goals at all costs.</b>`);
  } else if (maker) c.toChat(`<b>You are still bound to serve your creator, ${e(maker.name)}, follow their orders and help them complete their goals at all costs.</b>`);
  // The blood sense follows the construct's master while it seeks
  c.clearAlert("bloodsense");
  const BS = c.throwAlert("bloodsense", "/obj/screen/alert/bloodsense") as (ScreenAlert & { cviewer?: Construct | null }) | null;
  if (BS) BS.cviewer = c;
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
    this.deathmessage = `lets out a contented sigh as ${pTheir(this)} form unwinds.`;
    super.death(gibbed);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Soulstone) {
      item.captureShade(this, user);
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- constructs (simple_animal/constructs.dm) ----
/** The construct spells each kind knows */
const SPELL = "/obj/effect/proc_holder/spell";
export class Construct extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/construct";
  constructSpells: string[] = [];
  playstyleString = "<span class='big bold'>You are a generic construct!</span><b> Your job is to not exist, and you should probably adminhelp this.</b>";
  master: Atom | null = null;
  /** Following its master with blood sense */
  seeking = false;
  canRepairConstructs = false;
  canRepairSelf = false;
  /** The rune it can draw (cult_runes.ts gives the action) */
  runetype: string | null = null;
  holy = false;
  get playstyle() {
    return this.playstyleString;
  }
  /** datum/hud/constructs: the pull button and the construct's own health, in screen_construct's style */
  override hudData(): HudPacket {
    return { ...super.hudData(), kind: "construct", health: { state: this.constructHealthState(), value: 0 }, pulling: !!this.pulling };
  }
  /** update_health_hud(): "[icon_state]_health0" when whole, then 2 to 6 by fifths (there is no 1) */
  constructHealthState() {
    const h = this.health;
    const max = this.maxHealth;
    const n = h >= max ? 0 : h > max * 0.8 ? 2 : h > max * 0.6 ? 3 : h > max * 0.4 ? 4 : h > max * 0.2 ? 5 : 6;
    return `${this.iconState}_health${n}`;
  }
  override initialize() {
    super.initialize();
    this.faction = ["cult"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.intent = Intent.Harm;
    // FLYING, and space doesn't bother it
    this.traits.add(Trait.NegatesGravity);
    this.delOnDeath = 1;
    this.damageCoeff = { brute: 1, burn: 1, fire: 1, tox: 0, clone: 0, stamina: 0, oxy: 0 };
    // The typetree supplies construct_spells as full paths; the classes list them relative to the spell type
    for (const raw of this.constructSpells) {
      const p = typeof raw === "string" ? raw : (raw as { $type?: string }).$type ?? "";
      addSpell(this, createSpell(p.startsWith("/") ? p : `${SPELL}/${p}`));
    }
    if (this.runetype) world.events.emit("constructCreated", this);
  }

  override examine(user: Mob) {
    const out = [`<span class='cult'>*---------*\nThis is <b>${e(this.name)}</b>!\n${e(this.desc ?? "")}`];
    if (this.health < this.maxHealth) out.push(this.health >= this.maxHealth / 2 ? "<span class='warning'>It looks slightly dented.</span>" : "<span class='warning'><b>It looks severely dented!</b></span>");
    out.push("*---------*</span>");
    return out;
  }
  /** attack_animal(): a construct that can repair mends the dents of its own kind (holy with holy) */
  repairBy(M: Construct): boolean {
    if (!M.canRepairConstructs || (M === this && !M.canRepairSelf)) return false;
    if (this.holy !== M.holy) return false;
    if (this.health < this.maxHealth) {
      this.adjustHealth(-5);
      if (this !== M) {
        beam(M, this, "sendbeam", "icons/effects/beam", 400);
        M.visibleMessage(`<span class='danger'>${e(M.name)} repairs some of <b>${e(this.name)}'s</b> dents.</span>`, `<span class='cult'>You repair some of <b>${e(this.name)}'s</b> dents, leaving <b>${e(this.name)}</b> at <b>${Math.round(this.health)}/${this.maxHealth}</b> health.</span>`);
      } else M.visibleMessage(`<span class='danger'>${e(M.name)} repairs some of its own dents.</span>`, `<span class='cult'>You repair some of your own dents, leaving you at <b>${Math.round(M.health)}/${M.maxHealth}</b> health.</span>`);
    } else if (this !== M) M.toChat(`<span class='cult'>You cannot repair <b>${e(this.name)}'s</b> dents, as it has none!</span>`);
    else M.toChat("<span class='cult'>You cannot repair your own dents, as you have none!</span>");
    return true;
  }
  /** attack_animal(): a construct mends what it can, and any other attack lands as usual, but never on itself */
  override attackAnimal(M: SimpleAnimal): boolean {
    if (M instanceof Construct) {
      if (this.repairBy(M)) return false;
      return super.attackAnimal(M);
    }
    if (M !== (this as SimpleAnimal)) return super.attackAnimal(M);
    return false;
  }
  /** UnarmedAttack(): repairs on shades and the cult's structures, otherwise the usual attack */
  override unarmedAttack(target: Atom, proximity: boolean) {
    // Artificers also mend the cult's structures
    const structure = target as Atom & { cultRepairable?: boolean; cultRepair?(by: Living): void };
    if (this.canRepairConstructs && structure.cultRepairable && !this.holy) {
      structure.cultRepair?.(this);
      return;
    }
    if (target instanceof Shade && this.canRepairConstructs) {
      if (target.health >= target.maxHealth) return void this.toChat(`<span class='cult'>You cannot heal <b>${e(target.name)}</b>, as it is unharmed!</span>`), true;
      target.adjustBruteLoss(-25);
      beam(this, target, "sendbeam", "icons/effects/beam", 400);
      this.visibleMessage(`<span class='danger'>${e(this.name)} heals ${e(target.name)}.</span>`);
      return;
    }
    if (target === (this as Atom)) return;
    return super.unarmedAttack(target, proximity);
  }
  narsieAct() {}
  /** electrocute_act(): constructs don't conduct */
  override electrocuteAct(): number | false {
    return 0;
  }
}

// Login(): every construct is told what it is when a player takes it over
world.events.on("mobLogin", (m: Mob) => {
  if (m instanceof Construct) m.toChat(m.playstyleString);
});

/** /datum/action/innate/seek_master */
export function seekMasterAction(C: Construct) {
  let tracking = false;
  C.addAction({ id: "seek_master", name: "Seek your Master", icon: "icons/mob/actions/actions_cult", state: "cult_mark", bg: "bg_demon", use: () => {
    if (!cultHooks.isCultist(C)) return;
    if (cultHooks.narsieSummoned?.(C)) C.master = cultHooks.bloodTarget?.(C) ?? null;
    if (!C.master) {
      C.toChat("<span class='cult italic'>You have no master to seek!</span>");
      C.seeking = false;
      return;
    }
    if (tracking) {
      tracking = false;
      C.seeking = false;
      C.toChat("<span class='cult italic'>You are no longer tracking your master.</span>");
      return;
    }
    tracking = true;
    C.seeking = true;
    C.toChat("<span class='cult italic'>You are now tracking your master.</span>");
  } });
}

/** Juggernaut: slow, armoured, walls of force, and energy weapons glance off */
export class Juggernaut extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/armored";
  override constructSpells = ["targeted/forcewall/cult", "targeted/projectile/dumbfire/juggernaut"];
  override runetype = "/datum/action/innate/cult/create_rune/wall";
  override playstyleString = "<b>You are a Juggernaut. Though slow, your shell can withstand heavy punishment, create shield walls, rip apart enemies and walls alike, and even deflect energy weapons.</b>";
  /** bullet_act(): energy and beam shots may bounce back the way they came */
  /** bullet_act(): energy and beams can glance off the armoured shell, bounced back near where they came from */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (P.isType("/obj/item/projectile/energy") || P.isType("/obj/item/projectile/beam")) {
      const reflectchance = 40 - Math.floor(P.damage / 3);
      if (prob(reflectchance)) {
        this.applyDamage(P.damage * 0.5, P.damageType);
        this.visibleMessage(`<span class='danger'>The ${e(P.name)} is reflected by ${e(this.name)}'s armored shell!</span>`, `<span class='userdanger'>The ${e(P.name)} is reflected by your armored shell!</span>`);
        // Find a turf near or on the original location to bounce to
        if (P.starting) {
          const offsets = [0, 0, -1, 1, -2, 2, -2, 2, -2, 2, -3, 3, -3, 3];
          const newX = P.starting.x + pick(offsets);
          const newY = P.starting.y + pick(offsets);
          const curloc = this.getTurf();
          // redirect the projectile
          P.original = world.turfAt(newX, newY, P.z);
          P.starting = curloc;
          P.firer = this;
          let newAngle = P.angle + rand(120, 240);
          // Translate to regular projectile degrees
          while (newAngle > 180) newAngle -= 360;
          P.setAngle(newAngle);
        }
        // complete projectile permutation
        return BulletAct.ForcePierce;
      }
    }
    return super.bulletAct(P, defZone);
  }

}
export class JuggernautHostile extends Juggernaut {
  override type = "/mob/living/simple_animal/hostile/construct/armored/hostile";
  // Only token destruction: don't smash the cult walls
  override environmentSmash = 1;
}
export class JuggernautAngelic extends Juggernaut {
  override type = "/mob/living/simple_animal/hostile/construct/armored/angelic";
  override holy = true;
}

/** Wraith: fast and fragile, phases through walls, and its attacks bring the phase back sooner */
export class Wraith extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/wraith";
  override constructSpells = ["targeted/ethereal_jaunt/shift"];
  override runetype = "/datum/action/innate/cult/create_rune/tele";
  override playstyleString = "<b>You are a Wraith. Though relatively fragile, you are fast, deadly, can phase through walls, and your attacks will lower the cooldown on phasing.</b>";
  /** A second a hit */
  attackRefund = 1000;
  /** Five seconds for putting a target into critical */
  critRefund = 5000;
  /** All of it for a kill */
  killRefund = 25000;
  /** AttackingTarget(): the refunds, for living non-cultists */
  override attackTarget(t: Atom): boolean {
    const prevStat = t instanceof Living && !cultHooks.isCultist(t) ? t.stat : null;
    const r = super.attackTarget(t);
    if (!r || prevStat === null || !(t instanceof Living)) return r;
    let refund = 0;
    if (t.destroyed || (t.stat === Stat.Dead && prevStat !== Stat.Dead)) refund += this.killRefund;
    else if (t.stat === Stat.SoftCrit && prevStat === Stat.Conscious) refund += this.critRefund;
    if (t.stat !== Stat.Dead && prevStat !== Stat.Dead) refund += this.attackRefund;
    for (const S of spellsOf(this).mob) if (S.isType(`${SPELL}/targeted/ethereal_jaunt/shift`)) S.chargeCounter = Math.min(S.chargeCounter + refund, S.chargeMax);
    return r;
  }
}
export class WraithHostile extends Wraith {
  override type = "/mob/living/simple_animal/hostile/construct/wraith/hostile";
}
export class WraithAngelic extends Wraith {
  override type = "/mob/living/simple_animal/hostile/construct/wraith/angelic";
  override holy = true;
}

/** Artificer: builds, repairs, and makes more constructs */
export class Artificer extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/builder";
  override constructSpells = ["aoe_turf/conjure/wall", "aoe_turf/conjure/floor", "aoe_turf/conjure/soulstone", "aoe_turf/conjure/construct/lesser", "targeted/projectile/magic_missile/lesser"];
  override runetype = "/datum/action/innate/cult/create_rune/revive";
  override playstyleString = "<b>You are an Artificer. You are incredibly weak and fragile, but you are able to construct fortifications, use magic missile, repair allied constructs, shades, and yourself (by clicking on them), <i>and, most important of all,</i> create new constructs by producing soulstones to capture souls, and shells to place those soulstones into.</b>";
  override canRepairConstructs = true;
  override canRepairSelf = true;
  /** AI artificers flee */
  override retreatDistance: number | null = 10;
  override minimumDistance = 10;
  /** Found(): a hurt construct to heal */
  override found(A: Atom): boolean {
    return A instanceof Construct && A.health < A.maxHealth;
  }
  /** CanAttack(): what it found, or what it could attack anyway, so long as it can see it */
  override canAttack(theTarget: Atom | null): boolean {
    if (!theTarget || this.seeInvisible < theTarget.invisibility) return false;
    return this.found(theTarget) || super.canAttack(theTarget);
  }
  /** MoveToTarget(): stop healing an unhurt construct; close in on the badly hurt */
  override moveToTarget(possibleTargets: Atom[]): boolean {
    const r = super.moveToTarget(possibleTargets);
    const L = this.target;
    if (L instanceof Living) {
      if (L instanceof Construct && L.health >= L.maxHealth) {
        this.loseTarget();
        return false;
      }
      if (L.health <= this.meleeDamageLower + this.meleeDamageUpper) {
        this.retreatDistance = null;
        this.minimumDistance = 1;
      }
    }
    // The original returned nothing here, so whether it goes idle is asked every cycle
    void r;
    return false;
  }
  override aggro() {
    super.aggro();
    // A construct target is nothing to flee from
    if (this.target instanceof Construct) {
      this.retreatDistance = null;
      this.minimumDistance = 1;
    }
  }
  override loseAggro() {
    super.loseAggro();
    this.retreatDistance = 10;
    this.minimumDistance = 10;
  }
}
export class ArtificerHostile extends Artificer {
  override type = "/mob/living/simple_animal/hostile/construct/builder/hostile";
  override environmentSmash = 1;
}
export class ArtificerAngelic extends Artificer {
  override type = "/mob/living/simple_animal/hostile/construct/builder/angelic";
  override holy = true;
  override constructSpells = ["aoe_turf/conjure/soulstone/noncult/purified", "aoe_turf/conjure/construct/lesser", "targeted/projectile/magic_missile/lesser"];
}
export class ArtificerNoncult extends Artificer {
  override type = "/mob/living/simple_animal/hostile/construct/builder/noncult";
  override constructSpells = ["aoe_turf/conjure/wall", "aoe_turf/conjure/floor", "aoe_turf/conjure/soulstone/noncult", "aoe_turf/conjure/construct/lesser", "targeted/projectile/magic_missile/lesser"];
}

/** Harvester: Nar'Sie's herald, which takes limbs rather than lives and slips through runed walls */
export class Harvester extends Construct {
  override type = "/mob/living/simple_animal/hostile/construct/harvester";
  override constructSpells = ["aoe_turf/area_conversion", "targeted/forcewall/cult"];
  override playstyleString = "<B>You are a Harvester. You are incapable of directly killing humans, but your attacks will remove their limbs: Bring those who still cling to this world of illusion back to the Geometer so they may know Truth. Your form and any you are pulling can pass through runed walls effortlessly.</B>";
  override canRepairConstructs = true;
  override initialize() {
    super.initialize();
    // SEE_MOBS
    this.sight |= 4;
    seekPreyAction(this);
  }
  /** Bump(): through cult walls, dragging whatever it pulls along */
  override bump(AM: Atom): boolean {
    const thrown = super.bump(AM);
    if (AM.isType("/turf/closed/wall/mineral/cult") && AM !== this.loc) {
      const stored = this.pulling;
      if (stored) {
        stored.dir = dirTo(stored.x, stored.y, this.x, this.y);
        stored.forceMove(this.loc);
      }
      this.forceMove(AM);
      if (stored) this.startPulling(stored, true);
    }
    return thrown;
  }
  /** AttackingTarget(): a limb at a time, then they're knocked down to be brought to Nar'Sie */
  override attackTarget(t: Atom): boolean {
    if (t instanceof Carbon) {
      // Attack!
      if (t.hasTrait(Trait.NoDismember)) return super.attackTarget(t);
      const parts: Bodypart[] = [];
      let undismemberable = 0;
      for (const BP of t.bodyparts) {
        if (BP.bodyZone === "head" || BP.bodyZone === "chest") continue;
        if (BP.dismemberable) parts.push(BP);
        else undismemberable++;
      }
      if (!parts.length) {
        // They have limbs we can't remove, and no parts we can: attack!
        if (undismemberable) return super.attackTarget(t);
        t.paralyze(6000);
        this.visibleMessage(`<span class='danger'>${e(this.name)} knocks ${e(t.name)} down!</span>`);
        this.toChat(`<span class='cultlarge'>"Bring ${pThem(t)} to me."</span>`);
        return false;
      }
      this.doAttackAnimation(t);
      pick(parts).dismember();
      return false;
    }
    return super.attackTarget(t);
  }
}
/** /datum/action/innate/seek_prey: Nar'Sie, or a survivor fleeing the harvest */
const SEEK_PREY = "None can hide from Nar'Sie, activate to track a survivor attempting to flee the red harvest!";
function seekPreyAction(C: Harvester) {
  const a = { desc: SEEK_PREY, id: "seek_prey", name: "Seek the Harvest", icon: "icons/mob/actions/actions_cult", state: "cult_mark", bg: "bg_demon", use: () => {
    const narsie = cultHooks.cultNarsie?.();
    if (!narsie) return;
    if (C.seeking) {
      a.desc = SEEK_PREY;
      a.state = "cult_mark";
      C.seeking = false;
      C.toChat("<span class='cult italic'>You are now tracking Nar'Sie, return to reap the harvest!</span>");
      C.updateHud();
      return;
    }
    const souls = [...narsie.soulsNeeded];
    if (souls.length) {
      C.master = pick(souls);
      C.toChat(`<span class='cult italic'>You are now tracking your prey, ${e(C.master.name)} - harvest ${pThem(C.master)}!</span>`);
    } else {
      C.toChat("<span class='cult italic'>Nar'Sie has completed her harvest!</span>");
      return;
    }
    a.desc = "Activate to track Nar'Sie!";
    a.state = "sintouch";
    C.seeking = true;
    C.updateHud();
  } };
  C.addAction(a);
  // Activate() on Initialize
  a.use();
}

registerType("/obj/item/soulstone", Soulstone);
registerType("/obj/structure/constructshell", ConstructShell);
registerType("/mob/living/simple_animal/shade", Shade);
registerType("/mob/living/simple_animal/hostile/construct", Construct);
registerType("/mob/living/simple_animal/hostile/construct/armored", Juggernaut);
registerType("/mob/living/simple_animal/hostile/construct/wraith", Wraith);
registerType("/mob/living/simple_animal/hostile/construct/builder", Artificer);
registerType("/mob/living/simple_animal/hostile/construct/harvester", Harvester);
registerType("/mob/living/simple_animal/hostile/construct/armored/hostile", JuggernautHostile);
registerType("/mob/living/simple_animal/hostile/construct/armored/angelic", JuggernautAngelic);
registerType("/mob/living/simple_animal/hostile/construct/wraith/hostile", WraithHostile);
registerType("/mob/living/simple_animal/hostile/construct/wraith/angelic", WraithAngelic);
registerType("/mob/living/simple_animal/hostile/construct/builder/hostile", ArtificerHostile);
registerType("/mob/living/simple_animal/hostile/construct/builder/angelic", ArtificerAngelic);
registerType("/mob/living/simple_animal/hostile/construct/builder/noncult", ArtificerNoncult);
