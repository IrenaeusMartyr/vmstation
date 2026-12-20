// The space ninja. Ported from modules/ninja (the suit, its abilities and energy drain, the energy katana, the
// energy net, the outfit and the event) and modules/antagonists/ninja/ninja.dm. A Spider Clan assassin arrives
// mid-round, locks into a suit that runs on a power cell, and steals power, research and people.
import type { ThrownThing } from "../../engine/movable";
import { prompts } from "../input";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP, Stat, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Turf } from "../../engine/turf";
import { Obj, EMAGGED } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Carbon, Human, randomizeHuman } from "../mobs/human";
import { Living } from "../mobs/living";
import { Cyborg, Silicon } from "../mobs/silicon";
import { Clothing, Gloves } from "../items/items";
import { Structure } from "../objects/structures";
import { Cell } from "../combat/weapons";
import { Apc } from "../power/apc";
import { Smes } from "../power/smes";
import { Cable, Terminal, displayEnergy } from "../power/power";
import { Mecha } from "../mecha/mecha";
import type { Reagents } from "../reagents/holder";
import { doSparks } from "../effects/effects";
import { SmokeSpread } from "../effects/smoke";
import { beam } from "../effects/beam";
import { empulse } from "../explosion";
import { equipOutfit, landmarks, registerPostEquip } from "../jobs";
import { holdingFacility } from "../cargo/supplypod";
import { getLine, stationTimeTimestamp, theName, roman } from "../util";
import { T0C } from "../atmos/gas";
import { diseasesOf } from "../disease/disease";
import { GhostRole, SpawnStatus } from "../events/round_event";
import { SpecialRole } from "./roles";
import { registerEvent } from "../events/events";
import { Techweb } from "../research/techweb";
import { AntagDatum, HijackStance, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { ActionCheck, actionChecksPass } from "../action";
import { AssassinateObjective, DebrainObjective, DownloadObjective, Objective, ProtectObjective, StealSpecialObjective, SurviveObjective } from "./objective";
import { minds, mindOf, type Mind } from "../mind";
import { Dash } from "./cult_items";
import { messageAdminsHtml } from "../announce";
import { keyName } from "../investigate";
import { namesFile } from "../strings";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, prob, pTheir, pThey, rand } from "../util";

const e = escapeHtml;
export const isNinja = (m: Mob | null | undefined): boolean => m instanceof Human && !!m.mind?.hasAntagDatum(Ninja);

/** ninjacost()'s specificCheck */
enum NinjaCheck {
  None,
  StealthCancel,
  SmokeBomb,
  Adrenaline,
}

/** ninjadrain_act()'s results that aren't an amount of energy */
enum NinjaDrain {
  /** The drain can't go ahead, or the thing has nothing to drain */
  Invalid = "INVALID",
  RdHackFailed = "RDHACKFAIL",
  MobShock = "MOBSHOCK",
  MobShockFailed = "MOBSHOCKFAIL",
}

/** /datum/action/item_action's IsAvailable(): not restrained, stunned, lying or unconscious */
function itemActionAvailable(m: Mob): boolean {
  return actionChecksPass(m, ActionCheck.Restrained | ActionCheck.Stun | ActionCheck.Lying | ActionCheck.Conscious);
}


