// Frames you finish into something. Ported from game/objects/structures/table_frames.dm (metal, wooden and brass
// table frames), kitchen_spike.dm (the meat spike frame) and modules/power/floodlight.dm (the floodlight frame
// and the floodlight it becomes).
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure, Table } from "./structures";
import { PowerMachine } from "../power/power";
import { NODECONSTRUCT_1 } from "../machinery/construction";

import { Stack, newStack } from "../items/items";
import { addFingerprint, transferFingerprints } from "../forensics";
import { theName } from "../util";

const e = escapeHtml;

// ---- table frames ----
/** What each sheet makes out of each kind of frame, and how long it takes (deciseconds) */
const TABLE_RECIPES: Record<string, [string, string, number][]> = {
  "/obj/structure/table_frame": [
    ["/obj/item/stack/sheet/plasteel", "/obj/structure/table/reinforced", 50],
    ["/obj/item/stack/sheet/metal", "/obj/structure/table", 20],
    ["/obj/item/stack/sheet/glass", "/obj/structure/table/glass", 20],
    ["/obj/item/stack/sheet/mineral/silver", "/obj/structure/table/optable", 20],
    ["/obj/item/stack/tile/carpet/black", "/obj/structure/table/wood/fancy/black", 20],
    ["/obj/item/stack/tile/carpet", "/obj/structure/table/wood/fancy", 20],
    ["/obj/item/stack/tile/bronze", "/obj/structure/table/bronze", 20],
  ],
  "/obj/structure/table_frame/wood": [
    ["/obj/item/stack/sheet/mineral/wood", "/obj/structure/table/wood", 20],
    ["/obj/item/stack/tile/carpet", "/obj/structure/table/wood/poker", 20],
  ],
  "/obj/structure/table_frame/brass": [["/obj/item/stack/tile/brass", "/obj/structure/table/reinforced/brass", 20]],
  // abduction_gear.dm: alien alloy makes an alien table, silver an alien operating table
  "/obj/structure/table_frame/abductor": [
    ["/obj/item/stack/sheet/mineral/abductor", "/obj/structure/table/abductor", 50],
    ["/obj/item/stack/sheet/mineral/silver", "/obj/structure/table/optable/abductor", 50],
  ],
};

export class TableFrame extends Structure {
  override type = "/obj/structure/table_frame";
  framestack = "/obj/item/stack/rods";
  framestackamount = 2;
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      void this.disassemble(item, user);
      return true;
    }
    const kind = ["/obj/structure/table_frame/wood", "/obj/structure/table_frame/brass", "/obj/structure/table_frame/abductor"].find((k) => this.isType(k)) ?? "/obj/structure/table_frame";
    const recipes = TABLE_RECIPES[kind];
    const r = recipes.find(([sheet]) => item.isType(sheet));
    if (r) {
      void this.build(item as Stack, user, r[1], r[2]);
      return true;
    }
    return super.attackBy(item, user);
  }
  async disassemble(tool: Item, user: Mob) {
    user.toChat(`<span class='notice'>You start disassembling ${e(this.name)}...</span>`);
    if (!(await tool.useTool(this, user, 30))) return;
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    const s = world.spawn<Stack>(this.framestack, this.getTurf()!);
    s.amount = this.framestackamount;
    this.qdel();
  }
  async build(sheet: Stack, user: Mob, table: string, time: number) {
    if (sheet.amount < 1) return user.toChat(`<span class='warning'>You need one ${e(sheet.name)} to do this!</span>`);
    user.toChat(`<span class='notice'>You start adding ${e(sheet.name)} to ${e(this.name)}...</span>`);
    if (!(await user.doAfter(time, this)) || this.destroyed || !sheet.use(1)) return;
    // The new table remembers what frame it came from
    const t = world.spawn<Table>(table, this.getTurf()!);
    t.frame = this.type;
    t.framestack = this.framestack;
    t.framestackamount = this.framestackamount;
    this.qdel();
  }
}

// ---- the meat spike frame (kitchen_spike.dm) ----
/** /obj/structure/kitchenspike_frame */
export class KitchenSpikeFrame extends Structure {
  override type = "/obj/structure/kitchenspike_frame";
  override async attackBy(I: Item, user: Mob) {
    addFingerprint(this, user);
    if (await this.defaultUnfastenWrench(user, I)) return true;
    if (I instanceof Stack && I.isType("/obj/item/stack/rods")) {
      if (I.getAmount() >= 4) {
        I.use(4);
        user.toChat("<span class='notice'>You add spikes to the frame.</span>");
        const F = world.spawn("/obj/structure/kitchenspike", this.loc);
        transferFingerprints(this, F);
        this.qdel();
      }
      return true;
    }
    if (I.isTool("welder")) {
      if (!I.toolStartCheck(user, 0)) return true;
      user.toChat(`<span class='notice'>You begin cutting ${theName(this.name)} apart...</span>`);
      if (await I.useTool(this, user, 50, 50)) {
        this.visibleMessage(`<span class='notice'>${e(user.name)} slices apart ${theName(this.name)}.</span>`, `<span class='notice'>You cut ${theName(this.name)} apart with ${theName(I.name)}.</span>`, "<span class='italics'>You hear welding.</span>");
        newStack("/obj/item/stack/sheet/metal", this.loc, 4);
        this.qdel();
      }
      return true;
    }
    return super.attackBy(I, user);
  }
}

