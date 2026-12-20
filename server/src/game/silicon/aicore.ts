// AI cores and intelliCards (game/objects/structures/ai_core.dm, game/objects/items/devices/aicard.dm).
// A core is built in stages: frame, circuit board, screwed in, five cables, a brain in an MMI (and any law boards
// for the new AI), two reinforced glass panes, and a screwdriver to connect the monitor, which turns the brain into
// an AI. Without a brain the finished core waits empty for a carded AI. Networked cores on AI start points let an
// AI join mid-round. An intelliCard carries an AI between cores, the integrity restorer, exosuits and APCs.
import { Circuitboard } from "../machinery/construction";
import type { StartLandmark } from "../effects/effects";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { AI, createAI } from "../mobs/silicon";
import { MMI } from "./mmi";
import { AiModule } from "./upload";
import { AiLaws, DEFAULT_AI_LAWID } from "./laws";
import type { Stack } from "../items/items";
import { prompts } from "../input";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { log, LogCategory } from "../../log";
import { rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";
import { sleep } from "../../engine/datum";

const e = escapeHtml;

/** transfer_ai() interactions */
export const AI_TRANS_TO_CARD = 1;
export const AI_TRANS_FROM_CARD = 2;
export const AI_MECH_HACK = 3;

/** Anything an AI can be carded into or out of implements this */
export interface AiTransferTarget {
  transferAi(interaction: number, user: Mob, AI: AI | null, card: Intellicard): void | Promise<void>;
}

/**
 * /atom/proc/transfer_ai(): the base refuses while the card is wiping its AI, then the target does its own part.
 * Returns false if the transfer was refused before reaching the target.
 */
export async function transferAi(target: Atom, interaction: number, user: Mob, ai: AI | null, card: Intellicard): Promise<boolean> {
  if (card.flush) {
    user.toChat("<span class='boldannounce'>ERROR</span>: AI flush is in progress, cannot execute transfer protocol.");
    return false;
  }
  const T = target as Atom & Partial<AiTransferTarget>;
  if (!T.transferAi) return false;
  await T.transferAi(interaction, user, ai, card);
  return true;
}

export const EMPTY_CORE = 0;
export const CIRCUIT_CORE = 1;
export const SCREWED_CORE = 2;
export const CABLED_CORE = 3;
export const GLASS_CORE = 4;
export const AI_READY_CORE = 5;

/** /obj/item/circuitboard/aicore */
export class AiCoreBoard extends Circuitboard {
  override type = "/obj/item/circuitboard/aicore";
  /** The backup battery, copied to and from the AI when carding so taking the core apart can't recharge it */
  battery = 200;
}

/** GLOB.latejoin_ai_cores */
export const latejoinAiCores = new Set<LatejoinAiCore>();

/** /obj/structure/AIcore */
export class AICore extends Structure implements AiTransferTarget {
  override type = "/obj/structure/AIcore";
  state = EMPTY_CORE;
  laws: AiLaws = new AiLaws();
  circuit: AiCoreBoard | null = null;
  brain: MMI | null = null;
  canDeconstruct = true;

  override initialize() {
    super.initialize();
    this.laws.setLawsConfig();
    this.updateIcon();
  }

  override handleAtomDel(A: Atom) {
    if (A === this.circuit) {
      this.circuit = null;
      if (this.state !== GLASS_CORE && this.state !== AI_READY_CORE) {
        this.state = EMPTY_CORE;
        this.updateIcon();
      }
    }
    if (A === this.brain) this.brain = null;
    super.handleAtomDel(A);
  }

  override destroy() {
    this.circuit?.qdel();
    this.circuit = null;
    this.brain?.qdel();
    this.brain = null;
    super.destroy();
  }

  override async attackBy(P: Item, user: Mob): Promise<boolean> {
    if (P.isTool("wrench")) {
      await this.defaultUnfastenWrench(user, P, 2000);
      return true;
    }
    if (!this.anchored) {
      if (P.isTool("welder") && this.canDeconstruct) {
        if (this.state !== EMPTY_CORE) return user.toChat("<span class='warning'>The core must be empty to deconstruct it!</span>"), true;
        if (!P.toolStartCheck(user, 0)) return true;
        user.toChat("<span class='notice'>You start to deconstruct the frame...</span>");
        if ((await P.useTool(this, user, 2000, 50)) && this.state === EMPTY_CORE) {
          user.toChat("<span class='notice'>You deconstruct the frame.</span>");
          this.deconstruct(true);
        }
        return true;
      }
      return super.attackBy(P, user);
    }
    switch (this.state) {
      case EMPTY_CORE:
        if (P instanceof AiCoreBoard) {
          if (!user.transferItemTo(P, this)) return true;
          this.playSound("sound/items/deconstruct.ogg", 50, true);
          user.toChat("<span class='notice'>You place the circuit board inside the frame.</span>");
          this.state = CIRCUIT_CORE;
          this.circuit = P;
          this.updateIcon();
          return true;
        }
        break;
      case CIRCUIT_CORE:
        if (P.isTool("screwdriver")) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You screw the circuit board into place.</span>");
          this.state = SCREWED_CORE;
          this.updateIcon();
          return true;
        }
        if (P.isTool("crowbar")) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You remove the circuit board.</span>");
          this.state = EMPTY_CORE;
          this.updateIcon();
          this.circuit?.forceMove(this.loc);
          this.circuit = null;
          return true;
        }
        break;
      case SCREWED_CORE:
        if (P.isTool("screwdriver") && this.circuit) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You unfasten the circuit board.</span>");
          this.state = CIRCUIT_CORE;
          this.updateIcon();
          return true;
        }
        if (P.isType("/obj/item/stack/cable_coil")) {
          const C = P as Stack;
          if (C.amount >= 5) {
            this.playSound("sound/items/deconstruct.ogg", 50, true);
            user.toChat("<span class='notice'>You start to add cables to the frame...</span>");
            if ((await user.doAfter(2000, this)) && this.state === SCREWED_CORE && C.use(5)) {
              user.toChat("<span class='notice'>You add cables to the frame.</span>");
              this.state = CABLED_CORE;
              this.updateIcon();
            }
          } else user.toChat("<span class='warning'>You need five lengths of cable to wire the AI core!</span>");
          return true;
        }
        break;
      case CABLED_CORE:
        if (P.isTool("wirecutter")) {
          if (this.brain) user.toChat(`<span class='warning'>Get that ${e(this.brain.name)} out of there first!</span>`);
          else {
            P.playToolSound(this);
            user.toChat("<span class='notice'>You remove the cables.</span>");
            this.state = SCREWED_CORE;
            this.updateIcon();
            world.spawn("/obj/item/stack/cable_coil", this.loc, { amount: 5 });
          }
          return true;
        }
        if (P.isType("/obj/item/stack/sheet/rglass")) {
          const G = P as Stack;
          if (G.amount >= 2) {
            this.playSound("sound/items/deconstruct.ogg", 50, true);
            user.toChat("<span class='notice'>You start to put in the glass panel...</span>");
            if ((await user.doAfter(2000, this)) && this.state === CABLED_CORE && G.use(2)) {
              user.toChat("<span class='notice'>You put in the glass panel.</span>");
              this.state = GLASS_CORE;
              this.updateIcon();
            }
          } else user.toChat("<span class='warning'>You need two sheets of reinforced glass to insert them into the AI core!</span>");
          return true;
        }
        if (P instanceof AiModule) {
          if (this.brain && this.brain.laws.id !== DEFAULT_AI_LAWID) return user.toChat(`<span class='warning'>The installed ${e(this.brain.name)} already has set laws!</span>`), true;
          P.install(this.laws, user);
          return true;
        }
        if (P instanceof MMI && !this.brain) {
          const M = P;
          const B = M.brainmob;
          if (!B) return user.toChat(`<span class='warning'>Sticking an empty ${e(M.name)} into the frame would sort of defeat the purpose!</span>`), true;
          if (B.stat === Stat.Dead) return user.toChat(`<span class='warning'>Sticking a dead ${e(M.name)} into the frame would sort of defeat the purpose!</span>`), true;
          if (!B.client) return user.toChat(`<span class='warning'>Sticking an inactive ${e(M.name)} into the frame would sort of defeat the purpose.</span>`), true;
          if (B.client.isRoleBanned("AI") && !this.destroyed && !user.destroyed && !M.destroyed && user.adjacent(this)) {
            if (!M.destroyed) user.toChat(`<span class='warning'>This ${e(M.name)} does not seem to fit!</span>`);
            return true;
          }
          if (!B.userkey) return user.toChat(`<span class='warning'>This ${e(M.name)} is mindless!</span>`), true;
          if (!user.transferItemTo(M, this)) return true;
          this.brain = M;
          user.toChat(`<span class='notice'>You add ${e(M.name)} to the frame.</span>`);
          this.updateIcon();
          return true;
        }
        if (P.isTool("crowbar") && this.brain) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You remove the brain.</span>");
          this.brain.forceMove(this.loc);
          this.brain = null;
          this.updateIcon();
          return true;
        }
        break;
      case GLASS_CORE:
        if (P.isTool("crowbar")) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You remove the glass panel.</span>");
          this.state = CABLED_CORE;
          this.updateIcon();
          world.spawn("/obj/item/stack/sheet/rglass", this.loc, { amount: 2 });
          return true;
        }
        if (P.isTool("screwdriver")) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You connect the monitor.</span>");
          if (this.brain) this.activate();
          else {
            this.state = AI_READY_CORE;
            this.updateIcon();
          }
          return true;
        }
        break;
      case AI_READY_CORE:
        // An intelliCard is handled by the card itself (its afterattack)
        if (P instanceof Intellicard) return false;
        if (P.isTool("screwdriver")) {
          P.playToolSound(this);
          user.toChat("<span class='notice'>You disconnect the monitor.</span>");
          this.state = GLASS_CORE;
          this.updateIcon();
          return true;
        }
        break;
    }
    return super.attackBy(P, user);
  }

  /** The screwdriver on a glassed core with a brain: the brain becomes the AI */
  activate() {
    const brain = this.brain;
    const B = brain?.brainmob;
    const T = this.getTurf();
    if (!brain || !B || !T) return;
    // Antagonists who become AIs lose their antagonist status, and servants of Ratvar stay only with Ratvar's laws
    world.events.emit("removeAntagForBorging", B);
    if (brain.laws.type !== "/datum/ai_laws/ratvar") world.events.emit("removeServantOfRatvar", B, true);
    const A = createAI(T, brain.overridesAicoreLaws ? brain.laws : this.laws, B);
    if (A && brain.forceReplaceAiName) A.name = A.realName = brain.replacementAiName();
    SSblackbox.recordFeedback(FeedbackType.Amount, "ais_created", 1);
    this.qdel();
  }

  override updateIconState() {
    switch (this.state) {
      case EMPTY_CORE: this.iconState = "0"; break;
      case CIRCUIT_CORE: this.iconState = "1"; break;
      case SCREWED_CORE: this.iconState = "2"; break;
      case CABLED_CORE: this.iconState = this.brain ? "3b" : "3"; break;
      case GLASS_CORE: this.iconState = "4"; break;
      case AI_READY_CORE: this.iconState = "ai-empty"; break;
    }
  }

  override deconstruct(_disassembled = true) {
    const T = this.loc;
    if (this.state === GLASS_CORE) world.spawn("/obj/item/stack/sheet/rglass", T, { amount: 2 });
    if (this.state >= CABLED_CORE) world.spawn("/obj/item/stack/cable_coil", T, { amount: 5 });
    if (this.circuit) {
      this.circuit.forceMove(T);
      this.circuit = null;
    }
    world.spawn("/obj/item/stack/sheet/plasteel", T, { amount: 4 });
    this.qdel();
  }

  /** transfer_ai(): a carded AI goes into a finished, empty core */
  transferAi(interaction: number, user: Mob, AI: AI | null, card: Intellicard) {
    if (this.state !== AI_READY_CORE) return;
    if (interaction === AI_TRANS_FROM_CARD && AI) {
      AI.controlDisabled = false;
      AI.radioEnabled = true;
      // It replaces the terminal
      AI.forceMove(this.loc);
      AI.toChat("You have been uploaded to a stationary terminal. Remote device connection restored.");
      user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${e(AI.name)} (${rand(1000, 9999)}.exe) installed and executed successfully. Local copy has been removed.`);
      card.AI = null;
      AI.battery = this.circuit?.battery ?? AI.battery;
      this.qdel();
    } else user.toChat("There is no AI loaded on this terminal!");
  }
}

/** /obj/structure/AIcore/deactivated: what an AI leaves behind when it is carded */
export class DeactivatedAICore extends AICore {
  override type = "/obj/structure/AIcore/deactivated";
  override state = AI_READY_CORE;
  override anchored = true;
  override initialize() {
    super.initialize();
    this.circuit = world.spawn<AiCoreBoard>("/obj/item/circuitboard/aicore", this);
  }
}

/** /obj/structure/AIcore/latejoin_inactive: a networked core an AI can be downloaded into mid-shift */
export class LatejoinAiCore extends AICore {
  override type = "/obj/structure/AIcore/latejoin_inactive";
  override canDeconstruct = false;
  override anchored = true;
  override state = AI_READY_CORE;
  available = true;
  safetyChecks = true;
  active = true;

  override initialize() {
    super.initialize();
    latejoinAiCores.add(this);
  }
  override destroy() {
    latejoinAiCores.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Its transmitter seems to be <b>${this.active ? "on" : "off"}</b>.`);
    l.push(`<span class='notice'>You could ${this.active ? "deactivate" : "activate"} it with a multitool.</span>`);
    return l;
  }
  /** is_available(): the safety checks stop AIs being downloaded into somewhere they would be killed on arrival */
  isAvailable() {
    if (!this.available) return false;
    if (!this.safetyChecks) return true;
    if (!this.active) return false;
    const T = this.getTurf();
    const A = T?.area as ({ blobAllowed?: boolean; powerEquip?: boolean } | undefined);
    if (!T || !A) return false;
    if (A.blobAllowed === false) return false;
    if (!A.powerEquip) return false;
    if (T.z !== world.stationZ) return false;
    if (!T.isType("/turf/open/floor")) return false;
    return true;
  }
  override async attackBy(P: Item, user: Mob): Promise<boolean> {
    if (P.isTool("multitool")) {
      this.active = !this.active;
      user.toChat(`You ${this.active ? "activate" : "deactivate"} ${e(this.name)}'s transmitters.`);
      return true;
    }
    return super.attackBy(P, user);
  }
}

