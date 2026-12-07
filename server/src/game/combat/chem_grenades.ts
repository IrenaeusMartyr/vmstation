// Chemical grenades (grenades/chem_grenade.dm, reagents/chem_splash.dm). Build one from a casing: wire it with cable,
// put in up to two beakers (or bottles), screwdriver to lock it. Screwdriver again switches the fuse between 3 and 5
// seconds; wirecutters unlock it, a wrench takes the beakers (then the wiring) back out. An assembly (timer, signaler,
// proximity sensor) can be wired in to set it off remotely. When it goes off the beakers mix, get heated, react, and
// whatever's left splashes out over everything in reach, less the further away it is.
// Large casings take bigger containers and slime extracts, cryo and pyro casings cool or heat the mix, and advanced
// release casings go off again and again, a little at a time. The premade ones come with their beakers from the
// original's Initialize() (server/data/chem_grenades.json)
import path from "node:path";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Grenade } from "./weapons";
import { Reagents } from "../reagents/holder";
import { ReagentMethod } from "../reagents/reagent";
import { ReagentContainer } from "../reagents/containers";
import { cloud } from "../reagents/special";
import { atmosCanPass } from "../atmos/air";
import { Human } from "../mobs/human";
import { Assembly, type PulseTarget } from "../items/assembly";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

const reagentName = (p: string) => String(resolvedVars(p).name ?? p.split("/").pop());

const e = escapeHtml;
export const GRENADE_EMPTY = 1;
export const GRENADE_WIRED = 2;
export const GRENADE_READY = 3;

type Premade = { beaker: string; reagents: Record<string, number> }[];
let premades: Record<string, Premade> | null = null;
function premadeFor(type: string): Premade | null {
  premades ??= (() => {
    try {
      return readJson(path.join(DATA, "chem_grenades.json")) as Record<string, Premade>;
    } catch {
      return {};
    }
  })();
  // Subtypes without their own Initialize() inherit their parent's beakers (the moustache grenade is teargas)
  for (let t: string = type; t.startsWith("/obj/item/grenade/chem_grenade"); t = t.slice(0, t.lastIndexOf("/"))) if (premades[t]) return premades[t];
  return null;
}

/** chem_splash(): mix, heat, react, and splash what's left over the area */
export function chemSplash(epicenter: Turf, range: number, reactants: Reagents[], extraHeat = 0, threatscale = 1): boolean {
  const total = reactants.reduce((a, r) => a + r.total, 0);
  if (!reactants.length || threatscale <= 0 || total <= 0) return false;
  const holder = new Reagents(total * threatscale, epicenter);
  let temps = 0;
  for (const r of reactants) {
    temps += r.chemTemp;
    holder.noReact = true;
    r.transferTo(holder, r.total, threatscale);
    holder.noReact = false;
  }
  holder.chemTemp = temps / reactants.length + extraHeat;
  holder.handleReactions();
  if (holder.total <= 0 || range < 0) return true;
  // The steam puff, then everything the splash can reach without going round corners
  cloud(epicenter, 0, "/obj/effect/particle_effect/smoke", 2);
  const accessible = new Set<Turf>([epicenter]);
  for (let i = 1; i <= range; i++) {
    const ring = [...world.turfsInRange(epicenter, i)].filter((t) => Math.max(Math.abs(t.x - epicenter.x), Math.abs(t.y - epicenter.y)) === i);
    // Purely diagonal turfs go last
    ring.sort((a, b) => Number(Math.abs(a.x - epicenter.x) === Math.abs(a.y - epicenter.y)) - Number(Math.abs(b.x - epicenter.x) === Math.abs(b.y - epicenter.y)));
    for (const t of ring) {
      if (accessible.has(t)) continue;
      for (const d of [1, 2, 4, 8]) {
        const n = t.getStep(d);
        if (n && accessible.has(n) && atmosCanPass(t, n)) {
          accessible.add(t);
          break;
        }
      }
    }
  }
  for (const t of accessible) {
    if (!world.inView(epicenter, t, range)) continue;
    const things: Atom[] = [t];
    const walk = (a: Atom) => {
      for (const c of a.contents) {
        things.push(c);
        walk(c);
      }
    };
    walk(t);
    for (const a of things) {
      const d = Math.max(1, Math.max(Math.abs(t.x - epicenter.x), Math.abs(t.y - epicenter.y)));
      holder.reaction(a, ReagentMethod.Touch, 0.5 / 2 ** d);
    }
    if (extraHeat >= 300) world.events.emit("heatSource", t, extraHeat * 2);
  }
  return true;
}

