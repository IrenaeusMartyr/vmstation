// The syndicate bomb, its payloads and the big red button (game/machinery/syndicatebomb.dm), and its wires
// (datums/wires/syndicatebomb.dm): wrench it down, set a timer of at least ninety seconds and start it; defusing it
// means opening the panel and working out which of five shuffled wires does what
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { ArmorType } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery } from "./machinery";
import { SSfastprocess } from "../../controllers/subsystems";
import { Wires, isWireTool, WIRE_BOOM, WIRE_UNBOLT, WIRE_ACTIVATE, WIRE_DELAY, WIRE_PROCEED } from "../wires";
import { explosion } from "../explosion";
import { messageAdmins } from "../announce";
import { notifyGhosts } from "../mobs/observer";
import { Living } from "../mobs/living";
import { Countdown } from "../effects/countdown";
import { spawnAndRandomWalk } from "../util";
import { chemSplash } from "../reagents/chem_splash";
import { Reagents } from "../reagents/holder";
import { SlimeExtract } from "../research/xenobiology";
import { prompts } from "../input";
import { logBomber } from "../../admin/secrets_logs";
import { keyName, areaCoord } from "../investigate";
import { log, LogCategory } from "../../log";
import { addFingerprint } from "../forensics";

const e = escapeHtml;
/** BUTTON_COOLDOWN: cant delay the bomb forever */
const BUTTON_COOLDOWN = 60;
/** BUTTON_DELAY: five seconds */
const BUTTON_DELAY = 50;

/** A typetree path var: a { $type } object or a plain string */
function pathVar(type: string, name: string): string | null {
  const v = initial<unknown>(type, name);
  if (!v) return null;
  if (typeof v === "string") return v;
  return (v as { $type?: string }).$type ?? null;
}

/** A held container's reagents */
const reagentsOf = (I: Item) => (I as Item & { reagents?: Reagents | null }).reagents ?? null;

/** log_bomber(): the bombers log and the game log */
function bomberLog(user: Mob | null, details: string, bomb: Atom | null, additional = "") {
  const message = `${details}${bomb ? ` ${bomb.name} at ${areaCoord(bomb)}` : ""}${additional ? ` ${additional}` : ""}`;
  log(LogCategory.Game, `${keyName(user)} ${message}`);
  logBomber(`${keyName(user)} ${message}`);
}

/** /datum/wires/syndicatebomb */
class SyndicateBombWires extends Wires {
  override holderType = "/obj/machinery/syndicatebomb";
  override randomize = true;
  constructor(private readonly B: SyndicateBomb) {
    super(B, [WIRE_BOOM, WIRE_UNBOLT, WIRE_ACTIVATE, WIRE_DELAY, WIRE_PROCEED]);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.B.openPanel;
  }
  override onPulse(wire: string) {
    const B = this.B;
    switch (wire) {
      case WIRE_BOOM:
        if (B.active) {
          B.visibleMessage("<span class='danger'>An alarm sounds! It's go-</span>");
          B.explodeNow = true;
          this.tellAdmins(B);
        } else B.visibleMessage("<span class='notice'>Nothing happens.</span>");
        break;
      case WIRE_UNBOLT:
        B.visibleMessage("<span class='notice'>The bolts spin in place for a moment.</span>");
        break;
      case WIRE_DELAY:
        if (B.delayedbig) B.visibleMessage("<span class='notice'>Nothing happens.</span>");
        else {
          B.visibleMessage("<span class='notice'>The bomb chirps.</span>");
          B.playSound("sound/machines/chime.ogg", 30, true);
          B.detonationTimer = (B.detonationTimer ?? 0) + 300;
          if (B.active) B.delayedbig = true;
        }
        break;
      case WIRE_PROCEED: {
        B.visibleMessage("<span class='danger'>The bomb buzzes ominously!</span>");
        B.playSound("sound/machines/buzz-sigh.ogg", 30, true);
        const seconds = B.secondsRemaining();
        // Long fuse bombs can suddenly become more dangerous if you tinker with them.
        if (seconds >= 61) B.detonationTimer = world.time + 600;
        else if (seconds >= 21) B.detonationTimer = (B.detonationTimer ?? 0) - 100;
        // Both to prevent negative timers and to have a little mercy.
        else if (seconds >= 11) B.detonationTimer = world.time + 100;
        break;
      }
      case WIRE_ACTIVATE:
        if (!B.active) {
          B.visibleMessage("<span class='danger'>You hear the bomb start ticking!</span>");
          B.activate();
          B.updateIcon();
        } else if (B.delayedlittle) B.visibleMessage("<span class='notice'>Nothing happens.</span>");
        else {
          B.visibleMessage("<span class='notice'>The bomb seems to hesitate for a moment.</span>");
          B.detonationTimer = (B.detonationTimer ?? 0) + 100;
          B.delayedlittle = true;
        }
        break;
    }
  }
  override onCut(wire: string, mend: boolean) {
    const B = this.B;
    switch (wire) {
      case WIRE_BOOM:
      case WIRE_PROCEED:
        if (!mend && B.active) {
          B.visibleMessage("<span class='danger'>An alarm sounds! It's go-</span>");
          B.explodeNow = true;
          this.tellAdmins(B);
        }
        break;
      case WIRE_UNBOLT:
        if (!mend && B.anchored) {
          B.visibleMessage("<span class='notice'>The bolts lift out of the ground!</span>");
          B.playSound("sound/effects/stealthoff.ogg", 30, true);
          B.anchored = false;
        }
        break;
      case WIRE_ACTIVATE:
        if (!mend && B.active) {
          B.visibleMessage("<span class='notice'>The timer stops! The bomb has been defused!</span>");
          B.active = false;
          B.delayedlittle = false;
          B.delayedbig = false;
          B.updateIcon();
        }
        break;
    }
  }
  tellAdmins(B: SyndicateBomb) {
    if (B.isType("/obj/machinery/syndicatebomb/training")) return;
    const T = B.getTurf();
    log(LogCategory.Game, `${B.name} was detonated via boom wire at ${areaCoord(T)}.`);
    messageAdmins(`A ${e(B.name)} was detonated via boom wire at ${areaCoord(T)}.`);
  }
}

