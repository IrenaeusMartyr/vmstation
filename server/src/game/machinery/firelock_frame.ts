// The firelock frame (firedoor.dm's /obj/structure/firelock_frame): bolt it down into a firelock, or reinforce
// it with plasteel for a heavy one. Kept apart from doors.ts, which structures.ts depends on
import type { Rcd } from "../items/rcd";
import { RCD_UPGRADE_SIMPLE_CIRCUITS, type RcdVals } from "../rcd_defines";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Firedoor, CONSTRUCTION_PANEL_OPEN, CONSTRUCTION_WIRES_EXPOSED, CONSTRUCTION_GUTTED, CONSTRUCTION_NOCIRCUIT } from "./doors";

/** The firelock frame, built up into a firelock (or a heavy one with plasteel) */
export class FirelockFrame extends Structure {
  override type = "/obj/structure/firelock_frame";
  override rcdVals(_user: Mob, rcd: Rcd): RcdVals | false {
    if (this.constructionStep === CONSTRUCTION_NOCIRCUIT && rcd.upgrade & RCD_UPGRADE_SIMPLE_CIRCUITS) return { mode: RCD_UPGRADE_SIMPLE_CIRCUITS, delay: 20, cost: 1 };
    return false;
  }
  override rcdAct(user: Mob, _rcd: Rcd, passedMode: number) {
    if (passedMode !== RCD_UPGRADE_SIMPLE_CIRCUITS) return false;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} fabricates a circuit and places it into ${escapeHtml(this.name)}.</span>`, "<span class='notice'>You adapt a firelock circuit and slot it into the assembly.</span>");
    this.constructionStep = CONSTRUCTION_GUTTED;
    this.updateIcon();
    return true;
  }
  constructionStep = CONSTRUCTION_NOCIRCUIT;
  reinforced = false;

  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/firelock_frame/heavy")) this.reinforced = true;
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `frame${this.constructionStep}`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    switch (this.constructionStep) {
      case CONSTRUCTION_PANEL_OPEN:
        l.push("<span class='notice'>It is <i>unbolted</i> from the floor. A small <b>loosely connected</b> metal plate is covering the wires.</span>");
        if (!this.reinforced) l.push("<span class='notice'>It could be reinforced with plasteel.</span>");
        break;
      case CONSTRUCTION_WIRES_EXPOSED:
        l.push("<span class='notice'>The maintenance plate has been <i>pried away</i>, and <b>wires</b> are trailing.</span>");
        break;
      case CONSTRUCTION_GUTTED:
        l.push("<span class='notice'>The maintenance panel is missing <i>wires</i> and the circuit board is <b>loosely connected</b>.</span>");
        break;
      case CONSTRUCTION_NOCIRCUIT:
        l.push("<span class='notice'>There are no <i>firelock electronics</i> in the frame. The frame could be <b>cut</b> apart.</span>");
        break;
    }
    return l;
  }

  override async attackBy(c: Item, user: Mob) {
    const me = escapeHtml(this.name), who = escapeHtml(user.name);
    const step = this.constructionStep;
    const stack = c as Item & { amount: number; use(n: number): boolean };
    switch (step) {
      case CONSTRUCTION_PANEL_OPEN:
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} starts prying something out from ${me}...</span>`, "<span class='notice'>You begin prying out the wire cover...</span>");
          if (!(await c.useTool(this, user, 50)) || this.constructionStep !== step) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.visibleMessage(`<span class='notice'>${who} pries out a metal plate from ${me}, exposing the wires.</span>`, `<span class='notice'>You remove the cover plate from ${me}, exposing the wires.</span>`);
          this.constructionStep = CONSTRUCTION_WIRES_EXPOSED;
          this.updateIcon();
          return true;
        }
        if (c.isTool("wrench")) {
          const hasLock = () => !!this.getTurf()?.contents.some((x) => x instanceof Firedoor);
          if (hasLock()) return user.toChat("<span class='warning'>There's already a firelock there.</span>"), true;
          user.visibleMessage(`<span class='notice'>${who} starts bolting down ${me}...</span>`, `<span class='notice'>You begin bolting ${me}...</span>`);
          if (!(await c.useTool(this, user, 30)) || hasLock() || this.destroyed) return true;
          user.visibleMessage(`<span class='notice'>${who} finishes the firelock.</span>`, "<span class='notice'>You finish the firelock.</span>");
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          world.spawn(this.reinforced ? "/obj/machinery/door/firedoor/heavy" : "/obj/machinery/door/firedoor", this.getTurf()!);
          this.qdel();
          return true;
        }
        if (c.isType("/obj/item/stack/sheet/plasteel")) {
          if (this.reinforced) return user.toChat(`<span class='warning'>${me} is already reinforced.</span>`), true;
          if (stack.amount < 2) return user.toChat(`<span class='warning'>You need more plasteel to reinforce ${me}.</span>`), true;
          user.visibleMessage(`<span class='notice'>${who} begins reinforcing ${me}...</span>`, `<span class='notice'>You begin reinforcing ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(60, this)) || this.constructionStep !== step || this.reinforced || stack.amount < 2) return true;
          user.visibleMessage(`<span class='notice'>${who} reinforces ${me}.</span>`, `<span class='notice'>You reinforce ${me}.</span>`);
          stack.use(2);
          this.reinforced = true;
          return true;
        }
        break;
      case CONSTRUCTION_WIRES_EXPOSED:
        if (c.isTool("wirecutter")) {
          user.visibleMessage(`<span class='notice'>${who} starts cutting the wires from ${me}...</span>`, `<span class='notice'>You begin removing ${me}'s wires...</span>`);
          if (!(await c.useTool(this, user, 60)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} removes the wires from ${me}.</span>`, `<span class='notice'>You remove the wiring from ${me}, exposing the circuit board.</span>`);
          world.spawn("/obj/item/stack/cable_coil", this.getTurf()!, { amount: 5 });
          this.constructionStep = CONSTRUCTION_GUTTED;
          this.updateIcon();
          return true;
        }
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} starts prying a metal plate into ${me}...</span>`, `<span class='notice'>You begin prying the cover plate back onto ${me}...</span>`);
          if (!(await c.useTool(this, user, 80)) || this.constructionStep !== step) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.visibleMessage(`<span class='notice'>${who} pries the metal plate into ${me}.</span>`, `<span class='notice'>You pry ${me}'s cover plate into place, hiding the wires.</span>`);
          this.constructionStep = CONSTRUCTION_PANEL_OPEN;
          this.updateIcon();
          return true;
        }
        break;
      case CONSTRUCTION_GUTTED:
        if (c.isTool("crowbar")) {
          user.visibleMessage(`<span class='notice'>${who} begins removing the circuit board from ${me}...</span>`, `<span class='notice'>You begin prying out the circuit board from ${me}...</span>`);
          if (!(await c.useTool(this, user, 50)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} removes ${me}'s circuit board.</span>`, `<span class='notice'>You remove the circuit board from ${me}.</span>`);
          world.spawn("/obj/item/electronics/firelock", this.getTurf()!);
          this.constructionStep = CONSTRUCTION_NOCIRCUIT;
          this.updateIcon();
          return true;
        }
        if (c.isType("/obj/item/stack/cable_coil")) {
          if (stack.amount < 5) return user.toChat(`<span class='warning'>You need more wires to add wiring to ${me}.</span>`), true;
          user.visibleMessage(`<span class='notice'>${who} begins wiring ${me}...</span>`, `<span class='notice'>You begin adding wires to ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(60, this)) || this.constructionStep !== step || stack.amount < 5) return true;
          user.visibleMessage(`<span class='notice'>${who} adds wires to ${me}.</span>`, `<span class='notice'>You wire ${me}.</span>`);
          stack.use(5);
          this.constructionStep = CONSTRUCTION_WIRES_EXPOSED;
          this.updateIcon();
          return true;
        }
        break;
      case CONSTRUCTION_NOCIRCUIT:
        if (c.isTool("welder")) {
          if (!(c as Item & { isOn?: () => boolean }).isOn?.()) return false;
          user.visibleMessage(`<span class='notice'>${who} begins cutting apart ${me}'s frame...</span>`, `<span class='notice'>You begin slicing ${me} apart...</span>`);
          if (!(await c.useTool(this, user, 40, 50)) || this.constructionStep !== step) return true;
          user.visibleMessage(`<span class='notice'>${who} cuts apart ${me}!</span>`, `<span class='notice'>You cut ${me} into metal.</span>`);
          const t = this.getTurf()!;
          world.spawn("/obj/item/stack/sheet/metal", t, { amount: 3 });
          if (this.reinforced) world.spawn("/obj/item/stack/sheet/plasteel", t, { amount: 2 });
          this.qdel();
          return true;
        }
        if (c.isType("/obj/item/electronics/firelock")) {
          user.visibleMessage(`<span class='notice'>${who} starts adding ${escapeHtml(c.name)} to ${me}...</span>`, `<span class='notice'>You begin adding a circuit board to ${me}...</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          if (!(await user.doAfter(40, this)) || this.constructionStep !== step) return true;
          user.unequip(c, true);
          c.qdel();
          user.visibleMessage(`<span class='notice'>${who} adds a circuit to ${me}.</span>`, `<span class='notice'>You insert and secure ${escapeHtml(c.name)}.</span>`);
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          this.constructionStep = CONSTRUCTION_GUTTED;
          this.updateIcon();
          return true;
        }
        break;
    }
    return super.attackBy(c, user);
  }
}

registerType("/obj/structure/firelock_frame", FirelockFrame);
