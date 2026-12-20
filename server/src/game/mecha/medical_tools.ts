// Mounted medical equipment (medical_tools.dm): the sleeper, the syringe gun and the medical beam.
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import { globalProc } from "../../engine/datum";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { logCombat } from "../../log";
import { Carbon } from "../mobs/human";
import type { Living } from "../mobs/living";
import { traumasOf } from "../medical/traumas";
import { Reagents } from "../reagents/holder";
import { ReagentMethod, type Reagent } from "../reagents/reagent";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Syringe } from "../reagents/reagent_containers/syringes";
import { stepTowards } from "../effects/anomalies";
import type { MedBeam } from "../combat/medbeam";
import { browse, href, onclose, sendByjax } from "../browse";
import { pTheyre, pick } from "../util";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import type { Mecha } from "./mecha";

const T0C = 273.15;
const sleep = (ms: number) => new Promise<void>((r) => globalProc.addTimer(r, ms));
const getDist = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** /obj/item/mecha_parts/mecha_equipment/medical */
export class MechMedical extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical";

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override canAttach(M: Mecha): boolean {
    return super.canAttach(M) && M.isType("/obj/mecha/medical");
  }

  override attach(M: Mecha) {
    super.attach(M);
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  /** process(): true when it has stopped for want of a chassis */
  process(): unknown {
    if (!this.chassis) {
      SSobj.processing.delete(this);
      return 1;
    }
    return undefined;
  }
}

// ---- the sleeper ----

