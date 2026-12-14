// The cryo cell, ported from modules/atmospherics/machinery/components/unary_devices/cryo.dm. It is a unary atmos
// device: a freezer pumps cold oxygen-bearing gas into it through its pipe, and the cell shares that gas's
// temperature with the occupant (minus what their clothes keep out). Below 0C the occupant sleeps, and the loaded
// beaker is dripped and vapoured into them every few cycles, which is what lets cryoxadone and clonexadone work.
// It turns off without oxygen in its gas, and ejects the patient (and says so on the medical channel) once they are
// fully healed.
import { Fullscreen } from "../../engine/fullscreen";
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { BROKEN } from "../machinery/machinery";
import { partRating } from "../machinery/construction";
import { UnaryComponent, PIPING_ONE_PER_TURF, PIPING_DEFAULT_LAYER_ONLY } from "../atmos/atmosmachinery";
import { T0C, TCMB, TCRYO } from "../atmos/gas";
import { Living, HEALTH_THRESHOLD_DEAD } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { checkNapViolations } from "../economy";
import { openUI, type UIHost } from "../ui";
import type { EncryptionKey, Radio } from "../radio";
import { RADIO_CHANNEL_MEDICAL } from "../communications";
import { log, LogCategory } from "../../log";
import { getColdProtection } from "../atmos/breathing";
import { reagentName } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";

const CRYOMOBS = "icons/obj/cryo_mobs";

/** /obj/machinery/atmospherics/components/unary/cryo_cell */
export class CryoCell extends UnaryComponent implements UIHost {
  /** get_remote_view_fullscreens() */
  override getRemoteViewFullscreens(user: Mob) {
    user.overlayFullscreen("remote_view", Fullscreen.Impaired, 1);
  }
  override type = "/obj/machinery/atmospherics/components/unary/cryo_cell";
  /** update_remote_sight(): we don't see the pipe network while inside cryo */
  override updateRemoteSight(_user: Mob): boolean {
    return false;
  }
  override density = true;
  override maxIntegrity = 350;
  override pipeFlags = PIPING_ONE_PER_TURF | PIPING_DEFAULT_LAYER_ONLY;
  override occupantTypecache = ["/mob/living/carbon", "/mob/living/simple_animal"];
  autoeject = true;
  volume = 100;
  efficiency = 1;
  sleepFactor = 0.00125;
  unconsciousFactor = 0.001;
  heatCapacity = 20000;
  conductionCoefficient = 0.3;
  beaker: (Item & { reagents: import("../reagents/holder").Reagents }) | null = null;
  reagentTransfer = 0;
  radio: Radio | null = null;
  runningAnim = false;
  escapeInProgress = false;
  messageCooldown = 0;
  breakoutTime = 300;
  fairMarketPrice = 10;
  uiKind = "tgui_page";
  uiSize: [number, number] = [400, 550];
  private cryoOverlays: Overlay[] = [];
  private occupantOverlay: Overlay | null = null;

