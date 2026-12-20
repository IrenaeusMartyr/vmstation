// The DNA scanner access console, DNA injectors, chromosomes and the genetics data disk. Ported from
// game/machinery/computer/dna_console.dm, game/objects/items/dna_injector.dm, game/objects/items/chromosome.dm and
// the data disk in game/machinery/cloning.dm.
//
// The console works on whoever is in the DNA scanner beside it. The genetic sequencer shows the subject's genes as
// discovered, undiscovered or extra; fixing the missing letters of a sequence switches its mutation on. Active
// mutations can be stored, combined into new ones, exported to a disk and printed as activators or mutators.
// The unique identifier screen irradiates single hex digits of the subject's appearance, and the buffers carry
// whole identities between people.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { CARDINALS } from "@vmstation/shared";
import { Computer } from "../machinery/computer";
import { DnaScanner } from "../medical/medical";
import { Carbon, Human } from "../mobs/human";
import type { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { prompts } from "../input";
import { messageAdminsHtml } from "../announce";
import { log, LogCategory } from "../../log";
import { displayTimeText, pick, prob, rand, sanitize } from "../util";
import {
  type Mutation, makeMutation, getInitializedMutation, getSequence, getMutationTypeFromAlias, getMixedMutation,
  getMutationStabilizer, discoveredMutations, mutationTypeExists,
  MUT_NORMAL, MUT_EXTRA, MUT_OTHER, POSITIVE, NEGATIVE, MINOR_NEGATIVE, RACEMUT, DNA_SEQUENCE_LENGTH, CHROMOSOME_NONE, CHROMOSOME_USED,
} from "./mutation";
import { getDNA, hasDNA, domutcheck, updateappearance, mergeText, DNA_BLOCK_SIZE, DNA_MUTATION_BLOCKS, UI_CHANGED, UE_CHANGED } from "./dna";

const INJECTOR_TIMEOUT = 10000;
const NUMBER_OF_BUFFERS = 3;
const SCRAMBLE_TIMEOUT = 60000;
// Twenty minutes
const JOKER_TIMEOUT = 1200000;
const JOKER_UPGRADE = 3000;
const RADIATION_STRENGTH_MAX = 15;
// Larger has more range
const RADIATION_STRENGTH_MULTIPLIER = 1;
const RADIATION_DURATION_MAX = 30;
// Larger is less accurate
const RADIATION_ACCURACY_MULTIPLIER = 3;
// How much radiation a test subject receives
const RADIATION_IRRADIATION_MULTIPLIER = 1;
const RAD_MOB_SAFE = 500;
const SCANNER_ACTION_UI = 2;
const SCANNER_ACTION_UE = 3;
const SCANNER_ACTION_MIXED = 4;

/** A buffer slot: a saved identity */
export interface BufferSlot {
  label?: string;
  UI?: string;
  UE?: string;
  name?: string;
  blood_type?: string;
}

/** WRAP(): wraps a number into [min, max) */
const wrap = (val: number, min: number, max: number) => {
  const d = max - min;
  return ((((val - min) % d) + d) % d) + min;
};
/** gaussian(): a normally distributed number */
function gaussian(mean: number, stddev: number) {
  let R1 = 0, R2 = 0, working = 0;
  do {
    R1 = Math.random() * 2 - 1;
    R2 = Math.random() * 2 - 1;
    working = R1 * R1 + R2 * R2;
  } while (working >= 1 || working === 0);
  working = Math.sqrt((-2 * Math.log(working)) / working);
  return mean + stddev * R1 * working;
}
/** GET_GENE_STRING(): a gene's current sequence in someone's index */
const getGeneString = (mutation: string, C: Carbon) => getDNA(C).mutationIndex.get(mutation) ?? "";

/** /obj/machinery/computer/scan_consolenew */
export class DnaConsole extends Computer implements UIHost {
  override type = "/obj/machinery/computer/scan_consolenew";
  maxStorage = 6;
  combine: string | null = null;
  radduration = 2;
  radstrength = 1;
  maxChromosomes = 6;
  buffer: (BufferSlot | null)[] = new Array(NUMBER_OF_BUFFERS).fill(null);
  storedMutations: Mutation[] = [];
  storedChromosomes: Chromosome[] = [];
  injectorready = 0;
  jokerready = 0;
  scrambleready = 0;
  currentScreen = "mainmenu";
  /** The gene being inspected on the sequencer */
  currentMutation: string | null = null;
  /** The storage slot being inspected */
  currentStorage = 0;
  connected: DnaScanner | null = null;
  diskette: DataDisk | null = null;
  delayedAction: { action: number; buffer: number } | null = null;
  lastChange = "";
  uiKind = "browse";
  uiSize: [number, number] = [800, 630];
  uiTitle() {
    return "DNA Modifier Console";
  }

  override initialize() {
    super.initialize();
    this.findScanner();
    this.injectorready = world.time + INJECTOR_TIMEOUT;
    this.scrambleready = world.time + SCRAMBLE_TIMEOUT;
    this.jokerready = world.time + JOKER_TIMEOUT;
  }
  findScanner() {
    const T = this.getTurf();
    if (!T) return;
    for (const dir of CARDINALS) {
      const S = T.getStep(dir)?.contents.find((c) => c instanceof DnaScanner) as DnaScanner | undefined;
      if (S) {
        this.connected = S;
        return;
      }
    }
  }

  override attackBy(I: Item, user: Mob) {
    if (I instanceof DataDisk) {
      if (!this.diskette) {
        if (!user.transferItemTo(I, this)) return true;
        this.diskette = I;
        user.toChat(`<span class='notice'>You insert ${e(I.name)}.</span>`);
        updateUIs(this);
      }
      return true;
    }
    if (I instanceof Chromosome) {
      if (this.storedChromosomes.length < this.maxChromosomes) {
        user.unequip(I, true);
        I.forceMove(this);
        this.storedChromosomes.push(I);
        user.toChat(`<span class='notice'>You insert ${e(I.name)}</span>`);
      } else user.toChat("<span class='warning'>You cannot store any more chromosomes!</span>");
      return true;
    }
    if (I instanceof Activator) {
      if (I.used) {
        user.toChat(`<span class='notice'>Recycled ${e(I.name)}.</span>`);
        if (I.research) {
          const CM = world.spawn<Chromosome>(generateChromosome(), this.getTurf());
          user.toChat(`<span class='notice'>Recycled ${e(I.name)}.</span>`);
          if (this.storedChromosomes.length < this.maxChromosomes && prob(60)) {
            CM.forceMove(this);
            this.storedChromosomes.push(CM);
            user.toChat(`<span class='notice'>${e(CM.name[0].toUpperCase() + CM.name.slice(1))} added to storage.</span>`);
          }
        }
        I.qdel();
      }
      return true;
    }
    return super.attackBy(I, user);
  }

  override attackHand(user: Mob) {
    if (!this.isOperational()) return false;
    if (!this.connected || this.connected.destroyed) this.findScanner();
    openUI(user, this);
    return true;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.jokerready < world.time) out.push("<span class='notice'>JOKER algorithm available.</span>");
    else out.push(`<span class='notice'>JOKER algorithm available in about ${Math.floor(0.00166666667 * (this.jokerready - world.time))} minutes.</span>`);
    return out;
  }

  // ---- the window ----

  /** ui_interact(): the browse page, as the original builds it */
  uiData(_user: Mob) {
    const L = (task: string, label: string, params: Record<string, unknown> = {}, cls = "") =>
      `<a${cls ? ` class='${cls}'` : ""} href='#' data-act='${task}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    const C = this.connected && !this.connected.destroyed ? this.connected : null;
    let viable: Carbon | null = null;
    let occupantStatus = "<div class='line'><div class='statusLabel'>Subject Status:</div><div class='statusValue'>";
    let scannerStatus = "";
    let html = "";
    if (C && C.isOperational()) {
      const O = C.occupant as Living | null;
      if (O) {
        // occupant is viable for dna modification
        if ((O instanceof Carbon && hasDNA(O) && !O.hasTrait(Trait.RadImmune) && !O.hasTrait(Trait.BadDna)) || C.scanLevel === 3) {
          viable = O as Carbon;
          occupantStatus += `${e(O.name)} => `;
          if (O.stat === Stat.Conscious) occupantStatus += "<span class='good'>Conscious</span>";
          else if (O.stat === Stat.Unconscious) occupantStatus += "<span class='average'>Unconscious</span>";
          else occupantStatus += "<span class='bad'>DEAD</span>";
          occupantStatus += "</div></div>";
          occupantStatus += `<div class='line'><div class='statusLabel'>Health:</div><div class='progressBar'><div style='width: ${O.health}%;' class='progressFill good'></div></div><div class='statusValue'>${O.health} %</div></div>`;
          const rad = O.radiation / (RAD_MOB_SAFE / 100);
          occupantStatus += `<div class='line'><div class='statusLabel'>Radiation Level:</div><div class='progressBar'><div style='width: ${rad}%;' class='progressFill bad'></div></div><div class='statusValue'>${rad} %</div></div>`;
          const ue = hasDNA(O as Carbon) ? getDNA(O as Carbon).uniqueEnzymes : "";
          occupantStatus += `<div class='line'><div class='statusLabel'>Unique Enzymes :</div><div class='statusValue'><span class='highlight'>${ue}</span></div></div>`;
          occupantStatus += `<div class='line'><div class='statusLabel'>Last Operation:</div><div class='statusValue'>${this.lastChange ? this.lastChange : "----"}</div></div>`;
        } else {
          viable = null;
          occupantStatus += "<span class='bad'>Invalid DNA structure</span></div></div>";
        }
      } else occupantStatus += "<span class='bad'>No subject detected</span></div></div>";
      if (C.stateOpen) scannerStatus = "Open";
      else {
        scannerStatus = "Closed";
        if (C.locked) scannerStatus += "<span class='bad'>(Locked)</span>";
        else scannerStatus += "<span class='good'>(Unlocked)</span>";
      }
    } else {
      occupantStatus += "<span class='bad'>----</span></div></div>";
      scannerStatus += "<span class='bad'>Error: No scanner detected</span>";
    }

    let status = "<div class='statusDisplay'>";
    status += `<div class='line'><div class='statusLabel'>Scanner:</div><div class='statusValue'>${scannerStatus}</div></div>`;
    status += occupantStatus;
    status += "<div class='line'><h3>Radiation Emitter Status</h3></div>";
    let stddev = this.radstrength * RADIATION_STRENGTH_MULTIPLIER;
    status += `<div class='line'><div class='statusLabel'>Output Level:</div><div class='statusValue'>${this.radstrength}</div></div>`;
    status += `<div class='line'><div class='statusLabel'>&nbsp;&nbsp;&gt; Mutation:</div><div class='statusValue'>(-${stddev} to +${stddev} = 68 %) (-${2 * stddev} to +${2 * stddev} = 95 %)</div></div>`;
    // a scanner that isn't working still counts here
    const conn = this.connected;
    if (conn) stddev = RADIATION_ACCURACY_MULTIPLIER / (this.radduration + conn.precisionCoeff ** 2);
    else stddev = RADIATION_ACCURACY_MULTIPLIER / this.radduration;
    // hardcoded values from a z-table for a normal distribution
    let chanceToHit: string;
    if (stddev >= 0 && stddev <= 0.25) chanceToHit = ">95 %";
    else if (stddev >= 0.25 && stddev <= 0.5) chanceToHit = "68-95 %";
    else if (stddev >= 0.5 && stddev <= 0.75) chanceToHit = "55-68 %";
    else chanceToHit = "<38 %";
    status += `<div class='line'><div class='statusLabel'>Pulse Duration:</div><div class='statusValue'>${this.radduration}</div></div>`;
    status += `<div class='line'><div class='statusLabel'>&nbsp;&nbsp;&gt; Accuracy:</div><div class='statusValue'>${e(chanceToHit)}</div></div>`;
    // Close statusDisplay div
    status += "<br></div>";

    let buttons = L("scan", "Scan");
    if (conn) {
      buttons += L("toggleopen", `${conn.stateOpen ? "Close" : "Open"} Scanner`);
      if (conn.stateOpen) buttons += `<span class='linkOff'>${conn.locked ? "Unlock" : "Lock"} Scanner</span>`;
      else buttons += L("togglelock", `${conn.locked ? "Unlock" : "Lock"} Scanner`);
    } else buttons += "<span class='linkOff'>Open Scanner</span> <span class='linkOff'>Lock Scanner</span>";
    buttons += viable && this.scrambleready < world.time ? L("scramble", "Scramble DNA") : "<span class='linkOff'>Scramble DNA</span>";
    buttons += this.diskette ? L("screen", "Disk", { text: "disk" }) : "<span class='linkOff'>Disk</span>";
    buttons += this.currentScreen === "mutations" ? "<span class='linkOff'>Mutations</span>" : L("screen", "Mutations", { text: "mutations" });
    buttons += this.currentScreen === "mainmenu" || !this.currentScreen ? "<span class='linkOff'>Genetic Sequencer</span>" : L("screen", "Genetic Sequencer", { text: "mainmenu" });
    buttons += this.currentScreen === "ui" ? "<span class='linkOff'>Unique Identifiers</span>" : L("screen", "Unique Identifiers", { text: "ui" });

    switch (this.currentScreen) {
      case "working":
        html += status;
        html += "<h1>System Busy</h1>";
        html += `Working ... Please wait (${displayTimeText(this.radduration * 1000)})`;
        break;
      case "ui": {
        html += status;
        html += buttons;
        html += "<h1>Unique Identifiers</h1>";
        html += `${L("setstrength", "--", { num: this.radstrength - 1 })} ${L("setstrength", "Output Level")} ${L("setstrength", "++", { num: this.radstrength + 1 })}`;
        html += `<br>${L("setduration", "--", { num: this.radduration - 1 })} ${L("setduration", "Pulse Duration")} ${L("setduration", "++", { num: this.radduration + 1 })}`;
        html += "<h3>Irradiate Subject</h3>";
        html += "<div class='line'><div class='statusLabel'>Unique Identifier:</div><div class='statusValue'><div class='clearBoth'>";
        const maxLineLen = 7 * DNA_BLOCK_SIZE;
        if (viable) {
          html += "<div class='dnaBlockNumber'>1</div>";
          const ui = getDNA(viable).uniIdentity;
          const len = ui.length;
          for (let i = 1; i <= len; i++) {
            html += L("pulseui", ui[i - 1], { num: i }, "dnaBlock");
            if (i % maxLineLen === 0) html += "</div><div class='clearBoth'>";
            if (i % DNA_BLOCK_SIZE === 0 && i < len) html += `<div class='dnaBlockNumber'>${i / DNA_BLOCK_SIZE + 1}</div>`;
          }
        } else html += "---------";
        html += "</div></div><br><h1>Buffer Menu</h1>";
        for (let i = 1; i <= this.buffer.length; i++) {
          html += `<br>Slot ${i}: `;
          const slot = this.buffer[i - 1];
          if (!slot || !Object.keys(slot).length || !slot.name || !((slot.UI && slot.UE) || (slot as Record<string, unknown>).SE)) {
            html += "<br>\tNo Data";
            html += viable ? `<br>${L("setbuffer", "Save to Buffer", { num: i })}` : "<br><span class='linkOff'>Save to Buffer</span>";
            html += "<span class='linkOff'>Clear Buffer</span>";
            html += this.diskette ? L("loaddisk", "Load from Disk", { num: i }) : "<span class='linkOff'>Load from Disk</span>";
            html += "<span class='linkOff'>Save to Disk</span>";
          } else {
            const { UI: ui, UE: ue, name, label, blood_type: bloodType } = slot;
            html += `<br>\t${L("setbufferlabel", "Label", { num: i })}: ${e(label ? label : name)}`;
            html += `<br>\tSubject: ${e(name)}`;
            if (ue && name && bloodType) {
              html += `<br>\tBlood Type: ${e(bloodType)}`;
              html += `<br>\tUE: ${ue} `;
              html += viable ? L("transferbuffer", "Occupant", { num: i, text: "ue" }) : "<span class='linkOff'>Occupant</span>";
              html += L("setdelayed", "Occupant:Delayed", { num: i, delayaction: SCANNER_ACTION_UE });
              html += this.injectorready < world.time ? L("injector", "Injector", { num: i, text: "ue" }) : "<span class='linkOff'>Injector</span>";
            } else {
              html += "<br>\tBlood Type: No Data";
              html += "<br>\tUE: No Data";
            }
            if (ui) {
              html += `<br>\tUI: ${ui} `;
              html += viable ? L("transferbuffer", "Occupant", { num: i, text: "ui" }) : "<span class='linkOff'>Occupant</span>";
              html += L("setdelayed", "Occupant:Delayed", { num: i, delayaction: SCANNER_ACTION_UI });
              html += this.injectorready < world.time ? L("injector", "Injector", { num: i, text: "ui" }) : "<span class='linkOff'>Injector</span>";
            } else html += "<br>\tUI: No Data";
            if (ue && name && bloodType && ui) {
              html += `<br>\tUI+UE: ${ui}/${ue} `;
              html += viable ? L("transferbuffer", "Occupant", { num: i, text: "mixed" }) : "<span class='linkOff'>Occupant</span>";
              html += L("setdelayed", "Occupant:Delayed", { num: i, delayaction: SCANNER_ACTION_MIXED });
              html += this.injectorready < world.time ? L("injector", "UI+UE Injector", { num: i, text: "mixed" }) : "<span class='linkOff'>UI+UE Injector</span>";
            }
            html += viable ? `<br>${L("setbuffer", "Save to Buffer", { num: i })}` : "<br><span class='linkOff'>Save to Buffer</span>";
            html += L("clearbuffer", "Clear Buffer", { num: i });
            html += this.diskette ? L("loaddisk", "Load from Disk", { num: i }) : "<span class='linkOff'>Load from Disk</span>";
            html += this.diskette && !this.diskette.readOnly ? L("savedisk", "Save to Disk", { num: i }) : "<span class='linkOff'>Save to Disk</span>";
          }
        }
        break;
      }
      case "disk":
        html += status;
        html += buttons;
        if (this.diskette) {
          html += `<h3>${e(this.diskette.name)}</h3><br>`;
          html += `${L("ejectdisk", "Eject Disk")}<br>`;
          if (this.diskette.mutations.length) {
            html += "<table>";
            this.diskette.mutations.forEach((A, i) => {
              html += `<tr><td><span class='linkOff'>${e(A.name)}</span></td>`;
              html += `<td>${L("deletediskmut", "Delete", { num: i + 1 })}</td>`;
              if (this.storedMutations.length < this.maxStorage) html += `<td>${L("importdiskmut", "Import", { num: i + 1 })}</td>`;
              else html += "<td><td><span class='linkOff'>Import</span></td>";
              html += "</tr>";
            });
            html += "</table>";
          }
        } else html += "<br>Load diskette to start ----------";
        break;
      case "info":
        if (this.storedMutations.length) {
          if (this.storedMutations.length >= this.currentStorage) {
            const HM = this.storedMutations[this.currentStorage - 1];
            if (HM) html += this.displaySequence(HM.type, this.currentStorage) ?? "";
          }
        } else this.currentScreen = "mainmenu";
        break;
      case "mutations":
        html += status;
        html += buttons;
        html += "<h3>Mutation Storage:<br></h3>";
        html += "<table>";
        for (const HM of this.storedMutations) {
          const i = this.storedMutations.indexOf(HM) + 1;
          html += `<tr><td>${L("inspectstorage", e(HM.name), { num: i })}</td>`;
          if (this.diskette) html += `<td>${L("exportdiskmut", "Export", { path: HM.type })}</td>`;
          else html += "<td><td><span class='linkOff'>Export</span></td>";
          html += `<td>${L("deletemut", "Delete", { num: i })}</td>`;
          if (this.combine === HM.type) html += "<td><span class='linkOff'>Combine</span></td></tr>";
          else html += `<td>${L("combine", "Combine", { num: i })}</td></tr>`;
        }
        html += "</table><br>";
        html += "<h3>Chromosome Storage:<br></h3>";
        html += "<table>";
        this.storedChromosomes.forEach((CM, i) => (html += `<td>${L("ejectchromosome", e(CM.name), { num: i + 1 })}</td><br>`));
        html += "</table>";
        break;
      default:
        html += status;
        html += buttons;
        html += "<div class='line'><div class='statusLabel'>Genetic Sequence:</div><br>";
        if (viable) {
          for (const A of this.getMutationList()) html += this.displayInactiveSequence(A) ?? "";
          html += "<br>";
          if (this.currentMutation && this.getMutationList(false, viable).includes(this.currentMutation)) html += this.displaySequence(this.currentMutation) ?? "";
          html += "</div><br>";
        } else html += "----------";
    }
    return { html: `<div class='scannernew'>${html}</div>` };
  }

  /** display_inactive_sequence(): a gene's icon on the sequencer */
  displayInactiveSequence(mutation: string) {
    let cls = "unselected";
    const viable = this.getViableOccupant();
    if (!viable) return null;
    // We do this because we dont want people using sysexp or similair tools to just read the mutations.
    let location = [...getDNA(viable).mutationIndex.keys()].indexOf(mutation) + 1;
    if (!location) {
      const mutations = this.getMutationList(true);
      if (mutations.includes(mutation)) location = mutations.indexOf(mutation) + 1;
    }
    if (mutation === this.currentMutation) cls = "selected";
    const link = `<a class='clean' href='#' data-act='inspect' data-p='${e(JSON.stringify({ num: location }))}'>`;
    if (location > DNA_MUTATION_BLOCKS) return `${link}<img class='${cls}' src='/assets/genetics/dna_extra.png' width = '65'  alt='Extra Mutation'></a>`;
    if (discoveredMutations.has(mutation)) return `${link}<img class='${cls}' src='/assets/genetics/dna_discovered.png' width = '65'  alt='Discovered Mutation'></a>`;
    return `${link}<img class='${cls}' src='/assets/genetics/dna_undiscovered.png' width = '65' alt=Undiscovered Mutation'></a>`;
  }

  /** display_sequence(): a gene's name, description, chromosome and sequence, with what can be done to it. The storage
   *  slot is for when viewing from the stored mutations */
  displaySequence(mutation: string, storageSlot = 0): string | null {
    const L = (task: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${task}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
    let html = "";
    if (!mutation) return null;
    let mutName = "Unknown gene";
    let mutDesc = "No information available.";
    let discovered = false;
    let active = false;
    let scrambled = false;
    let instability = 0;
    const viable = this.getViableOccupant();
    const HM = this.getValidMutation(mutation);
    if (viable) {
      const M = getDNA(viable).getMutation(mutation);
      if (M) {
        scrambled = M.scrambled;
        active = true;
      }
    }
    const A = getInitializedMutation(mutation);
    if (!A) return null;
    const alias = A.alias;
    if (active && !scrambled) this.discover(mutation);
    if (discoveredMutations.has(mutation)) {
      mutName = A.name;
      mutDesc = A.desc;
      discovered = true;
      instability = A.instability;
    }
    const extra = !!viable && !(storageSlot || getDNA(viable).mutationInSequence(mutation));
    if (discovered && !scrambled) {
      const mutcolor = A.quality === POSITIVE ? "good" : A.quality === MINOR_NEGATIVE ? "average" : A.quality === NEGATIVE ? "bad" : "";
      if (HM) instability *= getMutationStabilizer(HM);
      html += `<div class='statusDisplay'><div class='statusLine'><span class='${mutcolor}'><b>${e(mutName)}</b></span><small> (${e(alias)})</small><br>`;
      html += `<div class='statusLine'>Instability : ${Math.floor(instability)}</span><br>`;
    } else html += `<div class='statusDisplay'><div class='statusLine'><b>${e(alias)}</b><br>`;
    html += `<div class='statusLine'>${e(mutDesc)}<br></div>`;
    if (active && !storageSlot && viable) {
      const D = getDNA(viable);
      if (HM?.canChromosome && D.mutations.includes(HM)) {
        const i = D.mutations.indexOf(HM) + 1;
        let chromosomeName = L("applychromosome", "----", { path: mutation, num: i });
        if (HM.chromosomeName) chromosomeName = e(HM.chromosomeName);
        html += `<div class='statusLine'>Chromosome status: ${chromosomeName}<br></div>`;
      }
    }
    html += "<div class='statusLine'>Sequence:<br><br></div>";
    if (!scrambled) {
      for (let block = 1; block <= A.blocks; block++) {
        const wholeSequence = this.getValidGeneString(mutation) ?? "";
        const sequence = wholeSequence.slice((block - 1) * DNA_SEQUENCE_LENGTH * 2, DNA_SEQUENCE_LENGTH * 2 * block);
        html += "<div class='statusLine'><table class='statusDisplay'><tr>";
        for (let i = 1; i <= DNA_SEQUENCE_LENGTH; i++) {
          const num = 1 + (i - 1) * 2;
          const genenum = num + DNA_SEQUENCE_LENGTH * 2 * (block - 1);
          html += `<td><div class='statusLine'><span class='dnaBlockNumber'>${L("pulsegene", sequence[num - 1] ?? "", { num: genenum, alias })}</span></div></td>`;
        }
        html += "</tr><tr>";
        for (let i = 1; i <= DNA_SEQUENCE_LENGTH; i++) html += "<td><div class='statusLine'>|</div></td>";
        html += "</tr><tr>";
        for (let i = 1; i <= DNA_SEQUENCE_LENGTH; i++) {
          const num = i * 2;
          const genenum = num + DNA_SEQUENCE_LENGTH * 2 * (block - 1);
          html += `<td><div class='statusLine'><span class='dnaBlockNumber'>${L("pulsegene", sequence[num - 1] ?? "", { num: genenum, alias })}</span></div></td>`;
        }
        html += "</tr></table></div>";
      }
      html += "<br><br><br><br><br>";
    } else html = "<div class='statusLine'>Sequence unreadable due to unpredictable mutation.</div>";
    if ((active || storageSlot) && this.injectorready < world.time && !scrambled) {
      html += L("activator", "Print Activator", { path: mutation, slot: storageSlot });
      html += L("mutator", "Print Mutator", { path: mutation });
    } else {
      html += "<span class='linkOff'>Print Activator</span>";
      html += "<span class='linkOff'>Print Mutator</span>";
    }
    html += "<br><div class='statusLine'>";
    if (storageSlot) {
      html += L("deletemut", "Delete", { num: storageSlot });
      if (this.storedMutations.length < this.maxStorage && this.diskette && !this.diskette.readOnly) html += L("exportdiskmut", "Export", { path: mutation });
      else html += "<span class='linkOff'>Export</span>";
      html += L("screen", "Back", { text: "mutations" });
    } else if (active && !scrambled) html += L("savemut", "Store", { path: mutation });
    if (extra || scrambled) html += L("nullify", "Nullify");
    else html += "<span class='linkOff'>Nullify</span>";
    html += "</div></div>";
    return html;
  }

  async uiAct(user: Mob, task: string, params: Record<string, unknown>) {
    if (!user.loc?.isTurf()) return;
    if (!((this.loc?.isTurf() && user.adjacent(this)) || user.isType("/mob/living/silicon"))) return;
    if (this.currentScreen === "working") return;
    world.events.emit("touched", this, user, null);
    user.setMachine(this);
    // Topic's last_change: what the page shows as the last operation, until the next action
    this.lastChange = "";
    const viable = this.getViableOccupant();
    let num = Math.round(Number(params.num ?? 0)) || 0;
    switch (task) {
      case "togglelock":
        if (this.connected) this.connected.locked = !this.connected.locked;
        break;
      case "toggleopen":
        this.connected?.toggleOpen(user);
        break;
      case "setduration":
        if (!num) num = Math.round((await prompts.num(user, "Input an Integer", "Choose pulse duration:")) ?? 0);
        if (num) this.radduration = wrap(num, 1, RADIATION_DURATION_MAX + 1);
        break;
      case "setstrength":
        if (!num) num = Math.round((await prompts.num(user, "Input an Integer", "Choose pulse strength:")) ?? 0);
        if (num) this.radstrength = wrap(num, 1, RADIATION_STRENGTH_MAX + 1);
        break;
      case "screen":
        this.currentScreen = String(params.text ?? "mainmenu");
        break;
      case "scramble":
        if (viable && this.scrambleready < world.time && this.connected) {
          const D = getDNA(viable);
          D.removeAllMutations([MUT_NORMAL, MUT_EXTRA]);
          D.generateDnaBlocks();
          this.scrambleready = world.time + SCRAMBLE_TIMEOUT;
          user.toChat("<span class'notice'>DNA scrambled.</span>");
          viable.radiation += (RADIATION_STRENGTH_MULTIPLIER * 50) / this.connected.damageCoeff ** 2;
        }
        break;
      case "setbufferlabel": {
        const text = sanitize((await prompts.text(user, "Input a Text", "Input a new label:", 256)) ?? "");
        if (num && text) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          const slot = this.buffer[num - 1];
          if (slot) slot.label = text;
        }
        break;
      }
      case "setbuffer":
        if (num && viable) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          const D = getDNA(viable);
          this.buffer[num - 1] = { label: `Buffer${num}:${viable.realName}`, UI: D.uniIdentity, UE: D.uniqueEnzymes, name: viable.realName, blood_type: D.bloodType };
        }
        break;
      case "clearbuffer":
        if (num) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          if (this.buffer[num - 1]) this.buffer[num - 1] = {};
        }
        break;
      case "transferbuffer":
        if (num && viable) {
          const what = String(params.text ?? "");
          if (what === "ui") this.applyBuffer(SCANNER_ACTION_UI, num);
          else if (what === "ue") this.applyBuffer(SCANNER_ACTION_UE, num);
          else if (what === "mixed") this.applyBuffer(SCANNER_ACTION_MIXED, num);
        }
        break;
      case "injector":
        if (num && this.injectorready < world.time) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          const slot = this.buffer[num - 1];
          if (slot) {
            let I: TimedInjector | null = null;
            const what = String(params.text ?? "");
            const make = (fields: BufferSlot) => {
              I = world.spawn<TimedInjector>("/obj/item/dnainjector/timed", this.loc);
              I.fields = fields;
              if (this.connected) I.damageCoeff = this.connected.damageCoeff;
            };
            if (what === "ui" && slot.UI) make({ UI: slot.UI });
            else if (what === "ue" && slot.name && slot.UE && slot.blood_type) make({ name: slot.name, UE: slot.UE, blood_type: slot.blood_type });
            else if (what === "mixed" && slot.UI && slot.name && slot.UE && slot.blood_type) make({ UI: slot.UI, name: slot.name, UE: slot.UE, blood_type: slot.blood_type });
            if (I) this.injectorready = world.time + INJECTOR_TIMEOUT;
          }
        }
        break;
      case "loaddisk":
        if (num && this.diskette?.fields) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          this.buffer[num - 1] = { ...this.diskette.fields };
        }
        break;
      case "savedisk":
        if (num && this.diskette && !this.diskette.readOnly) {
          num = Math.max(1, Math.min(num, NUMBER_OF_BUFFERS));
          const slot = this.buffer[num - 1];
          if (slot) {
            this.diskette.name = `data disk [${slot.label}]`;
            this.diskette.fields = { ...slot };
          }
        }
        break;
      case "ejectdisk":
        if (this.diskette) {
          this.diskette.forceMove(this.getTurf());
          this.diskette = null;
        }
        break;
      case "setdelayed":
        if (num) this.delayedAction = { action: Number(params.delayaction), buffer: num };
        break;
      case "pulseui":
        if (num && viable && this.connected) await this.pulseUi(user, viable, num);
        break;
      case "inspect":
        if (viable) {
          const mutations = this.getMutationList(true);
          // out of the list, the original runtimes
          if (num < 1 || num > mutations.length) return false;
          const M = mutations[num - 1];
          this.currentMutation = this.currentMutation === M ? null : M;
        }
        break;
      case "inspectstorage":
        this.currentStorage = num;
        this.currentScreen = "info";
        break;
      case "savemut":
        if (viable) {
          let success = false;
          if (this.storedMutations.length < this.maxStorage) {
            const mutation = String(params.path ?? "");
            if (mutationTypeExists(mutation)) {
              const HM = getDNA(viable).getMutation(mutation);
              if (HM) {
                const A = makeMutation(HM.type);
                A.copyMutation(HM);
                success = true;
                this.storedMutations.push(A);
                user.toChat("<span class='notice'>Mutation succesfully stored.</span>");
              }
            }
          }
          if (!success) user.toChat("<span class='warning'>Mutation storage is full.</span>");
        }
        break;
      case "deletemut": {
        const HM = this.storedMutations[num - 1];
        if (HM) {
          this.storedMutations.splice(num - 1, 1);
          HM.qdel();
          this.currentScreen = "mutations";
        }
        break;
      }
      case "activator":
        if (this.injectorready < world.time) {
          const mutation = String(params.path ?? "");
          const HM = mutationTypeExists(mutation) ? this.getValidMutation(mutation) : null;
          if (HM) {
            const I = world.spawn<Activator>("/obj/item/dnainjector/activator", this.loc);
            I.addMutations.push(makeMutation(HM.type).init(MUT_OTHER, 0, HM));
            I.name = `${HM.name} activator`;
            I.research = true;
            if (this.connected) {
              I.damageCoeff = this.connected.damageCoeff * 4;
              // The precision coefficient is the matter bin rating
              this.injectorready = world.time + INJECTOR_TIMEOUT * (1 - 0.1 * this.connected.precisionCoeff);
            } else this.injectorready = world.time + INJECTOR_TIMEOUT;
          }
        }
        break;
      case "mutator":
        if (this.injectorready < world.time) {
          const mutation = String(params.path ?? "");
          const HM = mutationTypeExists(mutation) ? this.getValidMutation(mutation) : null;
          if (HM) {
            const I = world.spawn<Activator>("/obj/item/dnainjector/activator", this.loc);
            I.addMutations.push(makeMutation(HM.type).init(MUT_OTHER, 0, HM));
            I.doitanyway = true;
            I.name = `${HM.name} injector`;
            if (this.connected) {
              I.damageCoeff = this.connected.damageCoeff;
              this.injectorready = world.time + INJECTOR_TIMEOUT * 5 * (1 - 0.1 * this.connected.precisionCoeff);
            } else this.injectorready = world.time + INJECTOR_TIMEOUT * 5;
          }
        }
        break;
      case "nullify":
        if (viable && this.currentMutation) {
          const D = getDNA(viable);
          const A = D.getMutation(this.currentMutation);
          if (A && (!D.mutationInSequence(this.currentMutation) || A.scrambled)) {
            D.removeMutation(this.currentMutation);
            this.currentScreen = "mainmenu";
            this.currentMutation = null;
          }
        }
        break;
      case "pulsegene":
        if (this.currentScreen !== "info") await this.pulseGene(user, viable, num, String(params.alias ?? ""));
        break;
      case "exportdiskmut":
        if (this.diskette && !this.diskette.readOnly) {
          const path = String(params.path ?? "");
          const A = mutationTypeExists(path) ? this.getValidMutation(path) : null;
          if (A && this.diskette.mutations.length < this.diskette.maxMutations) {
            const HM = makeMutation(A.type);
            this.diskette.mutations.push(HM);
            HM.copyMutation(A);
            user.toChat(`<span class='notice'>Successfully wrote ${e(A.name)} to ${e(this.diskette.name)}.</span>`);
          }
        }
        break;
      case "deletediskmut":
        if (this.diskette && !this.diskette.readOnly && num && this.diskette.mutations.length >= num) {
          const [A] = this.diskette.mutations.splice(num - 1, 1);
          A?.qdel();
        }
        break;
      case "importdiskmut":
        if (this.diskette && this.diskette.mutations.length >= num && num > 0 && this.storedMutations.length < this.maxStorage) {
          const A = this.diskette.mutations[num - 1];
          const HM = makeMutation(A.type);
          HM.copyMutation(A);
          this.storedMutations.push(HM);
          user.toChat(`<span class='notice'>Successfully wrote ${e(A.name)} to storage.`);
        }
        break;
      case "combine":
        if (num && this.storedMutations.length >= num) {
          if (this.storedMutations.length < this.maxStorage) {
            const A = this.storedMutations[num - 1];
            const path = A.type;
            if (this.combine) {
              const resultPath = getMixedMutation(this.combine, path);
              if (resultPath) {
                this.storedMutations.push(makeMutation(resultPath));
                user.toChat("<span class='boldnotice'>Succes! New mutation has been added to storage</span>");
                this.discover(resultPath);
                this.combine = null;
              } else {
                user.toChat("<span class='warning'>Failed. No mutation could be created.</span>");
                this.combine = null;
              }
            } else {
              this.combine = path;
              user.toChat(`<span class='notice'>Selected ${e(A.name)} for combining</span>`);
            }
          } else user.toChat("<span class='warning'>Not enough space to store potential mutation.</span>");
        }
        break;
      case "ejectchromosome": {
        // the original's check is backwards: only the last chromosome comes out, anything past it runtimes
        if (this.storedChromosomes.length > num) break;
        const CM = this.storedChromosomes[num - 1];
        if (!CM) return false;
        {
          CM.forceMove(this.getTurf());
          this.adjustItemDropLocation(CM);
          this.storedChromosomes.splice(num - 1, 1);
        }
        break;
      }
      case "applychromosome":
        // the same backwards check: only the last mutation takes a chromosome
        if (viable && getDNA(viable).mutations.length <= num) {
          const D = getDNA(viable);
          const HM = D.mutations[num - 1];
          if (!HM) return false;
          {
            const chromosomes = this.storedChromosomes.filter((CM) => CM.canApply(HM));
            if (chromosomes.length) {
              const names = chromosomes.map((CM) => CM.name);
              const choice = await prompts.choose(user, "Select a chromosome to apply", names);
              const CM = choice ? chromosomes[names.indexOf(choice)] : null;
              if (CM && this.storedChromosomes.includes(CM)) {
                user.toChat(`<span class='notice'>You apply ${e(CM.name)} to ${e(HM.name)}.</span>`);
                this.storedChromosomes.splice(this.storedChromosomes.indexOf(CM), 1);
                CM.apply(HM);
              }
            }
          }
        }
        break;
    }
    updateUIs(this);
    return true;
  }

  /** The pulseui task: irradiates one hex digit of the identity, after a delay */
  async pulseUi(user: Mob, viable: Carbon, num: number) {
    const C = this.connected!;
    this.radduration = wrap(this.radduration, 1, RADIATION_DURATION_MAX + 1);
    this.radstrength = wrap(this.radstrength, 1, RADIATION_STRENGTH_MAX + 1);
    const lockedState = C.locked;
    C.locked = true;
    this.currentScreen = "working";
    updateUIs(this);
    await new Promise<void>((r) => this.addTimer(r, this.radduration * 1000));
    this.currentScreen = "ui";
    if (!viable.destroyed && !C.destroyed && C.occupant === viable) {
      viable.radiation += (RADIATION_IRRADIATION_MULTIPLIER * this.radduration * this.radstrength) / C.damageCoeff ** 2;
      const D = getDNA(viable);
      const len = D.uniIdentity.length;
      num = wrap(num, 1, len + 1);
      // Each manipulator level above one makes it as accurate as the chosen time plus the level squared
      num = this.randomizeRadiationAccuracy(num, this.radduration + C.precisionCoeff ** 2, len);
      const block = Math.floor((num - 1) / DNA_BLOCK_SIZE) + 1;
      const subblock = num - block * DNA_BLOCK_SIZE;
      this.lastChange = `UI #${block}-${subblock}; `;
      let hex = D.uniIdentity.slice(num - 1, num);
      this.lastChange += hex;
      hex = this.scramble(hex, this.radstrength, this.radduration);
      this.lastChange += `->${hex}`;
      D.uniIdentity = D.uniIdentity.slice(0, num - 1) + hex + D.uniIdentity.slice(num);
      updateappearance(viable, true, false, true);
    } else this.currentScreen = "mainmenu";
    if (!C.destroyed) C.locked = lockedState;
    void user;
  }

  /** The pulsegene task: sets one letter of a gene, or the true one with the JOKER */
  async pulseGene(user: Mob, viable: Carbon | null, num: number, alias: string) {
    const path = getMutationTypeFromAlias(alias);
    if (!viable || !num || !path || !getDNA(viable).mutationIndex.has(path) || !this.connected) return;
    const genes = ["A", "T", "G", "C", "X"];
    if (this.jokerready < world.time) genes.push("JOKER");
    let sequence = getGeneString(path, viable);
    const original = sequence[num - 1];
    let newGene = (await prompts.choose(user, `From ${original} to-`, genes)) ?? original;
    // No cheesing
    if (viable === this.getViableOccupant()) {
      if (newGene === "JOKER" && this.jokerready < world.time) {
        // the true genes are the inspected gene's, whichever was pulsed; with none inspected the original runtimes
        if (!this.currentMutation) return;
        const trueGenes = getSequence(this.currentMutation);
        newGene = trueGenes[num - 1];
        this.jokerready = world.time + JOKER_TIMEOUT - JOKER_UPGRADE * (this.connected.precisionCoeff - 1);
      }
      sequence = sequence.slice(0, num - 1) + newGene + sequence.slice(num);
      getDNA(viable).mutationIndex.set(path, sequence);
    }
    viable.radiation += RADIATION_STRENGTH_MULTIPLIER / this.connected.damageCoeff;
    domutcheck(viable);
  }

  /** scramble(): hexadecimal genetics, not the scramble button */
  scramble(input: string, rs: number, _rd: number) {
    const length = input.length;
    let ran = gaussian(0, rs * RADIATION_STRENGTH_MULTIPLIER);
    // Statistically this should almost never happen, but a zero chance makes people mad
    if (ran === 0) ran = pick([-1, 1]);
    // Negative is floored, positive ceilinged
    else if (ran < 0) ran = Math.floor(ran);
    else ran = Math.ceil(ran);
    const v = wrap(parseInt(input, 16) + ran, 0, 16 ** length);
    return v.toString(16).padStart(length, "0").slice(-length);
  }

  randomizeRadiationAccuracy(position: number, radduration: number, numberOfBlocks: number) {
    const val = Math.round(gaussian(0, RADIATION_ACCURACY_MULTIPLIER / radduration) + position);
    return wrap(val, 1, numberOfBlocks + 1);
  }

  getViableOccupant(): Carbon | null {
    const O = this.connected?.occupant;
    if (!(O instanceof Carbon) || !hasDNA(O) || O.hasTrait(Trait.RadImmune) || O.hasTrait(Trait.BadDna)) return null;
    return O;
  }

  applyBuffer(action: number, bufferNum: number) {
    bufferNum = Math.max(1, Math.min(bufferNum, NUMBER_OF_BUFFERS));
    const slot = this.buffer[bufferNum - 1];
    const viable = this.getViableOccupant();
    if (!slot || !viable || !this.connected) return;
    // Each laser level divides the damage by its square
    const dc = this.connected.damageCoeff ** 2;
    viable.radiation += rand(Math.floor(100 / dc), Math.floor(250 / dc));
    const D = getDNA(viable);
    const ui = () => {
      if (slot.UI) {
        D.uniIdentity = slot.UI;
        updateappearance(viable, true, false, true);
      }
    };
    const ue = () => {
      if (slot.name && slot.UE && slot.blood_type) {
        viable.realName = slot.name;
        viable.name = slot.name;
        D.uniqueEnzymes = slot.UE;
        D.bloodType = slot.blood_type;
      }
    };
    if (action === SCANNER_ACTION_UI) ui();
    else if (action === SCANNER_ACTION_UE) ue();
    else if (action === SCANNER_ACTION_MIXED) {
      ui();
      ue();
    }
  }

  /** on_scanner_close(): the delayed buffer goes into whoever was shut in */
  onScannerClose() {
    if (this.delayedAction && this.getViableOccupant()) {
      (this.connected!.occupant as Mob).toChat(`<span class='notice'>${e(this.name)} activates!</span>`);
      this.applyBuffer(this.delayedAction.action, this.delayedAction.buffer);
      this.delayedAction = null;
    }
  }

  getValidMutation(mutation: string): Mutation | null {
    const C = this.getViableOccupant();
    if (C) {
      const HM = getDNA(C).getMutation(mutation);
      if (HM) return HM;
    }
    return this.storedMutations.find((A) => A.type === mutation) ?? null;
  }

  /** get_mutation_list(): the subject's index and extra mutations, and the stored ones if asked */
  getMutationList(includeStorage = false, viableOverride: Carbon | null = null): string[] {
    const viable = viableOverride ?? this.getViableOccupant();
    const paths: string[] = [];
    if (viable) {
      const D = getDNA(viable);
      for (const A of D.mutationIndex.keys()) paths.push(A);
      for (const A of D.mutations) if (A.cls === MUT_EXTRA) paths.push(A.type);
    }
    if (includeStorage) for (const A of this.storedMutations) paths.push(A.type);
    return paths;
  }

  getValidGeneString(mutation: string): string | null {
    const C = this.getViableOccupant();
    if (C && getDNA(C).mutationIndex.has(mutation)) return getGeneString(mutation, C);
    if (C && getDNA(C).mutations.some((A) => A.type === mutation)) return getSequence(mutation);
    if (this.storedMutations.some((A) => A.type === mutation)) return getSequence(mutation);
    return null;
  }

  discover(mutation: string) {
    if (discoveredMutations.has(mutation)) return false;
    discoveredMutations.add(mutation);
    return true;
  }
}


