// Countdowns. Ported from game/objects/effects/countdown.dm.
//
// Ghost-visible maptext that follows the thing it was made in and shows a number read off it: bombs' seconds left,
// the cloning pod's progress, the Ark's arrival time, the supermatter's integrity, the transformer's cooldown, the
// doomsday device, anomalies and hourglasses.
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Effect } from "./effects";
import { SSfastprocess } from "../../controllers/subsystems";

/** text_size's maptext, carried to the client as plain text in the countdown's colour */
function plainText(html: string): string {
  return html.replace(/<[^>]*>/g, "");
}

/** /obj/effect/countdown */
export class Countdown extends Effect {
  override type = "/obj/effect/countdown";
  /** Text colour (the atom's colour in the original) */
  textColor = "#ff0000";
  /** Larger values clip when the displayed text is more than two digits */
  textSize = 3;
  started = false;
  displayedText: string | number | null = null;
  attachedTo: Atom | null = null;

  override initialize() {
    super.initialize();
    if (this.loc) this.attach(this.loc);
  }
  override examine(user: Mob) {
    return [...super.examine(user), `This countdown is displaying: ${this.displayedText ?? ""}.`];
  }
  /** attach() */
  attach(A: Atom) {
    this.attachedTo = A;
    this.forceMove(A.getTurf());
  }
  /** start() */
  start() {
    if (this.started) return;
    SSfastprocess.processing.add(this);
    this.started = true;
  }
  /** stop() */
  stop() {
    if (!this.started) return;
    this.maptext = null;
    SSfastprocess.processing.delete(this);
    this.started = false;
  }
  /** get_value(): the value from our atom */
  getValue(): string | number | null {
    return null;
  }
  process() {
    if (!this.attachedTo || this.attachedTo.destroyed) {
      this.qdel();
      return;
    }
    this.forceMove(this.attachedTo.getTurf());
    const newVal = this.getValue();
    if (newVal === this.displayedText) return;
    this.displayedText = newVal;
    this.maptext = this.displayedText ? `${this.textColor}@${this.textSize}|${plainText(String(this.displayedText))}` : null;
  }
  override destroy() {
    this.attachedTo = null;
    SSfastprocess.processing.delete(this);
    super.destroy();
  }
  /** ex_act(): immune to explosions */
  override exAct(_severity?: number) {}
}

/** The structural parts of the things countdowns read */
type Timed = Atom & { active?: boolean; timing?: boolean; secondsRemaining(): number };

export class SyndicateBombCountdown extends Countdown {
  override type = "/obj/effect/countdown/syndicatebomb";
  override getValue() {
    const S = this.attachedTo as Timed | null;
    if (!S?.isType("/obj/machinery/syndicatebomb")) return null;
    return S.active ? S.secondsRemaining() : null;
  }
}

export class NuclearBombCountdown extends Countdown {
  override type = "/obj/effect/countdown/nuclearbomb";
  override textColor = "#81FF14";
  override getValue() {
    const N = this.attachedTo as (Atom & { timing: boolean; getTimeLeft(): number }) | null;
    if (!N?.isType("/obj/machinery/nuclearbomb")) return null;
    return N.timing ? Math.round(N.getTimeLeft()) : null;
  }
}

export class ClonepodCountdown extends Countdown {
  override type = "/obj/effect/countdown/clonepod";
  override textColor = "#18d100";
  override textSize = 1;
  override getValue() {
    const C = this.attachedTo as (Atom & { occupant: unknown; getCompletion(): number }) | null;
    if (!C?.isType("/obj/machinery/clonepod")) return null;
    return C.occupant ? Math.floor(C.getCompletion()) : null;
  }
}

export class ClockworkGateCountdown extends Countdown {
  override type = "/obj/effect/countdown/clockworkgate";
  override textSize = 1;
  override textColor = "#BE8700";
  override getValue() {
    const G = this.attachedTo as (Atom & { objIntegrity: number; purposeFulfilled: boolean; arrivalSeconds(): number }) | null;
    if (!G?.isType("/obj/structure/destructible/clockwork/massive/celestial_gateway")) return null;
    if (!G.objIntegrity || G.purposeFulfilled) return null;
    return `<div align='center' valign='middle' style='position:relative; top:0px; left:6px'>${G.arrivalSeconds()}</div>`;
  }
}

export class SupermatterCountdown extends Countdown {
  override type = "/obj/effect/countdown/supermatter";
  override textSize = 1;
  override textColor = "#00ff80";
  override getValue() {
    const S = this.attachedTo as (Atom & { getIntegrity(): number }) | null;
    if (!S?.isType("/obj/machinery/power/supermatter_crystal")) return null;
    return `<div align='center' valign='middle' style='position:relative; top:0px; left:0px'>${Math.round(S.getIntegrity())}%</div>`;
  }
}

export class TransformerCountdown extends Countdown {
  override type = "/obj/effect/countdown/transformer";
  override textColor = "#4C5866";
  override getValue() {
    const T = this.attachedTo as (Atom & { cooldown: boolean; cooldownTimer: number }) | null;
    if (!T?.isType("/obj/machinery/transformer")) return null;
    if (!T.cooldown) return null;
    return `${Math.round(Math.max(0, (T.cooldownTimer - world.time) / 1000))}`;
  }
}

export class DoomsdayCountdown extends Countdown {
  override type = "/obj/effect/countdown/doomsday";
  override getValue() {
    const DD = this.attachedTo as Timed | null;
    if (!DD?.isType("/obj/machinery/doomsday_device")) return null;
    if (!DD.timing) return null;
    return `<div align='center' valign='middle' style='position:relative; top:0px; left:0px'>${DD.secondsRemaining()}</div>`;
  }
}

export class AnomalyCountdown extends Countdown {
  override type = "/obj/effect/countdown/anomaly";
  override getValue() {
    const A = this.attachedTo as (Atom & { deathTime: number }) | null;
    if (!A?.isType("/obj/effect/anomaly")) return null;
    return Math.round(Math.max(0, (A.deathTime - world.time) / 1000));
  }
}

export class HourglassCountdown extends Countdown {
  override type = "/obj/effect/countdown/hourglass";
  override getValue() {
    const H = this.attachedTo as (Atom & { finishTime: number | null }) | null;
    if (!H?.isType("/obj/item/hourglass")) return null;
    return Math.round(Math.max(0, ((H.finishTime ?? 0) - world.time) / 1000));
  }
}

registerType("/obj/effect/countdown", Countdown);
registerType("/obj/effect/countdown/syndicatebomb", SyndicateBombCountdown);
registerType("/obj/effect/countdown/nuclearbomb", NuclearBombCountdown);
registerType("/obj/effect/countdown/clonepod", ClonepodCountdown);
registerType("/obj/effect/countdown/clockworkgate", ClockworkGateCountdown);
registerType("/obj/effect/countdown/supermatter", SupermatterCountdown);
registerType("/obj/effect/countdown/transformer", TransformerCountdown);
registerType("/obj/effect/countdown/doomsday", DoomsdayCountdown);
registerType("/obj/effect/countdown/anomaly", AnomalyCountdown);
registerType("/obj/effect/countdown/hourglass", HourglassCountdown);
