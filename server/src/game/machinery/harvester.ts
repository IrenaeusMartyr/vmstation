// The organ harvester, from game/machinery/harvester.dm: shut a dead, organic, unclothed body inside, alt-click,
// and it takes the limbs off one at a time (legs first, chest last), spilling limbs and organs onto the next free
// tile. An emag lets it harvest the living.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { Stat, NODROP, type Mob } from "../../engine/mob";
import type { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { BROKEN, NOPOWER } from "./machinery";
import { componentParts } from "./construction";
import { OccupantMachine } from "../medical/medical";
import { Living } from "../mobs/living";
import { Carbon, Human, speciesPath } from "../mobs/human";
import { dismember, Bodypart } from "../mobs/limbs";
import { organs, removeOrgan } from "../medical/organs";
import { prob } from "../util";

/** Chest and head are first in bodyparts, so the order is inverted to make them suffer more */
const OPERATION_ORDER = ["l_leg", "r_leg", "r_arm", "l_arm", "head", "chest"];

function biotypesOf(c: Carbon): string[] {
  if (c instanceof Human) {
    const sp = speciesPath(c.speciesId);
    const b = sp ? resolvedVars(sp).inherentBiotypes : null;
    if (Array.isArray(b)) return b.map(String);
  }
  return c.mobBiotypes;
}

export class Harvester extends OccupantMachine {
  override type = "/obj/machinery/harvester";
  override stateOpen = false;
  interval = 20;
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
    let maxTime = 40;
    for (const p of componentParts(this)) if (p.isType("/obj/item/stock_parts/micro_laser")) maxTime -= Number((p as Item & { rating?: number }).rating ?? 1);
    this.interval = Math.max(maxTime, 1);
  }
  override updateIconState() {
    const base = "harvester";
    if (this.warmingUp) this.iconState = `${base}-charging`;
    else if (this.stateOpen) this.iconState = `${base}-open`;
    else if (this.harvesting) this.iconState = `${base}-active`;
    else this.iconState = this.panelOpen ? `${base}-o` : base;
  }
  private poweredEquip() {
    return !(this.stat & NOPOWER) && this.powered("equip");
  }
  /** close_machine(): shut the door on whoever is lying in it */
  closeMachine() {
    const target = this.getTurf()?.contents.find((c): c is Living => c instanceof Living && !c.buckledTo) ?? null;
    this.closeWith(target);
  }
  /** open_machine(): not with the panel open */
  openMachine() {
    if (this.panelOpen) return;
    this.open();
    this.harvesting = false;
    this.updateIcon();
  }
  override async mouseDrop() {
    return false;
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
    if (!biotypesOf(c).includes("organic")) return this.refuse("Subject is not organic.");
    // the machine's scanners aren't advanced enough to tell you're alive
    if (!this.allowLiving && !(c.stat === Stat.Dead || c.hasTrait("fakedeath" as Trait))) return this.refuse("Subject is still alive.");
    return true;
  }
  startHarvest() {
    if (!(this.occupant instanceof Carbon)) return;
    this.operationOrder = [...OPERATION_ORDER];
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
    return super.screwdriverAct(user, tool);
  }
  override async attackBy(item: Item, user: Mob) {
    // default_pry_open(): works even unpowered
    if (item.isTool("crowbar") && !this.stateOpen && !this.panelOpen) {
      item.playSound("sound/items/crowbar.ogg", 50, true);
      user.visibleMessage(`<span class='notice'>${e(user.name)} pries open ${e(this.name)}.</span>`, `<span class='notice'>You pry open ${e(this.name)}.</span>`);
      this.openMachine();
      return true;
    }
    return super.attackBy(item, user);
  }
  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.emagged = true;
    this.allowLiving = true;
    user?.toChat(`<span class='warning'>You overload ${e(this.name)}'s lifesign scanners.</span>`);
    return true;
  }
  override containerResist(user: Living) {
    if (!this.harvesting) {
      this.visibleMessage(`<span class='notice'>${e(user.name)} emerges from ${e(this.name)}!</span>`);
      this.openMachine();
    } else user.toChat(`<span class='warning'>${e(this.name)} is active and can't be opened!</span>`);
  }
  override relaymove(user: Mob) {
    if (!this.stateOpen && user instanceof Living) this.containerResist(user);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & BROKEN) return l;
    if (this.stateOpen) l.push(`<span class='notice'>${e(this.name)} must be closed before harvesting.</span>`);
    else if (!this.harvesting) l.push(`<span class='notice'>Alt-click ${e(this.name)} to start harvesting.</span>`);
    if (user.adjacent(this) || user.isType("/mob/dead")) l.push(`<span class='notice'>The status display reads: Harvest speed at <b>${this.interval * 0.1}</b> seconds per organ.</span>`);
    return l;
  }
}
registerType("/obj/machinery/harvester", Harvester);