export class SyndicateBomb extends Machinery {
  override type = "/obj/machinery/syndicatebomb";
  override anchored = false;
  override density = false;
  override speedProcess = true;
  minimumTimer = 90;
  timerSet = 90;
  maximumTimer = 60000;
  canUnanchor = true;
  /** are the wires exposed? */
  openPanel = false;
  /** is the bomb counting down? */
  active = false;
  payload: Bombcore | null = null;
  beepsound = "sound/items/timer.ogg";
  /** delay wire pulsed? */
  delayedbig = false;
  /** activation wire pulsed? */
  delayedlittle = false;
  countdown: Countdown | null = null;
  nextBeep: number | null = null;
  detonationTimer: number | null = null;
  explodeNow = false;
  wires: SyndicateBombWires | null = null;

  /** try_detonate(): the payload goes off if it's still inside and the bomb is live */
  tryDetonate(ignoreActive = false) {
    const ok = !!this.payload && this.payload.loc === this && (this.active || ignoreActive);
    if (ok) this.payload!.detonate();
    return ok;
  }

  override objBreak() {
    if (!this.tryDetonate()) super.objBreak();
  }
  override objDestruction(damageFlag: ArmorType | null) {
    if (!this.tryDetonate()) super.objDestruction(damageFlag);
  }

  override process() {
    if (!this.active) {
      SSfastprocess.processing.delete(this);
      this.detonationTimer = null;
      this.nextBeep = null;
      this.countdown?.stop();
      if (this.payload && this.payload.loc === this) this.payload.defuse();
      return undefined;
    }
    if (this.nextBeep !== null && this.nextBeep <= world.time) {
      const s = this.secondsRemaining();
      const volume = s >= 0 && s <= 5 ? 50 : s <= 10 ? 40 : s <= 15 ? 30 : s <= 20 ? 20 : s <= 25 ? 10 : 5;
      this.getTurf()?.playSound(this.beepsound, volume, false);
      this.nextBeep = world.time + 10;
    }
    if (this.active && ((this.detonationTimer ?? 0) <= world.time || this.explodeNow)) {
      this.active = false;
      this.timerSet = initial<number>(this.type, "timerSet") ?? 90;
      this.updateIcon();
      this.tryDetonate(true);
    }
    return undefined;
  }

  override initialize() {
    super.initialize();
    this.wires = new SyndicateBombWires(this);
    const payload = pathVar(this.type, "payload");
    if (payload) this.payload = world.spawn<Bombcore>(payload, this);
    this.updateIcon();
    this.countdown = world.spawn<Countdown>("/obj/effect/countdown/syndicatebomb", null);
    this.countdown.name = "syndicate bomb countdown";
    this.countdown.attach(this);
    this.countdown.getValue = () => (this.active ? this.secondsRemaining() : null);
    SSfastprocess.processing.delete(this);
    if (this.isType("/obj/machinery/syndicatebomb/empty")) this.wires.cutAll();
  }

