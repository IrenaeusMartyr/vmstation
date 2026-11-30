// Small service machines. Ported from modules/paperwork/ticketmachine.dm (the HoP's ticket machine, its button
// and the tickets), game/machinery/PDApainter.dm and game/machinery/aug_manipulator.dm (the augment manipulator).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { Machinery, BROKEN } from "./machinery";
import { Button } from "./station";
import { openUI, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Bodypart } from "../mobs/limbs";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

/** Shared welder repair for broken service machines */
async function weldRepair(m: Machinery, tool: Item, user: Mob, needBroken: boolean) {
  user.visibleMessage(`${e(user.name)} is repairing ${e(m.name)}.`, `<span class='notice'>You begin repairing ${e(m.name)}...</span>`);
  if (!(await tool.useTool(m, user, 40, 50))) return;
  if (needBroken && !(m.stat & BROKEN)) return;
  user.toChat(`<span class='notice'>You repair ${e(m.name)}.</span>`);
  m.stat &= ~BROKEN;
  m.objIntegrity = m.maxIntegrity;
  m.updateIcon();
}

// ---- the ticket machine ----
export class TicketMachine extends Machinery {
  override type = "/obj/machinery/ticket_machine";
  ticketNumber = 0;
  currentNumber = 0;
  maxNumber = 999;
  /** Deciseconds between tickets, so the clown can't take the whole roll at once */
  cooldown = 50;
  ready = true;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIcon() {
    this.iconState = this.ticketNumber <= 200 ? "ticketmachine_100" : this.ticketNumber <= 800 ? "ticketmachine_50" : "ticketmachine_0";
    this.maptext = String(this.currentNumber);
  }
  /** The button: next customer */
  increment() {
    if (this.currentNumber >= this.ticketNumber) return;
    this.playSound("sound/misc/announce_dig.ogg", 50, false);
    this.say("Next customer, please!");
    this.currentNumber++;
    this.updateIcon();
  }
  override emagAct(user: Mob) {
    if (this.emagged) return false;
    user.toChat(`<span class='warning'>You overload ${e(this.name)}'s bureaucratic logic circuitry to its MAXIMUM setting.</span>`);
    this.ticketNumber = Math.floor(Math.random() * 1000);
    this.emagged = true;
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "multitool") {
      (item as Item & { buffer?: Atom | null }).buffer = this;
      user.toChat(`<span class='notice'>You store linkage information in ${e(item.name)}'s buffer.</span>`);
      return true;
    }
    if (item.isType("/obj/item/hand_labeler_refill") || item instanceof TicketStub) void this.feed(item, user);
    else return super.attackBy(item, user);
    return true;
  }
  async feed(item: Item, user: Mob) {
    if (this.ticketNumber >= this.maxNumber) return user.toChat(`<span class='notice'>${e(this.name)} refuses ${e(item.name)}! Perhaps it's already full?</span>`);
    if (item instanceof TicketStub) {
      user.toChat(`<span class='warning'>You start to cram ${e(item.name)} into ${e(this.name)}'s recycling bin.</span>`);
      if (await user.doAfter(20, this)) item.qdel();
      return;
    }
    user.toChat(`<span class='notice'>You start to refill ${e(this.name)}'s ticket holder (doing this will reset its ticket count!).</span>`);
    if (!(await user.doAfter(30, this))) return;
    user.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)} as it whirrs nondescriptly.</span>`);
    item.qdel();
    this.ticketNumber = this.currentNumber = 0;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (!this.ready) return user.toChat("Temporarily unable to dispense ticket, please be patient!"), true;
    if (this.ticketNumber >= this.maxNumber) return user.toChat("Ticket supply depleted, please refill this unit with a hand labeller refill cartridge!"), true;
    this.ready = false;
    this.playSound("sound/machines/terminal_insert_disc.ogg", 100, false);
    this.addTimer(() => (this.ready = true), this.cooldown);
    this.ticketNumber++;
    user.toChat(`<span class='notice'>You take a ticket from ${e(this.name)}, looks like you're customer #${this.ticketNumber}...</span>`);
    const ticket = world.spawn<TicketStub>("/obj/item/ticket_machine_ticket", this.getTurf()!);
    ticket.number = this.ticketNumber;
    ticket.name = `Ticket #${this.ticketNumber}`;
    ticket.maptext = `<font color='#000000'>${this.ticketNumber}</font>`;
    user.putInHands(ticket);
    if (this.emagged && user instanceof Living) {
      // It dispenses burning tickets now
      user.dropItem(ticket);
      ticket.qdel();
      user.fireStacks += 1;
      user.igniteMob();
    }
    return true;
  }
}

