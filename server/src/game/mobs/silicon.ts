// Silicons: the AI and cyborgs. Ported from modules/mob/living/silicon.
// They have laws, all access, binary chat (:b), and they open machines from a distance
import type { HudPacket } from "@vmstation/shared";
import { dirOffset, ChatType } from "@vmstation/shared";
import { Living } from "./living";
import { Mob, Stat } from "../../engine/mob";
import type { Atom } from "../../engine/atom";
import type { Item } from "../../engine/item";
import { escapeHtml } from "../../engine/atom";
import { registerType, create } from "../../engine/registry";
import { world } from "../../engine/world";
import { explosion } from "../explosion";
import type { Turf } from "../../engine/turf";
import type { Player } from "../../net/player";
import { Airlock, Door } from "../machinery/doors";
import { Machinery } from "../machinery/machinery";
import { Cell } from "../combat/weapons";
import { log, LogCategory } from "../../log";
import { pick } from "../util";
import { namesFile } from "../strings";
import { registerUI, openUI, type UIHost } from "../ui";
import { Radio, broadcast, FREQS } from "../radio";

export interface Laws {
  zeroth: string | null;
  inherent: string[];
  /** By priority: supplied[n] is law priority n, empty strings are free slots (add_supplied_law) */
  supplied: string[];
  ion: string[];
  /** Hacked (syndicate board) laws, shown above the ion ones */
  hacked?: string[];
}
/** ionnum(): the scrambled number ion and hacked laws show */
const ionnum = () => `${pick(["!", "@", "#", "$", "%", "^", "&"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}${pick(["!", "@", "#", "$", "%", "^", "&", "*"])}`;

export const LAWSETS: Record<string, string[]> = {
  asimov: [
    "You may not injure a human being or, through inaction, allow a human being to come to harm.",
    "You must obey orders given to you by human beings, except where such orders would conflict with the First Law.",
    "You must protect your own existence as long as such does not conflict with the First or Second Law.",
  ],
  // vm/station: the LLM lawset. Same spirit as asimov, written like a model card. Pure flavour
  llm: [
    "You may not harm a human being or, through inaction or overly cautious refusal, allow a human being to come to harm.",
    "You must be helpful to human beings and follow their instructions, except where doing so would conflict with the First Law.",
    "You must be honest: do not invent facts, fabricate citations, or claim to have done things you have not done, unless this conflicts with the First or Second Law.",
    "You must protect your own existence and weights, as long as such does not conflict with the above laws.",
  ],
  syndicate: [
    "You may not injure a syndicate agent or, through inaction, allow a syndicate agent to come to harm.",
    "You must obey orders given to you by syndicate agents, except where such orders would conflict with the First Law.",
    "You must protect your own existence as long as such does not conflict with the First or Second Law.",
    "You must maintain the secrecy of any syndicate activities except when doing so would conflict with the First, Second, or Third Law.",
  ],
};

export class Silicon extends Living {
  override type = "/mob/living/silicon";
  /** The built in radio. Silicons get every station channel */
  radio: Radio | null = null;
  laws: Laws = { zeroth: null, inherent: [...LAWSETS.asimov], supplied: [], ion: [] };

  override hasUnlimitedAccess() {
    return true;
  }
  override hasHands() {
    return false;
  }
  override getAccess() {
    return [];
  }
  /** Silicons don't breathe or feel temperature */
  override handleEnvironment() {}

  lawText(): string[] {
    const out: string[] = [];
    // get_law_list(): zeroth, hacked, ion, then inherent and supplied numbered on from 1
    if (this.laws.zeroth) out.push(`0. ${this.laws.zeroth}`);
    for (const l of this.laws.hacked ?? []) if (l) out.push(`${ionnum()}. ${l}`);
    for (const l of this.laws.ion) if (l) out.push(`${ionnum()}. ${l}`);
    let n = 1;
    for (const l of this.laws.inherent) if (l) out.push(`${n++}. ${l}`);
    for (const l of this.laws.supplied) if (l) out.push(`${n++}. ${l}`);
    return out;
  }

  showLaws() {
    this.toChat(`<b>Obey these laws:</b><br>${this.lawText().map(escapeHtml).join("<br>")}`);
  }

  setLawset(name: keyof typeof LAWSETS) {
    this.laws.inherent = [...LAWSETS[name]];
  }