// ---- the suit ----
export class NinjaSuit extends Clothing {
  override type = "/obj/item/clothing/suit/space/space_ninja";
  affecting: Human | null = null;
  cell: Cell | null = null;
  /** The research copied out of consoles and servers */
  storedResearch = new Techweb();
  energyKatana: EnergyKatana | null = null;
  nHood: Item | null = null;
  nShoes: Item | null = null;
  nGloves: NinjaGloves | null = null;
  sInitialized = false;
  /** Ticks of cooldown left on the last ability, counted down each second by ntick() */
  sCoold = 0;
  /** Energy each ntick, and the extra while cloaked */
  sCost = 5;
  sAcost = 25;
  /** Deciseconds per step of the boot and shutdown, and how long hacking takes */
  sDelay = 40;
  /** Radium per adrenaline boost */
  aTransfer = 20;
  aMaxamount = 7;
  sMaxamount = 20;
  stealth = false;
  sBusy = false;
  sBombs = 10;
  aBoost = 3;

  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/high", null);
    this.cell.charge = 9000;
    this.cell.name = "black power cell";
    this.cell.iconState = "bscell";
  }

  override getCell(): Cell | null {
    return this.cell;
  }

  /** randomize_param() */
  randomizeParam() {
    this.sCost = rand(1, 20);
    this.sAcost = rand(20, 100);
    this.sDelay = rand(10, 100);
    this.sBombs = rand(5, 20);
    this.aBoost = rand(1, 7);
  }

  /** actions_types: every button is there while it's worn; all but the first need the suit running */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot !== "wear_suit") return;
    const action = (id: string, name: string, icon: string, state: string, use: () => void, desc?: string, anyState = false): MobAction => ({ id, name, icon, state, desc, isAvailable: anyState ? undefined : itemActionAvailable, use });
    const online = (fn: () => void) => () => {
      if (!this.sInitialized) return void user.toChat("<span class='warning'><b>ERROR</b>: suit offline.  Please activate suit.</span>");
      fn();
    };
    for (const a of [
      action("ninja_init", "Toggle ninja suit", "icons/obj/clothing/suits", this.iconState, () => void this.toggleOnOff()),
      action("ninja_smoke", "Smoke Bomb", "icons/mob/actions/actions_spells", "smoke", online(() => this.ninjasmoke()), "Blind your enemies momentarily with a well-placed smoke bomb."),
      action("ninja_boost", "Adrenaline Boost", "icons/mob/actions/actions_spells", "repulse", online(() => this.ninjaboost()), "Inject a secret chemical that will counteract all movement-impairing effect.", true),
      action("ninja_pulse", "EM Burst (25E)", "icons/mob/actions/actions_spells", "emp", online(() => this.ninjapulse()), "Disable any nearby technology with an electro-magnetic pulse."),
      action("ninja_star", "Create Throwing Stars (1E)", "icons/obj/items_and_weapons", "throwingstar", online(() => this.ninjastar()), "Creates some throwing stars"),
      action("ninja_net", "Energy Net (20E)", "icons/effects/effects", "energynet", online(() => void this.ninjanet()), "Captures a fallen opponent in a net of energy. Will teleport them to a holding facility after 30 seconds."),
      action("ninja_recall", "Recall Energy Katana (Variable Cost)", "icons/obj/items_and_weapons", "energy_katana", online(() => this.ninjaSwordRecall()), "Teleports the Energy Katana linked to this suit to its wearer, cost based on distance."),
      action("ninja_stealth", "Toggle Stealth", "icons/mob/actions/actions_minor_antag", "ninja_cloak", online(() => this.stealthAction()), "Toggles stealth mode on and off."),
      action("ninja_glove", "Toggle interaction", "icons/obj/clothing/gloves", "s-ninjan", online(() => this.nGloves?.toggledrain()), "Switch between normal interaction and drain mode."),
    ]) user.addAction(a);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    for (const a of [...user.actions]) if (a.id.startsWith("ninja_")) user.removeAction(a.id);
  }

  /** terminate(): the hood, gloves, shoes and suit all go */
  terminate() {
    this.nHood?.qdel();
    this.nGloves?.qdel();
    this.nShoes?.qdel();
    this.qdel();
  }

  /** lock_suit(): only a ninja may wear it, and only with the hood, shoes and gloves */
  lockSuit(H: Mob | null): boolean {
    if (!(H instanceof Human)) return false;
    if (!isNinja(H)) {
      H.toChat("<span class='danger'><B>fÄTaL ÈÈRRoR</B>: 382200-*#00CÖDE <B>RED</B><br>UNAUHORIZED USÈ DETÈCeD<br>CoMMÈNCING SUB-R0UIN3 13...<br>TÈRMInATING U-U-USÈR...</span>");
      H.gib();
      return false;
    }
    if (!H.slots.head?.isType("/obj/item/clothing/head/helmet/space/space_ninja")) {
      H.toChat("<span class='userdanger'>ERROR</span>: 100113 UNABLE TO LOCATE HEAD GEAR<br>ABORTING...");
      return false;
    }
    if (!H.slots.shoes?.isType("/obj/item/clothing/shoes/space_ninja")) {
      H.toChat("<span class='userdanger'>ERROR</span>: 122011 UNABLE TO LOCATE FOOT GEAR<br>ABORTING...");
      return false;
    }
    if (!(H.slots.gloves instanceof NinjaGloves)) {
      H.toChat("<span class='userdanger'>ERROR</span>: 110223 UNABLE TO LOCATE HAND GEAR<br>ABORTING...");
      return false;
    }
    this.affecting = H;
    this.itemFlags |= NODROP;
    this.slowdown = 0;
    this.nHood = H.slots.head;
    this.nHood.itemFlags |= NODROP;
    this.nShoes = H.slots.shoes;
    this.nShoes.itemFlags |= NODROP;
    this.nShoes.slowdown--;
    this.nGloves = H.slots.gloves;
    this.nGloves.itemFlags |= NODROP;
    return true;
  }

  /** lockIcons() */
  private lockIcons(H: Human) {
    this.iconState = H.gender === "female" ? "s-ninjanf" : "s-ninjan";
    const G = H.slots.gloves;
    if (G) {
      G.iconState = "s-ninjan";
      G.itemState = "s-ninjan";
    }
  }

  /** unlock_suit() */
  unlockSuit() {
    this.affecting = null;
    this.itemFlags &= ~NODROP;
    this.slowdown = 1;
    this.iconState = "s-ninja";
    if (this.nHood) this.nHood.itemFlags &= ~NODROP;
    if (this.nShoes) {
      this.nShoes.itemFlags &= ~NODROP;
      this.nShoes.slowdown++;
    }
    if (this.nGloves) {
      this.nGloves.iconState = "s-ninja";
      this.nGloves.itemState = "s-ninja";
      this.nGloves.itemFlags &= ~NODROP;
      this.nGloves.candrain = false;
      this.nGloves.draining = false;
    }
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.sInitialized && user === this.affecting) {
      out.push(`All systems operational. Current energy capacity: <B>${displayEnergy(this.cell?.charge ?? 0)}</B>.<br>The CLOAK-tech device is <B>${this.stealth ? "active" : "inactive"}</B>.<br>There are <B>${this.sBombs}</B> smoke bomb${this.sBombs === 1 ? "" : "s"} remaining.<br>There are <B>${this.aBoost}</B> adrenaline booster${this.aBoost === 1 ? "" : "s"} remaining.`);
    }
    return out;
  }

  /** toggle_on_off() */
  async toggleOnOff() {
    if (this.sBusy) {
      (this.loc as Mob | null)?.toChat?.("<span class='warning'>ERROR</span>: You cannot use this function at this time.");
      return false;
    }
    if (this.sInitialized) await this.deinitialize();
    else this.ninitialize();
    return true;
  }

  /** ninitialize() and its steps, each after the suit's delay */
  ninitialize(delay = this.sDelay) {
    const U = this.loc;
    if (!(U instanceof Human) || !U.mind) return;
    this.sBusy = true;
    U.toChat("<span class='notice'>Now initializing...</span>");
    const steps: (() => boolean)[] = [
      () => {
        if (!this.lockSuit(U)) {
          this.sBusy = false;
          return false;
        }
        U.toChat("<span class='notice'>Securing external locking mechanism...<br>Neural-net established.</span>");
        return true;
      },
      () => (U.toChat("<span class='notice'>Extending neural-net interface...<br>Now monitoring brain wave pattern...</span>"), true),
      () => {
        if (U.stat === Stat.Dead || U.health <= 0) {
          U.toChat("<span class='danger'><B>FÄAL ï¿½Rrï¿½R</B>: 344--93#ï¿½&&21 BRï¿½ï¿½N |/|/aVï¿½ PATT$RN <B>RED</B><br>A-A-aBï¿½rTï¿½NG...</span>");
          this.unlockSuit();
          this.sBusy = false;
          return false;
        }
        this.lockIcons(U);
        U.updateIcon();
        U.toChat("<span class='notice'>Linking neural-net interface...<br>Pattern</span> <font color='green'><B>GREEN</B></font><span class='notice'>, continuing operation.</span>");
        return true;
      },
      () => (U.toChat("<span class='notice'>VOID-shift device status: <B>ONLINE</B>.<br>CLOAK-tech device status: <B>ONLINE</B>.</span>"), true),
      () => (U.toChat(`<span class='notice'>Primary system status: <B>ONLINE</B>.<br>Backup system status: <B>ONLINE</B>.<br>Current energy capacity: <B>${displayEnergy(this.cell?.charge ?? 0)}</B>.</span>`), true),
      () => {
        U.toChat(`<span class='notice'>All systems operational. Welcome to <B>SpiderOS</B>, ${e(U.realName)}.</span>`);
        this.sInitialized = true;
        this.ntick();
        this.sBusy = false;
        return true;
      },
    ];
    this.runSteps(steps, delay);
  }

  /** deinitialize(): only "No" stops it */
  async deinitialize(delay = this.sDelay) {
    if (this.affecting !== this.loc) return;
    const U = this.affecting;
    if (!U) return;
    if ((await prompts.alert(U, "Are you certain you wish to remove the suit? This will take time and remove all abilities.", "", ["Yes", "No"])) === "No") return;
    this.sBusy = true;
    const say = (msg: string) => () => (U.toChat(msg), true);
    this.runSteps([
      say("<span class='notice'>Now de-initializing...</span>"),
      say(`<span class='notice'>Logging off, ${e(U.realName)}. Shutting down <B>SpiderOS</B>.</span>`),
      say("<span class='notice'>Primary system status: <B>OFFLINE</B>.<br>Backup system status: <B>OFFLINE</B>.</span>"),
      () => {
        U.toChat("<span class='notice'>VOID-shift device status: <B>OFFLINE</B>.<br>CLOAK-tech device status: <B>OFFLINE</B>.</span>");
        this.cancelStealth();
        return true;
      },
      say("<span class='notice'>Disconnecting neural-net interface...</span><font color='green'><B>Success</B></font><span class='notice'>.</span>"),
      say("<span class='notice'>Disengaging neural-net interface...</span><font color='green'><B>Success</B></font><span class='notice'>.</span>"),
      () => {
        U.toChat("<span class='notice'>Unsecuring external locking mechanism...<br>Neural-net abolished.<br>Operation status: <B>FINISHED</B>.</span>");
        this.unlockSuit();
        U.updateIcon();
        this.sInitialized = false;
        this.sBusy = false;
        return true;
      },
    ], delay);
  }

  private runSteps(steps: (() => boolean)[], delay: number) {
    const next = (i: number) => {
      if (i >= steps.length) return;
      this.addTimer(() => {
        if (steps[i]()) next(i + 1);
      }, delay);
    };
    next(0);
  }

  /** ntick(): the running costs, once a second while the suit is on */
  ntick() {
    if (!this.sInitialized) return;
    if (!this.affecting) this.terminate();
    else if (this.cell!.charge > 0) {
      if (this.sCoold) this.sCoold--;
      this.cell!.charge -= this.sCost;
      if (this.stealth) this.cell!.charge -= this.sAcost;
    } else {
      this.cell!.charge = 0;
      this.cancelStealth();
    }
    if (!this.destroyed) this.addTimer(() => this.ntick(), 10);
  }

  /** ninjacost(): true if the ability can't go ahead. The energy is spent before the other checks */
  ninjacost(cost = 0, specificCheck = NinjaCheck.None): boolean {
    const H = this.affecting;
    const cell = this.cell!;
    const actualCost = cost * 10;
    if (cost && cell.charge < actualCost) {
      H?.toChat("<span class='warning'>Not enough energy!</span>");
      return true;
    }
    cell.charge -= actualCost;
    switch (specificCheck) {
      case NinjaCheck.StealthCancel:
        this.cancelStealth();
        break;
      case NinjaCheck.SmokeBomb:
        if (!this.sBombs) {
          H?.toChat("<span class='warning'>There are no more smoke bombs remaining!</span>");
          return true;
        }
        break;
      case NinjaCheck.Adrenaline:
        if (!this.aBoost) {
          H?.toChat("<span class='warning'>You do not have any more adrenaline boosters!</span>");
          return true;
        }
        break;
    }
    return this.sCoold > 0;
  }

  // ---- the abilities (n_suit_verbs) ----

  /** ninjaboost(): wakes the wearer up, then the radium */
  ninjaboost() {
    if (this.ninjacost(0, NinjaCheck.Adrenaline)) return;
    const H = this.affecting!;
    H.unconsciousUntil = H.stunnedUntil = H.knockdownUntil = H.immobilizedUntil = H.paralyzedUntil = 0;
    H.adjustStaminaLoss(-75);
    H.stuttering = 0;
    H.lying = 0;
    H.updateMobility();
    H.reagents?.add("/datum/reagent/medicine/stimulants", 5);
    H.say(pick(["A CORNERED FOX IS MORE DANGEROUS THAN A JACKAL!", "HURT ME MOOORRREEE!", "IMPRESSIVE!"]));
    this.aBoost--;
    H.toChat(`<span class='notice'>There are <B>${this.aBoost}</B> adrenaline boosts remaining.</span>`);
    this.sCoold = 3;
    this.addTimer(() => this.ninjaboostAfter(), 70);
  }
  private ninjaboostAfter() {
    const H = this.affecting;
    H?.reagents?.add("/datum/reagent/uranium/radium", this.aTransfer);
    H?.toChat("<span class='danger'>You are beginning to feel the after-effect of the injection.</span>");
  }

  /** ninjapulse(): disables nearby technology */
  ninjapulse() {
    if (this.ninjacost(250, NinjaCheck.StealthCancel)) return;
    const H = this.affecting!;
    H.getTurf()?.playSound("sound/effects/empulse.ogg", 60, true);
    // Slightly weaker than the wizard's Disable Tech
    empulse(H.getTurf(), 4, 6);
    this.sCoold = 2;
  }

  /** ninjanet(): kidnapping */
  async ninjanet() {
    const H = this.affecting;
    if (!H) return;
    const options = world.mobsInView(H, 7).filter((m) => m !== H);
    const picked = await prompts.choose(H, "Capture who?", options.map((m) => `${m.name} (${m.id})`));
    const C = options.find((m) => `${m.name} (${m.id})` === picked);
    if (!C || C.destroyed || !world.mobsInView(H, 7).includes(C) || C === H) return;
    // Monkeys without a client can still step_to() out of the net, and netting the inactive is lame
    if (!C.client) return void H.toChat(`<span class='warning'>${pThey(C, true)} will bring no honor to your Clan!</span>`);
    const CT = C.getTurf();
    const HT = H.getTurf();
    if (!CT || !HT) return;
    if (CT.contents.some((c) => c instanceof EnergyNet)) return void H.toChat(`<span class='warning'>${pThey(C, true)} are already trapped inside an energy net!</span>`);
    // Nets through walls would be cheesy
    if (getLine(HT, CT).some((T) => T.density)) return void H.toChat("<span class='warning'>You may not use an energy net through solid obstacles!</span>");
    if (this.ninjacost(200, NinjaCheck.StealthCancel)) return;
    beam(H, C, "n_beam", "icons/effects/beam", 15);
    H.say("Get over here!");
    const E = world.spawn<EnergyNet>("/obj/structure/energy_net", CT);
    E.affecting = C as Living;
    E.master = H;
    H.visibleMessage(`<span class='danger'>${e(H.name)} caught ${e(C.name)} with an energy net!</span>`, `<span class='notice'>You caught ${e(C.name)} with an energy net!</span>`);
    // The original unbuckles the ninja rather than the target, so a target already buckled stays as it is
    E.buckleMob(C, true);
    E.startProcessing();
  }

  /** ninjasmoke() */
  ninjasmoke() {
    if (this.ninjacost(0, NinjaCheck.SmokeBomb)) return;
    const H = this.affecting!;
    const T = H.getTurf();
    if (T) new SmokeSpread("/obj/effect/particle_effect/smoke/bad").setUp(4, T).start();
    T?.playSound("sound/effects/bamf.ogg", 50, true);
    this.sBombs--;
    H.toChat(`<span class='notice'>There are <B>${this.sBombs}</B> smoke bombs remaining.</span>`);
    this.sCoold = 1;
  }

  /** ninjastar() */
  ninjastar() {
    if (this.ninjacost(10)) return;
    const H = this.affecting!;
    const N = world.spawn<Item>("/obj/item/throwing_star/ninja", H);
    if (H.putInHands(N)) H.toChat("<span class='notice'>A throwing star has been created in your hand!</span>");
    else N.qdel();
    // So they can quickly throw it
    H.throwMode = true;
    H.updateHud();
  }

  /** toggle_stealth() */
  toggleStealth() {
    const U = this.affecting;
    if (!U) return;
    if (this.stealth) return void this.cancelStealth();
    if (this.cell!.charge <= 0) return void U.toChat("<span class='warning'>You don't have enough power to enable Stealth!</span>");
    this.stealth = true;
    // animate(alpha = 50, time = 15): the client has no alpha animation, so it fades at once
    U.alpha = 50;
    U.visibleMessage(`<span class='warning'>${e(U.name)} vanishes into thin air!</span>`, "<span class='notice'>You are now mostly invisible to normal detection.</span>");
  }

  /** cancel_stealth() */
  cancelStealth(): boolean {
    const U = this.affecting;
    if (!U || !this.stealth) return false;
    this.stealth = false;
    U.alpha = 255;
    U.visibleMessage(`<span class='warning'>${e(U.name)} appears from thin air!</span>`, "<span class='notice'>You are now visible.</span>");
    return true;
  }

  /** stealth() */
  stealthAction() {
    if (!this.sBusy) this.toggleStealth();
    else this.affecting?.toChat("<span class='danger'>Stealth does not appear to work!</span>");
  }

  /** ninja_sword_recall(): free if it can see the katana, otherwise a cost by distance */
  ninjaSwordRecall() {
    const H = this.affecting!;
    const K = this.energyKatana;
    if (!K || K.destroyed) return void H.toChat("<span class='warning'>Could not locate Energy Katana!</span>");
    if (K.loc === H) return;
    const KT = K.getTurf();
    const HT = H.getTurf();
    const distance = KT && HT && KT.z === HT.z ? Math.max(Math.abs(KT.x - HT.x), Math.abs(KT.y - HT.y)) : 0;
    let cost = 0;
    let inview = true;
    if (!world.inView(H, K, 7)) {
      // The actual cost is ten times this, so five tiles is fifty energy
      cost = distance;
      inview = false;
    }
    if (this.ninjacost(cost)) return;
    const holder = K.loc;
    if (holder instanceof Mob) holder.unequip(K, true);
    K.forceMove(KT);
    if (inview) {
      // Thrown back, hurting whoever's in the way
      doSparks(5, true, K);
      H.playSound("sparks", 50, true);
      H.visibleMessage(`<span class='danger'>${e(theName(K.name))} flies towards ${e(H.name)}!</span>`, `<span class='warning'>You hold out your hand and ${e(theName(K.name))} flies towards you!</span>`);
      K.throwAt(H, distance + 1, K.throwSpeed, H);
    } else K.returnToOwner(H, true);
  }

  /** attackby(): radium and smoke powder refill it, a bigger cell replaces its own, and a data disk's research is copied */
  override attackBy(I: Item, U: Mob, params?: Record<string, unknown>) {
    // In case someone tries it without wearing the suit
    if (U !== this.affecting) return super.attackBy(I, U, params);
    if (I.isType("/obj/item/reagent_containers/glass")) {
      const R = (I as Item & { reagents?: Reagents | null }).reagents;
      if (R && R.has("/datum/reagent/uranium/radium", this.aTransfer) && this.aBoost < this.aMaxamount) {
        R.remove("/datum/reagent/uranium/radium", this.aTransfer);
        this.aBoost++;
        U.toChat(`<span class='notice'>There are now ${this.aBoost} adrenaline boosts remaining.</span>`);
        return true;
      }
      if (R && R.has("/datum/reagent/smoke_powder", this.aTransfer) && this.sBombs < this.sMaxamount) {
        R.remove("/datum/reagent/smoke_powder", this.aTransfer);
        this.sBombs++;
        U.toChat(`<span class='notice'>There are now ${this.sBombs} smoke bombs remaining.</span>`);
        return true;
      }
    } else if (I instanceof Cell) {
      const old = this.cell!;
      if (I.maxcharge > old.maxcharge && this.nGloves?.candrain) {
        U.toChat("<span class='notice'>Higher maximum capacity detected.<br>Upgrading...</span>");
        void U.doAfter(this.sDelay, this).then((ok) => {
          if (!ok || !this.nGloves?.candrain) return void U.toChat("<span class='danger'>Procedure interrupted. Protocol terminated.</span>");
          U.unequip(I, true);
          I.forceMove(null);
          I.charge = Math.min(I.charge + this.cell!.charge, I.maxcharge);
          const oldCell = this.cell!;
          oldCell.charge = 0;
          U.putInHands(oldCell);
          oldCell.corrupt();
          oldCell.updateIcon();
          this.cell = I;
          U.toChat(`<span class='notice'>Upgrade complete. Maximum capacity: <b>${Math.floor(I.maxcharge / 100)}</b>%</span>`);
        });
      }
      return true;
    } else if (I.isType("/obj/item/disk/tech_disk")) {
      // A departure: the original checks a has_research that is never set, so no disk ever has any. Here a disk has
      // research when it holds a node the suit doesn't, and it is wiped once copied, as the message says
      const disk = I as Item & { storedResearch?: Techweb };
      const TD = disk.storedResearch;
      const hasResearch = !!TD && [...TD.researchedNodes].some((id) => !this.storedResearch.researchedNodes.has(id));
      if (!hasResearch) {
        U.toChat("<span class='notice'>No research information detected.</span>");
        return true;
      }
      U.toChat("Research information detected, processing...");
      void U.doAfter(this.sDelay, this).then((ok) => {
        if (!ok || disk.destroyed) return void U.toChat("<span class='userdanger'>ERROR</span>: Procedure interrupted. Process terminated.");
        TD!.copyResearchTo(this.storedResearch);
        disk.storedResearch = new Techweb();
        U.toChat("<span class='notice'>Data analyzed and updated. Disk erased.</span>");
      });
      return true;
    }
    return super.attackBy(I, U, params);
  }
}

