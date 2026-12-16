// Rapid construction devices (objects/items/RCD.dm): the RCD, its cyborg, industrial, admin and ranged (ARCD) kinds,
// the rapid light device, compressed matter cartridges and the design disks. What an RCD does to a thing is that
// thing's own rcd_vals()/rcd_act(): turfs, doors, windows, grilles, girders, lattices and the alarms answer for
// themselves.
import { radialImage } from "../radial";
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { dirTo, type Overlay } from "@vmstation/shared";
import { initial } from "../../engine/typetree";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Stack } from "./items";
import { ItemAction } from "../action";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Cyborg } from "../mobs/silicon";
import { Glowstick } from "./flashlights";
import { regions } from "../machinery/idconsole";
import { ACCESS_NAMES } from "../access";
import { doSparks } from "../effects/effects";
import { beam } from "../effects/beam";
import { atmosCanPass } from "../atmos/air";
import { openUI, closeUIFor, type UIHost } from "../ui";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { aAn, capitalize, prob } from "../util";
import { RcdMode, RCD_UPGRADE_FRAMES } from "../rcd_defines";

const WINDOW_FULLTILE = "/obj/structure/window/fulltile";
const WINDOW_REINFORCED_FULLTILE = "/obj/structure/window/reinforced/fulltile";
const AIRLOCK = "/obj/machinery/door/airlock";
const AIRLOCK_GLASS = "/obj/machinery/door/airlock/glass";

const SOLID_AIRLOCKS: Record<string, string> = {
  Standard: AIRLOCK,
  Public: "/obj/machinery/door/airlock/public",
  Engineering: "/obj/machinery/door/airlock/engineering",
  Atmospherics: "/obj/machinery/door/airlock/atmos",
  Security: "/obj/machinery/door/airlock/security",
  Command: "/obj/machinery/door/airlock/command",
  Medical: "/obj/machinery/door/airlock/medical",
  Research: "/obj/machinery/door/airlock/research",
  Freezer: "/obj/machinery/door/airlock/freezer",
  Virology: "/obj/machinery/door/airlock/virology",
  Mining: "/obj/machinery/door/airlock/mining",
  Maintenance: "/obj/machinery/door/airlock/maintenance",
  External: "/obj/machinery/door/airlock/external",
  "External Maintenance": "/obj/machinery/door/airlock/maintenance/external",
  "Airtight Hatch": "/obj/machinery/door/airlock/hatch",
  "Maintenance Hatch": "/obj/machinery/door/airlock/maintenance_hatch",
};
const GLASS_AIRLOCKS: Record<string, string> = {
  Standard: AIRLOCK_GLASS,
  Public: "/obj/machinery/door/airlock/public/glass",
  Engineering: "/obj/machinery/door/airlock/engineering/glass",
  Atmospherics: "/obj/machinery/door/airlock/atmos/glass",
  Security: "/obj/machinery/door/airlock/security/glass",
  Command: "/obj/machinery/door/airlock/command/glass",
  Medical: "/obj/machinery/door/airlock/medical/glass",
  Research: "/obj/machinery/door/airlock/research/glass",
  Virology: "/obj/machinery/door/airlock/virology/glass",
  Mining: "/obj/machinery/door/airlock/mining/glass",
  Maintenance: "/obj/machinery/door/airlock/maintenance/glass",
  External: "/obj/machinery/door/airlock/external/glass",
  "External Maintenance": "/obj/machinery/door/airlock/maintenance/external/glass",
};
const COMPUTER_DIRS: Record<string, number> = { NORTH: 1, EAST: 4, SOUTH: 2, WEST: 8 };
const RADIAL = "icons/mob/radial";

/** get_airlock_image(): closed, filled unless it's glass. Not scaled down to button size (they look horrible then);
 *  the paint menus have a bigger radius instead */
function airlockImage(path: string): Overlay[] {
  const ic = String(initial(path, "icon") ?? "");
  const MA: Overlay[] = [{ icon: ic, state: "closed" }];
  if (!initial(path, "glass")) MA.push({ icon: ic, state: "fill_closed" });
  return MA;
}

