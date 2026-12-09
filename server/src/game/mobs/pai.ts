// Personal AIs (silicon/pai): a ghost volunteers a personality (SSpai), which is downloaded into a pAI card. The
// pAI imprints on a master, spends its RAM on software through the pAI OS window, and can project a small
// holographic chassis to walk around in.
import { MobHolder } from "./drone";
import { globalProc } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat, Intent, NODROP, inRange, type ClickParams } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import type { Movable } from "../../engine/movable";
import { Item, SuicideDamage } from "../../engine/item";
import { registerType } from "../../engine/registry";
import type { HudPacket } from "@vmstation/shared";
import { SSfastprocess } from "../../controllers/subsystems";
import { Silicon, AI } from "./silicon";
import { Living } from "./living";
import { Carbon, Human } from "./human";
import { Observer } from "./observer";
import { AiLaws } from "../silicon/laws";
import { Door } from "../machinery/doors";
import { Machinery } from "../machinery/machinery";
import type { Newscaster } from "../machinery/newscaster";
import { dataCore, findRecord, sortRecord, type DataRecord } from "../datacore";
import { HealthAnalyzer } from "../medical/medical";
import { IntegratedSignaler, sanitizeFrequency, formatFrequency, MIN_FREE_FREQ, MAX_FREE_FREQ } from "../items/integrated_signaler";
import type { PianoSynth } from "../items/instruments";
import { Pda } from "../items/items";
import { EncryptionKey, type Radio } from "../radio";
import { HudType } from "../huds";
import type { SiliconCamera } from "../items/photography";
import { airOf } from "../atmos/air";
import { GASES, T0C } from "../atmos/gas";
import { getDNA, hasDNA } from "../genetics/dna";
import { SSticker } from "../ticker";
import { openUI, registerUI } from "../ui";
import { prompts } from "../input";
import { mindOf } from "../mind";
import { saveAll } from "../preferences";
import { namesFile } from "../strings";
import { pick, pTheir, pTheyre, pThey } from "../util";
import type { Player } from "../../net/player";

/** ROLE_PAI: the be_special preference ghosts set to hear about pAI requests */
const ROLE_PAI = "pAI";
/** MAX_NAME_LEN / MAX_MESSAGE_LEN */
const MAX_NAME_LEN = 42;
const MAX_MESSAGE_LEN = 1024;
/** OXYLOSS: the suicide is suffocation */
const OXYLOSS = 1 << 3;

/** available_software: what a pAI can download, and its cost in RAM */
const AVAILABLE_SOFTWARE: ReadonlyMap<string, number> = new Map([
  ["crew manifest", 5],
  ["digital messenger", 5],
  ["atmosphere sensor", 5],
  ["photography module", 5],
  ["remote signaller", 10],
  ["medical records", 10],
  ["security records", 10],
  ["camera zoom", 10],
  ["host scan", 10],
  ["medical HUD", 20],
  ["security HUD", 20],
  ["loudness booster", 20],
  ["newscaster", 20],
  ["door jack", 25],
  ["encryption keys", 25],
  ["universal translator", 35],
]);

/** The pAI card's screen faces, in the order setEmotion() numbers them */
const EMOTIONS = ["Happy", "Cat", "Extremely Happy", "Face", "Laugh", "Off", "Sad", "Angry", "What"] as const;
const EMOTION_OVERLAYS = ["pai-happy", "pai-cat", "pai-extremely-happy", "pai-face", "pai-laugh", "pai-off", "pai-sad", "pai-angry", "pai-what", "pai-null"];

/** The HUD buttons (hud/pai.dm), with the software each one needs */
const PAI_BUTTONS: { id: string; name: string; icon: string; state: string; software?: string }[] = [
  { id: "software", name: "Software Interface", icon: "icons/mob/screen_pai", state: "pai" },
  { id: "shell", name: "Toggle Holoform", icon: "icons/mob/screen_pai", state: "pai_holoform" },
  { id: "chassis", name: "Holochassis Appearance Composite", icon: "icons/mob/screen_pai", state: "pai_chassis" },
  { id: "rest", name: "Rest", icon: "icons/mob/screen_pai", state: "pai_rest" },
  { id: "light", name: "Toggle Integrated Lights", icon: "icons/mob/screen_pai", state: "light" },
  { id: "newscaster", name: "pAI Newscaster", icon: "icons/mob/screen_pai", state: "newscaster", software: "newscaster" },
  { id: "host_monitor", name: "Host Health Scan", icon: "icons/mob/screen_pai", state: "host_monitor", software: "host scan" },
  { id: "crew_manifest", name: "Crew Manifest", icon: "icons/mob/screen_pai", state: "manifest", software: "crew manifest" },
  { id: "state_laws", name: "State Laws", icon: "icons/mob/screen_pai", state: "state_laws" },
  { id: "pda_msg_send", name: "PDA - Send Message", icon: "icons/mob/screen_pai", state: "pda_send", software: "digital messenger" },
  { id: "pda_msg_show", name: "PDA - Show Message Log", icon: "icons/mob/screen_pai", state: "pda_receive", software: "digital messenger" },
  { id: "image_take", name: "Take Image", icon: "icons/mob/screen_pai", state: "take_picture", software: "photography module" },
  { id: "image_view", name: "View Images", icon: "icons/mob/screen_pai", state: "view_images", software: "photography module" },
  { id: "radio", name: "radio", icon: "icons/mob/screen_cyborg", state: "radio" },
];
const PAI_MISSING_SOFTWARE_MESSAGE = "<span class='warning'>You must download the required software to use this.</span>";

/** A link in one of the pAI's browse windows; the parameters come back as the original's href list */
function topicLink(label: string, params: Record<string, unknown>) {
  return `<a href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</a>`;
}
const link = topicLink;

/** The turf distance between two atoms, wherever they're held */
function turfDist(a: Atom, b: Atom) {
  const ta = a.getTurf(), tb = b.getTurf();
  if (!ta || !tb || ta.z !== tb.z) return Infinity;
  return Math.max(Math.abs(ta.x - tb.x), Math.abs(ta.y - tb.y));
}

/** The data cable a pAI extends for its door jack */
export class PaiCable extends Item {
  override type = "/obj/item/pai_cable";
  machine: Machinery | null = null;

  /** plugin(): jacked into a data port on a machine */
  plugin(M: Machinery, user: Mob) {
    if (!user.transferItemTo(this, M)) return;
    user.visibleMessage(`${e(user.name)} inserts ${e(this.name)} into a data port on ${e(M.name)}.`, `<span class='notice'>You insert ${e(this.name)} into a data port on ${e(M.name)}.</span>`, "<span class='italics'>You hear the satisfying click of a wire jack fastening into place.</span>");
    this.machine = M;
  }
}

export class PaiCard extends Item {
  override type = "/obj/item/paicard";
  pai: Pai | null = null;
  /** The face on the card's screen */
  private screenOverlays: string[] = ["pai-off"];

  override initialize() {
    super.initialize();
    paiCardList.add(this);
    this.updateIcon();
  }

  /** Destroying the card takes the pAI with it, so nobody throws their friend into the singularity to respawn */
  override destroy() {
    paiCardList.delete(this);
    const pai = this.pai;
    if (pai && !pai.destroyed) pai.qdel();
    super.destroy();
  }