export class NinjaGloves extends Gloves {
  override type = "/obj/item/clothing/gloves/space_ninja";
  draining = false;
  candrain = false;
  mindrain = 200;
  maxdrain = 400;

  /** toggledrain() */
  toggledrain() {
    (this.loc as Mob | null)?.toChat?.(`You <b>${this.candrain ? "disable" : "enable"}</b> special interaction.`);
    this.candrain = !this.candrain;
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (this.itemFlags & NODROP && (this.loc as Human | null)?.slots?.wear_suit instanceof NinjaSuit) out.push(`The energy drain mechanism is <B>${this.candrain ? "active" : "inactive"}</B>.`);
    return out;
  }

  /** Touch(): drain what's touched, while worn with the suit. A drain of something ends the click; a drain of nothing,
   *  a hack or a shock goes on to attack_hand() */
  override touch(A: Atom, proximity: boolean): boolean | Promise<boolean> {
    if (!this.candrain || this.draining) return false;
    // Only works while worn
    if (!(this.loc instanceof Human)) return false;
    if (!(this.loc.slots.wear_suit instanceof NinjaSuit)) return false;
    if (A.isTurf() || !proximity) return false;
    return this.drain(A);
  }
  private async drain(A: Atom): Promise<boolean> {
    const H = this.loc as Human;
    const suit = H.slots.wear_suit as NinjaSuit;
    world.events.emit("touched", A, H, null);
    this.draining = true;
    const drained = await ninjadrainAct(A, suit, H, this);
    this.draining = false;
    if (typeof drained !== "number") return false;
    if (drained) H.toChat(`<span class='notice'>Gained <B>${displayEnergy(drained)}</B> of energy from ${e(A.name)}.</span>`);
    else H.toChat(`<span class='danger'>${e(theName(A.name).replace(/^the /, "The "))} has run dry of energy, you must find another source!</span>`);
    return drained > 0;
  }
}

