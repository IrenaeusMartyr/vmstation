// Medical exosuit equipment (mecha/equipment/tools/medical_tools.dm), for the Odysseus:
//  - the mounted sleeper: load a patient, keep them stable (oxygen, epinephrine, no stuns) and inject them from the
//    syringe gun's reserves through the patient window
//  - the syringe gun: synthesises known reagents into its reserve, loads syringes (from boxes too), fires them, and in
//    analyse mode learns new reagents from containers it's pointed at
//  - the medical beam: the handheld medbeam, mounted
import { escapeHtml } from "../../engine/atom";
import { ReagentFlag } from "../reagents/reagent_flags";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { dirTo } from "@vmstation/shared";
import { Carbon } from "../mobs/human";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { MechEquipment, MECHA_MELEE, MECHA_RANGED } from "./equipment_base";
import { Mecha } from "./mecha";
import { MedBeam } from "../combat/medbeam";
import { pick } from "../util";

const e = escapeHtml;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
const T0C = 273.15;
const reagentName = (p: string) => String(resolvedVars(p).name ?? p.split("/").pop());

/** Medical equipment only fits medical mechs */
export class MechMedical extends MechEquipment {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical";
  override canAttach(m: Mecha) {
    return super.canAttach(m) && m.isType("/obj/mecha/medical");
  }
}