/** /obj/effect/landmark/start/ai after_round_start(): unused AI start points get a networked core */
world.events.on("roundStart", () => {
  for (const L of world.atoms.values()) {
    if (!L.isType("/obj/effect/landmark/start/ai") || (L as StartLandmark).used) continue;
    if (!(L as StartLandmark).latejoinActive) continue;
    const T = L.getTurf();
    if (T) world.spawn("/obj/structure/AIcore/latejoin_inactive", T);
  }
});

/** The AI job's after_spawn() for a latejoin: the AI takes the place of an available networked core */
export function takeLatejoinCore(ai: AI): boolean {
  for (const P of latejoinAiCores) {
    if (!P.isAvailable()) continue;
    latejoinAiCores.delete(P);
    P.available = false;
    ai.forceMove(P.loc);
    P.qdel();
    return true;
  }
  return false;
}
/** special_check_latejoin(): an AI can only latejoin if a networked core is available */
export function latejoinCoreAvailable() {
  for (const P of latejoinAiCores) if (P.isAvailable()) return true;
  return false;
}

// ---- the intelliCard ----

/** /obj/item/aicard */
export class Intellicard extends Item implements UIHost {
  override type = "/obj/item/aicard";
  flush = false;
  AI: AI | null = null;
  uiKind = "browse";
  uiSize: [number, number] = [500, 500];

