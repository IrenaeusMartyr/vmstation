// Plushies. Ported from game/objects/items/plushes.dm: they squeak, you can pet them, rip the stuffing out and
// hide a grenade inside (petting it then primes the grenade), and bash two together to make them kiss, then marry,
// then have a little plush Jr. Love isn't always returned, and a jilted plushie remembers
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item, SuicideDamage } from "../../engine/item";
import { Human } from "../mobs/human";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { pick, prob, pTheyre } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const DEFAULT_SQUEAKS = ["sound/items/toysqueak1.ogg", "sound/items/toysqueak2.ogg", "sound/items/toysqueak3.ogg"];

export class Plush extends Item {
  override type = "/obj/item/toy/plush";
  stuffed = true;
  grenade: Item | null = null;
  lover: Plush | null = null;
  partner: Plush | null = null;
  plushChild: Plush | null = null;
  maternalParent: Plush | null = null;
  paternalParent: Plush | null = null;
  scorned = new Set<Plush>();
  heartbroken = false;
  vowbroken = false;
  young = false;
  moodMessage: string | null = null;
  normalDesc = "";
  plushGender: "male" | "female" = prob(50) ? "male" : "female";
  override initialize() {
    super.initialize();
    this.normalDesc = this.desc ?? "";
  }
  he() {
    return this.plushGender === "male" ? "he" : "she";
  }
  his() {
    return this.plushGender === "male" ? "his" : "her";
  }
  squeak() {
    const override = resolvedVars(this.type).squeakOverride as Record<string, number> | null | undefined;
    const sounds = override && typeof override === "object" ? Object.keys(override).map((s) => s.replace(/^'|'$/g, "")) : DEFAULT_SQUEAKS;
    this.playSound(pick(sounds), 50, true);
  }
  override attackSelf(user: Mob) {
    this.squeak();
    if (this.stuffed || this.grenade) {
      user.toChat(`<span class='notice'>You pet ${e(this.name)}. D'awww.</span>`);
      const g = this.grenade as (Item & { active?: boolean; prime?(): void; arm?(u: Mob): void }) | null;
      if (g && !g.active) {
        log(LogCategory.Attack, `${user.ckey} activated a hidden grenade in ${this.name}`);
        if (g.arm) g.arm(user);
        else g.prime?.();
      }
    } else user.toChat(`<span class='notice'>You try to pet ${e(this.name)}, but it has no stuffing. Aww...</span>`);
  }
  override crossed(thing: Movable) {
    super.crossed?.(thing, null);
    if (thing.isType("/mob/living")) this.squeak();
  }
  override attackBy(item: Item, user: Mob) {
    if (item.sharpness) {
      if (this.grenade) {
        user.toChat(`<span class='notice'>You remove the grenade from ${e(this.name)}.</span>`);
        this.grenade.forceMove(user.getTurf());
        user.putInHands(this.grenade);
        this.grenade = null;
      } else if (!this.stuffed) user.toChat("<span class='warning'>You already murdered it!</span>");
      else {
        user.visibleMessage(`<span class='notice'>${e(user.name)} tears out the stuffing from ${e(this.name)}!</span>`, `<span class='notice'>You rip a bunch of the stuffing from ${e(this.name)}. Murderer.</span>`);
        this.stuffed = false;
      }
      return true;
    }
    if (item.isType("/obj/item/grenade")) {
      if (this.stuffed) return user.toChat("<span class='warning'>You need to remove some stuffing first!</span>"), true;
      if (this.grenade) return user.toChat(`<span class='warning'>${e(this.name)} already has a grenade!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.visibleMessage(`<span class='warning'>${e(user.name)} slides ${e(item.name)} into ${e(this.name)}.</span>`, `<span class='danger'>You slide ${e(item.name)} into ${e(this.name)}.</span>`);
      this.grenade = item;
      log(LogCategory.Attack, `${user.ckey} hid a grenade (${item.name}) in ${this.name} at ${this.x},${this.y},${this.z}`);
      return true;
    }
    if (item instanceof Plush) {
      this.love(item, user);
      return true;
    }
    return super.attackBy(item, user);
  }
  /** love(): kiss, marry, then a little one */
  love(kisser: Plush, user: Mob) {
    let chance = 100;
    if (this.young || kisser.young) {
      user.visibleMessage(`<span class='notice'>${e(this.name)} plays tag with ${e(kisser.name)}.</span>`);
      kisser.cheerUp();
      this.cheerUp();
    } else if (this.scorned.has(kisser)) user.visibleMessage(`<span class='notice'>${e(this.name)} rejects the advances of ${e(kisser.name)}!</span>`);
    else if (kisser.scorned.has(this)) user.visibleMessage(`<span class='notice'>${e(kisser.name)} realises who ${e(this.name)} is and turns away.</span>`);
    else if (kisser.lover !== this && kisser.partner !== this) {
      if (kisser.lover) {
        kisser.lover.heartbreak(kisser);
        chance -= 20; // concern
      }
      if (this.lover) chance -= 30; // loyalty
      if (this.partner) chance -= 50; // duty
      if (prob(chance)) {
        user.visibleMessage(`<span class='notice'>${e(user.name)} makes ${e(kisser.name)} kiss ${e(this.name)}!</span>`);
        if (this.lover) this.lover.heartbreak(this);
        this.newLover(kisser);
        kisser.newLover(this);
      } else user.visibleMessage(`<span class='notice'>${e(this.name)} rejects the advances of ${e(kisser.name)}, maybe next time?</span>`);
    } else if (kisser.lover === this && kisser.partner !== this) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} pronounces ${e(kisser.name)} and ${e(this.name)} married! D'aw.</span>`);
      this.newPartner(kisser);
      kisser.newPartner(this);
    } else if (kisser.partner === this && !this.plushChild) {
      user.visibleMessage(`<span class='notice'>${e(user.name)} is going to break ${e(kisser.name)} and ${e(this.name)} by bashing them like that.</span>`);
      if (this.plop(kisser)) user.visibleMessage(`<span class='notice'>Something drops at the feet of ${e(user.name)}.</span>`);
    } else if (kisser.partner === this) user.visibleMessage(`<span class='notice'>${e(user.name)} makes ${e(kisser.name)} nuzzle ${e(this.name)}!</span>`);
    else user.toChat(`<span class='warning'>${e(kisser.name)} and ${e(this.name)} don't know what to do with one another.</span>`);
  }
  heartbreak(brutus: Plush) {
    if (this.lover !== brutus) return;
    this.scorned.add(brutus);
    this.lover = null;
    brutus.lover = null;
    this.heartbroken = true;
    this.moodMessage = `${this.name} looks so sad.`;
    if (this.partner === brutus) {
      this.partner = null;
      brutus.partner = null;
      this.vowbroken = true;
      this.moodMessage = `${this.name} lost ${this.his()} ring...`;
    }
    this.updateDesc();
  }
  newLover(juliet: Plush) {
    if (this.lover === juliet) return;
    this.lover = juliet;
    this.cheerUp();
    juliet.cheerUp();
    this.moodMessage = `${this.name} is so happy, ${this.he()} could rip a seam!`;
    this.partner = null;
    this.updateDesc();
  }
  newPartner(p: Plush) {
    if (this.partner === p || this.lover !== p) return;
    this.partner = p;
    this.healMemories();
    p.healMemories();
    this.moodMessage = `${this.name} has a ring on ${this.his()} finger! It says bound to my dear ${p.name}.`;
    this.updateDesc();
  }
  plop(daddy: Plush) {
    if (this.partner !== daddy || daddy instanceof DehydratedCarp) return false;
    const child = world.spawn<Plush>(prob(50) ? this.type : daddy.type, this.getTurf());
    this.plushChild = child;
    daddy.plushChild = child;
    child.makeYoung(this, daddy);
    return true;
  }
  makeYoung(mama: Plush, dada: Plush) {
    if (mama === dada) return;
    this.maternalParent = mama;
    this.paternalParent = dada;
    this.young = true;
    this.name = `${mama.name} Jr`;
    this.normalDesc = `${this.name} is a little baby of ${mama.name} and ${dada.name}!`;
    this.updateDesc();
    for (const p of [mama, dada]) {
      p.moodMessage = `${p.name} can't remember what sleep is.`;
      p.updateDesc();
    }
  }
  cheerUp() {
    if (!this.heartbroken || this.vowbroken) return;
    this.heartbroken = false;
    this.moodMessage = null;
    this.updateDesc();
  }
  healMemories() {
    this.vowbroken = false;
    this.cheerUp();
  }
  updateDesc() {
    this.desc = this.moodMessage ? `${this.normalDesc}\n${this.moodMessage}` : this.normalDesc;
  }
  override qdel() {
    // Inform the next of kin
    for (const p of [this.partner, this.lover, this.maternalParent, this.paternalParent, this.plushChild]) {
      if (!p || p.destroyed) continue;
      if (p.partner === this) p.partner = null;
      if (p.lover === this) p.lover = null;
      if (p.plushChild === this) p.plushChild = null;
      if (p.maternalParent === this) p.maternalParent = null;
      if (p.paternalParent === this) p.paternalParent = null;
      p.heartbroken = true;
      p.moodMessage = `${p.name} looks so sad.`;
      p.updateDesc();
    }
    this.grenade?.qdel();
    super.qdel();
  }
}

