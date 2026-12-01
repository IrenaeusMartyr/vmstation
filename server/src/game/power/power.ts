// power! cables, powernets, apcs, smes, generators. Ported from modules/power.
// this codebase had the newer "smart cables" where a cable links to every cable next to it,
// so a powernet is just "all the cable tiles that touch". nice and simple
import type { Overlay } from "@vmstation/shared";
import { CARDINALS } from "@vmstation/shared";
import { Obj } from "../../engine/obj";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Atom } from "../../engine/atom";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Subsystem, Master } from "../../controllers/master";
import { Machinery, NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Stack } from "../items/items";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { doSparks } from "../effects/effects";
import { hideUnderfloor } from "../atmos/machines";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, clamp } from "../util";
import type { Area } from "../../engine/area";
import { EMAGGED } from "../../engine/obj";

export class Powernet {
  id: number;
  cables = new Set<Cable>();
  nodes = new Set<PowerMachine>();
  /** power available this tick (W), from last tick's generation */
  avail = 0;
  /** What generators added this tick, becomes avail next tick */
  newavail = 0;
  /** power used this tick */
  load = 0;
  viewavail = 0;
  viewload = 0;
  constructor(id: number) {
    this.id = id;
  }
  surplus() {
    return Math.max(0, this.avail - this.load);
  }
  /** Take power if we can. Returns how much you actually got */
  draw(amount: number) {
    const got = Math.min(amount, this.surplus());
    this.load += got;
    return got;
  }
}

let netIds = 1;

// ---- cables ----
export class Cable extends Obj {
  override type = "/obj/structure/cable";
  override anchored = true;
  level = 1;
  linkedDirs = 0;
  node = false;
  powernet: Powernet | null = null;
  cableColor = "red";

  override initialize() {
    super.initialize();
    SSpower.cables.add(this);
    SSpower.dirty = true;
    hideUnderfloor(this);
  }

  override destroy() {
    SSpower.cables.delete(this);
    SSpower.dirty = true;
    super.destroy();
  }

  /** Works out which neighbours we connect to and picks the matching icon state */
  updateConnections() {
    const t = this.getTurf();
    if (!t) return;
    let dirs = 0;
    // connect_wire(): a cable under an SMES never links to the one under its terminal (and the other way round),
    // or the SMES's input and output would be one powernet
    const underSmes = t.contents.find((c) => c instanceof Smes) as Smes | undefined;
    const underTerm = underSmes ? undefined : (t.contents.find((c) => c instanceof Terminal) as Terminal | undefined);
    for (const d of CARDINALS) {
      const n = t.getStep(d);
      if (!n || !n.contents.some((c) => c instanceof Cable && !c.destroyed)) continue;
      if (underSmes) {
        const term = n.contents.find((c) => c instanceof Terminal) as Terminal | undefined;
        if (term && (!term.master || term.master === underSmes)) continue;
      } else if (underTerm) {
        const smes = n.contents.find((c) => c instanceof Smes) as Smes | undefined;
        if (smes && (!smes.terminal || smes.terminal === underTerm)) continue;
      }
      dirs |= d;
    }
    this.linkedDirs = dirs;
    this.node = t.contents.some((c) => c instanceof PowerMachine && c.connectsToCable());
    const parts = [1, 2, 4, 8].filter((d) => dirs & d);
    this.iconState = parts.length ? parts.join("-") + (this.node && parts.length >= 2 ? "-node" : "") : this.node ? "1-node" : "noconnection";
    if (!this.icon) this.icon = "icons/obj/power_cond/cable";
  }