  /** The AI on the card, under the name other modules use */
  get ai(): AI | null {
    return this.AI;
  }
  set ai(v: AI | null) {
    this.AI = v;
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity || !target) return;
    if (this.AI) {
      // The AI is on the card, so the user wants to upload it
      const ai: AI = this.AI;
      log(LogCategory.Attack, `${user.userkey} uploaded ${ai.userkey}/${ai.name} with ${this.name} to ${target.name}`);
      await transferAi(target, AI_TRANS_FROM_CARD, user, ai, this);
    } else {
      // No AI on the card, so the user wants to download one
      await transferAi(target, AI_TRANS_TO_CARD, user, null, this);
      const carded = this.AI as AI | null;
      if (carded) log(LogCategory.Attack, `${user.userkey} carded ${carded.userkey}/${carded.name} with ${this.name}`);
    }
    // Whatever happened, the card's icon and name follow its state
    this.updateIcon();
  }

  /** update_icon(): the name and look follow the AI on it */
  override updateIcon() {
    const base = String(this.initialIconState());
    if (this.AI) {
      this.name = `${this.initialName()} - ${this.AI.name}`;
      this.iconState = this.AI.stat === Stat.Dead ? `${base}-404` : `${base}-full`;
      this.AI.cancelCamera();
    } else {
      this.name = this.initialName();
      this.iconState = base;
    }
    super.updateIcon();
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.AI && !this.AI.controlDisabled) o.push({ icon: this.icon, state: `${this.initialIconState()}-on` });
    return o;
  }
  private initialIconState() {
    return (this.constructor as typeof Intellicard).iconFor(this.type);
  }
  static iconFor(type: string) {
    return type === "/obj/item/aicard/aitater" ? "aitater" : type === "/obj/item/aicard/aispook" ? "aispook" : "aicard";
  }
  private initialName() {
    return this.type === "/obj/item/aicard/aitater" ? "intelliTater" : this.type === "/obj/item/aicard/aispook" ? "intelliLantern" : "intelliCard";
  }

  override attackSelf(user: Mob) {
    openUI(user, this);
  }
  /** hands_state: only while held */
  uiCanUse(user: Mob) {
    return this.loc === user && !user.incapacitated();
  }
  uiTitle() {
    return this.name;
  }
  /** ui_data(), drawn as the intellicard window */
  uiData() {
    const ai = this.AI;
    const btn = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='{}'>${label}</a>`;
    let html = "";
    if (ai) {
      html += `<h3>${e(ai.name)}</h3>`;
      html += `<b>Integrity:</b> ${Math.round((ai.health + 100) / 2)}%<br>`;
      html += ai.stat === Stat.Dead ? "<span class='bad'>Status: Offline</span><br>" : !ai.client ? "<span class='average'>Status: Braindead</span><br>" : "<span class='good'>Status: Online</span><br>";
      html += `<b>Laws:</b><br>${ai.laws.getLawList(true).join("<br>")}<br><br>`;
      html += `<b>Settings:</b><br>Wireless Activity: ${btn("wireless", ai.controlDisabled ? "Disabled" : "Enabled")}<br>`;
      html += `Subspace Radio: ${btn("radio", ai.radioEnabled ? "Enabled" : "Disabled")}<br>`;
      html += `<br>${btn("wipe", this.flush ? "Stop Wiping" : "Wipe")}${this.flush ? " <span class='bad'>Wipe in progress</span>" : ""}`;
    } else html += "Stored AI: <b>No AI detected.</b>";
    return { html };
  }
  /** ui_act() */
  async uiAct(user: Mob, action: string) {
    switch (action) {
      case "wipe":
        if (this.flush) this.flush = false;
        else {
          const confirm = await prompts.alert(user, "Are you sure you want to wipe this card's memory?", this.name, ["Yes", "No"]);
          if (confirm === "Yes" && this.loc === user) {
            this.flush = true;
            const ai = this.AI;
            if (ai && ai.loc === this) {
              ai.toChat("Your core files are being wiped!");
              this.updateIcon();
              while (ai.stat !== Stat.Dead && this.flush && ai.loc === this) {
                ai.adjustOxyLoss(1);
                ai.updateHealth();
                await sleep(500);
              }
            }
            this.flush = false;
          }
        }
        break;
      case "wireless":
        if (!this.AI) return false;
        this.AI.controlDisabled = !this.AI.controlDisabled;
        this.AI.toChat(`${e(this.name)}'s wireless port has been ${this.AI.controlDisabled ? "disabled" : "enabled"}!`);
        break;
      case "radio":
        if (!this.AI) return false;
        this.AI.radioEnabled = !this.AI.radioEnabled;
        this.AI.toChat(`Your Subspace Transceiver has been ${this.AI.radioEnabled ? "enabled" : "disabled"}!`);
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
}

registerType("/obj/item/circuitboard/aicore", AiCoreBoard);
registerType("/obj/structure/AIcore", AICore);
registerType("/obj/structure/AIcore/deactivated", DeactivatedAICore);
registerType("/obj/structure/AIcore/latejoin_inactive", LatejoinAiCore);
registerType("/obj/item/aicard", Intellicard);