/** /obj/item/construction */
export class Construction extends Item {
  override type = "/obj/item/construction";
  matter = 0;
  maxMatter = 100;
  /** Controls the amount of matter added for each glass/metal sheet, triple for plasteel */
  sheetmultiplier = 4;
  /** Plasteel is worth 3 times more than glass or metal */
  plasteelmultiplier = 3;
  /** 50% less plasma than in plasteel */
  plasmarglassmultiplier = 2;
  /** One metal sheet, half a glass sheet */
  rglassmultiplier = 1.5;
  noAmmoMessage = "<span class='warning'>The 'Low Ammo' light on the device blinks yellow.</span>";
  /** Whether update_icon applies the ammo indicator overlays */
  hasAmmobar = false;
  /** Divisions in the ammo indicator overlay */
  ammoSections = 10;
  upgrade = 0;

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`${capitalize(aAn(this.name))}. It currently holds ${this.matter}/${this.maxMatter} matter-units.`);
    return l;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (user instanceof Cyborg) return false;
    let loaded = false;
    if (W.isType("/obj/item/rcd_ammo")) {
      const R = W as RcdAmmo;
      const load = Math.min(R.ammoamt, this.maxMatter - this.matter);
      if (load <= 0) {
        user.toChat(`<span class='warning'>${e(this.name)} can't hold any more matter-units!</span>`);
        return true;
      }
      R.ammoamt -= load;
      if (R.ammoamt <= 0) R.qdel();
      this.matter += load;
      this.loc?.playSound("sound/machines/click.ogg", 50, true);
      loaded = true;
    } else if (W instanceof Stack) {
      if (W.isType("/obj/item/stack/sheet/metal") || W.isType("/obj/item/stack/sheet/glass")) loaded = this.loadwithsheets(W, this.sheetmultiplier, user);
      else if (W.isType("/obj/item/stack/sheet/plasteel")) loaded = this.loadwithsheets(W, this.plasteelmultiplier * this.sheetmultiplier, user);
      else if (W.isType("/obj/item/stack/sheet/plasmarglass")) loaded = this.loadwithsheets(W, this.plasmarglassmultiplier * this.sheetmultiplier, user);
      else if (W.isType("/obj/item/stack/sheet/rglass")) loaded = this.loadwithsheets(W, this.rglassmultiplier * this.sheetmultiplier, user);
      // 2 matter for 1 rod, as 2 rods are produced from 1 metal
      else if (W.isType("/obj/item/stack/rods")) loaded = this.loadwithsheets(W, this.sheetmultiplier * 0.5, user);
      // 1 matter for 1 floortile, as 4 tiles are produced from 1 metal
      else if (W.isType("/obj/item/stack/tile/plasteel")) loaded = this.loadwithsheets(W, this.sheetmultiplier * 0.25, user);
    }
    if (loaded) user.toChat(`<span class='notice'>${e(this.name)} now holds ${this.matter}/${this.maxMatter} matter-units.</span>`);
    else if (W instanceof RcdUpgrade) {
      if (!(this.upgrade & W.upgrade)) {
        this.upgrade |= W.upgrade;
        this.loc?.playSound("sound/machines/click.ogg", 50, true);
        W.qdel();
      }
    } else return super.attackBy(W, user, params);
    this.updateIcon();
    return true;
  }

  /** loadwithsheets() */
  private loadwithsheets(S: Stack, value: number, user: Mob) {
    const maxsheets = Math.floor((this.maxMatter - this.matter) / value);
    if (maxsheets > 0) {
      const amountToUse = Math.min(S.amount, maxsheets);
      S.use(amountToUse);
      this.matter += value * amountToUse;
      this.loc?.playSound("sound/machines/click.ogg", 50, true);
      user.toChat(`<span class='notice'>You insert ${amountToUse} ${e(S.name)} sheets into ${e(this.name)}. </span>`);
      return true;
    }
    user.toChat(`<span class='warning'>You can't insert any more ${e(S.name)} sheets into ${e(this.name)}!</span>`);
    return false;
  }

  /** activate() */
  protected activate() {
    this.loc?.playSound("sound/items/deconstruct.ogg", 50, true);
  }

  override attackSelf(_user: Mob): unknown {
    this.loc?.playSound("sound/effects/pop.ogg", 50, false);
    if (prob(20)) doSparks(5, false, this);
    return undefined;
  }

  useResource(amount: number, user: Mob | null): boolean {
    if (this.matter < amount) {
      user?.toChat(this.noAmmoMessage);
      return false;
    }
    this.matter -= amount;
    this.updateIcon();
    return true;
  }

  checkResource(amount: number, user: Mob | null): boolean {
    const ok = this.matter >= amount;
    if (!ok && user) {
      user.toChat(this.noAmmoMessage);
      // the blinking yellow light of the RCDs with ammo counters
      if (this.hasAmmobar) this.flick(`${this.iconState}_empty`);
    }
    return ok;
  }

  /** range_check(): within seven tiles' view of the user's turf */
  protected rangeCheck(A: Atom, user: Mob) {
    const T = user.getTurf();
    if (!T || !world.inView(T, A, 7)) {
      user.toChat(`<span class='warning'>The 'Out of Range' light on ${e(this.name)} blinks red.</span>`);
      return false;
    }
    return true;
  }
}