// ---- ninjaDrainAct.dm ----

/** The drain loop the APC, SMES, mech and cyborg share: as much as the gloves take each second, until the suit is full */
async function drainLoop(target: Atom, S: NinjaSuit, H: Human, G: NinjaGloves, available: () => number, take: (n: number) => void, sparkAt: Atom | null, needTarget = true): Promise<number> {
  let total = 0;
  let maxcapacity = false;
  while (G.candrain && available() > 0 && !maxcapacity) {
    let drain = rand(G.mindrain, G.maxdrain);
    if (available() < drain) drain = available();
    if (S.cell!.charge + drain > S.cell!.maxcharge) {
      drain = S.cell!.maxcharge - S.cell!.charge;
      maxcapacity = true;
    }
    if (!(await H.doAfter(10, needTarget ? target : null))) break;
    if (sparkAt) doSparks(5, true, sparkAt);
    target.getTurf()?.playSound("sparks", 50, true);
    take(drain);
    S.cell!.give(drain);
    total += drain;
  }
  return total;
}

/** AI_notify_hack(): every AI hears of it, with the turf it happened on */
function aiNotifyHack(M: Atom) {
  const location = M.getTurf();
  const alertstr = `<span class='userdanger'>Network Alert: Hacking attempt detected${location ? ` in ${e(location.name)}` : ". Unable to pinpoint location"}</span>.`;
  for (const p of world.players) if (p.mob?.isType("/mob/living/silicon/ai")) p.mob.toChat(alertstr);
}

