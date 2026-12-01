// More structures: the bar table that boots off anyone who isn't bar staff (shuttle/special.dm), the large trash
// bin that empties into a trash bag (crates/bins.dm), paper frame walls and doors (window.dm, mineral_doors.dm),
// the puddle (watercloset.dm), and the geyser that a reinforced plunger starts (lavaland/geyser.dm).
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Atom } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { Structure, Table, Window } from "./structures";
import { Crate } from "../cargo/cargo";
import { MineralDoor } from "./furniture";
import { Sink } from "../machinery/station";
import { Storage } from "../items/storage";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Reagents } from "../reagents/holder";
import { ACCESS } from "../access";
import { SSobj } from "../../controllers/subsystems";
import { rand } from "../util";

/** get_edge_target_turf() */
function edgeTarget(from: Atom, dir: number) {
  const t = from.getTurf();
  const lvl = t ? world.level(t.z) : null;
  if (!t || !lvl) return null;
  let x = t.x, y = t.y;
  if (dir & 1) y = lvl.height;
  if (dir & 2) y = 1;
  if (dir & 4) x = lvl.width;
  if (dir & 8) x = 1;
  return world.turfAt(x, y, t.z);
}

/** The bar table: no climbing on the bar, please */
export class BarTable extends Table {
  override type = "/obj/structure/table/wood/bar";
  bootDir = 1;
  isBarstaff(m: Living) {
    if (m instanceof Human && m.job === "Bartender") return true;
    const id = (m as Living & { getIdCard?(): { access?: number[] } | null }).getIdCard?.();
    return !!id?.access?.includes(ACCESS.cent_bar);
  }
  override crossed(thing: Movable, old: Atom | null) {
    if (thing instanceof Living && !this.isBarstaff(thing)) {
      thing.paralyze(40);
      const target = edgeTarget(this, this.bootDir);
      if (target) thing.throwAt(target, 5, 1, this);
      thing.toChat("<span class='notice'>No climbing on the bar please.</span>");
      return;
    }
    super.crossed(thing, old);
  }
}

/** The large trash bin: a trash bag takes everything out of it */
export class TrashBin extends Crate {
  override type = "/obj/structure/closet/crate/bin";
  override attackBy(item: Item, user: Mob) {
    if (item instanceof Storage && item.isType("/obj/item/storage/bag/trash")) {
      user.toChat("<span class='notice'>You fill the bag.</span>");
      for (const o of [...this.contents]) if (o instanceof Item && item.canInsert(o, user, true)) o.forceMove(item);
      item.updateIcon();
      this.playSound("sound/machines/click.ogg", 15, true);
      world.fx({ kind: "flick", id: this.id, state: "animate_largebins", duration: 1300 }, this);
      return true;
    }
    return super.attackBy(item, user);
  }
}

/** fire_act() on something flammable: it catches and burns down */
function ignite(o: Window | MineralDoor, heat: number) {
  o.takeDamage(Math.min(20, Math.max(0, 0.02 * heat)), "burn", "fire", false);
  if (o.destroyed || (o as { burning?: boolean }).burning) return;
  (o as { burning?: boolean }).burning = true;
  const burn = () => {
    if (o.destroyed) return;
    o.takeDamage(10, "burn", "fire", false);
    o.addTimer(burn, 10);
  };
  o.addTimer(burn, 10);
}
async function patchWithPaper(o: Window | MineralDoor, item: Item, user: Mob) {
  user.visibleMessage(`${e(user.name)} starts to patch the holes in ${e(o.name)}.`, `<span class='notice'>You start patching some of the holes in ${e(o.name)}!</span>`);
  if (!(await user.doAfter(20, o))) return;
  o.objIntegrity = Math.min(o.objIntegrity + 4, o.maxIntegrity);
  item.qdel();
  user.visibleMessage(`${e(user.name)} patches some of the holes in ${e(o.name)}.`, `<span class='notice'>You patch some of the holes in ${e(o.name)}!</span>`);
  o.updateIcon();
}

/** Paper frames: knock on them, tear holes in them on harm intent, patch them with paper, burn them */
export class PaperFrame extends Window {
  override type = "/obj/structure/window/paperframe";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.objIntegrity < this.maxIntegrity) l.push("<span class='info'>It looks a bit damaged, you may be able to fix it with some <b>paper</b>.</span>");
    return l;
  }
  override buildOverlays(): Overlay[] {
    const o = (super.buildOverlays() as Overlay[]).filter((x) => !String(x.state).startsWith("damage"));
    o.push({ icon: "icons/obj/smooth_structures/paperframes", state: this.objIntegrity < this.maxIntegrity ? "torn" : "paper", layer: 0.9 });
    return o;
  }
  override updateIconState() {
    super.updateIconState();
    this.opacity = this.objIntegrity >= this.maxIntegrity;
  }
  override attackHand(user: Mob) {
    if (user.intent !== "harm") {
      user.changeNextMove(8);
      user.visibleMessage(`${e(user.name)} knocks on ${e(this.name)}.`);
      this.playSound("sound/effects/pageturn1.ogg", 50, true);
    } else {
      this.takeDamage(4, "brute", "melee", false);
      this.playSound("sound/weapons/slashmiss.ogg", 50, true);
      if (!this.destroyed) {
        user.visibleMessage(`<span class='danger'>${e(user.name)} tears a hole in ${e(this.name)}.</span>`);
        this.updateIcon();
      }
    }
    return true;
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.heat > 0) return ignite(this, item.heat), true;
    if (user.intent === "harm") return super.attackBy(item, user);
    if (item.isType("/obj/item/paper") && this.objIntegrity < this.maxIntegrity) {
      await patchWithPaper(this, item, user);
      return true;
    }
    const r = await super.attackBy(item, user);
    this.updateIcon();
    return r;
  }
  override objDestruction() {
    const t = this.getTurf();
    this.playSound("sound/items/poster_ripped.ogg", 100, true);
    if (t) {
      world.spawn("/obj/item/stack/sheet/mineral/wood", t);
      for (let i = rand(1, 4); i > 0; i--) world.spawn("/obj/item/paper/natural", t);
    }
    this.qdel();
  }
}

