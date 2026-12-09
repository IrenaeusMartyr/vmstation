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
import { ReagentContainer } from "../reagents/containers";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Clothing } from "../items/items";
import { NODROP } from "../../engine/mob";
import { ExplosiveWires, type Wires } from "../wires";
import { ProxSensor, Timer } from "../items/assembly";
import { fingerprintsLast, addFingerprint } from "../forensics";
import { displayTimeText, getMobByCkey, strippedInput } from "../util";
import { prompts } from "../input";
import { messageAdmins } from "../announce";
import { logBomber } from "../../admin/secrets_logs";
import { DATA } from "../../config";
import { readJson } from "../../util/json";
import { chemSplash } from "../reagents/chem_splash";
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


/** /datum/wires/explosive/chem_grenade: one dud wire, reached while the casing is wired. A timer sets the fuse, a
 * proximity sensor makes it a landmine, and whatever pulses the wire sets the grenade off */
class ChemGrenadeWires extends ExplosiveWires {
  override holderType = "/obj/item/grenade/chem_grenade";
  /** The last ckey to touch the attached assembly */
  fingerprint: string | null = null;

  constructor(private readonly G: ChemGrenade) {
    super(G, [], 1);
  }
  override interactable() {
    return this.G.stage === GRENADE_WIRED;
  }
  override attachAssembly(color: string, S: Parameters<Wires["attachAssembly"]>[1]) {
    if (S instanceof Timer) this.G.detTime = S.savedTime * 10;
    // proximity_monitor.wire: our monitor already measures from the turf, wherever the sensor is
    else if (S instanceof ProxSensor) this.G.landminemode = S;
    this.fingerprint = fingerprintsLast(S);
    return super.attachAssembly(color, S);
  }
  /** get_wire(1): colors[1], the first colour */
  firstColor() {
    return [...this.colors.keys()][0] ?? "";
  }
  explode() {
    const assembly = this.getAttached(this.firstColor());
    const line = `An ${assembly ? assembly.name : ""} has pulsed a grenade, which was installed by ${this.fingerprint}.`;
    messageAdmins(line);
    log(LogCategory.Game, line);
    const M = getMobByCkey(this.fingerprint);
    this.G.logGrenade(M, M?.getTurf() ?? null);
    this.G.prime();
  }
  override detachAssembly(color: string) {
    const S = this.getAttached(color);
    if (!S) return null;
    this.assemblies.delete(color);
    S.connected = null;
    S.forceMove(this.holder.getTurf());
    this.G.landminemode = null;
    return S;
  }
}