/** /obj/item/mecha_parts/mecha_equipment/medical/sleeper */
export class MechSleeper extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/sleeper";
  override range = MECHA_MELEE;
  patient: Carbon | null = null;
  injectAmount = 10;

  override destroy() {
    for (const AM of [...this.contents] as Movable[]) AM.forceMove(this.getTurf());
    super.destroy();
  }

  override async action(target: Atom): Promise<unknown> {
    if (!this.actionChecks(target)) return undefined;
    if (!(target instanceof Carbon)) return undefined;
    if (!this.patientInsertionCheck(target)) return undefined;
    const c = this.chassis!;
    this.occupantMessage(`<span class='notice'>You start putting ${e(target.name)} into ${e(this.name)}...</span>`);
    c.visibleMessage(`<span class='warning'>${e(c.name)} starts putting ${e(target.name)} into the ${e(this.name)}.</span>`);
    if (await this.doAfterCooldown(target)) {
      if (!this.patientInsertionCheck(target)) return undefined;
      target.forceMove(this);
      this.patient = target;
      SSobj.processing.add(this);
      this.updateEquipInfo();
      this.occupantMessage(`<span class='notice'>${e(target.name)} successfully loaded into ${e(this.name)}. Life support functions engaged.</span>`);
      this.chassis?.visibleMessage(`<span class='warning'>${e(this.chassis.name)} loads ${e(target.name)} into ${e(this.name)}.</span>`);
      this.logMessage(`${target.name} loaded. Life support functions engaged.`);
    }
    return undefined;
  }

  /** patient_insertion_check() */
  patientInsertionCheck(target: Carbon) {
    if (target.buckledTo) {
      this.occupantMessage(`<span class='warning'>${e(target.name)} will not fit into the sleeper because ${pTheyre(target)} buckled to ${e(target.buckledTo.name)}!</span>`);
      return false;
    }
    if (target.buckledMobs.length) {
      this.occupantMessage(`<span class='warning'>${e(target.name)} will not fit into the sleeper because of the creatures attached to it!</span>`);
      return false;
    }
    if (this.patient) {
      this.occupantMessage("<span class='warning'>The sleeper is already occupied!</span>");
      return false;
    }
    return true;
  }

  /** go_out() */
  goOut() {
    const patient = this.patient;
    if (!patient) return;
    patient.forceMove(this.getTurf());
    this.occupantMessage(`${e(patient.name)} ejected. Life support functions disabled.`);
    this.logMessage(`${patient.name} ejected. Life support functions disabled.`);
    SSobj.processing.delete(this);
    this.patient = null;
    this.updateEquipInfo();
  }

  override detach(moveto: Atom | null = null) {
    if (this.patient) {
      this.occupantMessage(`<span class='warning'>Unable to detach ${e(this.name)} - equipment occupied!</span>`);
      return;
    }
    SSobj.processing.delete(this);
    super.detach(moveto);
  }

  override getEquipInfo(): string | null {
    const output = super.getEquipInfo();
    if (output) {
      let temp = "";
      const p = this.patient;
      if (p) temp = `<br />[Occupant: ${e(p.name)} (${p.stat > 1 ? "*DECEASED*" : `Health: ${p.health}%`})]<br /><a ${href(this, { view_stats: 1 })}>View stats</a>|<a ${href(this, { eject: 1 })}>Eject</a>`;
      return `${output} ${temp}`;
    }
    return null;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.eject) this.goOut();
    if (hrefList.view_stats) {
      const occ = this.chassis!.occupant;
      browse(occ, this.getPatientStats(), "msleeper");
      if (occ) onclose(occ, "msleeper", this);
      return undefined;
    }
    if (hrefList.inject) {
      const SG = this.chassis!.contents.find((A) => A instanceof MechSyringeGun) as MechSyringeGun | undefined;
      const R = SG?.reagents.list.find((x) => x.id === Number(hrefList.inject));
      if (R) this.injectReagent(R, SG!);
    }
    return undefined;
  }

  /** get_patient_stats() */
  getPatientStats(): string | null {
    if (!this.patient) return null;
    return `<html>
				<head>
				<title>${e(this.patient.name)} statistics</title>
				<style>
				h3 {margin-bottom:2px;font-size:14px;}
				#lossinfo, #reagents, #injectwith {padding-left:15px;}
				</style>
				</head>
				<body>
				<h3>Health statistics</h3>
				<div id="lossinfo">
				${this.getPatientDam()}
				</div>
				<h3>Reagents in bloodstream</h3>
				<div id="reagents">
				${this.getPatientReagents()}
				</div>
				<div id="injectwith">
				${this.getAvailableReagents() ?? ""}
				</div>
				</body>
				</html>`;
  }

  /** get_patient_dam() */
  getPatientDam(): string {
    const p = this.patient!;
    let t1: string;
    switch (p.stat) {
      case 0:
        t1 = "Conscious";
        break;
      case 1:
        t1 = "Unconscious";
        break;
      case 2:
        t1 = "*dead*";
        break;
      default:
        t1 = "Unknown";
    }
    return `<font color="${p.health > 50 ? "#3d5bc3" : "#c51e1e"}"><b>Health:</b> ${p.stat > 1 ? t1 : `${p.health}% (${t1})`}</font><br />
				<font color="${p.bodytemperature > 50 ? "#3d5bc3" : "#c51e1e"}"><b>Core Temperature:</b> ${p.bodytemperature - T0C}&deg;C (${p.bodytemperature * 1.8 - 459.67}&deg;F)</font><br />
				<font color="${p.getBruteLoss() < 60 ? "#3d5bc3" : "#c51e1e"}"><b>Brute Damage:</b> ${p.getBruteLoss()}%</font><br />
				<font color="${p.getOxyLoss() < 60 ? "#3d5bc3" : "#c51e1e"}"><b>Respiratory Damage:</b> ${p.getOxyLoss()}%</font><br />
				<font color="${p.getToxLoss() < 60 ? "#3d5bc3" : "#c51e1e"}"><b>Toxin Content:</b> ${p.getToxLoss()}%</font><br />
				<font color="${p.getFireLoss() < 60 ? "#3d5bc3" : "#c51e1e"}"><b>Burn Severity:</b> ${p.getFireLoss()}%</font><br />
				<span class='danger'>${p.getCloneLoss() ? "Subject appears to have cellular damage." : ""}</span><br />
				<span class='danger'>${p.getOrganLoss("brain") ? "Significant brain damage detected." : ""}</span><br />
				<span class='danger'>${traumasOf(p).length ? "Brain Traumas detected." : ""}</span><br />
				`;
  }

  /** get_patient_reagents() */
  getPatientReagents(): string {
    let out = "";
    const R = this.patient!.reagents;
    if (R) for (const r of R.list) if (r.volume > 0) out += `${e(r.name)}: ${Math.round(r.volume * 100) / 100}<br />`;
    return out || "None";
  }

  /** get_available_reagents() */
  getAvailableReagents(): string | null {
    let output: string | null = null;
    const SG = this.chassis?.contents.find((A) => A instanceof MechSyringeGun) as MechSyringeGun | undefined;
    if (SG && SG.reagents) {
      for (const R of SG.reagents.list) if (R.volume > 0) output = `${output ?? ""}<a ${href(this, { inject: R.id })}>Inject ${e(R.name)}</a><br />`;
    }
    return output;
  }

  /** inject_reagent() */
  injectReagent(R: Reagent, SG: MechSyringeGun) {
    const c = this.chassis;
    if (!R || !this.patient || !SG || !c || !c.equipment.includes(SG)) return 0;
    const toInject = Math.min(R.volume, this.injectAmount);
    if (toInject && this.patient.reagents.amount(R.type) + toInject <= this.injectAmount * 2) {
      this.occupantMessage(`Injecting ${e(this.patient.name)} with ${toInject} units of ${e(R.name)}.`);
      this.logMessage(`Injecting ${this.patient.name} with ${toInject} units of ${R.name}.`);
      logCombat(c.occupant, this.patient, "injected", `${this.name} (${R.name} - ${toInject} units)`);
      SG.reagents.transferIdTo(this.patient.reagents, R.type, toInject);
      this.updateEquipInfo();
    }
    return undefined;
  }

  override updateEquipInfo() {
    if (super.updateEquipInfo()) {
      if (this.patient) {
        const occ = this.chassis!.occupant;
        sendByjax(occ, "msleeper.browser", "lossinfo", this.getPatientDam());
        sendByjax(occ, "msleeper.browser", "reagents", this.getPatientReagents());
        sendByjax(occ, "msleeper.browser", "injectwith", this.getAvailableReagents());
      }
      return 1;
    }
    return undefined;
  }

  /** container_resist() */
  containerResist(_user: Living) {
    this.goOut();
  }

  override process(): unknown {
    if (super.process()) return undefined;
    const c = this.chassis!;
    if (!c.hasCharge(this.energyDrain)) {
      this.setReadyState(1);
      this.logMessage("Deactivated.");
      this.occupantMessage(`${e(this.name)} deactivated - no power.`);
      return PROCESS_KILL;
    }
    const M = this.patient;
    if (!M) return undefined;
    if (M.health > 0) M.adjustOxyLoss(-1);
    M.adjustStun(-80);
    M.adjustKnockdown(-80);
    M.adjustParalyzed(-80);
    M.adjustImmobilized(-80);
    M.adjustUnconscious(-80);
    if (M.reagents.amount("/datum/reagent/medicine/epinephrine") < 5) M.reagents.add("/datum/reagent/medicine/epinephrine", 5);
    c.usePower(this.energyDrain);
    this.updateEquipInfo();
    return undefined;
  }
}

