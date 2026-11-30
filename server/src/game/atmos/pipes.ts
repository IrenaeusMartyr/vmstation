// atmos pipes. the original built every coloured pipe type (supply/scrubbers/cyan/... x visible/hidden x layer)
// with macros, so they never made it into the typetree and the map loader skipped them. this makes them
// up on demand so pipes show up again. hidden pipes stay out of sight under intact floor tiles, like the original.
// (the pipes don't carry gas yet: vents and scrubbers still act like the loops are always running)
import { addTypeFallback, typeExists } from "../../engine/typetree";
import { registerType } from "../../engine/registry";
import { Machinery, BROKEN, NOPOWER } from "../machinery/machinery";
import type { Mob } from "../../engine/mob";
import { ONE_ATMOSPHERE } from "./gas";
import { pipelineOf } from "./pipenet";
import { PROCESS_KILL } from "../../controllers/master";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";

/** the original pipe colour helpers (code/modules/atmospherics/machinery/pipes/pipe_color_helper.dm) */
const PIPE_COLORS: Record<string, string> = {
  general: "#ffffff",
  supply: "#0000ff",
  scrubbers: "#ff0000",
  supplymain: "#130031",
  yellow: "#ffcc00",
  cyan: "#00ffff",
  green: "#1fff00",
  orange: "#ff9900",
  purple: "#8000b6",
  dark: "#454545",
  violet: "#4000ff",
  brown: "#b26438",
};

const PATTERN = /^\/obj\/machinery\/atmospherics\/pipe\/(simple|manifold4w|manifold)\/(\w+?)(?:\/(visible|hidden))?(?:\/layer([13]))?$/;

addTypeFallback((p) => {
  const m = p.match(PATTERN);
  if (!m) return null;
  const [, shape, colorName, vis, layer] = m;
  const color = PIPE_COLORS[colorName];
  if (!color) return null;
  // parent: the next path up, so /supply/hidden/layer1 -> /supply/hidden -> /supply -> /simple
  const parent = p.slice(0, p.lastIndexOf("/"));
  const pipingLayer = layer ? Number(layer) : 2;
  const state = shape === "simple" ? `pipe11-${pipingLayer}` : `${shape}-${pipingLayer}`;
  return {
    parent: typeExists(parent) ? parent : `/obj/machinery/atmospherics/pipe/${shape}`,
    // Original: level 1 = goes under the floor tiles, level 2 = the "visible" variants that sit on top
    vars: { color, pipeColor: color, pipingLayer, iconState: state, level: vis === "visible" ? 2 : 1, name: `${colorName === "general" ? "" : `${colorName} `}pipe` },
  };
});

export class Pipe extends Machinery {
  override type = "/obj/machinery/atmospherics/pipe";
  level = 1;
  pipingLayer = 2;
  override initialize() {
    super.initialize();
    this.updateHidden();
  }
  /** pipes don't need ticking */
  override process() {
    return PROCESS_KILL;
  }
  override powerChange() {}
  /** hidden pipes vanish under floor tiles and show up again on plating */
  updateHidden() {
    const t = this.getTurf() as (ReturnType<Machinery["getTurf"]> & { intact?: boolean }) | null;
    this.invisibility = this.level === 1 && t?.intact ? 101 : 0;
  }
}

// prying up a floor tile shows the pipes underneath, putting one back hides them
world.events.on("turfChanged", (fresh: Atom) => {
  for (const c of fresh.contents) if (c instanceof Pipe) c.updateHidden();
});

registerType("/obj/machinery/atmospherics/pipe", Pipe);

// ---- gas flow meters (original atmospherics/machinery/other/meter.dm) ----
/** the little dial on a pipe that shows how full it is. examine it for the exact number */
export class Meter extends Machinery {
  override type = "/obj/machinery/meter";
  targetLayer = 2;
  target: Pipe | null = null;
  lateInitialize() {
    const pipes = this.getTurf()?.contents.filter((c): c is Pipe => c instanceof Pipe && c.pipingLayer === this.targetLayer) ?? [];
    this.target = pipes.find((p) => p.level === 2) ?? pipes[0] ?? null;
  }
  air() {
    return this.target ? pipelineOf(this.target)?.air ?? null : null;
  }
  override process() {
    const air = this.air();
    if (!this.target || !air) return void (this.iconState = "meterX");
    if (this.stat & (BROKEN | NOPOWER)) return void (this.iconState = "meter0");
    const p = air.pressure();
    const A = ONE_ATMOSPHERE;
    if (p <= 0.15 * A) this.iconState = "meter0";
    else if (p <= 1.8 * A) this.iconState = `meter1_${Math.round(p / (A * 0.3) + 0.5)}`;
    else if (p <= 30 * A) this.iconState = `meter2_${Math.round(p / (A * 5) - 0.35) + 1}`;
    else if (p <= 59 * A) this.iconState = `meter3_${Math.round(p / (A * 5) - 6) + 1}`;
    else this.iconState = "meter4";
  }
  status() {
    const air = this.air();
    if (!this.target || !air) return "The sensor error light is blinking.";
    return `The pressure gauge reads ${air.pressure().toFixed(1)} kPa; ${air.temperature.toFixed(1)} K (${(air.temperature - 273.15).toFixed(1)}&deg;C).`;
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stat & (BROKEN | NOPOWER)) l.push("The display is off.");
    else l.push(this.status());
    return l;
  }
  override attackHand(user: Mob) {
    // Original: clicking reads it out loud-ish
    user.toChat(`<span class='notice'>${this.stat & (BROKEN | NOPOWER) ? "The display is off." : this.status()}</span>`);
    return true;
  }
}
registerType("/obj/machinery/meter", Meter);