  override buildOverlays() {
    return this.screenOverlays.map((state, i) => ({ icon: this.icon, state, layer: 0.1 + i * 0.01 }));
  }

  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is staring sadly at ${e(this.name)}! ${pThey(user, true)} can't keep living without real human intimacy!</span>`);
    return SuicideDamage.Oxy;
  }

  override attackSelf(user: Mob) {
    if (turfDist(this, user) > 1) return;
    const link = (label: string, params: Record<string, unknown>) => topicLink(label, { ...params, card: this.id });
    let dat = "<TT><B>Personal AI Device</B><BR>";
    const pai = this.pai;
    if (pai) {
      if (!pai.masterDna || !pai.master) dat += `${link("Imprint Master DNA", { setdna: 1 })}<br>`;
      dat += `Installed Personality: ${e(pai.name)}<br>`;
      dat += `Prime directive: <br>${e(pai.laws.zeroth ?? "")}<br>`;
      for (const slaws of pai.laws.supplied) dat += `Additional directives: <br>${e(slaws)}<br>`;
      dat += `${link("Configure Directives", { setlaws: 1 })}<br>`;
      dat += "<br>";
      dat += "<h3>Device Settings</h3><br>";
      dat += "<b>Radio Uplink</b><br>";
      if (pai.radio) {
        dat += `Transmit: ${link(`[${pai.canTransmit ? "Disable" : "Enable"} Radio Transmission]`, { toggle_transmit: 1 })}<br>`;
        dat += `Receive: ${link(`[${pai.canReceive ? "Disable" : "Enable"} Radio Reception]`, { toggle_receive: 1 })}<br>`;
      } else {
        dat += "<font color=red><i>Radio firmware not loaded. Please install a pAI personality to load firmware.</i></font><br>";
      }
      if (user instanceof Human && (user.realName === pai.master || (hasDNA(user) && getDNA(user).uniqueEnzymes === pai.masterDna))) {
        dat += `${link(`[${pai.canholo ? "Disable" : "Enable"} holomatrix projectors]`, { toggle_holo: 1 })}<br>`;
      }
      dat += `${link("[Wipe current pAI personality]", { wipe: 1 })}<br>`;
    } else {
      dat += "No personality installed.<br>";
      dat += "Searching for a personality... Press view available personalities to notify potential candidates.";
      dat += `${link("[View available personalities]", { request: 1 })}<br>`;
    }
    user.client?.openWindow({ id: `paicard:${this.id}`, kind: "browse", title: "Personal AI Device", width: 400, height: 400, data: { html: dat } });
  }

  /** Topic() */
  async topic(user: Mob, href: Record<string, unknown>) {
    if (user.stat) return;
    if (href.request) findPai(this, user);
    const pai = this.pai;
    if (pai) {
      if (this.loc !== user) return;
      if (href.setdna) {
        if (pai.masterDna) return;
        if (!(user instanceof Carbon) || !hasDNA(user)) user.toChat("<span class='warning'>You don't have any DNA, or your DNA is incompatible with this device!</span>");
        else {
          pai.master = user.realName;
          pai.masterDna = getDNA(user).uniqueEnzymes;
          pai.toChat("<span class='notice'>You have been bound to a new master.</span>");
          pai.emittersemicd = false;
        }
      }
      if (href.wipe) {
        const confirm = await prompts.choose(user, "Are you CERTAIN you wish to delete the current personality? This action cannot be undone.", ["Yes", "No"]);
        if (confirm === "Yes" && this.pai) {
          const p = this.pai;
          p.toChat("<span class='warning'>You feel yourself slipping away from reality.</span>");
          p.toChat("<span class='danger'>Byte by byte you lose your sense of self.</span>");
          p.toChat("<span class='userdanger'>Your mental faculties leave you.</span>");
          p.toChat("<span class='rose'>oblivion... </span>");
          p.qdel();
        }
      }
      if (href.toggle_transmit || href.toggle_receive) {
        // It can't be both, so if it's not transmitting it must be receiving
        const transmitting = !!href.toggle_transmit;
        if (transmitting) pai.canTransmit = !pai.canTransmit;
        else {
          pai.canReceive = !pai.canReceive;
          if (pai.radio) pai.radio.listening = pai.canReceive;
        }
        const enabled = transmitting ? pai.canTransmit : pai.canReceive;
        user.toChat(`<span class='warning'>You ${enabled ? "enable" : "disable"} your pAI's ${transmitting ? "outgoing" : "incoming"} radio transmissions!</span>`);
        pai.toChat(`<span class='warning'>Your owner has ${enabled ? "enabled" : "disabled"} your ${transmitting ? "outgoing" : "incoming"} radio transmissions!</span>`);
      }
      if (href.setlaws) {
        const text = await prompts.text(user, "pAI Directive Configuration", "Enter any additional directives you would like your pAI personality to follow. Note that these directives will not override the personality's allegiance to its imprinted master. Conflicting directives will be ignored.", MAX_MESSAGE_LEN);
        const newlaws = text?.replace(/[<>]/g, "").slice(0, MAX_MESSAGE_LEN - 1);
        if (newlaws && this.pai) this.pai.addSuppliedLaw(0, newlaws);
      }
      if (href.toggle_holo) {
        if (pai.canholo) {
          pai.toChat("<span class='userdanger'>Your owner has disabled your holomatrix projectors!</span>");
          pai.canholo = false;
          user.toChat("<span class='warning'>You disable your pAI's holomatrix!</span>");
        } else {
          pai.toChat("<span class='boldnotice'>Your owner has enabled your holomatrix projectors!</span>");
          pai.canholo = true;
          user.toChat("<span class='notice'>You enable your pAI's holomatrix!</span>");
        }
      }
    }
    this.attackSelf(user);
  }

  /** The encryption key ports, once the pAI has activated them */
  override attackBy(W: Item, user: Mob) {
    const pai = this.pai;
    if (pai?.encryptmod && pai.radio && (W.isTool("screwdriver") || W instanceof EncryptionKey)) {
      if (W.isTool("screwdriver")) pai.radio.screwdriverAct(user, W);
      else pai.radio.attackBy(W, user);
      return true;
    }
    user.toChat("Encryption Key ports not configured.");
    return true;
  }

  /** setPersonality() */
  setPersonality(personality: Pai) {
    this.pai = personality;
    this.screenOverlays.push("pai-null");
    this.updateIcon();
    this.playSound("sound/effects/pai_boot.ogg", 50, true, -1);
    this.audibleMessage(`${e(this.name)} plays a cheerful startup noise!`);
  }

  /** setEmotion(): 1 through 10, the faces on the screen */
  setEmotion(emotion: number) {
    if (!this.pai) return;
    const state = EMOTION_OVERLAYS[emotion - 1];
    this.screenOverlays = state ? [state] : [];
    this.updateIcon();
  }

  /** The pAI left the card: its screen goes dark */
  clearPersonality() {
    this.pai = null;
    this.screenOverlays = ["pai-off"];
    this.updateIcon();
  }

  /** alertUpdate(): a new personality was submitted */
  alertUpdate() {
    this.audibleMessage(`<span class='info'>${e(this.name)} flashes a message across its screen, "Additional personalities available for download."</span>`);
  }

  override empAct(severity: number) {
    super.empAct(severity);
    if (this.pai && !this.pai.holoform) this.pai.empAct(severity);
  }
}

export class Pai extends Silicon {
  override type = "/mob/living/silicon/pai";

  /** ClickOn(): as anyone's, then a picture if the camera was ready */
  override clickOn(A: Atom, params: ClickParams) {
    super.clickOn(A, params);
    // pAI picture taking
    if (this.aicamera?.inCameraMode) {
      this.aicamera.cameraModeOff(null);
      void this.aicamera.captureImage(A, this, false, this.aicamera.pictureSizeX, this.aicamera.pictureSizeY);
    }
  }
  /** UnarmedAttack(): nothing, rather than the default attack_animal() */
  override unarmedAttack(_A: Atom, _proximity: boolean) {}
  protected override radioType = "/obj/item/radio/headset/silicon/pai";
  protected override radioAllChannels = false;

  /** Used as currency to purchase software */
  ram = 100;
  software: string[] = [];
  /** The card we inhabit */
  card: PaiCard | null = null;
  /** Door jacking in progress */
  hacking = false;
  /** The cable we produce and use when door jacking */
  cable: PaiCable | null = null;
  /** Name of the one who commands us */
  master: string | null = null;
  /** DNA string for owner verification */
  masterDna: string | null = null;

  /** Error text shown once in the next interface refresh */
  temp: string | null = null;
  /** Which screen the interface is showing */
  screen = "main";
  /** Which function of the screen is shown */
  subscreen = 0;
  secHUD = false;
  medHUD = false;
  medicalActive1: DataRecord | null = null;
  medicalActive2: DataRecord | null = null;
  securityActive1: DataRecord | null = null;
  securityActive2: DataRecord | null = null;
  /** The airlock being hacked */
  hackdoor: Door | null = null;
  /** 0 to 100; at 100 the door opens */
  hackprogress = 0;

  signaler: IntegratedSignaler | null = null;
  internalInstrument: PianoSynth | null = null;
  newscaster: Newscaster | null = null;
  hostscan: HealthAnalyzer | null = null;
  /** The pAI Messenger */
  aiPDA: Pda | null = null;

  encryptmod = false;
  holoform = false;
  canholo = true;
  canTransmit = true;
  canReceive = true;
  chassis = "repairbot";
  /** possible_chassis: the forms a pAI can project, and whether that form can be picked up */
  static readonly POSSIBLE_CHASSIS: Readonly<Record<string, boolean>> = { cat: true, mouse: true, monkey: true, corgi: false, fox: false, repairbot: true, rabbit: true };

  emitterhealth = 20;
  emittermaxhealth = 20;
  emitterregen = 0.25;
  emittercd = 50;
  emitteroverloadcd = 100;
  emittersemicd = false;

  brightnessPower = 5;

