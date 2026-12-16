// The clockwork cult's Application tier and endgame helpers. Ported from clock_scriptures/scripture_applications.dm,
// clock_structures/{mania_motor,clockwork_obelisk,heralds_beacon,eminence_spire,_trap_object,taunting_trail}.dm,
// the traps and trap triggers, clock_items/construct_chassis.dm, clock_mobs.dm, clock_mobs/clockwork_marauder.dm,
// clock_mobs/_eminence.dm, the maniamotor status effect, and the cogscarab (as a clockwork construct with a built-in
// fabricator; /vm/station has no maintenance drones).
import { BulletAct } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat, type ClickParams } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer, notifyGhosts, isAdminGhost } from "../mobs/observer";
import { registerSpawner, unregisterSpawner } from "../mob_spawn";
import { Cyborg } from "../mobs/silicon";
import { HostileAnimal } from "../mobs/simple";
import { Drone, droneShells, DroneSlot, droneNetConnect, droneNetDisconnect } from "../mobs/drone";
import { holidayDroneHats } from "../holidays";
import type { Player } from "../../net/player";
import type { Projectile } from "../combat/weapons";
import { antiMagicCheck } from "../combat/anti_magic";
import { defineStatus, applyStatus, statusEffects, removeStatus } from "../status_effects";
import { registerUI } from "../ui";
import { SpecialRole } from "./roles";
import { pollGhostCandidates } from "../ghost_poll";
import { priorityAnnounce, messageAdmins, messageAdminsHtml } from "../announce";
import { adminJmp, adminLookupFlw } from "../admin_links";
import { landmarks } from "../jobs";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, displayTimeText, pTheir } from "../util";
import {
  clockState, clockObjects, isServant, isEligibleServant, addServant, adjustClockworkPower, canAccessClockworkPower, displayPower,
  text2ratvar, clockworkSay, hierophantMessage, titledHierophantMessage, allServants, isReebe, clockModeActive, ratvarAct,
  ClockworkStructure, ClockworkPowered, MIN_CLOCKCULT_POWER,
} from "./clockcult";
import { ClockworkItem, ClockworkSlab } from "./clock_slab";
import { ConstructScripture, CreateObjectScripture, registerScripture } from "./clock_scripture";
import { ReplicaFabricator, procureGateway } from "./clock_scripts";
import { ClockworkWall } from "../turfs/clockwork_turfs";
import type { Overlay } from "@vmstation/shared";
import { initial } from "../../engine/typetree";
import { prompts } from "../input";
import { keyName } from "../investigate";
import { cannotSendIC } from "../speech";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const servantsAndGhosts = () => [...world.mobs].filter((m) => m instanceof Observer || isServant(m));
const chime = (file: string, volume = 50) => {
  for (const m of servantsAndGhosts()) m.client?.playSoundLocal({ file, volume });
};

// ---- the mania motor ----
const MAX_MANIA_SEVERITY = 100;
const MANIA_DAMAGE_TO_CONVERT = 90;
export class ManiaMotor extends ClockworkPowered {
  override type = "/obj/structure/destructible/clockwork/powered/mania_motor";
  override constructionValue = 20;
  override activeIcon = "mania_motor";
  override inactiveIcon = "mania_motor_inactive";
  override unanchoredIcon = "mania_motor_unwrenched";
  override breakMessage = "<span class='warning'>The antenna break off, leaving a pile of shards!</span>";
  override debris: [string, number][] = [["/obj/item/clockwork/alloy_shards/large", 2], ["/obj/item/clockwork/alloy_shards/small", 2], ["/obj/item/clockwork/component/geis_capacitor/antennae", 1]];
  maniaCost = 150;
  private nextProcess = 0;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) out.push(`<span class='sevtug_small'>It requires <b>${displayPower(this.maniaCost)}</b> to run.</span>`);
    return out;
  }
  override forcedDisable(bad: boolean) {
    if (!this.active) return false;
    if (bad) this.tryUsePower(MIN_CLOCKCULT_POWER * 4);
    this.visibleMessage(`<span class='warning'>${e(this.name)} hums loudly, then the sockets at its base fall dark!</span>`);
    this.playSound("sound/effects/screech.ogg", 40, true);
    this.toggle();
    return true;
  }
  override attackHand(user: Mob) {
    if (!isServant(user)) return false;
    if (!canAccessClockworkPower(this, this.maniaCost)) return user.toChat(`<span class='warning'>${e(this.name)} needs more power to function!</span>`), true;
    this.toggle(user);
    return true;
  }
  override toggle(user?: Mob | null) {
    const ok = super.toggle(user);
    this.lightRange = this.active ? 2 : 0;
    this.lightPower = 0.9;
    return ok;
  }
  tick() {
    if (!this.active || Date.now() < this.nextProcess) return;
    this.nextProcess = Date.now() + 2000;
    if (!this.tryUsePower(this.maniaCost)) return void this.forcedDisable(false);
    const eff = this.efficiencyMod();
    for (const h of world.mobsInView(this, 7)) {
      if (!(h instanceof Human) || isServant(h)) continue;
      let s = statusEffects(h).find((x) => x.def.id === "maniamotor" && x.data.motor === this);
      if (!s) s = applyStatus(h, "maniamotor", this) ?? undefined;
      if (s) s.data.severity = Math.max(0, Math.min(MAX_MANIA_SEVERITY, Number(s.data.severity ?? 0) + (11 - cheb(this, h)) * eff * eff));
    }
  }
}
const MANIA_MESSAGES = ["Go nuts.", "Take a crack at crazy.", "Make a bid for insanity.", "Get kooky.", "Move towards mania.", "Become bewildered.", "Wax wild.", "Go round the bend.", "Land in lunacy.", "Try dementia.", "Strive to get a screw loose.", "Advance forward.", "Approach the transmitter.", "Touch the antennae.", "Move towards the mania motor.", "Come closer.", "Get over here already!", "Keep your eyes on the motor."];
const FLEE_MESSAGES = ["Oh, NOW you flee.", "Get back here!", "If you were smarter, you'd come back.", "Only fools run.", "You'll be back."];
const TURNOFF_MESSAGES = ["Why would they turn it-", "What are these idi-", "Fools, fools, all of-", "Are they trying to c-", "All this effort just f-"];
const POWERLOSS_MESSAGES: [string, boolean][] = [["\"Oh, the id**ts di***t s***e en**** pow**...\"", true], ["\"D*dn't **ey mak* an **te***c*i*n le**?\"", true], ["\"The** f**ls for**t t* make a ***** *f-\"", true], ["\"No, *O, you **re so cl***-\"", true], ["You hear a yell of frustration, cut off by static.", false]];
defineStatus({
  id: "maniamotor",
  duration: -1,
  tickInterval: 10,
  statusType: "multiple",
  apply(s, motor) {
    s.data.motor = motor;
    s.data.severity = 0;
  },
  tick(s) {
    const o = s.owner;
    const motor = s.data.motor as ManiaMotor;
    let severity = Number(s.data.severity ?? 0);
    const servant = isServant(o);
    const span = severity > 50 ? "" : "_small";
    const end = () => removeStatus(o, "maniamotor");
    if (!motor || motor.destroyed) {
      if (!servant) o.toChat(`<span class='sevtug${span}'>You feel a frustrated voice quietly fade from your mind...</span>`);
      return end();
    }
    if (!motor.active) {
      if (!servant && !s.data.warnedOff) {
        if (canAccessClockworkPower(motor, motor.maniaCost)) o.toChat(`<span class='sevtug${span}'>"${e(text2ratvar(pick(TURNOFF_MESSAGES)))}"</span>`);
        else {
          const [msg, garble] = pick(POWERLOSS_MESSAGES);
          o.toChat(`<span class='sevtug${span}'>${e(garble ? text2ratvar(msg) : msg)}</span>`);
        }
        s.data.warnedOff = true;
      }
      severity = Math.max(severity - 2, 0);
      s.data.severity = severity;
      if (!severity) return end();
    } else {
      if (prob(severity * 2)) s.data.warnedOff = false;
      if (!world.mobsInView(motor, 7).includes(o)) {
        if (!servant && !s.data.warnedSight) {
          o.toChat(`<span class='sevtug${span}'>"${e(text2ratvar(pick(FLEE_MESSAGES)))}"</span>`);
          s.data.warnedSight = true;
        }
        severity = Math.max(severity - 1, 0);
        s.data.severity = severity;
        if (!severity) return end();
      } else if (prob(severity * 2)) s.data.warnedSight = false;
    }
    if (servant) {
      // Heals servants of hallucinations, drugs, dizziness and confusion
      (o as Living & { hallucination?: number }).hallucination = 0;
      (o as Living & { druggy?: number }).druggy = 0;
      o.dizziness = 0;
      o.confused = 0;
      s.data.severity = 0;
      return;
    }
    if (antiMagicCheck(o, true, false, false, 0) || o.stat === Stat.Dead || !severity) return;
    if (o.toxLoss > MANIA_DAMAGE_TO_CONVERT) {
      if (isEligibleServant(o)) {
        o.toChat(`<span class='sevtug${span}'>"${e(text2ratvar("You are mine and his, now."))}"</span>`);
        if (addServant(o)) log(LogCategory.Attack, `${o.userkey}/${o.name}'s conversion was done with a Mania Motor`);
      }
      o.unconscious(100);
      return;
    }
    if (prob(severity * 0.15)) o.toChat(`<span class='sevtug${span}'>"${e(text2ratvar(pick(MANIA_MESSAGES)))}"</span>`);
    o.client?.sendSound({ file: "sound/effects/screech.ogg", volume: severity });
    const h = o as Living & { druggy?: number; hallucination?: number };
    h.druggy = (h.druggy ?? 0) + Math.min(Math.max(severity * 0.075, 1), Math.max(0, 50 - (h.druggy ?? 0)));
    if ((h.hallucination ?? 0) < 50) h.hallucination = Math.min((h.hallucination ?? 0) + Math.max(severity * 0.075, 1), 50);
    if (o.dizziness < 50) o.dizziness = Math.min(o.dizziness + Math.round(severity * 0.05), 50);
    if (o.confused < 25) o.confused = Math.min(o.confused + Math.round(severity * 0.025), 25);
    o.adjustToxLoss(severity * 0.02);
  },
});