  override initialize() {
    super.initialize();
    this.armor = { melee: 0, bullet: 0, laser: 0, energy: 100, bomb: 0, bio: 100, rad: 100, fire: 30, acid: 30 };
    this.initializeDirections = this.dir;
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    this.radio.keyslot = world.spawn<EncryptionKey>("/obj/item/encryptionkey/headset_med", null);
    this.radio.subspaceTransmission = true;
    this.radio.canhearRange = 0;
    this.radio.recalculateChannels();
    this.refreshParts();
  }
  override exited(AM: Movable, newLoc: Atom | null) {
    const oldOccupant = this.occupant;
    super.exited(AM, newLoc);
    if (AM === this.occupant) this.occupant = null;
    if (AM === this.beaker) this.beaker = null;
    if (AM === oldOccupant) this.updateIcon();
  }
  override onConstruction() {
    super.onConstruction(null, this.dir);
  }
  /** RefreshParts(): better matter bins make it work faster and colder */
  refreshParts() {
    const C = partRating(this, "/obj/item/stock_parts/matter_bin");
    const init = (v: string, d: number) => Number(initial(this.type, v) ?? d);
    this.efficiency = init("efficiency", 1) * C;
    this.sleepFactor = init("sleepFactor", 0.00125) * C;
    this.unconsciousFactor = init("unconsciousFactor", 0.001) * C;
    this.heatCapacity = init("heatCapacity", 20000) / C;
    this.conductionCoefficient = init("conductionCoefficient", 0.3) * C;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead")) l.push(`<span class='notice'>The status display reads: Efficiency at <b>${this.efficiency * 100}%</b>.</span>`);
    if (this.occupant) l.push(this.on ? `Someone's inside ${e(this.name)}!` : `You can barely make out a form floating in ${e(this.name)}.`);
    else l.push(`${e(this.name)} seems empty.`);
    return l;
  }
  override destroy() {
    this.radio?.qdel();
    this.radio = null;
    this.beaker?.qdel();
    this.beaker = null;
    super.destroy();
  }
  override exAct(severity: number) {
    this.beaker?.exAct(severity);
    super.exAct(severity);
  }
  onDeconstruction() {
    if (this.beaker) {
      this.beaker.forceMove(this.getTurf());
      this.beaker = null;
    }
  }

  // ---- icon ----
  override updateIconState() {
    this.cryoOverlays = [];
    if (this.panelOpen) this.cryoOverlays.push({ icon: this.icon, state: "pod-panel" });
    if (this.stateOpen) {
      this.iconState = "pod-open";
      return;
    }
    const cover = (state: string) => this.cryoOverlays.push({ icon: this.icon, state });
    const O = this.patient;
    if (O) {
      let ov: Overlay;
      if (O.isType("/mob/living/carbon/monkey")) ov = { icon: CRYOMOBS, state: "monkey" };
      else if (O.isType("/mob/living/carbon/alien/humanoid")) {
        if (O.isType("/mob/living/carbon/alien/humanoid/royal")) ov = { icon: CRYOMOBS, state: "alienq" };
        else if (O.isType("/mob/living/carbon/alien/humanoid/hunter")) ov = { icon: CRYOMOBS, state: "alienh" };
        else if (O.isType("/mob/living/carbon/alien/humanoid/sentinel")) ov = { icon: CRYOMOBS, state: "aliens" };
        else ov = { icon: CRYOMOBS, state: "aliend" };
      } else if (O instanceof Human || O.isType("/mob/living/carbon/alien/larva") || (O.isType("/mob/living/simple_animal") && !O.isType("/mob/living/simple_animal/hostile/megafauna"))) {
        ov = { icon: O.icon, state: O.iconState };
      } else ov = { icon: CRYOMOBS, state: "generic" };
      ov.dir = 2;
      ov.py = 22;
      this.occupantOverlay = ov;
      if (this.on && !this.runningAnim && this.isOperational()) {
        this.iconState = "pod-on";
        this.runningAnim = true;
        this.runAnim(true, ov);
      } else {
        this.iconState = "pod-off";
        this.cryoOverlays.push(ov);
        cover("cover-off");
      }
    } else if (this.on && this.isOperational()) {
      this.iconState = "pod-on";
      cover("cover-on");
    } else {
      this.iconState = "pod-off";
      cover("cover-off");
    }
  }
  override buildOverlays() {
    return [...super.buildOverlays(), ...this.cryoOverlays];
  }
  /** run_anim(): the patient bobs up and down in the fluid */
  runAnim(animUp: boolean, ov: Overlay) {
    if (!this.on || !this.occupant || !this.isOperational()) {
      this.runningAnim = false;
      return;
    }
    if (ov.py !== 23) animUp = ov.py === 22;
    ov.py = (ov.py ?? 22) + (animUp ? 1 : -1);
    this.cryoOverlays = [ov, { icon: this.icon, state: "cover-on" }];
    this.changed();
    this.addTimer(() => this.runAnim(animUp, ov), 7);
  }