// The scanner's close_machine(): the console beside it applies any delayed buffer
world.events.on("dnaScannerClosed", (S: DnaScanner) => {
  const T = S.getTurf();
  if (!T) return;
  for (const dir of CARDINALS) {
    const console = T.getStep(dir)?.contents.find((c) => c instanceof DnaConsole) as DnaConsole | undefined;
    if (console) {
      console.connected ??= S;
      return void console.onScannerClose();
    }
  }
});

// ---- cloning.dm: the data disk ----

export class DataDisk extends Item {
  override type = "/obj/item/disk/data";
  fields: BufferSlot | null = null;
  mutations: Mutation[] = [];
  maxMutations = 6;
  // Still a floppy disk
  readOnly = false;
  override initialize() {
    super.initialize();
    this.iconState = `datadisk${rand(0, 6)}`;
    this.addOverlay({ icon: this.icon, state: "datadisk_gene" });
  }
  override attackSelf(user: Mob) {
    this.readOnly = !this.readOnly;
    user.toChat(`<span class='notice'>You flip the write-protect tab to ${this.readOnly ? "protected" : "unprotected"}.</span>`);
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`The write-protect tab is set to ${this.readOnly ? "protected" : "unprotected"}.`);
    return out;
  }
}

// ---- dna_injector.dm ----