// ---- the clockwork obelisk: broadcasts and gateways ----
export class ClockworkObelisk extends ClockworkPowered {
  override type = "/obj/structure/destructible/clockwork/powered/clockwork_obelisk";
  override constructionValue = 20;
  override activeIcon = "obelisk";
  override inactiveIcon = "obelisk_inactive";
  override unanchoredIcon = "obelisk_unwrenched";
  override breakMessage = "<span class='warning'>The obelisk falls to the ground, undamaged!</span>";
  override debris: [string, number][] = [["/obj/item/clockwork/alloy_shards/small", 4], ["/obj/item/clockwork/alloy_shards/medium", 2], ["/obj/item/clockwork/component/hierophant_ansible/obelisk", 1]];
  hierophantCost = MIN_CLOCKCULT_POWER;
  gatewayCost = 2000;
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) out.push(`<span class='nzcrentr_small'>It requires <b>${displayPower(this.hierophantCost)}</b> to broadcast over the Hierophant Network, and <b>${displayPower(this.gatewayCost)}</b> to open a Spatial Gateway.</span>`);
    return out;
  }
  override canUnfasten(user: Mob) {
    if (this.active) return user.toChat(`<span class='warning'>${e(this.name)} is currently sustaining a gateway!</span>`), false;
    return true;
  }
  override forcedDisable(bad: boolean) {
    let affected = 0;
    const t = this.getTurf();
    if (t) for (const c of [...t.contents]) if (c.isType("/obj/effect/clockwork/spatial_gateway")) {
      c.exAct(1);
      affected++;
    }
    if (bad) affected += this.tryUsePower(MIN_CLOCKCULT_POWER * 4) ? 1 : 0;
    return affected > 0;
  }
  override attackHand(user: Mob) {
    if (!isServant(user) || !canAccessClockworkPower(this, this.hierophantCost) || !this.anchored) return user.toChat(`<span class='warning'>You place your hand on ${e(this.name)}, but it doesn't react.</span>`), true;
    user.client?.openWindow({ id: `picker:obelisk${this.id}`, kind: "picker", title: `You place your hand on ${this.name}...`, width: 300, height: 200, data: { ui: "clockobelisk", action: "choose", arg: "choice", extra: { obelisk: this.id }, options: [{ id: "broadcast", name: "Hierophant Broadcast" }, { id: "gateway", name: "Spatial Gateway" }] } });
    return true;
  }
  /** process(): we're active while a live gateway sits on us */
  tick() {
    if (!this.anchored) return;
    const t = this.getTurf();
    const gate = t?.contents.some((c) => c.isType("/obj/effect/clockwork/spatial_gateway") && !c.destroyed);
    this.active = !!gate;
    this.iconState = gate ? this.activeIcon! : this.inactiveIcon!;
    this.density = !gate;
  }
}
registerUI("clockobelisk", (p, action, params) => {
  const user = p.mob;
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const o = [...clockObjects].find((x): x is ClockworkObelisk => x instanceof ClockworkObelisk && x.id === Number(extra.obelisk ?? params.obelisk));
  if (!user || !o || !isServant(user) || !user.adjacent(o) || !(user instanceof Living)) return;
  if (action === "choose" && params.choice === "broadcast") {
    if (o.active) return user.toChat(`<span class='warning'>${e(o.name)} is sustaining a gateway and cannot broadcast!</span>`);
    if (!user.canSpeak()) return user.toChat(`<span class='warning'>You cannot speak through ${e(o.name)}!</span>`);
    user.client?.openWindow({ id: `textinput:obelisk${o.id}`, kind: "textinput", title: "Hierophant Broadcast", width: 360, height: 160, data: { ui: "clockobelisk", action: "broadcast", arg: "text", extra: { obelisk: o.id }, prompt: "Please choose a message to send over the Hierophant Network.", maxLength: 300 } });
  } else if (action === "broadcast") {
    const text = String(params.text ?? "").trim().slice(0, 300);
    if (!text) return;
    if (!o.anchored) return user.toChat(`<span class='warning'>${e(o.name)} is no longer secured!</span>`);
    if (o.active) return user.toChat(`<span class='warning'>${e(o.name)} is sustaining a gateway and cannot broadcast!</span>`);
    if (!user.canSpeak()) return user.toChat(`<span class='warning'>You cannot speak through ${e(o.name)}!</span>`);
    if (!o.tryUsePower(o.hierophantCost)) return user.toChat(`<span class='warning'>${e(o.name)} lacks the power to broadcast!</span>`);
    clockworkSay(user, text2ratvar(`Hierophant Broadcast, activate! ${text}`));
    titledHierophantMessage(user, text, "big_brass", "large_brass");
  } else if (action === "choose" && params.choice === "gateway") {
    if (o.active) return user.toChat(`<span class='warning'>${e(o.name)} is already sustaining a gateway!</span>`);
    if (!user.canSpeak()) return user.toChat("<span class='warning'>You need to be able to speak to open a gateway!</span>");
    if (!o.tryUsePower(o.gatewayCost)) return user.toChat(`<span class='warning'>${e(o.name)} lacks the power to open a gateway!</span>`);
    void procureGateway(o, user, Math.round(100 * o.efficiencyMod()), Math.round(5 * o.efficiencyMod()), true).then((ok) => {
      if (ok) {
        o.tick();
        if (!o.active) {
          o.active = true;
          clockworkSay(user, text2ratvar("Spatial Gateway, activate!"));
        }
        return;
      }
      adjustClockworkPower(o.gatewayCost);
    });
  }
});

