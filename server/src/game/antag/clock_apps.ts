// The clockwork cult's Application tier and endgame helpers. Ported from clock_scriptures/scripture_applications.dm,
// clock_structures/{mania_motor,clockwork_obelisk,heralds_beacon,eminence_spire,_trap_object,taunting_trail}.dm,
// the traps and trap triggers, clock_items/construct_chassis.dm, clock_mobs.dm, clock_mobs/clockwork_marauder.dm,
// clock_mobs/_eminence.dm, the maniamotor status effect, and the cogscarab (as a clockwork construct with a built-in
// fabricator; /vm/station has no maintenance drones).
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { Observer, notifyGhosts } from "../mobs/observer";
import { registerSpawner, unregisterSpawner } from "../mob_spawn";
import { Cyborg } from "../mobs/silicon";
import { HostileAnimal } from "../mobs/simple";
import type { Projectile } from "../combat/weapons";
import { defineStatus, applyStatus, statusEffects, removeStatus, type StatusEffect } from "../status_effects";
import { registerUI } from "../ui";
import { pollGhosts } from "../ghost_poll";
import { priorityAnnounce } from "../announce";
import { landmarks } from "../jobs";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { isCultist } from "./cult";
import {
  clockState, clockObjects, isServant, isEligibleServant, addServant, adjustClockworkPower, canAccessClockworkPower, displayPower,
  text2ratvar, clockworkSay, antiMagicSource, hierophantMessage, titledHierophantMessage, allServants, isReebe, clockModeActive, ratvarAct,
  ClockworkStructure, ClockworkPowered, SCRIPTURE_APPLICATION, HIEROPHANT_ANSIBLE, BELLIGERENT_EYE, MIN_CLOCKCULT_POWER,
} from "./clockcult";
import { addScripture, createObject, ClockworkItem, ClockworkSlab, type Recital } from "./clock_slab";
import { ReplicaFabricator, procureGateway } from "./clock_scripts";