const typeOf = (x: unknown) => String((x as { $type?: string })?.$type ?? x);

export class DnaInjector extends Item {
  override type = "/obj/item/dnainjector";
  damageCoeff = 1;
  fields: BufferSlot | null = null;
  /** Mutation types, or for activators, mutation instances */
  addMutations: (string | Mutation)[] = [];
  removeMutations: string[] = [];
  used = false;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    if (Array.isArray(v.addMutations)) this.addMutations = (v.addMutations as unknown[]).map(typeOf);
    if (Array.isArray(v.removeMutations)) this.removeMutations = (v.removeMutations as unknown[]).map(typeOf);
  }
  canTake(M: Carbon) {
    return hasDNA(M) && !M.hasTrait(Trait.RadImmune) && !M.hasTrait(Trait.BadDna);
  }
  inject(M: Carbon, user: Mob): boolean {
    if (!this.canTake(M)) return false;
    M.radiation += rand(Math.floor(20 / this.damageCoeff ** 2), Math.floor(50 / this.damageCoeff ** 2));
    let logMsg = `${user.userkey ?? "?"}/${user.name} injected ${M.userkey ?? "npc"}/${M.name} with the ${this.name}`;
    const D = getDNA(M);
    for (const HM of this.removeMutations) D.removeMutation(HM);
    for (const HM of this.addMutations) {
      const path = typeof HM === "string" ? HM : HM.type;
      if (path === RACEMUT) {
        messageAdminsHtml(`${e(user.userkey ?? "?")} injected ${e(M.userkey ?? M.name)} with the ${e(this.name)} <span class='danger'>(MONKEY)</span>`);
        logMsg += " (MONKEY)";
      }
      if (D.mutationInSequence(path)) D.activateMutation(HM);
      else D.addMutation(HM, MUT_EXTRA);
    }
    if (this.fields) {
      if (this.fields.name && this.fields.UE && this.fields.blood_type) {
        M.realName = this.fields.name;
        D.uniqueEnzymes = this.fields.UE;
        M.name = M.realName;
        D.bloodType = this.fields.blood_type;
      }
      // UI+UE
      if (this.fields.UI) {
        D.uniIdentity = mergeText(D.uniIdentity, this.fields.UI);
        updateappearance(M, true, false, true);
      }
    }
    log(LogCategory.Attack, logMsg);
    return true;
  }
  override async attack(target: Mob, user: Mob) {
    if (!user.hasHands()) return void user.toChat("<span class='warning'>You don't have the dexterity to do this!</span>"), true;
    if (this.used) return void user.toChat("<span class='warning'>This injector is used up!</span>"), true;
    if (target instanceof Human && !target.canInject(user, true)) return true;
    log(LogCategory.Attack, `${user.userkey ?? "?"}/${user.name} attempted to inject ${target.userkey ?? "npc"}/${target.name} with ${this.name}`);
    if (target !== user) {
      target.visibleMessage(`<span class='danger'>${e(user.name)} is trying to inject ${e(target.name)} with ${e(this.name)}!</span>`, `<span class='userdanger'>${e(user.name)} is trying to inject you with ${e(this.name)}!</span>`);
      if (!(await user.doMob(target)) || this.used) return true;
      target.visibleMessage(`<span class='danger'>${e(user.name)} injects ${e(target.name)} with the syringe with ${e(this.name)}!`, `<span class='userdanger'>${e(user.name)} injects you with the syringe with ${e(this.name)}!</span>`);
    } else user.toChat(`<span class='notice'>You inject yourself with ${e(this.name)}.</span>`);
    log(LogCategory.Attack, `${user.userkey ?? "?"}/${user.name} injected ${target.userkey ?? "npc"}/${target.name} with ${this.name}`);
    if (!(target instanceof Carbon) || !this.inject(target, user)) user.toChat(`<span class='notice'>It appears that ${e(target.name)} does not have compatible DNA.</span>`);
    this.used = true;
    this.iconState = "dnainjector0";
    this.desc += " This one is used up.";
    return true;
  }
}