  wirecutterAct(user: Mob, tool: Item) {
    const t = this.getTurf();
    if (!t) return false;
    if (t.isType("/turf/open/floor") && !t.isType("/turf/open/floor/plating") && (t as any).intact) return false;
    if (this.shock(user, 50)) return true;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} cuts the cable.</span>`);
    log(LogCategory.Game, `${user.ckey} cut a cable at ${this.x},${this.y} (${t.area.name})`);
    const coil = world.spawn<Stack>("/obj/item/stack/cable_coil", t);
    coil.amount = 1;
    tool.playSound("sound/items/wirecutter.ogg", 50, true);
    this.qdel();
    return true;
  }

  /** Zap whoever touched us if there's juice in the net */
  shock(user: Mob, chance: number) {
    if (!this.powernet || this.powernet.avail <= 0 || !prob(chance)) return false;
    return electrocute(user, this.powernet, this);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if ((user as any).slots?.glasses?.isType?.("/obj/item/clothing/glasses/meson") || user.hasUnlimitedAccess()) l.push(`<span class='notice'>Power: ${Math.round(this.powernet?.viewavail ?? 0)} W.</span>`);
    return l;
  }
}

/** Zaps a mob with power from a net. Insulated gloves stop it. Returns true if they got shocked */
export function electrocute(user: Mob, net: Powernet, source: Atom): boolean {
  if (!(user instanceof Living)) return false;
  const gloves = (user as Human).slots?.gloves;
  const siemens = gloves ? gloves.siemensCoefficient : 1;
  if (siemens <= 0) return false;
  const power = net.avail;
  if (power <= 0) return false;
  const dmg = clamp(Math.round(power / 10000), 10, 90) * siemens;
  doSparks(5, source);
  user.adjustFireLoss(dmg);
  user.paralyze(Math.min(100, dmg * 2));
  user.jitteriness += 20;
  user.visibleMessage(`<span class='danger'>${escapeHtml(user.name)} was shocked by ${escapeHtml(source.name)}!</span>`, "<span class='userdanger'>You feel a powerful shock course through your body!</span>", undefined, user);
  user.playSound("sound/effects/sparks4.ogg", 50, true);
  log(LogCategory.Attack, `${user.ckey ?? "npc"}/${user.name} electrocuted by ${source.name} for ${dmg}`);
  world.events.emit("mobShocked", user, dmg);
  return true;
}
(world as any).electrocute = electrocute;

/** The coil. Lay cable on plating by clicking it */
export class CableCoil extends Stack {
  override type = "/obj/item/stack/cable_coil";
  override maxAmount = 30;
  override singularName = "cable piece";
  override initialize() {
    super.initialize();
    if (this.amount <= 1 && this.type === "/obj/item/stack/cable_coil") this.amount = this.maxAmount;
  }
  override updateIconState() {
    this.iconState = this.amount < 3 ? `coil${this.amount}` : "coil";
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    const t = target.isTurf() ? target : target.getTurf();
    if (!t || !t.isType("/turf/open")) return;
    if ((t as any).intact && !t.isType("/turf/open/floor/plating") && !t.isType("/turf/open/space")) {
      user.toChat("<span class='warning'>You can't lay cable there unless the floor tiles are removed!</span>");
      return;
    }
    // turf/open/space/can_have_cabling(): only on a catwalk
    if (t.isType("/turf/open/space") && !t.contents.some((c) => c.isType("/obj/structure/lattice/catwalk"))) {
      user.toChat("<span class='warning'>You can't lay cable there without a catwalk!</span>");
      return;
    }
    if (t.contents.some((c) => c instanceof Cable)) {
      user.toChat("<span class='warning'>There's already a cable at that position!</span>");
      return;
    }
    if (!this.use(1)) return;
    world.spawn("/obj/structure/cable", t);
    this.playSound("sound/items/deconstruct.ogg", 30, true);
  }
}

// ---- power machines ----
export class PowerMachine extends Machinery {
  override type = "/obj/machinery/power";
  powernet: Powernet | null = null;

  /** Does this machine plug into the cable on its own tile */
  connectsToCable() {
    return true;
  }
  addAvail(amount: number) {
    if (this.powernet) this.powernet.newavail += amount;
  }
  addLoad(amount: number) {
    if (this.powernet) this.powernet.load += amount;
  }
  surplus() {
    return this.powernet ? this.powernet.surplus() : 0;
  }
  override initialize() {
    super.initialize();
    SSpower.dirty = true;
  }
  override destroy() {
    SSpower.dirty = true;
    super.destroy();
  }
}

/** The bit of an apc/smes that sits on the cable under the floor */
export class Terminal extends PowerMachine {
  override type = "/obj/machinery/power/terminal";
  level = 1;
  master: PowerMachine | null = null;
  override initialize() {
    super.initialize();
    hideUnderfloor(this);
  }
}

// ---- APC ----
const CH_OFF = 0, CH_AUTOOFF = 1, CH_ON = 2, CH_AUTOON = 3;

export class Apc extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/apc";
  areastring: string | null = null;
  area: Area | null = null;
  cellCharge = 0;
  cellMax = 10000;
  cellType = "/obj/item/stock_parts/cell/upgraded";
  startCharge = 90;
  hasCell = true;
  operating = true;
  locked = true;
  coverlocked = true;
  opened = 0;
  shorted = 0;
  equipment = CH_AUTOON;
  lighting = CH_AUTOON;
  environ = CH_AUTOON;
  charging = 0;
  chargemode = true;
  lastused = { equip: 0, light: 0, environ: 0, total: 0 };
  terminal: Terminal | null = null;
  malfhack = false;
  /** nightshift_lights: the lights in this area are on their dim night setting */
  nightshiftLights = false;
  lastNightshiftSwitch = -Infinity;
  uiKind = "apc";
  uiSize: [number, number] = [420, 420];
  /** The power flow control console that has this APC open remotely (apc_control.dm remote_control) */
  remoteControl: { operator: Mob | null } | null = null;
  uiCanUse(user: Mob) {
    if (this.remoteControl?.operator === user) return true;
    return user.adjacent(this) || user.isType("/mob/living/silicon") || user.isType("/mob/dead");
  }
  override connectsToCable() {
    return false; // Apcs connect through their terminal
  }

  override initialize() {
    super.initialize();
    this.usePower = 0;
    this.area = this.areastring ? world.areas.get(this.areastring) ?? this.getTurf()?.area ?? null : this.getTurf()?.area ?? null;
    if (this.area) this.area.apc = this;
    // Cells: the original used stock parts. capacity by type, same numbers
    const caps: Record<string, number> = { "/obj/item/stock_parts/cell/upgraded": 2500, "/obj/item/stock_parts/cell/high": 10000, "/obj/item/stock_parts/cell/upgraded/plus": 5000, "/obj/item/stock_parts/cell": 1000 };
    this.cellMax = this.type.includes("highcap/ten_k") ? 10000 : this.type.includes("highcap/five_k") ? 5000 : this.type.includes("highcap") ? 10000 : caps[this.cellType] ?? 2500;
    this.cellCharge = (this.cellMax * this.startCharge) / 100;
    // Make our terminal if the map didn't
    const t = this.getTurf();
    if (t) {
      this.terminal = t.contents.find((c) => c instanceof Terminal) as Terminal | undefined ?? null;
      if (!this.terminal) {
        this.terminal = world.spawn<Terminal>("/obj/machinery/power/terminal", t);
        this.terminal.dir = this.dir;
      }
      this.terminal.master = this;
    }
    this.updateIcon();
    this.applyChannels();
  }

  override powerChange() {}

  override updateIconState() {
    this.iconState = this.stat & BROKEN ? "apc-b" : this.opened ? "apc1" : "apc0";
  }

  override buildOverlays(): Overlay[] {
    if (this.stat & BROKEN || this.opened || !this.operating) return [];
    return [
      { icon: this.icon, state: `apcox-${this.locked ? 1 : 0}`, layer: 0.1, plane: 16 },
      { icon: this.icon, state: `apco3-${this.charging}`, layer: 0.1, plane: 16 },
      { icon: this.icon, state: `apco0-${this.equipment}`, layer: 0.1, plane: 16 },
      { icon: this.icon, state: `apco1-${this.lighting}`, layer: 0.1, plane: 16 },
      { icon: this.icon, state: `apco2-${this.environ}`, layer: 0.1, plane: 16 },
    ];
  }

  /** Flip the area channels to match our settings */
  applyChannels() {
    const a = this.area;
    if (!a) return;
    const on = (ch: number) => this.operating && !(this.stat & (BROKEN | MAINT)) && this.hasCell && (ch === CH_ON || ch === CH_AUTOON);
    const eq = on(this.equipment), li = on(this.lighting), en = on(this.environ);
    if (eq !== a.powerEquip || li !== a.powerLight || en !== a.powerEnviron) {
      a.powerEquip = eq;
      a.powerLight = li;
      a.powerEnviron = en;
      a.powerChange();
    }
    this.updateIcon();
  }

  /** Called by SSpower every power tick (2s) */
  powerTick(seconds: number) {
    const a = this.area;
    if (!a || this.stat & BROKEN) return;
    const used = a.usedEquip + a.usedLight + a.usedEnviron;
    this.lastused = { equip: a.usedEquip, light: a.usedLight, environ: a.usedEnviron, total: used };
    a.usedEquip = a.usedLight = a.usedEnviron = 0;
    if (!this.operating) {
      this.applyChannels();
      return;
    }
    const net = this.terminal?.powernet ?? null;
    // The original used W and cell units at a 0.002 CELLRATE. same here so cells drain at the same speed
    const CELLRATE = 0.002;
    const needCell = used * CELLRATE;
    const fromNet = net ? net.draw(used) : 0;
    const shortfall = (used - fromNet) * CELLRATE;
    if (shortfall > 0) this.cellCharge = Math.max(0, this.cellCharge - shortfall);
    // charge the cell with whatever surplus is left (up to a quarter of the cell per tick)
    this.charging = 0;
    if (net && this.chargemode && this.cellCharge < this.cellMax) {
      const want = Math.min((this.cellMax - this.cellCharge) / CELLRATE, this.cellMax * 0.25 / CELLRATE * 0.05);
      const got = net.draw(want);
      if (got > 0) {
        this.cellCharge = Math.min(this.cellMax, this.cellCharge + got * CELLRATE);
        this.charging = 1;
      }
    }
    if (this.cellCharge >= this.cellMax) this.charging = 2;
    void needCell;
    // auto channel shutoff as the cell runs down. Same thresholds as the original
    const pct = (this.cellCharge / this.cellMax) * 100;
    const auto = (ch: number, threshold: number) => (ch === CH_AUTOON && pct < threshold ? CH_AUTOOFF : ch === CH_AUTOOFF && pct >= threshold + 5 ? CH_AUTOON : ch);
    if (this.cellCharge <= 0) {
      this.equipment = auto(this.equipment, 101);
      this.lighting = auto(this.lighting, 101);
      this.environ = auto(this.environ, 101);
    } else {
      this.equipment = auto(this.equipment, 15);
      this.lighting = auto(this.lighting, 30);
      this.environ = auto(this.environ, 0.01);
    }
    this.applyChannels();
  }

  override attackHand(user: Mob) {
    if (this.opened && this.hasCell && user.adjacent(this) && !user.incapacitated()) {
      // Taking the cell out of an open apc
      this.hasCell = false;
      const cell = world.spawn<Item>(this.cellType, this.getTurf());
      (cell as any).charge = this.cellCharge;
      this.cellCharge = 0;
      user.putInActiveHand(cell);
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} removes the power cell from ${escapeHtml(this.name)}.</span>`);
      this.applyChannels();
      return true;
    }
    openUI(user, this);
    return true;
  }

  override attackBy(item: Item, user: Mob) {
    if ((item as any).getId?.()) {
      if (this.opened) {
        user.toChat("<span class='warning'>You must close the cover to swipe an ID card!</span>");
      } else if (this.emagged || this.stat & BROKEN) {
        user.toChat("<span class='warning'>Nothing happens!</span>");
      } else if (this.allowed(user)) {
        this.locked = !this.locked;
        user.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} the APC interface.</span>`);
        this.updateIcon();
      } else user.toChat("<span class='warning'>Access denied.</span>");
      return true;
    }
    if (item.isType("/obj/item/stock_parts/cell") && this.opened && !this.hasCell) {
      user.unequip(item);
      this.cellCharge = (item as any).charge ?? 0;
      this.cellMax = (item as any).maxcharge ?? this.cellMax;
      this.cellType = item.type;
      this.hasCell = true;
      item.qdel();
      user.toChat("<span class='notice'>You insert the power cell.</span>");
      this.applyChannels();
      return true;
    }
    return super.attackBy(item, user);
  }

  crowbarAct(user: Mob, tool: Item) {
    if (this.coverlocked && !this.opened && !this.emagged) {
      user.toChat("<span class='warning'>The cover is locked and cannot be opened!</span>");
      return true;
    }
    this.opened = this.opened ? 0 : 1;
    tool.playSound("sound/items/crowbar.ogg", 50, true);
    this.updateIcon();
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged || this.opened) return false;
    this.objFlags |= EMAGGED;
    this.locked = false;
    doSparks(3, this);
    user?.toChat("<span class='notice'>You emag the APC interface.</span>");
    this.updateIcon();
    return true;
  }

  uiData(user: Mob) {
    const silicon = user.hasUnlimitedAccess();
    return {
      locked: this.locked && !silicon,
      operating: this.operating,
      charge: Math.round((this.cellCharge / this.cellMax) * 100),
      hasCell: this.hasCell,
      charging: this.charging,
      chargemode: this.chargemode,
      externalPower: (this.terminal?.powernet?.avail ?? 0) > 0,
      totalLoad: Math.round(this.lastused.total),
      channels: [
        { name: "Equipment", key: "equipment", value: this.equipment, load: Math.round(this.lastused.equip) },
        { name: "Lighting", key: "lighting", value: this.lighting, load: Math.round(this.lastused.light) },
        { name: "Environment", key: "environ", value: this.environ, load: Math.round(this.lastused.environ) },
      ],
      coverlocked: this.coverlocked,
      nightshiftLights: this.nightshiftLights,
    };
  }
  /** set_nightshift(): every light in the area follows */
  setNightshift(on: boolean) {
    this.nightshiftLights = on;
    if (!this.area) return;
    for (const t of this.area.turfs) for (const c of t.contents) {
      const l = c as typeof c & { nightshiftEnabled?: boolean; updateLight?(): void };
      if (c.isType("/obj/machinery/light") && typeof l.updateLight === "function") {
        l.nightshiftEnabled = on;
        l.updateLight();
      }
    }
  }
  /** toggle_nightshift_lights(): about ten seconds between flips */
  toggleNightshiftLights(user: Mob | null) {
    if (this.lastNightshiftSwitch > world.time - 100) {
      user?.toChat(`<span class='warning'>${escapeHtml(this.name)}'s night lighting circuit breaker is still cycling!</span>`);
      return;
    }
    this.lastNightshiftSwitch = world.time;
    this.setNightshift(!this.nightshiftLights);
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (this.locked && !user.hasUnlimitedAccess()) return false;
    switch (action) {
      case "breaker":
        this.operating = !this.operating;
        log(LogCategory.Game, `${user.ckey} turned ${this.operating ? "on" : "off"} the ${this.name}`);
        break;
      case "charge":
        this.chargemode = !this.chargemode;
        break;
      case "cover":
        this.coverlocked = !this.coverlocked;
        break;
      case "toggle_nightshift":
        this.toggleNightshiftLights(user);
        return true;
      case "channel": {
        const key = String(params.channel) as "equipment" | "lighting" | "environ";
        const v = Number(params.value);
        if (!["equipment", "lighting", "environ"].includes(key) || ![CH_OFF, CH_ON, CH_AUTOON].includes(v)) return false;
        this[key] = v;
        break;
      }
      default:
        return false;
    }
    this.applyChannels();
    return true;
  }

  override exAct(severity: number) {
    if (severity <= 2) this.objBreak();
  }
  override objBreak() {
    super.objBreak();
    this.applyChannels();
  }
}