export class TicketStub extends Item {
  override type = "/obj/item/ticket_machine_ticket";
  number = 0;
  override attackBy(item: Item, user: Mob) {
    if (item.heat > 0) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} lights ${e(this.name)} on fire!</span>`, "<span class='danger'>You light it on fire!</span>");
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** The HoP's button: it calls the next number on the machine it's linked to */
export class TicketButton extends Button {
  override type = "/obj/machinery/button/ticket_machine";
  linked: TicketMachine | null = null;
  machine(): TicketMachine | null {
    if (this.linked && !this.linked.destroyed) return this.linked;
    if (this.mapId === null) return null;
    return ([...world.atoms.values()].find((a) => a instanceof TicketMachine && a.mapId !== null && String(a.mapId) === String(this.mapId)) as TicketMachine | undefined) ?? null;
  }
  override attackHand(user: Mob) {
    if (this.stat & BROKEN) return false;
    this.playSound("sound/machines/button.ogg", 30, true);
    if (Date.now() < this.cooldownUntil) return true;
    this.cooldownUntil = Date.now() + 1000;
    this.machine()?.increment();
    void user;
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "multitool") {
      const buf = (item as Item & { buffer?: Atom | null }).buffer;
      if (!(buf instanceof TicketMachine)) return true;
      this.linked = buf;
      this.mapId = null;
      user.toChat(`<span class='warning'>You've linked ${e(this.name)} to ${e(buf.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

// ---- the PDA painter ----
const PAINTER_BLOCKED = ["/obj/item/pda/ai/pai", "/obj/item/pda/ai", "/obj/item/pda/heads", "/obj/item/pda/clear", "/obj/item/pda/syndicate", "/obj/item/pda/chameleon", "/obj/item/pda/chameleon/broken"];
let pdaStyles: { iconState: string; desc: string }[] | null = null;
function paintSchemes() {
  if (!pdaStyles) {
    const seen = new Set<string>();
    pdaStyles = [];
    for (const p of ["/obj/item/pda", ...subtypesOf("/obj/item/pda")]) {
      if (PAINTER_BLOCKED.includes(p)) continue;
      const v = resolvedVars(p) as { iconState?: string; desc?: string };
      if (!v.iconState || seen.has(v.iconState)) continue;
      seen.add(v.iconState);
      pdaStyles.push({ iconState: v.iconState, desc: String(v.desc ?? "") });
    }
  }
  return pdaStyles;
}

/** Shared by the PDA painter and the augment manipulator: hold one thing, pick a style, spit it out */
abstract class Painter extends Machinery implements UIHost {
  stored: Item | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [300, 420];
  abstract accepts(item: Item, user: Mob): boolean;
  abstract styles(): string[];
  abstract apply(style: string): void;
  get baseState() {
    return String((resolvedVars(this.type) as { iconState?: string }).iconState ?? "pdapainter");
  }
  override updateIconState() {
    this.iconState = this.stat & BROKEN ? `${this.baseState}-broken` : this.powered() ? this.baseState : `${this.baseState}-off`;
  }
  override buildOverlays() {
    return this.stored && !(this.stat & BROKEN) ? [{ icon: this.icon, state: `${this.baseState}-closed` }] : [];
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }
  override objBreak() {
    if (!(this.stat & BROKEN)) {
      this.stat |= BROKEN;
      this.updateIcon();
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (item.toolBehaviour === "welder" && user.intent !== Intent.Harm) {
      if (this.objIntegrity >= this.maxIntegrity && !(this.stat & BROKEN)) return user.toChat(`<span class='notice'>${e(this.name)} does not need repairs.</span>`), true;
      void weldRepair(this, item, user, true);
      return true;
    }
    if (this.stat & BROKEN) return super.attackBy(item, user);
    if (item.toolBehaviour === "wrench") {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
      this.playSound("sound/items/ratchet.ogg", 50, true);
      this.powerChange();
      return true;
    }
    if (this.accepts(item, user)) {
      if (this.stored) return user.toChat("<span class='warning'>There is already something inside!</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.stored = item;
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.stored) return user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`), true;
    if (this.stat & BROKEN) {
      // Otherwise it would be stuck until repaired
      this.eject();
      user.toChat("<span class='info'>You manage to eject the loaded item.</span>");
      return true;
    }
    openUI(user, this);
    return true;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    let html = `<center><b>${e(this.stored?.name ?? "Empty")}</b></center><hr>`;
    html += this.styles().map((s) => link("paint", e(s), { style: s })).join("<br>");
    html += `<hr>${link("eject", "Eject")}`;
    return { html };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "eject") this.eject(user);
    else if (action === "paint" && this.stored && this.styles().includes(String(params.style))) {
      this.apply(String(params.style));
      this.eject(user);
    } else return false;
    return true;
  }
  altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.eject(user);
    return true;
  }
  eject(user?: Mob) {
    if (!this.stored) return void user?.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
    this.stored.forceMove(this.getTurf());
    this.stored = null;
    this.updateIcon();
  }
  override exAct(severity: number) {
    this.stored?.exAct(severity);
    super.exAct(severity);
  }
  override destroy() {
    this.stored?.forceMove(this.getTurf());
    this.stored = null;
    super.destroy();
  }
}

export class PdaPainter extends Painter {
  override type = "/obj/machinery/pdapainter";
  accepts(item: Item) {
    return item.isType("/obj/item/pda");
  }
  styles() {
    return paintSchemes().map((s) => s.iconState);
  }
  apply(style: string) {
    const s = paintSchemes().find((p) => p.iconState === style);
    if (!s || !this.stored) return;
    this.stored.iconState = s.iconState;
    this.stored.desc = s.desc;
  }
}

/** Augment styles: the icon file the robotic limb is drawn from */
export const AUG_STYLES: Record<string, string> = {
  standard: "icons/mob/augmentation/augments",
  engineer: "icons/mob/augmentation/augments_engineer",
  security: "icons/mob/augmentation/augments_security",
  mining: "icons/mob/augmentation/augments_mining",
};

export class AugManipulator extends Painter {
  override type = "/obj/machinery/aug_manipulator";
  accepts(item: Item, user: Mob) {
    if (!(item instanceof Bodypart)) return false;
    if (!item.robotic) {
      user.toChat("<span class='warning'>The machine only accepts cybernetics!</span>");
      return false;
    }
    return true;
  }
  styles() {
    return Object.keys(AUG_STYLES);
  }
  apply(style: string) {
    if (!(this.stored instanceof Bodypart)) return;
    this.stored.augIcon = AUG_STYLES[style];
    this.stored.icon = AUG_STYLES[style];
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.stored) user.toChat("<span class='notice'>Alt-click to eject the limb.</span>");
    return out;
  }
}

registerType("/obj/machinery/ticket_machine", TicketMachine);
registerType("/obj/item/ticket_machine_ticket", TicketStub);
registerType("/obj/machinery/button/ticket_machine", TicketButton);
registerType("/obj/machinery/pdapainter", PdaPainter);
registerType("/obj/machinery/aug_manipulator", AugManipulator);