/** /obj/item/dnainjector/timed: temporary mutations and identities */
export class TimedInjector extends DnaInjector {
  override type = "/obj/item/dnainjector/timed";
  duration = 60000;
  override inject(M: Carbon, user: Mob): boolean {
    // Dead people can't have their DNA changed
    if (M.stat === Stat.Dead) {
      user.toChat(`<span class='notice'>You can't modify ${e(M.name)}'s DNA while they're dead.</span>`);
      return false;
    }
    if (!hasDNA(M) || M.hasTrait(Trait.BadDna)) return false;
    M.radiation += rand(Math.floor(20 / this.damageCoeff ** 2), Math.floor(50 / this.damageCoeff ** 2));
    let logMsg = `${user.userkey ?? "?"}/${user.name} injected ${M.userkey ?? "npc"}/${M.name} with the ${this.name}`;
    const endtime = world.time + this.duration;
    let D = getDNA(M);
    for (const mutation of this.removeMutations) {
      if (mutation === RACEMUT && M instanceof Human) continue;
      D.removeMutation(mutation);
    }
    for (const HM of this.addMutations) {
      const mutation = typeof HM === "string" ? HM : HM.type;
      // Permanent mutations already there are skipped
      if (D.getMutation(mutation)) continue;
      if (mutation === RACEMUT && M instanceof Human) {
        messageAdminsHtml(`${e(user.userkey ?? "?")} injected ${e(M.userkey ?? M.name)} with the ${e(this.name)} <span class='danger'>(MONKEY)</span>`);
        logMsg += " (MONKEY)";
      }
      // The original passes the end time as the timer itself
      D.addMutation(mutation, MUT_OTHER, endtime);
      D = getDNA(D.holder);
    }
    if (this.fields) {
      const C = D.holder;
      if (this.fields.name && this.fields.UE && this.fields.blood_type) {
        D.previous.name ??= C.realName;
        D.previous.UE ??= D.uniqueEnzymes;
        D.previous.bloodType ??= D.bloodType;
        C.realName = this.fields.name;
        D.uniqueEnzymes = this.fields.UE;
        C.name = C.realName;
        D.bloodType = this.fields.blood_type;
        D.temporaryMutations.set(UE_CHANGED, endtime);
      }
      // UI+UE
      if (this.fields.UI) {
        D.previous.UI ??= D.uniIdentity;
        D.uniIdentity = mergeText(D.uniIdentity, this.fields.UI);
        updateappearance(C, true, false, true);
        D.temporaryMutations.set(UI_CHANGED, endtime);
      }
    }
    log(LogCategory.Attack, logMsg);
    return true;
  }
}