// ---- SMES ----
export class Smes extends PowerMachine implements UIHost {
  override type = "/obj/machinery/power/smes";
  capacity = 5e6;
  charge = 0;
  inputAttempt = true;
  inputting = true;
  inputLevel = 50000;
  inputLevelMax = 200000;
  outputAttempt = true;
  outputting = true;
  outputLevel = 50000;
  outputLevelMax = 200000;
  outputUsed = 0;
  inputAvailable = 0;
  terminal: Terminal | null = null;
  uiKind = "smes";
  uiSize: [number, number] = [360, 300];
  override connectsToCable() {
    return true; // Output side goes into the cable under the smes
  }
  override initialize() {
    super.initialize();
    this.usePower = 0;
    // The terminal is next to us (in the direction we face in the original)
    for (const n of world.neighbours(this.getTurf()!)) {
      const term = n.contents.find((c) => c instanceof Terminal) as Terminal | undefined;
      if (term) {
        this.terminal = term;
        term.master = this;
        break;
      }
    }
    // Roundstart smes come partly charged on station maps (the original set charge in the map/subtype)
    if (!this.charge && !this.type.includes("empty")) this.charge = this.capacity * 0.3;
    this.updateIcon();
  }
  override powerChange() {}
  override buildOverlays(): Overlay[] {
    if (this.stat & BROKEN) return [];
    const lvl = Math.min(5, Math.round((this.charge / this.capacity) * 5));
    const o: Overlay[] = [{ icon: this.icon, state: `smes-op${this.outputting ? 1 : 0}`, layer: 0.1, plane: 16 }, { icon: this.icon, state: `smes-oc${this.inputting ? 1 : 0}`, layer: 0.1, plane: 16 }];
    if (lvl > 0) o.push({ icon: this.icon, state: `smes-og${lvl}`, layer: 0.1, plane: 16 });
    return o;
  }
  powerTick(seconds: number) {
    if (this.stat & BROKEN) return;
    const SMESRATE = 0.05;
    // Input from the terminal side
    const tnet = this.terminal?.powernet ?? null;
    this.inputting = false;
    if (this.inputAttempt && tnet && this.charge < this.capacity) {
      const got = tnet.draw(this.inputLevel);
      this.inputAvailable = tnet.avail;
      if (got > 0) {
        this.charge = Math.min(this.capacity, this.charge + got * SMESRATE);
        this.inputting = true;
      }
    }
    // Output into our own net
    this.outputting = false;
    if (this.outputAttempt && this.powernet && this.charge > 0) {
      const out = Math.min(this.outputLevel, this.charge / SMESRATE);
      this.charge -= out * SMESRATE;
      this.addAvail(out);
      this.outputUsed = out;
      this.outputting = out > 0;
    }
    this.updateIcon();
  }
  uiData() {
    return {
      capacityPercent: Math.round((this.charge / this.capacity) * 100),
      charge: Math.round(this.charge),
      capacity: this.capacity,
      inputAttempt: this.inputAttempt,
      inputting: this.inputting,
      inputLevel: this.inputLevel,
      inputLevelMax: this.inputLevelMax,
      inputAvailable: Math.round(this.inputAvailable),
      outputAttempt: this.outputAttempt,
      outputting: this.outputting,
      outputLevel: this.outputLevel,
      outputLevelMax: this.outputLevelMax,
      outputUsed: Math.round(this.outputUsed),
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "tryinput": this.inputAttempt = !this.inputAttempt; break;
      case "tryoutput": this.outputAttempt = !this.outputAttempt; break;
      case "input": this.inputLevel = clamp(Number(params.value) || 0, 0, this.inputLevelMax); break;
      case "output": this.outputLevel = clamp(Number(params.value) || 0, 0, this.outputLevelMax); break;
      default: return false;
    }
    log(LogCategory.Game, `${user.ckey} changed ${this.name} settings: ${action} ${params.value ?? ""}`);
    this.updateIcon();
    return true;
  }
}