/** The research console's and server's hack: the station's research copied into the suit */
async function hackResearch(A: Atom, S: NinjaSuit, H: Human, G: NinjaGloves): Promise<NinjaDrain> {
  H.toChat(`<span class='notice'>Hacking ${e(theName(A.name))}...</span>`);
  aiNotifyHack(A);
  const storedResearch = (A as Atom & { storedResearch?: Techweb | null }).storedResearch;
  if (storedResearch) {
    H.toChat("<span class='notice'>Copying files...</span>");
    if ((await H.doAfter(S.sDelay, A)) && G.candrain && !A.destroyed) storedResearch.copyResearchTo(S.storedResearch);
  }
  H.toChat("<span class='notice'>Data analyzed. Process finished.</span>");
  return NinjaDrain.RdHackFailed;
}

/** ninjadrain_act(): the energy drained, or what happened instead */
async function ninjadrainAct(A: Atom, S: NinjaSuit, H: Human, G: NinjaGloves): Promise<number | NinjaDrain> {
  const sc = S.cell!;
  if (A instanceof Apc) {
    let total = 0;
    const C = A.cell;
    if (C && C.charge) {
      total = await drainLoop(A, S, H, G, () => C.charge, (n) => C.use(n), A);
      if (!(A.objFlags & EMAGGED)) {
        G.flick("apc-spark");
        A.getTurf()?.playSound("sparks", 50, true);
        A.objFlags |= EMAGGED;
        A.locked = false;
        A.updateIcon();
      }
    }
    return total;
  }
  if (A instanceof Smes) {
    if (!A.charge) return 0;
    return drainLoop(A, S, H, G, () => A.charge, (n) => (A.charge -= n), A);
  }
  if (A instanceof Cell) {
    if (!A.charge) return 0;
    if (!G.candrain || !(await H.doAfter(30, A))) return 0;
    const got = A.charge;
    if (sc.charge + got > sc.maxcharge) sc.charge = sc.maxcharge;
    else sc.give(got);
    A.charge = 0;
    A.corrupt();
    A.updateIcon();
    return got;
  }
  if (A.isType("/obj/machinery/computer/rdconsole") || A.isType("/obj/machinery/rnd/server")) return hackResearch(A, S, H, G);
  if (A instanceof Cable) {
    let total = 0;
    let maxcapacity = false;
    const PN = A.powernet;
    while (G.candrain && !maxcapacity && !A.destroyed) {
      const drain = Math.floor(rand(G.mindrain, G.maxdrain) / 2);
      let drained = 0;
      if (!PN || !(await H.doAfter(10, A))) break;
      drained = Math.min(drain, A.delayedSurplus());
      A.addDelayedload(drained);
      // With no power on the net, the APCs pay
      if (drained < drain) {
        for (const T of PN.nodes) {
          if (!(T instanceof Terminal) || !(T.master instanceof Apc)) continue;
          const AP = T.master;
          if (AP.operating && AP.cell && AP.cell.charge > 0) {
            AP.cell.charge = Math.max(0, AP.cell.charge - 5);
            drained += 5;
          }
        }
      }
      // The suit gets the whole drain, whatever was actually drawn
      sc.give(drain);
      if (sc.charge > sc.maxcharge) {
        total += drained - (sc.charge - sc.maxcharge);
        sc.charge = sc.maxcharge;
        maxcapacity = true;
      } else total += drained;
      doSparks(5, true, S);
    }
    return total;
  }
  if (A instanceof Mecha) {
    A.occupantMessage("<span class='danger'>Warning: Unauthorized access through sub-route 4, block H, detected.</span>");
    const C = A.cell;
    if (!A.getCharge() || !C) return 0;
    return drainLoop(A, S, H, G, () => C.charge, (n) => C.use(n), A);
  }
  if (A instanceof Cyborg) {
    A.toChat("<span class='danger'>Warning: Unauthorized access through sub-route 12, block C, detected.</span>");
    const C = A.cell;
    if (!C || !C.charge) return 0;
    return drainLoop(A, S, H, G, () => C.charge, (n) => C.use(n), A, false);
  }
  if (A instanceof Carbon) {
    // A default cell holds ten shocks
    if (!sc.charge || !sc.use(1000)) return NinjaDrain.MobShockFailed;
    A.playSound("sparks", 50, true);
    A.visibleMessage(`<span class='danger'>${e(H.name)} electrocutes ${e(A.name)} with ${pTheir(H)} touch!</span>`, `<span class='userdanger'>${e(H.name)} electrocutes you with ${pTheir(H)} touch!</span>`);
    A.electrocuteAct(25, H);
    return NinjaDrain.MobShock;
  }
  return NinjaDrain.Invalid;
}