// ---- the syringe gun ----

/** /obj/item/mecha_parts/mecha_equipment/medical/syringe_gun */
export class MechSyringeGun extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/syringe_gun";
  override range = MECHA_MELEE | MECHA_RANGED;
  syringes: Syringe[] = [];
  knownReagents = new Map<string, string>();
  processedReagents: string[] = [];
  maxSyringes = 10;
  /** max reagent volume */
  maxVolume = 75;
  /** [num] reagent units per cycle */
  synthSpeed = 5;
  /** 0 - fire syringe, 1 - analyze reagents. */
  mode = 0;
  reagents!: Reagents;

  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.maxVolume, this, ReagentFlag.NoReact);
    this.syringes = [];
    this.knownReagents = new Map([
      ["/datum/reagent/medicine/epinephrine", "Epinephrine"],
      ["/datum/reagent/medicine/charcoal", "Charcoal"],
    ]);
    this.processedReagents = [];
  }

  override detach(moveto: Atom | null = null) {
    SSobj.processing.delete(this);
    super.detach(moveto);
  }

  override getEquipInfo(): string | null {
    const output = super.getEquipInfo();
    if (output) return `${output} [<a ${href(this, { toggle_mode: 1 })}>${this.mode ? "Analyze" : "Launch"}</a>]<br />[Syringes: ${this.syringes.length}/${this.maxSyringes} | Reagents: ${this.reagents.total}/${this.reagents.maxVolume}]<br /><a ${href(this, { show_reagents: 1 })}>Reagents list</a>`;
    return null;
  }

  override action(target: Atom): unknown {
    if (!this.actionChecks(target)) return undefined;
    if (target.isType("/obj/item/reagent_containers/syringe")) return this.loadSyringe(target as Syringe);
    // Loads syringes from boxes
    if (target.isType("/obj/item/storage")) {
      for (const S of [...target.contents]) if (S.isType("/obj/item/reagent_containers/syringe")) this.loadSyringe(S as Syringe);
      return undefined;
    }
    if (this.mode) return this.analyzeReagents(target);
    if (!this.syringes.length) {
      this.occupantMessage("<span class=\"alert\">No syringes loaded.</span>");
      return undefined;
    }
    if (this.reagents.total <= 0) {
      this.occupantMessage("<span class=\"alert\">No available reagents to load syringe with.</span>");
      return undefined;
    }
    const c = this.chassis!;
    const trg = target.getTurf()!;
    const mechsyringe = this.syringes[0];
    mechsyringe.forceMove(c.getTurf());
    this.reagents.transferTo(mechsyringe.reagents, Math.min(mechsyringe.volume, this.reagents.total), 1, true, false, null, true, false, c.occupant);
    this.syringes.splice(0, 1);
    mechsyringe.icon = "icons/obj/chemical";
    mechsyringe.iconState = "syringeproj";
    c.playSound("sound/items/syringeproj.ogg", 50, true);
    this.logMessage(`Launched ${mechsyringe.name} from ${this.name}, targeting ${target.name}.`);
    void flySyringe(mechsyringe, trg, c.occupant);
    return 1;
  }

  override topic(usr: Mob, hrefList: Record<string, string>): void | Promise<void> {
    super.topic(usr, hrefList);
    if (hrefList.toggle_mode) {
      this.mode = this.mode ? 0 : 1;
      this.updateEquipInfo();
      return undefined;
    }
    if (hrefList.select_reagents) {
      this.processedReagents.length = 0;
      let m = 0;
      let message = "";
      const known = [...this.knownReagents.keys()];
      for (let i = 1; i <= known.length; i++) {
        if (m >= this.synthSpeed) break;
        const reagent = hrefList[`reagent_${i}`];
        if (reagent && this.knownReagents.has(reagent)) {
          // the message is set, not added to: only the last one is named
          message = `${m ? ", " : ""}${this.knownReagents.get(reagent)}`;
          this.processedReagents.push(reagent);
          m++;
        }
      }
      if (this.processedReagents.length) {
        message += " added to production";
        SSobj.processing.add(this);
        this.occupantMessage(message);
        this.occupantMessage("Reagent processing started.");
        this.logMessage("Reagent processing started.");
      }
      return undefined;
    }
    if (hrefList.show_reagents) browse(this.chassis!.occupant, this.getReagentsPage(), "msyringegun");
    if (hrefList.purge_reagent) {
      // href_list holds the reagent's name, and del_reagent() wants its type
      const reagent = hrefList.purge_reagent;
      if (reagent) this.reagents.delReagent(reagent);
      return undefined;
    }
    if (hrefList.purge_all) {
      this.reagents.clear();
      return undefined;
    }
    return undefined;
  }

  /** get_reagents_page() */
  getReagentsPage(): string {
    return `<html>
						<head>
						<title>Reagent Synthesizer</title>
						<style>
						h3 {margin-bottom:2px;font-size:14px;}
						#reagents, #reagents_form {}
						form {width: 90%; margin:10px auto; border:1px dotted #999; padding:6px;}
						#submit {margin-top:5px;}
						</style>
						</head>
						<body>
						<h3>Current reagents:</h3>
						<div id="reagents">
						${this.getCurrentReagents()}
						</div>
						<h3>Reagents production:</h3>
						<div id="reagents_form">
						${this.getReagentsForm()}
						</div>
						</body>
						</html>
						`;
  }

  /** get_reagents_form() */
  getReagentsForm(): string {
    const rList = this.getReagentsList();
    let inputs = "";
    if (rList) {
      inputs += `<input type="hidden" name="src" value="${this.id}">`;
      inputs += "<input type=\"hidden\" name=\"select_reagents\" value=\"1\">";
      inputs += "<input id=\"submit\" type=\"submit\" value=\"Apply settings\">";
    }
    return `<form action="byond://" method="get">
						${rList || "No known reagents"}
						${inputs}
						</form>
						${rList ? `<span style="font-size:80%;">Only the first ${this.synthSpeed} selected reagent${this.synthSpeed === 1 ? "" : "s"} will be added to production</span>` : ""}
						`;
  }

  /** get_reagents_list() */
  getReagentsList(): string {
    let output = "";
    let i = 0;
    for (const [reagentId, reagentName] of this.knownReagents) {
      i++;
      output += `<input type="checkbox" value="${e(reagentId)}" name="reagent_${i}" ${this.processedReagents.includes(reagentId) ? "checked=\"1\"" : ""}> ${e(reagentName)}<br />`;
    }
    return output;
  }

  /** get_current_reagents() */
  getCurrentReagents(): string {
    let output = "";
    for (const R of this.reagents.list) {
      if (R.volume > 0) output += `${e(R.name)}: ${Math.round(R.volume * 1000) / 1000} - <a ${href(this, { purge_reagent: R.name })}>Purge Reagent</a><br />`;
    }
    if (output) output += `Total: ${Math.round(this.reagents.total * 1000) / 1000}/${this.reagents.maxVolume} - <a ${href(this, { purge_all: 1 })}>Purge All</a>`;
    return output || "None";
  }

  /** load_syringe() */
  loadSyringe(S: Syringe): number {
    if (this.syringes.length < this.maxSyringes) {
      if (getDist(this, S) >= 2) {
        this.occupantMessage("The syringe is too far away.");
        return 0;
      }
      // Basic level check for structures in the way (Like grilles and windows)
      for (const D of S.loc?.contents ?? []) {
        if (D.isType("/obj/structure") && !D.canPass(S, this.loc as Turf, null)) {
          this.occupantMessage("Unable to load syringe.");
          return 0;
        }
      }
      // Checks for doors
      for (const D of S.loc?.contents ?? []) {
        if (D.isType("/obj/machinery/door") && !D.canPass(S, this.loc as Turf, null)) {
          this.occupantMessage("Unable to load syringe.");
          return 0;
        }
      }
      S.reagents.transferTo(this.reagents, S.reagents.total, 1, true, false, null, true, false, this.chassis?.occupant ?? null);
      S.forceMove(this);
      this.syringes.push(S);
      this.occupantMessage("Syringe loaded.");
      this.updateEquipInfo();
      return 1;
    }
    this.occupantMessage(`${e(this.name)}'s syringe chamber is full.`);
    return 0;
  }

  /** analyze_reagents() */
  analyzeReagents(A: Atom): number {
    if (getDist(this, A) >= 4) {
      this.occupantMessage("The object is too far away.");
      return 0;
    }
    const R = (A as Atom & { reagents?: Reagents | null }).reagents;
    if (!R || A.isType("/mob")) {
      this.occupantMessage(`<span class="alert">No reagent info gained from ${e(A.name)}.</span>`);
      return 0;
    }
    this.occupantMessage("Analyzing reagents...");
    for (const r of R.list) {
      if (r.canSynth && this.addKnownReagent(r.type, r.name)) {
        this.occupantMessage(`Reagent analyzed, identified as ${e(r.name)} and added to database.`);
        sendByjax(this.chassis!.occupant, "msyringegun.browser", "reagents_form", this.getReagentsForm());
      }
    }
    this.occupantMessage("Analyzis complete.");
    return 1;
  }

  /** add_known_reagent() */
  addKnownReagent(rId: string, rName: string) {
    if (!this.knownReagents.has(rId)) {
      this.knownReagents.set(rId, rName);
      return 1;
    }
    return 0;
  }

  override updateEquipInfo() {
    if (super.updateEquipInfo()) {
      sendByjax(this.chassis!.occupant, "msyringegun.browser", "reagents", this.getCurrentReagents());
      sendByjax(this.chassis!.occupant, "msyringegun.browser", "reagents_form", this.getReagentsForm());
      return 1;
    }
    return undefined;
  }

  /** on_reagent_change() */
  onReagentChange() {
    this.updateEquipInfo();
  }

  override process(): unknown {
    if (super.process()) return undefined;
    const c = this.chassis!;
    if (!this.processedReagents.length || this.reagents.total >= this.reagents.maxVolume || !c.hasCharge(this.energyDrain)) {
      this.occupantMessage("<span class=\"alert\">Reagent processing stopped.</a>");
      this.logMessage("Reagent processing stopped.");
      return PROCESS_KILL;
    }
    const amount = this.synthSpeed / this.processedReagents.length;
    for (const reagent of this.processedReagents) {
      this.reagents.add(reagent, amount);
      c.usePower(this.energyDrain);
    }
    return undefined;
  }
}

