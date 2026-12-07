// The RCD. point, click, wall. Ported from objects/items/RCD.dm + all the little rcd_vals/rcd_act procs that
// were spread across turfs, doors, windows, grilles, girders and lattices (collected into one table here)
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Stack } from "./items";
import { doSparks } from "../effects/effects";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob } from "../util";

export enum RcdMode {
  FloorWall = "Floors & Walls",
  Airlock = "Airlock",
  Deconstruct = "Deconstruct",
  WindowGrille = "Grilles & Windows",
  Machine = "Machine Frames",
  Computer = "Computer Frames",
}
const RCD_UPGRADE_FRAMES = 1;

interface RcdJob {
  delay: number; // Deciseconds
  cost: number;
  act: () => string | false; // Does the thing, returns the "You build a wall." line
}

/** Original airlock types the RCD can lay down */
export const AIRLOCKS: [string, string][] = [
  ["Standard", "/obj/machinery/door/airlock"], ["Public", "/obj/machinery/door/airlock/public"], ["Engineering", "/obj/machinery/door/airlock/engineering"],
  ["Atmospherics", "/obj/machinery/door/airlock/atmos"], ["Security", "/obj/machinery/door/airlock/security"], ["Command", "/obj/machinery/door/airlock/command"],
  ["Medical", "/obj/machinery/door/airlock/medical"], ["Research", "/obj/machinery/door/airlock/research"], ["Mining", "/obj/machinery/door/airlock/mining"],
  ["Maintenance", "/obj/machinery/door/airlock/maintenance"], ["External", "/obj/machinery/door/airlock/external"], ["Glass", "/obj/machinery/door/airlock/glass"],
];