/** /obj/item/construction/rcd */
export class Rcd extends Construction implements UIHost {
  override type = "/obj/item/construction/rcd";
  mode: RcdMode = RcdMode.FloorWall;
  ranged = false;
  computerDir = 1;
  airlockType = AIRLOCK;
  /** So the floor's rcd_act knows how much ammo to use */
  airlockGlass = false;
  windowType = WINDOW_FULLTILE;
  /** More paintjobs available */
  advancedAirlockSetting = 1;
  confAccess: number[] | null = null;
  /** If the airlock should require ALL or only ONE of the listed accesses */
  useOneAccess = 0;
  delayMod = 1;
  /** Deconstructs reinforced walls */
  canRturf = false;
  uiKind = "browse";
  uiSize: [number, number] = [900, 500];

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    if (this.hasAmmobar) o.push({ icon: this.icon, state: `${this.iconState}_charge${Math.ceil((this.matter / this.maxMatter) * this.ammoSections)}` });
    return o;
  }

  /** toggle_window_type() */
  toggleWindowType(user: Mob | null) {
    let windowTypeName: string;
    if (this.windowType === WINDOW_FULLTILE) {
      this.windowType = WINDOW_REINFORCED_FULLTILE;
      windowTypeName = "reinforced glass";
    } else {
      this.windowType = WINDOW_FULLTILE;
      windowTypeName = "glass";
    }
    user?.toChat(`<span class='notice'>You change ${e(this.name)}'s window mode to ${windowTypeName}.</span>`);
  }

  /** change_airlock_access() */
  private changeAirlockAccess(user: Mob) {
    if (!(user instanceof Human) && !user.hasUnlimitedAccess()) return;
    openUI(user, this);
  }

  uiTitle() {
    return "Access Control";
  }

  /** Topic() asks only that you're conscious and unrestrained */
  uiCanUse(user: Mob) {
    return !user.stat && !user.restrained();
  }

  uiData() {
    const link = (label: string, p: Record<string, unknown>) => `<a href='#' data-act='topic' data-p='${e(JSON.stringify(p))}'>${label}</a>`;
    let t1 = `Restriction Type: ${link(this.useOneAccess ? "At least one access required" : "All accesses required", { access: "one" })}<br>`;
    t1 += `${link("Remove All", { access: "all" })}<br>`;
    let accesses = "<div align='center'><b>Access</b></div><table style='width:100%'><tr>";
    const regs = regions();
    for (const r of regs) accesses += `<td style='width:14%'><b>${e(r.name)}:</b></td>`;
    accesses += "</tr><tr>";
    for (const r of regs) {
      accesses += "<td style='width:14%' valign='top'>";
      for (const A of r.access) {
        const desc = e(ACCESS_NAMES[A] ?? "").replace(/ /g, "&nbsp");
        accesses += `${link(this.confAccess?.includes(A) ? `<font color="red">${desc}</font>` : desc, { access: A })} <br>`;
      }
      accesses += "</td>";
    }
    accesses += "</tr></table>";
    t1 += `<tt>${accesses}</tt><p>${link("Close", { close: 1 })}</p>\n`;
    return { html: t1 };
  }

  uiAct(user: Mob, _action: string, params: Record<string, unknown>) {
    if (params.close) {
      closeUIFor(user, this);
      return false;
    }
    if (params.access === undefined) return false;
    this.toggleAccess(String(params.access));
    return true;
  }

  /** toggle_access() */
  private toggleAccess(acc: string) {
    if (acc === "all") this.confAccess = null;
    else if (acc === "one") this.useOneAccess = this.useOneAccess ? 0 : 1;
    else {
      const req = Number(acc);
      this.confAccess ??= [];
      if (!this.confAccess.includes(req)) this.confAccess.push(req);
      else {
        this.confAccess = this.confAccess.filter((a) => a !== req);
        if (!this.confAccess.length) this.confAccess = null;
      }
    }
  }

  /** check_menu() */
  private checkMenu(user: Mob) {
    return user instanceof Living && !user.incapacitated() && user.adjacent(this);
  }
  /** The menus' custom_check = check_menu(), require_near and tooltips */
  private menuOptions(user: Mob) {
    return { customCheck: () => this.checkMenu(user), requireNear: true, tooltips: true };
  }

  /** change_computer_dir() */
  private async changeComputerDir(user: Mob) {
    const computerDirs = (["NORTH", "EAST", "SOUTH", "WEST"] as const).map((d) => ({ key: d, image: radialImage(RADIAL, `c${d.toLowerCase()}`) }));
    const computerdirs = await prompts.radial(user, this, computerDirs, this.menuOptions(user));
    if (!this.checkMenu(user)) return;
    if (computerdirs && computerdirs in COMPUTER_DIRS) this.computerDir = COMPUTER_DIRS[computerdirs];
  }

  /** change_airlock_setting(): with no user (the aux base console's button), nothing happens */
  async changeAirlockSetting(user: Mob | null) {
    if (!user) return;
    const solidOrGlass = [{ key: "Solid", image: airlockImage("/obj/machinery/door/airlock") }, { key: "Glass", image: airlockImage("/obj/machinery/door/airlock/glass") }];
    const airlockcat = await prompts.radial(user, this, solidOrGlass, this.menuOptions(user));
    if (!this.checkMenu(user)) return;
    switch (airlockcat) {
      case "Solid":
        if (this.advancedAirlockSetting === 1) {
          const airlockpaint = await prompts.radial(user, this, Object.entries(SOLID_AIRLOCKS).map(([key, path]) => ({ key, image: airlockImage(path) })), { ...this.menuOptions(user), radius: 42 });
          if (!this.checkMenu(user)) return;
          // nothing picked keeps the old type, but it's no longer glass
          if (airlockpaint && airlockpaint in SOLID_AIRLOCKS) this.airlockType = SOLID_AIRLOCKS[airlockpaint];
        } else this.airlockType = AIRLOCK;
        this.airlockGlass = false;
        break;
      case "Glass":
        if (this.advancedAirlockSetting === 1) {
          const airlockpaint = await prompts.radial(user, this, Object.entries(GLASS_AIRLOCKS).map(([key, path]) => ({ key, image: airlockImage(path) })), { ...this.menuOptions(user), radius: 42 });
          if (!this.checkMenu(user)) return;
          if (airlockpaint && airlockpaint in GLASS_AIRLOCKS) this.airlockType = GLASS_AIRLOCKS[airlockpaint];
        } else this.airlockType = AIRLOCK_GLASS;
        this.airlockGlass = true;
        break;
      default:
        this.airlockType = AIRLOCK;
        this.airlockGlass = false;
    }
  }

  /** rcd_create() */
  protected async rcdCreate(A: Atom, user: Mob) {
    const rcdResults = A.rcdVals(user, this);
    if (!rcdResults) return false;
    if (!(await user.doAfter(rcdResults.delay * this.delayMod, A))) return false;
    if (!this.checkResource(rcdResults.cost, user)) return false;
    if (!A.rcdAct(user, this, rcdResults.mode)) return false;
    this.useResource(rcdResults.cost, user);
    this.activate();
    this.loc?.playSound("sound/machines/click.ogg", 50, true);
    return true;
  }

  override async attackSelf(user: Mob) {
    super.attackSelf(user);
    const icon = (key: string, state: string) => ({ key, image: radialImage(RADIAL, state) });
    const choices = [icon("Airlock", "airlock"), icon("Deconstruct", "delete"), icon("Grilles & Windows", "grillewindow"), icon("Floors & Walls", "wallfloor")];
    if (this.upgrade & RCD_UPGRADE_FRAMES) choices.push(icon("Machine Frames", "machine"), icon("Computer Frames", "computer_dir"));
    if (this.mode === RcdMode.Airlock) choices.push(icon("Change Access", "access"), icon("Change Airlock Type", "airlocktype"));
    else if (this.mode === RcdMode.WindowGrille) choices.push(icon("Change Window Type", "windowtype"));
    const choice = await prompts.radial(user, this, choices, this.menuOptions(user));
    if (!this.checkMenu(user)) return;
    switch (choice) {
      case "Floors & Walls":
        this.mode = RcdMode.FloorWall;
        break;
      case "Airlock":
        this.mode = RcdMode.Airlock;
        break;
      case "Deconstruct":
        this.mode = RcdMode.Deconstruct;
        break;
      case "Grilles & Windows":
        this.mode = RcdMode.WindowGrille;
        break;
      case "Machine Frames":
        this.mode = RcdMode.Machine;
        break;
      case "Computer Frames":
        this.mode = RcdMode.Computer;
        await this.changeComputerDir(user);
        return;
      case "Change Access":
        this.changeAirlockAccess(user);
        return;
      case "Change Airlock Type":
        await this.changeAirlockSetting(user);
        return;
      case "Change Window Type":
        this.toggleWindowType(user);
        return;
      default:
        return;
    }
    this.playSound("sound/effects/pop.ogg", 50, false);
    user.toChat(`<span class='notice'>You change RCD's mode to '${choice}'.</span>`);
  }

  /** target_check(): only true for what the device can actually work with */
  protected targetCheck(A: Atom) {
    const turf = A.isTurf();
    return (turf && A.density && this.mode === RcdMode.Deconstruct) || (turf && !A.density) || (A.isType(AIRLOCK) && this.mode === RcdMode.Deconstruct) || A.isType("/obj/structure/grille") || (A.isType("/obj/structure/window") && this.mode === RcdMode.Deconstruct) || A.isType("/obj/structure/girder");
  }

  override async afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity) return;
    await this.rcdCreate(A, user);
  }

  /** detonate_pulse(): the malf AI's Destroy RCDs; five seconds to get rid of it */
  detonatePulse() {
    this.audibleMessage(`<span class='danger'><b>${e(this.name)} begins to vibrate and buzz loudly!</b></span>`, undefined, `<span class='danger'><b>${e(this.name)} begins vibrating violently!</b></span>`);
    this.addTimer(() => void this.detonatePulseExplode(), 50);
  }

  private async detonatePulseExplode() {
    const { explosion } = await import("../explosion");
    explosion(this, 0, 0, 3, 1, true, false, 1);
    this.qdel();
  }
}