// ---- the Herald's Beacon: declare war for permanent power ----
export class HeraldsBeacon extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/heralds_beacon";
  override breakMessage = "<span class='warning'>The beacon crackles with power before collapsing into pieces!</span>";
  timeRemaining = 300;
  voters = new Set<string>();
  votesNeeded = 0;
  available = false;
  private nextSecond = 0;
  tick() {
    if (Date.now() < this.nextSecond) return;
    this.nextSecond = Date.now() + 1000;
    if (!this.available) {
      if (!clockModeActive() || clockState.ratvarApproaches || this.timeRemaining <= 0) return;
      this.available = true;
    }
    const servants = allServants().length;
    if (!servants) return;
    if (!this.votesNeeded) this.votesNeeded = Math.max(1, Math.floor(servants * 0.66));
    this.timeRemaining--;
    if (this.timeRemaining <= 0) {
      hierophantMessage(`<span class='bold sevtug_small'>${e(this.name)} has lost its power, and can no longer be activated.</span>`);
      chime("sound/magic/blind.ogg");
      this.available = false;
      this.iconState = "interdiction_lens_unwrenched";
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user instanceof Observer || isServant(user)) {
      if (!this.available) out.push(clockState.ratvarApproaches ? "<span class='bold neovgre_small'>It has been activated!</span>" : "<span class='bold alloy'>It can no longer be activated.</span>");
      else {
        out.push(`<span class='brass'>There are <b>${this.timeRemaining}</b> second${this.timeRemaining !== 1 ? "s" : ""} remaining to vote.</span>`);
        out.push(`<span class='big brass'>There are <b>${this.voters.size}/${this.votesNeeded}</b> votes to activate the beacon!</span>`);
      }
    }
    return out;
  }
  override attackHand(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='notice'>You can tell how powerful ${e(this.name)} is; you know better than to touch it.</span>`), true;
    if (!this.available) return user.toChat(`<span class='danger'>You can no longer vote with ${e(this.name)}.</span>`), true;
    void this.vote(user);
    return true;
  }
  /** The end of attack_hand(): a vote for the beacon, or one taken back */
  async vote(user: Mob) {
    const userkey = user.userkey ?? String(user.id);
    const voting = !this.voters.has(userkey);
    const answer = await prompts.alert(user, `${voting ? "Cast a" : "Undo your"} vote to activate the beacon?`, "Herald's Beacon", ["Change Vote", "Cancel"]);
    if (answer !== "Change Vote" || this.destroyed) return;
    if (!(user instanceof Living) || !user.canUseTopic(this) || !isServant(user) || !this.available || voting === this.voters.has(userkey)) return;
    if (voting) this.voters.add(userkey);
    else this.voters.delete(userkey);
    const left = this.votesNeeded - this.voters.size;
    messageAdminsHtml(`${adminLookupFlw(user)} has ${voting ? "voted" : "undone their vote"} to activate ${e(this.name)}! ${adminJmp(user)}`);
    hierophantMessage(`<span class='brass'><b>${e((user as Mob & { realName?: string }).realName ?? user.name)}</b> has ${voting ? "voted" : "undone their vote"} to activate ${e(this.name)}! The beacon needs ${Math.max(0, left)} more votes to activate.</span>`);
    chime("sound/magic/clockwork/fellowship_armory.ogg");
    if (left <= 0) this.heraldTheJusticiar();
  }
  /** herald_the_justiciar() */
  heraldTheJusticiar() {
    priorityAnnounce("A powerful group of fanatical zealots following the cause of Ratvar have brazenly sacrificed stealth for power, and dare anyone to try and stop them.", "The Justiciar Comes", "sound/magic/clockwork/ark_activation.ogg");
    clockState.ratvarApproaches = true;
    this.available = false;
    this.iconState = "interdiction_lens_active";
    hierophantMessage("<span class='big bold brass'>The beacon's activation has given your team great power! Many of your objects are permanently empowered!</span>");
    for (const m of allServants()) {
      if (m instanceof ClockworkMob && m.stat !== Stat.Dead) {
        m.updateValues();
        m.toChat(m.empowerString);
      }
      if (m instanceof Human && m.stat !== Stat.Dead) {
        m.toChat("<span class='bold alloy'>The beacon's power warps your body into a clockwork form! You are now immune to many hazards, and your body is more robust against damage!</span>");
        m.setSpecies("/datum/species/golem/clockwork/no_scrap");
      }
    }
    for (const o of clockObjects) {
      (o as Atom & { ratvarAct?(): void }).ratvarAct?.();
    }
    const ark = clockState.ark;
    if (ark) {
      ark.gracePeriod = 0;
      ark.recallsRemaining++;
    }
    world.events.emit("ratvarApproaches");
  }
}

// ---- the eminence spire and the Eminence ----
export class EminenceSpire extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/eminence_spire";
  override breakMessage = "<span class='warning'>The spire screeches with crackling power and collapses into scrap!</span>";
  nominee: Mob | "ghosts" | null = null;
  kingmaking = false;
  private timer = 0;
  /** attack_drone(): servant drones should stick to building */
  override attackDrone(user: Drone) {
    if (!isServant(user)) return super.attackDrone(user);
    user.toChat("<span class='warning'>You feel the omniscient gaze turn into a puzzled frown. Perhaps you should just stick to building.</span>");
  }
  override attackHand(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='notice'>You can tell how powerful ${e(this.name)} is; you know better than to touch it.</span>`), true;
    if (this.kingmaking) return true;
    if (clockState.eminence && !clockState.eminence.destroyed) return user.toChat("<span class='warning'>There's already an Eminence!</span>"), true;
    if (!clockState.servantsActive) return user.toChat("<span class='warning'>The Ark isn't active!</span>"), true;
    if (!(user instanceof Living)) return true;
    if (!this.nominee) void this.nomination(user);
    else if (this.nominee === user) void this.cancelation(user);
    else void this.objection(user);
    return true;
  }
  /** attack_ghost(): an admin's ghost may become the Eminence outright */
  override attackGhost(user: Mob) {
    if (isAdminGhost(user)) void this.adminEminence(user);
    return true;
  }
  private async adminEminence(user: Mob) {
    if (clockState.eminence && !clockState.eminence.destroyed) return user.toChat("<span class='warning'>There's already an Eminence - too late!</span>");
    if (!clockState.servantsActive) return user.toChat("<span class='warning'>The Ark must be active first!</span>");
    if ((await prompts.alert(user, "Become the Eminence using admin?", "Become Eminence", ["Yes", "No"])) !== "Yes") return;
    const player = user.client;
    const t = this.getTurf();
    if (!player || player.mob !== user || !t || (clockState.eminence && !clockState.eminence.destroyed)) return;
    messageAdminsHtml(`<span class='danger'>Admin ${e(keyName(user))} directly became the Eminence of the cult!</span>`);
    log(LogCategory.Admin, `Admin ${keyName(user)} made themselves the Eminence.`);
    const em = world.spawn<Eminence>("/mob/camera/eminence", t);
    player.setMob(em);
    user.qdel();
    em.becomeEminence();
    hierophantMessage("<span class='bold large_brass'>Ratvar has directly assigned the Eminence!</span>");
    chime("sound/machines/clockcult/eminence_selected.ogg");
  }
  private async nomination(user: Living) {
    const choice = await prompts.alert(user, "Who would you like to nominate?", "Eminence Nomination", ["Nominate Yourself", "Nominate Ghosts", "Cancel"]);
    if (!isServant(user) || !user.canUseTopic(this) || this.nominee) return;
    if (choice === "Nominate Yourself") this.nominate(user, "self");
    else if (choice === "Nominate Ghosts") this.nominate(user, "ghosts");
  }
  private async objection(user: Living) {
    const name = this.nominee instanceof Mob ? this.nominee.name : "ghosts";
    if ((await prompts.alert(user, `Object to the selection of ${name} as Eminence?`, "Objection!", ["Object", "Cancel"])) !== "Object") return;
    if (!isServant(user) || !user.canUseTopic(this) || !this.nominee) return;
    this.reset(`<span class='brass'><b>${e(user.name)} objects to the nomination of ${e(name)}!</b> The eminence spire has been reset.</span>`);
  }
  private async cancelation(user: Living) {
    if ((await prompts.alert(user, "Cancel your nomination?", "Cancel Nomination", ["Withdraw Nomination", "Cancel"])) !== "Withdraw Nomination") return;
    if (!isServant(user) || !user.canUseTopic(this) || this.nominee !== user) return;
    this.reset(`<span class='brass'><b>${e(user.name)} has withdrawn their nomination!</b> The eminence spire has been reset.</span>`);
  }
  nominate(user: Mob, who: "self" | "ghosts") {
    if (this.nominee || !isServant(user)) return;
    this.nominee = who === "self" ? user : "ghosts";
    hierophantMessage(who === "self" ? `<span class='brass'><b>${e(user.name)} nominates themselves as the Eminence!</b> You may object by interacting with the eminence spire. The vote will otherwise pass in 30 seconds.</span>` : `<span class='brass'><b>${e(user.name)} proposes selecting an Eminence from ghosts!</b> You may object by interacting with the eminence spire. The vote will otherwise pass in 30 seconds.</span>`);
    chime("sound/machines/clockcult/ocularwarden-target.ogg");
    const id = ++this.timer;
    this.addTimer(() => id === this.timer && void this.kingmaker(), 300);
  }
  reset(msg: string) {
    hierophantMessage(msg);
    chime("sound/machines/clockcult/integration_cog_install.ogg");
    this.nominee = null;
    this.timer++;
  }
  async kingmaker() {
    const n = this.nominee;
    if (!n) return;
    const t = this.getTurf();
    if (!t) return;
    if (n instanceof Mob) {
      const player = [...world.players].find((p) => p.mob === n);
      if (!player || n.destroyed) return this.reset(`<span class='brass'><b>${e(n.name)} somehow lost their sentience!</b> The eminence spire has been reset.</span>`);
      n.playSound("sound/machines/clockcult/ark_damage.ogg", 50, false);
      n.visibleMessage(`<span class='warning'>A blast of white-hot light flows into ${e(n.name)}, vaporizing them in an instant!</span>`, "<span class='userdanger'>allthelightintheuniverseflowing.into.YOU</span>", undefined, n);
      if (n instanceof Human) for (const it of [...n.held, ...Object.values(n.slots)]) if (it) {
        n.unequip(it, true);
        it.forceMove(n.getTurf());
      }
      const em = world.spawn<Eminence>("/mob/camera/eminence", t);
      player.setMob(em);
      em.becomeEminence();
      if (n instanceof Living) n.dust();
      hierophantMessage(`<span class='bold large_brass'>${e(n.name)} has ascended into the Eminence!</span>`);
    } else {
      this.kingmaking = true;
      hierophantMessage("<span class='brass'><b>The eminence spire is now selecting a ghost to be the Eminence...</b></span>");
      const candidates = await pollGhostCandidates("Would you like to play as the servants' Eminence?", SpecialRole.ServantOfRatvar, { beSpecialFlag: SpecialRole.ServantOfRatvar, seconds: 10 });
      this.kingmaking = false;
      if (!candidates.length) return this.reset("<span class='brass'><b>No ghosts accepted the offer!</b> The eminence spire has been reset.</span>");
      this.visibleMessage(`<span class='warning'>A blast of white-hot light spirals from ${e(this.name)} in waves!</span>`);
      this.playSound("sound/machines/clockcult/ark_damage.ogg", 50, false);
      const p = pick(candidates);
      const old = p.mob;
      const em = world.spawn<Eminence>("/mob/camera/eminence", t);
      p.setMob(em);
      old?.qdel();
      em.becomeEminence();
      hierophantMessage("<span class='bold large_brass'>A ghost has ascended into the Eminence!</span>");
    }
    chime("sound/machines/clockcult/eminence_selected.ogg");
    this.nominee = null;
  }
}