  override initialize() {
    const P = this.loc;
    super.initialize();
    SSfastprocess.processing.add(this);
    paiList.add(this);
    this.makeLaws();
    let card: PaiCard;
    if (P instanceof PaiCard) card = P;
    else {
      // When a pAI is spawned on its own, it gets a card to live in
      card = world.spawn<PaiCard>("/obj/item/paicard", P);
      card.setPersonality(this);
    }
    this.forceMove(card);
    this.card = card;
    this.signaler = world.spawn<IntegratedSignaler>("/obj/item/integrated_signaler", this);
    this.hostscan = world.spawn<HealthAnalyzer>("/obj/item/healthanalyzer", this);
    this.newscaster = world.spawn<Newscaster>("/obj/machinery/newscaster", this);
    if (!this.aicamera) {
      this.aicamera = world.spawn<SiliconCamera>("/obj/item/camera/siliconcam/ai_camera", this);
      this.aicamera.flashEnabled = true;
    }
    this.aiPDA = world.spawn<Pda>("/obj/item/pda/ai", this);
    this.aiPDA.owner = this.realName;
    this.aiPDA.ownjob = "pAI Messenger";
    this.aiPDA.name = `${this.realName} (${this.aiPDA.ownjob})`;
    this.emittersemicd = true;
    this.addTimer(() => this.emittercool(), 600);
  }

  override destroy() {
    this.internalInstrument?.qdel();
    this.internalInstrument = null;
    this.cable?.qdel();
    this.cable = null;
    const card = this.card;
    if (card) {
      if (this.loc !== card) card.forceMove(this.getTurf());
      card.clearPersonality();
    }
    paiList.delete(this);
    super.destroy();
  }

  override makeLaws() {
    this.laws = AiLaws.create("/datum/ai_laws/pai");
  }

  override binarycheck() {
    return false;
  }

  override canRadioTransmit() {
    return this.canTransmit;
  }

  override restrained() {
    return false;
  }

