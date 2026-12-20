// Ported from game/objects/structures/safe.dm (safes and floor safes, cracked with a stethoscope or three
// explosions), modules/mining/lavaland/ruins/gym.dm (the punching bag and weight machines) and
// game/objects/structures/mop_bucket.dm.
import { world } from "../../engine/world";
import { ReagentFlag } from "../reagents/reagent_flags";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { IN_USE } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { SOUTH } from "@vmstation/shared";
import { Structure } from "./structures";
import { openUI, updateUIs, closeAllFor, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Reagents } from "../reagents/holder";
import { hideUnderfloor } from "../atmos/machines";
import { addMoodEvent } from "../mood";
import { applyStatus, defineStatus } from "../status_effects";
import { pick } from "../util";
import { sleep } from "../../engine/datum";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

// ---- safes ----
export class Safe extends Structure implements UIHost {
  override type = "/obj/structure/safe";
  /** blob_act(): safes are too tough for the blob */
  override blobAct() {
    return undefined;
  }
  override handleAtomDel() {
    updateUIs(this);
  }
  open = false;
  /** Tumbler positions and where they open, 0 to 71 */
  tumbler1Pos = Math.floor(Math.random() * 72);
  tumbler1Open = Math.floor(Math.random() * 72);
  tumbler2Pos = Math.floor(Math.random() * 72);
  tumbler2Open = Math.floor(Math.random() * 72);
  dial = 0;
  /** Combined weight class of the contents */
  space = 0;
  maxspace = 24;
  /** Tough, but three big enough explosions break the lock */
  explosionCount = 0;
  uiKind = "browse";
  uiSize: [number, number] = [350, 300];
  /** Mapped safes swallow the items placed on top of them */
  lateInitialize() {
    for (const c of [...(this.getTurf()?.contents ?? [])]) {
      if (!(c instanceof Item)) continue;
      if (this.space >= this.maxspace) return;
      if (c.wClass + this.space <= this.maxspace) {
        this.space += c.wClass;
        c.forceMove(this);
      }
    }
  }
  override updateIcon() {
    const base = this.isType("/obj/structure/safe/floor") ? "floorsafe" : "safe";
    this.iconState = this.open ? `${base}-open` : base;
  }
  checkUnlocked(user: Mob | null, canHear: boolean) {
    if (this.explosionCount > 2) return true;
    if (user && canHear) {
      if (this.tumbler1Pos === this.tumbler1Open) user.toChat(`<span class='italics'>You hear a ${pick(["tonk", "krunk", "plunk"])} from ${e(this.name)}.</span>`);
      if (this.tumbler2Pos === this.tumbler2Open) user.toChat(`<span class='italics'>You hear a ${pick(["tink", "krink", "plink"])} from ${e(this.name)}.</span>`);
    }
    if (this.tumbler1Pos === this.tumbler1Open && this.tumbler2Pos === this.tumbler2Open) {
      if (user) this.visibleMessage(`<i><b>${pick(["Spring", "Sprang", "Sproing", "Clunk", "Krunk"])}!</b></i>`);
      return true;
    }
    return false;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiCanUse(user: Mob) {
    return user instanceof Human && user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    let html = `<center>${link("open", `${this.open ? "Close" : "Open"} ${e(this.name)}`)} | ${link("decrement", "-")} ${this.dial} ${link("increment", "+")}`;
    if (this.open) html += `<table>${[...this.contents].reverse().map((p) => `<tr><td>${link("retrieve", e(p.name), { id: p.id })}</td></tr>`).join("")}</table>`;
    return { html: `${html}</center>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!(user instanceof Human)) return false;
    const canHear = user.held.some((i) => i?.isType("/obj/item/clothing/neck/stethoscope"));
    const dec = (n: number) => (n - 1 < 0 ? 71 : n - 1);
    const inc = (n: number) => (n + 1 > 71 ? 0 : n + 1);
    const clack = () => canHear && user.toChat(`<span class='italics'>You hear a ${pick(["clack", "scrape", "clank"])} from ${e(this.name)}.</span>`);
    const click = () => canHear && user.toChat(`<span class='italics'>You hear a ${pick(["click", "chink", "clink"])} from ${e(this.name)}.</span>`);
    switch (action) {
      case "open":
        if (!this.checkUnlocked(null, false)) return user.toChat(`<span class='warning'>You can't ${this.open ? "close" : "open"} ${e(this.name)}, the lock is engaged!</span>`), true;
        user.toChat(`<span class='notice'>You ${this.open ? "close" : "open"} ${e(this.name)}.</span>`);
        this.open = !this.open;
        this.updateIcon();
        return true;
      case "decrement":
        this.dial = dec(this.dial);
        if (this.dial === this.tumbler1Pos + 1 || this.dial === this.tumbler1Pos - 71) {
          this.tumbler1Pos = dec(this.tumbler1Pos);
          clack();
          if (this.tumbler1Pos === this.tumbler2Pos + 37 || this.tumbler1Pos === this.tumbler2Pos - 35) {
            this.tumbler2Pos = dec(this.tumbler2Pos);
            click();
          }
          this.checkUnlocked(user, canHear);
        }
        return true;
      case "increment":
        this.dial = inc(this.dial);
        if (this.dial === this.tumbler1Pos - 1 || this.dial === this.tumbler1Pos + 71) {
          this.tumbler1Pos = inc(this.tumbler1Pos);
          clack();
          if (this.tumbler1Pos === this.tumbler2Pos - 37 || this.tumbler1Pos === this.tumbler2Pos + 35) {
            this.tumbler2Pos = inc(this.tumbler2Pos);
            click();
          }
          this.checkUnlocked(user, canHear);
        }
        return true;
      case "retrieve": {
        const p = this.contents.find((c) => c.id === Number(params.id));
        if (!this.open || !(p instanceof Item) || !user.adjacent(this)) return false;
        user.putInHands(p);
        this.space -= p.wClass;
        return true;
      }
    }
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.open) {
      if (item.wClass + this.space > this.maxspace) return user.toChat(`<span class='notice'>${e(item.name)} won't fit in ${e(this.name)}.</span>`), true;
      if (!user.transferItemTo(item, this)) return user.toChat(`<span class='warning'>${e(item.name)} is stuck to your hand, you cannot put it in the safe!</span>`), true;
      this.space += item.wClass;
      user.toChat(`<span class='notice'>You put ${e(item.name)} in ${e(this.name)}.</span>`);
      updateUIs(this);
      return true;
    }
    if (item.isType("/obj/item/clothing/neck/stethoscope")) return user.toChat(`<span class='warning'>Hold ${e(item.name)} in one of your hands while you manipulate the dial!</span>`), true;
    return super.attackBy(item, user);
  }
  override exAct(severity: number, target?: unknown) {
    if (((severity === 2 && target === this) || severity === 1) && this.explosionCount < 3) {
      this.explosionCount++;
      const base = "A huge chunk of metal with a dial embedded in it. Fine print on the dial reads \"Scarborough Arms - 2 tumbler safe, guaranteed thermite resistant, explosion resistant, and assistant resistant.\"";
      this.desc = `${base}\n${["It looks a little banged up.", "It's pretty heavily damaged.", "The lock seems to be broken."][this.explosionCount - 1]}`;
    }
  }
  override destroy() {
    closeAllFor(this);
    super.destroy();
  }
}

