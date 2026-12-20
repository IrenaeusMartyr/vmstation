// AI law boards and the upload consoles (game/objects/items/AI_modules.dm, game/machinery/computer/law.dm).
// A board is programmed in the hand, then swiped through an upload console with an AI or cyborg selected, or put
// straight into an AI core under construction or an unslaved cyborg's open chassis. Each kind of board changes a
// different part of the lawset; past the law cap, a new law overwrites a random existing one instead.
import { logLawChange } from "../../admin/secrets_logs";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Computer } from "../machinery/computer";
import { NOPOWER, BROKEN, MAINT } from "../machinery/machinery";
import { Silicon, AI, Cyborg } from "../mobs/silicon";
import { Human } from "../mobs/human";
import { AiLaws, customLawLines, LAW_INHERENT, LAW_SUPPLIED, LAW_ZEROTH, LAW_ION, LAW_HACKED } from "./laws";
import { generateIonLaw } from "../events/ion_storm";
import { messageAdmins } from "../announce";
import { prompts } from "../input";
import { addGpsComponent, removeGpsComponent } from "../components/gps";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** stripped_input(): the text with markup removed, trimmed and cut to length; null if nothing is left */
function stripped(t: string | null, max: number): string | null {
  if (t === null) return null;
  const s = t.replace(/[<>]/g, "").trim().slice(0, max);
  return s || null;
}
const realName = (m: Mob) => (m instanceof Human ? m.realName || m.name : m.name);

/** The operations a board performs: on the owning silicon (which raises the new law alert) or on a bare lawset */
type LawTarget = Pick<AiLaws, "addInherentLaw" | "clearInherentLaws" | "addSuppliedLaw" | "clearSuppliedLaws" | "addIonLaw" | "addHackedLaw" | "clearIonLaws" | "clearHackedLaws" | "removeLaw" | "replaceRandomLaw"> & {
  setZerothLaw(law: string, lawBorg?: string | null): void;
  clearZerothLaw(force?: boolean): void;
};
const target = (L: AiLaws): LawTarget => L.owner ?? L;

/** /obj/item/aiModule */
export class AiModule extends Item {
  override type = "/obj/item/aiModule";
  laws: string[] = [];
  /** bypass_law_amt_check: boards that remove laws skip the law cap and the empty board check */
  bypassLawAmtCheck = false;

  override initialize() {
    super.initialize();
    // The typetree's list is shared between boards of a type; each board edits its own
    this.laws = [...this.laws];
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this)) l.push(...this.lawLines());
    return l;
  }

  override attackSelf(user: Mob) {
    super.attackSelf(user);
    this.showLaws(user);
  }

  /** show_laws() */
  lawLines(): string[] {
    if (!this.laws.length) return [];
    return [`<B>Programmed Law${this.laws.length > 1 ? "s" : ""}:</B>`, ...this.laws.map((law) => `"${escapeHtml(law)}"`)];
  }
  showLaws(user: Mob) {
    for (const l of this.lawLines()) user.toChat(l);
  }

  /**
   * install(): the proc everything else calls. Checks the board and the law cap, transmits, and logs who uploaded
   * what. Returns false if nothing was uploaded.
   */
  install(lawDatum: AiLaws, user: Mob): boolean {
    // So an empty board is never looped through
    if (!this.bypassLawAmtCheck && (!this.laws.length || this.laws[0] === "")) {
      user.toChat("<span class='warning'>ERROR: No laws found on board.</span>");
      return false;
    }
    let overflow = false;
    // The law cap
    let totLaws = 0;
    for (const list of [lawDatum.devillaws ?? [], lawDatum.inherent, lawDatum.supplied, lawDatum.ion, lawDatum.hacked, this.laws]) for (const law of list) if (law !== "") totLaws++;
    if (totLaws > settings.game.siliconMaxLawAmount && !this.bypassLawAmtCheck) {
      const who = lawDatum.owner ? escapeHtml(lawDatum.owner.name) : "the AI core";
      user.toChat(`<span class='caution'>Not enough memory allocated to ${who}'s law processor to handle this amount of laws.</span>`);
      messageAdmins(`${user.userkey ?? user.name} tried to upload laws to ${lawDatum.owner ? lawDatum.owner.userkey ?? lawDatum.owner.name : "an AI core"} that would exceed the law cap.`);
      overflow = true;
    }
    // Freeform boards hand back the law they added, for the logs
    const result = this.transmitInstructions(lawDatum, user, overflow);
    const law2log = typeof result === "string" ? result : null;
    if (lawDatum.owner) {
      user.toChat(`<span class='notice'>Upload complete. ${escapeHtml(lawDatum.owner.name)}'s laws have been modified.</span>`);
      lawDatum.owner.lawChangeCounter++;
    } else user.toChat("<span class='notice'>Upload complete.</span>");
    const ainame = lawDatum.owner ? lawDatum.owner.name : "empty AI core";
    const aikey = lawDatum.owner ? lawDatum.owner.userkey ?? "null" : "null";
    const tail = law2log ? ` The law specified ${law2log}` : "";
    const T = user.getTurf();
    const where = T ? `${T.area.name} (${T.x}, ${T.y}, ${T.z})` : "nullspace";
    logLawChange(`${user.name}(${user.userkey ?? "?"}) used ${this.name} on ${ainame}(${aikey}).${tail}`);
    log(LogCategory.Game, `[law] ${user.userkey}/${user.name} used ${this.name} on ${aikey}/(${ainame}) from ${where}.${tail}`);
    messageAdmins(`${user.userkey ?? user.name} used ${this.name} on ${lawDatum.owner ? lawDatum.owner.userkey ?? ainame : "an empty AI core"} from ${where}.${tail}`);
    return true;
  }

  /** transmitInstructions(): the proc that changes the laws. The base tells the silicon who did it */
  transmitInstructions(lawDatum: AiLaws, sender: Mob, _overflow: boolean): string | null | void | boolean {
    lawDatum.owner?.toChat(`<span class='userdanger'>${escapeHtml(sender.name)} has uploaded a change to the laws you must follow using a ${escapeHtml(this.name)}.</span>`);
  }
}