  // ---- open and close (machinery.dm open_machine/close_machine) ----
  /**
   * open_machine(): only the mobs are dropped here, but ..() passes on only the arguments given, so the parent's
   * drop defaults to TRUE and the rest of the contents (beaker and radio included) fall out too
   */
  override openMachine(drop?: boolean) {
    if (!this.stateOpen && !this.panelOpen) this.on = false;
    // only drop mobs
    for (const M of [...this.contents]) {
      if (!(M instanceof Mob)) continue;
      M.forceMove(this.getTurf());
      if (M instanceof Living) M.updateMobility();
    }
    this.occupant = null;
    this.flick("pod-open-anim");
    super.openMachine(drop ?? true);
  }
  override closeMachine(user: Movable | null = null): Movable | null {
    if ((!user || user instanceof Carbon) && this.stateOpen && !this.panelOpen) {
      this.flick("pod-close-anim");
      super.closeMachine(user);
    }
    return this.occupant;
  }
  /** The occupant, which can only be living */
  private get patient(): Living | null {
    return this.occupant as Living | null;
  }

  // ---- processing ----
  override process(seconds: number) {
    super.process(seconds);
    if (!this.on) return undefined;
    if (!this.isOperational()) {
      this.on = false;
      this.updateIcon();
      return undefined;
    }
    const O = this.patient;
    if (!O) return undefined;
    // Anarcho-capitalist economy: the patient pays or gets thrown out
    if (!checkNapViolations(this, this.fairMarketPrice, "MED", () => this.openMachine())) return undefined;
    if (O.stat === Stat.Dead) return undefined;
    if (O.health >= O.maxHealth) {
      this.on = false;
      this.updateIcon();
      this.playSound("sound/machines/cryo_warning.ogg", this.volume, false);
      let msg = "Patient fully restored.";
      if (this.autoeject) {
        msg += " Auto ejecting patient now.";
        this.openMachine();
      }
      this.radio?.talkInto(this, msg, RADIO_CHANNEL_MEDICAL);
      return undefined;
    }
    const air1 = this.airs[0];
    if (air1 && Object.keys(air1.gases).length) {
      // Below freezing the patient sleeps; more cryo magic
      if (O.bodytemperature < T0C) {
        O.sleeping(O.bodytemperature * this.sleepFactor * 2000);
        O.unconscious(O.bodytemperature * this.unconsciousFactor * 2000);
      }
      if (this.beaker) {
        if (this.reagentTransfer === 0) {
          const into = (O as Living & { reagents?: import("../reagents/holder").Reagents }).reagents;
          if (into) this.beaker.reagents.transferTo(into, 1, this.efficiency * 0.25);
          this.beaker.reagents.reaction(O, ReagentMethod.Vapor);
          // The original takes away all but 2/efficiency moles of oxygen here
          air1.gases.o2 = (air1.gases.o2 ?? 0) - Math.max(0, (air1.gases.o2 ?? 0) - 2 / this.efficiency);
          air1.garbageCollect();
        }
        if (++this.reagentTransfer >= 10 * this.efficiency) this.reagentTransfer = 0;
      }
    }
    return 1;
  }
  override processAtmos() {
    if (!this.on) return undefined;
    const air1 = this.airs[0];
    if (!this.nodes[0] || !air1 || !Object.keys(air1.gases).length || (air1.gases.o2 ?? 0) < 5) {
      this.on = false;
      this.updateIcon();
      return undefined;
    }
    const O = this.patient;
    if (O) {
      const coldProtection = O instanceof Human ? getColdProtection(O, air1.temperature) : 0;
      const temperatureDelta = air1.temperature - O.bodytemperature;
      if (Math.abs(temperatureDelta) > 1) {
        const airHc = air1.heatCapacity();
        const heat = ((1 - coldProtection) * 0.1 + this.conductionCoefficient) * temperatureDelta * ((airHc * this.heatCapacity) / (airHc + this.heatCapacity));
        air1.temperature = Math.max(air1.temperature - heat / airHc, TCMB);
        O.bodytemperature = Math.max(O.bodytemperature + heat / this.heatCapacity, TCMB);
      }
      air1.gases.o2 = Math.max(0, (air1.gases.o2 ?? 0) - 0.5 / this.efficiency);
      air1.garbageCollect();
    }
    return undefined;
  }
  override powerChange() {
    super.powerChange();
    this.updateIcon();
  }