  override destroy() {
    this.wires?.destroy();
    this.wires = null;
    this.countdown?.qdel();
    this.countdown = null;
    SSfastprocess.processing.delete(this);
    super.destroy();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`A digital display on it reads "${this.secondsRemaining()}".`);
    return l;
  }

  override updateIconState() {
    this.iconState = `${initial<string>(this.type, "iconState") ?? "syndicate-bomb"}${this.active ? "-active" : "-inactive"}${this.openPanel ? "-wires" : ""}`;
  }

  secondsRemaining(): number {
    if (this.active) return Math.max(0, Math.round(((this.detonationTimer ?? 0) - world.time) / 10));
    return this.timerSet;
  }

  // The bomb handles every tool in attackby()
  override crowbarAct() {
    return false;
  }
  override screwdriverAct() {
    return false;
  }
  override wrenchAct() {
    return false;
  }
  override welderAct() {
    return false;
  }
  override multitoolAct() {
    return false;
  }
  override wirecutterAct() {
    return false;
  }

  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>) {
    if (I.toolBehaviour === "wrench" && this.canUnanchor) {
      if (!this.anchored) {
        if (!this.loc?.isTurf() || this.loc.isType("/turf/open/space")) user.toChat("<span class='notice'>The bomb must be placed on solid ground to attach it.</span>");
        else {
          user.toChat("<span class='notice'>You firmly wrench the bomb to the floor.</span>");
          I.playToolSound(this);
          this.anchored = true;
          if (this.active) user.toChat("<span class='notice'>The bolts lock in place.</span>");
        }
      } else if (!this.active) {
        user.toChat("<span class='notice'>You wrench the bomb from the floor.</span>");
        I.playToolSound(this);
        this.anchored = false;
      } else user.toChat("<span class='warning'>The bolts are locked down!</span>");
      return true;
    }
    if (I.toolBehaviour === "screwdriver") {
      this.openPanel = !this.openPanel;
      this.updateIcon();
      user.toChat(`<span class='notice'>You ${this.openPanel ? "open" : "close"} the wire panel.</span>`);
      return true;
    }
    if (isWireTool(I) && this.openPanel) {
      this.wires?.interact(user);
      return true;
    }
    if (I.toolBehaviour === "crowbar") {
      if (this.openPanel && this.wires?.isAllCut()) {
        if (this.payload) {
          user.toChat(`<span class='notice'>You carefully pry out ${e(this.payload.name)}.</span>`);
          this.payload.forceMove(this.getTurf());
          this.payload = null;
        } else user.toChat("<span class='warning'>There isn't anything in here to remove!</span>");
      } else if (this.openPanel) user.toChat("<span class='warning'>The wires connecting the shell to the explosives are holding it down!</span>");
      else user.toChat("<span class='warning'>The cover is screwed on, it won't pry off!</span>");
      return true;
    }
    if (I instanceof Bombcore) {
      if (!this.payload) {
        if (!user.transferItemTo(I, this)) return true;
        this.payload = I;
        user.toChat(`<span class='notice'>You place ${e(I.name)} into ${e(this.name)}.</span>`);
      } else user.toChat(`<span class='warning'>${e(this.payload.name)} is already loaded into ${e(this.name)}! You'll have to remove it first.</span>`);
      return true;
    }
    if (I.toolBehaviour === "welder") {
      if (this.payload || !this.wires?.isAllCut() || !this.openPanel) return true;
      // uses up 5 fuel
      if (!I.toolStartCheck(user, 5)) return true;
      user.toChat(`<span class='notice'>You start to cut ${e(this.name)} apart...</span>`);
      if (await I.useTool(this, user, 20, 50, 5)) {
        user.toChat(`<span class='notice'>You cut ${e(this.name)} apart.</span>`);
        world.spawn("/obj/item/stack/sheet/plasteel", this.loc, { amount: 5 });
        this.qdel();
      }
      return true;
    }
    const oldInteg = this.objIntegrity;
    const r = await super.attackBy(I, user, params);
    if (oldInteg > this.objIntegrity && this.active && this.payload?.loc === this) user.toChat("<span class='warning'>That seems like a really bad idea...</span>");
    return r;
  }

  /** interact() (INTERACT_MACHINE_OFFLINE): the wires if the panel's open, otherwise the settings while it's idle */
  override attackHand(user: Mob) {
    this.wires?.interact(user);
    if (!this.openPanel) {
      if (!this.active) void this.settings(user);
      else if (this.anchored) user.toChat("<span class='warning'>The bomb is bolted to the floor!</span>");
    }
    return true;
  }

  activate() {
    this.active = true;
    SSfastprocess.processing.add(this);
    this.countdown?.start();
    this.nextBeep = world.time + 10;
    this.detonationTimer = world.time + this.timerSet * 10;
    this.getTurf()?.playSound("sound/machines/click.ogg", 30, true);
    notifyGhosts(`${aAn(this.name)} has been activated at ${e(this.getTurf()?.area.name ?? "")}!`, { source: this, action: "orbit" });
  }

  /** settings(): the timer (as num), then whether to start it */
  async settings(user: Mob) {
    const newTimer = await prompts.num(user, "Timer", "Please set the timer.", this.timerSet);
    // No running off and setting bombs from across the station
    if (user.adjacent(this) && user instanceof Living) {
      this.timerSet = Math.max(this.minimumTimer, Math.min(newTimer ?? 0, this.maximumTimer));
      this.loc?.visibleMessage(`<span class='notice'>timer set for ${this.timerSet} seconds.</span>`);
    }
    if ((await prompts.alert(user, "Would you like to start the countdown now?", "", ["Yes", "No"])) === "Yes" && user.adjacent(this) && user instanceof Living) {
      if (this.active) return;
      this.visibleMessage(`<span class='danger'>${this.timerSet} seconds until detonation, please clear the area.</span>`);
      this.activate();
      this.updateIcon();
      addFingerprint(this, user);
      if (this.payload && !this.payload.isType("/obj/item/bombcore/training")) {
        bomberLog(user, "has primed a", this, `for detonation (Payload: ${this.payload.name})`);
        this.payload.adminlog = `The ${this.name} that ${keyName(user)} had primed detonated!`;
      }
    }
  }
}

