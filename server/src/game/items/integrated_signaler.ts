// The PDA radio module (PDA/radio.dm): a remote signaller built into a PDA cartridge or a pAI. It only sends,
// posting its code on its frequency
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { world } from "../../engine/world";
import { registerType } from "../../engine/registry";
import { logSignaler } from "../../admin/secrets_logs";
import { SSradio, Signal, RADIO_SIGNALER, FREQ_SIGNALER, type RadioFrequency } from "../radio_frequency";
import { DEFAULT_SIGNALER_CODE } from "./assembly";

/** MIN_FREE_FREQ / MAX_FREE_FREQ: the band free for anyone's use */
export const MIN_FREE_FREQ = 1201;
export const MAX_FREE_FREQ = 1599;
/** MIN_FREQ / MAX_FREQ: the station's radio band */
const MIN_FREQ = 1441;
const MAX_FREQ = 1489;

/** sanitize_frequency(): clamped into the radio band (or the free band), and odd */
export function sanitizeFrequency(frequency: number, free = false): number {
  let f = free ? Math.max(MIN_FREE_FREQ, Math.min(MAX_FREE_FREQ, frequency)) : Math.max(MIN_FREQ, Math.min(MAX_FREQ, frequency));
  f = Math.round(f);
  if (!(f % 2)) f += 1;
  return f;
}

/** format_frequency(): 1457 reads as 145.7 */
export function formatFrequency(frequency: number): string {
  return `${Math.floor(frequency / 10)}.${frequency % 10}`;
}

export class IntegratedSignaler extends Item {
  override type = "/obj/item/integrated_signaler";
  frequency = FREQ_SIGNALER;
  code = DEFAULT_SIGNALER_CODE;
  /** world.time of the last signal; signals are at least half a second apart */
  lastTransmission = 0;
  private radioConnection: RadioFrequency | null = null;

  override initialize() {
    super.initialize();
    if (this.frequency < MIN_FREE_FREQ || this.frequency > MAX_FREE_FREQ) this.frequency = sanitizeFrequency(this.frequency);
    this.setFrequency(this.frequency);
  }

  override destroy() {
    this.radioConnection = null;
    super.destroy();
  }

  setFrequency(newFrequency: number) {
    this.frequency = newFrequency;
    this.radioConnection = SSradio.returnFrequency(this.frequency);
  }

  /** send_activation() */
  sendActivation(user: Mob) {
    if (this.lastTransmission && world.time < this.lastTransmission + 500) return;
    this.lastTransmission = world.time;
    const T = this.getTurf();
    logSignaler(`${user.userkey ?? user.name} used ${this.name} @ location ${T ? `(${T.x},${T.y},${T.z})` : "(nullspace)"} : ${formatFrequency(this.frequency)}/${this.code}`);
    this.radioConnection?.postSignal(this, new Signal({ code: this.code }), RADIO_SIGNALER);
  }
}

registerType("/obj/item/integrated_signaler", IntegratedSignaler);
