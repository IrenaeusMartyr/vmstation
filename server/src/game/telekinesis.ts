// Telekinesis. Ported from _onclick/telekinesis.dm.
//
// A telekinetic click on something far away does the user's unarmed attack on it; loose objects are picked up into a
// telekinetic grab instead, which then throws its focus at whatever is clicked, or uses it on something next to it.
// The grab disappears as soon as it isn't in a hand, its focus is out of range or anchored, or the user loses the gene.
import { world } from "../engine/world";
import type { Atom } from "../engine/atom";
import type { Mob } from "../engine/mob";
import { Movable } from "../engine/movable";
import { Item } from "../engine/item";
import { registerType } from "../engine/registry";
import { SSfastprocess } from "../controllers/subsystems";
import { Carbon } from "./mobs/human";
import { addHiddenprint } from "./forensics";
import { meleeAttackChain, type ClickParams } from "./click";
import { getDNA, hasDNA } from "./genetics/dna";
import { TK } from "./genetics/mutation";

const TK_MAXRANGE = 15;
const NOBLUDGEON = 4;
const ABSTRACT = 8;

/** tkMaxRangeCheck() */
export function tkMaxRangeCheck(user: Mob, target: Atom) {
  const a = user.getTurf();
  const b = target.getTurf();
  if (!a || !b || a.z !== b.z || Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y)) > TK_MAXRANGE) {
    user.toChat("<span class='warning'>Your mind won't reach that far.</span>");
    return false;
  }
  return true;
}

/** UnarmedAttack(A, 0): the user's empty-handed attack, from a distance */
function unarmedAttack(user: Mob, A: Atom) {
  if ((user as Mob & { unarmedAttackSpecial?(t: Atom, proximity?: boolean): boolean }).unarmedAttackSpecial?.(A, false)) return;
  A.attackHand(user);
}

// atom/attack_tk(): by default, the user's unarmed attack
world.events.on("attackTk", (A: Atom, user: Mob) => {
  if (user.stat || !tkMaxRangeCheck(user, A)) return;
  const T = A.getTurf();
  if (T) world.spawn("/obj/effect/temp_visual/telekinesis", T);
  unarmedAttack(user, A);
  addHiddenprint(A, user);
});

// obj/attack_tk_grab()
world.events.on("attackTkGrab", (O: Movable, user: Mob) => {
  const G = world.spawn<TkGrab>("/obj/item/tk_grab", O);
  G.tkUser = user instanceof Carbon ? user : null;
  if (G.focusObject(O)) {
    user.putInActiveHand(G, true);
    addHiddenprint(O, user);
  } else if (!G.destroyed) G.qdel();
});

/** /obj/item/tk_grab: the workhorse of telekinesis */
export class TkGrab extends Item {
  override type = "/obj/item/tk_grab";
  focus: Movable | null = null;
  tkUser: Carbon | null = null;
  override initialize() {
    super.initialize();
    this.name = "Telekinetic Grab";
    this.desc = "Magic";
    this.icon = "icons/obj/magic";
    this.iconState = "2";
    this.itemFlags |= NOBLUDGEON | ABSTRACT;
    this.wClass = 6;
    SSfastprocess.processing.add(this);
  }
  override destroy() {
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  process() {
    // Somebody grabbing your thing doesn't leave you waiting to hit them with it again
    if (this.checkIfFocusable(this.focus)) this.updateIcon();
  }
  /** DROPDEL: dropping it drops the focus too, where it is */
  override dropped(user: Mob) {
    const here = this.loc;
    if (this.focus && user && here !== user && here !== user.loc && here && world.adjacent(this.focus, here)) this.focus.forceMove(here);
    super.dropped(user);
    if (!this.destroyed) this.qdel();
  }
  /** Only ever held in the hands */
  override equipped(user: Mob, slot: string) {
    if (slot === "hands" || slot === "l_hand" || slot === "r_hand") return;
    this.qdel();
    void user;
  }
  override examine(user: Mob) {
    return this.focus ? this.focus.examine(user) : super.examine(user);
  }
  override attackSelf(user: Mob) {
    if (!this.focus) return;
    if (this.focus.destroyed) return void this.qdel();
    this.focus.attackSelfTk(user);
    this.updateIcon();
  }
  override afterAttack(target: Atom, user: Mob, _proximity: boolean, params?: Record<string, unknown>) {
    if (!target || !user) return;
    if (!this.focus) return void this.focusObject(target);
    if (!this.checkIfFocusable(this.focus)) return;
    if (target === this.focus) {
      target.attackSelfTk(user);
      this.updateIcon();
      return;
    }
    if (!target.isTurf() && this.focus instanceof Item && world.adjacent(target, this.focus)) {
      this.applyFocusOverlay();
      const I = this.focus;
      // Copying the attack chain
      if (this.tkUser) meleeAttackChain(I, this.tkUser, target, (params ?? {}) as unknown as ClickParams);
      if (this.checkIfFocusable(this.focus) && this.tkUser) this.tkUser.doAttackAnimation(target, this.focus);
    } else {
      this.applyFocusOverlay();
      const T = target.getTurf();
      if (T) this.focus.throwAt(T, 10, 1, user);
    }
    user.changeNextMove(8);
    this.updateIcon();
  }
  /** attack(): it doesn't hit anyone itself */
  override attack(_target: Mob, _user: Mob) {
    return true;
  }
  focusObject(target: Atom) {
    if (!this.checkIfFocusable(target)) return false;
    this.focus = target as Movable;
    this.updateIcon();
    this.applyFocusOverlay();
    return true;
  }
  checkIfFocusable(target: Atom | null) {
    const U = this.tkUser;
    if (!U || target === null || target.destroyed || !(target instanceof Movable) || target.isType("/mob") || !hasDNA(U) || !getDNA(U).checkMutation(TK)) {
      if (!this.destroyed) this.qdel();
      return false;
    }
    if (!tkMaxRangeCheck(U, target) || target.anchored || !target.loc?.isTurf()) {
      if (!this.destroyed) this.qdel();
      return false;
    }
    return true;
  }
  applyFocusOverlay() {
    if (!this.focus) return;
    const T = this.focus.getTurf();
    if (T) world.spawn("/obj/effect/temp_visual/telekinesis", T);
  }
  /** The focus drawn over the grab */
  override buildOverlays() {
    return this.focus ? [{ icon: this.focus.icon, state: this.focus.iconState, layer: this.layer + 0.01 }] : [];
  }
  suicideAct(user: Mob) {
    user.visibleMessage(`<span class='suicide'>${user.name} is using their telekinesis to choke themself! It looks like they're trying to commit suicide!</span>`);
    return "oxyloss";
  }
}

registerType("/obj/item/tk_grab", TkGrab);