export class ChemGrenade extends Grenade {
  override type = "/obj/item/grenade/chem_grenade";
  stage = GRENADE_EMPTY;
  beakers: Item[] = [];
  allowedContainers = ["/obj/item/reagent_containers/glass/beaker", "/obj/item/reagent_containers/glass/bottle"];
  bannedContainers = ["/obj/item/reagent_containers/glass/beaker/bluespace"];
  affectedArea = 3;
  ignitionTemp = 10;
  threatscale = 1;
  noSplash = false;
  landminemode: ProxSensor | null = null;
  wires!: ChemGrenadeWires;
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
    this.wires = new ChemGrenadeWires(this);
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
    } else if (this.stage === GRENADE_READY) {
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
    if (this.stage === GRENADE_READY && !this.active) super.attackSelf(user);
    if (this.stage === GRENADE_WIRED) this.wires.interact(user);
  }
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    // No return: it goes on through the rest
    if (item.isType("/obj/item/assembly") && this.stage === GRENADE_WIRED) this.wires.interact(user);
    if (item.isTool("screwdriver")) {
      if (this.stage === GRENADE_WIRED) {
        if (this.beakers.length) {
          this.stageChange(GRENADE_READY);
          user.toChat(`<span class='notice'>You lock the ${e(this.baseName())} assembly.</span>`);
          item.playToolSound(this, 25);
        } else user.toChat(`<span class='warning'>You need to add at least one beaker before locking the ${e(this.baseName())} assembly!</span>`);
      } else if (this.stage === GRENADE_READY) {
        this.detTime = this.detTime === 50 ? 30 : 50; // toggle between 30 and 50
        if (this.landminemode) this.landminemode.time = this.detTime * 0.1; // overwrites the proxy sensor activation timer
        user.toChat(`<span class='notice'>You modify the time delay. It's set for ${displayTimeText(this.detTime)}.</span>`);
      } else user.toChat("<span class='warning'>You need to add a wire!</span>");
      return true;
    }
    if (this.stage === GRENADE_WIRED && this.allowedContainers.some((t) => item.isType(t))) {
      if (this.bannedContainers.some((t) => item.isType(t))) return user.toChat(`<span class='warning'>${e(this.name)} is too small to fit ${e(item.name)}!</span>`), true;
      if (this.beakers.length === 2) return user.toChat(`<span class='warning'>${e(this.name)} can not hold more containers!</span>`), true;
      const r = (item as Item & { reagents?: Reagents }).reagents;
      if (!r?.total) return user.toChat(`<span class='warning'>${e(item.name)} is empty!</span>`), true;
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You add ${e(item.name)} to the ${e(this.baseName())} assembly.</span>`);
      this.beakers.push(item);
      log(LogCategory.Game, `${user.ckey} inserted ${item.name} (${r.describe()}) into ${this.name}`);
      return true;
    }
    if (this.stage === GRENADE_EMPTY && item.isType("/obj/item/stack/cable_coil")) {
      if ((item as Item & { use(n: number): boolean }).use(1)) {
        this.detTime = 50; // In case the cable_coil was removed and readded.
        this.stageChange(GRENADE_WIRED);
        user.toChat(`<span class='notice'>You rig the ${e(this.baseName())} assembly.</span>`);
      } else user.toChat("<span class='warning'>You need one length of coil to wire the assembly!</span>");
      return true;
    }
    if (this.stage === GRENADE_READY && item.isTool("wirecutter") && !this.active) {
      this.stageChange(GRENADE_WIRED);
      user.toChat(`<span class='notice'>You unlock the ${e(this.baseName())} assembly.</span>`);
      return true;
    }
    if (this.stage === GRENADE_WIRED && item.isTool("wrench")) {
      if (this.beakers.length) {
        for (const O of this.beakers) {
          O.forceMove(this.getTurf());
          const r = (O as Item & { reagents?: Reagents }).reagents;
          if (!r) continue;
          log(LogCategory.Game, `${user.ckey} removed ${O.name} (${r.describe()}) from ${this.name}`);
        }
        this.beakers = [];
        user.toChat(`<span class='notice'>You open the ${e(this.baseName())} assembly and remove the payload.</span>`);
        this.wires.detachAssembly(this.wires.firstColor());
        return true;
      }
      world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 1 });
      this.stageChange(GRENADE_EMPTY);
      user.toChat(`<span class='notice'>You remove the activation mechanism from the ${e(this.baseName())} assembly.</span>`);
      return true;
    }
    return super.attackBy(item, user, params);
  }
  /** on_found() */
  onFound(finder: Mob | null) {
    const A = this.wires.getAttached(this.wires.firstColor()) as (Item & { onFound?(f: Mob | null): boolean }) | null;
    if (A) A.onFound?.(finder);
    return false;
  }
  /** log_grenade(): what was in it, and whether it went off by its sensor */
  override logGrenade(user: Mob | null, T: Turf | null) {
    let reagentString = "";
    let beakerNumber = 1;
    for (const b of this.beakers) {
      const r = (b as Item & { reagents?: Reagents }).reagents;
      if (!r) continue;
      reagentString += ` (${b.name} ${beakerNumber++} : ${r.describe()});`;
    }
    const where = T ? `${T.area?.name ?? ""} (${T.x}, ${T.y}, ${T.z})` : "nowhere";
    const line = `${user ? `${user.ckey} ` : ""}${this.landminemode ? "activated a proxy" : "primed a"} ${this.name} at ${where} containing:${reagentString}.`;
    logBomber(line);
    log(LogCategory.Game, line);
    messageAdmins(line);
  }
  /** preprime(): a landmine arms its sensor instead of starting the fuse */
  override preprime(user: Mob | null, delayoverride?: number | null, msg = true, volume = 60) {
    this.logGrenade(user, this.getTurf()); // Inbuilt admin procs already handle null users
    if (user) {
      addFingerprint(this, user);
      if (msg) {
        if (this.landminemode) user.toChat(`<span class='warning'>You prime ${e(this.name)}, activating its proximity sensor.</span>`);
        else user.toChat(`<span class='warning'>You prime ${e(this.name)}! ${displayTimeText(this.detTime)}!</span>`);
      }
    }
    this.playSound("sound/weapons/armbomb.ogg", volume, true);
    this.iconState = `${this.baseState()}_active`;
    this.changed();
    if (this.landminemode) {
      this.landminemode.activate();
      return;
    }
    this.active = true;
    this.addTimer(() => this.prime(), delayoverride ?? this.detTime);
  }
  extraHeat() {
    return this.ignitionTemp;
  }
  /** prime(): mix it all and splash */
  override prime() {
    if (this.stage !== GRENADE_READY) return;
    if (this.isType("/obj/item/grenade/chem_grenade/large")) this.slimeCores();
    const reactants = this.beakers.map((b) => (b as Item & { reagents?: Reagents }).reagents).filter((r): r is Reagents => !!r);
    const detonationTurf = this.getTurf();
    if ((!detonationTurf || !chemSplash(detonationTurf, this.affectedArea, reactants, this.ignitionTemp, this.threatscale)) && !this.noSplash) {
      this.playSound("sound/items/screwdriver2.ogg", 50, true);
      for (const O of this.beakers) O.forceMove(this.getTurf());
      this.beakers = [];
      this.stageChange(GRENADE_EMPTY);
      this.active = false;
      return;
    }
    // logs from custom assemblies priming are handled by the wire component
    log(LogCategory.Game, `A grenade detonated at ${detonationTurf ? `${detonationTurf.area?.name ?? ""} (${detonationTurf.x}, ${detonationTurf.y}, ${detonationTurf.z})` : "nowhere"}`);
    this.updateMob();
    this.qdel();
  }
  /** large/prime(): a slime extract inside reacts with the beakers first */
  slimeCores() {
    for (const s of this.beakers.filter((b) => b.isType("/obj/item/slime_extract"))) {
      const sr = (s as Item & { reagents?: Reagents; uses?: number }).reagents;
      if (!sr || !((s as Item & { uses?: number }).uses ?? 1)) continue;
      for (const b of this.beakers) if (b !== s) (b as Item & { reagents?: Reagents }).reagents?.transferTo(sr, 1000);
      if (sr.total) {
        for (const b of this.beakers) {
          const br = (b as Item & { reagents?: Reagents }).reagents;
          if (b !== s && b.isType("/obj/item/reagent_containers/glass") && br) sr.transferTo(br, sr.total);
        }
      } else {
        s.forceMove(this.getTurf());
        this.noSplash = true;
      }
    }
  }
}

/** large/attackby(): slime extracts go in on their own, no limit and no checks */
export class LargeChemGrenade extends ChemGrenade {
  override type = "/obj/item/grenade/chem_grenade/large";
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (item.isType("/obj/item/slime_extract") && this.stage === GRENADE_WIRED) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You add ${e(item.name)} to the ${e(this.baseName())} assembly.</span>`);
      this.beakers.push(item);
      return true;
    }
    return super.attackBy(item, user, params);
  }
}

