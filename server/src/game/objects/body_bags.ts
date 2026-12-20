// Body bags (items/bodybag.dm, closets/bodybag.dm): unfolded from a pocket, zipped shut over whoever is on the floor,
// labelled, and folded up again. A bluespace one folds up with people in it
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { CLICK_CD_BREAKOUT, type Mob } from "../../engine/mob";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { pTheyre } from "../util";
import { Closet } from "./closets";

/** /obj/item/bodybag: folded up */
export class FoldedBodyBag extends Item {
  override type = "/obj/item/bodybag";
  unfoldedbagPath = "/obj/structure/closet/body_bag";
  override attackSelf(user: Mob) {
    this.deploy(user, user.loc);
    return true;
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (proximity && target.isType("/turf/open")) this.deploy(user, target);
  }
  /** suicide_act(): on open floor they zip themselves in; anywhere else nothing */
  override suicideAct(user: Mob): SuicideDamage {
    const T = user.loc;
    if (!T?.isType("/turf/open")) return SuicideDamage.None;
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is crawling into ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    const R = world.spawn<BodyBag>(this.unfoldedbagPath, T);
    addFingerprint(R, user);
    this.qdel();
    user.forceMove(R);
    R.playSound("sound/items/zip.ogg", 15, true, -3);
    return SuicideDamage.Oxy;
  }
  /** deploy_bodybag(): open on the floor, remembering this folded bag for when it's put away */
  deploy(user: Mob, location: Atom | null) {
    const R = world.spawn<BodyBag>(this.unfoldedbagPath, location);
    this.unpack(R);
    R.open(user);
    addFingerprint(R, user);
    R.foldedbagInstance = this;
    user.unequip(this, true);
    this.forceMove(null);
  }
  protected unpack(_into: BodyBag) {}
}
registerType("/obj/item/bodybag", FoldedBodyBag);

/** /obj/item/bodybag/bluespace: what's in it goes into the pocket with it, and can claw its way out */
export class FoldedBluespaceBag extends FoldedBodyBag {
  override type = "/obj/item/bodybag/bluespace";
  override examine(user: Mob) {
    const l = super.examine(user);
    const n = this.contents.length, s = n === 1 ? "" : "s";
    if (n) l.push(`<span class='notice'>You can make out the shape${s} of ${n} object${s} through the fabric.</span>`);
    return l;
  }
  override destroy() {
    const T = this.getTurf();
    for (const A of [...this.contents] as Movable[]) {
      A.forceMove(T);
      if (A instanceof Living) A.toChat("<span class='notice'>You suddenly feel the space around you torn apart! You're free!</span>");
    }
    super.destroy();
  }
  /** CanReachReact(): nothing outside is in reach of what's inside, nor the other way round */
  override canReachReact() {}
  protected override unpack(into: BodyBag) {
    for (const A of [...this.contents] as Movable[]) {
      A.forceMove(into);
      if (A instanceof Living) A.toChat("<span class='notice'>You suddenly feel air around you! You're free!</span>");
    }
  }
  async containerResist(user: Living) {
    if (user.incapacitated()) return void user.toChat("<span class='warning'>You can't get out while you're restrained like this!</span>");
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = world.time + CLICK_CD_BREAKOUT;
    const holder = () => (this.loc?.isType("/mob") ? (this.loc as Mob) : null);
    const name = e(this.name);
    user.toChat(`<span class='notice'>You claw at the fabric of ${name}, trying to tear it open...</span>`);
    holder()?.toChat(`<span class='warning'>Someone starts trying to break free of ${name}!</span>`);
    if (!(await user.doAfter(200, this))) return void holder()?.toChat("<span class='warning'>The pressure subsides. It seems that they've stopped resisting...</span>");
    if (this.loc) this.loc.visibleMessage(`<span class='warning'>${e(user.name)} suddenly appears in front of ${e(this.loc.name)}!</span>`, `<span class='userdanger'>${e(user.name)} breaks free of ${name}!</span>`);
    this.qdel();
  }
}
registerType("/obj/item/bodybag/bluespace", FoldedBluespaceBag);