/** "\a [name]" */
const aAn = (name: string) => (/^[A-Z]/.test(name) ? e(name) : `${/^[aeiou]/i.test(name) ? "An" : "A"} ${e(name)}`);

// ---- bomb cores ----

export class Bombcore extends Item {
  override type = "/obj/item/bombcore";
  adminlog: string | null = null;
  rangeHeavy = 3;
  rangeMedium = 9;
  rangeLight = 17;
  rangeFlame = 17;

  /** Little boom can chain a big boom. */
  override exAct() {
    this.detonate();
  }

  override burn() {
    this.detonate();
    super.burn();
  }

  detonate() {
    if (this.adminlog) {
      messageAdmins(this.adminlog);
      log(LogCategory.Game, this.adminlog);
    }
    explosion(this, this.rangeHeavy, this.rangeMedium, this.rangeLight, null, true, false, this.rangeFlame);
    if (this.loc instanceof SyndicateBomb) this.loc.qdel();
    this.qdel();
  }

  /** the machine's defusal is mostly done from the wires code, this is here if you want the core itself to do anything */
  defuse() {}
}

/** A replica that announces it would have exploded, then rewires itself */
export class TrainingBombcore extends Bombcore {
  override type = "/obj/item/bombcore/training";
  defusals = 0;
  attempts = 0;

  reset() {
    const holder = this.loc;
    if (!(holder instanceof SyndicateBomb)) return;
    if (holder.wires) {
      holder.wires.repair();
      holder.wires.shuffleWires();
    }
    holder.delayedbig = false;
    holder.delayedlittle = false;
    holder.explodeNow = false;
    holder.updateIcon();
    SSfastprocess.processing.delete(holder);
  }

  override detonate() {
    const holder = this.loc;
    if (holder instanceof SyndicateBomb) {
      this.attempts++;
      holder.loc?.visibleMessage(`<span class='danger'>Alert: Bomb has detonated. Your score is now ${this.defusals} for ${this.attempts}. Resetting wires...</span>`);
      this.reset();
    } else this.qdel();
  }

  override defuse() {
    const holder = this.loc;
    if (!(holder instanceof SyndicateBomb)) return;
    this.attempts++;
    this.defusals++;
    holder.loc?.visibleMessage(`<span class='notice'>Alert: Bomb has been defused. Your score is now ${this.defusals} for ${this.attempts}! Resetting wires in 5 seconds...</span>`);
    // Just in case someone is trying to remove the bomb core this gives them a little window to crowbar it out
    this.addTimer(() => this.reset(), 50);
  }
}