/** The Eminence: the cult's invisible leader */
export class Eminence extends Mob {
  override type = "/mob/camera/eminence";
  lastWarning = 0;
  lastFailedTurf: Turf | null = null;
  /** superheated_walls: how many clockwork walls are superheated, up to SUPERHEATED_CLOCKWORK_WALL_LIMIT */
  superheatedWalls = 0;
  override initialize() {
    super.initialize();
    this.invisibility = 60;
    this.seeInvisible = 60;
    this.density = false;
    this.sight = 4 | 8 | 16;
    world.mobs.add(this);
  }
  override destroy() {
    world.mobs.delete(this);
    if (clockState.eminence === this) clockState.eminence = null;
    super.destroy();
  }
  becomeEminence() {
    addServant(this, true);
    if (clockState.eminence && clockState.eminence !== this && !clockState.eminence.destroyed) {
      this.toChat("<span class='warning'>There's already an Eminence!</span>");
      this.qdel();
      return;
    }
    clockState.eminence = this;
    this.name = "the Eminence";
    (this as Mob & { realName?: string }).realName = "the Eminence";
    this.toChat("<span class='bold large_brass'>You have been selected as the Eminence!</span>");
    this.toChat("<span class='brass'>As the Eminence, you lead the servants. Anything you say will be heard by the entire cult.</span>");
    this.toChat("<span class='brass'>Though you can move through walls, you're also incorporeal, and largely can't interact with the world except for a few ways.</span>");
    this.toChat("<span class='brass'>Additionally, unless the herald's beacon is activated, you can't understand any speech while away from Reebe.</span>");
    this.help();
    for (const a of [...this.actions]) this.removeAction(a.id);
    const add = (id: string, name: string, state: string, use: () => void) => this.addAction({ id, name, icon: CLOCK_ICON, state, bg: "bg_clock", theme: "clockcult", use });
    add("eminence_help", "Eminence Powers", "eminence_rally", () => this.help());
    add("eminence_ark", "Return to Ark", "Abscond", () => {
      const t = clockState.ark?.getTurf();
      if (!t) return this.toChat("<span class='warning'>There is no Ark!</span>");
      this.forceMove(t);
      this.client?.playSoundLocal({ file: "sound/magic/magic_missile.ogg", volume: 50 });
    });
    add("eminence_station", "Warp to Station", "warp_down", () => {
      if (!isReebe(this.z)) return this.toChat("<span class='warning'>You're already on the station!</span>");
      const spot = pick(landmarks("/obj/effect/landmark/event_spawn"))?.getTurf();
      if (spot) this.forceMove(spot);
      this.client?.playSoundLocal({ file: "sound/magic/magic_missile.ogg", volume: 50 });
    });
    add("eminence_recall", "Mass Recall", "Spatial Gateway", () => this.massRecall());
  }
  help() {
    this.toChat("<span class='bold alloy'>You can make use of certain shortcuts to perform different actions:</span>");
    this.toChat("<span class='alloy'><b>Alt-Click a clockwork wall</b> to superheat or cool it down. Superheated walls can't be destroyed by hulks or mechs and are much slower to deconstruct, and are marked by a bright red glow. This lasts indefinitely, but only 20 clockwork walls can be superheated at once.</span>");
    this.toChat("<span class='alloy'><b>Interact with the Ark</b> to initiate an emergency recall that teleports all servants directly to its location after a short delay. This can only be used a single time, or twice if the herald's beacon was activated,</span>");
    this.toChat("<span class='alloy'><b>Middle or Ctrl-Click anywhere</b> to allow you to issue a variety of contextual commands to your cult. Different objects allow for different commands. <i>Doing this on yourself will provide commands that tell the entire cult a goal.</i></span>");
  }
  massRecall() {
    const ark = clockState.ark;
    if (!ark || ark.recalling) return;
    if (!ark.recallsRemaining) return this.toChat("<span class='warning'>The Ark can no longer recall!</span>");
    this.client?.openWindow({ id: "picker:emrecall", kind: "picker", title: "Initiate mass recall?", width: 300, height: 160, data: { ui: "eminence", action: "recall", arg: "choice", options: [{ id: "yes", name: "Yes" }, { id: "no", name: "No" }] } });
  }
  override relayMove(dir: number) {
    const here = this.getTurf();
    const dest = here?.getStep?.(dir);
    this.dir = dir;
    if (!dest) return;
    if (!clockState.ratvarAwakens && !dest.isType("/turf/open/indestructible/reebe_void")) {
      if (dest.contents.some((c) => c.isType("/obj/effect/blessing"))) {
        if (this.lastFailedTurf !== dest) {
          dest.visibleMessage(`<span class='warning'>${e(dest.name)} suddenly emits a ringing sound!</span>`);
          dest.playSound("sound/machines/clockcult/ark_damage.ogg", 75, false);
          this.lastFailedTurf = dest;
        }
        if (Date.now() - this.lastWarning >= 3000) {
          this.lastWarning = Date.now();
          this.toChat("<span class='warning'>This turf is consecrated and can't be crossed!</span>");
        }
        return;
      }
      if (dest.area.isType("/area/chapel")) {
        if (Date.now() - this.lastWarning >= 3000) {
          this.lastWarning = Date.now();
          this.toChat("<span class='warning'>The Chapel is hallowed ground under a heretical deity, and can't be accessed!</span>");
        }
        return;
      }
    } else if (clockState.ratvarAwakens) {
      for (const t of world.turfsInRange(this, 5)) if (prob(166 - cheb(this, t) * 33)) ratvarAct(t);
    }
    this.setLoc(dest, true);
  }
  override say(message: string) {
    if (cannotSendIC(this.client, message)) return;
    message = message.trim().slice(0, 1024);
    if (!message) return;
    log(LogCategory.Say, `${this.userkey} (clockwork eminence): ${message}`);
    if (clockState.ratvarAwakens) {
      this.visibleMessage(`<span class='brass'><b>You feel light slam into your mind and form words:</b> "${e(message.charAt(0).toUpperCase() + message.slice(1))}"</span>`);
      this.playSound("sound/machines/clockcult/ark_scream.ogg", 50, false);
    }
    const msg = `<span class='big brass'><b>The ${clockState.ratvarAwakens ? "Radiance" : "Eminence"}:</b> "${e(message)}"</span>`;
    for (const m of servantsAndGhosts()) m.toChat(m instanceof Observer ? `<a href='?follow=${this.id}'>(F)</a> ${msg}` : msg);
  }
  /** Hear(): away from Reebe the Eminence only understands the servants, until Ratvar is near */
  override hear(speaker: Atom, html: string) {
    const source = (speaker as Atom & { source?: Atom }).source ?? speaker;
    const understood = isReebe(this.z) || (source instanceof Mob && isServant(source)) || clockState.ratvarApproaches || clockState.ratvarAwakens;
    this.toChat(understood ? html : `<i>${e(source.name)} says something, but you can't understand any of it...</i>`);
  }
  /** ratvar_act(): by the Justiciar's light, the Radiance, for all to see */
  ratvarAct() {
    this.name = "Radiance";
    this.realName = "Radiance";
    this.desc = "The light, forgotten.";
    this.resize = 2;
    this.invisibility = 5;
  }
  /** Commands: on yourself for cult-wide orders, on a thing for a marker */
  issueCommand(target: Atom) {
    const commands = target === this
      ? ["Defend the Ark!", "Advance!", "Retreat!", "Generate Power", "Build Defenses (Bottom-Up)", "Build Defenses (Top-Down)"]
      : ["Rally Here", "Regroup Here", "Avoid This Area", "Reinforce This Area", ...(target instanceof ClockworkPowered ? [...(!canAccessClockworkPower(target) ? ["Power This Structure"] : []), ...(target.objIntegrity < target.maxIntegrity ? ["Repair This Structure"] : [])] : [])];
    this.client?.openWindow({ id: "picker:emcommand", kind: "picker", title: "Choose a command to issue to your cult!", width: 320, height: 300, data: { ui: "eminence", action: "command", arg: "choice", extra: { target: target.id }, options: commands.map((c) => ({ id: c, name: c })) } });
  }
  command(choice: string, target: Atom | null) {
    const where = target && target !== this ? target : null;
    const lines: Record<string, [string, string | null]> = {
      "Rally Here": [`The Eminence orders an offensive rally at ${e(where?.name ?? "")} to the GETDIR!`, "eminence_rally"],
      "Regroup Here": [`The Eminence orders a regroup to ${e(where?.name ?? "")} to the GETDIR!`, "eminence_rally"],
      "Avoid This Area": ["The Eminence has designated the area to your GETDIR as dangerous and to be avoided!", "eminence_avoid"],
      "Reinforce This Area": ["The Eminence orders the defense and fortification of the area to your GETDIR!", "eminence_reinforce"],
      "Power This Structure": [`${e(where?.name ?? "")} to your GETDIR has no power! Turn it on and make sure there's a sigil of transmission nearby!`, "eminence_unlimited_power"],
      "Repair This Structure": [`The Eminence orders that ${e(where?.name ?? "")} to your GETDIR should be repaired ASAP!`, "eminence_repair"],
      "Defend the Ark!": ["The Eminence orders immediate defense of the Ark!", null],
      "Advance!": ["The Eminence commands you push forward!", null],
      "Retreat!": ["The Eminence has sounded the retreat! Fall back!", null],
      "Generate Power": ["The Eminence orders more power! Build power generations on the station!", null],
      "Build Defenses (Bottom-Up)": ["The Eminence orders that defenses should be built starting from the bottom of Reebe!", null],
      "Build Defenses (Top-Down)": ["The Eminence orders that defenses should be built starting from the top of Reebe!", null],
    };
    const entry = lines[choice];
    if (!entry) return;
    const [text, marker] = entry;
    if (marker && where) {
      const t = where.getTurf();
      if (t) world.spawn("/obj/effect/temp_visual/ratvar/command_point", t, { iconState: marker });
      for (const m of servantsAndGhosts()) {
        m.toChat(`<span class='large_brass'>${text.replace("GETDIR", dirName(m, where))}</span>`);
        m.client?.playSoundLocal({ file: "sound/machines/clockcult/eminence_command.ogg", volume: 75 });
      }
    } else {
      hierophantMessage(`<span class='bold large_brass'>${text}</span>`);
      chime("sound/machines/clockcult/eminence_command.ogg", 75);
    }
  }
  /** ClickOn(): shift calls examine() (whose lines nothing prints, so the Eminence sees nothing), alt superheats a clockwork wall, middle or ctrl issues a command; a plain click
   *  recalls to the Ark or works a trap trigger */
  override clickOn(A: Atom, params: ClickParams) {
    if (params.shift) return void A.examine(this);
    if (params.alt && A instanceof ClockworkWall) return this.superheat(A);
    if (params.button === "middle" || params.ctrl) return void this.issueCommand(A);
    if (A === clockState.ark) return void this.massRecall();
    if (A instanceof TrapTrigger) {
      A.visibleMessage(`<span class='danger'>${e(A.name)} clunks as it's activated remotely.</span>`);
      this.toChat(`<span class='brass'>You activate ${e(A.name)}.</span>`);
      A.activate();
    }
  }
  /** superheat_wall() */
  superheat(wall: ClockworkWall) {
    if (this.superheatedWalls >= SUPERHEATED_CLOCKWORK_WALL_LIMIT && !wall.heated) return this.toChat("<span class='warning'>You're exerting all of your power superheating this many walls already! Cool some down first!</span>");
    wall.turnUpTheHeat();
    if (wall.heated) {
      this.superheatedWalls++;
      this.toChat(`<span class='neovgre_small'>You superheat ${e(wall.name)}. <b>Superheated walls:</b> ${this.superheatedWalls}/${SUPERHEATED_CLOCKWORK_WALL_LIMIT}</span>`);
    } else {
      this.superheatedWalls--;
      this.toChat(`<span class='neovgre_small'>You cool ${e(wall.name)}. <b>Superheated walls:</b> ${this.superheatedWalls}/${SUPERHEATED_CLOCKWORK_WALL_LIMIT}</span>`);
    }
  }
}
/** SUPERHEATED_CLOCKWORK_WALL_LIMIT */
const SUPERHEATED_CLOCKWORK_WALL_LIMIT = 20;
function dirName(from: Atom, to: Atom) {
  const dx = Math.sign(to.x - from.x);
  const dy = Math.sign(to.y - from.y);
  return `${dy > 0 ? "north" : dy < 0 ? "south" : ""}${dx > 0 ? "east" : dx < 0 ? "west" : ""}` || "location";
}
registerUI("eminence", (p, action, params) => {
  const em = p.mob;
  if (!(em instanceof Eminence)) return;
  if (action === "recall" && params.choice === "yes") {
    const ark = clockState.ark;
    if (ark && !ark.destroyed && !ark.recalling && ark.recallsRemaining && ark.objIntegrity > 0) ark.initiateMassRecall();
  } else if (action === "command") {
    const extra = (params.extra ?? {}) as Record<string, unknown>;
    const target = world.atoms.get(Number(extra.target)) ?? null;
    em.command(String(params.choice ?? ""), target);
  }
});
// ---- traps and their triggers, linked with a slab ----
export class ClockTrap extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/trap";
  wiredTo = new Set<ClockTrap>();
  override destroy() {
    for (const t of this.wiredTo) t.wiredTo.delete(this);
    super.destroy();
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) {
      out.push("It's wired to:");
      if (!this.wiredTo.size) out.push("Nothing.");
      for (const o of this.wiredTo) {
        const d = cheb(this, o);
        out.push(`${e(o.name)} (${d === 0 ? "same tile" : `${d} tiles ${dirName(this, o)}`})`);
      }
    }
    return out;
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>) {
    if (item instanceof ClockworkSlab && isServant(user)) {
      const linking = item.linking as ClockTrap | null;
      if (!linking || linking.destroyed) {
        user.toChat("<span class='notice'>Beginning link. Alt-click the slab to cancel, or use it on another trap object to link the two.</span>");
        item.linking = this;
      } else if (linking === this) {
        user.toChat("<span class='warning'>You can't link something to itself!</span>");
      } else if (this.wiredTo.has(linking)) user.toChat("<span class='warning'>These two objects are already connected!</span>");
      else if (linking.z !== this.z) user.toChat("<span class='warning'>You'd need a <b>much</b> tougher slab to link two objects in different sectors.</span>");
      else {
        user.toChat(`<span class='notice'>You link ${e(linking.name)} with ${e(this.name)}.</span>`);
        this.wiredTo.add(linking);
        linking.wiredTo.add(this);
        item.linking = null;
      }
      return true;
    }
    if (isServant(user) && item.toolBehaviour === "wrench") {
      user.toChat(`<span class='notice'>You break down the delicate components of ${e(this.name)} into brass.</span>`);
      item.playSound("sound/items/ratchet.ogg", 50, true);
      world.spawn("/obj/item/stack/tile/brass", this.getTurf());
      this.qdel();
      return true;
    }
    if (isServant(user) && item.toolBehaviour === "wirecutter") {
      if (!this.wiredTo.size) return user.toChat(`<span class='warning'>${e(this.name)} has no connections!</span>`), true;
      user.toChat(`<span class='notice'>You sever all connections to ${e(this.name)}.</span>`);
      item.playSound("sound/items/wirecutter.ogg", 50, true);
      for (const t of this.wiredTo) t.wiredTo.delete(this);
      this.wiredTo.clear();
      return true;
    }
    return super.attackBy(item, user, params);
  }
  activate() {}
}
export class TrapTrigger extends ClockTrap {
  override type = "/obj/structure/destructible/clockwork/trap/trigger";
  override breakMessage = "<span class='warning'>The trigger breaks apart!</span>";
  override density = false;
  override initialize() {
    super.initialize();
    const t = this.getTurf();
    if (t) for (const c of t.contents) if (c instanceof ClockTrap && !(c instanceof TrapTrigger)) {
      this.wiredTo.add(c);
      c.wiredTo.add(this);
    }
  }
  override activate() {
    for (const t of this.wiredTo) if (!(t instanceof TrapTrigger)) t.activate();
  }
}
// The trap's builder hears which traps beneath it the trigger linked with
world.events.on("stackBuilt", (built: Atom, user: Mob) => {
  if (!(built instanceof TrapTrigger)) return;
  for (const c of built.wiredTo) user.toChat(`<span class='alloy'>${e(built.name)} automatically links with ${e(c.name)} beneath it.</span>`);
});
export class Lever extends TrapTrigger {
  override type = "/obj/structure/destructible/clockwork/trap/trigger/lever";
  override attackHand(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} pulls ${e(this.name)}!</span>`, `<span class='notice'>You pull ${e(this.name)}. It clicks, then lifts back upwards.</span>`, undefined, user);
    if (this.wiredTo.size) this.audibleMessage("<i>You hear gears clanking.</i>");
    this.playSound("sound/items/deconstruct.ogg", 50, true);
    this.activate();
    return true;
  }
}
export class Repeater extends TrapTrigger {
  override type = "/obj/structure/destructible/clockwork/trap/trigger/repeater";
  running = false;
  private next = 0;
  override attackHand(user: Mob) {
    if (!isServant(user)) return false;
    this.running = !this.running;
    user.toChat(`<span class='notice'>${this.running ? `You activate ${e(this.name)}.` : `You halt ${e(this.name)}'s ticking.`}</span>`);
    this.iconState = this.running ? "repeater_on" : "repeater";
    return true;
  }
  tick() {
    if (!this.running || Date.now() < this.next) return;
    this.next = Date.now() + 1000;
    this.activate();
    this.playSound("sound/items/screwdriver2.ogg", 25, false);
  }
}
export class PressureSensor extends TrapTrigger {
  override type = "/obj/structure/destructible/clockwork/trap/trigger/pressure_sensor";
  override crossed(a: Movable, oldLoc: Atom | null) {
    super.crossed(a, oldLoc);
    if (!(a instanceof Living) || isServant(a)) return;
    if (a.stat !== Stat.Conscious || a.moveIntent === "walk" || a.isLying()) return;
    this.audibleMessage("<i>*click*</i>");
    this.playSound("sound/items/screwdriver2.ogg", 50, true);
    this.activate();
  }
}
export class SteamVent extends ClockTrap {
  override type = "/obj/structure/destructible/clockwork/trap/steam_vent";
  override density = false;
  override breakMessage = "<span class='warning'>The vent snaps and collapses!</span>";
  override activate() {
    this.opacity = !this.opacity;
    this.iconState = `steam_vent_${this.opacity ? 1 : 0}`;
    this.playSound(this.opacity ? "sound/machines/clockcult/steam_whoosh.ogg" : "sound/machines/clockcult/integration_cog_install.ogg", 50, true);
  }
  override crossed(a: Movable, oldLoc: Atom | null) {
    super.crossed(a, oldLoc);
    if (a instanceof Living && this.opacity) a.adjustFireStacks(-1);
  }
}
export class BrassSkewer extends ClockTrap {
  override type = "/obj/structure/destructible/clockwork/trap/brass_skewer";
  override density = false;
  override breakMessage = "<span class='warning'>The skewer snaps in two!</span>";
  override canBuckle = true;
  override buckleLying = 0;
  override bucklePreventsPull = true;
  wiggling = false;
  private get impaled(): Living | null {
    return (this.buckledMobs[0] as Living | undefined) ?? null;
  }
  override destroy() {
    const l = this.impaled;
    if (l instanceof Carbon) {
      l.paralyze(100);
      l.visibleMessage(`<span class='warning'>${e(l.name)} is maimed as the skewer shatters while still in ${pTheir(l)} body!</span>`);
      l.adjustBruteLoss(15);
    }
    super.destroy();
  }
  tick() {
    if (this.density) this.impaled?.adjustBruteLoss(0.05);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (this.buckledMobs.includes(user)) return user.toChat("<span class='warning'>You can't reach!</span>"), true;
    return super.attackBy(item, user, params);
  }
  /** Whoever is stuck on it takes the shot */
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    return this.impaled ? this.impaled.bulletAct(P, defZone) : super.bulletAct(P, defZone);
  }
  override activate() {
    if (this.density) return;
    const t = this.getTurf();
    const victim = t?.contents.find((c): c is Living => c instanceof Living);
    if (victim) {
      if (victim instanceof Cyborg) {
        if (victim.stat === Stat.Conscious) {
          victim.visibleMessage(`<span class='boldwarning'>A massive brass spike erupts from the ground, rending ${e(victim.name)}'s chassis but shattering into pieces!</span>`, "<span class='userdanger'>A massive brass spike rips through your chassis and bursts into shrapnel in your casing!</span>", undefined, victim);
          victim.adjustBruteLoss(50);
          victim.stun(20);
          this.addTimer(() => this.destroyed || this.takeDamage(this.maxIntegrity), 1);
        }
      } else {
        victim.visibleMessage(`<span class='boldwarning'>A massive brass spike erupts from the ground, impaling ${e(victim.name)}!</span>`, "<span class='userdanger'>A massive brass spike rams through your chest, hoisting you into the air!</span>", undefined, victim);
        victim.emote("scream");
        victim.playSound("sound/effects/splat.ogg", 50, true);
        victim.playSound("sound/misc/desceration-03.ogg", 50, true);
        victim.applyDamage(20, "brute", "chest");
      }
      // So players can click the tile it's on to pull them off
      this.mouseOpacity = 2;
      this.buckleMob(victim, true);
    } else this.visibleMessage("<span class='danger'>A massive brass spike erupts from the ground!</span>");
    this.playSound("sound/machines/clockcult/brass_skewer.ogg", 75, false);
    this.iconState = "brass_skewer_extended";
    this.density = true;
    this.desc = `A vicious brass spike protruding from the ground like a stala${pick(["gm", "ct"])}ite. It makes you sick to look at.`;
  }
  override buildOverlays(): Overlay[] {
    // The tip, through whoever is on it
    return [...super.buildOverlays(), ...(this.impaled ? [{ icon: this.icon, state: "brass_skewer_pokeybit", over: 4.1 }] : [])];
  }
  override userBuckleMob(): boolean {
    return false;
  }
  override postBuckleMob(M: Mob) {
    M.pixelY = 3;
    this.updateIcon();
  }
  override postUnbuckleMob(M: Mob) {
    M.pixelY = Number(initial(M.type, "pixelY") ?? 0);
    this.updateIcon();
  }
  /** user_unbuckle_mob(): getting off takes a while, and hurts */
  override userUnbuckleMob(M: Mob, user: Mob): Mob | null {
    if (M instanceof Living) void this.comeFree(M, user);
    return null;
  }
  private async comeFree(M: Living, user: Mob) {
    const m = e(M.name), u = e(user.name), it = e(this.name);
    if (user === M) {
      if (this.wiggling) return;
      M.visibleMessage(`<span class='warning'>${u} starts wriggling off of ${it}!</span>`, `<span class='danger'>You start agonizingly working your way off of ${it}...</span>`);
      this.wiggling = true;
      const ok = await M.doAfter(300, M, { needHands: false });
      this.wiggling = false;
      if (!ok) {
        M.visibleMessage(`<span class='warning'>${u} slides back down ${it}!</span>`);
        M.emote("scream");
        M.applyDamage(10, "brute", "chest");
        M.playSound("sound/misc/desceration-03.ogg", 50, true);
        return;
      }
    } else {
      user.visibleMessage(`<span class='danger'>${u} starts tenderly lifting ${m} off of ${it}...</span>`, `<span class='danger'>You start tenderly lifting ${m} off of ${it}...</span>`);
      if (!(await user.doAfter(60, M))) {
        M.visibleMessage(`<span class='warning'>${m} painfully slides back down ${it}.</span>`);
        M.emote("moan");
        return;
      }
    }
    if (M.buckledTo !== this) return;
    M.visibleMessage(`<span class='danger'>${m} comes free of ${it} with a squelching pop!</span>`, `<span class='boldannounce'>You come free of ${it}!</span>`);
    M.paralyze(30);
    M.playSound("sound/misc/desceration-03.ogg", 50, true);
    this.unbuckleMob(M);
  }
}