  // ---- the occupant ----
  relaymove(user: Mob) {
    if (this.messageCooldown <= world.time) {
      this.messageCooldown = world.time + 50;
      user.toChat(`<span class='warning'>${e(this.name)}'s door won't budge!</span>`);
    }
    return undefined;
  }
  /** container_resist(): kick the release for half a minute */
  async containerResist(user: Living) {
    user.changeNextMove(20);
    user.visibleMessage(`<span class='notice'>You see ${e(user.name)} kicking against the glass of ${e(this.name)}!</span>`, `<span class='notice'>You struggle inside ${e(this.name)}, kicking the release with your foot... (this will take about 30 seconds.)</span>`, `<span class='italics'>You hear a thump from ${e(this.name)}.</span>`);
    if (await user.doAfter(this.breakoutTime, this, { ignoreMove: true })) {
      if (user.stat !== Stat.Conscious || user.loc !== this) return;
      user.visibleMessage(`<span class='warning'>${e(user.name)} successfully broke out of ${e(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${e(this.name)}!</span>`);
      this.openMachine();
    }
  }
  /** MouseDrop_T(): put someone in; the helpless go straight in, anyone else gets shoved for a couple of seconds */
  async mouseDrop(target: Atom, user: Mob) {
    if (user.incapacitated() || !user.adjacent(this) || !user.adjacent(target) || !target.isType("/mob/living/carbon") || !(user instanceof Living)) return false;
    const L = target as Living;
    if (L.incapacitated()) this.closeMachine(L);
    else {
      user.visibleMessage(`<b>${e(user.name)}</b> starts shoving ${e(L.name)} inside ${e(this.name)}.`, `<span class='notice'>You start shoving ${e(L.name)} inside ${e(this.name)}.</span>`);
      if (await user.doAfter(25, L)) this.closeMachine(L);
    }
    return true;
  }

  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.isType("/obj/item/reagent_containers/glass")) {
      if (this.beaker) return void user.toChat(`<span class='warning'>A beaker is already loaded into ${e(this.name)}!</span>`), true;
      if (!user.transferItemTo(I, this)) return true;
      this.beaker = I as CryoCell["beaker"];
      user.visibleMessage(`${e(user.name)} places ${e(I.name)} in ${e(this.name)}.`, `<span class='notice'>You place ${e(I.name)} in ${e(this.name)}.</span>`);
      const list = this.beaker!.reagents.list.map((r) => `${r.type} (${r.volume})`).join(", ");
      log(LogCategory.Game, `${user.userkey} added an ${I.name} to cryo containing ${list}`);
      return true;
    }
    if (I.isTool("screwdriver") && (this.on || this.occupant || this.stateOpen)) {
      user.toChat(`<span class='warning'>You can't access the maintenance panel while the pod is ${this.on ? "active" : this.occupant ? "full" : "open"}!</span>`);
      return true;
    }
    return super.attackBy(I, user, params);
  }
  /** default_pry_open(): a crowbar opens an unpowered, closed pod */
  override crowbarAct(user: Mob, I: Item) {
    if (!this.stateOpen && (this.stat & BROKEN || !this.isOperational())) {
      I.playSound("sound/items/crowbar.ogg", 50, true);
      user.visibleMessage(`<span class='notice'>${e(user.name)} pries open ${e(this.name)}.</span>`, `<span class='notice'>You pry open ${e(this.name)}.</span>`);
      this.openMachine();
      return true;
    }
    return false;
  }
  override canCrawlThrough() {
    return false;
  }
  override canSeePipes() {
    return false;
  }
  /** return_temperature(): the cell's gas, when there's enough of it */
  returnTemperature() {
    const G = this.airs[0];
    if (G && G.totalMoles() > 10) return G.temperature;
    return this.getTurf()?.temperature ?? 293.15;
  }

  // ---- the window (notcontained_state: not from inside) ----
  uiCanUse(user: Mob) {
    if (user.loc === this) return false;
    if (user.isType("/mob/living/silicon")) return true;
    return user.adjacent(this) && !user.incapacitated();
  }
  override attackHand(user: Mob) {
    if (user === this.occupant) return false;
    openUI(user, this);
    return true;
  }
  uiData() {
    const row = (label: string, value: string) => `<div class='line'><div class='statusLabel'>${label}:</div><div class='statusValue'>${value}</div></div>`;
    const btn = (act: string, label: string, on = false) => `<a href='#' class='${on ? "linkOn" : ""}' data-act='${act}'>${label}</a>`;
    const rows: string[] = [];
    const O = this.patient;
    if (O) {
      const stat = O.stat === Stat.Conscious ? ["Conscious", "good"] : O.stat === Stat.SoftCrit ? ["Conscious", "average"] : O.stat === Stat.Unconscious ? ["Unconscious", "average"] : ["Dead", "bad"];
      rows.push(row("Occupant", e(O.name)), row("State", `<span class='${stat[1]}'>${stat[0]}</span>`));
      rows.push(row("Health", `${Math.round(O.health)} / ${O.maxHealth} (min ${HEALTH_THRESHOLD_DEAD})`));
      rows.push(row("Damage", `Brute ${Math.round(O.getBruteLoss())}, Resp. ${Math.round(O.oxyLoss)}, Toxin ${Math.round(O.toxLoss)}, Burn ${Math.round(O.getFireLoss())}`));
      const tclass = O.bodytemperature < TCRYO ? "good" : O.bodytemperature < T0C ? "average" : "bad";
      rows.push(row("Temperature", `<span class='${tclass}'>${Math.round(O.bodytemperature)} K</span>`));
    } else rows.push(row("Occupant", "No Occupant"));
    rows.push(row("Cell", `${btn("power", this.on ? "On" : "Off", !!this.on)} ${btn("door", this.stateOpen ? "Closed" : "Open")} ${btn("autoeject", this.autoeject ? "Auto" : "Manual", this.autoeject)}`));
    rows.push(row("Temperature", `${Math.round(this.airs[0]?.temperature ?? 0)} K`));
    const contents = this.beaker?.reagents.list.map((r) => `${Math.round(r.volume * 100) / 100} units of ${e(reagentName(r.type))}`).join("<br>") ?? "";
    rows.push(row("Beaker", this.beaker ? `${btn("ejectbeaker", "Eject")}<br>${contents || "Beaker Empty"}` : "No Beaker"));
    return { html: `<div class='statusDisplay'>${rows.join("")}<div class='clearBoth'></div></div>` };
  }
  uiAct(user: Mob, action: string) {
    let changed = false;
    switch (action) {
      case "power":
        if (this.on) this.on = false;
        else if (!this.stateOpen) this.on = true;
        changed = true;
        break;
      case "door":
        if (this.stateOpen) this.closeMachine();
        else this.openMachine();
        changed = true;
        break;
      case "autoeject":
        this.autoeject = !this.autoeject;
        changed = true;
        break;
      case "ejectbeaker":
        if (this.beaker) {
          const B = this.beaker;
          B.forceMove(this.getTurf());
          if (user.adjacent(this) && !user.isType("/mob/living/silicon")) user.putInHands(B);
          this.beaker = null;
          changed = true;
        }
        break;
    }
    this.updateIcon();
    return changed;
  }
}

registerType("/obj/machinery/atmospherics/components/unary/cryo_cell", CryoCell);