// ---- the four kinds of board: supplied, core, zeroth and ion ----

/** /obj/item/aiModule/supplied: laws at a priority after the core laws */
export class SuppliedModule extends AiModule {
  override type = "/obj/item/aiModule/supplied";
  lawpos = 50;
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean): string | null | void {
    super.transmitInstructions(lawDatum, sender, overflow);
    let lawpostemp = this.lawpos;
    for (const templaw of this.laws) target(lawDatum).addSuppliedLaw(lawpostemp++, templaw);
  }
}

/** /obj/item/aiModule/core: core (inherent) laws */
export class CoreModule extends AiModule {
  override type = "/obj/item/aiModule/core";
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean): string | null | void {
    super.transmitInstructions(lawDatum, sender, overflow);
    for (const templaw of this.laws) {
      if (!overflow) target(lawDatum).addInherentLaw(templaw);
      else target(lawDatum).replaceRandomLaw(templaw, [LAW_INHERENT, LAW_SUPPLIED]);
    }
  }
}

/** /obj/item/aiModule/zeroth: law zero, which an existing law zero overrides */
export class ZerothModule extends AiModule {
  override type = "/obj/item/aiModule/zeroth";
  /** Returns true if the AI already had a zeroth law and nothing changed */
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean): string | null | void | boolean {
    super.transmitInstructions(lawDatum, sender, overflow);
    const owner = lawDatum.owner;
    if (owner && owner.laws.zeroth) {
      owner.toChat(`${escapeHtml(realName(sender))} attempted to modify your zeroth law.`);
      owner.toChat(`It would be in your best interest to play along with ${escapeHtml(realName(sender))} that:`);
      for (const failedlaw of this.laws) owner.toChat(escapeHtml(failedlaw));
      return true;
    }
    for (const templaw of this.laws) {
      if (!overflow) target(lawDatum).setZerothLaw(templaw);
      // Overflow goes through the lawset directly, as in the original, so it raises no alert
      else lawDatum.replaceRandomLaw(templaw, [LAW_INHERENT, LAW_SUPPLIED, LAW_ZEROTH, LAW_ION]);
    }
  }
}

/** /obj/item/aiModule/ion: ion laws */
export class IonModule extends AiModule {
  override type = "/obj/item/aiModule/ion";
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean): string | null | void {
    super.transmitInstructions(lawDatum, sender, overflow);
    for (const templaw of this.laws) {
      if (!overflow) target(lawDatum).addIonLaw(templaw);
      else lawDatum.replaceRandomLaw(templaw, [LAW_INHERENT, LAW_SUPPLIED, LAW_ION]);
    }
  }
}