// ---- construct shells, clockwork mobs, the marauder and the cogscarab ----
export class ConstructChassis extends ClockworkItem {
  override type = "/obj/item/clockwork/construct_chassis";
  constructName = "basic construct";
  constructDesc = "<span class='alloy'>There is no construct for this chassis. Report this to a coder.</span>";
  creationMessage = "<span class='brass'>The chassis shudders and hums to life!</span>";
  constructType = "";
  infiniteResources = true;
  /** The spawners menu shows the construct's description */
  get flavourText() {
    return this.constructDesc;
  }
  override destroy() {
    unregisterSpawner(this);
    super.destroy();
  }
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/clockwork/construct_chassis/clockwork_marauder")) {
      this.constructName = "clockwork marauder";
      this.constructDesc = "<span class='neovgre_small'>It will become a <b>clockwork marauder,</b> a well-rounded frontline combatant.</span>";
      this.creationMessage = "<span class='neovgre_small bold'>Crimson fire begins to rage in the armor as it rises into the air with its armaments!</span>";
      this.constructType = "/mob/living/simple_animal/hostile/clockwork/marauder";
    } else if (this.isType("/obj/item/clockwork/construct_chassis/cogscarab")) {
      this.constructName = "cogscarab";
      this.constructDesc = "<span class='alloy'>It will become a <b>cogscarab,</b> a small and fragile drone that builds, repairs, and maintains.</span>";
      this.creationMessage = "<span class='alloy bold'>The cogscarab clicks and whirrs as it hops up and springs to life!</span>";
      this.constructType = "/mob/living/simple_animal/drone/cogscarab";
      if (clockState.servantsActive) this.infiniteResources = false;
    }
    if (this.constructType) {
      registerSpawner(this);
      const a = this.getTurf()?.area;
      if (a && !world.loading) notifyGhosts(`A ${e(this.constructName)} chassis has been created in ${e(a.name)}!`, { sound: "sound/magic/clockwork/fellowship_armory.ogg", source: this, action: "attack", ignoreKey: "construct" });
    }
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (isServant(user) || user instanceof Observer) out.push(this.constructDesc);
    return out;
  }
  override attackHand(user: Mob) {
    if (this.wClass >= 5) return user.toChat(`<span class='warning'>${e(this.name)} is too cumbersome to carry! Drag it around instead!</span>`), true;
    return super.attackHand(user);
  }
  override attackGhost(user: Mob) {
    if (!(user instanceof Observer) || !this.constructType) return false;
    if (this.destroyed) return user.toChat("<span class='danger'>You were too late! Better luck next time.</span>"), true;
    const t = this.getTurf();
    if (t) user.forceMove(t);
    user.client?.openWindow({ id: `picker:chassis${this.id}`, kind: "picker", title: `Become a ${this.constructName}? You can no longer be cloned!`, width: 320, height: 160, data: { ui: "clockchassis", action: "take", arg: "choice", extra: { chassis: this.id }, options: [{ id: "yes", name: "Yes" }, { id: "no", name: "Cancel" }] } });
    return true;
  }
  spawnFor(ghost: Observer) {
    if (this.destroyed) return void ghost.toChat("<span class='danger'>You were too late! Better luck next time.</span>");
    const t = this.getTurf();
    if (!t) return;
    this.preSpawn();
    this.visibleMessage(this.creationMessage);
    const mob = world.spawn<Mob>(this.constructType, t);
    const player = [...world.players].find((p) => p.mob === ghost);
    player?.setMob(mob);
    if (mob instanceof ClockworkMob) mob.login();
    this.postSpawn(mob);
    ghost.qdel();
    this.qdel();
  }
  /** seasonal_hat: one holiday hat shared by every cogscarab, picked the first time one is made */
  private static seasonalHat: string | null = null;
  /** pre_spawn(): during rounds when they can't reach the station, cogscarabs get to experiment */
  preSpawn() {
    if (!this.isType("/obj/item/clockwork/construct_chassis/cogscarab")) return;
    if (this.infiniteResources) this.constructType = "/mob/living/simple_animal/drone/cogscarab/ratvar";
    if (!ConstructChassis.seasonalHat) {
      const shell = droneShells.size > 0;
      const hats = holidayDroneHats();
      ConstructChassis.seasonalHat = shell && hats.length ? pick(hats) : "none";
    }
  }
  /** post_spawn(): free building and scripture, and the holiday hat */
  postSpawn(construct: Mob) {
    if (!this.isType("/obj/item/clockwork/construct_chassis/cogscarab") || !this.infiniteResources) return;
    for (const F of construct.getAllContents()) {
      if (F instanceof ReplicaFabricator) F.usesPower = false;
      if (F instanceof ClockworkSlab) F.noCost = true;
    }
    const hat = ConstructChassis.seasonalHat;
    if (hat && hat !== "none" && construct instanceof Drone) construct.equipToSlotOrDel(world.spawn<Item>(hat, construct), DroneSlot.Head);
  }
}
registerUI("clockchassis", (p, _action, params) => {
  const ghost = p.mob;
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const chassis = [...clockObjects].find((x): x is ConstructChassis => x instanceof ConstructChassis && x.id === Number(extra.chassis));
  if (!(ghost instanceof Observer) || params.choice !== "yes") return;
  if (!chassis) return ghost.toChat("<span class='danger'>You were too late! Better luck next time.</span>");
  chassis.spawnFor(ghost);
});