/** because we wouldn't want them being harvested by players */
export class BadminBombcore extends Bombcore {
  override type = "/obj/item/bombcore/badmin";
  override defuse() {
    this.loc?.qdel();
    this.qdel();
  }
}

export class SummonBombcore extends BadminBombcore {
  override type = "/obj/item/bombcore/badmin/summon";
  amtSummon = 1;
  override detonate() {
    const B = this.loc;
    const summonPath = pathVar(this.type, "summonPath") ?? "/obj/item/reagent_containers/food/snacks/cookie";
    spawnAndRandomWalk(summonPath, this, this.amtSummon, 50);
    B?.qdel();
    this.qdel();
  }
}

export class ClownSummonBombcore extends SummonBombcore {
  override type = "/obj/item/bombcore/badmin/summon/clown";
  override defuse() {
    this.playSound("sound/misc/sadtrombone.ogg", 50, false);
    super.defuse();
  }
}

/** A payload that spreads the chemicals of the grenade casings it was built from */
export class ChemicalBombcore extends Bombcore {
  override type = "/obj/item/bombcore/chemical";
  beakers: Item[] = [];
  /** Read on about grenade casing properties below */
  maxBeakers = 1;
  spreadRange = 5;
  tempBoost = 50;
  timeRelease = 0;

  override detonate() {
    if (this.timeRelease > 0) {
      let totalVolume = 0;
      for (const RC of this.beakers) if (RC.isType("/obj/item/reagent_containers")) totalVolume += reagentsOf(RC)?.total ?? 0;
      // If it's empty, the detonation is complete.
      if (totalVolume < this.timeRelease) {
        if (this.loc instanceof SyndicateBomb) this.loc.qdel();
        this.qdel();
        return;
      }
      const fraction = this.timeRelease / totalVolume;
      const reactants = new Reagents(this.timeRelease, this);
      for (const RC of this.beakers) {
        const R = RC.isType("/obj/item/reagent_containers") ? reagentsOf(RC) : null;
        R?.transferTo(reactants, R.total * fraction, 1, true, true);
      }
      const T = this.getTurf();
      if (T) chemSplash(T, this.spreadRange, [reactants], this.tempBoost);
      // Detonate it again in one second, until it's out of juice.
      this.addTimer(() => this.detonate(), 10);
    }
    // If it's not a time release bomb, do normal explosion
    const reactants: Reagents[] = [];
    for (const G of this.beakers) {
      const R = G.isType("/obj/item/reagent_containers/glass") ? reagentsOf(G) : null;
      if (R) reactants.push(R);
    }
    for (const S of this.beakers) {
      if (!(S instanceof SlimeExtract) || !S.uses) continue;
      for (const G of this.beakers) {
        const R = G.isType("/obj/item/reagent_containers/glass") ? reagentsOf(G) : null;
        R?.transferTo(S.reagents, R.total);
      }
      if (S.reagents?.total) reactants.push(S.reagents);
    }
    const T = this.getTurf();
    if (!T || !chemSplash(T, this.spreadRange, reactants, this.tempBoost)) {
      // The Explosion didn't do anything. No need to log, or disappear.
      this.loc?.playSound("sound/items/screwdriver2.ogg", 50, true);
      return;
    }
    if (this.adminlog) {
      messageAdmins(this.adminlog);
      log(LogCategory.Game, this.adminlog);
    }
    this.loc?.playSound("sound/effects/bamf.ogg", 75, true, 5);
    if (this.loc instanceof SyndicateBomb) this.loc.qdel();
    this.qdel();
  }

  override attackBy(I: Item, user: Mob) {
    if (I.toolBehaviour === "crowbar" && this.beakers.length > 0) {
      I.playToolSound(this);
      for (const B of [...this.beakers]) {
        B.forceMove(this.getTurf());
        this.beakers.splice(this.beakers.indexOf(B), 1);
      }
      return true;
    }
    if (I.isType("/obj/item/reagent_containers/glass/beaker") || I.isType("/obj/item/reagent_containers/glass/bottle")) {
      if (this.beakers.length < this.maxBeakers) {
        if (!user.transferItemTo(I, this)) return true;
        this.beakers.push(I);
        user.toChat(`<span class='notice'>You load ${e(this.name)} with ${e(I.name)}.</span>`);
      } else {
        user.toChat(`<span class='warning'>${e(I.name)} won't fit! The ${e(this.name)} can only hold up to ${this.maxBeakers} containers.</span>`);
        return true;
      }
    }
    return super.attackBy(I, user);
  }