export class PaperFrameDoor extends MineralDoor {
  override type = "/obj/structure/mineral_door/paperframe";
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.objIntegrity < this.maxIntegrity) l.push("<span class='info'>It looks a bit damaged, you may be able to fix it with some <b>paper</b>.</span>");
    return l;
  }
  override async attackBy(item: Item, user: Mob) {
    // BURN IT ALL DOWN JIM
    if (item.heat > 0) return ignite(this, item.heat), true;
    if (user.intent !== "harm" && item.isType("/obj/item/paper") && this.objIntegrity < this.maxIntegrity) {
      await patchWithPaper(this, item, user);
      return true;
    }
    // no welding or picking it apart: only a crowbar takes it down
    if (item.isTool("welder") || item.isTool("mining")) return true;
    return super.attackBy(item, user);
  }
}

/** The puddle: a sink with a splash */
export class Puddle extends Sink {
  override type = "/obj/structure/sink/puddle";
  private splash() {
    this.iconState = "puddle-splash";
    this.updateIcon();
    this.addTimer(() => ((this.iconState = "puddle"), this.updateIcon()), 3);
  }
  override attackHand(user: Mob) {
    this.splash();
    return super.attackHand(user);
  }
  override attackBy(item: Item, user: Mob) {
    this.splash();
    return super.attackBy(item, user);
  }
  override deconstruct() {
    this.qdel();
  }
}

/** The geyser: a reinforced plunger gets it going, and it keeps filling with oil (or worse) */
export class Geyser extends Structure {
  override type = "/obj/structure/geyser";
  eruptingState: string | null = null;
  activated = false;
  reagentId = "/datum/reagent/oil";
  /** how much it adds every two seconds */
  potency = 2;
  maxVolume = 500;
  startVolume = 50;
  reagents: Reagents | null = null;
  override initialize() {
    super.initialize();
    if (this.type === "/obj/structure/geyser/random") this.reagentId = rand(1, 3) <= 2 ? "/datum/reagent/oil" : "/datum/reagent/clf3";
  }
  startChemming() {
    this.activated = true;
    this.reagents = new Reagents(this.maxVolume, this);
    this.reagents.add(this.reagentId, this.startVolume);
    SSobj.processing.add(this);
    if (this.eruptingState) this.iconState = this.eruptingState;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    if (!this.activated || this.eruptingState) return [];
    return [{ icon: "icons/obj/lavaland/terrain", state: `${this.iconState}_soup`, color: this.reagents?.mixColor?.() ?? undefined }];
  }
  private ticks = 0;
  process() {
    // every two seconds, like SSfluids
    if (++this.ticks % 2) return;
    if (this.activated && this.reagents && this.reagents.total <= this.reagents.maxVolume) this.reagents.add(this.reagentId, this.potency);
  }
  async plungerAct(p: Item & { reinforced?: boolean; plungeMod?: number }, user: Mob) {
    if (!p.reinforced) return user.toChat(`<span class='warning'>The ${e(p.name)} isn't strong enough!</span>`), true;
    if (this.activated) return user.toChat(`<span class='warning'>The ${e(this.name)} is already active!</span>`), true;
    user.toChat(`<span class='notice'>You start vigorously plunging ${e(this.name)}!</span>`);
    if ((await user.doAfter(50 * (p.plungeMod ?? 1), this)) && !this.activated) this.startChemming();
    return true;
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
}

/** The plunger: plunger_act() on whatever it's used on */
export class Plunger extends Item {
  override type = "/obj/item/plunger";
  plungeMod = 1;
  reinforced = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/plunger/reinforced")) {
      this.reinforced = true;
      this.plungeMod = 0.8;
    }
  }
}
world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(item instanceof Plunger) || !user.adjacent(target)) return;
  const t = target as Atom & { plungerAct?(p: Item, u: Mob): Promise<boolean> | boolean };
  if (!t.plungerAct) return;
  out.handled = true;
  void t.plungerAct(item, user);
});

registerType("/obj/structure/table/wood/bar", BarTable);
registerType("/obj/structure/closet/crate/bin", TrashBin);
registerType("/obj/structure/window/paperframe", PaperFrame);
registerType("/obj/structure/mineral_door/paperframe", PaperFrameDoor);
registerType("/obj/structure/sink/puddle", Puddle);
registerType("/obj/structure/geyser", Geyser);
registerType("/obj/item/plunger", Plunger);