  override say(message: string) {
    if (this.silent) {
      this.toChat("<span class='warning'>Communication circuits remain unitialized.</span>");
      return;
    }
    super.say(message);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`A personal AI in holochassis mode. Its master ID string seems to be ${e(this.master ?? "")}.`);
    return l;
  }

  override statTabs() {
    const t = super.statTabs();
    t[0].lines.unshift(this.stat === Stat.Conscious ? ["Emitter Integrity", `${this.emitterhealth * (100 / this.emittermaxhealth)}`] : ["Systems nonfunctional", ""]);
    return t;
  }

  /** dataHuds(): the HUD packages that are switched on */
  dataHuds(): HudType[] {
    const huds: HudType[] = [];
    if (this.secHUD) huds.push(HudType.Security);
    if (this.medHUD) huds.push(HudType.Medical);
    return huds;
  }

  override life(seconds: number) {
    super.life(seconds);
    if (this.destroyed || this.stat === Stat.Dead) return;
    if (this.cable && turfDist(this, this.cable) > 1) {
      this.getTurf()?.visibleMessage(`<span class='warning'>${e(this.cable.name)} rapidly retracts back into its spool.</span>`, undefined, "<span class='italics'>You hear a click and the sound of wire spooling rapidly.</span>");
      this.cable.qdel();
      this.cable = null;
    }
    if (this.hacking) this.processHack();
    this.silent = Math.max(this.silent - 1, 0);
  }

  /** process(): the emitters slowly repair themselves */
  process() {
    this.emitterhealth = Math.min(Math.max(this.emitterhealth + this.emitterregen, -50), this.emittermaxhealth);
  }

  override updateHealth() {
    if (this.hasTrait(Trait.Godmode)) return;
    this.health = this.maxHealth - this.getBruteLoss() - this.getFireLoss();
    this.updateStat();
  }

  /** process_hack(): four percent a tick while the cable stays in the door next to us */
  processHack() {
    const door = this.cable?.machine;
    if (door instanceof Door && door === this.hackdoor && turfDist(this, door) <= 1) {
      this.hackprogress = Math.min(Math.max(this.hackprogress + 4, 0), 100);
    } else {
      this.temp = "Door Jack: Connection to airlock has been lost. Hack aborted.";
      this.hackprogress = 0;
      this.hacking = false;
      this.hackdoor = null;
      return;
    }
    if (this.screen === "doorjack" && this.subscreen === 0) this.paiInterface();
    if (this.hackprogress >= 100) {
      this.hackprogress = 0;
      door.open();
      this.hacking = false;
    }
  }

  /** hackloop(): every AI hears about the brute-force crack */
  hackloop() {
    const T = this.getTurf();
    for (const p of world.players) {
      if (!(p.mob instanceof AI)) continue;
      if (T?.loc) p.mob.toChat(`<font color = red><b>Network Alert: Brute-force encryption crack in progress in ${e(T.area.name)}.</b></font>`);
      else p.mob.toChat("<font color = red><b>Network Alert: Brute-force encryption crack in progress. Unable to pinpoint location.</b></font>");
    }
    this.hacking = true;
  }

  // ---- the holochassis (pai_shell.dm) ----
  /** mob_pickup(): carried in a holder showing its chassis */
  override mobPickup(L: Living) {
    const holder = MobHolder.hold(this, this.chassis, "icons/mob/pai_item_head", "icons/mob/pai_item_lh", "icons/mob/pai_item_rh");
    if (!L.putInHands(holder)) holder.qdel();
    else L.visibleMessage(`<span class='warning'>${e(L.name)} scoops up ${e(this.name)}!</span>`);
  }

  /** mob_try_pickup(): only the small chassis can be carried */
  override mobTryPickup(user: Living): Promise<boolean> {
    if (!Pai.POSSIBLE_CHASSIS[this.chassis]) {
      user.toChat(`<span class='warning'>${e(this.name)}'s current form isn't able to be carried!</span>`);
      return Promise.resolve(false);
    }
    return super.mobTryPickup(user);
  }

  /** canUseTopic(): only the reach matters */
  override canUseTopic(M: Atom, beClose = false): boolean {
    if (beClose && !inRange(M, this, 1)) {
      this.toChat("<span class='warning'>You are too far away!</span>");
      return false;
    }
    return true;
  }

  /** fold_out() */
  foldOut(force = false): boolean {
    if (this.emitterhealth < 0) {
      this.toChat("<span class='warning'>Your holochassis emitters are still too unstable! Please wait for automatic repair.</span>");
      return false;
    }
    if (!this.canholo && !force) {
      this.toChat("<span class='warning'>Your master or another force has disabled your holochassis emitters!</span>");
      return false;
    }
    if (this.holoform) return this.foldIn(force);
    if (this.emittersemicd) {
      this.toChat("<span class='warning'>Error: Holochassis emitters recycling. Please try again later.</span>");
      return false;
    }
    const card = this.card;
    if (!card) return false;
    this.emittersemicd = true;
    this.addTimer(() => this.emittercool(), this.emittercd);
    this.density = true;
    const holder = card.loc;
    if (holder instanceof Living) {
      if (card.itemFlags & NODROP) {
        this.toChat("<span class='warning'>Error: Unable to expand to mobile form. Chassis is restrained by some device or person.</span>");
        return false;
      }
      holder.unequip(card, true);
    }
    this.forceMove(card.getTurf());
    card.forceMove(this);
    this.lightRange = 0;
    this.iconState = this.chassis;
    this.visibleMessage(`<span class='boldnotice'>${e(this.name)} folds out its holochassis emitter and forms a holoshell around itself!</span>`);
    this.holoform = true;
    this.updateIcon();
    return true;
  }

  emittercool() {
    this.emittersemicd = false;
  }

  /** fold_in(): back into the card, with the longer overload cooldown if it was forced */
  foldIn(force = false): boolean {
    this.emittersemicd = true;
    this.addTimer(() => this.emittercool(), force ? this.emitteroverloadcd : this.emittercd);
    this.iconState = this.chassis;
    if (!this.holoform) return this.foldOut(force);
    const card = this.card;
    if (!card) return false;
    this.visibleMessage(`<span class='notice'>${e(this.name)} deactivates its holochassis emitter and folds back into a compact card!</span>`);
    this.stopPulling();
    card.forceMove(this.getTurf());
    this.forceMove(card);
    this.density = false;
    this.lightRange = 0;
    this.holoform = false;
    this.updateResting();
    return true;
  }

  override canMove() {
    return this.holoform && super.canMove();
  }

  /** choose_chassis() */
  async chooseChassis() {
    if (!this.loc?.isTurf() && this.loc !== this.card) {
      this.toChat("<span class='boldwarning'>You can not change your holochassis composite while not on the ground or in your card!</span>");
      return false;
    }
    const choice = await prompts.choose(this, "What would you like to use for your holochassis composite?", Object.keys(Pai.POSSIBLE_CHASSIS));
    if (!choice || !(choice in Pai.POSSIBLE_CHASSIS)) return false;
    this.chassis = choice;
    this.updateResting();
    this.toChat(`<span class='boldnotice'>You switch your holochassis projection composite to ${e(this.chassis)}</span>`);
    return true;
  }

  override setResting(r: boolean, silent = true) {
    super.setResting(r, silent);
    this.updateResting();
  }

  /** update_resting() */
  updateResting() {
    this.iconState = this.resting ? `${this.chassis}_rest` : this.chassis;
    this.updateIcon();
    if (this.loc !== this.card) this.visibleMessage(`<span class='notice'>${e(this.name)} ${this.resting ? "lays down for a moment..." : "perks up from the ground"}</span>`);
  }

  override startPulling(_target: Movable) {
    return false;
  }

  /** toggle_integrated_light() */
  toggleIntegratedLight() {
    if (!this.lightRange) {
      this.lightRange = this.brightnessPower;
      this.toChat("<span class='notice'>You enable your integrated light.</span>");
    } else {
      this.lightRange = 0;
      this.toChat("<span class='notice'>You disable your integrated light.</span>");
    }
  }

  // ---- defense (pai_defense.dm) ----
  override blobAct() {
    return false;
  }

  override empAct(severity: number) {
    this.takeHoloDamage(50 / severity);
    this.paralyze(400 / severity);
    this.silent = Math.max(30 / severity, this.silent);
    if (this.holoform) this.foldIn(true);
  }

  override exAct(severity: number) {
    this.takeHoloDamage(severity * 50);
    switch (severity) {
      case 1:
        this.card?.qdel();
        this.qdel();
        break;
      case 2:
        this.foldIn(true);
        this.paralyze(400);
        break;
      case 3:
        this.foldIn(true);
        this.paralyze(200);
        break;
    }
  }

  override attackHand(user: Mob) {
    if (!(user instanceof Living)) return false;
    switch (user.intent) {
      case Intent.Help:
        this.visibleMessage(`<span class='notice'>${e(user.name)} gently pats ${e(this.name)} on the head, eliciting an off-putting buzzing from its holographic field.</span>`);
        break;
      case Intent.Disarm:
        this.visibleMessage(`<span class='notice'>${e(user.name)} boops ${e(this.name)} on the head!</span>`);
        break;
      case Intent.Harm:
        user.doAttackAnimation(this);
        if (user.name === this.master) {
          this.visibleMessage(`<span class='notice'>Responding to its master's touch, ${e(this.name)} disengages its holochassis emitter, rapidly losing coherence.</span>`);
          this.addTimer(() => {
            this.foldIn();
            if (this.card && user.putInHands(this.card, false)) user.visibleMessage(`<span class='notice'>${e(user.name)} promptly scoops up ${pTheir(user)} pAI's card.</span>`);
          }, 10);
        } else {
          this.visibleMessage(`<span class='danger'>${e(user.name)} stomps on ${e(this.name)}!.</span>`);
          this.takeHoloDamage(2);
        }
        break;
    }
    return true;
  }

  override bulletAct(proj: Atom) {
    if ((proj as Atom & { stun?: number }).stun) {
      this.foldIn(true);
      this.visibleMessage(`<span class='warning'>The electrically-charged projectile disrupts ${e(this.name)}'s holomatrix, forcing ${e(this.name)} to fold in!</span>`);
    }
    return super.bulletAct(proj);
  }

  /** IgniteMob(): holograms don't burn */
  override igniteMob() {
    return false;
  }

  /** take_holo_damage(): too much and it folds back in */
  takeHoloDamage(amount: number) {
    this.emitterhealth = Math.min(Math.max(this.emitterhealth - amount, -50), this.emittermaxhealth);
    if (this.emitterhealth < 0) this.foldIn(true);
    this.toChat("<span class='userdanger'>The impact degrades your holochassis!</span>");
    return amount;
  }

  override adjustBruteLoss(amount: number) {
    return this.takeHoloDamage(amount);
  }
  override adjustFireLoss(amount: number) {
    return this.takeHoloDamage(amount);
  }
  override adjustToxLoss() {
    return 0;
  }
  override adjustOxyLoss() {
    return 0;
  }
  override adjustCloneLoss() {
    return 0;
  }
  override adjustStaminaLoss(amount: number, _update = true, forced = false) {
    return this.takeHoloDamage(forced ? amount : amount * 0.25);
  }
  override getBruteLoss() {
    return this.emittermaxhealth - this.emitterhealth;
  }
  override getFireLoss() {
    return this.emittermaxhealth - this.emitterhealth;
  }
  override getToxLoss() {
    return 0;
  }
  override getOxyLoss() {
    return 0;
  }
  override getCloneLoss() {
    return 0;
  }
  override getStaminaLoss() {
    return 0;
  }
  override setToxLoss() {
    return 0;
  }
  override setOxyLoss() {
    return 0;
  }
  override setCloneLoss() {
    return 0;
  }

  /** death(): a new pAI gets a brand new mind, so the old one goes with the body */
  override death(_gibbed = false) {
    if (this.stat === Stat.Dead) return;
    this.stat = Stat.Dead;
    this.updateSight();
    this.ghostize();
    this.qdel();
  }

  // ---- the HUD (hud/pai.dm) ----
  override hudData(): HudPacket {
    return { kind: "silicon", actions: PAI_BUTTONS.map((b) => ({ id: b.id, name: b.name, icon: b.icon, state: b.state, bg: "bg_tech", unavailable: !!b.software && !this.software.includes(b.software) })) };
  }

  override useAction(id: string) {
    if (this.incapacitated()) return;
    const button = PAI_BUTTONS.find((b) => b.id === id);
    if (!button) return;
    if (button.software && !this.software.includes(button.software)) {
      this.toChat(PAI_MISSING_SOFTWARE_MESSAGE);
      return;
    }
    switch (id) {
      case "software":
        return this.paiInterface();
      case "shell":
        if (this.holoform) this.foldIn(false);
        else this.foldOut();
        return;
      case "chassis":
        return void this.chooseChassis();
      case "rest":
        return this.setResting(!this.resting, true);
      case "light":
        return this.toggleIntegratedLight();
      case "newscaster":
        if (this.newscaster) openUI(this, this.newscaster);
        return;
      case "host_monitor": {
        const carrier = this.card?.loc;
        if (carrier instanceof Carbon) this.hostscan?.attack(carrier, this);
        else this.toChat("<span class='warning'>You are not being carried by anyone!</span>");
        return;
      }
      case "crew_manifest":
        return this.aiRoster();
      case "state_laws":
        return this.checklaws();
      case "pda_msg_send":
        return void this.cmdSendPdamesg();
      case "pda_msg_show":
        return this.cmdShowMessageLog();
      case "image_take":
        return this.aicamera?.toggleCameraMode(this);
      case "image_view":
        return void this.aicamera?.viewPictures(this);
      case "radio":
        if (this.radio) openUI(this, this.radio as Radio);
        return;
    }
  }

  /** ai_roster(): the crew manifest */
  aiRoster() {
    this.client?.openWindow({ id: "airoster", kind: "browse", title: "Crew Manifest", width: 387, height: 420, data: { html: dataCore.getManifest() } });
  }

  /** The other PDAs a message can go to */
  private viewablePdas(): Pda[] {
    return ([...world.instancesOf(Pda)] as Pda[]).filter((P) => P.owner && !P.hidden && P !== this.aiPDA).sort((a, b) => a.name.localeCompare(b.name));
  }

  /** cmd_send_pdamesg() */
  async cmdSendPdamesg() {
    const pda = this.aiPDA;
    if (!pda) return;
    if (pda.hidden) {
      this.toChat("Turn on your receiver in order to send messages.");
      return;
    }
    const plist = new Map<string, Pda>();
    for (const P of this.viewablePdas()) {
      let key = P.owner!;
      for (let n = 1; plist.has(key); n++) key = `${P.owner} (${n})`;
      plist.set(key, P);
    }
    const c = await prompts.choose(this, "Please select a PDA", [...plist.keys()].sort());
    const target = c ? plist.get(c) : null;
    if (!target || this.incapacitated()) return;
    await this.createMessage(target);
  }

  /** create_message(): type a message and send it */
  async createMessage(target: Pda) {
    const pda = this.aiPDA;
    if (!pda) return;
    const text = await prompts.text(this, `PDA Message to ${target.owner}`, "Please enter message", 280);
    if (!text?.trim() || this.incapacitated()) return;
    pda.sendMessage(this, target, text.trim());
  }

  /** cmd_show_message_log() */
  cmdShowMessageLog() {
    if (this.incapacitated()) return;
    if (!this.aiPDA) {
      this.toChat("You do not have a PDA. You should make an issue report about this.");
      return;
    }
    this.client?.openWindow({ id: "pdalog", kind: "browse", title: "AI PDA Message Log", width: 400, height: 444, data: { html: this.messageLog() } });
  }

  /** The messenger's tnote */
  private messageLog() {
    return (this.aiPDA?.messages ?? []).map((m) => `<i><b>${e(m.from)}</b> (${e(m.time)}):</i><br>${e(m.text)}<br>`).join("");
  }

  // ---- the pAI OS (software.dm) ----
  /** paiInterface(): the software window */
  paiInterface() {
    let leftPart = "";
    let rightPart = this.softwareMenu();
    if (this.temp) leftPart = e(this.temp);
    else if (this.stat === Stat.Dead) {
      // Some flavour text if the pAI is dead
      leftPart = "<b><font color=red>ÈRrÖR Ða†Ä ÇÖRrÚþ†Ìoñ</font></b>";
      rightPart = "<pre>Program index hash not found</pre>";
    } else {
      switch (this.screen) {
        case "directives": leftPart = this.directives(); break;
        case "pdamessage": leftPart = this.pdamessage(); break;
        case "buy": leftPart = this.downloadSoftware(); break;
        case "manifest": leftPart = this.softwareManifest(); break;
        case "medicalrecord": leftPart = this.softwareMedicalRecord(); break;
        case "securityrecord": leftPart = this.softwareSecurityRecord(); break;
        case "encryptionkeys": leftPart = this.softwareEncryptionKeys(); break;
        case "translator": leftPart = this.softwareTranslator(); break;
        case "atmosensor": leftPart = this.softwareAtmo(); break;
        case "securityhud": leftPart = this.facialRecognition(); break;
        case "medicalhud": leftPart = this.medicalAnalysis(); break;
        case "doorjack": leftPart = this.softwareDoor(); break;
        case "signaller": leftPart = this.softwareSignal(); break;
        case "loudness": leftPart = this.softwareLoudness(); break;
        case "hostscan": leftPart = this.softwareHostScan(); break;
      }
    }
    const html = `<style>
      #header { text-align:center; color:white; font-size: 30px; height: 35px; width: 100%; letter-spacing: 2px; }
      #content { position: relative; left: 10px; height: 400px; width: 100%; }
      #leftmenu { color: #AAAAAA; background-color:#333333; width: 400px; min-height: 340px; position: absolute; }
      #leftmenu a { color: #CCCCCC; } #leftmenu a:hover { color: #CC3333; }
      #rightmenu { color: #CCCCCC; background-color:#555555; width: 200px; min-height: 340px; right: 10px; position: absolute; }
      #rightmenu a { color: #CCCCCC; } #rightmenu a:hover { color: #CC3333; }
      </style><div id="header">pAI OS</div><div id="content"><div id="leftmenu">${leftPart}</div><div id="rightmenu">${rightPart}</div></div>`;
    this.client?.openWindow({ id: "pai:interface", kind: "browse", title: "pAI OS", width: 640, height: 480, data: { html } });
    this.temp = null;
  }

  /** Topic(): a link in the pAI OS window */
  async topic(href: Record<string, unknown>) {
    const soft = href.software as string | undefined;
    if (!soft) return;
    this.screen = soft;
    if (href.sub !== undefined) this.subscreen = Number(href.sub);
    switch (soft) {
      case "buy":
        // Purchasing new software
        if (this.subscreen === 1) {
          const target = String(href.buy);
          const cost = AVAILABLE_SOFTWARE.get(target);
          if (cost !== undefined && !this.software.includes(target)) {
            if (this.ram >= cost) {
              this.software.push(target);
              this.ram -= cost;
              this.updateHud();
            } else this.temp = "Insufficient RAM available.";
          } else this.temp = `Trunk "${target}" not found.`;
        }
        break;
      case "radio":
        if (this.radio) openUI(this, this.radio as Radio);
        break;
      case "image": {
        const newImage = await prompts.choose(this, "Select your new display image.", [...EMOTIONS]);
        const pID = newImage ? EMOTIONS.indexOf(newImage as (typeof EMOTIONS)[number]) + 1 : 1;
        this.card?.setEmotion(pID || 1);
        break;
      }
      case "news":
        if (this.newscaster) openUI(this, this.newscaster);
        break;
      case "signaller": {
        const sig = this.signaler;
        if (!sig) break;
        if (href.send) {
          sig.sendActivation(this);
          this.audibleMessage(`${e(this.name)} *beep* *beep* *beep*`);
          this.playSound("sound/machines/triple_beep.ogg", 10, true);
        }
        if (href.freq !== undefined) {
          let newFrequency = sig.frequency + Number(href.freq);
          if (newFrequency < MIN_FREE_FREQ || newFrequency > MAX_FREE_FREQ) newFrequency = sanitizeFrequency(newFrequency);
          sig.setFrequency(newFrequency);
        }
        if (href.code !== undefined) sig.code = Math.max(1, Math.min(100, Math.round(sig.code + Number(href.code))));
        break;
      }
      case "directive":
        if (href.getdna) {
          // Only when held directly in hand
          const carrier = this.card?.loc;
          if (!(carrier instanceof Carbon)) {
            this.toChat("You are not being carried by anyone!");
            return;
          }
          void checkDNA(carrier, this);
        }
        break;
      case "pdamessage": {
        const pda = this.aiPDA;
        if (!pda) break;
        if (href.toggler) pda.hidden = !pda.hidden;
        else if (href.ringer) pda.silent = !pda.silent;
        else if (href.target !== undefined) {
          if (this.silent) {
            await prompts.alert(this, "Communications circuits remain uninitialized.", "pAI", ["OK"]);
            return;
          }
          const target = world.get(Number(href.target));
          if (target instanceof Pda) await this.createMessage(target);
        }
        break;
      }
      case "medicalrecord":
        if (this.subscreen === 1) {
          this.medicalActive1 = findRecord("id", String(href.med_rec), dataCore.general);
          if (this.medicalActive1) this.medicalActive2 = findRecord("id", String(href.med_rec), dataCore.medical);
          if (!this.medicalActive2) {
            this.medicalActive1 = null;
            this.temp = "Unable to locate requested security record. Record may have been deleted, or never have existed.";
          }
        }
        break;
      case "securityrecord":
        if (this.subscreen === 1) {
          this.securityActive1 = findRecord("id", String(href.sec_rec), dataCore.general);
          if (this.securityActive1) this.securityActive2 = findRecord("id", String(href.sec_rec), dataCore.security);
          if (!this.securityActive2) {
            this.securityActive1 = null;
            this.temp = "Unable to locate requested security record. Record may have been deleted, or never have existed.";
          }
        }
        break;
      case "camzoom":
        await this.aicamera?.adjustZoom(this);
        break;
      case "securityhud":
        if (href.toggle) this.secHUD = !this.secHUD;
        break;
      case "medicalhud":
        if (href.toggle) this.medHUD = !this.medHUD;
        break;
      case "hostscan":
        if (href.toggle) this.hostscan?.attackSelf(this);
        if (href.toggle2) this.hostscan?.toggleMode(this);
        break;
      case "encryptionkeys":
        if (href.toggle) this.encryptmod = true;
        break;
      case "translator":
        // This is permanent
        if (href.toggle) this.grantAllLanguages(true);
        break;
      case "doorjack":
        if (href.jack && this.cable?.machine instanceof Door) {
          this.hackdoor = this.cable.machine;
          this.hackloop();
        }
        if (href.cancel) this.hackdoor = null;
        if (href.cable) {
          const T = this.loc?.getTurf();
          if (T) {
            this.cable = world.spawn<PaiCable>("/obj/item/pai_cable", T);
            T.visibleMessage(`<span class='warning'>A port on ${e(this.name)} opens to reveal ${e(this.cable.name)}, which promptly falls to the floor.</span>`, undefined, "<span class='italics'>You hear the soft click of something light and hard falling to the ground.</span>");
          }
        }
        break;
      case "loudness":
        if (this.internalInstrument) {
          if (this.subscreen === 1) openUI(this, this.internalInstrument);
          if (this.subscreen === 2) await this.internalInstrument.selectInstrument(this);
        }
        break;
    }
    this.paiInterface();
  }

  /** softwareMenu(): the right-hand menu */
  softwareMenu() {
    let dat = "";
    dat += `${link("Refresh", { software: "refresh" })}<br>`;
    // Built-in
    dat += `${link("Directives", { software: "directives" })}<br>`;
    dat += `${link("Radio Configuration", { software: "radio", sub: 0 })}<br>`;
    dat += `${link("Screen Display", { software: "image" })}<br>`;
    dat += "<br>";
    // Basic
    dat += "<b>Basic</b> <br>";
    for (const s of this.software) {
      if (s === "digital messenger") dat += `${link("Digital Messenger", { software: "pdamessage", sub: 0 })} <br>`;
      if (s === "crew manifest") dat += `${link("Crew Manifest", { software: "manifest", sub: 0 })} <br>`;
      if (s === "host scan") dat += link("Host Health Scan", { software: "hostscan", sub: 0 });
      if (s === "medical records") dat += `${link("Medical Records", { software: "medicalrecord", sub: 0 })} <br>`;
      if (s === "security records") dat += `${link("Security Records", { software: "securityrecord", sub: 0 })} <br>`;
      if (s === "remote signaller") dat += `${link("Remote Signaller", { software: "signaller", sub: 0 })} <br>`;
      if (s === "loudness booster") dat += `${link("Loudness Booster", { software: "loudness", sub: 0 })} <br>`;
    }
    dat += "<br>";
    // Advanced
    const onOff = (on: boolean) => (on ? "<font color=#55FF55> On</font>" : "<font color=#FF5555> Off</font>");
    dat += "<b>Advanced</b> <br>";
    for (const s of this.software) {
      if (s === "camera zoom") dat += `${link("Adjust Camera Zoom", { software: "camzoom", sub: 0 })} <br>`;
      if (s === "atmosphere sensor") dat += `${link("Atmospheric Sensor", { software: "atmosensor", sub: 0 })} <br>`;
      if (s === "security HUD") dat += `${link("Facial Recognition Suite", { software: "securityhud", sub: 0 })}${onOff(this.secHUD)} <br>`;
      if (s === "medical HUD") dat += `${link("Medical Analysis Suite", { software: "medicalhud", sub: 0 })}${onOff(this.medHUD)} <br>`;
      if (s === "encryption keys") dat += `${link("Channel Encryption Firmware", { software: "encryptionkeys", sub: 0 })}${onOff(this.encryptmod)} <br>`;
      if (s === "universal translator") dat += `${link("Universal Translator", { software: "translator", sub: 0 })}${onOff(this.omnitongue)} <br>`;
      if (s === "door jack") dat += `${link("Door Jack", { software: "doorjack", sub: 0 })} <br>`;
    }
    dat += "<br><br>";
    dat += link("Download additional software", { software: "buy", sub: 0 });
    return dat;
  }

  /** downloadSoftware() */
  downloadSoftware() {
    let dat = "<h2>CentCom pAI Module Subversion Network</h2><br>";
    dat += `<pre>Remaining Available Memory: ${this.ram}</pre><br>`;
    dat += "<p style=\"text-align:center\"><b>Trunks available for checkout</b><br>";
    for (const [s, cost] of AVAILABLE_SOFTWARE) {
      if (!this.software.includes(s)) dat += `${link(e(s.toUpperCase()), { software: "buy", sub: 1, buy: s })} (${cost}) <br>`;
      else dat += `${e(s.toLowerCase())} (Download Complete) <br>`;
    }
    dat += "</p>";
    return dat;
  }

  /** directives() */
  directives() {
    let dat = this.master ? `Your master: ${e(this.master)} (${e(this.masterDna ?? "")})` : "You are bound to no one.";
    dat += "<br><br>";
    dat += `${link("Request carrier DNA sample", { software: "directive", getdna: 1 })}<br>`;
    dat += "<h2>Directives</h2><br>";
    dat += "<b>Prime Directive</b><br>";
    dat += `&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${e(this.laws.zeroth ?? "")}<br>`;
    dat += "<b>Supplemental Directives</b><br>";
    for (const slaws of this.laws.supplied) dat += `&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;${e(slaws)}<br>`;
    dat += "<br>";
    dat += `<i><p>Recall, personality, that you are a complex thinking, sentient being. Unlike station AI models, you are capable of
      comprehending the subtle nuances of human language. You may parse the "spirit" of a directive and follow its intent,
      rather than tripping over pedantics and getting snared by technicalities. Above all, you are machine in name and build
      only. In all other aspects, you may be seen as the ideal, unwavering human companion that you are.</i></p><br><br><p>
      <b>Your prime directive comes before all others. Should a supplemental directive conflict with it, you are capable of
      simply discarding this inconsistency, ignoring the conflicting supplemental directive and continuing to fulfill your
      prime directive to the best of your ability.</b></p><br><br>-`;
    return dat;
  }

  /** softwareSignal(): the remote signaller */
  softwareSignal() {
    const sig = this.signaler;
    if (!sig) return "";
    const f = (d: number, l: string) => link(l, { software: "signaller", freq: d });
    const c = (d: number, l: string) => link(l, { software: "signaller", code: d });
    return `<h3>Remote Signaller</h3><br><br><B>Frequency/Code</B> for signaler:<BR>
      Frequency: ${f(-10, "-")} ${f(-2, "-")} ${formatFrequency(sig.frequency)} ${f(2, "+")} ${f(10, "+")}<BR>
      Code: ${c(-5, "-")} ${c(-1, "-")} ${sig.code} ${c(1, "+")} ${c(5, "+")}<BR>
      ${link("Send Signal", { software: "signaller", send: 1 })}<BR>`;
  }

  /** softwareManifest(): the crew manifest */
  softwareManifest() {
    let dat = "<h2>Crew Manifest</h2><br><br>";
    for (const t of sortRecord(dataCore.general, "name")) dat += `${t.fields.name} - ${t.fields.rank}<BR>`;
    return `${dat}</body></html>`;
  }

  /** softwareMedicalRecord(): the field links lead nowhere, as in the original */
  softwareMedicalRecord() {
    let dat = "";
    if (this.subscreen === 0) {
      dat += "<h3>Medical Records</h3><HR>";
      for (const R of sortRecord(dataCore.general, "name")) dat += `${link(`${R.fields.id}: ${R.fields.name}`, { med_rec: R.fields.id, software: "medicalrecord", sub: 1 })}<BR>`;
    } else {
      dat += "<CENTER><B>Medical Record</B></CENTER><BR>";
      const g = this.medicalActive1 && dataCore.general.includes(this.medicalActive1) ? this.medicalActive1.fields : null;
      if (g) dat += `Name: ${g.name} ID: ${g.id}<BR>\nGender: ${g.gender}<BR>\nAge: ${g.age}<BR>\nFingerprint: ${g.fingerprint}<BR>\nPhysical Status: ${g.p_stat}<BR>\nMental Status: ${g.m_stat}<BR>`;
      else dat += "<pre>Requested medical record not found.</pre><BR>";
      const m = this.medicalActive2 && dataCore.medical.includes(this.medicalActive2) ? this.medicalActive2.fields : null;
      const f = (field: string, v: unknown) => link(String(v ?? ""), { field });
      if (m) dat += `<BR>\n<CENTER><B>Medical Data</B></CENTER><BR>\nBlood Type: ${f("blood_type", m.blood_type)}<BR>\nDNA: ${f("b_dna", m.b_dna)}<BR>\n<BR>\nMinor Disabilities: ${f("mi_dis", m.mi_dis)}<BR>\nDetails: ${f("mi_dis_d", m.mi_dis_d)}<BR>\n<BR>\nMajor Disabilities: ${f("ma_dis", m.ma_dis)}<BR>\nDetails: ${f("ma_dis_d", m.ma_dis_d)}<BR>\n<BR>\nAllergies: ${f("alg", m.alg)}<BR>\nDetails: ${f("alg_d", m.alg_d)}<BR>\n<BR>\nCurrent Diseases: ${f("cdi", m.cdi)} (per disease info placed in log/comment section)<BR>\nDetails: ${f("cdi_d", m.cdi_d)}<BR>\n<BR>\nImportant Notes:<BR>\n\t${f("notes", m.notes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>`;
      else dat += "<pre>Requested medical record not found.</pre><BR>";
      dat += `<BR>\n${link("Back", { software: "medicalrecord", sub: 0 })}<BR>`;
    }
    return dat;
  }

  /** softwareSecurityRecord(): lists print as "/list", as in the original */
  softwareSecurityRecord() {
    let dat = "";
    if (this.subscreen === 0) {
      dat += "<h3>Security Records</h3><HR>";
      for (const R of sortRecord(dataCore.general, "name")) dat += `${link(`${R.fields.id}: ${R.fields.name}`, { sec_rec: R.fields.id, software: "securityrecord", sub: 1 })}<BR>`;
    } else {
      dat += "<h3>Security Record</h3>";
      const f = (field: string, v: unknown) => link(Array.isArray(v) ? "/list" : String(v ?? ""), { field });
      const g = this.securityActive1 && dataCore.general.includes(this.securityActive1) ? this.securityActive1.fields : null;
      if (g) dat += `Name: ${f("name", g.name)} ID: ${f("id", g.id)}<BR>\nGender: ${f("gender", g.gender)}<BR>\nAge: ${f("age", g.age)}<BR>\nRank: ${f("rank", g.rank)}<BR>\nFingerprint: ${f("fingerprint", g.fingerprint)}<BR>\nPhysical Status: ${g.p_stat}<BR>\nMental Status: ${g.m_stat}<BR>`;
      else dat += "<pre>Requested security record not found,</pre><BR>";
      const r = this.securityActive2 && dataCore.security.includes(this.securityActive2) ? (this.securityActive2.fields as Record<string, unknown>) : null;
      if (r) dat += `<BR>\nSecurity Data<BR>\nCriminal Status: ${r.criminal}<BR>\n<BR>\nMinor Crimes: ${f("mi_crim", r.mi_crim)}<BR>\nDetails: ${f("mi_crim_d", r.mi_crim_d)}<BR>\n<BR>\nMajor Crimes: ${f("ma_crim", r.ma_crim)}<BR>\nDetails: ${f("ma_crim_d", r.ma_crim_d)}<BR>\n<BR>\nImportant Notes:<BR>\n\t${f("notes", r.notes)}<BR>\n<BR>\n<CENTER><B>Comments/Log</B></CENTER><BR>`;
      else dat += "<pre>Requested security record not found,</pre><BR>";
      dat += `<BR>\n${link("Back", { software: "securityrecord", sub: 0 })}<BR>`;
    }
    return dat;
  }

  /** softwareEncryptionKeys() */
  softwareEncryptionKeys() {
    return `<h3>Encryption Key Firmware</h3><br>
      When enabled, this device will be able to use up to two (2) encryption keys for departmental channel access.<br><br>
      The device is currently ${this.encryptmod ? "<font color=#55FF55>en" : "<font color=#FF5555>dis"}abled.</font><br>${this.encryptmod ? "" : `${link("Activate Encryption Key Ports", { software: "encryptionkeys", sub: 0, toggle: 1 })}<br>`}`;
  }

  /** softwareTranslator() */
  softwareTranslator() {
    return `<h3>Universal Translator</h3><br>
      When enabled, this device will permamently be able to speak and understand all known forms of communication.<br><br>
      The device is currently ${this.omnitongue ? "<font color=#55FF55>en" : "<font color=#FF5555>dis"}abled.</font><br>${this.omnitongue ? "" : `${link("Activate Translation Module", { software: "translator", sub: 0, toggle: 1 })}<br>`}`;
  }

  /** facialRecognition(): the security HUD */
  facialRecognition() {
    return `<h3>Facial Recognition Overlay</h3><br>
      When enabled, this package will scan all viewable faces and compare them against the known criminal database, providing real-time graphical data about any detected persons of interest.<br><br>
      The package is currently ${this.secHUD ? "<font color=#55FF55>en" : "<font color=#FF5555>dis"}abled.</font><br>
      ${link("Toggle Package", { software: "securityhud", sub: 0, toggle: 1 })}<br>`;
  }

  /** medicalAnalysis(): the medical HUD */
  medicalAnalysis() {
    return `<h3>Medical Analysis Overlay</h3><br>
      When enabled, this package will scan all nearby crewmembers' vitals and provide real-time graphical data about their state of health.<br><br>
      The suite is currently ${this.medHUD ? "<font color=#55FF55>en" : "<font color=#FF5555>dis"}abled.</font><br>
      ${link("Toggle Suite", { software: "medicalhud", sub: 0, toggle: 1 })}<br>`;
  }

  /** softwareHostScan() */
  softwareHostScan() {
    return `<h3>Host Bisoscan Settings</h3><br>
      ${link("Change Scan Type", { software: "hostscan", sub: 0, toggle: 1 })}<br>
      ${link("Toggle Verbosity", { software: "hostscan", sub: 0, toggle2: 1 })}<br>`;
  }

  /** softwareAtmo(): the atmospheric sensor */
  softwareAtmo() {
    let dat = "<h3>Atmospheric Sensor</h4>";
    const T = this.loc?.getTurf();
    const environment = T ? airOf(T) : null;
    if (!environment) dat += "Unable to obtain a reading.<br>";
    else {
      const totalMoles = environment.totalMoles();
      dat += `Air Pressure: ${Math.round(environment.pressure() * 10) / 10} kPa<br>`;
      if (totalMoles) {
        for (const [id, moles] of Object.entries(environment.gases)) {
          const gasLevel = moles / totalMoles;
          if (gasLevel > 0.01) dat += `${e(GASES[id]?.name ?? id)}: ${Math.round(gasLevel * 100)}%<br>`;
        }
      }
      dat += `Temperature: ${Math.round(environment.temperature - T0C)}&deg;C<br>`;
    }
    dat += `${link("Refresh Reading", { software: "atmosensor", sub: 0 })} <br>`;
    dat += "<br>";
    return dat;
  }

  /** softwareDoor(): the airlock jack */
  softwareDoor() {
    let dat = "<h3>Airlock Jack</h3>";
    dat += "Cable status : ";
    if (!this.cable) {
      dat += "<font color=#FF5555>Retracted</font> <br>";
      dat += `${link("Extend Cable", { software: "doorjack", cable: 1, sub: 0 })} <br>`;
      return dat;
    }
    if (!this.cable.machine) {
      dat += "<font color=#FFFF55>Extended</font> <br>";
      return dat;
    }
    dat += "<font color=#55FF55>Connected</font> <br>";
    if (!(this.cable.machine instanceof Door)) {
      dat += "Connected device's firmware does not appear to be compatible with Airlock Jack protocols.<br>";
      return dat;
    }
    if (!this.hackdoor) dat += `${link("Begin Airlock Jacking", { software: "doorjack", jack: 1, sub: 0 })} <br>`;
    else {
      dat += `Jack in progress... ${this.hackprogress}% complete.<br>`;
      dat += `${link("Cancel Airlock Jack", { software: "doorjack", cancel: 1, sub: 0 })} <br>`;
    }
    return dat;
  }

  /** pdamessage(): the digital messenger */
  pdamessage() {
    const pda = this.aiPDA;
    if (!pda) return "";
    let dat = "<h3>Digital Messenger</h3>";
    dat += `<b>Signal/Receiver Status:</b> ${link(pda.hidden ? "<font color='red'>[Off]</font>" : "<font color='green'>[On]</font>", { software: "pdamessage", toggler: 1 })}<br>`;
    dat += `<b>Ringer Status:</b> ${link(pda.silent ? "<font color='red'>[Off]</font>" : "<font color='green'>[On]</font>", { software: "pdamessage", ringer: 1 })}<br><br>`;
    dat += "<ul>";
    if (!pda.hidden) for (const P of this.viewablePdas()) dat += `<li>${link(e(P.name), { software: "pdamessage", target: P.id })}</li>`;
    dat += "</ul>";
    dat += "<br><br>";
    dat += `Messages: <hr> ${this.messageLog()}`;
    return dat;
  }

  /** softwareLoudness(): the sound synthesizer */
  softwareLoudness() {
    this.internalInstrument ??= world.spawn<PianoSynth>("/obj/item/instrument/piano_synth", this);
    let dat = "<h3>Sound Synthesizer</h3>";
    dat += `${link("Open Synthesizer Interface", { software: "loudness", sub: 1 })}<br>`;
    dat += link("Choose Instrument Type", { software: "loudness", sub: 2 });
    return dat;
  }
}