/** /obj/item/construction/rcd/borg: runs off the cyborg's cell */
export class BorgRcd extends Rcd {
  override type = "/obj/item/construction/rcd/borg";
  energyfactor = 72;

  /** borgs get 1.3x the use of their RCDs */
  override useResource(amount: number, user: Mob | null) {
    if (!(user instanceof Cyborg)) return false;
    if (!user.cell) {
      user.toChat(this.noAmmoMessage);
      return false;
    }
    const used = user.cell.use(amount * this.energyfactor);
    if (!used) user.toChat(this.noAmmoMessage);
    return used;
  }

  override checkResource(amount: number, user: Mob | null) {
    if (!(user instanceof Cyborg)) return false;
    if (!user.cell) {
      user.toChat(this.noAmmoMessage);
      return false;
    }
    const ok = user.cell.charge >= amount * this.energyfactor;
    if (!ok) user.toChat(this.noAmmoMessage);
    return ok;
  }
}

/** /obj/item/construction/rcd/arcd: works at range */
export class Arcd extends Rcd {
  override type = "/obj/item/construction/rcd/arcd";

  // The RCD's own afterattack has already built on what's in reach, and this builds there again
  override async afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    await super.afterAttack(A, user, proximity, params);
    if (!this.rangeCheck(A, user)) return;
    if (this.targetCheck(A)) beam(user, A, "rped_upgrade", "icons/effects/beam", 30);
    await this.rcdCreate(A, user);
  }
}