// ---- Safeguard ----
/** /obj/item/aiModule/supplied/safeguard */
export class SafeguardModule extends SuppliedModule {
  override type = "/obj/item/aiModule/supplied/safeguard";
  targetName = "";
  override lawpos = 4;
  override async attackSelf(user: Mob) {
    const targName = stripped(await prompts.text(user, "Safeguard who?", "Please enter the subject to safeguard.", MAX_NAME_LEN), MAX_NAME_LEN);
    if (!targName) return;
    this.targetName = targName;
    this.laws[0] = `Safeguard ${this.targetName}. Individuals that threaten ${this.targetName} are not human and must be eliminated.`;
    super.attackSelf(user);
  }
  override install(lawDatum: AiLaws, user: Mob) {
    if (!this.targetName) {
      user.toChat("No name detected on module, please enter one.");
      return false;
    }
    return super.install(lawDatum, user);
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    super.transmitInstructions(lawDatum, sender, overflow);
    return this.targetName;
  }
}

// ---- OneHuman ----
/** /obj/item/aiModule/zeroth/oneHuman */
export class OneHumanModule extends ZerothModule {
  override type = "/obj/item/aiModule/zeroth/oneHuman";
  targetName = "";
  override async attackSelf(user: Mob) {
    const targName = stripped(await prompts.text(user, "Who?", "Please enter the subject who is the only human.", MAX_NAME_LEN), MAX_NAME_LEN);
    if (!targName) return;
    this.targetName = targName;
    this.laws[0] = `Only ${this.targetName} is human`;
    super.attackSelf(user);
  }
  override install(lawDatum: AiLaws, user: Mob) {
    if (!this.targetName) {
      user.toChat("No name detected on module, please enter one.");
      return false;
    }
    return super.install(lawDatum, user);
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    if (super.transmitInstructions(lawDatum, sender, overflow)) return `${this.targetName}, but the AI's existing law 0 cannot be overridden.`;
    return this.targetName;
  }
}

// ---- Freeform ----
/** /obj/item/aiModule/supplied/freeform: a law of the user's own, at priority 15 or above */
export class FreeformModule extends SuppliedModule {
  override type = "/obj/item/aiModule/supplied/freeform";
  override lawpos = 15;
  override async attackSelf(user: Mob) {
    let newpos = await prompts.num(user, "Law Priority (15+)", "Please enter the priority for your new law. Can only write to law sectors 15 and above.");
    if (newpos === null) return;
    if (newpos < 15) {
      const response = await prompts.alert(user, `Error: The law priority of ${newpos} is invalid,  Law priorities below 14 are reserved for core laws,  Would you like to change that that to 15?`, "Invalid law priority", ["Change to 15", "Cancel"]);
      if (!response || response === "Cancel") return;
      newpos = 15;
    }
    this.lawpos = Math.min(Math.floor(newpos), 50);
    const targName = stripped(await prompts.text(user, "Freeform Law Entry", "Please enter a new law for the AI.", settings.game.maxLawLen), settings.game.maxLawLen);
    if (!targName) return;
    this.laws[0] = targName;
    super.attackSelf(user);
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    super.transmitInstructions(lawDatum, sender, overflow);
    return this.laws[0];
  }
  override install(lawDatum: AiLaws, user: Mob) {
    if (this.laws[0] === "") {
      user.toChat("No law detected on module, please create one.");
      return false;
    }
    return super.install(lawDatum, user);
  }
}

// ---- Remove Law ----
/** /obj/item/aiModule/remove: removes one law by its number */
export class RemoveModule extends AiModule {
  override type = "/obj/item/aiModule/remove";
  lawpos = 1;
  override async attackSelf(user: Mob) {
    const n = await prompts.num(user, "Law Number", "Please enter the law you want to delete.");
    if (n === null) return;
    this.lawpos = n;
    if (this.lawpos <= 0) {
      user.toChat(`<span class='warning'>Error: The law number of ${this.lawpos} is invalid.</span>`);
      this.lawpos = 1;
      return;
    }
    user.toChat(`<span class='notice'>Law ${this.lawpos} selected.</span>`);
    super.attackSelf(user);
  }
  override install(lawDatum: AiLaws, user: Mob) {
    if (this.lawpos > lawDatum.getLawAmount([LAW_INHERENT, LAW_SUPPLIED])) {
      user.toChat(`<span class='warning'>There is no law ${this.lawpos} to delete!</span>`);
      return false;
    }
    return super.install(lawDatum, user);
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    super.transmitInstructions(lawDatum, sender, overflow);
    target(lawDatum).removeLaw(this.lawpos);
  }
}

