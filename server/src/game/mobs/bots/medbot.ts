// Medibots (mob/living/simple_animal/bot/medbot.dm). A medibot scans for people hurt past its healing threshold (or
// carrying a detectable harmful virus), walks over and injects the matching treatment from its synthesizer, or from
// a loaded beaker, skipping anyone already medicated or who would overdose. It calls critical patients in on the
// medical channel. An emagged medibot injects everyone with toxin.
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import { Stat, type Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { dirTo, turnAround } from "@vmstation/shared";
import { Bot, BotMode, DEFAULT_SCAN_RANGE, MED_BOT } from "./bot";
import { Carbon, Human } from "../human";
import { REAGENTS, reagentName } from "../../reagents/holder";
import { ReagentMethod } from "../../reagents/reagent";
import { diseasesOf, HIDDEN_SCANNER, HIDDEN_PANDEMIC, DISEASE_SEVERITY_POSITIVE, DISEASE_SPREAD_AIRBORNE } from "../../disease/disease";
import { chemscan } from "../../medical/medical";
import { doSparks } from "../../effects/effects";
import { log, LogCategory } from "../../../log";
import { pick, prob } from "../../util";

/** THICKMATERIAL: clothing a syringe can't get through */
const THICKMATERIAL = 1 << 5;

let pendingSkin: string | null = null;
/** new /mob/living/simple_animal/bot/medbot(loc, skin) */
export function spawnMedbot(loc: Atom | null, skin: string | null): Medbot {
  pendingSkin = skin;
  try {
    return world.spawn<Medbot>("/mob/living/simple_animal/bot/medbot", loc);
  } finally {
    pendingSkin = null;
  }
}

/** A line and its recording, as the original's messagevoice lists */
type Voiced = Record<string, string>;

export class Medbot extends Bot {
  override type = "/mob/living/simple_animal/bot/medbot";
  override radioKey = "/obj/item/encryptionkey/headset_med";
  override radioChannel = "Medical";
  override botType = MED_BOT;
  override model = "Medibot";
  override botCoreType = "/obj/machinery/bot_core/medbot";
  override windowId = "automed";
  override windowName = "Automatic Medical Unit v1.1";
  override pathImageColor = "#DDDDFF";

  /** A beaker it can draw from instead */
  reagentGlass: (Item & { reagents: import("../../reagents/holder").Reagents }) | null = null;
  healthanalyzer = "/obj/item/healthanalyzer";
  firstaid = "/obj/item/storage/firstaid";
  /** "tox", "ointment", "o2" and so on, for the other first aid kits */
  skin: string | null = null;
  patient: Carbon | null = null;
  oldpatient: Carbon | Mob | null = null;
  oldloc: Atom | null = null;
  lastFound = 0;
  /** So it doesn't spam "HEY I'M COMING" */
  lastNewpatientSpeak = 0;
  injectionAmount = 15;
  /** It starts healing at this much damage of one kind */
  healThreshold = 10;
  /** Use the beaker's reagents instead of the default treatments */
  useBeaker = false;
  /** Transmit critical patient alerts to the medical channel */
  declareCrit = true;
  declareCooldown = 0;
  /** It never moves by itself */
  stationaryMode = false;
  treatmentBruteAvoid: string | null = "/datum/reagent/medicine/tricordrazine";
  treatmentBrute = "/datum/reagent/medicine/bicaridine";
  treatmentOxyAvoid: string | null = null;
  treatmentOxy = "/datum/reagent/medicine/dexalin";
  treatmentFireAvoid: string | null = "/datum/reagent/medicine/tricordrazine";
  treatmentFire = "/datum/reagent/medicine/kelotane";
  treatmentToxAvoid: string | null = "/datum/reagent/medicine/tricordrazine";
  treatmentTox = "/datum/reagent/medicine/charcoal";
  treatmentVirusAvoid: string | null = null;
  treatmentVirus = "/datum/reagent/medicine/spaceacillin";
  /** Try to treat viral infections */
  treatVirus = true;
  /** The speaker switch */
  shutUp = false;

  /** Initialize(mapload, new_skin): the skin it was built with; a mapped medibot has none, whatever its type says */
  override initialize() {
    super.initialize();
    this.addJobAccess("Medical Doctor");
    this.skin = pendingSkin;
    pendingSkin = null;
    this.updateIcon();
  }

  override updateIconState() {
    if (!this.on) this.iconState = "medibot0";
    else if (this.isStunOrParalyzed()) this.iconState = "medibota";
    else if (this.mode === BotMode.Healing) this.iconState = `medibots${this.stationaryMode ? 1 : 0}`;
    // A yellow light shows stationary mode
    else this.iconState = this.stationaryMode ? "medibot2" : "medibot1";
  }
  override buildOverlays() {
    const out = super.buildOverlays();
    if (this.skin) out.push({ icon: "icons/mob/aibots", state: `medskin_${this.skin}` });
    return out;
  }
  isStunOrParalyzed() {
    const now = Date.now();
    return this.stunnedUntil > now || this.paralyzedUntil > now;
  }
  override updateMobility() {
    const r = super.updateMobility();
    this.updateIcon();
    return r;
  }

  override botReset() {
    super.botReset();
    this.patient = null;
    this.oldpatient = null;
    this.oldloc = null;
    this.lastFound = world.time;
    this.declareCooldown = 0;
    this.updateIcon();
  }
  /** soft_reset(): keeps it working without the full halt of a reset */
  softReset() {
    this.setPath(null);
    this.patient = null;
    this.mode = BotMode.Idle;
    this.lastFound = world.time;
    this.updateIcon();
  }

  override setCustomTexts() {
    this.textHack = `You corrupt ${this.name}'s reagent processor circuits.`;
    this.textDehack = `You reset ${this.name}'s reagent processor circuits.`;
    this.textDehackFail = `${this.name} seems damaged and does not respond to reprogramming!`;
  }

  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }

  override getControls(user: Mob): string {
    let dat = this.hack(user) + this.showpai(user);
    dat += "<TT><B>Medical Unit Controls v1.1</B></TT><BR><BR>";
    dat += `Status: ${this.link({ power: 1 }, this.on ? "On" : "Off")}<BR>`;
    dat += `Maintenance panel panel is ${this.open ? "opened" : "closed"}<BR>`;
    dat += "Beaker: ";
    if (this.reagentGlass) dat += this.link({ eject: 1 }, `Loaded [${this.reagentGlass.reagents.total}/${this.reagentGlass.reagents.maxVolume}]`);
    else dat += "None Loaded";
    dat += `<br>Behaviour controls are ${this.locked ? "locked" : "unlocked"}<hr>`;
    if (!this.locked || this.isSiliconOrAdmin(user)) {
      dat += `<TT>Healing Threshold: ${this.link({ adj_threshold: -10 }, "--")} ${this.link({ adj_threshold: -5 }, "-")} ${this.healThreshold} ${this.link({ adj_threshold: 5 }, "+")} ${this.link({ adj_threshold: 10 }, "++")}</TT><br>`;
      dat += `<TT>Injection Level: ${this.link({ adj_inject: -5 }, "-")} ${this.injectionAmount} ${this.link({ adj_inject: 5 }, "+")} </TT><br>`;
      dat += `Reagent Source: ${this.link({ use_beaker: 1 }, this.useBeaker ? "Loaded Beaker (When available)" : "Internal Synthesizer")}<br>`;
      dat += `Treat Viral Infections: ${this.link({ virus: 1 }, this.treatVirus ? "Yes" : "No")}<br>`;
      dat += `The speaker switch is ${this.shutUp ? "off" : "on"}. ${this.link({ togglevoice: 1 }, "Toggle")}<br>`;
      dat += `Critical Patient Alerts: ${this.link({ critalerts: 1 }, this.declareCrit ? "Yes" : "No")}<br>`;
      dat += `Patrol Station: ${this.link({ operation: "patrol" }, this.autoPatrol ? "Yes" : "No")}<br>`;
      dat += `Stationary Mode: ${this.link({ stationary: 1 }, this.stationaryMode ? "Yes" : "No")}<br>`;
    }
    return dat;
  }
  override topic(user: Mob, params: Record<string, unknown>): boolean {
    if (super.topic(user, params)) return true;
    if (params.adj_threshold) this.healThreshold = Math.max(5, Math.min(75, this.healThreshold + Number(params.adj_threshold)));
    else if (params.adj_inject) this.injectionAmount = Math.max(5, Math.min(15, this.injectionAmount + Number(params.adj_inject)));
    else if (params.use_beaker) this.useBeaker = !this.useBeaker;
    else if (params.eject && this.reagentGlass) {
      this.reagentGlass.forceMove(this.getTurf());
      this.reagentGlass = null;
    } else if (params.togglevoice) this.shutUp = !this.shutUp;
    else if (params.critalerts) this.declareCrit = !this.declareCrit;
    else if (params.stationary) {
      this.stationaryMode = !this.stationaryMode;
      this.setPath(null);
      this.updateIcon();
    } else if (params.virus) this.treatVirus = !this.treatVirus;
    return false;
  }

  override attackBy(W: Item, user: Mob) {
    if (W.isType("/obj/item/reagent_containers/glass")) {
      if (this.locked) return void user.toChat("<span class='warning'>You cannot insert a beaker because the panel is locked!</span>"), true;
      if (this.reagentGlass) return void user.toChat("<span class='warning'>There is already a beaker loaded!</span>"), true;
      if (!user.transferItemTo(W, this)) return true;
      this.reagentGlass = W as Medbot["reagentGlass"];
      user.toChat(`<span class='notice'>You insert ${e(W.name)}.</span>`);
      this.showControls(user);
      return true;
    }
    const currentHealth = this.health;
    const r = super.attackBy(W, user);
    // Hurt, it backs away from its attacker
    if (this.health < currentHealth) {
      const T = this.getTurf()?.getStep(dirTo(user.x, user.y, this.x, this.y) || turnAround(this.dir));
      if (T) this.stepTo(T);
    }
    return r;
  }

  override emagAct(user: Mob | null) {
    const r = super.emagAct(user);
    if (this.emagged === 2) {
      this.declareCrit = false;
      user?.toChat(`<span class='notice'>You short out ${e(this.name)}'s reagent synthesis circuits.</span>`);
      this.audibleMessage(`<span class='danger'>${e(this.name)} buzzes oddly!</span>`);
      this.flick("medibot_spark");
      this.playSound("sparks", 75, true);
      if (user) this.oldpatient = user;
    }
    return r;
  }

  /** process_scan(): a living patient who needs treatment, greeted (no more than every thirty seconds) */
  override processScan(H: Atom): Atom | null {
    if (!(H instanceof Carbon) || H.stat === Stat.Dead) return null;
    if (H === this.oldpatient && world.time < this.lastFound + 200) return null;
    if (!this.assessPatient(H)) return null;
    this.lastFound = world.time;
    if (this.lastNewpatientSpeak + 300 < world.time) {
      this.voiced({ [`Hey, ${H.name}! Hold on, I'm coming.`]: "sound/voice/medbot/coming.ogg", [`Wait ${H.name}! I want to help!`]: "sound/voice/medbot/help.ogg", [`${H.name}, you appear to be injured!`]: "sound/voice/medbot/injured.ogg" }, 0);
      this.lastNewpatientSpeak = world.time;
    }
    return H;
  }
  /** speak() a line and play its recording */
  voiced(lines: Voiced, vary: 0 | 1 = 1) {
    const message = pick(Object.keys(lines));
    this.botSpeak(message);
    this.playSound(lines[message], 50, !!vary);
  }

  override handleAutomatedAction(): boolean {
    if (!super.handleAutomatedAction()) return false;
    if (this.mode === BotMode.Healing) return true;
    if (this.isStunOrParalyzed()) {
      this.oldpatient = this.patient;
      this.patient = null;
      this.mode = BotMode.Idle;
      return true;
    }
    if (this.frustration > 8) {
      this.oldpatient = this.patient;
      this.softReset();
    }
    if (!this.patient || this.patient.destroyed) {
      if (!this.shutUp && prob(1)) {
        this.voiced({ "Radar, put a mask on!": "sound/voice/medbot/radar.ogg", "There's always a catch, and I'm the best there is.": "sound/voice/medbot/catch.ogg", "I knew it, I should've been a plastic surgeon.": "sound/voice/medbot/surgeon.ogg", "What kind of medbay is this? Everyone's dropping like flies.": "sound/voice/medbot/flies.ogg", "Delicious!": "sound/voice/medbot/delicious.ogg" });
      }
      // In stationary mode it only scans for adjacent patients
      const scanRange = this.stationaryMode ? 1 : DEFAULT_SCAN_RANGE;
      this.patient = this.scan<Human>((a): a is Human => a instanceof Human, this.oldpatient, scanRange);
      this.oldpatient = this.patient;
    }
    const patient = this.patient;
    // The patient is next to it: begin treatment
    if (patient && this.dist(patient) <= 1) {
      if ((this.mode as BotMode) !== BotMode.Healing) {
        this.mode = BotMode.Healing;
        this.updateIcon();
        this.frustration = 0;
        void this.medicatePatient(patient);
      }
      return true;
    } else if (patient && this.path.length && dist(patient, this.path[this.path.length - 1]) > 2) {
      // The patient has moved away
      this.setPath(null);
      this.mode = BotMode.Idle;
      this.lastFound = world.time;
    } else if (this.stationaryMode && patient) {
      // It can't move in this mode: ignore the patient and wait for another
      this.softReset();
      return true;
    }
    if (patient && !this.path.length && this.dist(patient) > 1) {
      this.setPath(this.getPathTo(patient.getTurf(), 30));
      this.mode = BotMode.MoveToWork;
      if (!this.path.length) {
        // Try to get closer if it can't reach the patient directly, and give up on one it can't reach at all
        this.setPath(this.getPathTo(patient.getTurf(), 30, this.access, null, 1));
        if (!this.path.length) this.softReset();
      }
    }
    if (this.path.length && this.patient) {
      if (!this.botMove(this.path[this.path.length - 1])) {
        this.oldpatient = this.patient;
        this.softReset();
      }
      return true;
    }
    if (this.path.length > 8 && this.patient) this.frustration++;
    if (this.autoPatrol && !this.stationaryMode && !this.patient) {
      if (this.mode === BotMode.Idle || this.mode === BotMode.StartPatrol) this.startPatrol();
      if (this.mode === BotMode.Patrol) this.botPatrol();
    }
    return true;
  }
  dist(A: Atom) {
    return dist(this, A);
  }

  /** A detectable, harmful virus: past its first stage, or airborne */
  private detectableVirus(C: Carbon, strict: boolean) {
    return diseasesOf(C).some((D) => {
      // assess_patient() needs both detections; medicate_patient() is satisfied by either
      const visible = strict ? !(D.visibilityFlags & HIDDEN_SCANNER || D.visibilityFlags & HIDDEN_PANDEMIC) : !(D.visibilityFlags & HIDDEN_SCANNER) || !(D.visibilityFlags & HIDDEN_PANDEMIC);
      return visible && D.severity !== DISEASE_SEVERITY_POSITIVE && (D.stage > 1 || !!(D.spreadFlags & DISEASE_SPREAD_AIRBORNE));
    });
  }
  private has(C: Carbon, path: string | null) {
    return !!path && C.reagents.has(path);
  }

  /** assess_patient(): do they need its help */
  assessPatient(C: Carbon): boolean {
    // Too late for them
    if (C.stat === Stat.Dead || C.hasTrait(Trait.FakeDeath)) return false;
    if (this.loc !== C.loc && !(C.loc?.isTurf() && this.loc?.isTurf())) return false;
    // The Kevorkian school of robotic medical assistants
    if (C.suiciding) return false;
    // Everyone needs its medicine (its medicine is toxin)
    if (this.emagged === 2) return true;
    if (C instanceof Human) {
      const CS = C.slots.wear_suit as (Item & { clothingFlags?: number }) | null;
      const CH = C.slots.head as (Item & { clothingFlags?: number }) | null;
      // No exposed flesh
      if (CS && CH && CS.isType("/obj/item/clothing") && CH.isType("/obj/item/clothing") && (CS.clothingFlags ?? 0) & (CH.clothingFlags ?? 0) & THICKMATERIAL) return false;
    }
    // Critical condition: call for help
    if (this.declareCrit && C.health <= 0) this.declare(C);
    const t = this.healThreshold;
    // Injured, using a beaker, and missing one of its reagents (the original checks toxin damage twice, and not burns)
    if (this.reagentGlass && this.useBeaker && (C.getBruteLoss() >= t || C.toxLoss >= t || C.toxLoss >= t || C.oxyLoss >= t + 15)) {
      for (const R of this.reagentGlass.reagents.list) if (!C.reagents.has(R.type)) return true;
    }
    // Injured enough, and not already medicated
    if (!this.has(C, this.treatmentBruteAvoid) && C.getBruteLoss() >= t && !this.has(C, this.treatmentBrute)) return true;
    if (!this.has(C, this.treatmentOxyAvoid) && C.oxyLoss >= 15 + t && !this.has(C, this.treatmentOxy)) return true;
    if (!this.has(C, this.treatmentFireAvoid) && C.getFireLoss() >= t && !this.has(C, this.treatmentFire)) return true;
    if (!this.has(C, this.treatmentToxAvoid) && C.toxLoss >= t && !this.has(C, this.treatmentTox)) return true;
    // The medibot can't detect a virus in its first stage unless it spreads through the air
    if (this.treatVirus && !this.has(C, this.treatmentVirusAvoid) && !this.has(C, this.treatmentVirus) && this.detectableVirus(C, true)) return true;
    return false;
  }

  /** UnarmedAttack(): a player-controlled medibot treats whoever it clicks */
  override unarmedAttack(A: Atom, proximity: boolean) {
    if (A instanceof Carbon) {
      this.patient = A;
      this.mode = BotMode.Healing;
      this.updateIcon();
      void this.medicatePatient(A);
      this.updateIcon();
      return;
    }
    return super.unarmedAttack(A, proximity);
  }
  /** examinate(): it also scans the reagents of what it examines */
  override examinate(A: Atom) {
    super.examinate(A);
    if (!this.isBlind()) chemscan(this, A);
  }

  /** medicate_patient() */
  async medicatePatient(C: Carbon | null) {
    if (!this.on) return;
    if (!(C instanceof Carbon)) {
      this.oldpatient = this.patient;
      this.softReset();
      return;
    }
    if (C.stat === Stat.Dead || C.hasTrait(Trait.FakeDeath)) {
      this.voiced({ "No! Stay with me!": "sound/voice/medbot/no.ogg", "Live, damnit! LIVE!": "sound/voice/medbot/live.ogg", "I...I've never lost a patient before. Not today, I mean.": "sound/voice/medbot/lost.ogg" });
      this.oldpatient = this.patient;
      this.softReset();
      return;
    }
    let reagentId: string | null = null;
    // Emagged: time to poison everybody
    if (this.emagged === 2) reagentId = "/datum/reagent/toxin";
    else {
      const t = this.healThreshold;
      if (this.treatVirus && this.detectableVirus(C, false) && !this.has(C, this.treatmentVirus) && !this.has(C, this.treatmentVirusAvoid)) reagentId = this.treatmentVirus;
      if (!reagentId && C.getBruteLoss() >= t && !this.has(C, this.treatmentBrute) && !this.has(C, this.treatmentBruteAvoid)) reagentId = this.treatmentBrute;
      if (!reagentId && C.oxyLoss >= 15 + t && !this.has(C, this.treatmentOxy) && !this.has(C, this.treatmentOxyAvoid)) reagentId = this.treatmentOxy;
      if (!reagentId && C.getFireLoss() >= t && !this.has(C, this.treatmentFire) && !this.has(C, this.treatmentFireAvoid)) reagentId = this.treatmentFire;
      if (!reagentId && C.toxLoss >= t && !this.has(C, this.treatmentTox) && !this.has(C, this.treatmentToxAvoid)) reagentId = this.treatmentTox;
      // An injured patient without one of the beaker's reagents gets that first
      if (reagentId && this.useBeaker && this.reagentGlass?.reagents.total) {
        for (const R of this.reagentGlass.reagents.list) {
          if (!C.reagents.has(R.type) && !this.checkOverdose(this.patient, R.type, this.injectionAmount)) {
            reagentId = "internal_beaker";
            break;
          }
        }
      }
    }
    // Needing none of that, they're probably cured
    if (!reagentId) {
      if (C.maxHealth - C.health < this.healThreshold) this.toChat(`<span class='notice'>${e(C.name)} is healthy! Your programming prevents you from injecting anyone without at least ${this.healThreshold} damage of any one type (${this.healThreshold + 15} for oxygen damage.)</span>`);
      this.voiced({ "All patched up!": "sound/voice/medbot/patchedup.ogg", "An apple a day keeps me away.": "sound/voice/medbot/apple.ogg", "Feel better soon!": "sound/voice/medbot/feelbetter.ogg" });
      this.botReset();
      return;
    }
    if (!this.emagged && reagentId !== "internal_beaker" && this.checkOverdose(this.patient, reagentId, this.injectionAmount)) {
      this.softReset();
      return;
    }
    const patient = this.patient;
    C.visibleMessage(`<span class='danger'>${e(this.name)} is trying to inject ${e(patient?.name ?? C.name)}!</span>`, `<span class='userdanger'>${e(this.name)} is trying to inject you!</span>`);
    let failed = false;
    if (patient && (await this.doAfter(30, patient, { needHands: false }))) {
      if (this.dist(patient) <= 1 && this.on && this.assessPatient(patient)) {
        if (reagentId === "internal_beaker") {
          const glass = this.reagentGlass;
          if (this.useBeaker && glass?.reagents.total) {
            const fraction = Math.min(this.injectionAmount / glass.reagents.total, 1);
            const reagentlist = glass.reagents.list.map((R) => `${reagentName(R.type)} (${R.volume}u)`).join(", ");
            log(LogCategory.Attack, `${this.name} injected ${patient.ckey ?? "npc"}/${patient.name} (beaker source, ${reagentlist}:${this.injectionAmount})`);
            glass.reagents.reaction(patient, ReagentMethod.Inject, fraction);
            glass.reagents.transferTo(patient.reagents, this.injectionAmount, 1);
          }
        } else {
          patient.reagents.add(reagentId, this.injectionAmount);
          log(LogCategory.Attack, `${this.name} injected ${patient.ckey ?? "npc"}/${patient.name} (internal synthesizer, ${reagentName(reagentId)}:${this.injectionAmount})`);
        }
        C.visibleMessage(`<span class='danger'>${e(this.name)} injects ${e(patient.name)} with its syringe!</span>`, `<span class='userdanger'>${e(this.name)} injects you with its syringe!</span>`);
      } else failed = true;
    } else failed = true;
    if (failed) this.visibleMessage(`${e(this.name)} retracts its syringe.`);
    this.updateIcon();
    this.softReset();
  }

  /** check_overdose(): the injection would take them past the reagent's overdose threshold */
  checkOverdose(patient: Carbon | null, reagentId: string, injectionAmount: number): boolean {
    const R = REAGENTS.get(reagentId);
    if (!R?.overdoseThreshold || !patient) return false;
    return patient.reagents.amount(reagentId) + injectionAmount > R.overdoseThreshold;
  }

  override explode() {
    this.on = false;
    this.visibleMessage(`<span class='boldannounce'>${e(this.name)} blows apart!</span>`);
    const Tsec = this.getTurf();
    this.dropPart(this.firstaid, Tsec);
    world.spawn("/obj/item/assembly/prox_sensor", Tsec);
    this.dropPart(this.healthanalyzer, Tsec);
    if (this.reagentGlass) this.dropPart(this.reagentGlass, Tsec);
    if (prob(50)) this.dropPart(this.robotArm, Tsec);
    if (this.emagged && prob(25)) this.playSound("sound/voice/medbot/insult.ogg", 50);
    doSparks(3, this);
    super.explode();
  }

  /** declare(): a critical patient alert on the medical channel, at most every twenty seconds */
  declare(critPatient: Mob | null) {
    if (this.declareCooldown > world.time) return;
    const location = this.getTurf()?.area.name ?? "";
    this.botSpeak(`Medical emergency! ${critPatient ? e(critPatient.name) : "A patient"} is in critical condition at ${e(location)}!`, this.radioChannel);
    this.declareCooldown = world.time + 200;
  }
}