/** /obj/structure/closet/body_bag: never dense, and folded up by dragging it onto yourself */
export class BodyBag extends Closet {
  override type = "/obj/structure/closet/body_bag";
  foldedbagPath = "/obj/item/bodybag";
  foldedbagInstance: FoldedBodyBag | null = null;
  /** Has a label on it */
  tagged = false;
  override destroy() {
    // the folded bag it came from waits in nullspace, unless it's back in someone's hand
    if (this.foldedbagInstance && !this.foldedbagInstance.loc) this.foldedbagInstance.qdel();
    this.foldedbagInstance = null;
    super.destroy();
  }
  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.tagged) out.push({ icon: this.icon, state: "bodybag_label", layer: 0.5 });
    return out;
  }
  /** open(): an open bag isn't drawn under the cursor when dragged, a closed one is */
  override open(user: Atom | null = null): boolean {
    if (!super.open(user)) return false;
    this.mouseDragPointer = 0;
    return true;
  }
  override close(user: Atom | null = null): boolean {
    if (!super.close(user)) return false;
    this.density = false;
    this.mouseDragPointer = 1;
    return true;
  }
  /** attackby(): a pen labels it and wirecutters take the label off; nothing else does anything to it */
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isType("/obj/item/pen") || I.isType("/obj/item/toy/crayon")) {
      if (!user.isLiterate()) return user.toChat(`<span class='notice'>You scribble illegibly on ${e(this.name)}!</span>`), false;
      const raw = await prompts.text(user, this.name, "What would you like the label to be?", 53);
      if (user.getActiveHeld() !== I || !(user instanceof Living) || !user.canUseTopic(this, true)) return false;
      const t = raw?.replace(/[<>]/g, "").trim();
      this.name = t ? `body bag - ${t}` : "body bag";
      if (t) {
        this.tagged = true;
        this.updateIcon();
      }
    } else if (I.isTool("wirecutter")) {
      user.toChat(`<span class='notice'>You cut the tag off ${e(this.name)}.</span>`);
      this.name = "body bag";
      this.tagged = false;
      this.updateIcon();
    }
    return false;
  }
  /** MouseDrop() onto yourself */
  mouseDragTo(over: Atom, user: Mob): boolean {
    if (over !== user) return false;
    if (user instanceof Human && user.adjacent(this)) this.foldUp(user);
    return true;
  }
  /** Too much inside to fold it */
  protected tooFull(): boolean {
    return this.contents.length > 0;
  }
  protected foldUp(user: Human) {
    const name = e(this.name);
    if (this.opened) return void user.toChat(`<span class='warning'>You wrestle with ${name}, but it won't fold while unzipped.</span>`);
    if (this.tooFull()) return void user.toChat(`<span class='warning'>There are too many things inside of ${name} to fold it up!</span>`);
    if (!this.canFold(user)) return;
    this.visibleMessage(`<span class='notice'>${e(user.name)} folds up ${name}.</span>`);
    const B = this.foldedbagInstance ?? world.spawn<FoldedBodyBag>(this.foldedbagPath, this.getTurf());
    user.putInHands(B);
    this.pack(B);
    this.qdel();
  }
  protected canFold(_user: Human): boolean {
    return true;
  }
  protected pack(_into: FoldedBodyBag) {}
}
registerType("/obj/structure/closet/body_bag", BodyBag);

export class BluespaceBodyBag extends BodyBag {
  override type = "/obj/structure/closet/body_bag/bluespace";
  protected override tooFull(): boolean {
    return this.contents.length >= this.mobStorageCapacity / 2;
  }
  protected override canFold(user: Human): boolean {
    if (!this.contents.some((c) => c instanceof FoldedBluespaceBag)) return true;
    user.toChat("<span class='warning'>You can't recursively fold bluespace body bags!</span>");
    return false;
  }
  protected override pack(into: FoldedBodyBag) {
    for (const A of [...this.contents] as Movable[]) {
      A.forceMove(into);
      if (A instanceof Living) A.toChat("<span class='userdanger'>You're suddenly forced into a tiny, compressed space!</span>");
    }
  }
}
registerType("/obj/structure/closet/body_bag/bluespace", BluespaceBodyBag);
