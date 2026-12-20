// Small service machines. Ported from modules/paperwork/ticketmachine.dm (the HoP's ticket machine, its button
// and the tickets), game/machinery/PDApainter.dm and game/machinery/aug_manipulator.dm (the augment manipulator).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Intent, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { Machinery, BROKEN } from "./machinery";
import { Living } from "../mobs/living";
import { Bodypart } from "../mobs/limbs";
import { pThem } from "../util";
import { prob, rand } from "../util";

const e = escapeHtml;

// ---- the ticket machine ----
export class TicketMachine extends Machinery {
  override type = "/obj/machinery/ticket_machine";
  /** The last ticket handed out */
  ticketNumber = 0;
  /** The customer being served */
  currentNumber = 0;
  /** Past this the numbers don't fit, and it has to be refilled */
  maxNumber = 999;
  /** Milliseconds between tickets, so the clown can't take the whole roll at once */
  cooldown = 5000;
  ready = true;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIcon() {
    // An idea of how many tickets are left
    this.iconState = this.ticketNumber <= 200 ? "ticketmachine_100" : this.ticketNumber <= 800 ? "ticketmachine_50" : "ticketmachine_0";
    // So that the numbers align
    this.maptextAt = { x: this.ticketNumber <= 9 ? 13 : this.ticketNumber <= 99 ? 10 : 8, y: 10 };
    this.maptext = String(this.ticketNumber);
  }
  /** The button: next customer. The display counts the tickets, so who's next is said aloud */
  increment() {
    if (this.currentNumber >= this.ticketNumber) return;
    this.playSound("sound/misc/announce_dig.ogg", 50, false);
    this.currentNumber++;
    this.say(`Customer #${this.currentNumber}, please!`);
  }
  /** It dispenses burning tickets from now on, and starts from some number or other */
  override emagAct(user: Mob) {
    if (this.emagged) return false;
    user.toChat(`<span class='warning'>You overload ${e(this.name)}'s bureaucratic logic circuitry to its MAXIMUM setting.</span>`);
    this.ticketNumber = rand(0, 999);
    this.emagged = true;
    this.updateIcon();
    return true;
  }
  override multitoolAct(user: Mob, I: Item) {
    (I as Item & { buffer?: Atom | null }).buffer = this;
    user.toChat(`<span class='notice'>You store linkage information in ${e(I.name)}'s buffer.</span>`);
    return true;
  }
  override async attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    await super.attackBy(item, user, params);
    if (this.ticketNumber >= this.maxNumber) return user.toChat(`<span class='notice'>${e(this.name)} refuses ${e(item.name)}!, perhaps it's already full?.</span>`), true;
    if (item.isType("/obj/item/hand_labeler_refill")) {
      user.toChat(`<span class='notice'>You start to refill ${e(this.name)}'s ticket holder (doing this will reset its ticket count!).</span>`);
      if (!(await user.doAfter(3000, this))) return true;
      user.toChat(`<span class='notice'>You insert ${e(item.name)} into ${e(this.name)} as it whirrs nondescriptly.</span>`);
      item.qdel();
      this.ticketNumber = this.currentNumber = 0;
      this.maxNumber = 999;
      this.updateIcon();
    } else if (item instanceof TicketStub) {
      user.toChat(`<span class='warning'>You start to cram ${e(item.name)} into ${e(this.name)}'s recycling bin.</span>`);
      // A slight delay, so they don't throw their ticket away by accident and move to the BACK OF THE LINE
      if (await user.doAfter(2000, this)) item.qdel();
    }
    return true;
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!this.ready) return user.toChat("Temporarily unable to dispense ticket, please be patient!"), true;
    if (this.ticketNumber >= this.maxNumber) return user.toChat("Ticket supply depleted, please refill this unit with a hand labeller refill cartridge!"), true;
    this.ready = false;
    this.playSound("sound/machines/terminal_insert_disc.ogg", 100, false);
    this.addTimer(() => (this.ready = true), this.cooldown);
    this.ticketNumber++;
    this.updateIcon();
    user.toChat(`<span class='notice'>You take a ticket from ${e(this.name)}, looks like you're customer #${this.ticketNumber}...</span>`);
    const ticket = world.spawn<TicketStub>("/obj/item/ticket_machine_ticket", this.getTurf()!);
    ticket.name = `Ticket #${this.ticketNumber}`;
    ticket.maptextAt = { x: 7, y: 10 };
    ticket.maptext = `#000000|${this.ticketNumber}`;
    user.putInHands(ticket);
    if (this.emagged) {
      ticket.fireAct(0, 0);
      user.dropItem(ticket);
      if (user instanceof Living) {
        user.adjustFireStacks(1);
        user.igniteMob();
      }
    }
    return true;
  }
}

