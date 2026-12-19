// The MULEbot (mob/living/simple_animal/bot/mulebot.dm, datums/wires/mulebot.dm): a Multiple Utility Load Effector
// that carries crates (or, with its load check cut, anything, riders included) between delivery beacons for cargo.
// It is driven from its panel or a quartermaster's PDA, navigates by the beacon network, returns home after a
// delivery, and has a wire panel: cutting the power, motor, avoidance, load check, receiver or beacon wires
// disables those systems. With its avoidance wire cut it knocks people over, and it runs over anyone lying in its
// path, tracking their blood behind it.
import { BulletAct } from "../../../engine/atom";
import type { Projectile } from "../../combat/weapons";
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Turf } from "../../../engine/turf";
import { Intent, Mob, Stat } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { Movable } from "../../../engine/movable";
import { Obj } from "../../../engine/obj";
import { registerType } from "../../../engine/registry";
import { dirTo } from "@vmstation/shared";
import { Bot, BotMode, MODE_NAMES, MULE_BOT, deliveryBeacons } from "./bot";
import { Living } from "../living";
import { Human } from "../human";
import { Cell } from "../../power/cell";
import { Closet } from "../../objects/closets";
import { Wires, isWireTool, WIRE_POWER1, WIRE_POWER2, WIRE_AVOIDANCE, WIRE_LOADCHECK, WIRE_MOTOR1, WIRE_MOTOR2, WIRE_RX, WIRE_TX, WIRE_BEACON } from "../../wires";
import { openUI, updateUIs, type UIHost } from "../../ui";
import { prompts } from "../../input";
import { addBloodDNA, bloodOf } from "../../forensics";
import { doSparks } from "../../effects/effects";
import { log, LogCategory } from "../../../log";
import { prob, rand } from "../../util";
import { initial } from "../../../engine/typetree";

const SIGH = 0, ANNOYED = 1, DELIGHT = 2;

/** /datum/wires/mulebot */
export class MulebotWires extends Wires {
  override holderType = "/mob/living/simple_animal/bot/mulebot";
  override randomize = true;
  constructor(holder: Mulebot) {
    super(holder, [WIRE_POWER1, WIRE_POWER2, WIRE_AVOIDANCE, WIRE_LOADCHECK, WIRE_MOTOR1, WIRE_MOTOR2, WIRE_RX, WIRE_TX, WIRE_BEACON]);
    this.setup();
  }
  override interactable(_user: Mob) {
    return (this.holder as Mulebot).open;
  }
  override onPulse(wire: string) {
    const M = this.holder;
    switch (wire) {
      case WIRE_POWER1:
      case WIRE_POWER2:
        M.visibleMessage("<span class='notice'>The charge light flickers.</span>");
        break;
      case WIRE_AVOIDANCE:
        M.visibleMessage("<span class='notice'>The external warning lights flash briefly.</span>");
        break;
      case WIRE_LOADCHECK:
        M.visibleMessage("<span class='notice'>The load platform clunks.</span>");
        break;
      case WIRE_MOTOR1:
      case WIRE_MOTOR2:
        M.visibleMessage("<span class='notice'>The drive motor whines briefly.</span>");
        break;
      default:
        M.visibleMessage("<span class='notice'>You hear a radio crackle.</span>");
    }
  }
}

let mulebotCount = 0;

export class Mulebot extends Bot implements UIHost {
  override type = "/mob/living/simple_animal/bot/mulebot";
  override damageCoeff: Record<string, number> = { brute: 0.5, fire: 0.7, tox: 0, clone: 0, stamina: 0, oxy: 0 };
  override radioKey = "/obj/item/encryptionkey/headset_cargo";
  override radioChannel = "Supply";
  override botType = MULE_BOT;
  override model = "MULE";
  override botCoreType = "/obj/machinery/bot_core/mulebot";
  override pathImageColor = "#7F5200";
  uiKind = "mulebot";
  uiSize: [number, number] = [600, 375];

  muleId = "";
  /** The mapper's suffix, used as the ID */
  suffix = "";
  load: Movable | null = null;
  passenger: Living | null = null;
  /** The turf it navigates to (the beacon's location) */
  target: Turf | null = null;
  /** The direction to unload onto and load from */
  loaddir = 0;
  homeDestination = "";
  reachedTarget = true;
  /** Return to the home beacon after unloading */
  autoReturn = true;
  /** Pick up a crate at the beacon */
  autoPickup = true;
  /** Announce its arrivals */
  reportDelivery = true;
  cell: Cell | null = null;
  bloodiness = 0;
  wires!: MulebotWires;