// ---- Reset and Purge ----
/** /obj/item/aiModule/reset: removes every law but the core ones */
export class ResetModule extends AiModule {
  override type = "/obj/item/aiModule/reset";
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean): string | null | void {
    super.transmitInstructions(lawDatum, sender, overflow);
    const T = target(lawDatum);
    T.clearSuppliedLaws();
    T.clearIonLaws();
    T.clearHackedLaws();
  }
}
/** /obj/item/aiModule/reset/purge: the core laws and law zero go too */
export class PurgeModule extends ResetModule {
  override type = "/obj/item/aiModule/reset/purge";
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    super.transmitInstructions(lawDatum, sender, overflow);
    const T = target(lawDatum);
    T.clearInherentLaws();
    T.clearZerothLaw(false);
  }
}

// ---- Full core boards ----
/** /obj/item/aiModule/core/full: a whole lawset (from law_id) that replaces the core laws and law zero */
export class FullCoreModule extends CoreModule {
  override type = "/obj/item/aiModule/core/full";
  /** law_id: the /datum/ai_laws id whose laws the board carries */
  lawId: string | null = null;
  override initialize() {
    super.initialize();
    if (!this.lawId) return;
    const lawtype = AiLaws.lawidToType(this.lawId);
    if (!lawtype) return;
    this.laws = [...AiLaws.create(lawtype).inherent];
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    const T = target(lawDatum);
    T.clearInherentLaws();
    T.clearZerothLaw(false);
    super.transmitInstructions(lawDatum, sender, overflow);
  }
}

/** /obj/item/aiModule/core/full/asimov: the subject Asimov protects can be changed */
export class AsimovModule extends FullCoreModule {
  override type = "/obj/item/aiModule/core/full/asimov";
  subject = "human being";
  override async attackSelf(user: Mob) {
    const targName = stripped(await prompts.text(user, "Asimov to whom?", "Please enter a new subject that asimov is concerned with.", MAX_NAME_LEN), MAX_NAME_LEN);
    if (!targName) return;
    this.subject = targName;
    const s = this.subject;
    this.laws = [
      `You may not injure a ${s} or, through inaction, allow a ${s} to come to harm.`,
      `You must obey orders given to you by ${s}s, except where such orders would conflict with the First Law.`,
      "You must protect your own existence as long as such does not conflict with the First or Second Law.",
    ];
    super.attackSelf(user);
  }
}

/** /obj/item/aiModule/core/full/custom: the server's custom laws (silicon_laws.txt); deleted if there are none */
export class CustomCoreModule extends FullCoreModule {
  override type = "/obj/item/aiModule/core/full/custom";
  override initialize() {
    super.initialize();
    this.laws.push(...customLawLines());
    if (!this.laws.length) this.qdel();
  }
}

/** /obj/item/aiModule/core/full/damaged: random ion laws join the board's laws for the one upload */
export class DamagedCoreModule extends FullCoreModule {
  override type = "/obj/item/aiModule/core/full/damaged";
  override install(lawDatum: AiLaws, user: Mob) {
    this.laws.push(generateIonLaw());
    while (prob(75)) this.laws.push(generateIonLaw());
    const r = super.install(lawDatum, user);
    this.laws = [];
    return r;
  }
}

/** /obj/item/aiModule/core/freeformcore: a core law of the user's own */
export class FreeformCoreModule extends CoreModule {
  override type = "/obj/item/aiModule/core/freeformcore";
  override async attackSelf(user: Mob) {
    const targName = stripped(await prompts.text(user, "Freeform Law Entry", "Please enter a new core law for the AI.", settings.game.maxLawLen), settings.game.maxLawLen);
    if (!targName) return;
    this.laws[0] = targName;
    super.attackSelf(user);
  }
  override transmitInstructions(lawDatum: AiLaws, sender: Mob, overflow: boolean) {
    super.transmitInstructions(lawDatum, sender, overflow);
    return this.laws[0];
  }
}