export class TicketStub extends Item {
  override type = "/obj/item/ticket_machine_ticket";
  override attackBy(P: Item, user: Mob, params?: Record<string, unknown>) {
    void super.attackBy(P, user, params);
    if (!P.isHot()) return true;
    if (user instanceof Living && user.hasTrait(Trait.Clumsy) && prob(10)) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} accidentally ignites ${pThem(user)}self!</span>`, "<span class='userdanger'>You miss the paper and accidentally light yourself on fire!</span>");
      user.dropItem(P);
      user.adjustFireStacks(1);
      user.igniteMob();
      return true;
    }
    user.visibleMessage(`<span class='danger'>${e(user.name)} lights ${e(this.name)} ablaze with ${e(P.name)}!</span>`, `<span class='danger'>You light ${e(this.name)} on fire!</span>`);
    this.fireAct(0, 0);
    return true;
  }
}

// ---- the PDA painter and the augment manipulator ----
/** PDAs go by their sprite's name in the painter's list, since they're all called a PDA */
const PAINTER_BLOCKED = ["/obj/item/pda/ai/pai", "/obj/item/pda/ai", "/obj/item/pda/heads", "/obj/item/pda/clear", "/obj/item/pda/syndicate", "/obj/item/pda/chameleon", "/obj/item/pda/chameleon/broken"];
let pdaStyles: Map<string, string> | null = null;
/** colorlist: each PDA's sprite and description */
function colorlist(): Map<string, string> {
  if (!pdaStyles) {
    pdaStyles = new Map();
    for (const p of ["/obj/item/pda", ...subtypesOf("/obj/item/pda")]) {
      if (PAINTER_BLOCKED.includes(p)) continue;
      const v = resolvedVars(p) as { iconState?: string; desc?: string };
      if (v.iconState && !pdaStyles.has(v.iconState)) pdaStyles.set(v.iconState, String(v.desc ?? ""));
    }
  }
  return pdaStyles;
}

/** What the two have in common: one thing goes in, a style is picked for it and it comes back out */
abstract class Painter extends Machinery {
  stored: Item | null = null;
  /** What the welder's user is seen doing */
  protected abstract repairing: string;
  /** What to ask, and the styles to pick from */
  protected abstract styles(): [string, string[]];
  protected abstract apply(stored: Item, style: string): void;
  /** Tries to put this in, saying why not if it won't go; false if it isn't something for this machine */
  protected abstract load(item: Item, user: Mob): boolean;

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

  protected insert(item: Item, user: Mob) {
    if (!user.transferItemTo(item, this)) return;
    this.stored = item;
    addFingerprint(item, user);
    this.updateIcon();
  }
  /** Welded for four seconds, which only matters if it was broken */
  protected async weld(tool: Item, user: Mob) {
    if (!tool.toolStartCheck(user, 0)) return;
    user.visibleMessage(`${e(user.name)} ${this.repairing} ${e(this.name)}.`, `<span class='notice'>You begin repairing ${e(this.name)}...</span>`, "<span class='italics'>You hear welding.</span>");
    if (!(await tool.useTool(this, user, 4000, 50)) || !(this.stat & BROKEN)) return;
    user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
    this.stat &= ~BROKEN;
    this.objIntegrity = this.maxIntegrity;
    this.updateIcon();
  }
  protected async unfasten(user: Mob, tool: Item) {
    await this.defaultUnfastenWrench(user, tool);
    this.powerChange();
  }
  protected async pickStyle(user: Mob) {
    const [question, styles] = this.styles();
    const style = await prompts.choose(user, question, styles);
    // is it still there?
    if (!style || !user.adjacent(this) || !this.stored) return;
    this.apply(this.stored, style);
    this.eject(user);
  }
  eject(user: Mob | null = null) {
    if (!this.stored) return void user?.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
    this.stored.forceMove(this.dropLocation());
    this.stored = null;
    this.updateIcon();
  }
  onDeconstruction() {
    this.stored?.forceMove(this.loc);
    this.stored = null;
  }
  override contentsExplosion(severity: number, target?: Atom) {
    this.stored?.exAct(severity, target);
  }
  override handleAtomDel(A: Atom) {
    if (A !== this.stored) return;
    this.stored = null;
    this.updateIcon();
  }
  override destroy() {
    this.stored?.qdel();
    this.stored = null;
    super.destroy();
  }
}

export class PdaPainter extends Painter {
  override type = "/obj/machinery/pdapainter";
  protected override repairing = "is repairing";
  protected override styles(): [string, string[]] {
    return ["Select your color!", [...colorlist().keys()]];
  }
  protected override apply(pda: Item, style: string) {
    pda.iconState = style;
    pda.desc = colorlist().get(style) ?? "";
  }
  protected override load(item: Item, user: Mob) {
    if (!item.isType("/obj/item/pda")) return false;
    if (this.stored) user.toChat("<span class='warning'>There is already a PDA inside!</span>");
    else this.insert(item, user);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (this.stat & BROKEN) {
      if (item.toolBehaviour !== "welder" || user.intent === Intent.Harm) return super.attackBy(item, user, params);
      return this.weld(item, user).then(() => true);
    }
    if (item.toolBehaviour === "wrench") return this.unfasten(user, item).then(() => true);
    return this.load(item, user) || super.attackBy(item, user, params);
  }
  /** deconstruct(): smashed, it stays there broken */
  override deconstruct() {
    if (this.flags1 & NODECONSTRUCT_1 || this.stat & BROKEN) return;
    this.stat |= BROKEN;
    this.updateIcon();
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!this.stored) return user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`), true;
    if (this.stat & BROKEN) {
      // otherwise the PDA is stuck until repaired
      this.eject();
      user.toChat("<span class='info'>You manage to eject the loaded PDA.</span>");
    } else void this.pickStyle(user);
    return true;
  }
  /** verb/ejectpda() */
  contextVerbs(user: Mob) {
    return user.adjacent(this) ? [{ name: "ejectpda", label: "Eject PDA" }] : [];
  }
  runContextVerb(user: Mob, name: string) {
    if (name === "ejectpda" && user.adjacent(this) && !user.stat && !user.restrained()) this.eject(user);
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
  protected override repairing = "begins repairing";
  protected override styles(): [string, string[]] {
    return ["Select style.", Object.keys(AUG_STYLES)];
  }
  protected override apply(part: Item, style: string) {
    part.icon = AUG_STYLES[style];
  }
  protected override load(item: Item, user: Mob) {
    if (!(item instanceof Bodypart)) return false;
    if (!item.robotic) user.toChat("<span class='warning'>The machine only accepts cybernetics!</span>");
    else if (this.stored) user.toChat("<span class='warning'>There is already something inside!</span>");
    else this.insert(item, user);
    return true;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item.toolBehaviour === "wrench") return this.unfasten(user, item).then(() => true);
    if (this.load(item, user)) return true;
    if (item.toolBehaviour !== "welder" || user.intent === Intent.Harm) return super.attackBy(item, user, params);
    if (this.objIntegrity >= this.maxIntegrity) return user.toChat(`<span class='notice'>${e(this.name)} does not need repairs.</span>`), true;
    return this.weld(item, user).then(() => true);
  }
  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    addFingerprint(this, user);
    if (this.stored) void this.pickStyle(user);
    else user.toChat(`<span class='warning'>${e(this.name)} is empty!</span>`);
    return true;
  }
  override altClick(user: Mob) {
    if (!(user instanceof Living) || !user.canUseTopic(this, !user.isType("/mob/living/silicon"))) return false;
    this.eject(user);
    return true;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.stored) out.push("<span class='notice'>Alt-click to eject the limb.</span>");
    return out;
  }
}

registerType("/obj/machinery/ticket_machine", TicketMachine);
registerType("/obj/item/ticket_machine_ticket", TicketStub);
registerType("/obj/machinery/pdapainter", PdaPainter);
registerType("/obj/machinery/aug_manipulator", AugManipulator);