/**
 * /obj/item/toy/plush/carpplushie/dehy_carp (dehy_carp.dm): a plush that grows into a space carp when it gets wet.
 * Whoever pets it first owns it, and the carp it becomes shares their factions
 */
export class DehydratedCarp extends Plush {
  override type = "/obj/item/toy/plush/carpplushie/dehy_carp";
  private owner: Mob | null = null;
  /** The mob it grows into */
  mobtype = "/mob/living/simple_animal/hostile/carp";

  override attackSelf(user: Mob) {
    if (this.owner) return super.attackSelf(user);
    user.toChat(`<span class='notice'>You pet ${e(this.name)}. You swear it looks up at you.</span>`);
    this.owner = user;
  }

  override plop(_daddy: Plush) {
    return false;
  }

  /** suicide_act(): eaten, it swells inside them and bursts out a neutral carp */
  override async suicideAct(user: Mob): Promise<SuicideDamage> {
    const wait = (ds: number) => new Promise<void>((r) => user.addTimer(r, ds));
    user.visibleMessage(`<span class='suicide'>${e(user.name)} starts eating ${e(this.name)}. It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    this.playSound("sound/items/eatfood.ogg", 50, true);
    if (user instanceof Human) {
      const H = user;
      H.paralyze(30);
      // We move it away
      this.forceMove(H);
      await wait(20);
      if (this.destroyed) return SuicideDamage.Shame;
      if (!H.destroyed) {
        H.spawnGibs();
        H.applyDamage(200, "brute", "chest");
        // And back
        this.forceMove(H.getTurf());
      }
      this.icon = "icons/mob/carp";
      this.flick("carp_swell");
      // Let the animation play out
      await wait(6);
      if (!this.destroyed) {
        const M = world.spawn<Mob & { faction?: string[] }>(this.mobtype, this.getTurf());
        M.faction = ["neutral"];
        this.qdel();
      }
    }
    return SuicideDamage.Brute;
  }

  /** Swell(): plays the swelling animation, then becomes a carp */
  swell() {
    this.desc = "It's growing!";
    this.visibleMessage(`<span class='notice'>${e(this.name)} swells up!</span>`);
    this.icon = "icons/mob/carp";
    this.flick("carp_swell");
    this.addTimer(() => {
      if (this.destroyed) return;
      const M = world.spawn<Mob & { faction?: string[] }>(this.mobtype, this.getTurf());
      const ownerFactions = (this.owner as (Mob & { faction?: string[] }) | null)?.faction;
      if (ownerFactions) M.faction = ownerFactions.filter((f) => f !== "neutral");
      if (!ownerFactions || ownerFactions.join() !== M.faction?.join()) this.visibleMessage("<span class='warning'>You have a bad feeling about this.</span>");
      else this.visibleMessage(`<span class='notice'>The newly grown ${e(M.name)} looks up at you with friendly eyes.</span>`);
      this.qdel();
    }, 6);
  }
}

registerType("/obj/item/toy/plush", Plush);
registerType("/obj/item/toy/plush/carpplushie/dehy_carp", DehydratedCarp);