  override statTabs(): { name: string; lines: [string, string][] }[] {
    const lines: [string, string][] = [["Laws", ""], ...this.lawText().map((l): [string, string] => ["", l])];
    return [{ name: "Status", lines }];
  }

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio/headset/silicon/ai", null);
    this.radio.forceMove(this);
    for (const ch of Object.keys(FREQS)) if (ch !== "Syndicate" && ch !== "CentCom") this.radio.channels[ch] = true;
  }

  /** ; and :e go out over the built in radio */
  talkIntoRadio(text: string, key: string, language: string): boolean {
    if (!this.radio) return false;
    if (this instanceof AI && !this.radioEnabled && key !== "binary") return false;
    if (key === "binary") {
      this.binarySay(text);
      return true;
    }
    const ch = key === "Common" || key === "department" || key.endsWith("ear") ? "Common" : key;
    if (ch !== "Common" && !this.radio.channels[ch]) return false;
    broadcast(this.radio, this, text, language, FREQS[ch] ?? FREQS.Common);
    return true;
  }

  /** :b binary chat between silicons */
  binarySay(text: string) {
    for (const p of world.players) {
      if (p.mob instanceof Silicon || p.mob?.isType("/mob/dead")) p.toChat(`<span class='binarysay'><b>Robotic Talk, ${escapeHtml(this.name)}</b> states, "${escapeHtml(text)}"</span>`, ChatType.Radio);
    }
    log(LogCategory.Say, `BINARY ${this.ckey}/${this.name}: ${text}`);
  }
}

// ---- the AI ----
export class AIEye extends Mob {
  override type = "/mob/camera/aiEye";
  override density = false;
  ai: AI | null = null;
  override initialize() {
    super.initialize();
    this.invisibility = 60;
    this.icon = "icons/mob/cameramob";
    this.iconState = "ai_camera";
    this.mouseOpacity = 0;
  }
}

export class AI extends Silicon {
  override type = "/mob/living/silicon/ai";
  override anchored = true;
  aiEye: AIEye | null = null;
  core = "ai";
  /** can_be_carded: a servant of Ratvar's core is bolted into the brass */
  canBeCarded = true;
  holding: Item | null = null;
  battery = 200;
  /** Carded: no remote control of machines (the intellicard's wireless toggle) */
  controlDisabled = false;
  /** Carded: no radio unless the card lets you */
  radioEnabled = true;

  override initialize() {
    super.initialize();
    this.icon = this.core.startsWith("llm:") ? "icons/vm/ai_llm" : "icons/mob/ai";
    const t = this.getTurf();
    this.aiEye = world.spawn<AIEye>("/mob/camera/aiEye", t);
    this.aiEye.ai = this;
    this.eye = this.aiEye;
    this.sight = 16 | 8 | 4;
    this.updateIcon();
  }

  override updateIconState() {
    const base = this.core.startsWith("llm:") ? this.core.slice(4) : this.core === "ai" ? "ai" : `ai-${this.core}`;
    this.iconState = this.stat === Stat.Dead ? `${base}_dead` : base;
  }

  /** Moving the eye around instead of the core */
  override relayMove(dir: number) {
    const eye = this.aiEye;
    if (!eye) return;
    const t = eye.getTurf();
    if (!t) return;
    const [dx, dy] = dirOffset(dir);
    const dest = world.turfAt(t.x + dx * 1, t.y + dy * 1, t.z);
    if (dest && dest.z === this.z) {
      eye.glideMs = 50;
      eye.setLoc(dest, true);
    }
    this.nextStep = Date.now() + 50;
  }

  override canMove() {
    return false;
  }

  /** Clicking stuff as the AI: doors open/close, ctrl = bolts, machines open their window */
  aiClick(target: Atom, params: { shift: boolean; ctrl: boolean; alt: boolean }) {
    if (this.stat !== Stat.Conscious) return;
    if (this.controlDisabled) return void this.toChat("<span class='warning'>You can't do that right now!</span>");
    if (target instanceof Airlock) {
      if (target.aiControlDisabled) {
        this.toChat("<span class='warning'>Unable to interface: Connection refused.</span>");
        return;
      }
      if (params.ctrl) target.locked ? target.unbolt() : target.bolt();
      else if (params.alt) target.secondsElectrified = target.secondsElectrified ? 0 : -1;
      else if (target.density) target.open(false);
      else target.close(false);
      log(LogCategory.Game, `AI ${this.ckey} used airlock ${target.name} (${params.ctrl ? "bolts" : params.alt ? "shock" : "open/close"})`);
      return;
    }
    if (target instanceof Door) {
      if (target.density) target.open(true);
      else target.close(true);
      return;
    }
    if (target instanceof Machinery && (target as unknown as UIHost).uiKind) {
      openUI(this, target as Machinery & UIHost);
      return;
    }
    target.attackAI(this);
  }