/** /obj/item/dnainjector/activator: activates the mutation if the subject has it in their sequence */
export class Activator extends DnaInjector {
  override type = "/obj/item/dnainjector/activator";
  doitanyway = false;
  /** Expended and filled ones give chromosomes back */
  research = false;
  filled = false;
  override inject(M: Carbon, user: Mob): boolean {
    if (!this.canTake(M)) return false;
    M.radiation += rand(Math.floor(20 / this.damageCoeff ** 2), Math.floor(50 / this.damageCoeff ** 2));
    let logMsg = `${user.userkey ?? "?"}/${user.name} injected ${M.userkey ?? "npc"}/${M.name} with the ${this.name}`;
    const D = getDNA(M);
    for (const HM of this.addMutations) {
      const mutation = typeof HM === "string" ? HM : HM.type;
      if (!D.activateMutation(HM)) {
        if (!this.doitanyway) logMsg += "(FAILED)";
        else {
          D.addMutation(HM, MUT_EXTRA);
          this.name = `expended ${this.name}`;
        }
      } else if (this.research && M.client) {
        this.filled = true;
        this.name = `filled ${this.name}`;
      } else this.name = `expended ${this.name}`;
      logMsg += `(${mutation})`;
    }
    log(LogCategory.Attack, logMsg);
    return true;
  }
}

