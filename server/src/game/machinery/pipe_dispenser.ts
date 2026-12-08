// Pipe dispensers, ported from game/machinery/pipe/pipe_dispenser.dm: the atmos dispenser prints fittings and
// meters from the RPD's recipe list on the chosen piping layer; the disposal dispenser prints disposal segments;
// the transit tube dispenser prints tube parts. Fittings and segments can be fed back in to get rid of them.
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Machinery } from "./machinery";
import { openUI, type UIHost } from "../ui";
import { addFingerprint } from "../forensics";
import { Living } from "../mobs/living";
import { ATMOS_PIPE_RECIPES, DISPOSAL_PIPE_RECIPES, type PipeInfo } from "../items/rpd";
import { PipeItem, PIPE_BENDABLE } from "../atmos/construction";
import { PIPING_LAYER_DEFAULT, PIPING_LAYER_MIN, PIPING_LAYER_MAX } from "../atmos/atmosmachinery";

const link = (params: Record<string, unknown>, label: string) => `<A href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</A>`;

/** pipe_info/Render(): a recipe's link, plus a "Bent" version of bendable pipes (dispensers can't pick directions) */
function render(info: PipeInfo) {
  const params = info.kind === "meter" ? { makemeter: 1, type: info.dirtype } : info.kind === "disposal" ? { dmake: info.id, type: info.dirtype } : { makepipe: info.id, type: info.dirtype };
  let dat = `<li>${link(params, e(info.name))}</li>`;
  if (info.dirtype === PIPE_BENDABLE) dat += `<li>${link({ ...params, dir: 5 }, `Bent ${e(info.name)}`)}</li>`;
  return dat;
}
function verifyRecipe(recipes: Record<string, PipeInfo[]>, path: string) {
  return Object.values(recipes).some((list) => list.some((info) => info.id === path));
}

