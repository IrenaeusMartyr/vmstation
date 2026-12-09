// The E.X.P.E.R.I-MENTOR and the strange objects it reveals. Ported from modules/research/experimentor.dm: six
// experiments, each item type secretly reacting to one of them (which boosts the techweb), a list of malfunctions
// per experiment that better parts make rarer, the critical items that do something special, and the global
// malfunctions that steal Ian or Runtime.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf, typeExists } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { partRating } from "../machinery/construction";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { ReagentContainer } from "../reagents/containers";
import { cloud, dose } from "../reagents/special";
import { explosion, empulse } from "../explosion";
import { airOf, airUpdate } from "../atmos/air";
import { fireProjectile, Grenade } from "../combat/weapons";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { SSresearch, techwebItemBoostCheck, type Techweb } from "./techweb";
import { RndMachine } from "./rdmachines";
import type { Production } from "./production";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { pick, prob } from "../util";

const e = escapeHtml;
const link = (act: string, label: string, params: Record<string, unknown> = {}) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify(params))}'>${label}</a>`;

export const POKE = 1, IRRADIATE = 2, GAS = 3, HEAT = 4, COLD = 5, OBLITERATE = 6, DISCOVER = 7, FAIL = 8;
const VERYLOW = 20, LOW = 35, MEDIUM = 50, VERYHIGH = 95;
const EXPERIMENTS = [POKE, IRRADIATE, GAS, HEAT, COLD, OBLITERATE];
const CRITICAL = ["/obj/item/construction/rcd", "/obj/item/grenade", "/obj/item/aicard", "/obj/item/storage/backpack/holding", "/obj/item/slime_extract", "/obj/item/onetankbomb", "/obj/item/transfer_valve"];
const BANNED = ["/obj/item/stock_parts/cell/infinite", "/obj/item/grenade/chem_grenade/tuberculosis"];

/** Each item type's secret reaction, rolled once per round like the original's per-machine list */
const itemReactions = new Map<string, number>();
export function reactionFor(type: string) {
  if (!itemReactions.has(type)) itemReactions.set(type, type.startsWith("/obj/item/relic") ? DISCOVER : pick(EXPERIMENTS));
  return itemReactions.get(type)!;
}
world.events.on("roundStart", () => itemReactions.clear());

/** What a malfunction can turn things into: parts, chem grenades and kitchenware a lot, food a little */
let validItems: [string, number][] | null = null;
function transformTargets() {
  if (!validItems) {
    validItems = [];
    for (const p of subtypesOf("/obj/item")) {
      if (BANNED.some((b) => p === b || p.startsWith(`${b}/`))) continue;
      if (!(resolvedVars(p) as { iconState?: string }).iconState) continue;
      if (p.startsWith("/obj/item/stock_parts/") || p.startsWith("/obj/item/grenade/chem_grenade/") || p.startsWith("/obj/item/kitchen/")) validItems.push([p, 15]);
      else if (p.startsWith("/obj/item/reagent_containers/food/")) validItems.push([p, 1 + Math.floor(Math.random() * 4)]);
    }
  }
  return validItems;
}
function pickWeight(list: [string, number][]) {
  const total = list.reduce((a, [, w]) => a + w, 0);
  let r = Math.random() * total;
  for (const [v, w] of list) if ((r -= w) <= 0) return v;
  return list[list.length - 1][0];
}