export class ChemGrenade extends Grenade implements PulseTarget {
  override type = "/obj/item/grenade/chem_grenade";
  stage = GRENADE_EMPTY;
  beakers: Item[] = [];
  allowedContainers = ["/obj/item/reagent_containers/glass/beaker", "/obj/item/reagent_containers/glass/bottle"];
  bannedContainers = ["/obj/item/reagent_containers/glass/beaker/bluespace"];
  affectedArea = 3;
  ignitionTemp = 10;
  threatscale = 1;
  noSplash = false;
  /** The assembly wired in to set it off */
  trigger: Item | null = null;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.stage = Number(v.stage ?? GRENADE_EMPTY);
    this.affectedArea = Number(v.affectedArea ?? 3);
    this.ignitionTemp = Number(v.ignitionTemp ?? 10);
    this.threatscale = Number(v.threatscale ?? 1);
    if (this.isType("/obj/item/grenade/chem_grenade/large")) {
      this.allowedContainers = ["/obj/item/reagent_containers/glass", "/obj/item/reagent_containers/food/condiment", "/obj/item/reagent_containers/food/drinks"];
      this.bannedContainers = [];
    }
    for (const b of premadeFor(this.type) ?? []) {
      if (!typeExists(b.beaker)) continue;
      const beaker = world.spawn<ReagentContainer>(b.beaker, this);
      for (const [r, n] of Object.entries(b.reagents)) {
        const reagent = r.startsWith("var:") ? String((v[r.slice(4).replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())] as { $type?: string })?.$type ?? v[r.slice(4).replace(/_(\w)/g, (_m, c: string) => c.toUpperCase())] ?? "") : r;
        if (reagent) beaker.reagents.add(reagent, n, null, 300, true);
      }
      this.beakers.push(beaker);
    }
    this.stageChange();
  }
  baseName() {
    return String(resolvedVars(this.type).name ?? "chemical grenade");
  }
  baseState() {
    return String(resolvedVars(this.type).iconState ?? "chemg");
  }
  /** stage_change() */
  stageChange(n?: number) {
    if (n) this.stage = n;
    const v = resolvedVars(this.type);
    if (this.stage === GRENADE_EMPTY) {
      this.name = `${this.baseName()} casing`;
      this.desc = `A do it yourself ${this.baseName()}! ${String(v.casedesc ?? "")}`;
      this.iconState = this.baseState();
    } else if (this.stage === GRENADE_WIRED) {
      this.name = `unsecured ${this.baseName()}`;
      this.desc = `An unsecured ${this.baseName()} assembly.`;
      this.iconState = `${this.baseState()}_ass`;
    } else {
      this.name = this.baseName();
      this.desc = String(v.desc ?? "");
      this.iconState = `${this.baseState()}_locked`;
    }
    this.changed();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.stage === GRENADE_READY) l.push(`The timer is set to ${this.detTime / 10} seconds.`);
    const scanner = user instanceof Human && (user.slots.glasses?.isType("/obj/item/clothing/glasses/science") || user.slots.head?.isType("/obj/item/clothing/head/helmet/space/hardsuit/rd"));
    if (scanner) {
      if (this.beakers.length) {
        l.push("<span class='notice'>You scan the grenade and detect the following reagents:</span>");
        for (const b of this.beakers) for (const r of (b as ReagentContainer).reagents?.list ?? []) l.push(`<span class='notice'>${Math.round(r.volume * 10) / 10} units of ${e(reagentName(r.type))} in the ${e(b.name)}.</span>`);
        if (this.beakers.length === 1) l.push("<span class='notice'>You detect no second beaker in the grenade.</span>");
      } else l.push("<span class='notice'>You scan the grenade, but detect nothing.</span>");
    } else if (this.stage !== GRENADE_READY && this.beakers.length) {
      if (this.beakers.length === 2 && this.beakers[0].name === this.beakers[1].name) l.push(`<span class='notice'>You see two ${e(this.beakers[0].name)}s inside the grenade.</span>`);
      else for (const b of this.beakers) l.push(`<span class='notice'>You see a ${e(b.name)} inside the grenade.</span>`);
    }
    return l;
  }
  override attackSelf(user: Mob) {
    if (this.stage === GRENADE_READY && !this.active) this.preprime(user);
    else if (this.stage === GRENADE_WIRED && this.trigger) this.trigger.attackSelf(user);
  }
  override attackBy(item: Item, user: Mob) {
    // wires.interact(): wiring in a timer, signaler or sensor
    if ((item instanceof Assembly || item.isType("/obj/item/assembly_holder")) && this.stage === GRENADE_WIRED) {
      if (this.trigger) return user.toChat("<span class='warning'>There's already something wired in!</span>"), true;
      if (!user.dropItem(item)) return true;
      item.forceMove(this);
      this.trigger = item;
      user.toChat(`<span class='notice'>You attach ${e(item.name)} to the activation wire.</span>`);
      return true;
    }
    if (item.isTool("screwdriver")) {
      if (this.stage === GRENADE_WIRED) {
        if (this.beakers.length) {
          this.stageChange(GRENADE_READY);
          user.toChat(`<span class='notice'>You lock the ${e(this.baseName())} assembly.</span>`);
          item.playSound("sound/items/screwdriver.ogg", 25, true);
        } else user.toChat(`<span class='warning'>You need to add at least one beaker before locking the ${e(this.baseName())} assembly!</span>`);
      } else if (this.stage === GRENADE_READY) {
        this.detTime = this.detTime === 50 ? 30 : 50;
        user.toChat(`<span class='notice'>You modify the time delay. It's set for ${this.detTime / 10} seconds.</span>`);
      } else user.toChat("<span class='warning'>You need to add a wire!</span>");
      return true;
    }
    if (this.stage === GRENADE_WIRED && this.canHold(item)) {
      if (this.bannedContainers.some((t) => item.isType(t))) return user.toChat(`<span class='warning'>${e(this.name)} is too small to fit ${e(item.name)}!</span>`), true;
      if (this.beakers.length === 2) return user.toChat(`<span class='warning'>${e(this.name)} can not hold more containers!</span>`), true;
      const r = (item as Item & { reagents?: Reagents }).reagents;
      if (!r?.total && !item.isType("/obj/item/slime_extract")) return user.toChat(`<span class='warning'>${e(item.name)} is empty!</span>`), true;
      if (!user.dropItem(item)) return true;
      item.forceMove(this);
      this.beakers.push(item);
      user.toChat(`<span class='notice'>You add ${e(item.name)} to the ${e(this.baseName())} assembly.</span>`);
      log(LogCategory.Game, `${user.ckey} inserted ${item.name} (${r?.describe?.() ?? "slime extract"}) into ${this.name}`);
      return true;
    }
    if (this.stage === GRENADE_EMPTY && item.isType("/obj/item/stack/cable_coil")) {
      if ((item as Item & { use(n: number): boolean }).use(1)) {
        this.detTime = 50;
        this.stageChange(GRENADE_WIRED);
        user.toChat(`<span class='notice'>You rig the ${e(this.baseName())} assembly.</span>`);
      } else user.toChat("<span class='warning'>You need one length of coil to wire the assembly!</span>");
      return true;
    }
    if (this.stage === GRENADE_READY && item.isTool("wirecutters") && !this.active) {
      this.stageChange(GRENADE_WIRED);
      user.toChat(`<span class='notice'>You unlock the ${e(this.baseName())} assembly.</span>`);
      return true;
    }
    if (this.stage === GRENADE_WIRED && item.isTool("wrench")) {
      if (this.beakers.length) {
        for (const b of this.beakers) b.forceMove(this.getTurf());
        this.beakers = [];
        user.toChat(`<span class='notice'>You open the ${e(this.baseName())} assembly and remove the payload.</span>`);
        if (this.trigger) {
          this.trigger.forceMove(this.getTurf());
          this.trigger = null;
        }
        return true;
      }
      world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 1 });
      this.stageChange(GRENADE_EMPTY);
      user.toChat(`<span class='notice'>You remove the activation mechanism from the ${e(this.baseName())} assembly.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
  canHold(item: Item) {
    if (this.isType("/obj/item/grenade/chem_grenade/large") && item.isType("/obj/item/slime_extract")) return true;
    return this.allowedContainers.some((t) => item.isType(t));
  }
  /** The wired-in assembly went off */
  assemblyPulsed() {
    if (this.stage === GRENADE_READY && !this.active) this.preprime(null);
  }
  /** preprime() */
  override preprime(user: Mob | null, delay?: number | null) {
    log(LogCategory.Attack, `${user?.ckey ?? "an assembly"} primed ${this.name} at ${this.x},${this.y} containing ${this.beakers.map((b) => `${b.name}: ${(b as Item & { reagents?: Reagents }).reagents?.describe?.() ?? ""}`).join("; ")}`);
    if (user) {
      user.toChat(`<span class='warning'>You prime ${e(this.name)}! ${this.detTime / 10} seconds!</span>`);
      user.throwMode = true;
      user.updateHud();
    }
    this.playSound("sound/weapons/armbomb.ogg", 60, true);
    this.iconState = `${this.baseState()}_active`;
    this.active = true;
    this.changed();
    this.addTimer(() => this.prime(), delay ?? this.detTime);
  }
  extraHeat() {
    return this.ignitionTemp;
  }
  /** prime(): mix it all and splash */
  override prime() {
    if (this.stage !== GRENADE_READY) return;
    const t = this.getTurf();
    if (!t) return;
    if (this.isType("/obj/item/grenade/chem_grenade/large")) this.slimeCores();
    const reactants = this.beakers.map((b) => (b as Item & { reagents?: Reagents }).reagents).filter((r): r is Reagents => !!r);
    if (!chemSplash(t, this.affectedArea, reactants, this.ignitionTemp, this.threatscale) && !this.noSplash) {
      // A dud: the beakers fall out
      this.playSound("sound/items/screwdriver2.ogg", 50, true);
      for (const b of this.beakers) b.forceMove(this.getTurf());
      this.beakers = [];
      this.stageChange(GRENADE_EMPTY);
      this.active = false;
      return;
    }
    world.events.emit("chemGrenadePrimed", this, t);
    log(LogCategory.Game, `a chem grenade detonated at ${t.x},${t.y},${t.z}`);
    this.qdel();
  }
  /** large/prime(): a slime extract inside reacts with the beakers first */
  slimeCores() {
    for (const s of this.beakers.filter((b) => b.isType("/obj/item/slime_extract"))) {
      const sr = (s as Item & { reagents?: Reagents; uses?: number }).reagents;
      if (!sr || !((s as Item & { uses?: number }).uses ?? 1)) continue;
      for (const b of this.beakers) if (b !== s) (b as Item & { reagents?: Reagents }).reagents?.transferTo(sr, 1000);
      if (sr.total) {
        const back = this.beakers.find((b) => b !== s && (b as Item & { reagents?: Reagents }).reagents);
        if (back) sr.transferTo((back as Item & { reagents: Reagents }).reagents, sr.total);
      } else {
        s.forceMove(this.getTurf());
        this.noSplash = true;
      }
    }
  }
}

/** Advanced release: a little at a time, over and over */
export class AdvReleaseGrenade extends ChemGrenade {
  override type = "/obj/item/grenade/chem_grenade/adv_release";
  unitSpread = 10;
  override attackBy(item: Item, user: Mob) {
    if (item.isTool("multitool") && !this.active) {
      user.client?.openWindow({ id: `textinput:advrelease${this.id}`, kind: "textinput", title: this.name, width: 300, height: 160, data: { ui: "advrelease", action: "set", arg: "text", extra: { g: this.id }, prompt: "Please enter a new spread amount", maxLength: 4 } });
      return true;
    }
    return super.attackBy(item, user);
  }
  setSpread(user: Mob, n: number) {
    if (!Number.isFinite(n)) return;
    const v = Math.max(5, Math.min(100, Math.round(n)));
    this.unitSpread = v;
    user.toChat(`<span class='notice'>You set the time release to ${v} units per detonation.</span>`);
    if (v !== Math.round(n)) user.toChat("<span class='notice'>The new value is out of bounds. Minimum spread is 5 units, maximum is 100 units.</span>");
  }
  override prime() {
    if (this.stage !== GRENADE_READY) return;
    const holders = this.beakers.map((b) => (b as Item & { reagents?: Reagents }).reagents).filter((r): r is Reagents => !!r);
    const total = holders.reduce((a, r) => a + r.total, 0);
    if (!total) return this.qdel();
    const fraction = this.unitSpread / total;
    const reactants = new Reagents(this.unitSpread, this);
    for (const r of holders) {
      reactants.noReact = true;
      r.transferTo(reactants, r.total * fraction, this.threatscale);
      reactants.noReact = false;
    }
    const t = this.getTurf();
    if (t) chemSplash(t, this.affectedArea, [reactants], this.ignitionTemp, this.threatscale);
    this.addTimer(() => this.prime(), this.detTime);
  }
}
registerUI("advrelease", (p, _action, params) => {
  const g = world.get(Number(params.g));
  if (p.mob && g instanceof AdvReleaseGrenade && p.mob.holds(g)) g.setSpread(p.mob, Number(params.text));
});

// The tear-stache grenade: a sticky moustache on everyone who isn't a clown or a mime
world.events.on("chemGrenadePrimed", (g: ChemGrenade, t: Turf) => {
  if (!g.isType("/obj/item/grenade/chem_grenade/teargas/moustache")) return;
  for (const m of world.mobsInView(t, 6)) {
    if (!(m instanceof Human)) continue;
    const mask = m.slots.wear_mask;
    if (mask?.isType("/obj/item/clothing/mask/gas/clown_hat") || mask?.isType("/obj/item/clothing/mask/gas/mime")) continue;
    if (mask && !m.dropItem(mask)) continue;
    const stash = world.spawn<Item>("/obj/item/clothing/mask/fakemoustache/sticky", m.getTurf());
    if (!m.equipToSlot(stash as never, "wear_mask", true)) stash.qdel();
  }
});

registerType("/obj/item/grenade/chem_grenade", ChemGrenade);
registerType("/obj/item/grenade/chem_grenade/adv_release", AdvReleaseGrenade);
