// The organ harvester, from game/machinery/harvester.dm: shut a dead, organic, unclothed body inside, alt-click,
// and it takes the limbs off one at a time (legs first, chest last), spilling limbs and organs onto the next free
// tile. An emag lets it harvest the living.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Movable } from "../../engine/movable";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import type { Item } from "../../engine/item";
import { Stat, NODROP, type Mob } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { Machinery, BROKEN, NOPOWER } from "./machinery";
import { componentParts } from "./construction";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { dismember, Bodypart } from "../mobs/limbs";
import { organs, removeOrgan } from "../medical/organs";
import { prob } from "../util";

/** Chest and head are first in bodyparts, so the order is inverted to make them suffer more. Parts already gone are skipped */
const OPERATION_ORDER = ["l_leg", "r_leg", "r_arm", "l_arm", "head", "chest"];

export class Harvester extends Machinery {
  override type = "/obj/machinery/harvester";
  override stateOpen = false;
  interval = 2000;
  harvesting = false;
  operationOrder: string[] = [];
  allowClothing = false;
  allowLiving = false;
  private warmingUp = false;

  override initialize() {
    super.initialize();
    if (prob(1)) this.name = "auto-autopsy";
    this.refreshParts();
    this.updateIcon();
  }
  /** RefreshParts(): each micro-laser tier shaves a tenth of a second off each cut */
  refreshParts() {
    let maxTime = 4000;
    for (const p of componentParts(this)) if (p.isType("/obj/item/stock_parts/micro_laser")) maxTime -= Number((p as Item & { rating?: number }).rating ?? 1) * 100;
    this.interval = Math.max(maxTime, 100);
  }
  override updateIconState() {
    const base = "harvester";
    if (this.warmingUp) this.iconState = `${base}-charging`;
    else if (this.stateOpen) this.iconState = `${base}-open`;
    else if (this.harvesting) this.iconState = `${base}-active`;
    // the open panel's icon state (default_deconstruction_screwdriver) doesn't survive this
    else this.iconState = base;
  }
  private poweredEquip() {
    return !(this.stat & NOPOWER) && this.powered("equip");
  }
  /** open_machine(): not with the panel open */
  override openMachine(drop = true) {
    if (this.panelOpen) return;
    super.openMachine(drop);
    this.harvesting = false;
  }
  override attackHand() {
    if (this.stateOpen) this.closeMachine();
    else if (!this.harvesting) this.openMachine();
    return true;
  }
  override altClick(user: Mob) {
    if (this.harvesting || !(user instanceof Living) || this.stateOpen) return false;
    if (this.canHarvest()) this.startHarvest();
    return true;
  }
  private refuse(msg: string) {
    this.say(msg);
    this.playSound("sound/machines/buzz-sigh.ogg", 30, true);
    return false;
  }
  canHarvest() {
    if (!this.poweredEquip() || this.stateOpen || !(this.occupant instanceof Carbon)) return false;
    const c = this.occupant;
    if (!this.allowClothing) {
      const worn = [...c.held, ...Object.values((c as Carbon & { slots?: Record<string, Item | null> }).slots ?? {})];
      if (worn.some((i) => i && !(i.itemFlags & NODROP))) return this.refuse("Subject may not have abiotic items on.");
    }
    if (!c.mobBiotypes.includes("organic")) return this.refuse("Subject is not organic.");
    // the machine's scanners aren't advanced enough to tell you're alive
    if (!this.allowLiving && !(c.stat === Stat.Dead || c.hasTrait(Trait.FakeDeath))) return this.refuse("Subject is still alive.");
    return true;
  }
  startHarvest() {
    if (!(this.occupant instanceof Carbon)) return;
    const gone = this.occupant instanceof Human ? this.occupant.missingLimbs : null;
    this.operationOrder = OPERATION_ORDER.filter((zone) => !gone?.has(zone));
    this.harvesting = true;
    this.visibleMessage(`<span class='notice'>The ${e(this.name)} begins warming up!</span>`);
    this.say("Initializing harvest protocol.");
    this.warmingUp = true;
    this.updateIcon();
    this.addTimer(() => this.harvest(), this.interval);
  }
  harvest() {
    this.warmingUp = false;
    this.updateIcon();
    if (!this.harvesting || this.stateOpen || !this.poweredEquip() || !(this.occupant instanceof Carbon)) return;
    this.playSound("sound/machines/juicer.ogg", 20, true);
    const c = this.occupant;
    if (!this.operationOrder.length) return this.endHarvesting();
    // the first open tile east, north, south or west, or right here
    const here = this.getTurf()!;
    let target = here;
    for (const d of [4, 1, 2, 8]) {
      const t = here.getStep(d);
      if (t && !t.isType("/turf/closed")) {
        target = t;
        break;
      }
    }
    const zone = this.operationOrder.shift()!;
    if (c instanceof Human) {
      if (zone === "chest") {
        // the chest stays; whatever organs are left spill out
        for (const o of organs(c)) {
          removeOrgan(c, o, null);
          o.forceMove(target);
        }
        c.emote("scream");
      } else if (!c.missingLimbs.has(zone)) {
        dismember(c, zone, "harvested");
        c.emote("scream");
        const part = here.contents.find((x): x is Bodypart => x instanceof Bodypart && x.limb === zone && x.originalOwner === c);
        if (part) {
          part.forceMove(target);
          // drop_organs()
          for (const o of [...part.contents]) o.forceMove(target);
        }
      }
    }
    this.usePowerOnce(5000);
    this.addTimer(() => this.harvest(), this.interval);
  }
  endHarvesting() {
    this.harvesting = false;
    this.openMachine();
    this.say("Subject has been successfully harvested.");
    this.playSound("sound/machines/microwave/microwave-end.ogg", 100, false);
  }
  override screwdriverAct(user: Mob, tool: Item) {
    if (this.occupant) return user.toChat(`<span class='warning'>${e(this.name)} is currently occupied!</span>`), true;
    if (this.stateOpen) return user.toChat(`<span class='warning'>${e(this.name)} must be closed to ${this.panelOpen ? "close" : "open"} its maintenance hatch!</span>`), true;
    return this.defaultDeconstructionScrewdriver(user, "harvester-o", "harvester", tool);
  }
  override crowbarAct(user: Mob, I: Item): boolean | Promise<boolean> {
    return this.defaultPryOpen(user, I) || this.defaultDeconstructionCrowbar(user, I);
  }
  /** default_pry_open() (wew): we removed is_operational() here */
  override defaultPryOpen(user: Mob | null, I: Item): boolean {
    const ok = !(this.stateOpen || this.panelOpen || this.flags1 & NODECONSTRUCT_1) && I.toolBehaviour === "crowbar";
    if (ok) {
      I.playToolSound(this, 50);
      this.visibleMessage(`<span class='notice'>${e(user?.name ?? "")} pries open the ${e(this.name)}.</span>`, `<span class='notice'>You pry open ${e(this.name)}.</span>`);
      this.openMachine();
    }
    return ok;
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.allowLiving = true;
    user?.toChat(`<span class='warning'>You overload ${e(this.name)}'s lifesign scanners.</span>`);
    return true;
  }
  containerResist(user: Living) {
    if (!this.harvesting) {
      this.visibleMessage(`<span class='notice'>${e(this.occupant?.name ?? "")} emerges from ${e(this.name)}!</span>`, `<span class='notice'>You climb out of ${e(this.name)}!</span>`);
      this.openMachine();
    } else user.toChat(`<span class='warning'>${e(this.name)} is active and can't be opened!</span>`); // rip
  }
  /** Exited(): leaving a shut harvester tries to open it (without the base's clearing of the occupant) */
  override exited(thing: Movable, _newLoc: Atom | null) {
    if (!this.stateOpen && thing === this.occupant) this.containerResist(thing as Living);
  }
  relaymove(user: Mob) {
    if (!this.stateOpen) this.containerResist(user as Living);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & BROKEN) return l;
    if (this.stateOpen) l.push(`<span class='notice'>${e(this.name)} must be closed before harvesting.</span>`);
    else if (!this.harvesting) l.push(`<span class='notice'>Alt-click ${e(this.name)} to start harvesting.</span>`);
    if (user.adjacent(this) || user.isType("/mob/dead")) l.push(`<span class='notice'>The status display reads: Harvest speed at <b>${this.interval / 1000}</b> seconds per organ.</span>`);
    return l;
  }
}
registerType("/obj/machinery/harvester", Harvester);
