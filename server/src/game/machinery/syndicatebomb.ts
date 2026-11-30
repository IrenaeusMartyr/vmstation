// The syndicate bomb. Ported from game/machinery/syndicatebomb.dm and datums/wires/syndicatebomb.dm: wrench it
// down, set a timer (90 seconds minimum), and run. Defusing means opening the panel and working out which of
// five randomised wires does what: cut the boom wire and it goes off at once, pulse the delay wire for thirty
// more seconds, pulse proceed and it gets angrier. Cut every wire and the payload can be pried out
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "./machinery";
import { SSfastprocess } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { openUI, updateUIs, type UIHost } from "../ui";
import { explosion } from "../explosion";
import { messageAdmins } from "../announce";
import { Observer } from "../mobs/observer";
import { shuffle } from "../util";
import { log, LogCategory } from "../../log";

const e = escapeHtml;
const WIRES = ["boom", "unbolt", "activate", "delay", "proceed"] as const;
type Wire = (typeof WIRES)[number];
const COLORS = ["red", "blue", "green", "yellow", "orange", "brown", "gold", "gray", "cyan", "navy", "purple", "pink"];

export class Bombcore extends Item {
  override type = "/obj/item/bombcore";
  rangeHeavy = 3;
  rangeMedium = 9;
  rangeLight = 17;
  rangeFlame = 17;
  adminlog: string | null = null;
  /** A little boom chains a big boom */
  override exAct() {
    this.detonate();
  }
  detonate() {
    if (this.adminlog) {
      messageAdmins(this.adminlog);
      log(LogCategory.Game, this.adminlog);
    }
    const holder = this.loc;
    // Training bombs only make a noise
    if (this.isType("/obj/item/bombcore/training")) {
      this.visibleMessage("<span class='notice'>The training bomb lets out a sad little buzz. You failed!</span>");
      this.playSound("sound/machines/buzz-sigh.ogg", 30, true);
      return;
    }
    explosion(this.getTurf() ?? this, this.rangeHeavy, this.rangeMedium, this.rangeLight, this.rangeFlame);
    if (holder instanceof SyndicateBomb) holder.qdel();
    this.qdel();
  }
  defuse() {
    if (this.isType("/obj/item/bombcore/training")) this.visibleMessage("<span class='notice'>The training bomb chirps happily. Defused!</span>");
  }
}