// ---- generators ----
export class Pacman extends PowerMachine {
  override type = "/obj/machinery/power/port_gen";
  sheets = 0;
  maxSheets = 100;
  active = false;
  powerGen = 5000;
  powerOutput = 1;
  sheetPath = "/obj/item/stack/sheet/mineral/plasma";
  sheetLeft = 0;
  override attackHand(user: Mob) {
    if (!this.anchored) {
      user.toChat("<span class='warning'>The generator needs to be secured first!</span>");
      return true;
    }
    if (!this.sheets && !this.active) {
      user.toChat("<span class='warning'>It has no fuel!</span>");
      return true;
    }
    this.active = !this.active;
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} turns ${this.active ? "on" : "off"} ${escapeHtml(this.name)}.</span>`);
    this.iconState = this.iconState.replace(/on$/, "") + (this.active ? "on" : "");
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType(this.sheetPath)) {
      const s = item as Stack;
      const n = Math.min(s.amount, this.maxSheets - this.sheets);
      if (n > 0 && s.use(n)) {
        this.sheets += n;
        user.toChat(`<span class='notice'>You add ${n} sheets to the ${escapeHtml(this.name)}.</span>`);
      }
      return true;
    }
    if (item.isTool("wrench") && !this.active) {
      this.anchored = !this.anchored;
      SSpower.dirty = true;
      item.playSound("sound/items/deconstruct.ogg", 50, true);
      return true;
    }
    return super.attackBy(item, user);
  }
  powerTick() {
    if (!this.active || !this.anchored) return;
    this.sheetLeft -= 1;
    if (this.sheetLeft <= 0) {
      if (this.sheets <= 0) {
        this.active = false;
        this.iconState = this.iconState.replace(/on$/, "");
        return;
      }
      this.sheets--;
      this.sheetLeft = 13; // ~26 seconds a sheet at 2s ticks, like time_per_sheet 260
    }
    this.addAvail(this.powerGen * this.powerOutput);
  }
}

// ---- the subsystem ----
class PowerSubsystem extends Subsystem {
  override name = "power";
  override wait = 20;
  override priority = 35;
  cables = new Set<Cable>();
  nets: Powernet[] = [];
  dirty = true;

  /** Flood fill all the cables into networks. ~1500 cables on a station, its fine to redo it */
  rebuild() {
    this.dirty = false;
    for (const c of this.cables) {
      c.powernet = null;
      c.updateConnections();
    }
    const nets: Powernet[] = [];
    for (const start of this.cables) {
      if (start.powernet || start.destroyed || !start.loc) continue;
      const net = new Powernet(netIds++);
      nets.push(net);
      const stack: Cable[] = [start];
      start.powernet = net;
      while (stack.length) {
        const c = stack.pop()!;
        net.cables.add(c);
        const t = c.getTurf()!;
        for (const d of CARDINALS) {
          if (!(c.linkedDirs & d)) continue;
          const n = t.getStep(d);
          if (!n) continue;
          for (const o of n.contents) if (o instanceof Cable && !o.powernet) {
            o.powernet = net;
            stack.push(o);
          }
        }
      }
    }
    // Hook machines onto the net of the cable on their tile
    for (const a of world.instancesOf(PowerMachine)) {
      a.powernet = null;
      if (!a.anchored || !a.connectsToCable()) continue;
      const cable = a.getTurf()?.contents.find((c) => c instanceof Cable) as Cable | undefined;
      if (cable?.powernet) {
        a.powernet = cable.powernet;
        cable.powernet.nodes.add(a);
      }
    }
    // fresh nets start with no power for one tick. Apcs ride it out on their cells
    this.nets = nets;
  }

  override fire() {
    if (this.dirty) this.rebuild();
    for (const n of this.nets) {
      n.avail = n.newavail;
      n.viewavail = n.avail;
      n.viewload = n.load;
      n.newavail = 0;
      n.load = 0;
    }
    const secs = this.wait / 10;
    // Generators first so their power is there next tick, then smes, then apcs
    for (const a of [...world.instancesOf(PowerMachine)]) {
      if (a instanceof Pacman || (a as any).generatesPower) (a as any).powerTick(secs);
    }
    for (const a of [...world.instancesOf(Smes)]) a.powerTick(secs);
    for (const a of [...world.instancesOf(Apc)]) a.powerTick(secs);
  }
}

export const SSpower = Master.add(new PowerSubsystem());

// Pulling up floor tiles shows the cables/pipes underneath, laying tiles hides them again
world.events.on("turfChanged", (fresh: Turf) => {
  for (const c of fresh.contents) if ((c as any).level === 1 && (c instanceof Cable || c instanceof Terminal || c.type.includes("/pipe"))) hideUnderfloor(c as Obj);
  SSpower.dirty = true;
});

registerType("/obj/structure/cable", Cable);
registerType("/obj/item/stack/cable_coil", CableCoil);
registerType("/obj/machinery/power", PowerMachine);
registerType("/obj/machinery/power/terminal", Terminal);
registerType("/obj/machinery/power/apc", Apc);
registerType("/obj/machinery/power/smes", Smes);
registerType("/obj/machinery/power/port_gen", Pacman);
void NOPOWER;
void ({} as Turf);