function dist(a: Atom, b: Atom) {
  return a.z !== b.z ? Infinity : Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
}

export class MysteriousMedbot extends Medbot {
  override type = "/mob/living/simple_animal/bot/medbot/mysterious";
  override skin: string | null = "bezerk";
  override treatmentBrute = "/datum/reagent/medicine/tricordrazine";
  override treatmentFire = "/datum/reagent/medicine/tricordrazine";
  override treatmentTox = "/datum/reagent/medicine/tricordrazine";
}
export class DerelictMedbot extends Medbot {
  override type = "/mob/living/simple_animal/bot/medbot/derelict";
  override skin: string | null = "bezerk";
  override healThreshold = 0;
  override declareCrit = false;
  override treatmentOxy = "/datum/reagent/toxin/pancuronium";
  override treatmentBruteAvoid: string | null = null;
  override treatmentBrute = "/datum/reagent/toxin/pancuronium";
  override treatmentFireAvoid: string | null = null;
  override treatmentFire = "/datum/reagent/toxin/sodium_thiopental";
  override treatmentToxAvoid: string | null = null;
  override treatmentTox = "/datum/reagent/toxin/sodium_thiopental";
}

registerType("/mob/living/simple_animal/bot/medbot", Medbot);
registerType("/mob/living/simple_animal/bot/medbot/mysterious", MysteriousMedbot);
registerType("/mob/living/simple_animal/bot/medbot/derelict", DerelictMedbot);
