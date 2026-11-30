// suit storage units: where the EVA suits live. open it, take the suit, helmet, mask and tank. close it with
// someone inside and run the UV cycle to "decontaminate" them (rip). ported from machinery/suit_storage_unit.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Machinery, NOPOWER, BROKEN } from "./machinery";
import { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";

type Slot = "suit" | "helmet" | "mask" | "storage";
const SLOTS: Slot[] = ["helmet", "suit", "mask", "storage"];

export class SuitStorageUnit extends Machinery implements UIHost {
  override type = "/obj/machinery/suit_storage_unit";
  suitType: string | null = null;
  helmetType: string | null = null;
  maskType: string | null = null;
  storageType: string | null = null;
  items: Record<Slot, Item | null> = { suit: null, helmet: null, mask: null, storage: null };
  stateOpen = false;
  locked = false;
  uv = false;
  /** emagged/hacked: the UV cycle cooks everything (and everyone) */
  uvSuper = false;
  uvCycles = 6;
  uiKind = "ssu";
  uiSize: [number, number] = [340, 300];

  override initialize() {
    super.initialize();
    const fill: [Slot, string | null][] = [["suit", this.suitType], ["helmet", this.helmetType], ["mask", this.maskType], ["storage", this.storageType]];
    for (const [slot, p] of fill) if (p && typeExists(p)) this.items[slot] = world.spawn<Item>(p, this);
    if (this.isType("/obj/machinery/suit_storage_unit/open")) this.openMachine();
    this.updateIcon();
  }
  occupantMob(): Living | null {
    return this.contents.find((c): c is Living => c instanceof Living) ?? null;
  }
  override updateIconState() {
    this.iconState = this.stateOpen ? "open" : "close";
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const s = (state: string) => o.push({ icon: this.icon, state });
    if (this.uv) s(this.uvSuper ? "super" : this.occupantMob() ? "uvhuman" : "uv");
    else if (this.stateOpen) {
      if (this.stat & BROKEN) s("broken");
      else {
        s("open");
        if (this.items.suit) s("suit");
        if (this.items.helmet) s("helm");
        if (this.items.storage) s("storage");
      }
    } else if (this.occupantMob()) s("human");
    return o;
  }
  override powerChange() {
    super.powerChange();
    if (this.stat & (NOPOWER | BROKEN) && !this.stateOpen) {
      this.openMachine();
      this.dumpContents();
    }
    this.updateIcon();
  }
  openMachine() {
    this.stateOpen = true;
    this.density = false;
    const m = this.occupantMob();
    if (m) m.forceMove(this.getTurf());
    this.updateIcon();
  }
  closeMachine(who: Living | null = null) {
    this.stateOpen = false;
    this.density = true;
    if (!who) who = (this.getTurf()?.contents.find((c) => c instanceof Living) as Living | undefined) ?? null;
    if (who && !who.anchored) who.forceMove(this);
    this.updateIcon();
  }
  dumpContents() {
    const t = this.getTurf();
    for (const s of SLOTS) {
      this.items[s]?.forceMove(t);
      this.items[s] = null;
    }
    this.occupantMob()?.forceMove(t);
    this.updateIcon();
  }
  /** someone dragged into the open unit (or climbing in) */
  async mouseDrop(dropped: Atom, user: Mob) {
    if (!(dropped instanceof Living) || !this.stateOpen || this.stat & (NOPOWER | BROKEN)) return false;
    if (this.occupantMob() || SLOTS.some((s) => this.items[s])) return user.toChat(`<span class='warning'>It's too cluttered inside to fit in!</span>`), true;
    if (!user.adjacent(this) || !user.adjacent(dropped)) return false;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts squeezing ${dropped === user ? "into" : `${escapeHtml(dropped.name)} into`} ${escapeHtml(this.name)}!</span>`);
    if (!(await user.doAfter(dropped === user ? 20 : 40, dropped, { needHands: false }))) return true;
    if (!this.stateOpen || this.occupantMob()) return true;
    this.closeMachine(dropped);
    log(LogCategory.Attack, `${user.ckey} put ${dropped.ckey ?? dropped.name} into a suit storage unit`);
    return true;
  }
  /** trapped inside: bang on the door until it gives (original breakout_time 30s) */
  relaymove(user: Mob) {
    if (this.locked || this.uv) {
      if (Date.now() < ((this as unknown as { lastBang?: number }).lastBang ?? 0)) return;
      (this as unknown as { lastBang: number }).lastBang = Date.now() + 3000;
      user.toChat("<span class='notice'>You lean on the back of the unit and start pushing the door open... (this will take about 30 seconds.)</span>");
      this.audibleMessage("<span class='italics'>You hear a thump from the suit storage unit.</span>");
      void user.doAfter(300, null, { needHands: false, ignoreMove: true }).then((ok) => {
        if (ok && this.occupantMob() === user) {
          this.locked = false;
          this.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`);
          this.openMachine();
        }
      });
      return;
    }
    this.openMachine();
  }
  cook() {
    if (this.uvCycles > 0) {
      this.uvCycles--;
      this.uv = true;
      this.locked = true;
      this.updateIcon();
      const m = this.occupantMob();
      if (m) {
        m.adjustFireLoss(this.uvSuper ? 20 + Math.floor(Math.random() * 17) : 10 + Math.floor(Math.random() * 7));
        (m as Living & { emote?(k: string): void }).emote?.("scream");
      }
      this.addTimer(() => this.cook(), 50);
      return;
    }
    this.uvCycles = 6;
    this.uv = false;
    this.locked = false;
    if (this.uvSuper) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s door creaks open with a loud whining noise. A cloud of foul black smoke escapes from its chamber.</span>`);
      this.playSound("sound/machines/airlock_alien_prying.ogg", 50, true);
      for (const s of SLOTS) {
        this.items[s]?.qdel();
        this.items[s] = null;
      }
    } else {
      this.visibleMessage(this.occupantMob() ? `<span class='warning'>${escapeHtml(this.name)}'s door slides open, barraging you with the nauseating smell of charred flesh.</span>` : `<span class='notice'>${escapeHtml(this.name)}'s door slides open. The glowing yellow lights dim to a gentle green.</span>`);
      this.playSound("sound/machines/airlockclose.ogg", 25, true);
      // scrubs the blood off everything inside
      for (const s of SLOTS) (this.items[s] as Movable & { clean?(): void } | null)?.clean?.();
    }
    this.openMachine();
    updateUIs(this);
  }
  override emagAct(user: Mob | null) {
    if (this.uvSuper) return false;
    this.uvSuper = true;
    user?.toChat("<span class='warning'>You short out the unit's UV safeties.</span>");
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.stateOpen && this.isOperational() && !(item.isTool("crowbar") || item.isTool("screwdriver"))) {
      if (this.occupantMob()) return user.toChat("<span class='warning'>The unit's storage area is too cluttered!</span>"), true;
      const slot: Slot = item.isType("/obj/item/clothing/suit") ? "suit" : item.isType("/obj/item/clothing/head") ? "helmet" : item.isType("/obj/item/clothing/mask") ? "mask" : "storage";
      if (this.items[slot]) return user.toChat(`<span class='warning'>The unit already contains ${slot === "storage" ? "something in the auxiliary storage compartment" : `a ${slot}`}!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.items[slot] = item;
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} inserts ${escapeHtml(item.name)} into ${escapeHtml(this.name)}</span>`, `<span class='notice'>You load ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`, undefined, user);
      this.updateIcon();
      updateUIs(this);
      return true;
    }
    if (item.isTool("crowbar") && !this.stateOpen && !this.locked && (this.stat & (NOPOWER | BROKEN))) {
      this.openMachine();
      this.dumpContents();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (user.loc === this) return true;
    openUI(user, this);
    return true;
  }
  uiData() {
    return {
      open: this.stateOpen,
      locked: this.locked,
      uv: this.uv,
      broken: !!(this.stat & BROKEN),
      occupied: !!this.occupantMob(),
      items: SLOTS.map((s) => ({ slot: s, name: this.items[s]?.name ?? null })),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.uv || !this.isOperational()) return false;
    switch (action) {
      case "door":
        if (this.stateOpen) this.closeMachine();
        else if (!this.locked) this.openMachine();
        return true;
      case "lock":
        if (this.stateOpen) return false;
        this.locked = !this.locked;
        return true;
      case "uv": {
        if (this.stateOpen || this.locked) return false;
        const m = this.occupantMob();
        if (m) log(LogCategory.Attack, `${user.ckey} started a UV cycle on ${m.ckey ?? m.name} in a suit storage unit${this.uvSuper ? " (emagged)" : ""}`);
        this.cook();
        return true;
      }
      case "dispense": {
        if (!this.stateOpen) return false;
        const s = String(params.slot) as Slot;
        const it = SLOTS.includes(s) ? this.items[s] : null;
        if (!it) return false;
        this.items[s] = null;
        it.forceMove(this.getTurf());
        user.putInHands(it);
        this.updateIcon();
        return true;
      }
    }
    return false;
  }
  override exited(thing: Movable, newLoc: Atom | null) {
    super.exited(thing, newLoc);
    for (const s of SLOTS) if (this.items[s] === thing) this.items[s] = null;
  }
}

registerType("/obj/machinery/suit_storage_unit", SuitStorageUnit);