/** A puff of plain smoke */
function throwSmoke(where: Turf | null) {
  if (where) cloud(where, 0, "/obj/effect/particle_effect/smoke", 5);
}
/** A cloud of one chemical, the way smoke_spread/chem carries it */
function chemSmoke(where: Turf | null, path: string, amount: number) {
  if (!where) return;
  const r = new Reagents(amount, null);
  r.add(path, amount);
  cloud(where, 1, "/obj/effect/particle_effect/smoke/chem", 6);
  dose(r, where, 1, "breathe in the smoke");
}
/** radiation_pulse: every living thing in range gets a dose that falls off with distance */
function radiationPulse(src: Atom, intensity: number) {
  const t = src.getTurf();
  if (!t) return;
  for (const m of world.mobsInView(t, 7)) {
    if (!(m instanceof Living)) continue;
    const d = Math.max(1, Math.hypot(m.x - t.x, m.y - t.y));
    m.radiation += (intensity * 0.02) / (d * d);
  }
}
/** Heat or cool a quarter of the air here by some energy; the rest mixes in */
function shiftAir(t: Turf | null, energy: number, cap: number) {
  const air = airOf(t);
  if (!air || !t) return;
  const hc = air.heatCapacity() || 1;
  const quarter = hc * 0.25;
  let quarterTemp = (air.temperature * quarter + energy) / quarter;
  quarterTemp = energy > 0 ? Math.min(quarterTemp, cap) : Math.max(quarterTemp, 2.7);
  air.temperature = (air.temperature * (hc - quarter) + quarterTemp * quarter) / hc;
  airUpdate(t);
}