/** The base clockwork mob */
export class ClockworkMob extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/clockwork";
  playstyleString = "<span class='heavy_brass'>You are a bug, yell at whoever spawned you!</span>";
  empowerString = "<span class='heavy_brass'>You have nothing to empower, yell at the coders!</span>";
  private lastHit = 0;
  override initialize() {
    super.initialize();
    this.faction = ["neutral", "ratvar"];
    this.atmosRequirements = null;
    this.minbodytemp = 0;
    this.maxbodytemp = Infinity;
    this.delOnDeath = 1;
    this.updateValues();
  }
  login() {
    addServant(this, true);
    this.toChat(this.playstyleString);
    if (clockState.ratvarApproaches) this.toChat(this.empowerString);
  }
  updateValues() {}
  ratvarAct() {
    this.revive(true);
  }
  override examine(user: Mob) {
    const out = [`<span class='brass'>*---------*<br>This is a <b>${e(this.name)}</b>!<br>${e(this.desc ?? "")}`];
    if (this.health < this.maxHealth) out.push(this.health >= this.maxHealth / 2 ? "<span class='warning'>It looks slightly dented.</span>" : "<span class='warning'><b>It looks severely dented!</b></span>");
    const extra = this.examineInfo();
    if (extra) out.push(extra);
    out.push("*---------*</span>");
    return out;
  }
  examineInfo(): string {
    return "";
  }
  /** Players swing at whatever they click */
  override unarmedAttack(target: Atom, proximity: boolean) {
    if (Date.now() - this.lastHit < 800) return;
    this.lastHit = Date.now();
    this.doAttackAnimation?.(target);
    if (target instanceof Living) {
      if (isServant(target)) return;
      target.attackedUnarmed(this, rand(this.meleeDamageLower, this.meleeDamageUpper), this.attacktext, this.attackSound ?? "sound/weapons/bladeslice.ogg");
      return;
    }
    if (target instanceof Structure && !(target instanceof ClockworkStructure)) {
      target.takeDamage(this.objDamage, "brute", "melee");
      this.playSound(this.attackSound ?? "sound/weapons/bladeslice.ogg", 50, true);
      return;
    }
    return super.unarmedAttack(target, proximity);
  }
}
export class Marauder extends ClockworkMob {
  override type = "/mob/living/simple_animal/hostile/clockwork/marauder";
  override playstyleString = "<span class='big bold'><span class='neovgre'>You are a clockwork marauder,</span></span><b> a well-rounded frontline construct of Ratvar. Although you have no unique abilities, you're a fearsome fighter in one-on-one combat, and your shield protects from projectiles!<br><br>Obey the Servants and do as they tell you. Your primary goal is to defend the Ark from destruction; they are your allies in this, and should be protected from harm.</b>";
  override empowerString = "<span class='neovgre'>The Anima Bulwark's power flows through you! Your weapon will strike harder, your armor is sturdier, and your shield is more durable.</span>";
  maxShieldHealth = 3;
  shieldHealth = 3;
  shieldRegen = 0;
  /** speed: added to the move delay (slower when badly hurt, faster under Ratvar) */
  override speed = 0;
  override updateValues() {
    if (clockState.ratvarAwakens) {
      this.maxHealth = 300;
      this.health = Math.max(this.health, 300);
      this.meleeDamageLower = this.meleeDamageUpper = 25;
      this.attacktext = "devastates";
      this.speed = -1;
      this.objDamage = 100;
      this.maxShieldHealth = Infinity;
    } else if (clockState.ratvarApproaches) {
      this.meleeDamageLower = this.meleeDamageUpper = 15;
      this.attacktext = "carves";
      this.objDamage = 50;
      this.maxShieldHealth = 4;
    }
  }
  override examineInfo() {
    return this.shieldHealth ? "" : "<span class='warning'>Its shield has been destroyed!</span>";
  }
  tick() {
    if (this.stat === Stat.Dead) return;
    this.speed = !clockState.ratvarAwakens && this.health / this.maxHealth <= 0.4 ? 1 : clockState.ratvarAwakens ? -1 : 0;
    if (this.shieldHealth < this.maxShieldHealth && Date.now() >= this.shieldRegen) {
      this.shieldRegen = Date.now() + 20000;
      this.shieldHealth++;
      this.toChat(`<span class='neovgre'>Your shield has recovered, <b>${this.shieldHealth}</b> blocks remaining!</span>`);
      this.client?.playSoundLocal({ file: "sound/effects/glassbr1.ogg", volume: 75 });
    }
  }
  override adjustBruteLoss(amount: number, update = true) {
    if (amount > 0) for (const m of world.mobsInView(this, 2)) {
      if (m instanceof Human && cheb(m, this) <= 2 && m.held.some((h) => h?.isType("/obj/item/nullrod"))) {
        this.toChat("<span class='userdanger'>The presence of a brandished holy artifact weakens your armor!</span>");
        amount *= 4;
        break;
      }
    }
    return super.adjustBruteLoss(amount, update);
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (this.deflect(P)) return BulletAct.Block;
    return super.bulletAct(P, defZone);
  }
  /** deflect_projectile() */
  deflect(p: Projectile) {
    if (!this.shieldHealth) return false;
    const energy = p.isType("/obj/item/projectile/energy") || p.isType("/obj/item/projectile/beam");
    this.visibleMessage(`<span class='danger'>${e(this.name)} deflects ${e(p.name)} with its shield!</span>`, `<span class='danger'>You block ${e(p.name)} with your shield! <i>Blocks left:</i> <b>${this.shieldHealth - 1}</b></span>`, undefined, this);
    this.playSound(energy ? "sound/weapons/effects/searwall.ogg" : "sound/weapons/effects/ric1.ogg", 50, true);
    this.shieldHealth--;
    if (!this.shieldHealth) {
      this.visibleMessage(`<span class='warning'>${e(this.name)}'s shield breaks from deflecting the attack!</span>`, "<span class='boldwarning'>Your shield breaks! Give it some time to recover...</span>", undefined, this);
      this.playSound("sound/effects/glassbr2.ogg", 100, true);
    }
    this.shieldRegen = Date.now() + 20000;
    return true;
  }
  override death(gibbed = false) {
    this.visibleMessage(`<span class='danger'>${e(this.name)}'s equipment clatters lifelessly to the ground as the red flames within dissipate.</span>`, "<span class='userdanger'>Dented and scratched, your armor falls away, and your fragile form breaks apart without its protection.</span>", undefined, this);
    super.death(gibbed);
  }
}
/** The cogscarab: a small brass builder with a fabricator built in */
/** /mob/living/simple_animal/drone/cogscarab: Ratvar's builder drone, with a brass toolbox in its internal storage */
export class Cogscarab extends Drone {
  override type = "/mob/living/simple_animal/drone/cogscarab";
  override initialize() {
    super.initialize();
    this.lightRange = 2;
    this.lightPower = 0.5;
    // We don't have free access
    this.accessCard?.qdel();
    this.accessCard = null;
  }
  /** Login(): a servant, if it isn't one already */
  override possessedBy(player: Player) {
    super.possessedBy(player);
    addServant(this, true);
    this.toChat(`<b>You yourself are one of these servants, and will be able to utilize almost anything they can${clockState.ratvarAwakens ? "" : ", <i>excluding a clockwork slab</i>"}.</b>`);
  }
  override binarycheck() {
    return false;
  }
  /** alert_drones(): the Hierophant Network instead of the drone network */
  override alertDrones(msg: string, deadCanHear = false) {
    if (msg === droneNetConnect(this.name)) msg = `<span class='brass'><i>Hierophant Network:</i> ${e(this.name)} activated.</span>`;
    else if (msg === droneNetDisconnect(this.name)) msg = `<span class='brass'><i>Hierophant Network:</i></span> <span class='alloy'>${e(this.name)} disabled.</span>`;
    super.alertDrones(msg, deadCanHear);
  }
  override async tryReactivate(user: Living) {
    if (!isServant(user)) return user.toChat(`<span class='warning'>You fiddle around with ${e(this.name)} to no avail.</span>`);
    return super.tryReactivate(user);
  }
  /** can_use_guns(): only once Ratvar has awoken */
  override canUseGuns() {
    return !!clockState.ratvarAwakens;
  }
  override getArmorEffectiveness() {
    return clockState.ratvarAwakens ? 1 : super.getArmorEffectiveness();
  }
  override triggerAlarm() {}
  override cancelAlarm() {}
  /** We don't get hacked or care about it */
  override updateDroneHack() {}
  /** drone_chat(): over the Hierophant Network */
  override droneChat(msg: string) {
    titledHierophantMessage(this, msg, "nezbere", "brass", "Construct");
  }
  override ratvarAct() {
    this.fullyHeal(true);
  }
  /** update_icons(): flipped over while incapacitated */
  override updateIconState() {
    if (this.stat !== Stat.Dead) this.iconState = this.incapacitated() ? `${this.visualAppearence}_flipped` : this.visualAppearence;
    else this.iconState = `${this.visualAppearence}_dead`;
  }
}