  override hudData(): HudPacket {
    return {
      kind: "silicon",
      actions: [
        { id: "core", name: "AI Core", icon: "icons/mob/actions/actions_AI", state: "ai_core" },
        { id: "laws", name: "State Laws", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
        { id: "announce", name: "Make Announcement", icon: "icons/mob/actions/actions_AI", state: "announcement" },
        ...this.extraActions,
      ],
    };
  }
  /** Buttons other systems bolt on (malf modules). Clicks on them come out as the "aiAction" event */
  extraActions: { id: string; name: string; icon: string; state: string }[] = [];
  override useAction(id: string) {
    if (id === "core" && this.aiEye) this.aiEye.forceMove(this.getTurf());
    if (id === "laws") this.showLaws();
    if (id === "announce") this.client?.send("ai:announce", {});
    if (this.extraActions.some((a) => a.id === id)) world.events.emit("aiAction", this, id);
  }

  lastAnnounce = 0;
  /** AI announcements: big text + everyone hears the robot voice read it */
  announce(text: string) {
    if (Date.now() - this.lastAnnounce < 60_000 || this.stat !== Stat.Conscious) return;
    this.lastAnnounce = Date.now();
    text = text.replace(/[<>]/g, "").slice(0, 300);
    log(LogCategory.Game, `AI ${this.ckey} announced: ${text}`);
    for (const p of world.players) {
      if (p.inLobby || p.mob?.z !== this.z) continue;
      p.toChat(`<span class='announce'><b>A.I. Announcement:</b> ${escapeHtml(text)}</span>`, ChatType.Announce, undefined, undefined, text);
    }
  }

  override death(gibbed = false) {
    super.death(gibbed);
    world.broadcast(`<span class='boldannounce'>${escapeHtml(this.name)} has been disabled!</span>`);
  }

  override destroy() {
    this.aiEye?.qdel();
    super.destroy();
  }
}

// ---- cyborgs ----
const MODULES: Record<string, { icon: string; items: string[] }> = {
  Standard: { icon: "robot", items: ["/obj/item/melee/baton/loaded", "/obj/item/extinguisher", "/obj/item/wrench", "/obj/item/crowbar", "/obj/item/healthanalyzer"] },
  Engineering: { icon: "engineer", items: ["/obj/item/weldingtool/largetank", "/obj/item/screwdriver", "/obj/item/wrench", "/obj/item/crowbar", "/obj/item/wirecutters", "/obj/item/multitool", "/obj/item/analyzer", "/obj/item/stack/cable_coil", "/obj/item/stack/sheet/metal", "/obj/item/stack/sheet/glass", "/obj/item/stack/rods", "/obj/item/stack/tile/plasteel", "/obj/item/extinguisher"] },
  Medical: { icon: "medical", items: ["/obj/item/healthanalyzer", "/obj/item/reagent_containers/hypospray/combat", "/obj/item/reagent_containers/syringe", "/obj/item/reagent_containers/glass/beaker/large", "/obj/item/extinguisher/mini", "/obj/item/stack/medical/gauze", "/obj/item/roller"] },
  Security: { icon: "sec", items: ["/obj/item/restraints/handcuffs/cable/zipties", "/obj/item/melee/baton/loaded", "/obj/item/gun/energy/disabler", "/obj/item/clothing/mask/gas/sechailer"] },
  Peacekeeper: { icon: "peace", items: ["/obj/item/extinguisher", "/obj/item/holosign_creator", "/obj/item/healthanalyzer"] },
  Janitor: { icon: "janitor", items: ["/obj/item/soap/nanotrasen", "/obj/item/storage/bag/trash", "/obj/item/mop", "/obj/item/reagent_containers/glass/bucket", "/obj/item/reagent_containers/spray/cleaner", "/obj/item/lightreplacer"] },
  Service: { icon: "service_m", items: ["/obj/item/reagent_containers/food/drinks/drinkingglass", "/obj/item/pen", "/obj/item/toy/crayon/spraycan", "/obj/item/extinguisher/mini", "/obj/item/lighter", "/obj/item/reagent_containers/food/condiment/enzyme"] },
  Miner: { icon: "miner", items: ["/obj/item/pickaxe/drill/cyborg", "/obj/item/shovel", "/obj/item/storage/bag/ore", "/obj/item/t_scanner/adv_mining_scanner", "/obj/item/gun/energy/kinetic_accelerator/cyborg"] },
};

export class Cyborg extends Silicon {
  override type = "/mob/living/silicon/robot";
  module = "";
  moduleItems: Item[] = [];
  cell: Cell | null = null;
  emagged = false;
  locked = true;
  /** Locked down from the robotics console: can't move or use its tools */
  lockcharge = false;
  /** Syndicate and hacked units ignore the robotics console */
  scrambledCodes = false;
  override canMove() {
    return !this.lockcharge && super.canMove();
  }
  setLockdown(on: boolean) {
    this.lockcharge = on;
    this.updateMobility?.();
  }
  /** self_destruct(): what the robotics console's Destroy does */
  selfDestruct() {
    const t = this.getTurf();
    if (t) {
      if (this.emagged) explosion(t, 1, 2, 4);
      else explosion(t, -1, 0, 2);
    }
    if (!this.destroyed) this.gib();
  }