export class MechSleeper extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/sleeper";
  patient: Carbon | null = null;
  injectAmount = 10;
  override initialize() {
    super.initialize();
    this.salvageable = false;
  }
  insertionCheck(t: Carbon) {
    if (t.buckledTo) return this.occupantMessage(`<span class='warning'>${e(t.name)} will not fit into the sleeper because they're buckled to ${e(t.buckledTo.name)}!</span>`), false;
    if (t.buckledMobs.length) return this.occupantMessage(`<span class='warning'>${e(t.name)} will not fit into the sleeper because of the creatures attached to it!</span>`), false;
    if (this.patient) return this.occupantMessage("<span class='warning'>The sleeper is already occupied!</span>"), false;
    return true;
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target) || !(target instanceof Carbon) || !this.insertionCheck(target)) return false;
    this.occupantMessage(`<span class='notice'>You start putting ${e(target.name)} into ${e(this.name)}...</span>`);
    c.visibleMessage(`<span class='warning'>${e(c.name)} starts putting ${e(target.name)} into \\the ${e(this.name)}.</span>`);
    if (!(await this.doAfterCooldown(target)) || !this.insertionCheck(target)) return false;
    target.forceMove(this);
    this.patient = target;
    SSobj.processing.add(this);
    this.occupantMessage(`<span class='notice'>${e(target.name)} successfully loaded into ${e(this.name)}. Life support functions engaged.</span>`);
    c.visibleMessage(`<span class='warning'>${e(c.name)} loads ${e(target.name)} into ${e(this.name)}.</span>`);
    c.refreshStats();
    return false;
  }
  /** go_out() */
  ejectPatient() {
    const p = this.patient;
    if (!p) return;
    p.forceMove(this.getTurf());
    this.occupantMessage(`${e(p.name)} ejected. Life support functions disabled.`);
    SSobj.processing.delete(this);
    this.patient = null;
    this.chassis?.refreshStats();
  }
  /** The patient can't wriggle out (Exit returns 0), but resisting ejects them */
  containerResist() {
    this.ejectPatient();
  }
  relaymove() {
    return 500;
  }
  override detach(to?: Atom | null) {
    if (this.patient) return this.occupantMessage(`<span class='warning'>Unable to detach ${e(this.name)} - equipment occupied!</span>`);
    SSobj.processing.delete(this);
    super.detach(to);
  }
  override equipInfo() {
    const base = super.equipInfo();
    const p = this.patient;
    if (!p) return base;
    const l = (act: string, t: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ eq: this.id }))}'>${t}</a>`;
    return `${base} <br>[Occupant: ${e(p.name)} (${p.stat === Stat.Dead ? "*DECEASED*" : `Health: ${Math.round(p.health)}%`})]<br>${l("sleeper_stats", "View stats")}|${l("sleeper_eject", "Eject")}`;
  }
  syringeGun() {
    return (this.chassis?.equipment.find((x) => x instanceof MechSyringeGun) as MechSyringeGun | undefined) ?? null;
  }
  patientHtml() {
    const p = this.patient;
    if (!p) return "";
    const stat = ["Conscious", "Unconscious", "*dead*"][p.stat] ?? "Unknown";
    const col = (ok: boolean) => (ok ? "#3d5bc3" : "#c51e1e");
    let s = "<h3>Health statistics</h3><div style='padding-left:15px'>";
    s += `<font color="${col(p.health > 50)}"><b>Health:</b> ${p.stat === Stat.Dead ? stat : `${Math.round(p.health)}% (${stat})`}</font><br>`;
    s += `<font color="${col(p.bodytemperature > 50)}"><b>Core Temperature:</b> ${Math.round(p.bodytemperature - T0C)}&deg;C (${Math.round(p.bodytemperature * 1.8 - 459.67)}&deg;F)</font><br>`;
    s += `<font color="${col(p.getBruteLoss() < 60)}"><b>Brute Damage:</b> ${Math.round(p.getBruteLoss())}%</font><br>`;
    s += `<font color="${col(p.oxyLoss < 60)}"><b>Respiratory Damage:</b> ${Math.round(p.oxyLoss)}%</font><br>`;
    s += `<font color="${col(p.toxLoss < 60)}"><b>Toxin Content:</b> ${Math.round(p.toxLoss)}%</font><br>`;
    s += `<font color="${col(p.getFireLoss() < 60)}"><b>Burn Severity:</b> ${Math.round(p.getFireLoss())}%</font><br>`;
    if (p.cloneLoss) s += "<span class='danger'>Subject appears to have cellular damage.</span><br>";
    s += "</div><h3>Reagents in bloodstream</h3><div style='padding-left:15px'>";
    const r = (p as Carbon & { reagents?: Reagents }).reagents;
    const list = r?.list.filter((x) => x.volume > 0) ?? [];
    s += list.length ? list.map((x) => `${e(reagentName(x.type))}: ${Math.round(x.volume * 100) / 100}<br>`).join("") : "None";
    s += "</div><div style='padding-left:15px'>";
    for (const x of this.syringeGun()?.reagents.list ?? []) if (x.volume > 0) s += `<a href='#' data-act='inject' data-p='${e(JSON.stringify({ eq: this.id, r: x.type }))}'>Inject ${e(reagentName(x.type))}</a><br>`;
    s += "</div>";
    return s;
  }
  showPatient(user: Mob) {
    user.client?.openWindow({ id: `msleeper:${this.id}`, kind: "browse", title: `${this.patient?.name ?? "patient"} statistics`, width: 360, height: 420, data: { html: this.patientHtml() } });
  }
  /** inject_reagent() */
  inject(path: string) {
    const sg = this.syringeGun();
    const p = this.patient;
    if (!sg || !p || !this.chassis?.equipment.includes(sg)) return;
    const have = sg.reagents.amount(path);
    const n = Math.min(have, this.injectAmount);
    const pr = (p as Carbon & { reagents?: Reagents }).reagents;
    if (!n || !pr || pr.amount(path) + n > this.injectAmount * 2) return;
    this.occupantMessage(`Injecting ${e(p.name)} with ${n} units of ${e(reagentName(path))}.`);
    log(LogCategory.Attack, `${this.chassis.occupant?.ckey} injected ${p.ckey ?? p.name} with ${n}u of ${path} from ${this.name}`);
    sg.reagents.remove(path, n);
    pr.add(path, n);
    this.chassis.refreshStats();
  }
  process() {
    const c = this.chassis;
    if (!c) return "PROCESS_KILL";
    if (!c.hasCharge(this.energyDrain)) {
      this.setReady(true);
      this.occupantMessage(`${e(this.name)} deactivated - no power.`);
      return "PROCESS_KILL";
    }
    const m = this.patient;
    if (!m) return undefined;
    if (m.health > 0) m.adjustOxyLoss(-1);
    m.stunnedUntil = Math.max(0, m.stunnedUntil - 8000);
    m.knockdownUntil = Math.max(0, (m.knockdownUntil ?? 0) - 8000);
    m.paralyzedUntil = Math.max(0, m.paralyzedUntil - 8000);
    m.unconsciousUntil = Math.max(0, (m.unconsciousUntil ?? 0) - 8000);
    const r = (m as Carbon & { reagents?: Reagents }).reagents;
    if (r && r.amount("/datum/reagent/medicine/epinephrine") < 5) r.add("/datum/reagent/medicine/epinephrine", 5);
    c.usePower(this.energyDrain);
    return undefined;
  }
  override destroy() {
    for (const a of [...this.contents]) (a as Movable).forceMove(this.getTurf());
    SSobj.processing.delete(this);
    super.destroy();
  }
}