export class FloorSafe extends Safe {
  override type = "/obj/structure/safe/floor";
  override lateInitialize() {
    super.lateInitialize();
    hideUnderfloor(this);
  }
}

// ---- the gym ----
defineStatus({ id: "exercised", duration: 120000 });
function exercised(user: Mob) {
  addMoodEvent(user, "exercise", "exercise");
  if (user instanceof Living) applyStatus(user, "exercised");
}

export class PunchingBag extends Structure {
  override type = "/obj/structure/punching_bag";
  override attackHand(user: Mob) {
    world.fx({ kind: "flick", id: this.id, state: "punchingbag2", duration: 500 }, this);
    this.playSound(pick(["sound/weapons/genhit1.ogg", "sound/weapons/genhit2.ogg", "sound/weapons/genhit3.ogg", "sound/weapons/punch1.ogg", "sound/weapons/punch2.ogg", "sound/weapons/punch3.ogg", "sound/weapons/punch4.ogg"]), 25, true, -1);
    exercised(user);
    return true;
  }
}

export class WeightMachine extends Structure {
  override type = "/obj/structure/weightmachine";
  get inUseState() {
    return this.isType("/obj/structure/weightmachine/weightlifter") ? "fitnessweight-c" : "fitnesslifter2";
  }
  get baseState() {
    return this.isType("/obj/structure/weightmachine/weightlifter") ? "fitnessweight" : "fitnesslifter";
  }
  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    if (this.objFlags & IN_USE) return user.toChat("<span class='warning'>It's already in use - wait a bit!</span>"), true;
    this.objFlags |= IN_USE;
    this.iconState = this.inUseState;
    user.dir = SOUTH;
    user.stun(8000);
    user.forceMove(this.getTurf());
    user.visibleMessage(`<B>${e(user.name)} is ${pick(["pushing it to the limit", "going into overdrive", "burning with determination", "rising up to the challenge", "getting strong now", "getting ripped"])}!</B>`);
    void this.animateMachine(user).then(() => {
      this.playSound("sound/machines/click.ogg", 60, true);
      this.objFlags &= ~IN_USE;
      user.pixelY = 0;
      this.iconState = this.baseState;
      user.toChat(pick(["You feel stronger!", "You feel like you can take on the world!", "You feel robust!", "You feel indestructible!"]));
      exercised(user);
    });
    return true;
  }
  async animateMachine(user: Living) {
    if (this.isType("/obj/structure/weightmachine/weightlifter")) {
      this.lifting = true;
      this.updateIcon();
      user.pixelY = 5;
      for (let reps = 1; reps <= 6 && user.loc === this.loc; reps++) {
        for (let inner = reps; inner > 0; inner--) {
          await sleep(300);
          user.pixelY = user.pixelY === 3 ? 5 : 3;
        }
        this.playSound("goon/sound/effects/spring.ogg", 60, true);
      }
      await sleep(300);
      user.pixelY = 2;
      await sleep(300);
      this.lifting = false;
      this.updateIcon();
      return;
    }
    for (let lifts = 1; lifts <= 6 && user.loc === this.loc; lifts++) {
      await sleep(300);
      user.pixelY = -2;
      await sleep(300);
      user.pixelY = -4;
      await sleep(300);
      this.playSound("goon/sound/effects/spring.ogg", 60, true);
    }
  }
  lifting = false;
  override buildOverlays() {
    return this.lifting ? [{ icon: this.icon, state: "fitnessweight-w", layer: 3.2 }] : [];
  }
}