const e = escapeHtml;
const CLOCK_ICON = "icons/mob/actions/actions_clockcult";
const cheb = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const servantsAndGhosts = () => [...world.mobs].filter((m) => m instanceof Observer || isServant(m));
const chime = (file: string, volume = 50) => {
  for (const m of servantsAndGhosts()) m.client?.sendSound({ file, volume });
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
    if (antiMagicSource(o) || o.stat === Stat.Dead || !severity) return;
    if (o.toxLoss > MANIA_DAMAGE_TO_CONVERT) {
      if (isEligibleServant(o)) {
        o.toChat(`<span class='sevtug${span}'>"${e(text2ratvar("You are mine and his, now."))}"</span>`);
        if (addServant(o)) log(LogCategory.Attack, `${o.ckey}/${o.name}'s conversion was done with a Mania Motor`);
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
    if (!this.votesNeeded) this.votesNeeded = Math.max(1, Math.round(servants * 0.66));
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
    this.vote(user);
    return true;
  }
  vote(user: Mob) {
    const key = user.ckey ?? String(user.id);
    const voting = !this.voters.has(key);
    if (voting) this.voters.add(key);
    else this.voters.delete(key);
    const left = this.votesNeeded - this.voters.size;
    log(LogCategory.Game, `${user.ckey} has ${voting ? "voted" : "undone their vote"} to activate the herald's beacon`);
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
        m.setSpecies("clockwork golem");
      }
    }
    for (const o of clockObjects) {
      if (o instanceof ClockworkSlab) o.supercharge();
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
  override attackHand(user: Mob) {
    if (!isServant(user)) return user.toChat(`<span class='notice'>You can tell how powerful ${e(this.name)} is; you know better than to touch it.</span>`), true;
    if (user instanceof Cogscarab) return user.toChat("<span class='warning'>You feel the omniscient gaze turn into a puzzled frown. Perhaps you should just stick to building.</span>"), true;
    if (this.kingmaking) return true;
    if (clockState.eminence && !clockState.eminence.destroyed) return user.toChat("<span class='warning'>There's already an Eminence!</span>"), true;
    if (!clockState.servantsActive) return user.toChat("<span class='warning'>The Ark isn't active!</span>"), true;
    if (this.nominee) {
      user.client?.openWindow({ id: `picker:spire${this.id}`, kind: "picker", title: this.nominee === user ? "Cancel your nomination?" : `Object to the selection of ${this.nominee === "ghosts" ? "the ghosts" : this.nominee.name} as Eminence?`, width: 320, height: 180, data: { ui: "eminencespire", action: this.nominee === user ? "cancel" : "object", arg: "choice", extra: { spire: this.id }, options: [{ id: "yes", name: this.nominee === user ? "Withdraw Nomination" : "Object" }, { id: "no", name: "Cancel" }] } });
    } else {
      user.client?.openWindow({ id: `picker:spire${this.id}`, kind: "picker", title: "Who would you like to nominate?", width: 320, height: 180, data: { ui: "eminencespire", action: "nominate", arg: "choice", extra: { spire: this.id }, options: [{ id: "self", name: "Nominate Yourself" }, { id: "ghosts", name: "Nominate Ghosts" }] } });
    }
    return true;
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
      const candidates = await pollGhosts("Would you like to play as the servants' Eminence?", 10);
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
registerUI("eminencespire", (p, action, params) => {
  const user = p.mob;
  const extra = (params.extra ?? {}) as Record<string, unknown>;
  const spire = [...clockObjects].find((x): x is EminenceSpire => x instanceof EminenceSpire && x.id === Number(extra.spire));
  if (!user || !spire || !isServant(user) || !user.adjacent(spire)) return;
  if (action === "nominate" && (params.choice === "self" || params.choice === "ghosts")) spire.nominate(user, params.choice);
  else if (action === "cancel" && params.choice === "yes" && spire.nominee === user) spire.reset(`<span class='brass'><b>${e(user.name)} has withdrawn their nomination!</b> The eminence spire has been reset.</span>`);
  else if (action === "object" && params.choice === "yes" && spire.nominee) spire.reset(`<span class='brass'><b>${e(user.name)} objects to the nomination of ${spire.nominee === "ghosts" ? "ghosts" : e(spire.nominee.name)}!</b> The eminence spire has been reset.</span>`);
});

/** The Eminence: the cult's invisible leader */
export class Eminence extends Mob {
  override type = "/mob/camera/eminence";
  lastWarning = 0;
  lastFailedTurf: Turf | null = null;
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
      this.client?.sendSound({ file: "sound/magic/magic_missile.ogg", volume: 50 });
    });
    add("eminence_station", "Warp to Station", "warp_down", () => {
      if (!isReebe(this.z)) return this.toChat("<span class='warning'>You're already on the station!</span>");
      const spot = pick(landmarks("/obj/effect/landmark/event_spawn"))?.getTurf();
      if (spot) this.forceMove(spot);
      this.client?.sendSound({ file: "sound/magic/magic_missile.ogg", volume: 50 });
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
    message = message.trim().slice(0, 1024);
    if (!message) return;
    log(LogCategory.Say, `${this.ckey} (clockwork eminence): ${message}`);
    if (clockState.ratvarAwakens) {
      this.visibleMessage(`<span class='brass'><b>You feel light slam into your mind and form words:</b> "${e(message.charAt(0).toUpperCase() + message.slice(1))}"</span>`);
      this.playSound("sound/machines/clockcult/ark_scream.ogg", 50, false);
    }
    const msg = `<span class='big brass'><b>The ${clockState.ratvarAwakens ? "Radiance" : "Eminence"}:</b> "${e(message)}"</span>`;
    for (const m of servantsAndGhosts()) m.toChat(m instanceof Observer ? `<a href='?follow=${this.id}'>(F)</a> ${msg}` : msg);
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
        m.client?.sendSound({ file: "sound/machines/clockcult/eminence_command.ogg", volume: 75 });
      }
    } else {
      hierophantMessage(`<span class='bold large_brass'>${text}</span>`);
      chime("sound/machines/clockcult/eminence_command.ogg", 75);
    }
  }
  /** Alt-click a clockwork wall to superheat it */
  altClickOn(target: Atom) {
    if (!target.isType("/turf/closed/wall/clockwork")) return false;
    this.superheat(target as Turf);
    return true;
  }
  ctrlClickOn(target: Atom) {
    this.issueCommand(target);
    return true;
  }
  /** superheat_wall() */
  superheat(wall: Turf) {
    const heated = (wall as Turf & { heated?: boolean }).heated;
    if (superheatedWalls >= 20 && !heated) return this.toChat("<span class='warning'>You're exerting all of your power superheating this many walls already! Cool some down first!</span>");
    toggleWallHeat(wall);
    if ((wall as Turf & { heated?: boolean }).heated) {
      superheatedWalls++;
      this.toChat(`<span class='neovgre_small'>You superheat ${e(wall.name)}. <b>Superheated walls:</b> ${superheatedWalls}/20</span>`);
    } else {
      superheatedWalls--;
      this.toChat(`<span class='neovgre_small'>You cool ${e(wall.name)}. <b>Superheated walls:</b> ${superheatedWalls}/20</span>`);
    }
  }
}
let superheatedWalls = 0;
world.events.on("roundStart", () => (superheatedWalls = 0));
function toggleWallHeat(wall: Turf) {
  const w = wall as Turf & { heated?: boolean; hardness?: number; slicingDuration?: number };
  w.heated = !w.heated;
  if (w.heated) {
    wall.name = `superheated ${wall.name}`;
    wall.visibleMessage(`<span class='warning'>${e(wall.name)} sizzles with heat!</span>`);
    wall.playSound("sound/machines/fryer/deep_fryer_emerge.ogg", 50, true);
    w.hardness = -100;
    w.slicingDuration = 150;
    wall.color = "#FFC3C3";
  } else {
    wall.name = wall.name.replace(/^superheated /, "");
    wall.visibleMessage(`<span class='notice'>${e(wall.name)} cools down.</span>`);
    w.hardness = 10;
    w.slicingDuration = 80;
    wall.color = null;
  }
}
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
// The Eminence's clicks: examine, superheat walls, commands, the Ark, trap triggers
world.events.on("preClick", (user: Mob, target: Atom, result: { handled: boolean }) => {
  if (!(user instanceof Eminence)) return;
  result.handled = true;
  if (target === clockState.ark) return void user.massRecall();
  if (target instanceof TrapTrigger) {
    target.visibleMessage(`<span class='danger'>${e(target.name)} clunks as it's activated remotely.</span>`);
    user.toChat(`<span class='brass'>You activate ${e(target.name)}.</span>`);
    target.activate();
  }
});
world.events.on("middleClick", (user: Mob, target: Atom) => {
  if (user instanceof Eminence) user.issueCommand(target);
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
  impaled: Living | null = null;
  wiggling = false;
  override destroy() {
    const l = this.impaled;
    if (l && !l.destroyed) {
      if (l instanceof Carbon) {
        l.paralyze(100);
        l.visibleMessage(`<span class='warning'>${e(l.name)} is maimed as the skewer shatters while still in their body!</span>`);
        l.adjustBruteLoss(15);
      }
      this.release(l);
    }
    super.destroy();
  }
  tick() {
    const l = this.impaled;
    if (!l) return;
    if (l.destroyed || l.getTurf() !== this.getTurf()) return void this.release(l);
    l.adjustBruteLoss(0.05);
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
        victim.applyDamage(20, "brute", "chest");
        this.impale(victim);
      }
    } else this.visibleMessage("<span class='danger'>A massive brass spike erupts from the ground!</span>");
    this.playSound("sound/machines/clockcult/brass_skewer.ogg", 75, false);
    this.iconState = "brass_skewer_extended";
    this.density = true;
    this.desc = `A vicious brass spike protruding from the ground like a stala${pick(["gm", "ct"])}ite. It makes you sick to look at.`;
  }
  impale(l: Living) {
    this.impaled = l;
    l.buckledTo = this;
    l.pixelY = 3;
    l.updateMobility?.();
    this.overlays.push({ icon: "icons/obj/clockwork_objects", state: "brass_skewer_pokeybit", layer: 4.1 });
  }
  release(l: Living) {
    if (this.impaled !== l) return;
    this.impaled = null;
    if (l.buckledTo === this) l.buckledTo = null;
    l.pixelY = 0;
    l.updateMobility?.();
    this.overlays.length = 0;
  }
  /** Getting off takes a while, and hurts */
  async unbuckle(by: Living) {
    const l = this.impaled;
    if (!l) return;
    if (by === l) {
      if (this.wiggling) return;
      by.visibleMessage(`<span class='warning'>${e(by.name)} starts wriggling off of ${e(this.name)}!</span>`, `<span class='danger'>You start agonizingly working your way off of ${e(this.name)}...</span>`, undefined, by);
      this.wiggling = true;
      const ok = await by.doAfter(300, by, { needHands: false });
      this.wiggling = false;
      if (!ok) {
        by.visibleMessage(`<span class='warning'>${e(by.name)} slides back down ${e(this.name)}!</span>`);
        by.emote("scream");
        by.applyDamage(10, "brute", "chest");
        return;
      }
    } else {
      by.visibleMessage(`<span class='danger'>${e(by.name)} starts tenderly lifting ${e(l.name)} off of ${e(this.name)}...</span>`, `<span class='danger'>You start tenderly lifting ${e(l.name)} off of ${e(this.name)}...</span>`, undefined, by);
      if (!(await by.doAfter(60, l))) {
        l.visibleMessage(`<span class='warning'>${e(l.name)} painfully slides back down ${e(this.name)}.</span>`);
        l.emote("moan");
        return;
      }
    }
    l.visibleMessage(`<span class='danger'>${e(l.name)} comes free of ${e(this.name)} with a squelching pop!</span>`, `<span class='boldannounce'>You come free of ${e(this.name)}!</span>`, undefined, l);
    l.paralyze(30);
    l.playSound("sound/misc/desceration-03.ogg", 50, true);
    this.release(l);
  }
  override attackHand(user: Mob) {
    if (this.impaled && user instanceof Living) {
      void this.unbuckle(user);
      return true;
    }
    return super.attackHand(user);
  }
}
// Resisting while skewered wriggles you off
world.events.on("resist", (m: Mob, out?: { handled: boolean }) => {
  if (!(m instanceof Living) || !(m.buckledTo instanceof BrassSkewer)) return;
  if (out) out.handled = true;
  void m.buckledTo.unbuckle(m);
});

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
    let type = this.constructType;
    if (this.isType("/obj/item/clockwork/construct_chassis/cogscarab") && this.infiniteResources) type = "/mob/living/simple_animal/drone/cogscarab/ratvar";
    this.visibleMessage(this.creationMessage);
    const mob = world.spawn<Mob>(type, t);
    const player = [...world.players].find((p) => p.mob === ghost);
    player?.setMob(mob);
    if (mob instanceof Cogscarab && this.infiniteResources) mob.fabricator.usesPower = false;
    (mob as ClockworkMob | Cogscarab).login?.();
    ghost.qdel();
    this.qdel();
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
  override aiTick() {
    if (this.ckey) return;
    super.aiTick();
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
  override unarmedAttackSpecial(target: Atom): boolean {
    if (Date.now() - this.lastHit < 800) return true;
    this.lastHit = Date.now();
    this.doAttackAnimation?.(target);
    if (target instanceof Living) {
      if (isServant(target)) return true;
      target.attackedUnarmed(this, rand(this.meleeDamageLower, this.meleeDamageUpper), this.attacktext, this.attackSound ?? "sound/weapons/bladeslice.ogg");
      return true;
    }
    if (target instanceof Structure && !(target instanceof ClockworkStructure)) {
      target.takeDamage(this.objDamage, "brute", "melee");
      this.playSound(this.attackSound ?? "sound/weapons/bladeslice.ogg", 50, true);
      return true;
    }
    return super.unarmedAttackSpecial(target);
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
  override movementDelay() {
    // the simple animal delay counts speed from 1; the marauder's counts from 0
    return Math.max(0.5, super.movementDelay() + 1);
  }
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
      this.client?.sendSound({ file: "sound/effects/glassbr1.ogg", volume: 75 });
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
    const t = this.getTurf();
    if (t) world.spawn("/obj/item/clockwork/component/geis_capacitor/fallen_armor", t);
    super.death(gibbed);
  }
}
world.events.on("mobProjectileHit", (target: Mob, p: Projectile, out: { deflect: boolean; blocked: boolean }) => {
  if (target instanceof Marauder && target.deflect(p)) out.blocked = true;
});