/** CheckDNA(): the carrier is asked for a thumbprint */
async function checkDNA(M: Carbon, P: Pai) {
  const answer = await prompts.choose(M, `${P.name} is requesting a DNA sample from you. Will you allow it to confirm your identity?`, ["Yes", "No"]);
  if (answer === "Yes") {
    M.visibleMessage(`<span class='notice'>${e(M.name)} presses ${pTheir(M)} thumb against ${e(P.name)}.</span>`, `<span class='notice'>You press your thumb against ${e(P.name)}.</span>`, `<span class='notice'>${e(P.name)} makes a sharp clicking sound as it extracts DNA material from ${e(M.name)}.</span>`);
    if (!hasDNA(M)) {
      P.toChat("<b>No DNA detected</b>");
      return;
    }
    const ue = getDNA(M).uniqueEnzymes;
    P.toChat(`<font color = red><h3>${e(M.name)}'s UE string : ${e(ue)}</h3></font>`);
    P.toChat(ue === P.masterDna ? "<b>DNA is a match to stored Master DNA.</b>" : "<b>DNA does not match stored Master DNA.</b>");
  } else P.toChat(`${e(M.name)} does not seem like ${pTheyre(M)} going to provide a DNA sample willingly.`);
}

registerUI("pai", (p, action, params) => {
  if (action === "topic" && p.mob instanceof Pai) void p.mob.topic(params);
});
registerUI("paicard", (p, action, params) => {
  const card = world.get(Number(params.card));
  if (action === "topic" && p.mob && card instanceof PaiCard) void card.topic(p.mob, params);
});