export class MechSyringeGun extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/syringe_gun";
  syringes: Item[] = [];
  knownReagents: Record<string, string> = { "/datum/reagent/medicine/epinephrine": "Epinephrine", "/datum/reagent/medicine/charcoal": "Charcoal" };
  processedReagents: string[] = [];
  maxSyringes = 10;
  maxVolume = 75;
  synthSpeed = 5;
  /** 0 fire syringe, 1 analyse reagents */
  mode = 0;
  reagents = new Reagents(75, this);
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.maxVolume, this, ReagentFlag.NoReact);
    this.range = MECHA_MELEE | MECHA_RANGED;
  }
  override equipInfo() {
    const l = (act: string, t: string) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ eq: this.id }))}'>${t}</a>`;
    return `${super.equipInfo()} [${l("sg_mode", this.mode ? "Analyze" : "Launch")}]<br>[Syringes: ${this.syringes.length}/${this.maxSyringes} | Reagents: ${Math.round(this.reagents.total)}/${this.maxVolume}]<br>${l("sg_reagents", "Reagents list")}`;
  }
  override async action(target: Atom) {
    const c = this.chassis;
    if (!c || !this.actionChecks(target)) return false;
    if (target.isType("/obj/item/reagent_containers/syringe")) return this.loadSyringe(target as Item);
    if (target.isType("/obj/item/storage")) {
      for (const s of [...target.contents]) if (s.isType("/obj/item/reagent_containers/syringe")) this.loadSyringe(s as Item);
      return false;
    }
    if (this.mode) return this.analyze(target);
    if (!this.syringes.length) return this.occupantMessage("<span class='alert'>No syringes loaded.</span>"), false;
    if (this.reagents.total <= 0) return this.occupantMessage("<span class='alert'>No available reagents to load syringe with.</span>"), false;
    const trg = target.getTurf();
    if (!trg) return false;
    const syr = this.syringes.shift()! as Item & { reagents: Reagents; volume?: number };
    syr.forceMove(c.getTurf());
    this.reagents.transferTo(syr.reagents, Math.min(syr.volume ?? 15, this.reagents.total));
    syr.icon = "icons/obj/chemical";
    syr.iconState = "syringeproj";
    c.playSound("sound/items/syringeproj.ogg", 50, true);
    const shooter = c.occupant;
    void (async () => {
      for (let i = 0; i < 6 && !syr.destroyed; i++) {
        const next: Turf | null = syr.getTurf()?.getStep(dirTo(syr.x, syr.y, trg.x, trg.y)) ?? null;
        if (!next || next.density) break;
        syr.forceMove(next);
        const hit: Carbon | undefined = pick(next.contents.filter((m: Atom): m is Carbon => m instanceof Carbon));
        if (hit) {
          syr.visibleMessage(`<span class='attack'> ${e(hit.name)} was hit by the syringe!</span>`);
          syr.reagents.reaction(hit, ReagentMethod.Inject);
          const into = (hit as Carbon & { reagents?: Reagents }).reagents;
          if (into) syr.reagents.transferTo(into, syr.reagents.total);
          hit.adjustBruteLoss(2);
          log(LogCategory.Attack, `${shooter?.ckey} shot ${hit.ckey ?? hit.name} with a mech syringe gun`);
          break;
        }
        if (next === trg) break;
        await sleep(1);
      }
      if (!syr.destroyed) {
        const v = resolvedVars(syr.type);
        syr.icon = String(v.icon ?? "icons/obj/syringe").replace(/\.dmi$/, "");
        syr.iconState = String(v.iconState ?? "0");
        syr.changed();
      }
    })();
    return true;
  }
  /** load_syringe() */
  loadSyringe(s: Item) {
    if (this.syringes.length >= this.maxSyringes) return this.occupantMessage(`${e(this.name)}'s syringe chamber is full.`), false;
    const c = this.chassis!;
    if (Math.max(Math.abs(c.x - s.x), Math.abs(c.y - s.y)) >= 2) return this.occupantMessage("The syringe is too far away."), false;
    (s as Item & { reagents?: Reagents }).reagents?.transferTo(this.reagents, 1000);
    s.forceMove(this);
    this.syringes.push(s);
    this.occupantMessage("Syringe loaded.");
    c.refreshStats();
    return false;
  }
  /** analyze_reagents() */
  analyze(a: Atom) {
    const c = this.chassis!;
    if (Math.max(Math.abs(c.x - a.x), Math.abs(c.y - a.y)) >= 4) return this.occupantMessage("The object is too far away."), false;
    const r = (a as Atom & { reagents?: Reagents }).reagents;
    if (!r || (a as Mob).isMob?.()) return this.occupantMessage(`<span class='alert'>No reagent info gained from ${e(a.name)}.</span>`), false;
    this.occupantMessage("Analyzing reagents...");
    for (const x of r.list) {
      if (resolvedVars(x.type).canSynth === false || resolvedVars(x.type).canSynth === 0) continue;
      if (!this.knownReagents[x.type]) {
        this.knownReagents[x.type] = reagentName(x.type);
        this.occupantMessage(`Reagent analyzed, identified as ${e(reagentName(x.type))} and added to database.`);
      }
    }
    this.occupantMessage("Analyzis complete.");
    return true;
  }
  reagentsHtml() {
    let s = "<h3>Current reagents:</h3><div>";
    const l = this.reagents.list.filter((x) => x.volume > 0);
    s += l.length ? l.map((x) => `${e(reagentName(x.type))}: ${Math.round(x.volume * 1000) / 1000} - <a href='#' data-act='purge' data-p='${e(JSON.stringify({ eq: this.id, r: x.type }))}'>Purge Reagent</a><br>`).join("") + `Total: ${Math.round(this.reagents.total * 1000) / 1000}/${this.maxVolume} - <a href='#' data-act='purge_all' data-p='${e(JSON.stringify({ eq: this.id }))}'>Purge All</a>` : "None";
    s += "</div><h3>Reagents production:</h3><div>";
    for (const [path, name] of Object.entries(this.knownReagents)) s += `<a href='#' data-act='toggle_synth' data-p='${e(JSON.stringify({ eq: this.id, r: path }))}'>[${this.processedReagents.includes(path) ? "x" : " "}]</a> ${e(name)}<br>`;
    s += `<span style='font-size:80%'>Only the first ${this.synthSpeed} selected reagents will be added to production</span></div>`;
    return s;
  }
  showReagents(user: Mob) {
    user.client?.openWindow({ id: `msyringegun:${this.id}`, kind: "browse", title: "Reagent Synthesizer", width: 360, height: 420, data: { html: this.reagentsHtml() } });
  }
  toggleSynth(path: string) {
    if (!this.knownReagents[path]) return;
    if (this.processedReagents.includes(path)) this.processedReagents = this.processedReagents.filter((x) => x !== path);
    else if (this.processedReagents.length < this.synthSpeed) this.processedReagents.push(path);
    if (this.processedReagents.length) {
      SSobj.processing.add(this);
      this.occupantMessage(`${this.processedReagents.map((p) => e(this.knownReagents[p])).join(", ")} added to production`);
      this.occupantMessage("Reagent processing started.");
    }
  }
  process() {
    const c = this.chassis;
    if (!c) return "PROCESS_KILL";
    if (!this.processedReagents.length || this.reagents.total >= this.maxVolume || !c.hasCharge(this.energyDrain)) {
      this.occupantMessage("<span class='alert'>Reagent processing stopped.</span>");
      return "PROCESS_KILL";
    }
    const amount = this.synthSpeed / this.processedReagents.length;
    for (const r of this.processedReagents) {
      this.reagents.add(r, amount, null, 300, true);
      c.usePower(this.energyDrain);
    }
    return undefined;
  }
  override detach(to?: Atom | null) {
    SSobj.processing.delete(this);
    super.detach(to);
  }
}