// ---- the taunting trail (Taunting Tirade's smoke) ----
export class TauntingTrail extends ClockworkStructure {
  override type = "/obj/structure/destructible/clockwork/taunting_trail";
  override density = true;
  override breakSound = "sound/magic/teleport_app.ogg";
  override debris: [string, number][] = [];
  override initialize() {
    super.initialize();
    this.addTimer(() => this.destroyed || this.qdel(), 15);
  }
  override canPass() {
    return true;
  }
  override crossed(a: Movable, oldLoc: Atom | null) {
    super.crossed(a, oldLoc);
    this.affect(a);
  }
  override bumpedBy(a: Movable) {
    this.affect(a);
  }
  affect(l: Atom) {
    if (!(l instanceof Living) || isServant(l)) return;
    if (!antiMagicCheck(l, true, false, false, 0)) {
      l.confused = Math.min(l.confused + 15, 50);
      l.dizziness = Math.min(l.dizziness + 15, 50);
      if (l.confused >= 25) l.paralyze(Math.floor(l.confused * 0.8));
    }
    this.takeDamage(this.maxIntegrity);
  }
}

// ---- processing for everything above ----
world.events.on("clockProcess", () => {
  for (const o of [...clockObjects]) {
    if (o.destroyed) continue;
    if (o instanceof ManiaMotor || o instanceof ClockworkObelisk || o instanceof HeraldsBeacon || o instanceof Repeater || o instanceof BrassSkewer) o.tick();
  }
  for (const m of world.mobs) if (m instanceof Marauder) m.tick();
});
world.events.on("ratvarAwakens", () => {
  for (const m of world.mobs) if (m instanceof ClockworkMob) {
    m.updateValues();
    m.ratvarAct();
  }
});