export class Rcd extends Item {
  override type = "/obj/item/construction/rcd";
  /** detonate_pulse(): the malf AI's Destroy RCDs; five seconds to get rid of it */
  detonatePulse() {
    this.audibleMessage("<span class='danger'><b>The RCD begins to vibrate and buzz loudly!</b></span>");
    setTimeout(() => {
      if (this.destroyed) return;
      void import("../explosion").then(({ explosion }) => {
        explosion(this.getTurf(), 0, 0, 3, 1, true, false, 1);
        this.qdel();
      });
    }, 5000);
  }
  matter = 0;
  maxMatter = 160;
  mode: RcdMode = RcdMode.FloorWall;
  ranged = false;
  canRturf = false;
  upgrade = 0;
  airlockType = "/obj/machinery/door/airlock";
  windowType = "/obj/structure/window/fulltile";
  delayMod = 1;
  noAmmoMessage = "<span class='warning'>The 'Low Ammo' light on the device blinks yellow.</span>";
  private busy = false;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It currently holds ${this.matter}/${this.maxMatter} matter-units. It's set to ${this.mode}.`);
    return l;
  }
  override buildOverlays(): Overlay[] {
    const ratio = Math.ceil((this.matter / Math.max(1, this.maxMatter)) * 10);
    return Number.isFinite(ratio) ? [{ icon: this.icon, state: `${this.iconState}_charge${Math.min(10, ratio)}` }] : [];
  }
  useResource(n: number, user: Mob | null) {
    if (this.matter < n) {
      user?.toChat(this.noAmmoMessage);
      return false;
    }
    this.matter -= n;
    this.updateIcon();
    return true;
  }

  override attackBy(item: Item, user: Mob) {
    if (user.isType("/mob/living/silicon")) return super.attackBy(item, user);
    if (item.isType("/obj/item/rcd_ammo")) {
      const a = item as Item & { ammoamt?: number };
      const amt = Number(a.ammoamt ?? 40);
      const load = Math.min(amt, this.maxMatter - this.matter);
      if (load <= 0) return user.toChat(`<span class='warning'>${escapeHtml(this.name)} can't hold any more matter-units!</span>`), true;
      a.ammoamt = amt - load;
      if (a.ammoamt <= 0) item.qdel();
      this.matter += load;
      this.playSound("sound/machines/click.ogg", 50, true);
      this.loaded(user);
      return true;
    }
    if (item instanceof Stack) {
      const per = item.isType("/obj/item/stack/sheet/plasteel") ? 12 : item.isType("/obj/item/stack/sheet/plasmarglass") ? 8 : item.isType("/obj/item/stack/sheet/rglass") ? 6
        : item.isType("/obj/item/stack/sheet/metal") || item.isType("/obj/item/stack/sheet/glass") ? 4 : item.isType("/obj/item/stack/rods") ? 2 : item.isType("/obj/item/stack/tile/plasteel") ? 1 : 0;
      if (per) {
        const max = Math.floor((this.maxMatter - this.matter) / per);
        if (max <= 0) return user.toChat(`<span class='warning'>You can't insert any more ${escapeHtml(item.name)} sheets into ${escapeHtml(this.name)}!</span>`), true;
        const n = Math.min(item.amount, max);
        item.use(n);
        this.matter += per * n;
        this.playSound("sound/machines/click.ogg", 50, true);
        user.toChat(`<span class='notice'>You insert ${n} ${escapeHtml(item.name)} sheets into ${escapeHtml(this.name)}. </span>`);
        this.loaded(user);
        return true;
      }
    }
    if (item.isType("/obj/item/rcd_upgrade")) {
      const up = Number((item as Item & { upgrade?: number }).upgrade ?? RCD_UPGRADE_FRAMES) || RCD_UPGRADE_FRAMES;
      if (!(this.upgrade & up)) {
        this.upgrade |= up;
        this.playSound("sound/machines/click.ogg", 50, true);
        item.qdel();
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  loaded(user: Mob) {
    user.toChat(`<span class='notice'>${escapeHtml(this.name)} now holds ${this.matter}/${this.maxMatter} matter-units.</span>`);
    this.updateIcon();
  }

  override attackSelf(user: Mob) {
    this.playSound("sound/effects/pop.ogg", 50, false);
    if (prob(20)) doSparks(3, this);
    const opts: { id: string; name: string }[] = [RcdMode.Airlock, RcdMode.Deconstruct, RcdMode.WindowGrille, RcdMode.FloorWall].map((m) => ({ id: m, name: m }));
    if (this.upgrade & RCD_UPGRADE_FRAMES) opts.push({ id: RcdMode.Machine, name: RcdMode.Machine }, { id: RcdMode.Computer, name: RcdMode.Computer });
    if (this.mode === RcdMode.Airlock) opts.push(...AIRLOCKS.map(([n, p]) => ({ id: `airlock:${p}`, name: `Airlock type: ${n}${p === this.airlockType ? " (current)" : ""}` })));
    if (this.mode === RcdMode.WindowGrille) opts.push({ id: "window", name: `Change Window Type (${this.windowType.includes("reinforced") ? "reinforced" : "glass"})` });
    user.client?.openWindow({ id: `picker:rcd${this.id}`, kind: "picker", title: "RCD", width: 300, height: 360, data: { ui: "rcd", action: "mode", arg: "mode", extra: { r: this.id }, options: opts } });
  }
  choose(user: Mob, choice: string) {
    if (choice.startsWith("airlock:")) {
      const p = choice.slice(8);
      if (AIRLOCKS.some(([, a]) => a === p)) this.airlockType = p;
      user.toChat(`<span class='notice'>You change the airlock type.</span>`);
      return;
    }
    if (choice === "window") {
      this.windowType = this.windowType.includes("reinforced") ? "/obj/structure/window/fulltile" : "/obj/structure/window/reinforced/fulltile";
      user.toChat(`<span class='notice'>You change ${escapeHtml(this.name)}'s window mode to ${this.windowType.includes("reinforced") ? "reinforced glass" : "glass"}.</span>`);
      return;
    }
    if (!(Object.values(RcdMode) as string[]).includes(choice)) return;
    if ((choice === RcdMode.Machine || choice === RcdMode.Computer) && !(this.upgrade & RCD_UPGRADE_FRAMES)) return;
    this.mode = choice as RcdMode;
    this.playSound("sound/effects/pop.ogg", 50, false);
    user.toChat(`<span class='notice'>You change RCD's mode to '${choice}'.</span>`);
  }

  override async afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity && !(this.ranged && world.inView(user, target, 7))) return;
    const job = rcdJob(this, target);
    if (!job || this.busy) return;
    this.busy = true;
    try {
      if (this.matter < job.cost) return void user.toChat(this.noAmmoMessage);
      if (job.delay > 0 && !(await user.doAfter(job.delay * this.delayMod, target))) return;
      if (this.matter < job.cost) return void user.toChat(this.noAmmoMessage);
      const msg = job.act();
      if (!msg) return;
      this.useResource(job.cost, user);
      user.toChat(`<span class='notice'>${msg}</span>`);
      this.playSound("sound/items/deconstruct.ogg", 50, true);
      const t = target.getTurf();
      log(LogCategory.Game, `${user.ckey} used an RCD (${this.mode}) at ${t?.x},${t?.y},${t?.z}`);
    } finally {
      this.busy = false;
    }
  }
}