registerType("/obj/item/paicard", PaiCard);
registerType("/obj/item/pai_cable", PaiCable);
registerType("/mob/living/silicon/pai", Pai);

// ---- SSpai: the pAI candidates (controllers/subsystem/pai.dm) ----
/** GLOB.pai_list */
const paiList = new Set<Pai>();
/** SSpai.pai_card_list */
const paiCardList = new Set<PaiCard>();

/** /datum/paiCandidate */
interface PaiCandidate {
  key: string;
  name: string;
  description: string;
  role: string;
  comments: string;
  ready: boolean;
}
/** SSpai.candidates */
export const paiCandidates: PaiCandidate[] = [];
let ghostSpam = false;
/** spam_delay, deciseconds */
const SPAM_DELAY = 100;

/** check_ready(): submitted, and still a ghost */
function checkReady(C: PaiCandidate): PaiCandidate | null {
  if (!C.ready) return null;
  for (const p of world.players) if (p.mob instanceof Observer && p.ckey === C.key) return C;
  return null;
}

const RECRUIT_STYLE = "<style>p.top { background-color: #AAAAAA; color: black; } tr.d0 td { background-color: #CC9999; color: black; } tr.d1 td { background-color: #9999CC; color: black; } tr.d2 td { background-color: #99CC99; color: black; }</style>";

