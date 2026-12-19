// Machine-to-machine radio, ported from controllers/subsystem/radio.dm and game/communications.dm.
// Devices register on a frequency, optionally under a filter, and receive /datum/signal packets posted to it.
// Air alarms talk to vents and scrubbers this way, atmos consoles to pumps and injectors, and so on.
import type { Atom } from "../engine/atom";

export const FREQ_ATMOS_ALARMS = 1437;
export const FREQ_ATMOS_CONTROL = 1439;
export const FREQ_ATMOS_STORAGE = 1441;
export const FREQ_AIRLOCK_CONTROL = 1449;
export const FREQ_SIGNALER = 1457;

export const TRANSMISSION_WIRE = 0;
export const TRANSMISSION_RADIO = 1;
export const TRANSMISSION_SUBSPACE = 2;
export const TRANSMISSION_SUPERSPACE = 3;

export const RADIO_TO_AIRALARM = "to_airalarm";
export const RADIO_FROM_AIRALARM = "from_airalarm";
export const RADIO_SIGNALER = "signaler";
export const RADIO_ATMOSIA = "atmosia";
export const RADIO_AIRLOCK = "airlock";
export const RADIO_MAGNETS = "magnets";

/** Anything that can listen on a frequency: /obj/proc/receive_signal() */
export interface SignalReceiver {
  receiveSignal(signal: Signal): void;
}
type Device = Atom & Partial<SignalReceiver>;

/** /datum/signal */
export class Signal {
  source: Atom | null = null;
  frequency = 0;
  constructor(
    public data: Record<string, unknown> = {},
    public transmissionMethod = TRANSMISSION_RADIO,
  ) {}
}

/** /datum/radio_frequency */
export class RadioFrequency {
  devices = new Map<string, Set<Device>>();
  constructor(public frequency: number) {}

  /** post_signal(): with a range, only devices on the source's z-level (and within that range, if positive) hear it */
  postSignal(source: Atom | null, signal: Signal, filter: string | null = null, range: number | null = null) {
    signal.source = source;
    signal.frequency = this.frequency;
    const filters = filter ? [filter, "_default"] : [...this.devices.keys()];
    let start = null;
    if (range) {
      start = source?.getTurf() ?? null;
      if (!start) return false;
    }
    for (const f of filters) {
      for (const device of [...(this.devices.get(f) ?? [])]) {
        if (device === source || device.destroyed) continue;
        if (range && start) {
          const end = device.getTurf();
          if (!end) continue;
          if (start.z !== end.z || (range > 0 && Math.max(Math.abs(start.x - end.x), Math.abs(start.y - end.y)) > range)) continue;
        }
        device.receiveSignal?.(signal);
      }
    }
    return true;
  }
  addListener(device: Device, filter: string | null = null) {
    const f = filter || "_default";
    let line = this.devices.get(f);
    if (!line) this.devices.set(f, (line = new Set()));
    line.add(device);
  }
  removeListener(device: Device) {
    for (const [f, line] of this.devices) {
      line.delete(device);
      if (!line.size) this.devices.delete(f);
    }
  }
}

/** SSradio */
export const SSradio = {
  frequencies: new Map<number, RadioFrequency>(),
  addObject(device: Device, frequency: number, filter: string | null = null): RadioFrequency {
    const f = this.returnFrequency(frequency);
    f.addListener(device, filter);
    return f;
  },
  removeObject(device: Device, frequency: number) {
    this.frequencies.get(frequency)?.removeListener(device);
    return true;
  },
  returnFrequency(frequency: number): RadioFrequency {
    let f = this.frequencies.get(frequency);
    if (!f) this.frequencies.set(frequency, (f = new RadioFrequency(frequency)));
    return f;
  },
};