export class Experimentor extends RndMachine implements UIHost {
  override type = "/obj/machinery/rnd/experimentor";
  recentlyExperimented = false;
  /** Malfunctions get rarer by this many percent */
  badThingCoeff = 0;
  /** Deciseconds between experiments */
  resetTime = 15;
  cloneMode = false;
  uiKind = "browse";
  uiSize: [number, number] = [700, 400];
  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  refreshParts() {
    this.resetTime = 15;
    const manip = partRating(this, "/obj/item/stock_parts/manipulator");
    if (this.resetTime - manip >= 1) this.resetTime -= manip;
    this.badThingCoeff = partRating(this, "/obj/item/stock_parts/scanning_module") * 2 + partRating(this, "/obj/item/stock_parts/micro_laser");
  }
  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) user.toChat(`<span class='notice'>The status display reads: Malfunction probability reduced by <b>${this.badThingCoeff}%</b>.<br>Cooldown interval between experiments at <b>${this.resetTime / 10}</b> seconds.</span>`);
    return out;
  }
  /** Insert_Item(): anything, off harm intent (checkCircumstances() is never called) */
  override insertItem(O: Item, user: Mob) {
    if (user.intent === Intent.Harm) return false;
    if (!this.isInsertionReady(user)) return true;
    if (!user.transferItemTo(O, this)) return true;
    this.loadedItem = O;
    user.toChat(`<span class='notice'>You add ${e(O.name)} to the machine.</span>`);
    this.flick("h_lathe_load");
    return true;
  }
  /** default_deconstruction_crowbar(): the item comes out first */
  override defaultDeconstructionCrowbar(user: Mob, O: Item) {
    if (O.isTool("crowbar")) this.ejectItem();
    return super.defaultDeconstructionCrowbar(user, O);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiData() {
    const parts: string[] = [];
    if (!this.linkedConsole) parts.push(`<b>${link("search", "Scan for R&D Console")}</b>`);
    if (this.loadedItem) {
      parts.push(`<b>Loaded Item:</b> ${e(this.loadedItem.name)}`);
      const tests = [[POKE, "Poke"], [IRRADIATE, "Irradiate"], [GAS, "Gas"], [HEAT, "Burn"], [COLD, "Freeze"], [OBLITERATE, "Destroy"]] as const;
      parts.push(`<div>Available tests: ${tests.map(([n, l]) => `<b>${link("experiment", l, { n })}</b>`).join(" ")}</div>`);
      if (this.loadedItem.isType("/obj/item/relic")) parts.push(`<b>${link("experiment", "Discover", { n: DISCOVER })}</b>`);
      parts.push(`<b>${link("eject", "Eject")}</b>`);
      const listin = techwebItemBoostCheck(this.loadedItem.type);
      if (listin) {
        const out = ["<b><font color='purple'>Research Boost Data:</font></b>"];
        const res = ["<b><font color='blue'>Already researched:</font></b>"];
        const boosted = ["<b><font color='red'>Already boosted:</font></b>"];
        const sci = SSresearch.scienceTech;
        for (const nodeId of listin.keys()) {
          const N = SSresearch.techwebNodeById(nodeId);
          const str = `<b>${e(N.displayName)}</b>`;
          if (sci.researchedNodes.has(N.id!)) res.push(str);
          else if (sci.boostedNodes.has(N.id!)) boosted.push(str);
          // JOY OF DISCOVERY!
          if (sci.visibleNodes.has(N.id!)) out.push(str);
        }
        parts.push(...out, ...boosted, ...res);
      }
    } else parts.push("<b>Nothing loaded.</b>");
    return { html: `<center>${parts.join("<br>")}</center>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action === "search") {
      const D = world.oview(this, 3).find((a) => a.isType("/obj/machinery/computer/rdconsole"));
      if (D) this.linkedConsole = D as unknown as RndMachine["linkedConsole"];
      updateUIs(this);
      return true;
    }
    if (action === "eject") {
      this.ejectItem();
      return true;
    }
    if (action !== "experiment") return false;
    if (this.recentlyExperimented) return user.toChat(`<span class='warning'>${e(this.name)} has been used too recently!</span>`), true;
    if (!this.loadedItem) return user.toChat(`<span class='warning'>${e(this.name)} is not currently loaded!</span>`), true;
    const n = Number(params.n);
    if (![...EXPERIMENTS, DISCOVER].includes(n)) return false;
    const item = this.loadedItem;
    const type = n === DISCOVER ? (item.isType("/obj/item/relic") ? DISCOVER : FAIL) : reactionFor(item.type) === n ? n : FAIL;
    // a runtime part way through the experiment stops the Topic too
    if (this.experiment(type, item, user) === false) return true;
    this.usePowerOnce(750);
    if (type !== FAIL) {
      // pickweight() of node ids to point lists: any list for a weight is a type mismatch, and the Topic stops there
      const nodes = techwebItemBoostCheck(item.type);
      let total = 0;
      for (const [id, w] of nodes ?? []) {
        if (w) return true;
        nodes!.set(id, 1 as never); // if(!L[item]) L[item] = 1, in the shared list
        total += 1;
      }
      let picked: string | null = null;
      let r = Math.floor(Math.random() * total) + 1;
      for (const id of nodes?.keys() ?? []) {
        r -= 1;
        if (r <= 0) {
          picked = id;
          break;
        }
      }
      const console = this.linkedConsole as (RndMachine["linkedConsole"] & { storedResearch: Techweb }) | null;
      if (console) console.storedResearch.boostWithPath(SSresearch.techwebNodeById(picked ?? ""), item.type);
    }
    return true;
  }
  /** Drops the loaded item next to us (or deletes it), or spits out a copy in clone mode */
  ejectItem(del = false) {
    if (!this.loadedItem) return;
    const around = [...world.turfsInRange(this.getTurf()!, 1)].filter((t) => !t.density);
    if (this.cloneMode) {
      this.visibleMessage(`<span class='notice'>A duplicate ${e(this.loadedItem.name)} pops out!</span>`);
      world.spawn(this.loadedItem.type, pick(around.length ? around : [this.getTurf()!]));
      this.cloneMode = false;
      return;
    }
    const item = this.loadedItem;
    this.loadedItem = null;
    item.forceMove(around.length ? pick(around) : this.getTurf());
    if (del) item.qdel();
    updateUIs(this);
  }
  nearbyTurf() {
    const around = [...world.turfsInRange(this.getTurf()!, 1)].filter((t) => t !== this.getTurf() && !t.density);
    return around.length ? pick(around) : this.getTurf()!;
  }
  livingInRange(r: number) {
    return world.mobsInView(this, r).filter((m): m is Living => m instanceof Living);
  }
  warnAdmins(user: Mob, reaction: string) {
    const t = user.getTurf();
    messageAdmins(`Experimentor reaction: ${reaction} generated by ${keyName(user)} at ${areaCoord(t)}`);
    log(LogCategory.Game, `Experimentor reaction: ${reaction} generated by ${keyName(user)} in ${areaCoord(t)}`);
  }
  experiment(exp: number, item: Item, user: Mob): boolean | void {
    this.recentlyExperimented = true;
    this.iconState = "h_lathe_wloop";
    const critical = CRITICAL.some((c) => item.isType(c));
    const bad = this.badThingCoeff;
    const here = this.getTurf()!;
    const name = e(item.name);
    if (exp === POKE) {
      this.visibleMessage(`${e(this.name)} prods at ${name} with mechanical arms.`);
      if (prob(LOW) && critical) {
        this.visibleMessage(`${name} is gripped in just the right way, enhancing its focus.`);
        this.badThingCoeff++;
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions and destroys ${name}, lashing its arms out at nearby people!</span>`);
        for (const m of this.livingInRange(1)) {
          m.applyDamage(15, "brute", pick(["head", "chest", "groin"]));
          investigateLog(this, `Experimentor dealt minor brute to ${m.name}.`, InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions!</span>`);
        exp = OBLITERATE;
      } else if (prob(MEDIUM - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, throwing the ${name}!</span>`);
        const target = this.livingInRange(7)[0];
        if (target) {
          investigateLog(this, `Experimentor has thrown ${item.name} at ${keyName(target)}`, InvestigateSubject.Experimentor);
          this.ejectItem();
          item.throwAt(target.getTurf()!, 10, 1, this);
        }
      }
    }
    if (exp === IRRADIATE) {
      this.visibleMessage(`<span class='danger'>${e(this.name)} reflects radioactive rays at ${name}!</span>`);
      if (prob(LOW) && critical) {
        this.visibleMessage(`${name} has activated an unknown subroutine!`);
        this.cloneMode = true;
        investigateLog(this, `Experimentor has made a clone of ${item.name}`, InvestigateSubject.Experimentor);
        this.ejectItem();
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, melting ${name} and leaking radiation!</span>`);
        radiationPulse(this, 500);
        this.ejectItem(true);
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, spewing toxic waste!</span>`);
        for (const t of world.turfsInRange(here, 1)) {
          if (t === here || t.density || !prob(VERYHIGH) || t.contents.some((c) => c.isType("/obj/effect/decal/cleanable/greenglow"))) continue;
          const glow = world.spawn<Atom & { reagents?: Reagents }>("/obj/effect/decal/cleanable/greenglow", t);
          glow.reagents?.add("/datum/reagent/uranium/radium", 7);
        }
      } else if (prob(MEDIUM - bad)) {
        const saved = item.name;
        this.ejectItem(true);
        const made = world.spawn<Item>(pickWeight(transformTargets()), this);
        this.loadedItem = made;
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, transforming ${e(saved)} into ${e(made.name)}!</span>`);
        investigateLog(this, `Experimentor has transformed ${saved} into ${made.name}`, InvestigateSubject.Experimentor);
        this.ejectItem();
        if (made instanceof Grenade && made.isType("/obj/item/grenade/chem_grenade")) made.detonate();
      }
    }
    if (exp === GAS) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} fills its chamber with gas, ${name} included.</span>`);
      if (prob(LOW) && critical) {
        this.visibleMessage(`${name} achieves the perfect mix!`);
        world.spawn("/obj/item/stack/sheet/mineral/plasma", this.nearbyTurf());
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} destroys ${name}, leaking dangerous gas!</span>`);
        const chem = pick(["/datum/reagent/carbon", "/datum/reagent/uranium/radium", "/datum/reagent/toxin", "/datum/reagent/consumable/condensedcapsaicin", "/datum/reagent/drug/mushroomhallucinogen", "/datum/reagent/drug/space_drugs", "/datum/reagent/consumable/ethanol", "/datum/reagent/consumable/ethanol/beepsky_smash"]);
        investigateLog(this, `Experimentor has released ${chem} smoke.`, InvestigateSubject.Experimentor);
        this.playSound("sound/effects/smoke.ogg", 50, true, -3);
        chemSmoke(here, chem, 50);
        this.ejectItem(true);
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)}'s chemical chamber has sprung a leak!</span>`);
        const chem = pick(["/datum/reagent/mutationtoxin/classic", "/datum/reagent/nanomachines", "/datum/reagent/toxin/acid"]);
        this.playSound("sound/effects/smoke.ogg", 50, true, -3);
        chemSmoke(here, chem, 50);
        this.ejectItem(true);
        this.warnAdmins(user, `${chem} smoke`);
        investigateLog(this, `Experimentor has released <font color='red'>${chem}</font> smoke!`, InvestigateSubject.Experimentor);
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`${e(this.name)} malfunctions, spewing harmless gas.`);
        throwSmoke(here);
      } else if (prob(MEDIUM - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} melts ${name}, ionizing the air around it!</span>`);
        empulse(this, 4, 6);
        investigateLog(this, "Experimentor has generated an Electromagnetic Pulse.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      }
    }
    if (exp === HEAT) {
      this.visibleMessage(`${e(this.name)} raises ${name}'s temperature.`);
      if (prob(LOW) && critical) {
        this.visibleMessage(`<span class='warning'>${e(this.name)}'s emergency coolant system gives off a small ding!</span>`);
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.suspiciousCoffee(pick(["/datum/reagent/toxin/plasma", "/datum/reagent/consumable/capsaicin", "/datum/reagent/consumable/ethanol"]));
      } else if (prob(VERYLOW - bad)) {
        const target = this.livingInRange(3)[0];
        if (target) {
          this.visibleMessage(`<span class='danger'>${e(this.name)} dangerously overheats, launching a flaming fuel orb!</span>`);
          investigateLog(this, `Experimentor has launched a <font color='red'>fireball</font> at ${target.name}!`, InvestigateSubject.Experimentor);
          if (!fireProjectile("/obj/item/projectile/magic/aoe/fireball", here, target, null)) explosion(target, 0, 0, 2, 2);
        }
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, melting ${name} and releasing a burst of flame!</span>`);
        for (const t of world.turfsInRange(here, 2)) for (const c of t.contents) if (c instanceof Living) (c.fireStacks += 2, c.igniteMob());
        investigateLog(this, "Experimentor started a fire.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(MEDIUM - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, melting ${name} and leaking hot air!</span>`);
        shiftAir(here, 100000, 1000);
        investigateLog(this, "Experimentor has released hot air.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(MEDIUM - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, activating its emergency coolant systems!</span>`);
        throwSmoke(here);
        for (const m of this.livingInRange(1)) {
          m.applyDamage(5, "burn", pick(["head", "chest", "groin"]));
          investigateLog(this, `Experimentor has dealt minor burn damage to ${keyName(m)}`, InvestigateSubject.Experimentor);
        }
        this.ejectItem();
      }
    }
    if (exp === COLD) {
      this.visibleMessage(`${e(this.name)} lowers ${name}'s temperature.`);
      if (prob(LOW) && critical) {
        this.visibleMessage(`<span class='warning'>${e(this.name)}'s emergency coolant system gives off a small ding!</span>`);
        // Ding! Your death coffee is ready!
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.suspiciousCoffee(pick(["/datum/reagent/uranium", "/datum/reagent/consumable/frostoil", "/datum/reagent/medicine/ephedrine"]));
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)} malfunctions, shattering ${name} and releasing a dangerous cloud of coolant!</span>`);
        investigateLog(this, "Experimentor has released frostoil gas.", InvestigateSubject.Experimentor);
        this.playSound("sound/effects/smoke.ogg", 50, true, -3);
        chemSmoke(here, "/datum/reagent/consumable/frostoil", 50);
        this.ejectItem(true);
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, shattering ${name} and leaking cold air!</span>`);
        shiftAir(here, -75000, 0);
        investigateLog(this, "Experimentor has released cold air.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(MEDIUM - bad)) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} malfunctions, releasing a flurry of chilly air as ${name} pops out!</span>`);
        throwSmoke(here);
        this.ejectItem();
      }
    }
    if (exp === OBLITERATE) {
      this.visibleMessage(`<span class='warning'>${name} activates the crushing mechanism, ${name} is destroyed!</span>`);
      const console = this.linkedConsole;
      if (!console) return false; // linked_console.linked_lathe on nothing
      const lathe = console.linkedLathe as Production | null;
      if (lathe) {
        const linkedMaterials = lathe.remoteMats.silo ? null : lathe.remoteMats.matContainer;
        if (!linkedMaterials) return false; // the silo's container isn't the lathe's component
        for (const [material, n] of Object.entries(item.materials ?? {})) linkedMaterials.insertAmountMat(Math.min(linkedMaterials.maxAmount - linkedMaterials.totalAmount, Number(n)), material);
      }
      if (prob(LOW) && critical) {
        this.visibleMessage(`<span class='warning'>${e(this.name)}'s crushing mechanism slowly and smoothly descends, flattening the ${name}!</span>`);
        world.spawn("/obj/item/stack/sheet/plasteel", this.nearbyTurf());
      } else if (prob(VERYLOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)}'s crusher goes way too many levels too high, crushing right through space-time!</span>`);
        this.playSound("sound/effects/supermatter.ogg", 50, true, -3);
        investigateLog(this, "Experimentor has triggered the 'throw things' reaction.", InvestigateSubject.Experimentor);
        for (const m of this.movablesInRange(7)) m.throwAt(here, 10, 1, this);
      } else if (prob(LOW - bad)) {
        this.visibleMessage(`<span class='danger'>${e(this.name)}'s crusher goes one level too high, crushing right into space-time!</span>`);
        this.playSound("sound/effects/supermatter.ogg", 50, true, -3);
        investigateLog(this, "Experimentor has triggered the 'minor throw things' reaction.", InvestigateSubject.Experimentor);
        const all = this.movablesInRange(7);
        for (const m of all.slice(0, -1)) m.throwAt(pick(all).getTurf()!, 10, 1, this);
      }
      this.ejectItem(true);
    }
    if (exp === FAIL) this.visibleMessage(`<span class='warning'>${name} ${pick(["rumbles", "shakes", "vibrates", "shudders"])}, and ${pick(["crushes", "spins", "viscerates", "smashes", "insults"])}, the experiment was a failure.</span>`);
    if (exp === DISCOVER) {
      this.visibleMessage(`${e(this.name)} scans the ${name}, revealing its true nature!`);
      this.playSound("sound/effects/supermatter.ogg", 50, true, -1);
      if (item instanceof Relic) {
        item.reveal();
        investigateLog(this, `Experimentor has revealed a relic with <span class='danger'>${item.realProc}</span> effect.`, InvestigateSubject.Experimentor);
      }
      this.ejectItem();
    }
    // Global malfunctions
    if (prob(VERYLOW - this.badThingCoeff) && this.loadedItem) {
      const g = 1 + Math.floor(Math.random() * 100);
      if (g < 15) {
        this.visibleMessage(`<span class='warning'>${e(this.name)}'s onboard detection system has malfunctioned!</span>`);
        itemReactions.set(item.type, pick(EXPERIMENTS));
        this.ejectItem();
      }
      if (g > 16 && g < 35) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} melts ${name}, ian-izing the air around it!</span>`);
        throwSmoke(here);
        const ian = [...world.mobs].find((m) => m.isType("/mob/living/simple_animal/pet/dog/corgi/Ian") && !m.destroyed);
        if (ian) {
          throwSmoke(ian.getTurf());
          ian.forceMove(here);
          investigateLog(this, "Experimentor has stolen Ian!", InvestigateSubject.Experimentor);
        } else {
          world.spawn("/mob/living/simple_animal/pet/dog/corgi", here);
          investigateLog(this, "Experimentor has spawned a new corgi.", InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      }
      if (g > 36 && g < 50) {
        this.visibleMessage("<span class='warning'>Experimentor draws the life essence of those nearby!</span>");
        for (const m of this.livingInRange(4)) {
          m.toChat(`<span class='danger'>You feel your flesh being torn from you, mists of blood drifting to ${e(this.name)}!</span>`);
          m.applyDamage(50, "brute", "chest");
          investigateLog(this, `Experimentor has taken 50 brute a blood sacrifice from ${m.name}`, InvestigateSubject.Experimentor);
        }
      }
      if (g > 51 && g < 75) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} encounters a run-time error!</span>`);
        throwSmoke(here);
        const runtime = [...world.mobs].find((m) => m.isType("/mob/living/simple_animal/pet/cat/Runtime") && !m.destroyed);
        if (runtime) {
          throwSmoke(runtime.getTurf());
          runtime.forceMove(here);
          investigateLog(this, "Experimentor has stolen Runtime!", InvestigateSubject.Experimentor);
        } else {
          world.spawn("/mob/living/simple_animal/pet/cat", here);
          investigateLog(this, "Experimentor failed to steal runtime, and instead spawned a new cat.", InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      }
      if (g > 76) {
        this.visibleMessage(`<span class='warning'>${e(this.name)} begins to smoke and hiss, shaking violently!</span>`);
        this.usePowerOnce(500000);
        investigateLog(this, "Experimentor has drained power from its APC", InvestigateSubject.Experimentor);
      }
    }
    this.addTimer(() => {
      this.iconState = "h_lathe";
      this.recentlyExperimented = false;
    }, this.resetTime);
    updateUIs(this);
  }
  movablesInRange(r: number): Movable[] {
    const out: Movable[] = [];
    for (const t of world.turfsInRange(this.getTurf()!, r)) for (const c of t.contents) if (c !== this && !c.anchored) out.push(c as Movable);
    return out;
  }
  suspiciousCoffee(chem: string) {
    const cup = world.spawn<ReagentContainer>("/obj/item/reagent_containers/food/drinks/coffee", this.nearbyTurf());
    cup.reagents.removeAll(25);
    cup.reagents.maxVolume = Math.max(cup.reagents.maxVolume, cup.reagents.total + 50);
    cup.reagents.add(chem, 50);
    cup.name = "Cup of Suspicious Liquid";
    cup.desc = "It has a large hazard symbol printed on the side in fading ink.";
    investigateLog(this, `Experimentor has made a cup of ${chem} coffee.`, InvestigateSubject.Experimentor);
  }
  override destroy() {
    this.loadedItem?.forceMove(this.getTurf());
    this.loadedItem = null;
    super.destroy();
  }
}