  override initialize() {
    super.initialize();
    // Harm intent, so nobody swaps places with it
    this.intent = Intent.Harm;
    this.wires = new MulebotWires(this);
    // Cargo access only
    this.access = [];
    this.addJobAccess("Cargo Technician");
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/upgraded", this);
    this.cell.maxcharge = this.cell.charge = 2000;
    this.setId(this.suffix || this.muleId || `#${++mulebotCount}`);
    this.suffix = "";
  }
  override destroy() {
    this.unload(0);
    this.wires?.destroy();
    super.destroy();
  }

  setId(newId: string) {
    this.muleId = newId;
    if (this.paicard) this.botName = `MULEbot (${newId})`;
    else this.name = `MULEbot (${newId})`;
  }
  override botReset() {
    super.botReset();
    this.reachedTarget = false;
  }

  override attackBy(I: Item, user: Mob) {
    if (I.isTool("screwdriver")) {
      super.attackBy(I, user);
      if (this.open) this.on = false;
    } else if (I instanceof Cell && this.open && !this.cell) {
      if (!user.transferItemTo(I, this)) return true;
      this.cell = I;
      this.visibleMessage(`${e(user.name)} inserts a cell into ${e(this.name)}.`, `<span class='notice'>You insert the new cell into ${e(this.name)}.</span>`);
    } else if (I.isTool("crowbar") && this.open && this.cell) {
      this.cell.forceMove(this.loc);
      this.cell = null;
      this.visibleMessage(`${e(user.name)} crowbars out the power cell from ${e(this.name)}.`, `<span class='notice'>You pry the powercell out of ${e(this.name)}.</span>`);
    } else if (isWireTool(I) && this.open) return this.attackHand(user);
    else if (this.load instanceof Mob) {
      // A chance to knock the rider off
      if (prob(1 + I.force * 2)) {
        const rider = this.load;
        this.unload(0);
        user.visibleMessage(`<span class='danger'>${e(user.name)} knocks ${e(rider.name)} off ${e(this.name)} with ${e(I.name)}!</span>`, `<span class='danger'>You knock ${e(rider.name)} off ${e(this.name)} with ${e(I.name)}!</span>`);
      } else {
        user.toChat(`<span class='warning'>You hit ${e(this.name)} with ${e(I.name)} but to no effect!</span>`);
        super.attackBy(I, user);
      }
    } else super.attackBy(I, user);
    this.updateIcon();
    return true;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged < 1) this.emagged = 1;
    if (!this.open) {
      this.locked = !this.locked;
      user?.toChat(`<span class='notice'>You ${this.locked ? "lock" : "unlock"} ${e(this.name)}'s controls!</span>`);
    }
    this.flick("mulebot-emagged");
    this.playSound("sparks", 100, false);
    return true;
  }

  override updateIconState() {
    this.iconState = this.open ? "mulebot-hatch" : `mulebot${this.wires?.isCut(WIRE_AVOIDANCE) ? 1 : 0}`;
  }
  /** The load sits on top (buckling handles a rider's offset) */
  override buildOverlays() {
    const out = super.buildOverlays();
    const L = this.load;
    if (L && !(L instanceof Mob)) out.push({ icon: L.icon, state: L.iconState, dir: L.dir, py: 9, layer: Math.max(L.layer, this.layer + 0.01) });
    return out;
  }

  override exAct(severity: number) {
    this.unload(0);
    if (severity === 1) this.qdel();
    else if (severity === 2) for (let i = 1; i < 3; i++) this.wires.cutRandom();
    else if (severity === 3) this.wires.cutRandom();
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    if (r) {
      if (prob(50) && this.load) this.unload(0);
      if (prob(25)) {
        this.visibleMessage(`<span class='danger'>Something shorts out inside ${e(this.name)}!</span>`);
        this.wires.cutRandom();
      }
    }
    return r;
  }

  /** interact(): the wires with the hatch open, the control panel otherwise */
  override interact(user: Mob) {
    if (this.open && !user.isType("/mob/living/silicon/ai")) this.wires.interact(user);
    else {
      if (this.wires.isCut(WIRE_RX) && user.isType("/mob/living/silicon/ai")) return;
      openUI(user, this);
    }
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.isType("/mob/living/silicon") || user.hasUnlimitedAccess() || (user.adjacent(this) && !user.incapacitated());
  }
  /** has_unlimited_silicon_privilege */
  silicon(user: Mob) {
    return user.isType("/mob/living/silicon") || (user.isType("/mob/dead") && user.hasUnlimitedAccess());
  }
  uiData(user: Mob) {
    let modeStatus = "";
    if (this.mode === BotMode.Idle || this.mode === BotMode.Deliver || this.mode === BotMode.GoHome) modeStatus = "good";
    else if (this.mode === BotMode.Blocked || this.mode === BotMode.Nav || this.mode === BotMode.WaitForNav) modeStatus = "average";
    else if (this.mode === BotMode.NoRoute) modeStatus = "bad";
    return {
      on: this.on,
      locked: this.locked,
      siliconUser: this.silicon(user),
      mode: this.mode ? MODE_NAMES[this.mode] : "Ready",
      modeStatus,
      load: this.load ? this.load.name : null,
      destination: this.destination || null,
      cell: !!this.cell,
      cellPercent: this.cell ? this.cell.percent() : null,
      autoReturn: this.autoReturn,
      autoPickup: this.autoPickup,
      reportDelivery: this.reportDelivery,
      haspai: !!this.paicard,
    };
  }
  uiAct(user: Mob, action: string) {
    if (this.locked && !this.silicon(user)) return false;
    switch (action) {
      case "lock":
        if (this.silicon(user)) this.locked = !this.locked;
        return true;
      case "power":
        if (this.on) this.turnOff();
        else if (this.cell && !this.open) {
          if (!this.turnOn()) {
            user.toChat(`<span class='warning'>You can't switch on ${e(this.name)}!</span>`);
            return false;
          }
        }
        return true;
      default:
        void this.botControl(action, user);
        return true;
    }
  }

  /** bot_control(): the panel and PDA commands. A PDA's commands need the receiver wire intact */
  override botControl(command: string, user: Mob, _userAccess: number[] = [], pda = false): boolean | void {
    if (pda && this.wires.isCut(WIRE_RX)) return;
    switch (command) {
      case "stop":
        if (this.mode >= BotMode.Deliver) this.botReset();
        break;
      case "go":
        if (this.mode === BotMode.Idle) this.start();
        break;
      case "home":
        if (this.mode === BotMode.Idle || this.mode === BotMode.Deliver) this.startHome();
        break;
      case "destination":
        void prompts.choose(user, "Enter Destination:", deliveryBeaconTags()).then((newDest) => {
          if (newDest) this.setDestination(newDest);
          updateUIs(this);
        });
        break;
      case "setid":
        void prompts.text(user, this.name, "Enter ID:", 42).then((newId) => {
          const id = String(newId ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
          if (id) this.setId(id);
          updateUIs(this);
        });
        break;
      case "sethome":
        void prompts.choose(user, "Enter Home:", deliveryBeaconTags()).then((newHome) => {
          if (newHome) this.homeDestination = newHome;
          updateUIs(this);
        });
        break;
      case "unload":
        if (this.load && this.mode !== BotMode.Hunt) this.unload(this.loc === this.target ? this.loaddir : 0);
        break;
      case "autoret":
        this.autoReturn = !this.autoReturn;
        break;
      case "autopick":
        this.autoPickup = !this.autoPickup;
        break;
      case "report":
        this.reportDelivery = !this.reportDelivery;
        break;
      case "ejectpai":
        this.ejectpairemote(user);
        break;
    }
  }

  /** get_controls(): what the PDA's bot interlink shows */
  override getControls(user: Mob): string {
    const ai = user.isType("/mob/living/silicon");
    let dat = "<h3>Multiple Utility Load Effector Mk. V</h3>";
    dat += `<b>ID:</b> ${e(this.muleId)}<BR><b>Power:</b> ${this.on ? "On" : "Off"}<BR><h3>Status</h3><div class='statusDisplay'>`;
    switch (this.mode) {
      case BotMode.Idle:
        dat += "<span class='good'>Ready</span>";
        break;
      case BotMode.Deliver:
      case BotMode.GoHome:
        dat += `<span class='good'>${MODE_NAMES[this.mode]}</span>`;
        break;
      case BotMode.Blocked:
        dat += `<span class='average'>${MODE_NAMES[BotMode.Blocked]}</span>`;
        break;
      case BotMode.Nav:
      case BotMode.WaitForNav:
        dat += `<span class='average'>${MODE_NAMES[BotMode.Nav]}</span>`;
        break;
      case BotMode.NoRoute:
        dat += `<span class='bad'>${MODE_NAMES[BotMode.NoRoute]}</span>`;
        break;
    }
    dat += "</div>";
    dat += `<b>Current Load:</b> ${this.load ? e(this.load.name) : "<i>none</i>"}<BR>`;
    dat += `<b>Destination:</b> ${!this.destination ? "<i>none</i>" : e(this.destination)}<BR>`;
    dat += `<b>Power level:</b> ${this.cell ? this.cell.percent() : 0}%`;
    if (this.locked && !ai && !this.isSiliconOrAdmin(user)) dat += `&nbsp;<br /><div class='notice'>Controls are locked</div>${this.link({ op: "unlock" }, "Unlock Controls")}`;
    else {
      dat += `&nbsp;<br /><div class='notice'>Controls are unlocked</div>${this.link({ op: "lock" }, "Lock Controls")}<BR><BR>`;
      for (const [op, label] of [["power", "Toggle Power"], ["stop", "Stop"], ["go", "Proceed"], ["home", "Return to Home"], ["destination", "Set Destination"], ["setid", "Set Bot ID"], ["sethome", "Set Home"]]) dat += `${this.link({ op }, label)}<BR>`;
      dat += `${this.link({ op: "autoret" }, "Toggle Auto Return Home")} (${this.autoReturn ? "On" : "Off"})<BR>`;
      dat += `${this.link({ op: "autopick" }, "Toggle Auto Pickup Crate")} (${this.autoPickup ? "On" : "Off"})<BR>`;
      dat += `${this.link({ op: "report" }, "Toggle Delivery Reporting")} (${this.reportDelivery ? "On" : "Off"})<BR>`;
      if (this.load) dat += `${this.link({ op: "unload" }, "Unload Now")}<BR>`;
      dat += "<div class='notice'>The maintenance hatch is closed.</div>";
    }
    return dat;
  }

  /** The PDA's links to get_controls() */
  override topic(user: Mob, params: Record<string, unknown>): boolean {
    const op = String(params.op ?? "");
    if (!op) return super.topic(user, params);
    if (op === "lock" || op === "unlock") {
      if (this.coreAllowed(user) || this.silicon(user)) this.locked = op === "lock";
    } else if (!this.locked || this.silicon(user)) {
      if (op === "power") this.uiAct(user, "power");
      else void this.botControl(op, user, [], true);
    }
    return false;
  }

  /** has_power() */
  hasPower() {
    return !this.open && !!this.cell && this.cell.charge > 0 && !this.wires.isCut(WIRE_POWER1) && !this.wires.isCut(WIRE_POWER2);
  }
  override turnOn() {
    if (!this.hasPower()) return false;
    return super.turnOn();
  }

  buzz(type: number) {
    switch (type) {
      case SIGH:
        this.audibleMessage(`${e(this.name)} makes a sighing buzz.`, undefined, "<span class='italics'>You hear an electronic buzzing sound.</span>");
        this.playSound("sound/machines/buzz-sigh.ogg", 50, false);
        break;
      case ANNOYED:
        this.audibleMessage(`${e(this.name)} makes an annoyed buzzing sound.`, undefined, "<span class='italics'>You hear an electronic buzzing sound.</span>");
        this.playSound("sound/machines/buzz-two.ogg", 50, false);
        break;
      case DELIGHT:
        this.audibleMessage(`${e(this.name)} makes a delighted ping!`, undefined, "<span class='italics'>You hear a ping.</span>");
        this.playSound("sound/machines/ping.ogg", 50, false);
        break;
    }
  }

  /** MouseDrop_T(): drag a crate onto it to load it; anything, once hacked */
  mouseDropOnto(AM: Atom, user: Mob) {
    if (user.incapacitated() || (user instanceof Living && user.lying)) return false;
    if (!(AM instanceof Movable) || (AM instanceof Mob && AM.stat === Stat.Dead) || AM.isType("/mob/camera") || AM.isType("/obj/effect/dummy/phased_mob")) return false;
    this.loadThing(AM);
    return true;
  }

  /** load() */
  loadThing(AM: Movable) {
    if (this.load || AM.anchored) return;
    // Not from someone's inventory
    if (!AM.loc?.isTurf()) return;
    let crate: Closet | null = null;
    if (AM.isType("/obj/structure/closet/crate") && AM instanceof Closet) crate = AM;
    else if (!this.wires.isCut(WIRE_LOADCHECK)) {
      // Not hacked: crates only
      this.buzz(SIGH);
      return;
    }
    // A crate is closed before loading
    if (crate) crate.close(null);
    if (AM instanceof Obj && (AM.buckledMobs.length || AM.contents.some((c) => c instanceof Mob))) {
      // Nothing with a mob buckled to it or inside it
      this.buzz(SIGH);
      return;
    }
    if (AM instanceof Living) {
      if (!this.loadMob(AM)) return;
    } else AM.forceMove(this);
    this.load = AM;
    this.mode = BotMode.Idle;
    this.updateIcon();
  }
  /** load_mob(): the rider is buckled on top */
  loadMob(M: Living) {
    this.canBuckle = true;
    if (!this.buckleMob(M)) return false;
    this.passenger = M;
    this.load = M;
    this.canBuckle = false;
    return true;
  }
  override postBuckleMob(M: Mob) {
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0) + 9;
    if (M.layer < this.layer) M.layer = this.layer + 0.01;
  }
  override postUnbuckleMob(M: Mob) {
    this.load = null;
    M.layer = Number(initial(M.type, "layer") ?? 4);
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0);
  }

  /** unload(): onto its own tile, or a step in `dirn` if that tile would let the load pass */
  unload(dirn = 0) {
    if (!this.load) return;
    this.mode = BotMode.Idle;
    this.unbuckleAllMobs();
    const L = this.load;
    if (L) {
      L.forceMove(this.loc);
      L.pixelY = 0;
      if (dirn) {
        const newT = (this.loc as Turf | null)?.getStep(dirn);
        // It can't be unloaded onto anything that wouldn't let it pass
        if (newT && !newT.isBlocked(L)) L.step(dirn);
      }
      this.load = null;
    }
    this.passenger = null;
    this.updateIcon();
  }

  /** call_bot(): an AI waypoint becomes its delivery target */
  override callBot(caller: Mob, waypoint: Turf, message = true) {
    super.callBot(caller, waypoint, message);
    if (this.path.length) {
      // The end of the path, the waypoint set by the AI
      this.target = this.aiWaypoint;
      this.destination = this.target?.area.name ?? "";
      // The AI's custom path is set
      this.pathset = true;
      this.start();
    }
  }

  /** handle_automated_action(): a number of steps set by its motor wires, two deciseconds apart */
  override handleAutomatedAction(): boolean {
    if (!this.hasPower()) {
      this.on = false;
      return false;
    }
    if (!this.on) return false;
    const speed = (this.wires.isCut(WIRE_MOTOR1) ? 0 : 1) + (this.wires.isCut(WIRE_MOTOR2) ? 0 : 2);
    let numSteps = [0, 10, 5, 3][speed];
    if (numSteps) {
      this.processBot();
      numSteps--;
      if (this.mode !== BotMode.Idle) for (let i = 1; i <= numSteps; i++) this.addTimer(() => this.processBot(), 2 * i);
    }
    return true;
  }

  /** process_bot() */
  processBot() {
    if (!this.on || this.client) return;
    this.updateIcon();
    switch (this.mode) {
      case BotMode.Idle:
        return;
      case BotMode.Deliver:
      case BotMode.GoHome:
      case BotMode.Blocked: {
        if (this.loc === this.target) {
          this.atTarget();
          return;
        }
        if (!this.path.length || !this.target) {
          this.mode = BotMode.Nav;
          return;
        }
        const next = this.path[0];
        this.reachedTarget = false;
        if (next === this.loc) {
          this.path.shift();
          return;
        }
        if (!next?.isTurf()) {
          this.buzz(ANNOYED);
          this.mode = BotMode.Nav;
          return;
        }
        if (this.bloodiness) {
          const B = world.spawn("/obj/effect/decal/cleanable/blood/tracks", this.loc);
          addBloodDNA(B, bloodOf(this));
          let newdir = dirTo(next.x, next.y, this.x, this.y);
          if (newdir !== this.dir) {
            newdir |= this.dir;
            if (newdir === 3) newdir = 1;
            else if (newdir === 12) newdir = 4;
          }
          B.dir = newdir;
          this.bloodiness--;
        }
        const oldloc = this.loc;
        const moved = this.stepTowards(next);
        this.cell?.use(1);
        if (moved && oldloc !== this.loc) {
          this.blockcount = 0;
          const i = this.path.indexOf(this.loc as Turf);
          if (i >= 0) this.path.splice(i, 1);
          this.mode = this.destination === this.homeDestination ? BotMode.GoHome : BotMode.Deliver;
        } else {
          this.blockcount++;
          this.mode = BotMode.Blocked;
          if (this.blockcount === 3) this.buzz(ANNOYED);
          // Ten tries, then a new path around the blocked turf
          if (this.blockcount > 10) {
            this.buzz(SIGH);
            this.mode = BotMode.WaitForNav;
            this.blockcount = 0;
            this.addTimer(() => this.processBlocked(next), 20);
          }
        }
        return;
      }
      case BotMode.Nav:
        // Calculate a new path
        this.mode = BotMode.WaitForNav;
        queueMicrotask(() => this.processNav());
        return;
    }
  }
  processBlocked(next: Turf) {
    this.calcPath(next);
    if (this.path.length) this.buzz(DELIGHT);
    this.mode = BotMode.Blocked;
  }
  processNav() {
    this.calcPath();
    if (this.path.length) {
      this.blockcount = 0;
      this.mode = BotMode.Blocked;
      this.buzz(DELIGHT);
    } else {
      this.buzz(SIGH);
      this.mode = BotMode.NoRoute;
    }
  }
  /** calc_path(): to the current target, avoiding a turf */
  override calcPath(avoid: Turf | null = null) {
    this.setPath(this.getPathTo(this.target, 250, this.access, avoid));
  }

  /** set_destination(): looks the beacon up */
  setDestination(newDest: string) {
    this.newDestination = newDest;
    this.getNav();
  }
  /** start(): toward the current destination */
  start() {
    if (!this.on) return;
    this.mode = this.destination === this.homeDestination ? BotMode.GoHome : BotMode.Deliver;
    this.updateIcon();
    this.getNav();
  }
  /** start_home() */
  startHome() {
    if (!this.on) return;
    queueMicrotask(() => this.doStartHome());
    this.updateIcon();
  }
  doStartHome() {
    this.setDestination(this.homeDestination);
    this.mode = BotMode.Blocked;
  }

  /** at_target(): unload, or pick up a crate, then go home or idle */
  atTarget() {
    if (!this.reachedTarget) {
      this.radioChannel = "Supply";
      this.audibleMessage(`${e(this.name)} makes a chiming sound!`, undefined, "<span class='italics'>You hear a chime.</span>");
      this.playSound("sound/machines/chime.ogg", 50, false);
      this.reachedTarget = true;
      if (this.pathset) {
        // The AI called it here: it loads whatever is the way it faces, and reports on the AI's channel
        this.loaddir = this.dir;
        if (this.callingAi) {
          this.callingAi.toChat(`<span class='notice'>${e(this.name)} wirelessly plays a chiming sound!</span>`);
          this.callingAi.playSound("sound/machines/chime.ogg", 40, false);
          this.callingAi = null;
          this.radioChannel = "AI Private";
        }
      }
      if (this.load) {
        if (this.reportDelivery) this.botSpeak(`Destination <b>${e(this.destination ?? "")}</b> reached. Unloading ${e(this.load.name)}.`, this.radioChannel);
        this.unload(this.loaddir);
      } else if (this.autoPickup) {
        const step = (this.loc as Turf).getStep(this.loaddir);
        let AM: Movable | null = null;
        // Hacked: the first unanchored thing it finds
        if (this.wires.isCut(WIRE_LOADCHECK)) AM = (step?.contents.find((A) => A instanceof Movable && !A.anchored) as Movable | undefined) ?? null;
        else AM = (step?.contents.find((A) => A.isType("/obj/structure/closet/crate")) as Movable | undefined) ?? null;
        if (AM && world.adjacent(AM, this)) {
          this.loadThing(AM);
          const loaded = this.load as Movable | null;
          if (this.reportDelivery && loaded) this.botSpeak(`Now loading ${e(loaded.name)} at <b>${e(this.getTurf()?.area.name ?? "")}</b>.`, this.radioChannel);
        }
      }
    }
    // Then home, unless already there
    if (this.autoReturn && this.homeDestination && this.destination !== this.homeDestination) {
      this.startHome();
      this.mode = BotMode.Blocked;
    } else this.botReset();
  }

  /** Bump(): with avoidance cut, it knocks people over */
  override bump(obs: Atom): boolean {
    if (this.wires.isCut(WIRE_AVOIDANCE) && obs instanceof Living) {
      if (obs.isType("/mob/living/silicon/robot")) this.visibleMessage(`<span class='danger'>${e(this.name)} bumps into ${e(obs.name)}!</span>`);
      else if (!this.paicard) {
        log(LogCategory.Attack, `${this.name} knocked down ${obs.userkey ?? "npc"}/${obs.name}`);
        this.visibleMessage(`<span class='danger'>${e(this.name)} knocks over ${e(obs.name)}!</span>`);
        obs.paralyze(160);
      }
    }
    return super.bump(obs);
  }

  /** RunOver(): from a human's Crossed() when it drives onto them */
  runOver(H: Human) {
    log(LogCategory.Attack, `${this.name} ran over ${H.userkey ?? "npc"}/${H.name} (DAMTYPE: BRUTE)`);
    H.visibleMessage(`<span class='danger'>${e(this.name)} drives over ${e(H.name)}!</span>`, `<span class='userdanger'>${e(this.name)} drives over you!</span>`);
    this.playSound("sound/effects/splat.ogg", 50, true);
    const damage = rand(5, 15);
    const hit = (mult: number, zone: string) => H.applyDamage(mult * damage, "brute", zone, H.getArmor(zone, "melee"));
    hit(2, "head");
    hit(2, "chest");
    hit(0.5, "l_leg");
    hit(0.5, "r_leg");
    hit(0.5, "l_arm");
    hit(0.5, "r_arm");
    const T = this.getTurf();
    const dna = bloodOf(H);
    if (T) addBloodDNA(T, dna);
    addBloodDNA(this, dna);
    this.bloodiness += 4;
  }

  /** relaymove(): a rider trying to move climbs off */
  relaymove(user: Mob) {
    if (user.incapacitated()) return;
    if (this.load === user) this.unload(0);
  }
  /** A rider moving tries to climb off rather than drive (buckled riders go through drive()) */
  drive(user: Mob) {
    this.relaymove(user);
    return true;
  }

  /** get_nav(): find the delivery beacon for the new destination */
  getNav() {
    if (!this.on || this.wires.isCut(WIRE_BEACON)) return;
    for (const NB of deliveryBeacons()) {
      if (NB.location !== this.newDestination) continue;
      this.destination = this.newDestination;
      this.target = NB.loc as Turf;
      // The beacon's direction is the load and unload direction
      this.loaddir = NB.dir || 0;
      this.updateIcon();
      if (this.destination) this.calcPath();
    }
  }

  override empAct(severity: number) {
    super.empAct(severity);
    (this.cell as Cell & { empAct?(s: number): void } | null)?.empAct?.(severity);
    this.load?.empAct(severity);
  }

  override explode() {
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    world.spawn("/obj/item/stack/rods", Tsec);
    world.spawn("/obj/item/stack/rods", Tsec);
    world.spawn("/obj/item/stack/cable_coil/cut", Tsec);
    if (this.cell) {
      this.cell.forceMove(Tsec);
      this.cell.updateIcon();
      this.cell = null;
    }
    doSparks(3, true, this);
    world.spawn("/obj/effect/decal/cleanable/oil", this.loc);
    super.explode();
  }

  /** resist(): a rider gets off */
  override resist() {
    super.resist();
    if (this.load) this.unload();
  }

  /** UnarmedAttack(): a player-controlled MULE unloads onto the tile it clicks */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (A.isTurf() && this.loc?.isTurf() && world.adjacent(this.loc, A) && this.load) {
      this.unload(dirTo(this.loc.x, this.loc.y, A.x, A.y));
      return;
    }
    return super.unarmedAttack(A, proximity);
  }

  override insertpai(user: Mob, card: Item & { pai?: Mob | null }) {
    const r = super.insertpai(user, card);
    if (r) this.visibleMessage(`${e(this.name)} safeties are locked on.`);
    return r;
  }
}

/** GLOB.deliverybeacontags */
export function deliveryBeaconTags(): string[] {
  return [...new Set(deliveryBeacons().map((b) => b.location))].filter(Boolean);
}

registerType("/mob/living/simple_animal/bot/mulebot", Mulebot);