/** The cogscarab: a small brass builder with a fabricator built in */
export class Cogscarab extends ClockworkMob {
  override type = "/mob/living/simple_animal/drone/cogscarab";
  fabricator!: ReplicaFabricator;
  override playstyleString = "<b><span class='nezbere'>You are a cogscarab,</span> a tiny building construct of Ratvar. While you're weak and can't recite scripture, you have a replica fabricator that can create brass and convert objects.<br><br>Work with the servants of Ratvar to construct and maintain defenses at the City of Cogs. If there are no servants, use this time to experiment with base designs!</b>";
  override initialize() {
    super.initialize();
    this.maxHealth = 50;
    this.health = 50;
    this.harmIntentDamage = 5;
    this.meleeDamageLower = this.meleeDamageUpper = 5;
    this.attacktext = "jabs";
    this.lightRange = 2;
    this.lightPower = 0.5;
    this.fabricator = world.spawn<ReplicaFabricator>("/obj/item/clockwork/replica_fabricator/scarab", null);
    this.fabricator.debug = this.isType("/mob/living/simple_animal/drone/cogscarab/admin");
    if (this.fabricator.debug) this.fabricator.usesPower = false;
    this.addAction({ id: "scarab_brass", name: "Fabricate Brass", icon: CLOCK_ICON, state: "replica_fabricator", bg: "bg_clock", use: () => this.fabricator.attackSelf(this) });
  }
  override destroy() {
    this.fabricator?.qdel();
    super.destroy();
  }
  override login() {
    super.login();
    this.toChat(`<b>You yourself are one of these servants, and will be able to utilize almost anything they can${clockState.ratvarAwakens ? "" : ", <i>excluding a clockwork slab</i>"}.</b>`);
  }
  /** On harm intent it bites, otherwise it builds */
  override unarmedAttackSpecial(target: Atom): boolean {
    if (this.intent === "harm" || (target instanceof Living && !isServant(target) && target !== (this as Atom))) return super.unarmedAttackSpecial(target);
    void this.fabricator.fabricate(target, this);
    return true;
  }
  override death(gibbed = false) {
    this.visibleMessage(`<span class='warning'>${e(this.name)} collapses in a heap of brass!</span>`);
    super.death(gibbed);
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
    if (!(l instanceof Living) || isServant(l) || antiMagicSource(l)) return;
    l.confused = Math.min(l.confused + 15, 50);
    l.dizziness = Math.min(l.dizziness + 15, 50);
    if (l.confused >= 25) l.paralyze(Math.floor(l.confused * 0.8));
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
addScripture({
  id: "sigil_of_transmission", name: "Sigil of Transmission", descname: "Powers Nearby Structures",
  desc: "Places a sigil that can drain and will store energy to power clockwork structures.",
  usageTip: "Cyborgs can charge from this sigil by remaining over it for 5 seconds.",
  invocations: ["Divinity...", "...power our creations!"], channelTime: 70, powerCost: 200, whispered: true,
  tier: SCRIPTURE_APPLICATION, primary: HIEROPHANT_ANSIBLE, sortPriority: 1, important: true, quickbind: true,
  quickbindDesc: "Creates a Sigil of Transmission, which can drain and will store power for clockwork structures.",
  ...createObject({ path: "/obj/effect/clockwork/sigil/transmission", onePerTile: true, creator: "<span class='brass'>A sigil silently appears below you. It will automatically power clockwork structures near it and will drain power when activated.</span>" }),
});
addScripture({
  id: "mania_motor", name: "Mania Motor", descname: "Powered Structure, Area Denial",
  desc: "Creates a mania motor which causes minor damage and a variety of negative mental effects in nearby non-Servant humans, potentially up to and including conversion.",
  usageTip: "It will also cure hallucinations and brain damage in nearby Servants.",
  invocations: ["May this transmitter...", "...break the will of all who oppose us!"], channelTime: 80, powerCost: 750, invokersRequired: 2, multipleInvokers: true,
  tier: SCRIPTURE_APPLICATION, primary: HIEROPHANT_ANSIBLE, sortPriority: 2, quickbind: true,
  quickbindDesc: "Creates a Mania Motor, which causes minor damage and negative mental effects in non-Servants.",
  ...createObject({ path: "/obj/structure/destructible/clockwork/powered/mania_motor", onePerTile: true, putInHands: false, creator: "<span class='brass'>You form a mania motor, which causes minor damage and negative mental effects in non-Servants.</span>", observer: "<span class='warning'>A two-pronged machine rises from the ground!</span>" }),
});
addScripture({
  id: "clockwork_obelisk", name: "Clockwork Obelisk", descname: "Powered Structure, Teleportation Hub",
  desc: "Creates a clockwork obelisk that can broadcast messages over the Hierophant Network or open a Spatial Gateway to any living Servant or clockwork obelisk.",
  usageTip: "Producing a gateway has a high power cost. Gateways to or between clockwork obelisks receive double duration and uses.",
  invocations: ["May this obelisk...", "...take us to all places!"], channelTime: 80, powerCost: 300, invokersRequired: 2, multipleInvokers: true,
  tier: SCRIPTURE_APPLICATION, primary: HIEROPHANT_ANSIBLE, sortPriority: 3, quickbind: true,
  quickbindDesc: "Creates a Clockwork Obelisk, which can send messages or open Spatial Gateways with power.",
  ...createObject({ path: "/obj/structure/destructible/clockwork/powered/clockwork_obelisk", onePerTile: true, putInHands: false, creator: "<span class='brass'>You form a clockwork obelisk which can broadcast messages or produce Spatial Gateways.</span>", observer: "<span class='warning'>A brass obelisk appears hanging in midair!</span>" }),
});
/** Marauders: one per four living human servants, up to three, less for each recent summoning */
let recentMarauders = 0;
world.events.on("roundStart", () => (recentMarauders = 0));
function marauderLimit(r: Recital) {
  const humans = allServants().filter((m) => m instanceof Human && m.stat !== Stat.Dead).length;
  if (recentMarauders) r.invoker.toChat(`<span class='warning'>The Hierophant Network is depleted by a summoning in the last minute - limiting the number of available marauders by ${recentMarauders}!</span>`);
  return Math.round(Math.max(1, Math.min(humans / 4, 3))) - recentMarauders;
}
const marauderObject = createObject({ path: "/obj/item/clockwork/construct_chassis/clockwork_marauder", onePerTile: true, putInHands: false, creator: "<span class='brass'>Your slab disgorges several chunks of replicant alloy that form into a suit of thrumming armor.</span>" });
addScripture({
  id: "clockwork_marauder", name: "Clockwork Marauder", descname: "Well-Rounded Combat Construct",
  desc: "Creates a shell for a clockwork marauder, a balanced frontline construct that can deflect projectiles with its shield.",
  usageTip: "Reciting this scripture multiple times in a short period will cause it to take longer!",
  invocations: ["Arise, avatar of Arbiter!", "Defend the Ark with vengeful zeal."], channelTime: 80, powerCost: 8000,
  tier: SCRIPTURE_APPLICATION, primary: BELLIGERENT_EYE, sortPriority: 4, quickbind: true,
  quickbindDesc: "Creates a clockwork marauder, used for frontline combat.",
  preRecital(r) {
    if (recentMarauders) {
      const extra = Math.min(recentMarauders * 20, 300);
      r.invoker.toChat(`<span class='warning'>The Hierophant Network is under strain from repeated summoning, making this scripture ${extra / 10} seconds slower!</span>`);
      r.channelTime += extra;
    }
  },
  check(r) {
    const existing = [...world.mobs].filter((m) => m instanceof Marauder && m.stat !== Stat.Dead).length + [...clockObjects].filter((o) => o.isType("/obj/item/clockwork/construct_chassis/clockwork_marauder")).length;
    const limit = marauderLimit(r);
    if (existing >= limit) return r.invoker.toChat(`<span class='warning'>There are too many constructs of this type (${existing})! You may only have ${Math.max(0, limit)} at once.</span>`), false;
    return marauderObject.check(r);
  },
  effect(r) {
    const ok = marauderObject.effect(r);
    if (ok) {
      recentMarauders++;
      setTimeout(() => (recentMarauders = Math.max(0, recentMarauders - 1)), 60_000);
    }
    return ok;
  },
});

void isCultist;
void Item;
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