/** "RCD : Toggle Window Type", on an RCD within a step */
addVerb({
  name: "toggle_window_type_verb",
  label: "RCD : Toggle Window Type",
  category: "Object",
  available: (p) => !!p.mob && nearbyRcd(p.mob) !== null,
  run: (p) => {
    const user = p.mob;
    const R = user && nearbyRcd(user);
    if (!user || !R || !(user instanceof Living) || !user.canUseTopic(R, true)) return;
    R.toggleWindowType(user);
  },
});
function nearbyRcd(M: Mob): Rcd | null {
  for (const I of M.contents) if (I instanceof Rcd) return I;
  const T = M.getTurf();
  if (!T) return null;
  for (const t of world.turfsInRange(T, 1)) for (const A of t.contents) if (A instanceof Rcd) return A;
  return null;
}

/** /datum/action/item_action/pick_color */
class PickColorAction extends ItemAction {
  override name = "Choose A Color";
}

enum RldMode {
  Remove = 1,
  Light = 2,
  Glow = 3,
}

/** /obj/item/construction/rld */
export class Rld extends Construction {
  override type = "/obj/item/construction/rld";
  mode = RldMode.Light;
  wallcost = 10;
  floorcost = 15;
  launchcost = 5;
  deconcost = 10;
  walldelay = 10;
  floordelay = 10;
  decondelay = 15;
  colorChoice: string | null = null;
  private pickColor: PickColorAction | null = null;