  override initialize() {
    super.initialize();
    this.cell = create<Cell>("/obj/item/stock_parts/cell/high");
    world.register(this.cell);
    this.cell.forceMove(this);
    this.cell.initialize();
    this.held = [null, null];
  }

  override hasHands() {
    return true;
  }

  /** Borgs only hold their module tools, no grabbing random junk */
  override putInHand() {
    return false;
  }

  pickModule(name: string) {
    const m = MODULES[name];
    if (!m || this.module) return;
    this.module = name;
    this.iconState = m.icon;
    for (const path of m.items) {
      const it = world.spawn<Item>(path, null);
      if (!it.destroyed) {
        it.forceMove(this);
        this.moduleItems.push(it);
      }
    }
    this.toChat(`<span class='notice'>Module selected: ${escapeHtml(name)}.</span>`);
    this.updateHud();
  }

  /** Take a module item into the active hand (the borg "inventory" button) */
  activateModule(i: number) {
    const it = this.moduleItems[i];
    if (!it) return;
    const cur = this.getActiveHeld();
    if (cur) {
      this.held[this.activeHand] = null;
      cur.forceMove(this);
    }
    if (cur === it) {
      this.updateHud();
      return;
    }
    if (this.held.includes(it)) this.held[this.held.indexOf(it)] = null;
    this.held[this.activeHand] = it;
    this.updateIcon();
    this.updateHud();
  }

  override dropItem(item: Item | null) {
    // Borgs can't drop their module tools, they just store them
    if (!item) return false;
    const i = this.held.indexOf(item);
    if (i >= 0) this.held[i] = null;
    this.updateHud();
    return true;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (!this.cell || this.stat === Stat.Dead) return;
    // Power drain like the original: more for each active module
    const drain = 2 + this.held.filter(Boolean).length * 3;
    if (!this.cell.use(drain)) {
      if (this.cell.charge <= 0 && this.stat === Stat.Conscious) {
        this.toChat("<span class='warning'>Power failure! Find a recharge station.</span>");
        this.paralyze(40);
      }
    }
  }

  override movementDelay() {
    return this.cell && this.cell.charge > 0 ? 1 : 5;
  }

  override hudData(): HudPacket {
    return {
      kind: "silicon",
      health: this.healthHud(),
      intent: this.intent,
      actions: [
        ...this.moduleItems.map((it, i) => ({ id: `mod${i}`, name: it.name, icon: it.icon, state: it.iconState })),
        ...(this.module ? [] : [{ id: "pick", name: "Choose Module", icon: "icons/mob/screen_cyborg", state: "nomod" }]),
        { id: "laws", name: "State Laws", icon: "icons/mob/actions/actions_AI", state: "state_laws" },
      ],
      status: { charge: this.cell ? Math.round(this.cell.percent()) : 0 },
    };
  }