// ---- chromosome.dm ----

export class Chromosome extends Item {
  override type = "/obj/item/chromosome";
  /** Lower is better: genetic stability */
  stabilizerCoeff = 1;
  /** Lower is better: the chance to backfire */
  synchronizerCoeff = 1;
  /** Higher is better: strength */
  powerCoeff = 1;
  /** Lower is better: recharge time */
  energyCoeff = 1;
  weight = 5;
  canApply(HM: Mutation | null): boolean {
    if (!HM || HM.canChromosome !== CHROMOSOME_NONE) return false;
    // A coefficient of one changes nothing, and a mutation's -1 can't be changed
    if (this.stabilizerCoeff !== 1 && HM.stabilizerCoeff !== -1) return true;
    if (this.synchronizerCoeff !== 1 && HM.synchronizerCoeff !== -1) return true;
    if (this.powerCoeff !== 1 && HM.powerCoeff !== -1) return true;
    if (this.energyCoeff !== 1 && HM.energyCoeff !== -1) return true;
    return false;
  }
  apply(HM: Mutation) {
    if (HM.stabilizerCoeff !== -1) HM.stabilizerCoeff = this.stabilizerCoeff;
    if (HM.synchronizerCoeff !== -1) HM.synchronizerCoeff = this.synchronizerCoeff;
    if (HM.powerCoeff !== -1) HM.powerCoeff = this.powerCoeff;
    if (HM.energyCoeff !== -1) HM.energyCoeff = this.energyCoeff;
    HM.canChromosome = CHROMOSOME_USED;
    HM.chromosomeName = this.name;
    HM.modify();
    this.qdel();
  }
}
export class StabilizerChromosome extends Chromosome {
  override type = "/obj/item/chromosome/stabilizer";
  override stabilizerCoeff = 0.8;
  override weight = 1;
}
export class SynchronizerChromosome extends Chromosome {
  override type = "/obj/item/chromosome/synchronizer";
  override synchronizerCoeff = 0.5;
}
export class PowerChromosome extends Chromosome {
  override type = "/obj/item/chromosome/power";
  override powerCoeff = 1.5;
}
export class EnergyChromosome extends Chromosome {
  override type = "/obj/item/chromosome/energy";
  override energyCoeff = 0.5;
}
export class ReinforcerChromosome extends Chromosome {
  override type = "/obj/item/chromosome/reinforcer";
  override weight = 3;
  override canApply(HM: Mutation | null): boolean {
    if (!HM || HM.canChromosome !== CHROMOSOME_NONE) return false;
    return !HM.mutadoneProof;
  }
  override apply(HM: Mutation) {
    HM.mutadoneProof = true;
    super.apply(HM);
  }
}