// ---- the energy net ----
/** /obj/structure/energy_net: thirty seconds, then off to the holding facility */
export class EnergyNet extends Structure {
  override type = "/obj/structure/energy_net";
  affecting: Living | null = null;
  master: Human | null = null;
  /** Thirty seconds before the teleport */
  check = 15;
  success = false;

  /** START_PROCESSING(SSobj): every two seconds */
  startProcessing() {
    this.addTimer(() => this.process(), 20);
  }

  process() {
    if (this.destroyed) return;
    const A = this.affecting;
    if (!A || A.destroyed || A.loc !== this.loc) return void this.qdel();
    if (this.check > 0) {
      this.check--;
      return void this.startProcessing();
    }
    this.success = true;
    this.qdel();
    if (A instanceof Human) {
      // All they're left with are the uniform and shoes; the original doesn't force anything worn with NODROP
      const T = A.getTurf();
      for (const W of [...A.contents]) {
        if (!(W instanceof Item) || W === A.slots.w_uniform || W === A.slots.shoes || W.isType("/obj/item/organ") || W.isType("/obj/item/bodypart")) continue;
        if (W.itemFlags & NODROP) continue;
        A.unequip(W, true);
        W.forceMove(T);
      }
      // At least what they need to live
      A.species.giveImportantForLife(A);
    }
    A.playSound("sound/effects/sparks4.ogg", 50, true);
    world.spawn("/obj/effect/temp_visual/dir_setting/ninja/phase/out", A.getTurf(), { dir: A.dir });
    // The net is already gone, so nobody sees it vanish
    const facility = holdingFacility();
    if (facility.length) A.forceMove(pick(facility));
    A.toChat("<span class='danger'>You appear in a strange place!</span>");
    if (this.master && !this.master.destroyed) this.master.toChat(`<span class='notice'><b>SUCCESS</b>: transport procedure of ${e(A.name)} complete.</span>`);
    doSparks(5, false, A);
    A.playSound("sound/effects/phasein.ogg", 25, true);
    A.playSound("sound/effects/sparks2.ogg", 50, true);
    world.spawn("/obj/effect/temp_visual/dir_setting/ninja/phase", A.getTurf(), { dir: A.dir });
  }

  /** Only the target is buckled in, and only destroying the net frees them */
  override userBuckleMob(): boolean {
    return false;
  }
  override userUnbuckleMob(): Mob | null {
    return null;
  }

  override destroy() {
    const A = this.affecting;
    if (!this.success) {
      if (A && !A.destroyed) A.visibleMessage(`${e(A.name)} was recovered from the energy net!`, "You were recovered from the energy net!", "<span class='italics'>You hear a grunt.</span>", A);
      if (this.master && !this.master.destroyed) this.master.toChat("<span class='userdanger'>ERROR</span>: unable to initiate transport protocol. Procedure terminated.");
    }
    super.destroy();
  }
}

// ---- the energy katana ----
export class EnergyKatana extends Item {
  override type = "/obj/item/energy_katana";
  dashToggled = true;
  /** /datum/action/innate/dash/ninja: three charges, one back every three seconds, no recharge sound */
  jaunt = new Dash(this, { charges: 3, maxCharges: 3, chargeRate: 30, rechargeSound: null, phaseIn: "/obj/effect/temp_visual/dir_setting/ninja/phase", phaseOut: "/obj/effect/temp_visual/dir_setting/ninja/phase/out" });

  override attackSelf(user: Mob) {
    this.dashToggled = !this.dashToggled;
    user.toChat(`<span class='notice'>You ${this.dashToggled ? "enable" : "disable"} the dash function on ${e(this.name)}.</span>`);
  }

  /** afterattack(): the dash wherever it's clicked, and anything it touches that isn't a turf or an organic is emagged */
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (this.dashToggled && user instanceof Living) this.jaunt.teleport(user, target);
    if (proximity && ((target instanceof Obj && !target.isTurf()) || target instanceof Silicon)) {
      doSparks(5, false, this);
      user.playSound("sparks", 50, true);
      user.playSound("sound/weapons/blade1.ogg", 50, true);
      target.emagAct(user);
    }
  }

  /** pickup(): the dash button */
  override pickup(user: Mob) {
    super.pickup(user);
    user.addAction({ id: "katana_dash", name: "Dash", desc: "Teleport to the targeted location.", icon: "icons/mob/actions/actions_items", state: "jetboot", isAvailable: () => this.jaunt.charges > 0, use: (m) => this.attackSelf(m) });
    user.updateIcon();
    this.playSound("sound/items/unsheath.ogg", 25, true);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction("katana_dash");
    user.updateIcon();
  }

  /** throw_impact(): its own ninja catches it, whoever threw it */
  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    if (hitAtom instanceof Human) {
      const SN = hitAtom.slots.wear_suit;
      if (SN instanceof NinjaSuit && SN.energyKatana === this) {
        this.returnToOwner(hitAtom, false, true);
        return false;
      }
    }
    return super.throwImpact(hitAtom, TT);
  }

  /** returnToOwner() */
  returnToOwner(user: Mob, doSpark = true, caught = false) {
    if (!(user instanceof Human)) return;
    this.forceMove(user.getTurf());
    if (doSpark) {
      doSparks(5, false, this);
      this.getTurf()?.playSound("sparks", 50, true);
    }
    let msg: string;
    if (user.putInHands(this)) msg = "Your Energy Katana teleports into your hand!";
    else if (user.equipToSlot(this, "belt")) msg = "Your Energy Katana teleports back to you, sheathing itself as it does so!</span>";
    else msg = "Your Energy Katana teleports to your location!";
    if (caught) msg = this.loc === user ? "You catch your Energy Katana!" : "Your Energy Katana lands at your feet!";
    user.toChat(`<span class='notice'>${msg}</span>`);
  }
}

