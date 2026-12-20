// Items for stealing the nuke's core and a sliver of the supermatter, from game/objects/items/theft_tools.dm: the
// plutonium core, which pulses radiation until it's sealed away, and its container; the scalpel that shaves a sliver off
// the crystal, the tongs that can hold it, and the bin. Anything else that touches a sliver is dust
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { Movable, type ThrownThing } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { adminJmp } from "../admin_links";
import { messageAdminsHtml } from "../announce";
import { investigateLog, InvestigateSubject, keyName } from "../investigate";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { radiationPulse } from "../radiation";
import { pTheir, pThem, pTheyre, rand } from "../util";

/** /obj/item/nuke_core: extremely radioactive */
export class NukeCore extends Item {
  override type = "/obj/item/nuke_core";
  /** cooldown: world.time of the last pulse */
  cooldown = 0;
  pulseicon = "plutonium_core_pulse";
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override attackBy(container: Item, user: Mob) {
    if (container instanceof NukeCoreContainer) {
      container.load(this, user);
      return true;
    }
    return super.attackBy(container, user);
  }
  process() {
    if (this.cooldown < world.time - 6000) {
      this.cooldown = world.time;
      this.flick(this.pulseicon);
      radiationPulse(this, 400, 2);
    }
    return undefined;
  }
  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is rubbing ${e(this.name)} against ${pThem(user)}self! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Tox;
  }
}

/** /obj/item/nuke_core_container: a solid box that seals the core away for good */
export class NukeCoreContainer extends Item {
  override type = "/obj/item/nuke_core_container";
  core: NukeCore | null = null;
  override destroy() {
    this.core?.qdel();
    this.core = null;
    super.destroy();
  }
  /** load(): false if it's already holding a core */
  load(ncore: Item, user: Mob) {
    if (this.core || !(ncore instanceof NukeCore)) return false;
    ncore.forceMove(this);
    this.core = ncore;
    this.iconState = "core_container_loaded";
    this.updateIcon();
    user.toChat("<span class='warning'>Container is sealing...</span>");
    this.addTimer(() => this.seal(), 5000);
    return true;
  }
  /** seal(): the core stops pulsing */
  seal() {
    if (!this.core) return;
    SSobj.processing.delete(this.core);
    this.iconState = "core_container_sealed";
    this.updateIcon();
    this.playSound("sound/items/deconstruct.ogg", 60, true);
    if (this.loc instanceof Mob) this.loc.toChat(`<span class='warning'>${e(this.name)} is permanently sealed, ${e(this.core.name)}'s radiation is contained.</span>`);
  }
  override attackBy(core: Item, user: Mob) {
    if (core instanceof NukeCore) {
      if (user.holds(core) && !user.unequip(core, true)) {
        user.toChat(`<span class='warning'>The ${e(core.name)} is stuck to your hand!</span>`);
        return true;
      }
      this.load(core, user);
      return true;
    }
    return super.attackBy(core, user);
  }
}

registerType("/obj/item/nuke_core", NukeCore);
registerType("/obj/item/nuke_core_container", NukeCoreContainer);

// ---- stealing the supermatter ----

/** /obj/item/nuke_core/supermatter_sliver */
export class SupermatterSliver extends NukeCore {
  override type = "/obj/item/nuke_core/supermatter_sliver";
  /** attack_tk(): no TK dusting memes */
  override attackTk(_user: Mob) {}
  /** can_be_pulled(): no drag memes */
  override canBePulled(): boolean {
    return false;
  }
  override attackBy(W: Item, user: Mob): boolean {
    const name = e(this.name), what = e(W.name);
    if (W instanceof SupermatterTongs) {
      if (W.sliver) return user.toChat(`<span class='notice'>${what} is already holding a supermatter sliver!</span>`), false;
      this.forceMove(W);
      W.sliver = this;
      W.updateIcon();
      user.toChat(`<span class='notice'>You carefully pick up ${name} with ${what}.</span>`);
      return false;
    }
    // we don't want it to dust
    if (W instanceof SupermatterScalpel || W instanceof SupermatterContainer) return false;
    user.toChat(`<span class='notice'>As it touches ${name}, both ${name} and ${what} burst into dust!</span>`);
    radiationPulse(user, 100);
    this.playSound("sound/effects/supermatter.ogg", 50, true);
    W.qdel();
    this.qdel();
    return false;
  }
  override pickup(user: Mob) {
    super.pickup(user);
    if (!(user instanceof Carbon)) return;
    const name = e(this.name), who = e(user.name);
    user.visibleMessage(
      `<span class='danger'>${who} reaches out and tries to pick up ${name}. ${pTheir(user)} body starts to glow and bursts into flames before flashing into dust!</span>`,
      `<span class='userdanger'>You reach for ${name} with your hands. That was dumb.</span>`,
      "<span class='italics'>Everything suddenly goes silent.</span>",
    );
    radiationPulse(user, 500, 2);
    user.getTurf()?.playSound("sound/effects/supermatter.ogg", 50, true);
    user.dust();
  }
}