// ---- the Application scripture (scripture_applications.dm) ----
/** Sigil of Transmission: drains and stores power for clockwork structures */
class SigilOfTransmissionScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/sigil_of_transmission";
}
/** Mania Motor: Sevtug's whispers in the minds of nearby non-servants, for power */
class ManiaMotorScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/mania_motor";
}
/** Clockwork Obelisk: broadcasts messages or opens gateways, for power */
class ClockworkObeliskScripture extends CreateObjectScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/clockwork_obelisk";
}
/** How long a marauder summoning strains the Hierophant Network, and how much slower each one makes the next */
const MARAUDER_SCRIPTURE_SCALING_THRESHOLD = 600;
const MARAUDER_SCRIPTURE_SCALING_TIME = 20;
const MARAUDER_SCRIPTURE_SCALING_MAX = 300;
/** Clockwork Marauder: a shell for a well-rounded frontline fighter */
class ClockworkMarauderScripture extends ConstructScripture {
  static override readonly path = "/datum/clockwork_scripture/create_object/construct/clockwork_marauder";
  static recentMarauders = 0;
  static scaledRecitalTime = 0;

  /** One per four human servants, at most three, less one for each recent summoning */
  override updateConstructLimit() {
    let humanServants = 0;
    for (const L of allServants()) if (L instanceof Human && L.stat !== Stat.Dead) humanServants++;
    this.constructLimit = Math.round(Math.max(1, Math.min(humanServants / 4, 3))) - ClockworkMarauderScripture.recentMarauders;
    if (ClockworkMarauderScripture.recentMarauders) this.invoker.toChat(`<span class='warning'>The Hierophant Network is depleted by a summoning in the last ${displayTimeText(MARAUDER_SCRIPTURE_SCALING_THRESHOLD, 1)} - limiting the number of available marauders by ${ClockworkMarauderScripture.recentMarauders}!</span>`);
  }
  override preRecital() {
    const recent = ClockworkMarauderScripture.recentMarauders;
    if (recent) {
      ClockworkMarauderScripture.scaledRecitalTime = Math.min(recent * MARAUDER_SCRIPTURE_SCALING_TIME, MARAUDER_SCRIPTURE_SCALING_MAX);
      this.invoker.toChat(`<span class='warning'>The Hierophant Network is under strain from repeated summoning, making this scripture ${displayTimeText(ClockworkMarauderScripture.scaledRecitalTime)} slower!</span>`);
      this.channelTime += ClockworkMarauderScripture.scaledRecitalTime;
    }
  }
  override async scriptureEffects() {
    const made = await super.scriptureEffects();
    ClockworkMarauderScripture.recentMarauders++;
    globalProc.addTimer(() => ClockworkMarauderScripture.recentMarauders--, MARAUDER_SCRIPTURE_SCALING_THRESHOLD);
    return made;
  }
}
for (const cls of [SigilOfTransmissionScripture, ManiaMotorScripture, ClockworkObeliskScripture, ClockworkMarauderScripture]) registerScripture(cls);

registerType("/obj/structure/destructible/clockwork/powered/mania_motor", ManiaMotor);
registerType("/obj/structure/destructible/clockwork/powered/clockwork_obelisk", ClockworkObelisk);
registerType("/obj/structure/destructible/clockwork/heralds_beacon", HeraldsBeacon);
registerType("/obj/structure/destructible/clockwork/eminence_spire", EminenceSpire);
registerType("/mob/camera/eminence", Eminence);
registerType("/obj/structure/destructible/clockwork/trap", ClockTrap);
registerType("/obj/structure/destructible/clockwork/trap/trigger", TrapTrigger);
registerType("/obj/structure/destructible/clockwork/trap/trigger/lever", Lever);
registerType("/obj/structure/destructible/clockwork/trap/trigger/repeater", Repeater);
registerType("/obj/structure/destructible/clockwork/trap/trigger/pressure_sensor", PressureSensor);
registerType("/obj/structure/destructible/clockwork/trap/steam_vent", SteamVent);
registerType("/obj/structure/destructible/clockwork/trap/brass_skewer", BrassSkewer);
registerType("/obj/item/clockwork/construct_chassis", ConstructChassis);
registerType("/mob/living/simple_animal/hostile/clockwork", ClockworkMob);
registerType("/mob/living/simple_animal/hostile/clockwork/marauder", Marauder);
registerType("/mob/living/simple_animal/drone/cogscarab", Cogscarab);
registerType("/obj/structure/destructible/clockwork/taunting_trail", TauntingTrail);