// ---- the antagonist ----

/** /datum/objective/capture: living things brought to the holding facility with an energy net */
export class CaptureObjective extends Objective {
  override name = "capture";

  override async adminEdit(admin: Mob): Promise<void> {
    const count = await prompts.num(admin, "capture", "How many mobs to capture ?");
    if (count) this.targetAmount = count;
    this.updateExplanationText();
  }

  /** gen_amount_goal() */
  genAmountGoal(): number {
    this.targetAmount = rand(5, 10);
    this.updateExplanationText();
    return this.targetAmount;
  }

  override updateExplanationText(): void {
    super.updateExplanationText();
    this.explanationText = `Capture ${this.targetAmount} lifeform${this.targetAmount === 1 ? "" : "s"} with an energy net. Live, rare specimens are worth more.`;
  }

  /** Every mob in the holding area is worth something */
  override checkCompletion(): boolean {
    let capturedAmount = 0;
    for (const t of world.areas.get("/area/centcom/holding")?.turfs ?? []) for (const M of t.contents) {
      if (!(M instanceof Living)) continue;
      const dead = M.stat === Stat.Dead;
      if (M instanceof Human) capturedAmount += dead ? 0.5 : 1;
      // Monkeys are almost worthless
      else if (M.isType("/mob/living/carbon/monkey")) capturedAmount += 0.1;
      // Larvae are important for research
      else if (M.isType("/mob/living/carbon/alien/larva")) capturedAmount += dead ? 0.5 : 1;
      // Queens are worth three humans, other aliens two
      else if (M.isType("/mob/living/carbon/alien/humanoid/royal/queen")) capturedAmount += dead ? 1.5 : 3;
      else if (M.isType("/mob/living/carbon/alien/humanoid")) capturedAmount += dead ? 1 : 2;
    }
    return capturedAmount >= this.targetAmount;
  }
}

export class Ninja extends AntagDatum {
  override type = "/datum/antagonist/ninja";
  override showNameInCheckAntagonists = true;
  override name = "Ninja";
  override roleColor = "#00ff00";
  override jobRank = SpecialRole.Ninja;
  protected override antagMoodlet = "focused";
  helpingStation = false;
  giveObjectives = true;
  giveEquipment = true;

  constructor() {
    super();
    // Set before anything could have made it true, so only the admin's choice prevents hijacking
    if (this.helpingStation) this.canHijack = HijackStance.Prevent;
  }
  override applyInnateEffects(mobOverride: Mob | null = null): void {
    joinAntagHud(AntagHudKind.Ninja, mobOverride ?? this.owner?.current ?? null, "ninja");
  }

  override removeInnateEffects(mobOverride: Mob | null = null): void {
    leaveAntagHud(AntagHudKind.Ninja, mobOverride ?? this.owner?.current ?? null);
  }

  override onGain() {
    if (this.giveObjectives) this.addObjectives();
    this.addMemories();
    if (this.giveEquipment) this.equipSpaceNinja();
    super.onGain();
  }

  /** equip_space_ninja() */
  equipSpaceNinja(H: Mob | null = this.owner?.current ?? null): boolean {
    return H instanceof Human && !!equipOutfit(H, "/datum/outfit/ninja");
  }
  /** addMemories() */
  private addMemories() {
    this.antagMemory += "I am an elite mercenary assassin of the mighty Spider Clan. A <font color='red'><B>SPACE NINJA</B></font>!<br>";
    this.antagMemory += "Surprise is my weapon. Shadows are my armor. Without them, I am nothing. (//initialize your suit by clicking the initialize UI button, to use abilities like stealth)!<br>";
    this.antagMemory += `Officially, ${this.helpingStation ? "Nanotrasen" : "The Syndicate"} are my employer.<br>`;
  }

  /** addObjectives(): research, theft, and protecting or killing the crew that matters */
  addObjectives(quantity = 6): void {
    // Antagonists are worth 0 and heads of staff 1: the ninja kills the ones that don't match its side
    const possibleTargets = new Map<Mind, number>();
    for (const M of minds) {
      if (!(M.current instanceof Human) || M.current.stat === Stat.Dead) continue;
      if (M.specialRole) possibleTargets.set(M, 0);
      else if (COMMAND.includes(M.assignedRole ?? "")) possibleTargets.set(M, 1);
    }
    const takeTarget = (): [Mind, boolean] | null => {
      if (!possibleTargets.size) return null;
      const M = pick([...possibleTargets.keys()]);
      const kill = (possibleTargets.get(M)! === 1) !== this.helpingStation;
      possibleTargets.delete(M);
      return [M, kill];
    };
    const possibleObjectives = [1, 2, 3, 4];
    while (this.objectives.length < quantity && possibleObjectives.length) {
      switch (possibleObjectives.splice(Math.floor(Math.random() * possibleObjectives.length), 1)[0]) {
        case 1: {
          const O = new DownloadObjective(this.owner);
          O.genAmountGoal();
          this.objectives.push(O);
          break;
        }
        case 2:
          // The original never picks a target for this one, so it is a free objective
          this.objectives.push(new StealSpecialObjective(this.owner));
          break;
        case 3: {
          const picked = takeTarget();
          if (!picked) break;
          const [M, kill] = picked;
          const O = kill ? new AssassinateObjective(this.owner) : new ProtectObjective(this.owner);
          O.target = M;
          const who = theName(M.current?.realName ?? "");
          O.explanationText = kill ? `Slay ${who}, the ${M.assignedRole}.` : `Protect ${who}, the ${M.assignedRole}, from harm.`;
          this.objectives.push(O);
          break;
        }
        case 4: {
          const picked = takeTarget();
          if (!picked) break;
          const [M, kill] = picked;
          if (kill) {
            const O = new DebrainObjective(this.owner);
            O.target = M;
            O.explanationText = `Steal the brain of ${M.current?.realName}.`;
            this.objectives.push(O);
          } else {
            const O = new CaptureObjective(this.owner);
            O.genAmountGoal();
            this.objectives.push(O);
          }
          break;
        }
      }
    }
    this.objectives.push(new SurviveObjective(this.owner));
  }
  override greet() {
    const current = this.owner?.current;
    current?.client?.sendSound({ file: "sound/effects/ninja_greeting.ogg", volume: 100 });
    current?.toChat("I am an elite mercenary assassin of the mighty Spider Clan. A <font color='red'><B>SPACE NINJA</B></font>!");
    current?.toChat("Surprise is my weapon. Shadows are my armor. Without them, I am nothing. (//initialize your suit by right clicking on it, to use abilities like stealth)!");
    current?.toChat(`Officially, ${this.helpingStation ? "Nanotrasen" : "The Syndicate"} are my employer.`);
    this.owner?.announceObjectives();
  }