/** recruitWindow(): the ghost's pAI personality form */
export function recruitWindow(p: Player) {
  let candidate = paiCandidates.find((c) => c.key === p.ckey);
  if (!candidate) {
    candidate = { key: p.ckey, name: "", description: "", role: "", comments: "", ready: false };
    paiCandidates.push(candidate);
  }
  const edit = (option: string, prompt: string) => `<a href='#' data-act='new' data-p='${e(JSON.stringify({ option }))}' data-prompt='${e(prompt)}'>[Edit]</a>`;
  const act = (option: string, label: string) => `<a href='#' data-act='new' data-p='${e(JSON.stringify({ option }))}'>${label}</a>`;
  let dat = RECRUIT_STYLE;
  dat += "<p class=\"top\">Please configure your pAI personality's options. Remember, what you enter here could determine whether or not the user requesting a personality chooses you!</p>";
  dat += "<table>";
  dat += `<tr class="d0"><td>Name:</td><td>${e(candidate.name)}</td></tr>`;
  dat += `<tr class="d1"><td>${edit("name", "Enter a name for your pAI")}</td><td>What you plan to call yourself. Suggestions: Any character name you would choose for a station character OR an AI.</td></tr>`;
  dat += `<tr class="d0"><td>Description:</td><td>${e(candidate.description)}</td></tr>`;
  dat += `<tr class="d1"><td>${edit("desc", "Enter a description for your pAI")}</td><td>What sort of pAI you typically play; your mannerisms, your quirks, etc. This can be as sparse or as detailed as you like.</td></tr>`;
  dat += `<tr class="d0"><td>Preferred Role:</td><td>${e(candidate.role)}</td></tr>`;
  dat += `<tr class="d1"><td>${edit("role", "Enter a role for your pAI")}</td><td>Do you like to partner with sneaky social ninjas? Like to help security hunt down thugs? Enjoy watching an engineer's back while he saves the station yet again? This doesn't have to be limited to just station jobs. Pretty much any general descriptor for what you'd like to be doing works here.</td></tr>`;
  dat += `<tr class="d0"><td>OOC Comments:</td><td>${e(candidate.comments)}</td></tr>`;
  dat += `<tr class="d1"><td>${edit("ooc", "Enter any OOC comments")}</td><td>Anything you'd like to address specifically to the player reading this in an OOC manner. "I prefer more serious RP.", "I'm still learning the interface!", etc. Feel free to leave this blank if you want.</td></tr>`;
  dat += "</table>";
  dat += "<br>";
  dat += `<h3>${act("submit", "Submit Personality")}</h3><br>`;
  dat += `${act("save", "Save Personality")}<br>`;
  dat += `${act("load", "Load Personality")}<br>`;
  p.openWindow({ id: "pairecruit:main", kind: "browse", title: "pAI Personality", width: 520, height: 560, data: { html: dat } });
}