/** /obj/item/nuke_core_container/supermatter: seals the sliver in hyper-noblium */
export class SupermatterContainer extends NukeCoreContainer {
  override type = "/obj/item/nuke_core_container/supermatter";
  sliver: SupermatterSliver | null = null;
  override destroy() {
    this.sliver?.qdel();
    this.sliver = null;
    super.destroy();
  }
  override load(T: Item, user: Mob): boolean {
    if (!(T instanceof SupermatterTongs) || !T.sliver) return false;
    this.sliver = T.sliver;
    T.sliver = null;
    this.sliver.forceMove(this);
    T.updateIcon();
    this.iconState = "core_container_loaded";
    this.updateIcon();
    user.toChat("<span class='warning'>Container is sealing...</span>");
    this.addTimer(() => this.seal(), 5000);
    return true;
  }
  override seal() {
    if (!this.sliver) return;
    SSobj.processing.delete(this.sliver);
    this.iconState = "core_container_sealed";
    this.updateIcon();
    this.playSound("sound/items/deconstruct.ogg", 60, true);
    if (this.loc instanceof Mob) this.loc.toChat(`<span class='warning'>${e(this.name)} is permanently sealed, ${e(this.sliver.name)} is safely contained.</span>`);
  }
  override attackBy(tongs: Item, user: Mob) {
    if (!(tongs instanceof SupermatterTongs)) return super.attackBy(tongs, user);
    this.load(tongs, user);
    return true;
  }
}

/** /obj/item/scalpel/supermatter: good for two to four slivers */
export class SupermatterScalpel extends Item {
  override type = "/obj/item/scalpel/supermatter";
  usesLeft = rand(2, 4);
}

/** /obj/item/hemostat/supermatter: while it holds a sliver, whatever it touches is dust, and so is the user */
export class SupermatterTongs extends Item {
  override type = "/obj/item/hemostat/supermatter";
  sliver: SupermatterSliver | null = null;
  override destroy() {
    this.sliver?.qdel();
    this.sliver = null;
    super.destroy();
  }
  override updateIconState() {
    this.iconState = this.sliver ? "supermatter_tongs_loaded" : "supermatter_tongs";
  }
  override afterAttack(O: Atom, user: Mob, proximity: boolean) {
    if (this.sliver && proximity && O instanceof Movable && O !== this.sliver) this.consume(O, user);
  }
  /** throw_impact(): no instakill supermatter javelins */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (this.sliver) {
      this.sliver.forceMove(this.loc);
      this.visibleMessage(`<span class='notice'>${e(this.sliver.name)} falls out of ${e(this.name)} as it hits the ground.</span>`);
      this.sliver = null;
      this.updateIcon();
    }
    return super.throwImpact(hitAtom, TT);
  }
  private consume(AM: Movable, user: Mob) {
    const what = e(AM.name), name = e(this.name), T = this.getTurf();
    if (AM instanceof Mob) {
      investigateLog(this, `has consumed ${keyName(AM)}.`, InvestigateSubject.Supermatter);
      messageAdminsHtml(`${name} has consumed ${e(keyName(AM))} ${adminJmp(this)}.`);
      if (AM instanceof Living) AM.dust();
    } else {
      investigateLog(this, `has consumed ${e(AM.name)}.`, InvestigateSubject.Supermatter);
      AM.qdel();
    }
    user.visibleMessage(
      `<span class='danger'>As ${e(user.name)} touches ${what} with ${name}, both flash into dust and silence fills the room...</span>`,
      `<span class='userdanger'>You touch ${what} with ${name}, and everything suddenly goes silent.<br>${what} and ${e(this.sliver?.name ?? "")} flash into dust, and soon as you can register this, you do as well.</span>`,
      "<span class='italics'>Everything suddenly goes silent.</span>",
    );
    if (user instanceof Living) user.dust();
    if (T) {
      radiationPulse(T, 500, 2);
      T.playSound("sound/effects/supermatter.ogg", 50, true);
    }
    this.sliver?.qdel();
    this.sliver = null;
    this.updateIcon();
  }
}

registerType("/obj/item/nuke_core/supermatter_sliver", SupermatterSliver);
registerType("/obj/item/nuke_core_container/supermatter", SupermatterContainer);
registerType("/obj/item/scalpel/supermatter", SupermatterScalpel);
registerType("/obj/item/hemostat/supermatter", SupermatterTongs);