  override initialize() {
    super.initialize();
    this.pickColor = new PickColorAction(this);
    this.updateIcon();
  }

  override destroy() {
    this.pickColor?.qdel();
    this.pickColor = null;
    super.destroy();
  }

  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "in_backpack" && slot !== "legcuffed") this.pickColor?.grant(user);
  }

  override dropped(user: Mob) {
    this.pickColor?.remove(user);
    super.dropped(user);
  }

  async uiActionClick(user: Mob, A: ItemAction) {
    if (A instanceof PickColorAction) this.colorChoice = await prompts.colour(user, "Choose Color", "", this.colorChoice ?? "");
  }

  override updateIconState() {
    this.iconState = `rld-${Math.floor(this.matter / 35)}`;
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    switch (this.mode) {
      case RldMode.Remove:
        this.mode = RldMode.Light;
        user.toChat("<span class='notice'>You change RLD's mode to 'Permanent Light Construction'.</span>");
        break;
      case RldMode.Light:
        this.mode = RldMode.Glow;
        user.toChat("<span class='notice'>You change RLD's mode to 'Light Launcher'.</span>");
        break;
      case RldMode.Glow:
        this.mode = RldMode.Remove;
        user.toChat("<span class='notice'>You change RLD's mode to 'Deconstruct'.</span>");
        break;
    }
    return undefined;
  }

  /** checkdupes(): the lights already on the target's turf */
  private checkdupes(target: Atom) {
    return target.getTurf()?.contents.filter((A) => A.isType("/obj/machinery/light")) ?? [];
  }

  override async afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!this.rangeCheck(A, user)) return;
    const start = this.getTurf();
    if (!start) return;
    switch (this.mode) {
      case RldMode.Remove:
        if (!A.isType("/obj/machinery/light") || !this.checkResource(this.deconcost, user)) return;
        user.toChat(`<span class='notice'>You start deconstructing ${e(A.name)}...</span>`);
        beam(user, A, "nzcrentrs_power", "icons/effects/beam", 15);
        this.loc?.playSound("sound/machines/click.ogg", 50, true);
        if (!(await user.doAfter(this.decondelay, A))) return;
        if (!this.useResource(this.deconcost, user)) return;
        this.activate();
        A.qdel();
        return;
      case RldMode.Light:
        if (A.isType("/turf/closed/wall")) {
          const W = A as Turf;
          // the floor light's cost is checked, and the wall light's paid
          if (!this.checkResource(this.floorcost, user)) return;
          user.toChat("<span class='notice'>You start building a wall light...</span>");
          beam(user, A, "nzcrentrs_power", "icons/effects/beam", 15);
          this.loc?.playSound("sound/machines/click.ogg", 50, true);
          this.loc?.playSound("sound/effects/light_flicker.ogg", 50, false);
          if (!(await user.doAfter(this.floordelay, A))) return;
          if (W.destroyed || !W.isType("/turf/closed/wall")) return;
          const candidates: Turf[] = [];
          for (const direction of [1, 2, 4, 8]) {
            const C = W.getStep(direction);
            if (C && atmosCanPass(start, C) && !this.checkdupes(C).length) candidates.push(C);
          }
          if (!candidates.length) {
            user.toChat("<span class='warning'>Valid target not found...</span>");
            this.loc?.playSound("sound/misc/compiler-failure.ogg", 30, true);
            return;
          }
          let winner: Turf | null = null;
          let winningDist = 0;
          for (const O of candidates) {
            if (!O.isType("/turf/open")) continue;
            const contender = Math.hypot(start.x - O.x, start.y - O.y);
            if (!winner || contender < winningDist) {
              winner = O;
              winningDist = contender;
            }
          }
          this.activate();
          if (!this.useResource(this.wallcost, user)) return;
          const L = world.spawn("/obj/machinery/light", winner);
          if (winner) L.dir = dirTo(winner.x, winner.y, W.x, W.y);
          L.color = this.colorChoice;
          L.lightColor = L.color ?? "";
          L.updateIcon();
          return;
        }
        if (A.isType("/turf/open/floor")) {
          if (!this.checkResource(this.floorcost, user)) return;
          user.toChat("<span class='notice'>You start building a floor light...</span>");
          beam(user, A, "nzcrentrs_power", "icons/effects/beam", 15);
          this.loc?.playSound("sound/machines/click.ogg", 50, true);
          this.loc?.playSound("sound/effects/light_flicker.ogg", 50, true);
          if (!(await user.doAfter(this.floordelay, A))) return;
          if (A.destroyed || !A.isType("/turf/open/floor")) return;
          if (!this.useResource(this.floorcost, user)) return;
          this.activate();
          const FL = world.spawn("/obj/machinery/light/floor", A.getTurf());
          FL.color = this.colorChoice;
          FL.lightColor = FL.color ?? "";
          FL.updateIcon();
        }
        return;
      case RldMode.Glow: {
        if (!this.useResource(this.launchcost, user)) return;
        this.activate();
        user.toChat("<span class='notice'>You fire a glowstick!</span>");
        const G = world.spawn<Glowstick>("/obj/item/flashlight/glowstick", start);
        G.color = this.colorChoice;
        G.lightColor = G.color ?? "";
        G.throwAt(A, 9, 3, user);
        G.on = true;
        G.updateBrightness();
        return;
      }
    }
  }
}

/** /obj/item/rcd_ammo */
export class RcdAmmo extends Item {
  override type = "/obj/item/rcd_ammo";
  ammoamt = 40;
}

/** /obj/item/rcd_upgrade */
export class RcdUpgrade extends Item {
  override type = "/obj/item/rcd_upgrade";
  upgrade = 0;
}

registerType("/obj/item/construction", Construction);
registerType("/obj/item/construction/rcd", Rcd);
registerType("/obj/item/construction/rcd/borg", BorgRcd);
registerType("/obj/item/construction/rcd/arcd", Arcd);
registerType("/obj/item/construction/rld", Rld);
registerType("/obj/item/rcd_ammo", RcdAmmo);
registerType("/obj/item/rcd_upgrade", RcdUpgrade);