const CHROMOSOME_TYPES: [string, number][] = [
  ["/obj/item/chromosome/stabilizer", 1],
  ["/obj/item/chromosome/synchronizer", 5],
  ["/obj/item/chromosome/power", 5],
  ["/obj/item/chromosome/energy", 5],
  ["/obj/item/chromosome/reinforcer", 3],
];
/** generate_chromosome(): a weighted pick */
export function generateChromosome() {
  let r = Math.random() * CHROMOSOME_TYPES.reduce((a, [, w]) => a + w, 0);
  for (const [p, w] of CHROMOSOME_TYPES) if ((r -= w) < 0) return p;
  return CHROMOSOME_TYPES[0][0];
}

registerType("/obj/machinery/computer/scan_consolenew", DnaConsole);
registerType("/obj/item/disk/data", DataDisk);
registerType("/obj/item/dnainjector", DnaInjector);
registerType("/obj/item/dnainjector/timed", TimedInjector);
registerType("/obj/item/dnainjector/activator", Activator);
registerType("/obj/item/chromosome", Chromosome);
registerType("/obj/item/chromosome/stabilizer", StabilizerChromosome);
registerType("/obj/item/chromosome/synchronizer", SynchronizerChromosome);
registerType("/obj/item/chromosome/power", PowerChromosome);
registerType("/obj/item/chromosome/energy", EnergyChromosome);
registerType("/obj/item/chromosome/reinforcer", ReinforcerChromosome);
void MUT_NORMAL;