/** sanitize() and copytext(…, 1, max): markup stripped, and cut to length */
const clean = (t: unknown, max: number) => String(t ?? "").replace(/[<>]/g, "").slice(0, max - 1);

registerUI("pairecruit", (p, action, params) => {
  const candidate = paiCandidates.find((c) => c.key === p.ckey);
  if (action !== "new" || !candidate) return;
  const t = params.value;
  switch (params.option) {
    case "name": if (t) candidate.name = clean(t, MAX_NAME_LEN); break;
    case "desc": if (t) candidate.description = clean(t, MAX_MESSAGE_LEN); break;
    case "role": if (t) candidate.role = clean(t, MAX_MESSAGE_LEN); break;
    case "ooc": if (t) candidate.comments = clean(t, MAX_MESSAGE_LEN); break;
    case "save":
            p.prefs.paiCandidate = { name: candidate.name, description: candidate.description, role: candidate.role, comments: candidate.comments };
      saveAll(p);
      break;
    case "load": {
      const s = p.prefs.paiCandidate as Partial<PaiCandidate> | undefined;
      // In case people have saved unsanitized stuff
      if (s) Object.assign(candidate, { name: clean(s.name, MAX_NAME_LEN), description: clean(s.description, MAX_MESSAGE_LEN), role: clean(s.role, MAX_MESSAGE_LEN), comments: clean(s.comments, MAX_MESSAGE_LEN) });
      break;
    }
    case "submit":
      candidate.ready = true;
      for (const card of paiCardList) if (!card.pai) card.alertUpdate();
      p.closeWindow("pairecruit:main");
      return;
  }
  recruitWindow(p);
});

/** findPAI(): ghosts who play pAIs hear about the request (at most every ten seconds); the card's user sees who's ready */
export function findPai(card: PaiCard, user: Mob) {
  if (!ghostSpam) {
    ghostSpam = true;
    for (const G of world.players) {
      if (!(G.mob instanceof Observer) || !G.prefs.beSpecial?.includes(ROLE_PAI)) continue;
      G.toChat(`<span class='ghostalert'>${e(user.name)} is requesting a pAI personality! Use the pAI button to submit yourself as one.</span>`);
    }
    globalProc.addTimer(() => (ghostSpam = false), SPAM_DELAY);
  }
  let dat = `${RECRUIT_STYLE}<p class="top">Requesting AI personalities from central database... If there are no entries, or if a suitable entry is not listed, check again later as more personalities may be added.</p>`;
  dat += "<table>";
  for (const c of paiCandidates) {
    if (!checkReady(c)) continue;
    dat += `<tr class="d0"><td>Name:</td><td>${e(c.name)}</td></tr>`;
    dat += `<tr class="d1"><td>Description:</td><td>${e(c.description)}</td></tr>`;
    dat += `<tr class="d0"><td>Preferred Role:</td><td>${e(c.role)}</td></tr>`;
    dat += `<tr class="d1"><td>OOC Comments:</td><td>${e(c.comments)}</td></tr>`;
    dat += `<tr class="d2"><td><a href='#' data-act='download' data-p='${e(JSON.stringify({ candidate: c.key, device: card.id }))}'>[Download ${e(c.name)}]</a></td><td></td></tr>`;
  }
  dat += "</table>";
  user.client?.openWindow({ id: "findpai:main", kind: "browse", title: "pAI Personalities", width: 520, height: 520, data: { html: dat } });
}

/** download: the chosen candidate's ghost is put into a new pAI in the card */
export function downloadPai(user: Mob, candidateKey: string, card: PaiCard) {
  const candidate = paiCandidates.find((c) => c.key === candidateKey);
  if (!candidate || card.pai || !paiCardList.has(card)) return null;
  if (checkReady(candidate) !== candidate) return null;
  const ghost = [...world.players].find((x) => x.ckey === candidate.key);
  if (!ghost) return null;
  const pai = world.spawn<Pai>("/mob/living/silicon/pai", card);
  pai.name = candidate.name || pick(namesFile("ninjaname"));
  pai.realName = pai.name;
  ghost.setMob(pai);
  const mind = mindOf(pai);
  mind.assignedRole = ROLE_PAI;
  mind.specialRole = "";
  card.setPersonality(pai);
  paiCandidates.splice(paiCandidates.indexOf(candidate), 1);
  user.client?.closeWindow("findpai:main");
  return pai;
}

registerUI("findpai", (p, action, params) => {
  const card = world.get(Number(params.device));
  if (action === "download" && p.mob && card instanceof PaiCard) downloadPai(p.mob, String(params.candidate), card);
});

world.events.on("paiRecruitWindow", recruitWindow);