/** What the rcd would do to this thing in its current mode, and what it costs. The original rcd_vals + rcd_act */
export function rcdJob(rcd: Rcd, target: Atom): RcdJob | null {
  const mode = rcd.mode;
  const t = target.isTurf() ? (target as Turf) : target.getTurf();
  if (!t) return null;
  const has = (p: string) => t.contents.some((c) => c.isType(p));
  const spawnOn = (p: string) => (typeExists(p) ? world.spawn(p, t) : null);

  // ---- objects ----
  if (target.isType("/obj/machinery/door/airlock")) {
    if (mode !== RcdMode.Deconstruct) return null;
    if (Number((target as Atom & { securityLevel?: number }).securityLevel ?? 0) !== 0) return null;
    return { delay: 50, cost: 32, act: () => (target.qdel(), "You deconstruct the airlock.") };
  }
  if (target.isType("/obj/structure/window")) {
    if (mode !== RcdMode.Deconstruct) return null;
    return { delay: 20, cost: 5, act: () => (target.qdel(), "You deconstruct the window.") };
  }
  if (target.isType("/obj/structure/grille")) {
    if (mode === RcdMode.Deconstruct) return { delay: 20, cost: 5, act: () => (target.qdel(), "You deconstruct the grille.") };
    if (mode === RcdMode.WindowGrille) {
      const r = rcd.windowType.includes("reinforced");
      return { delay: r ? 40 : 20, cost: r ? 12 : 8, act: () => {
        if (has("/obj/structure/window")) return false;
        const w = spawnOn(rcd.windowType) as (Atom & { anchored?: boolean }) | null;
        if (w) w.anchored = true;
        return "You construct the window.";
      } };
    }
    return null;
  }
  if (target.isType("/obj/structure/girder")) {
    if (mode === RcdMode.FloorWall) return { delay: 20, cost: 8, act: () => (target.qdel(), t.placeOnTop("/turf/closed/wall"), "You finish a wall.") };
    if (mode === RcdMode.Deconstruct) return { delay: 20, cost: 13, act: () => (target.qdel(), "You deconstruct the girder.") };
    return null;
  }
  if (target.isType("/obj/structure/lattice")) {
    if (mode !== RcdMode.FloorWall) return null;
    return { delay: 0, cost: 2, act: () => {
      if (!t.isType("/turf/open/space")) return false;
      target.qdel();
      t.placeOnTop("/turf/open/floor/plating");
      return "You build a floor.";
    } };
  }
  if (!target.isTurf()) {
    // Clicked some random thing on a tile: work on the tile under it instead, like the original did
    return target.loc === t ? rcdJob(rcd, t) : null;
  }

  // ---- turfs ----
  if (t.isType("/turf/open/space")) {
    if (mode !== RcdMode.FloorWall) return null;
    const lat = has("/obj/structure/lattice");
    return { delay: 0, cost: lat ? 1 : 3, act: () => (t.placeOnTop("/turf/open/floor/plating"), "You build a floor.") };
  }
  if (t.isType("/turf/closed/wall")) {
    if (mode !== RcdMode.Deconstruct) return null;
    if (t.isType("/turf/closed/wall/r_wall")) {
      if (!rcd.canRturf) return null;
      return { delay: 80, cost: 32, act: () => (t.scrapeAway(), "You deconstruct the wall.") };
    }
    return { delay: 40, cost: 26, act: () => (t.scrapeAway(), "You deconstruct the wall.") };
  }
  if (t.isType("/turf/open/floor")) {
    switch (mode) {
      case RcdMode.FloorWall:
        return { delay: 20, cost: 16, act: () => (t.isBlocked() ? false : (t.placeOnTop("/turf/closed/wall"), "You build a wall.")) };
      case RcdMode.Airlock: {
        const glass = rcd.airlockType.includes("glass");
        return { delay: 50, cost: glass ? 20 : 16, act: () => {
          if (has("/obj/machinery/door/airlock")) return false;
          const a = spawnOn(rcd.airlockType) as (Atom & { autoclose?: boolean; reqAccess?: unknown }) | null;
          if (!a) return false;
          a.autoclose = true;
          return "You build an airlock.";
        } };
      }
      case RcdMode.Deconstruct:
        return { delay: 50, cost: 33, act: () => {
          const before = t.type;
          const after = t.scrapeAway();
          return after.type === before ? false : `You deconstruct ${escapeHtml(t.name)}.`;
        } };
      case RcdMode.WindowGrille:
        return { delay: 10, cost: 4, act: () => {
          if (has("/obj/structure/grille")) return false;
          const g = spawnOn("/obj/structure/grille") as (Atom & { anchored?: boolean }) | null;
          if (g) g.anchored = true;
          return "You construct the grille.";
        } };
      case RcdMode.Machine:
        return { delay: 20, cost: 25, act: () => (has("/obj/structure/frame/machine") ? false : (spawnOn("/obj/structure/frame/machine"), "You build a machine frame.")) };
      case RcdMode.Computer:
        return { delay: 20, cost: 25, act: () => (has("/obj/structure/frame/computer") ? false : (spawnOn("/obj/structure/frame/computer"), "You build a computer frame.")) };
    }
  }
  return null;
}

registerUI("rcd", (p, _a, params) => {
  const r = world.get(Number(params.r));
  if (r instanceof Rcd && p.mob && r.loc === p.mob) r.choose(p.mob, String(params.mode));
});

registerType("/obj/item/construction/rcd", Rcd);