// ---- strange objects ----
const RELIC_PROCS = ["teleport", "explode", "rapidDupe", "petSpray", "flash", "clean", "corgicannon"] as const;
const PET_SPRAY = ["/mob/living/simple_animal/parrot", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/pet/cat", "/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/crab", "/mob/living/simple_animal/pet/fox", "/mob/living/simple_animal/hostile/lizard", "/mob/living/simple_animal/mouse", "/mob/living/simple_animal/pet/dog/pug", "/mob/living/simple_animal/hostile/bear", "/mob/living/simple_animal/hostile/poison/bees", "/mob/living/simple_animal/hostile/carp"];

export class Relic extends Item {
  override type = "/obj/item/relic";
  realName = "defined object";
  revealed = false;
  realProc: (typeof RELIC_PROCS)[number] | null = null;
  /** Deciseconds */
  cooldownMax = 60;
  onCooldown = false;
  override initialize() {
    super.initialize();
    this.iconState = pick(["shock_kit", "armor-igniter-analyzer", "infra-igniter0", "infra-igniter1", "radio-multitool", "prox-radio1", "radio-radio", "timer-multitool0", "radio-igniter-tank"]);
    this.realName = `${pick(["broken", "twisted", "spun", "improved", "silly", "regular", "badly made"])} ${pick(["device", "object", "toy", "illegal tech", "weapon"])}`;
  }
  reveal() {
    // Re-rolling relics would be a bit much
    if (this.revealed) return;
    this.revealed = true;
    this.name = this.realName;
    this.cooldownMax = 60 + Math.floor(Math.random() * 241);
    this.realProc = pick([...RELIC_PROCS]);
  }
  override attackSelf(user: Mob) {
    if (!this.revealed || !this.realProc) return user.toChat("<span class='notice'>You aren't quite sure what to do with this yet.</span>");
    if (this.onCooldown) return user.toChat(`<span class='warning'>${e(this.name)} does not react!</span>`);
    if (this.loc !== user) return;
    this.onCooldown = true;
    this[this.realProc](user);
    this.addTimer(() => (this.onCooldown = false), this.cooldownMax);
  }
  warnAdmins(user: Mob, kind: string, priority = true) {
    const t = this.getTurf();
    const msg = `${kind} relic used by ${keyName(user)} in ${areaCoord(t)}`;
    if (priority) messageAdmins(`${kind} relic activated by ${keyName(user)} in ${areaCoord(t)}`);
    log(LogCategory.Game, msg);
    investigateLog(this, msg, InvestigateSubject.Experimentor);
  }
  corgicannon(user: Mob) {
    this.playSound("sound/effects/sparks1.ogg", 25 + Math.floor(Math.random() * 25), true);
    const corgi = world.spawn<Movable>("/mob/living/simple_animal/pet/dog/corgi", user.getTurf()!);
    const targets = [...world.turfsInRange(user.getTurf()!, 10)].filter((t) => !t.density);
    if (targets.length) corgi.throwAt(pick(targets), 10, 3 + Math.floor(Math.random() * 6), user);
    this.addTimer(() => throwSmoke(corgi.getTurf()), 10);
    this.warnAdmins(user, "Corgi Cannon", false);
  }
  clean(user: Mob) {
    this.playSound("sound/effects/sparks1.ogg", 25 + Math.floor(Math.random() * 25), true);
    if (typeExists("/obj/item/grenade/chem_grenade/cleaner")) world.spawn<Grenade>("/obj/item/grenade/chem_grenade/cleaner", user.getTurf()!).detonate();
    this.warnAdmins(user, "Smoke", false);
  }
  flash(user: Mob) {
    this.playSound("sound/effects/sparks1.ogg", 25 + Math.floor(Math.random() * 25), true);
    world.spawn<Grenade>("/obj/item/grenade/flashbang", user.getTurf()!).detonate();
    this.warnAdmins(user, "Flash");
  }
  petSpray(user: Mob) {
    const msg = `<span class='danger'>${e(this.name)} begins to shake, and in the distance the sound of rampaging animals arises!</span>`;
    this.visibleMessage(msg);
    user.toChat(msg);
    const n = 1 + Math.floor(Math.random() * 25);
    for (let i = 1; i < n; i++) world.spawn(pick(PET_SPRAY), this.getTurf()!);
    this.warnAdmins(user, "Mass Mob Spawn");
    if (prob(60)) {
      user.toChat(`<span class='warning'>${e(this.name)} falls apart!</span>`);
      this.qdel();
    }
  }
  rapidDupe(user: Mob) {
    this.audibleMessage(`${e(this.name)} emits a loud pop!`);
    const max = 5 + Math.floor(Math.random() * 6);
    const t = this.getTurf()!;
    const targets = [...world.turfsInRange(t, 7)].filter((x) => !x.density);
    for (let i = 1; i < max; i++) {
      const r = world.spawn<Relic>(this.type, t);
      Object.assign(r, { name: this.name, desc: this.desc, realName: this.realName, realProc: this.realProc, revealed: true });
      if (targets.length) r.throwAt(pick(targets), 10, 1, user);
      r.addTimer(() => r.qdel(), 10 + Math.floor(Math.random() * 90));
    }
    this.warnAdmins(user, "Rapid duplicator", false);
  }
  explode(user: Mob) {
    user.toChat(`<span class='danger'>${e(this.name)} begins to heat up!</span>`);
    this.addTimer(() => {
      if (this.loc !== user) return;
      this.visibleMessage(`<span class='notice'>${e(this.name)}'s top opens, releasing a powerful blast!</span>`);
      const r = () => 1 + Math.floor(Math.random() * 5);
      explosion(user, 0, r(), r(), r());
      this.warnAdmins(user, "Explosion");
      this.qdel();
    }, 35 + Math.floor(Math.random() * 66));
  }
  teleport(user: Mob) {
    user.toChat(`<span class='notice'>${e(this.name)} begins to vibrate!</span>`);
    this.addTimer(() => {
      const t = user.getTurf();
      // Not from CentCom: nuke ops would bring it back and loot the ERT area
      if (this.loc !== user || !t || world.level(t.z)?.trait === "centcom") return;
      this.visibleMessage(`<span class='notice'>${e(this.name)} twists and bends, relocating itself!</span>`);
      throwSmoke(t);
      doTeleport(user, t, { precision: 8, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
      throwSmoke(user.getTurf());
      this.warnAdmins(user, "Teleport", false);
    }, 10 + Math.floor(Math.random() * 21));
  }
}

registerType("/obj/machinery/rnd/experimentor", Experimentor);
registerType("/obj/item/relic", Relic);