  /** CheckParts(): different grenade casings give the payload different properties */
  override checkParts(parts: Atom[]) {
    super.checkParts(parts);
    const MB = this.contents.find((c) => c.isType("/obj/item/stock_parts/matter_bin")) as (Item & { rating?: number }) | undefined;
    if (MB) {
      // max beakers = 2-5.
      this.maxBeakers += MB.rating ?? 1;
      MB.qdel();
    }
    for (const G of [...this.contents]) {
      if (!(G instanceof Item) || !G.isType("/obj/item/grenade/chem_grenade")) continue;
      if (G.isType("/obj/item/grenade/chem_grenade/large")) {
        // Adding two large grenades only allows for a maximum of 7 beakers.
        this.maxBeakers += 1;
        // Extra range, reduced density.
        this.spreadRange += 2;
        // maximum of +150K blast using only large beakers. Not enough to self ignite.
        this.tempBoost += 50;
        // And slime cores.
        for (const S of [...((G as Item & { beakers?: Item[] }).beakers ?? [])]) {
          if (!(S instanceof SlimeExtract)) continue;
          if (this.beakers.length < this.maxBeakers) {
            this.beakers.push(S);
            S.forceMove(this);
          } else S.forceMove(this.getTurf());
        }
      }
      if (G.isType("/obj/item/grenade/chem_grenade/cryo")) {
        // Reduced range, but increased density.
        this.spreadRange -= 1;
        // minimum of -150K blast.
        this.tempBoost -= 100;
      }
      // maximum of +350K blast, which is enough to self ignite. Which means a self igniting bomb can't take advantage of other grenade casing properties. Sorry?
      if (G.isType("/obj/item/grenade/chem_grenade/pyro")) this.tempBoost += 150;
      // A typical bomb, using basic beakers, will explode over 2-4 seconds. Using two will make the reaction last for less time, but it will be more dangerous overall.
      if (G.isType("/obj/item/grenade/chem_grenade/adv_release")) this.timeRelease += 50;
      for (const B of [...G.contents]) {
        if (!(B instanceof Item) || !B.isType("/obj/item/reagent_containers/glass")) continue;
        if (this.beakers.length < this.maxBeakers) {
          this.beakers.push(B);
          B.forceMove(this);
        } else B.forceMove(this.getTurf());
      }
      G.qdel();
    }
  }
}

/** The big red button: every live syndicate bomb goes off in five seconds */
export class SyndicateDetonator extends Item {
  override type = "/obj/item/syndicatedetonator";
  timer = 0;
  detonated = 0;
  existent = 0;
  override attackSelf(user: Mob) {
    if (this.timer >= world.time) return;
    for (const B of [...world.instancesOf(SyndicateBomb)]) {
      if (B.active) {
        B.detonationTimer = world.time + BUTTON_DELAY;
        this.detonated++;
      }
      this.existent++;
    }
    user.playSound("sound/machines/click.ogg", 20, true);
    user.toChat(`<span class='notice'>${this.existent} found, ${this.detonated} triggered.</span>`);
    if (this.detonated) {
      this.detonated--;
      bomberLog(user, `remotely detonated ${this.detonated ? "syndicate bombs" : "a syndicate bomb"} using a`, this);
    }
    this.detonated = 0;
    this.existent = 0;
    this.timer = world.time + BUTTON_COOLDOWN;
  }
}

/** syndicatebeacon.dm sbeacondrop: "Locked In." and the payload arrives at your feet */
export class SuspiciousBeacon extends Item {
  override type = "/obj/item/sbeacondrop";
  droptype = "/obj/machinery/power/singularity_beacon/syndicate";
  override attackSelf(user: Mob) {
    user.toChat("<span class='notice'>Locked In.</span>");
    world.spawn(this.droptype, user.getTurf());
    this.playSound("sound/effects/pop.ogg", 100, true);
    this.qdel();
  }
}

registerType("/obj/item/sbeacondrop", SuspiciousBeacon);
registerType("/obj/machinery/syndicatebomb", SyndicateBomb);
registerType("/obj/item/bombcore", Bombcore);
registerType("/obj/item/bombcore/training", TrainingBombcore);
registerType("/obj/item/bombcore/badmin", BadminBombcore);
registerType("/obj/item/bombcore/badmin/summon", SummonBombcore);
registerType("/obj/item/bombcore/badmin/summon/clown", ClownSummonBombcore);
registerType("/obj/item/bombcore/chemical", ChemicalBombcore);
registerType("/obj/item/syndicatedetonator", SyndicateDetonator);