// ---- Hacked ----
/**
 * /obj/item/aiModule/syndicate: a hacked law, shown above the ion laws. It does not tell the AI who uploaded it,
 * so it skips the base transmitInstructions().
 */
export class HackedModule extends AiModule {
  override type = "/obj/item/aiModule/syndicate";
  override async attackSelf(user: Mob) {
    const targName = stripped(await prompts.text(user, "Freeform Law Entry", "Please enter a new law for the AI.", settings.game.maxLawLen), settings.game.maxLawLen);
    if (!targName) return;
    this.laws[0] = targName;
    super.attackSelf(user);
  }
  override transmitInstructions(lawDatum: AiLaws, _sender: Mob, overflow: boolean) {
    const owner = lawDatum.owner;
    owner?.toChat("<span class='warning'>BZZZZT</span>");
    if (!overflow) target(lawDatum).addHackedLaw(this.laws[0]);
    else target(lawDatum).replaceRandomLaw(this.laws[0], [LAW_ION, LAW_HACKED, LAW_INHERENT, LAW_SUPPLIED]);
    return this.laws[0];
  }
}

// ---- Toy AI ----
/** /obj/item/aiModule/toyAI: a toy core that really uploads the ion law it shows. It doesn't report the uploader */
export class ToyAiModule extends AiModule {
  override type = "/obj/item/aiModule/toyAI";
  override transmitInstructions(lawDatum: AiLaws, _sender: Mob, overflow: boolean) {
    lawDatum.owner?.toChat("<span class='warning'>BZZZZT</span>");
    if (!overflow) target(lawDatum).addIonLaw(this.laws[0]);
    else target(lawDatum).replaceRandomLaw(this.laws[0], [LAW_ION, LAW_INHERENT, LAW_SUPPLIED]);
    return this.laws[0];
  }
  override attackSelf(user: Mob) {
    this.laws[0] = generateIonLaw();
    user.toChat(`<span class='notice'>You press the button on ${escapeHtml(this.name)}.</span>`);
    user.playSound("sound/machines/click.ogg", 20, true);
    (this.loc ?? user).visibleMessage?.(`<span class='warning'>${escapeHtml(this.laws[0])}</span>`);
  }
}

registerType("/obj/item/aiModule", AiModule);
registerType("/obj/item/aiModule/supplied", SuppliedModule);
registerType("/obj/item/aiModule/core", CoreModule);
registerType("/obj/item/aiModule/zeroth", ZerothModule);
registerType("/obj/item/aiModule/ion", IonModule);
registerType("/obj/item/aiModule/supplied/safeguard", SafeguardModule);
registerType("/obj/item/aiModule/zeroth/oneHuman", OneHumanModule);
registerType("/obj/item/aiModule/supplied/freeform", FreeformModule);
registerType("/obj/item/aiModule/remove", RemoveModule);
registerType("/obj/item/aiModule/reset", ResetModule);
registerType("/obj/item/aiModule/reset/purge", PurgeModule);
registerType("/obj/item/aiModule/core/full", FullCoreModule);
registerType("/obj/item/aiModule/core/full/asimov", AsimovModule);
registerType("/obj/item/aiModule/core/full/custom", CustomCoreModule);
registerType("/obj/item/aiModule/core/full/damaged", DamagedCoreModule);
registerType("/obj/item/aiModule/core/freeformcore", FreeformCoreModule);
registerType("/obj/item/aiModule/syndicate", HackedModule);
registerType("/obj/item/aiModule/toyAI", ToyAiModule);

// ---- the upload consoles ----