export class MechMedbeam extends MechMedical {
  override type = "/obj/item/mecha_parts/mecha_equipment/medical/mechmedbeam";
  medigun: MedBeam | null = null;
  override initialize() {
    super.initialize();
    this.medigun = world.spawn<MedBeam>("/obj/item/gun/medbeam/mech", this);
    this.range = MECHA_MELEE | MECHA_RANGED;
  }
  override attach(m: Mecha) {
    super.attach(m);
    SSobj.processing.add(this);
  }
  process() {
    if (!this.chassis) return "PROCESS_KILL";
    this.medigun?.process();
    return undefined;
  }
  override async action(target: Atom) {
    if (!this.actionChecks(target)) return false;
    this.medigun?.fireAt(target);
    return false;
  }
  override detach(to?: Atom | null) {
    SSobj.processing.delete(this);
    this.medigun?.loseTarget();
    super.detach(to);
  }
  override destroy() {
    this.medigun?.qdel();
    super.destroy();
  }
}

world.events.on("mechStatsAction", (m: Mecha, action: string, params: Record<string, unknown>) => {
  const eq = m.equipment.find((x) => x.id === Number(params.eq));
  const u = m.occupant;
  if (!u) return;
  if (eq instanceof MechSleeper) {
    if (action === "sleeper_eject") eq.ejectPatient();
    else if (action === "sleeper_stats") eq.showPatient(u);
  } else if (eq instanceof MechSyringeGun) {
    if (action === "sg_mode") eq.mode = eq.mode ? 0 : 1;
    else if (action === "sg_reagents") eq.showReagents(u);
  }
});
// The patient and synthesiser windows
registerUI("msleeper", (p, action, params) => {
  const m = p.mob?.loc;
  if (!(m instanceof Mecha) || m.occupant !== p.mob) return;
  const eq = m.equipment.find((x) => x.id === Number(params.eq));
  if (eq instanceof MechSleeper && action === "inject" && p.mob) {
    eq.inject(String(params.r));
    eq.showPatient(p.mob);
  }
});
registerUI("msyringegun", (p, action, params) => {
  const m = p.mob?.loc;
  if (!(m instanceof Mecha) || m.occupant !== p.mob) return;
  const eq = m.equipment.find((x) => x.id === Number(params.eq));
  if (!(eq instanceof MechSyringeGun)) return;
  if (action === "purge") eq.reagents.remove(String(params.r), 1000);
  else if (action === "purge_all") eq.reagents.clear();
  else if (action === "toggle_synth") eq.toggleSynth(String(params.r));
  if (p.mob) eq.showReagents(p.mob);
  m.refreshStats();
});
void Living;

registerType("/obj/item/mecha_parts/mecha_equipment/medical", MechMedical);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/sleeper", MechSleeper);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/syringe_gun", MechSyringeGun);
registerType("/obj/item/mecha_parts/mecha_equipment/medical/mechmedbeam", MechMedbeam);