  /** admin_add(): the admin picks the kind of ninja */
  override async adminAdd(newOwner: Mind, admin: Mob): Promise<void> {
    let adj: string;
    switch (await prompts.choose(admin, "What kind of ninja?", ["Random", "Syndicate", "Nanotrasen", "No objectives"])) {
      case "Random":
        this.helpingStation = prob(50);
        adj = "";
        break;
      case "Syndicate":
        this.helpingStation = false;
        adj = "syndie";
        break;
      case "Nanotrasen":
        this.helpingStation = true;
        adj = "friendly";
        break;
      case "No objectives":
        this.giveObjectives = false;
        adj = "objectiveless";
        break;
      default:
        return;
    }
    if (this.helpingStation) this.canHijack = HijackStance.Prevent;
    newOwner.assignedRole = SpecialRole.Ninja;
    newOwner.specialRole = SpecialRole.Ninja;
    newOwner.addAntagDatum(this);
    messageAdminsHtml(`${e(keyName(admin))} has ${e(adj)} ninja'ed ${e(keyName(newOwner.current))}.`);
    log(LogCategory.Admin, `${keyName(admin)} has ${adj} ninja'ed ${keyName(newOwner.current)}.`);
  }
}
const COMMAND = ["Captain", "Head of Personnel", "Head of Security", "Chief Engineer", "Research Director", "Chief Medical Officer", "Quartermaster"];

/** /datum/outfit/ninja/post_equip(): the suit knows its katana, and gets its own settings */
registerPostEquip("/datum/outfit/ninja", (H) => {
  const S = H.slots.wear_suit;
  if (!(S instanceof NinjaSuit)) return;
  if (H.slots.belt instanceof EnergyKatana) S.energyKatana = H.slots.belt;
  S.randomizeParam();
});

/** create_space_ninja(): a body with a random appearance and a ninja's name */
export function createSpaceNinja(spawnLoc: Turf) {
  const newNinja = world.spawn<Human>("/mob/living/carbon/human", spawnLoc);
  randomizeHuman(newNinja);
  newNinja.realName = newNinja.name = `${pick(namesFile("ninjatitle"))} ${pick(namesFile("ninjaname"))}`;
  newNinja.updateIcon();
  return newNinja;
}

class NinjaEvent extends GhostRole {
  static override readonly TYPE = "/datum/round_event/ghost_role/ninja";
  override roleName = "space ninja";
  override minimumRequired = 1;
  spawnLoc: Turf | null = null;

  /** The original only counts the occurrence once a ninja spawned, and never marks one as spawned */
  override kill() {
    this.control.refund?.();
    super.kill();
  }

  protected override async spawnRole(): Promise<SpawnStatus> {
    if (!this.spawnLoc) {
      const spawnLocs = landmarks("/obj/effect/landmark/carpspawn").flatMap((L) => (L.loc?.isTurf() ? [L.loc as Turf] : []));
      if (!spawnLocs.length) {
        this.kill();
        return SpawnStatus.MapError;
      }
      this.spawnLoc = pick(spawnLocs);
    }
    const candidates = await this.getCandidates(SpecialRole.Ninja, SpecialRole.Ninja);
    if (!candidates.length) return SpawnStatus.NotEnoughPlayers;
    const selectedCandidate = pickNTake(candidates)!;
    const ninja = createSpaceNinja(this.spawnLoc);
    selectedCandidate.setMob(ninja);
    const mind = mindOf(ninja);
    mind.assignedRole = SpecialRole.Ninja;
    mind.specialRole = SpecialRole.Ninja;
    mind.active = true;
    const ninjaDatum = new Ninja();
    ninjaDatum.helpingStation = prob(50);
    mind.addAntagDatum(ninjaDatum);
    this.spawnedMobs.push(ninja);
    messageAdminsHtml(`${escapeHtml(ninja.userkey ?? "?")} has been made into a ninja by an event.`);
    log(LogCategory.Game, `${ninja.userkey} was spawned as a ninja by an event.`);
    return SpawnStatus.Successful;
  }
}
registerEvent({ id: "ninja", name: "Space Ninja", path: "/datum/round_event_control/ninja", fallbackWeight: 10, maxOccurrences: 1, earliest: 40, minPlayers: 15, event: NinjaEvent });

registerType("/obj/item/clothing/suit/space/space_ninja", NinjaSuit);
registerType("/obj/item/clothing/gloves/space_ninja", NinjaGloves);
registerType("/obj/structure/energy_net", EnergyNet);
registerType("/obj/item/energy_katana", EnergyKatana);
registerAntag(Ninja);

// human/Stat(): only display if actually a ninja
world.events.on("humanStat", (H: Human, _status: [string, string][], tabs: { name: string; lines: [string, string][] }[]) => {
  const SN = H.slots.wear_suit;
  if (!(SN instanceof NinjaSuit)) return;
  const lines: [string, string][] = [];
  lines.push(["SpiderOS Status:", SN.sInitialized ? "Initialized" : "Disabled"]);
  lines.push(["Current Time:", stationTimeTimestamp(world.time)]);
  if (SN.sInitialized) {
    // Suit gear
    lines.push(["Energy Charge:", `${Math.floor((SN.cell?.charge ?? 0) / 100)}%`]);
    lines.push(["Smoke Bombs:", roman(SN.sBombs)]);
    // Ninja status
    lines.push(["Fingerprints:", H.fingerprint]);
    lines.push(["Unique Identity:", H.dnaUE]);
    lines.push(["Overall Status:", H.stat > 1 ? "dead" : `${H.health}% healthy`]);
    lines.push(["Nutrition Status:", String(H.nutrition)]);
    lines.push(["Oxygen Loss:", String(H.getOxyLoss())]);
    lines.push(["Toxin Levels:", String(H.getToxLoss())]);
    lines.push(["Burn Severity:", String(H.getFireLoss())]);
    lines.push(["Brute Trauma:", String(H.getBruteLoss())]);
    lines.push(["Radiation Levels:", `${H.radiation} rad`]);
    lines.push(["Body Temperature:", `${H.bodytemperature - T0C} degrees C (${H.bodytemperature * 1.8 - 459.67} degrees F)`]);
    // Diseases
    const diseases = diseasesOf(H);
    if (diseases.length) {
      lines.push(["Viruses:", ""]);
      for (const D of diseases) lines.push(["*", `${D.name}, Type: ${D.spreadText}, Stage: ${D.stage}/${D.maxStages}, Possible Cure: ${D.cureText}`]);
    }
  }
  tabs.push({ name: "SpiderOS", lines });
});