// ---- floodlights ----
const NEEDS_WRENCHING = 1, NEEDS_WIRES = 2, NEEDS_SECURING = 3, NEEDS_LIGHTS = 4;
export class FloodlightFrame extends Structure {
  override type = "/obj/structure/floodlight_frame";
  state = NEEDS_WRENCHING;
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.state === NEEDS_WRENCHING) {
      user.toChat(`<span class='notice'>You secure ${e(this.name)}.</span>`);
      this.anchored = true;
      this.state = NEEDS_WIRES;
      this.desc = "A bare metal frame looking vaguely like a floodlight. Requires wiring.";
      return true;
    }
    if (item.isType("/obj/item/stack/cable_coil") && this.state === NEEDS_WIRES) {
      if ((item as Stack).use(5)) {
        user.toChat(`<span class='notice'>You wire ${e(this.name)}.</span>`);
        this.name = `wired ${this.name}`;
        this.desc = "A bare metal frame looking vaguely like a floodlight. Requires securing with a screwdriver.";
        this.iconState = "floodlight_c2";
        this.state = NEEDS_SECURING;
      }
      return true;
    }
    if (item.isType("/obj/item/light/tube") && this.state === NEEDS_LIGHTS) {
      if (user.transferItemTo(item, this)) {
        user.toChat(`<span class='notice'>You put lights in ${e(this.name)}.</span>`);
        world.spawn("/obj/machinery/power/floodlight", this.getTurf()!);
        this.qdel();
      }
      return true;
    }
    if (item.isTool("screwdriver") && this.state === NEEDS_SECURING) {
      user.toChat(`<span class='notice'>You fasten the wiring and electronics in ${e(this.name)}.</span>`);
      this.name = `secured ${this.name}`;
      this.desc = "A bare metal frame that looks like a floodlight. Requires light tubes.";
      this.iconState = "floodlight_c3";
      this.state = NEEDS_LIGHTS;
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** /obj/machinery/power/floodlight: draws straight from the cable node under it */
export class Floodlight extends PowerMachine {
  override type = "/obj/machinery/power/floodlight";
  override density = true;
  override maxIntegrity = 100;
  override integrityFailure = 80;
  override idlePowerUsage = 100;
  override activePowerUsage = 1000;
  /** The light range of each setting, off to high; each setting draws its range in watts */
  lightSettingList = [0, 5, 10, 15];
  lightPowerCoefficient = 300;
  setting = 1;

  override initialize() {
    super.initialize();
    this.lightPower = 1.75;
  }

  override process() {
    // avail() takes no amount: any power on the net will do
    if (this.avail()) this.addLoad(this.activePowerUsage);
    else this.changeSetting(1);
    return undefined;
  }

  /** change_setting(): fall back to a lower setting while the grid has nothing */
  changeSetting(val: number, user?: Mob): void {
    if (val < 1 || val > this.lightSettingList.length) return;
    this.activePowerUsage = this.lightSettingList[val - 1];
    if (!this.avail()) return this.changeSetting(val - 1);
    this.setting = val;
    this.lightRange = this.lightSettingList[val - 1];
    this.iconState = val > 1 ? "floodlight_on" : "floodlight";
    const settingText = ["OFF", "low power", "standard lighting", "high power"][val - 1];
    user?.toChat(`You set ${e(this.name)} to ${settingText}.`);
  }

  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench")) {
      // default_unfasten_wrench(time = 20)
      if (await item.useTool(this, user, 20)) {
        this.anchored = !this.anchored;
        user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unfasten"} ${e(this.name)}.</span>`);
      }
      this.changeSetting(1);
      if (this.anchored) this.connectToNetwork();
      else this.disconnectFromNetwork();
      return true;
    }
    return super.attackBy(item, user);
  }

  override attackHand(user: Mob) {
    let current = this.setting;
    if (current === 1) current = this.lightSettingList.length;
    else current--;
    this.changeSetting(current, user);
    return true;
  }

  override objBreak() {
    if (this.flags1 & NODECONSTRUCT_1) return;
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    const F = world.spawn<FloodlightFrame>("/obj/structure/floodlight_frame", this.getTurf()!);
    F.state = NEEDS_LIGHTS;
    world.spawn("/obj/item/light/tube/broken", this.getTurf()!);
    this.qdel();
  }

  override playAttackSound() {
    this.playSound("sound/effects/glasshit.ogg", 75, true);
  }
}

registerType("/obj/structure/table_frame", TableFrame);
registerType("/obj/structure/kitchenspike_frame", KitchenSpikeFrame);
registerType("/obj/structure/floodlight_frame", FloodlightFrame);
registerType("/obj/machinery/power/floodlight", Floodlight);