export class SyndicateBomb extends Machinery implements UIHost {
  override type = "/obj/machinery/syndicatebomb";
  minimumTimer = 90;
  timerSet = 90;
  maximumTimer = 60000;
  canUnanchor = true;
  openPanel = false;
  active = false;
  payload: Bombcore | null = null;
  delayedBig = false;
  delayedLittle = false;
  nextBeep = 0;
  detonationTimer = 0;
  explodeNow = false;
  /** This bomb's wire order, shuffled per bomb (randomize = TRUE) */
  wireOrder: Wire[] = shuffle([...WIRES]);
  colors: string[] = shuffle([...COLORS]).slice(0, WIRES.length);
  cut = new Set<Wire>();
  uiSize: [number, number] = [380, 320];
  get uiKind() {
    return this.openPanel ? "airlock_wires" : "browse";
  }
  override initialize() {
    super.initialize();
    const payload = this.isType("/obj/machinery/syndicatebomb/empty") ? null : this.isType("/obj/machinery/syndicatebomb/training") ? "/obj/item/bombcore/training" : "/obj/item/bombcore";
    if (payload) this.payload = world.spawn<Bombcore>(payload, this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = `syndicate-bomb${this.active ? "-active" : "-inactive"}${this.openPanel ? "-wires" : ""}`;
  }
  secondsRemaining() {
    return this.active ? Math.max(0, Math.round((this.detonationTimer - world.time) / 10)) : this.timerSet;
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`A digital display on it reads "${this.secondsRemaining()}".`);
    return out;
  }
  tryDetonate(ignoreActive = false) {
    const ok = !!this.payload && this.payload.loc === this && (this.active || ignoreActive);
    if (ok) this.payload!.detonate();
    return ok;
  }
  activate() {
    this.active = true;
    SSfastprocess.processing.add(this);
    this.nextBeep = world.time + 10;
    this.detonationTimer = world.time + this.timerSet * 10;
    this.playSound("sound/machines/click.ogg", 30, true);
    for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>A ${e(this.name)} has been activated at ${e(this.getTurf()?.area.name ?? "somewhere")}!</span>`);
    this.updateIcon();
  }
  override process() {
    if (!this.active) {
      this.payload?.defuse();
      return PROCESS_KILL;
    }
    if (this.nextBeep <= world.time) {
      const s = this.secondsRemaining();
      this.playSound("sound/items/timer.ogg", s <= 5 ? 50 : s <= 10 ? 40 : s <= 15 ? 30 : s <= 20 ? 20 : s <= 25 ? 10 : 5, false);
      this.nextBeep = world.time + 10;
    }
    if (this.detonationTimer <= world.time || this.explodeNow) {
      this.active = false;
      this.timerSet = 90;
      this.updateIcon();
      this.tryDetonate(true);
      return PROCESS_KILL;
    }
    updateUIs(this);
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.canUnanchor) {
      if (!this.anchored) {
        const t = this.loc;
        if (!t?.isTurf() || t.isType("/turf/open/space")) return user.toChat("<span class='notice'>The bomb must be placed on solid ground to attach it.</span>"), true;
        user.toChat("<span class='notice'>You firmly wrench the bomb to the floor.</span>");
        this.anchored = true;
        if (this.active) user.toChat("<span class='notice'>The bolts lock in place.</span>");
      } else if (!this.active) {
        user.toChat("<span class='notice'>You wrench the bomb from the floor.</span>");
        this.anchored = false;
      } else user.toChat("<span class='warning'>The bolts are locked down!</span>");
      item.playSound("sound/items/ratchet.ogg", 50, true);
      return true;
    }
    if (item.isTool("screwdriver")) {
      this.openPanel = !this.openPanel;
      this.updateIcon();
      user.toChat(`<span class='notice'>You ${this.openPanel ? "open" : "close"} the wire panel.</span>`);
      return true;
    }
    if ((item.isTool("wirecutter") || item.isTool("multitool")) && this.openPanel) {
      openUI(user, this);
      return true;
    }
    if (item.isTool("crowbar")) {
      if (this.openPanel && this.cut.size === WIRES.length) {
        if (this.payload) {
          user.toChat(`<span class='notice'>You carefully pry out ${e(this.payload.name)}.</span>`);
          this.payload.forceMove(this.getTurf());
          this.payload = null;
        } else user.toChat("<span class='warning'>There isn't anything in here to remove!</span>");
      } else if (this.openPanel) user.toChat("<span class='warning'>The wires connecting the shell to the explosives are holding it down!</span>");
      else user.toChat("<span class='warning'>The cover is screwed on, it won't pry off!</span>");
      return true;
    }
    if (item instanceof Bombcore) {
      if (this.payload) return user.toChat(`<span class='warning'>${e(this.payload.name)} is already loaded into ${e(this.name)}! You'll have to remove it first.</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      this.payload = item;
      user.toChat(`<span class='notice'>You place ${e(item.name)} into ${e(this.name)}.</span>`);
      return true;
    }
    if (item.isTool("welder") && !this.payload && this.cut.size === WIRES.length && this.openPanel) {
      user.toChat(`<span class='notice'>You start to cut ${e(this.name)} apart...</span>`);
      void item.useTool(this, user, 20, 50).then((ok: boolean) => {
        if (!ok || this.destroyed) return;
        user.toChat(`<span class='notice'>You cut ${e(this.name)} apart.</span>`);
        const sheets = world.spawn<Item & { amount?: number }>("/obj/item/stack/sheet/plasteel", this.getTurf());
        sheets.amount = 5;
        this.qdel();
      });
      return true;
    }
    if (this.active && item.force > 0) user.toChat("<span class='warning'>That seems like a really bad idea...</span>");
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.openPanel) {
      openUI(user, this);
      return true;
    }
    if (this.active) {
      if (this.anchored) user.toChat("<span class='warning'>The bomb is bolted to the floor!</span>");
      return true;
    }
    openUI(user, this);
    return true;
  }
  override exAct() {
    if (!this.tryDetonate()) super.exAct?.(1);
  }
  uiTitle() {
    return this.name;
  }
  uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  uiData() {
    if (this.openPanel) {
      return {
        wires: this.wireOrder.map((w, i) => ({ color: this.colors[i], cut: this.cut.has(w), signaler: false })),
        status: [`The timer reads ${this.secondsRemaining()} seconds.`, this.active ? "The bomb is ticking." : "The bomb is silent."],
      };
    }
    const link = (label: string, act: string, extra = "") => `<a href='#' data-act='${act}' data-p='{}'${extra}>${label}</a>`;
    return { html: `<b>${e(this.name)}</b><br>Timer: ${this.timerSet} seconds ${link("[Set]", "settimer", " data-prompt='Please set the timer.'")}<br><br>${link("[Start the countdown]", "start", " data-confirm='Would you like to start the countdown now?'")}` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (!this.openPanel) {
      if (this.active) return false;
      if (action === "settimer") {
        const n = Math.round(Number(params.value));
        if (!Number.isFinite(n)) return false;
        this.timerSet = Math.max(this.minimumTimer, Math.min(this.maximumTimer, n));
        this.visibleMessage(`<span class='notice'>Timer set for ${this.timerSet} seconds.</span>`);
        return true;
      }
      if (action === "start") {
        this.visibleMessage(`<span class='danger'>${this.timerSet} seconds until detonation, please clear the area.</span>`);
        this.activate();
        if (this.payload && !this.payload.isType("/obj/item/bombcore/training")) {
          log(LogCategory.Attack, `${user.ckey}/${user.name} primed a ${this.name} (${this.payload.name}) for detonation at ${this.x},${this.y},${this.z}`);
          this.payload.adminlog = `The ${this.name} that ${user.ckey} had primed detonated!`;
        }
        return true;
      }
      return false;
    }
    const idx = this.colors.indexOf(String(params.color));
    if (idx < 0) return false;
    const wire = this.wireOrder[idx];
    const held = user.getActiveHeld();
    if (action === "cut") {
      if (!held?.isTool("wirecutter")) return user.toChat("<span class='warning'>You need wirecutters!</span>"), false;
      held.playSound("sound/items/wirecutter.ogg", 20, true);
      if (this.cut.has(wire)) {
        this.cut.delete(wire);
        this.onCut(wire, true);
      } else {
        this.cut.add(wire);
        this.onCut(wire, false);
      }
      return true;
    }
    if (action === "pulse") {
      if (!held?.isTool("multitool")) return user.toChat("<span class='warning'>You need a multitool!</span>"), false;
      this.onPulse(wire);
      return true;
    }
    return false;
  }
  tellAdmins() {
    if (this.isType("/obj/machinery/syndicatebomb/training")) return;
    messageAdmins(`A ${this.name} was detonated via boom wire at ${this.x},${this.y},${this.z}.`);
  }
  onPulse(w: Wire) {
    switch (w) {
      case "boom":
        if (this.active) {
          this.visibleMessage("<span class='danger'>An alarm sounds! It's go-</span>");
          this.explodeNow = true;
          this.tellAdmins();
        } else this.visibleMessage("<span class='notice'>Nothing happens.</span>");
        break;
      case "unbolt":
        this.visibleMessage("<span class='notice'>The bolts spin in place for a moment.</span>");
        break;
      case "delay":
        if (this.delayedBig) this.visibleMessage("<span class='notice'>Nothing happens.</span>");
        else {
          this.visibleMessage("<span class='notice'>The bomb chirps.</span>");
          this.playSound("sound/machines/chime.ogg", 30, true);
          this.detonationTimer += 300;
          if (this.active) this.delayedBig = true;
        }
        break;
      case "proceed": {
        this.visibleMessage("<span class='danger'>The bomb buzzes ominously!</span>");
        this.playSound("sound/machines/buzz-sigh.ogg", 30, true);
        const s = this.secondsRemaining();
        if (s >= 61) this.detonationTimer = world.time + 600; // long fuses suddenly get more dangerous
        else if (s >= 21) this.detonationTimer -= 100;
        else if (s >= 11) this.detonationTimer = world.time + 100;
        break;
      }
      case "activate":
        if (!this.active) {
          this.visibleMessage("<span class='danger'>You hear the bomb start ticking!</span>");
          this.activate();
        } else if (this.delayedLittle) this.visibleMessage("<span class='notice'>Nothing happens.</span>");
        else {
          this.visibleMessage("<span class='notice'>The bomb seems to hesitate for a moment.</span>");
          this.detonationTimer += 100;
          this.delayedLittle = true;
        }
        break;
    }
  }
  onCut(w: Wire, mend: boolean) {
    switch (w) {
      case "boom":
        if (!mend && this.active) {
          this.visibleMessage("<span class='danger'>An alarm sounds! It's go-</span>");
          this.explodeNow = true;
          this.tellAdmins();
        }
        break;
      case "unbolt":
        if (!mend && this.anchored) {
          this.visibleMessage("<span class='notice'>The bolts lift out of the ground!</span>");
          this.playSound("sound/effects/stealthoff.ogg", 30, true);
          this.anchored = false;
        }
        break;
      case "proceed":
        if (!mend && this.active) {
          this.visibleMessage("<span class='danger'>An alarm sounds! It's go-</span>");
          this.explodeNow = true;
          this.tellAdmins();
        }
        break;
      case "activate":
        // Cutting it defuses the bomb, if it's active
        if (!mend && this.active) {
          this.visibleMessage("<span class='notice'>The timer stops! The bomb has been defused!</span>");
          this.active = false;
          this.delayedLittle = false;
          this.delayedBig = false;
          this.updateIcon();
        }
        break;
      case "delay":
        break;
    }
  }
}

/** The syndicate detonator: sets off every active bomb */
export class SyndicateDetonator extends Item {
  override type = "/obj/item/syndicatedetonator";
  timer = 0;
  override attackSelf(user: Mob) {
    if (world.time < this.timer) return;
    this.timer = world.time + 200;
    this.playSound("sound/machines/click.ogg", 20, true);
    user.toChat("<span class='notice'>You press the button on the detonator.</span>");
    for (const a of [...world.atoms.values()]) {
      if (a instanceof SyndicateBomb && a.active && a.payload) {
        a.explodeNow = true;
        log(LogCategory.Attack, `${user.ckey} remotely detonated a ${a.name} at ${a.x},${a.y},${a.z}`);
      }
    }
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
registerType("/obj/item/syndicatedetonator", SyndicateDetonator);