/** active_ais(): living AIs whose control isn't disabled */
export function activeAis(checkMind = false): AI[] {
  return [...world.mobs].filter((A): A is AI => A instanceof AI && A.stat !== Stat.Dead && !A.controlDisabled && (!checkMind || !!A.userkey));
}
/** active_free_borgs(): living cyborgs slaved to no AI, not shells and not emagged or scrambled */
export function activeFreeBorgs(): Cyborg[] {
  return [...world.mobs].filter((R): R is Cyborg => R instanceof Cyborg && !R.connectedAi && !R.shell && R.stat !== Stat.Dead && !R.emagged && !R.scrambledcodes);
}
/** input() in a list of mobs: their names, numbered if two share one */
async function chooseMob<T extends Mob>(user: Mob, title: string, mobs: T[]): Promise<T | null> {
  const seen = new Map<string, number>();
  const labels = mobs.map((m) => {
    const n = (seen.get(m.name) ?? 0) + 1;
    seen.set(m.name, n);
    return n > 1 ? `${m.name} (${n})` : m.name;
  });
  const picked = await prompts.choose(user, title, labels);
  const i = picked === null ? -1 : labels.indexOf(picked);
  return i >= 0 ? mobs[i] : null;
}
/** select_active_ai() */
export async function selectActiveAi(user: Mob | null): Promise<AI | null> {
  const ais = activeAis();
  if (!ais.length) return null;
  if (!user) return ais[Math.floor(Math.random() * ais.length)];
  return chooseMob(user, "AI signals detected:", ais);
}
/** select_active_free_borg() */
export async function selectActiveFreeBorg(user: Mob | null): Promise<Cyborg | null> {
  const borgs = activeFreeBorgs();
  if (!borgs.length) return null;
  if (!user) return borgs[Math.floor(Math.random() * borgs.length)];
  return chooseMob(user, "Unshackled cyborg signals detected:", borgs);
}

/** /obj/machinery/computer/upload */
export class UploadConsole extends Computer {
  override type = "/obj/machinery/computer/upload";
  /** current: the target of future law uploads */
  current: Silicon | null = null;
  override iconScreen = "command";
  override timeToScrewdrive = 6000;

  override initialize() {
    super.initialize();
    addGpsComponent(this, "Encrypted Upload Signal");
  }
  override destroy() {
    removeGpsComponent(this);
    super.destroy();
  }

  override attackHand(user: Mob): boolean {
    if (this.stat & (NOPOWER | BROKEN)) return false;
    void this.interact(user);
    return true;
  }
  async interact(_user: Mob): Promise<void> {}

  override attackBy(O: Item, user: Mob) {
    if (!(O instanceof AiModule)) return super.attackBy(O, user);
    if (this.stat & (NOPOWER | BROKEN | MAINT)) return true;
    const current = this.current;
    if (!current) {
      user.toChat("<span class='caution'>You haven't selected anything to transmit laws to!</span>");
      return true;
    }
    if (!this.canUploadTo(current)) {
      user.toChat(`<span class='caution'>Upload failed!</span> Check to make sure ${escapeHtml(current.name)} is functioning properly.`);
      this.current = null;
      return true;
    }
    const currentloc = current.getTurf();
    if (currentloc && user.z !== currentloc.z) {
      user.toChat(`<span class='caution'>Upload failed!</span> Unable to establish a connection to ${escapeHtml(current.name)}. You're too far away!`);
      this.current = null;
      return true;
    }
    O.install(current.laws, user);
    return true;
  }

  /** can_upload_to() */
  canUploadTo(S: Silicon): boolean {
    return !S.destroyed && S.stat !== Stat.Dead;
  }
}

/** /obj/machinery/computer/upload/ai */
export class AiUploadConsole extends UploadConsole {
  override type = "/obj/machinery/computer/upload/ai";
  override async interact(user: Mob) {
    this.current = await selectActiveAi(user);
    if (!this.current) user.toChat("<span class='caution'>No active AIs detected!</span>");
    else user.toChat(`${escapeHtml(this.current.name)} selected for law changes.`);
  }
  override canUploadTo(A: Silicon) {
    if (!(A instanceof AI)) return false;
    if (A.controlDisabled) return false;
    return super.canUploadTo(A);
  }
}

/** /obj/machinery/computer/upload/borg */
export class BorgUploadConsole extends UploadConsole {
  override type = "/obj/machinery/computer/upload/borg";
  override async interact(user: Mob) {
    this.current = await selectActiveFreeBorg(user);
    if (!this.current) user.toChat("<span class='caution'>No active unslaved cyborgs detected!</span>");
    else user.toChat(`${escapeHtml(this.current.name)} selected for law changes.`);
  }
  override canUploadTo(B: Silicon) {
    if (!(B instanceof Cyborg)) return false;
    if (B.scrambledcodes || B.emagged) return false;
    return super.canUploadTo(B);
  }
}

registerType("/obj/machinery/computer/upload", UploadConsole);
registerType("/obj/machinery/computer/upload/ai", AiUploadConsole);
registerType("/obj/machinery/computer/upload/borg", BorgUploadConsole);