/** /obj/machinery/pipedispenser */
export class PipeDispenser extends Machinery implements UIHost {
  override type = "/obj/machinery/pipedispenser";
  override density = true;
  wait = 0;
  pipingLayer = PIPING_LAYER_DEFAULT;
  uiKind = "browse";
  uiSize: [number, number] = [400, 600];
  /** INTERACT_MACHINE_OFFLINE: works without power */
  uiWorksUnpowered = true;
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  uiData(): unknown {
    let dat = `PIPING LAYER: ${link({ layer_down: 1 }, "--")}<b>${this.pipingLayer}</b>${link({ layer_up: 1 }, "++")}<BR>`;
    for (const [category, recipes] of Object.entries(ATMOS_PIPE_RECIPES)) {
      dat += `<b>${e(category)}:</b><ul>`;
      for (const info of recipes) dat += render(info);
      dat += "</ul>";
    }
    return { html: `<TT>${dat}</TT>` };
  }
  uiCanUse(user: Mob) {
    return this.anchored && !user.incapacitated() && user.adjacent(this) && !(user instanceof Living && user.stat);
  }
  uiAct(user: Mob, _action: string, p: Record<string, unknown>): boolean {
    addFingerprint(this, user);
    const T = this.getTurf();
    if (!T) return false;
    const now = world.time;
    if (p.makepipe && this.wait < now) {
      const pType = String(p.makepipe);
      if (!verifyRecipe(ATMOS_PIPE_RECIPES, pType)) return false;
      const dir = Number(p.dir) || 2;
      const P = world.spawn<PipeItem>("/obj/item/pipe", T, { pipeType: pType, dir });
      P.dir = dir;
      P.update();
      P.setPipingLayer(this.pipingLayer);
      addFingerprint(P, user);
      this.wait = now + 10;
    }
    if (p.makemeter && this.wait < now) {
      world.spawn("/obj/item/pipe_meter", T);
      this.wait = now + 15;
    }
    if (p.layer_up) this.pipingLayer = Math.max(PIPING_LAYER_MIN, Math.min(PIPING_LAYER_MAX, this.pipingLayer + 1));
    if (p.layer_down) this.pipingLayer = Math.max(PIPING_LAYER_MIN, Math.min(PIPING_LAYER_MAX, this.pipingLayer - 1));
    return true;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    addFingerprint(this, user);
    if (W.isType("/obj/item/pipe") || W.isType("/obj/item/pipe_meter")) {
      user.toChat(`<span class='notice'>You put ${e(W.name)} back into ${e(this.name)}.</span>`);
      W.qdel();
      return true;
    }
    return super.attackBy(W, user, params);
  }
  /** default_unfasten_wrench(): four seconds to (un)bolt it */
  override async wrenchAct(user: Mob, I: Item) {
    user.toChat(`<span class='notice'>You begin ${this.anchored ? "un" : ""}securing ${e(this.name)}...</span>`);
    I.playSound("sound/items/ratchet.ogg", 50, true);
    if (await I.useTool(this, user, 40, 50)) {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "secure" : "unsecure"} ${e(this.name)}.</span>`);
    }
    return true;
  }
}

/** pipedispenser/disposal */
export class DisposalPipeDispenser extends PipeDispenser {
  override type = "/obj/machinery/pipedispenser/disposal";
  override uiData(): unknown {
    let dat = "";
    for (const [category, recipes] of Object.entries(DISPOSAL_PIPE_RECIPES)) {
      dat += `<b>${e(category)}:</b><ul>`;
      for (const info of recipes) dat += render(info);
      dat += "</ul>";
    }
    return { html: `<TT>${dat}</TT>` };
  }
  override uiCanUse(user: Mob) {
    return user.adjacent(this) && !user.incapacitated();
  }
  override uiAct(user: Mob, _action: string, p: Record<string, unknown>): boolean {
    addFingerprint(this, user);
    const T = this.getTurf();
    if (!T || !p.dmake || this.wait >= world.time) return false;
    const pType = String(p.dmake);
    if (!verifyRecipe(DISPOSAL_PIPE_RECIPES, pType)) return false;
    const C = world.spawn<Atom & { canPlace?(): boolean; pipeType: string }>("/obj/structure/disposalconstruct", T, { pipeType: pType });
    if (C.canPlace && !C.canPlace()) {
      user.toChat("<span class='warning'>There's not enough room to build that here!</span>");
      C.qdel();
      return true;
    }
    if (p.dir) C.dir = Number(p.dir);
    addFingerprint(C, user);
    C.updateIcon();
    this.wait = world.time + 15;
    return true;
  }
  /** MouseDrop_T(): drag loose disposal parts and transit tube parts into it to get rid of them */
  mouseDropOnto(pipe: Atom, user: Mob) {
    // The original's check is inverted: only incapacitated users get to do this
    if (!user.incapacitated()) return false;
    if (!pipe.isType("/obj/structure/disposalconstruct") && !pipe.isType("/obj/structure/c_transit_tube") && !pipe.isType("/obj/structure/c_transit_tube_pod")) return false;
    const near = (a: Atom) => Math.max(Math.abs(a.x - this.x), Math.abs(a.y - this.y)) <= 1 && a.z === this.z;
    if (!near(user) || !near(pipe)) return false;
    if ((pipe as Atom & { anchored?: boolean }).anchored) return false;
    pipe.qdel();
    return true;
  }
}

const TRANSIT_TUBES: [string, string][] = [
  ["Straight Tube", "/obj/structure/c_transit_tube"],
  ["Straight Tube with Crossing", "/obj/structure/c_transit_tube/crossing"],
  ["Curved Tube", "/obj/structure/c_transit_tube/curved"],
  ["Diagonal Tube", "/obj/structure/c_transit_tube/diagonal"],
  ["Diagonal Tube with Crossing", "/obj/structure/c_transit_tube/diagonal/crossing"],
  ["Junction", "/obj/structure/c_transit_tube/junction"],
  ["Through Tube Station", "/obj/structure/c_transit_tube/station"],
  ["Terminus Tube Station", "/obj/structure/c_transit_tube/station/reverse"],
  ["Transit Tube Pod", "/obj/structure/c_transit_tube_pod"],
];

/** pipedispenser/disposal/transit_tube */
export class TransitTubeDispenser extends DisposalPipeDispenser {
  override type = "/obj/machinery/pipedispenser/disposal/transit_tube";
  override uiData(): unknown {
    let dat = "<B>Transit Tubes:</B><BR>";
    TRANSIT_TUBES.forEach(([name], i) => {
      if (i === 6) dat += "<b>Station Equipment:</b><BR>";
      dat += `${link({ tube: i }, e(name))}<BR>`;
    });
    return { html: `<TT>${dat}</TT>` };
  }
  override uiAct(user: Mob, _action: string, p: Record<string, unknown>): boolean {
    addFingerprint(this, user);
    const T = this.getTurf();
    if (!T || this.wait >= world.time || p.tube === undefined) return false;
    const entry = TRANSIT_TUBES[Number(p.tube)];
    if (!entry) return false;
    const C = world.spawn(entry[1], T);
    addFingerprint(C, user);
    this.wait = world.time + 15;
    return true;
  }
}

registerType("/obj/machinery/pipedispenser", PipeDispenser);
registerType("/obj/machinery/pipedispenser/disposal", DisposalPipeDispenser);
registerType("/obj/machinery/pipedispenser/disposal/transit_tube", TransitTubeDispenser);