/** The launched syringe's flight: spawn(0), so it flies on whatever happens to the gun */
async function flySyringe(mechsyringe: Syringe, trg: Turf, originaloccupant: Mob | null) {
  const resetIcon = () => {
    mechsyringe.iconState = initial<string>(mechsyringe.type, "iconState") ?? mechsyringe.iconState;
    mechsyringe.icon = initial<string>(mechsyringe.type, "icon") ?? mechsyringe.icon;
  };
  for (let i = 0; i < 6; i++) {
    if (mechsyringe.destroyed) break;
    if (stepTowards(mechsyringe, trg)) {
      const mobs = (mechsyringe.loc?.contents ?? []).filter((M): M is Carbon => M instanceof Carbon);
      const M = mobs.length ? pick(mobs) : null;
      if (M) {
        let R = "";
        mechsyringe.visibleMessage(`<span class="attack"> ${e(M.name)} was hit by the syringe!</span>`);
        if (M.canInject(null, true)) {
          if (mechsyringe.reagents) for (const A of mechsyringe.reagents.list) R += `${A.name} (${A.volume}`;
          resetIcon();
          mechsyringe.reagents.reaction(M, ReagentMethod.Inject);
          mechsyringe.reagents.transferTo(M.reagents, mechsyringe.reagents.total, 1, true, false, null, true, false, originaloccupant);
          M.takeBodypartDamage(2);
          logCombat(originaloccupant, M, "shot", "syringegun");
        }
        void R;
        break;
      } else if (mechsyringe.loc === trg) {
        resetIcon();
        mechsyringe.updateIcon();
        break;
      }
    } else {
      resetIcon();
      mechsyringe.updateIcon();
      break;
    }
    await sleep(100);
  }
}

// ---- the medical beam ----

/** /obj/item/mecha_parts/mecha_equipment/medical/mechmedbeam */
export class MechMedbeam extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/mechmedbeam";
  override range = MECHA_MELEE | MECHA_RANGED;
  medigun!: MedBeam;

  override initialize() {
    super.initialize();
    this.medigun = world.spawn<MedBeam>("/obj/item/gun/medbeam/mech", this);
  }

  override destroy() {
    this.medigun.qdel();
    super.destroy();
  }

  override process(): unknown {
    if (super.process()) return undefined;
    this.medigun.process();
    return undefined;
  }

  /** action(): process_fire(target, loc) */
  override action(target: Atom): unknown {
    this.medigun.fireAt(target);
    return undefined;
  }

  override detach(moveto: Atom | null = null) {
    SSobj.processing.delete(this);
    this.medigun.loseTarget();
    super.detach(moveto);
  }
}

void Stat;

registerType("/obj/item/mecha_parts/mecha_equipment/medical", MechMedical);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/sleeper", MechSleeper);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/syringe_gun", MechSyringeGun);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/mechmedbeam", MechMedbeam);
