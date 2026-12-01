// The ethereal battery helpers other modules need (lights, reagents, mood, preferences), kept free of heavy imports
// so they don't pull the organ and mob classes in early. The species itself is in mobs/ethereal.ts.
import type { Atom } from "../../engine/atom";

export const ETHEREAL_CHARGE_NONE = 0;
export const ETHEREAL_CHARGE_LOWPOWER = 20;
export const ETHEREAL_CHARGE_NORMAL = 50;
export const ETHEREAL_CHARGE_ALMOSTFULL = 75;
export const ETHEREAL_CHARGE_FULL = 100;

/** GLOB.color_list_ethereal: the colours a player can pick */
export const ETHEREAL_COLOR_LIST: Record<string, string> = {
  "F Class(Green)": "#97ee63",
  "F2 Class (Light Green)": "#00fa9a",
  "F3 Class (Dark Green)": "#37835b",
  "M Class (Red)": "#9c3030",
  "M1 Class (Purple)": "#ee82ee",
  "G Class (Yellow)": "#fbdf56",
  "O Class (Blue)": "#3399ff",
  "A Class (Cyan)": "#00ffff",
};

export interface EtherealBattery {
  crystalCharge: number;
  adjustCharge(amount: number): void;
}
/** getorganslot(ORGAN_SLOT_STOMACH), if it's an ethereal battery */
export function etherealStomach(m: Atom): EtherealBattery | null {
  for (const c of m.contents) {
    const o = c as Atom & { slot?: string; crystalCharge?: number };
    if (o.slot === "stomach" && typeof o.crystalCharge === "number" && typeof (o as unknown as EtherealBattery).adjustCharge === "function") return o as unknown as EtherealBattery;
  }
  return null;
}
/** get_charge() */
export const etherealCharge = (m: Atom) => etherealStomach(m)?.crystalCharge ?? ETHEREAL_CHARGE_NONE;
/** isethereal() */
export const isEthereal = (m: unknown): boolean => (m as { speciesId?: string } | null)?.speciesId === "ethereal";