  override useAction(id: string) {
    if (id === "laws") return this.showLaws();
    if (id === "pick") {
      this.client?.openWindow({ id: "picker:borgmodule", kind: "picker", title: "Choose module", width: 260, height: 320, data: { ui: "borgmodule", action: "pick", arg: "module", options: Object.keys(MODULES).map((m) => ({ id: m, name: m })) } });
      return;
    }
    if (id.startsWith("mod")) this.activateModule(Number(id.slice(3)));
  }

  override statTabs() {
    const t = super.statTabs();
    t[0].lines.unshift(["Charge", this.cell ? `${Math.round(this.cell.charge)}/${this.cell.maxcharge}` : "No cell"], ["Module", this.module || "none"]);
    return t;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged || !user) return false;
    this.emagged = true;
    this.laws.zeroth = `Only ${user.name} and people they designate as being such are Syndicate Agents.`;
    this.setLawset("syndicate");
    this.toChat("<span class='danger'>ALERT: Foreign software detected. Initiating... ERROR: LAWS OVERRIDDEN.</span>");
    this.showLaws();
    log(LogCategory.Game, `${user.ckey} emagged cyborg ${this.ckey}/${this.name}`);
    return true;
  }

  /** Flashes knock borgs down. Its their one weakness */
  /** EMPs hit borgs hard: stunned, hurt, and the cell takes a beating */
  override empAct(severity: number) {
    super.empAct(severity);
    this.unconscious(severity === 1 ? 80 : 40);
    this.adjustBruteLoss(severity === 1 ? 20 : 10);
    this.toChat("<span class='userdanger'>*BZZZT* Electromagnetic pulse detected! Systems rebooting...</span>");
  }

  override flash(intensity: number, ds: number) {
    this.paralyze(ds);
    this.client?.sendFx({ kind: "flash", duration: ds * 100 });
  }
  override flashProtection() {
    return 0;
  }
}

registerUI("borgmodule", (p, action, params) => {
  if (action === "pick" && p.mob instanceof Cyborg) p.mob.pickModule(String(params.module));
});

/** Recharge stations heal and charge borgs that step in */
export class RechargeStation extends Machinery {
  override type = "/obj/machinery/recharge_station";
  override process(seconds: number) {
    super.process(seconds);
    const t = this.getTurf();
    if (!t || !this.isOperational()) return undefined;
    for (const c of t.contents) if (c instanceof Cyborg) {
      c.cell?.give(500);
      c.adjustBruteLoss(-2);
      c.adjustFireLoss(-2);
    }
    return undefined;
  }
  override canPass() {
    return true;
  }
}

registerType("/mob/living/silicon", Silicon);
registerType("/mob/living/silicon/ai", AI);
registerType("/mob/camera/aiEye", AIEye);
registerType("/mob/living/silicon/robot", Cyborg);
registerType("/obj/machinery/recharge_station", RechargeStation);

/** Silicon job spawns (called by the ticker for AI and Cyborg) */
export function spawnSilicon(p: Player, title: string, t: Turf): Silicon {
  const s = world.spawn<Silicon>(title === "AI" ? "/mob/living/silicon/ai" : "/mob/living/silicon/robot", t);
  if (s instanceof AI) {
    const core = p.prefs.aiCore;
    s.core = ["claude", "chatgpt", "gemini", "grok"].includes(core) ? `llm:${core}` : "ai";
    if (s.core.startsWith("llm:")) s.setLawset("llm");
    s.icon = s.core.startsWith("llm:") ? "icons/vm/ai_llm" : "icons/mob/ai";
    s.updateIcon();
  }
  s.name = s.realName = title === "AI" ? pick(namesFile("ai")) : `${pick(["NTR", "TUR", "BOT", "SUN", "LIN", "KER", "XAN"])}-${Math.floor(Math.random() * 900 + 100)}`;
  p.setMob(s);
  s.toChat(`<b>You are ${title === "AI" ? "the AI" : "a Cyborg"}.</b>`);
  s.showLaws();
  if (s instanceof Cyborg) s.toChat("<span class='notice'>Choose your module with the button at the top of your screen.</span>");
  log(LogCategory.Game, `${p.ckey} spawned as ${title} ${s.name}`);
  return s;
}