/** The tear-stache grenade: a sticky moustache on every carbon in view who isn't a clown or a mime, dud or not */
export class MoustacheGrenade extends ChemGrenade {
  override type = "/obj/item/grenade/chem_grenade/teargas/moustache";
  override prime() {
    const myloc = this.getTurf();
    super.prime();
    if (!myloc) return;
    for (const M of world.mobsInView(myloc, 6)) {
      // mob/living/carbon: monkeys have no worn slots here, so it's the humans
      if (!(M instanceof Human)) continue;
      const mask = M.slots.wear_mask;
      if (mask?.isType("/obj/item/clothing/mask/gas/clown_hat") || mask?.isType("/obj/item/clothing/mask/gas/mime")) continue;
      if (mask && !M.dropItemToGround(mask)) continue;
      const stash = world.spawn<Item>("/obj/item/clothing/mask/fakemoustache/sticky", null);
      if (!M.equipToSlot(stash as never, "wear_mask", true)) stash.qdel();
    }
  }
}

/** fakemoustache/sticky: stuck on for a minute */
export class StickyMoustache extends Clothing {
  override type = "/obj/item/clothing/mask/fakemoustache/sticky";
  unstickTime = 600;
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP; // STICKY_MOUSTACHE_TRAIT
    this.addTimer(() => this.unstick(), this.unstickTime);
  }
  unstick() {
    this.itemFlags &= ~NODROP;
  }
}

/** Advanced release: a little at a time, over and over */
export class AdvReleaseGrenade extends ChemGrenade {
  override type = "/obj/item/grenade/chem_grenade/adv_release";
  unitSpread = 10;
  override attackBy(item: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!(item.isTool("multitool") && !this.active)) return super.attackBy(item, user, params);
    return (async () => {
      const text = strippedInput(await prompts.text(user, this.name, "Please enter a new spread amount", 1024));
      let newspread: number | null = text === null || text.trim() === "" || !Number.isFinite(Number(text)) ? null : Number(text);
      if (newspread !== null && user instanceof Living && user.canUseTopic(this, true)) {
        newspread = Math.round(newspread);
        this.unitSpread = Math.max(5, Math.min(100, newspread));
        user.toChat(`<span class='notice'>You set the time release to ${this.unitSpread} units per detonation.</span>`);
      }
      if (newspread !== this.unitSpread) user.toChat("<span class='notice'>The new value is out of bounds. Minimum spread is 5 units, maximum is 100 units.</span>");
      // and on into the grenade's own detonation time prompt
      return super.attackBy(item, user, params);
    })();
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

registerType("/obj/item/grenade/chem_grenade", ChemGrenade);
registerType("/obj/item/grenade/chem_grenade/adv_release", AdvReleaseGrenade);
registerType("/obj/item/grenade/chem_grenade/large", LargeChemGrenade);
registerType("/obj/item/grenade/chem_grenade/teargas/moustache", MoustacheGrenade);
registerType("/obj/item/clothing/mask/fakemoustache/sticky", StickyMoustache);