// ---- the mop bucket ----
export class MopBucket extends Structure {
  override type = "/obj/structure/mopbucket";
  reagents!: Reagents;
  amountPerTransferFromThis = 5;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
    this.updateIcon();
  }
  onReagentChange() {
    this.updateIcon();
  }
  override buildOverlays() {
    return this.reagents?.total > 0 ? [{ icon: this.icon, state: "mopbucket_water" }] : [];
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/mop")) {
      const mop = item as Item & { reagents: Reagents };
      if (this.reagents.total < 1) return user.toChat(`${e(this.name)} is out of water!`), true;
      this.reagents.transferTo(mop.reagents, 5);
      user.toChat(`<span class='notice'>You wet ${e(item.name)} in ${e(this.name)}.</span>`);
      this.playSound("sound/effects/slosh.ogg", 25, true);
      this.updateIcon();
      return true;
    }
    // Not in the original, where the container is swung at the bucket first: it pours in through its afterattack
    if (item.isRefillable()) return false;
    const r = super.attackBy(item, user);
    this.updateIcon();
    return r;
  }
}

registerType("/obj/structure/safe", Safe);
registerType("/obj/structure/safe/floor", FloorSafe);
registerType("/obj/structure/punching_bag", PunchingBag);
registerType("/obj/structure/weightmachine", WeightMachine);
registerType("/obj/structure/mopbucket", MopBucket);
