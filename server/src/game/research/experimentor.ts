// The E.X.P.E.R.I-MENTOR and the strange objects it reveals, against modules/research/experimentor.dm: each machine
// rolls every item type's secret reaction to one of six experiments when it's built (the right one boosts the linked
// console's techweb), a list of malfunctions per experiment that better parts make rarer, the critical items that do
// something special, and the global malfunctions that steal Ian or Runtime.
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { globalProc } from "../../engine/datum";
import { isSubtype, resolvedVars, subtypesOf } from "../../engine/typetree";
import { componentParts } from "../machinery/construction";
import { closeUIFor, openUI, type UIHost } from "../ui";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { ReagentContainer } from "../reagents/containers";
import { SmokeSpread, ChemSmokeSpread } from "../effects/smoke";
import { explosion, empulse } from "../explosion";
import { radiationPulse } from "../radiation";
import { airOf, airUpdate } from "../atmos/air";
import { fireProjectile, Grenade } from "../combat/weapons";
import { ChemGrenade } from "../combat/chem_grenades";
import { doTeleport, TELEPORT_CHANNEL_BLUESPACE } from "../effects/teleport";
import { isCentcomLevel } from "../levels";
import { SSresearch, techwebItemBoostCheck, type Techweb } from "./techweb";
import { RndMachine } from "./rdmachines";
import type { Production } from "./production";
import { log, LogCategory } from "../../log";
import { messageAdmins } from "../announce";
import { investigateLog, InvestigateSubject, keyName, areaCoord } from "../investigate";
import { pick, pickWeight, prob, rand } from "../util";

const e = escapeHtml;

export enum Scantype {
  Poke = 1,
  Irradiate = 2,
  Gas = 3,
  Heat = 4,
  Cold = 5,
  Obliterate = 6,
  Discover = 7,
}
/** FAIL: the item didn't react to that experiment */
export const FAIL = 8;
const EFFECT_PROB_VERYLOW = 20;
const EFFECT_PROB_LOW = 35;
const EFFECT_PROB_MEDIUM = 50;
const EFFECT_PROB_VERYHIGH = 95;
const EXPERIMENTS = [Scantype.Poke, Scantype.Irradiate, Scantype.Gas, Scantype.Heat, Scantype.Cold, Scantype.Obliterate];
/** Items that can cause critical reactions */
const CRITICAL_ITEMS = ["/obj/item/construction/rcd", "/obj/item/grenade", "/obj/item/aicard", "/obj/item/storage/backpack/holding", "/obj/item/slime_extract", "/obj/item/onetankbomb", "/obj/item/transfer_valve"];
/** Items that won't be produced */
const BANNED_ITEMS = ["/obj/item/stock_parts/cell/infinite", "/obj/item/grenade/chem_grenade/tuberculosis"];
const BODY_ZONES = ["head", "chest", "groin"];

/** ispath(): the type or one of its subtypes */
const isPath = (p: string, base: string) => p === base || isSubtype(p, base);

export class Experimentor extends RndMachine implements UIHost {
  override type = "/obj/machinery/rnd/experimentor";
  recentlyExperimented = false;
  trackedIan: Mob | null = null;
  trackedRuntime: Mob | null = null;
  /** Malfunctions get rarer by this many percent */
  badThingCoeff = 0;
  /** Milliseconds between experiments */
  resetTime = 1500;
  cloneMode = false;
  /** Each item type's secret reaction */
  readonly itemReactions = new Map<string, number>();
  /** Valid items for special reactions like transforming, by weight */
  readonly validItems: Record<string, number> = {};
  uiKind = "browse";
  uiSize: [number, number] = [700, 400];

  /** SetTypeReactions() */
  private setTypeReactions() {
    for (const I of ["/obj/item", ...subtypesOf("/obj/item")]) {
      this.itemReactions.set(I, isPath(I, "/obj/item/relic") ? Scantype.Discover : pick(EXPERIMENTS));
      if (BANNED_ITEMS.some((b) => isPath(I, b))) continue;
      // check it's an actual usable item, in a hacky way
      const usable = (resolvedVars(I) as { iconState?: string | null }).iconState != null;
      if ((isPath(I, "/obj/item/stock_parts") || isPath(I, "/obj/item/grenade/chem_grenade") || isPath(I, "/obj/item/kitchen")) && usable) this.validItems[I] = (this.validItems[I] ?? 0) + 15;
      if (isPath(I, "/obj/item/reagent_containers/food") && usable) this.validItems[I] = (this.validItems[I] ?? 0) + rand(1, 4);
    }
  }

  override initialize() {
    super.initialize();
    const living = [...world.mobs].filter((m) => m instanceof Living);
    this.trackedIan = living.find((m) => m.isType("/mob/living/simple_animal/pet/dog/corgi/Ian")) ?? null;
    this.trackedRuntime = living.find((m) => m.isType("/mob/living/simple_animal/pet/cat/Runtime")) ?? null;
    this.setTypeReactions();
  }

  /** RefreshParts(): adds onto what it had, every time */
  refreshParts() {
    const parts = componentParts(this);
    const rating = (i: Item) => Number(resolvedVars(i.type).rating ?? 1) || 1;
    for (const M of parts) if (M.isType("/obj/item/stock_parts/manipulator") && this.resetTime > 0 && this.resetTime - rating(M) >= 100) this.resetTime -= rating(M);
    for (const M of parts) if (M.isType("/obj/item/stock_parts/scanning_module")) this.badThingCoeff += rating(M) * 2;
    for (const M of parts) if (M.isType("/obj/item/stock_parts/micro_laser")) this.badThingCoeff += rating(M);
  }

  override examine(user: Mob) {
    const out = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) user.toChat(`<span class='notice'>The status display reads: Malfunction probability reduced by <b>${this.badThingCoeff}%</b>.<br>Cooldown interval between experiments at <b>${this.resetTime / 1000}</b> seconds.</span>`);
    return out;
  }

  /** checkCircumstances(): only "made" bombs. Nothing calls it */
  checkCircumstances(O: Item) {
    if (O.isType("/obj/item/transfer_valve")) {
      const T = O as Item & { tankOne?: unknown; tankTwo?: unknown; attachedDevice?: unknown };
      if (!T.tankOne || !T.tankTwo || !T.attachedDevice) return false;
    }
    return true;
  }

  /** Insert_Item(): anything, off harm intent */
  override insertItem(O: Item, user: Mob) {
    if (user.intent === Intent.Harm) return false;
    if (!this.isInsertionReady(user)) return true;
    if (!user.transferItemTo(O, this)) return true;
    this.loadedItem = O;
    user.toChat(`<span class='notice'>You add ${e(O.name)} to the machine.</span>`);
    this.flick("h_lathe_load");
    return true;
  }

  /** default_deconstruction_crowbar(): the item comes out first, crowbar or not */
  override defaultDeconstructionCrowbar(user: Mob, O: Item) {
    this.ejectItem();
    return super.defaultDeconstructionCrowbar(user, O);
  }

  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }

  private link(label: string, params: Record<string, unknown>) {
    return `<a href='#' data-act='topic' data-p='${e(JSON.stringify(params))}'>${label}</A>`;
  }

  uiData() {
    const dat = ["<center>"];
    if (!this.linkedConsole) dat.push(`<b>${this.link("Scan for R&D Console", { function: "search" })}</b>`);
    const item = this.loadedItem;
    if (item) {
      dat.push(`<b>Loaded Item:</b> ${e(item.name)}`);
      const test = (label: string, n: Scantype) => `<b>${this.link(label, { item: item.id, function: String(n) })}</b>`;
      dat.push(`<div>Available tests:${test("Poke", Scantype.Poke)}<br>${test("Irradiate", Scantype.Irradiate)}<br>${test("Gas", Scantype.Gas)}<br>${test("Burn", Scantype.Heat)}<br>${test("Freeze", Scantype.Cold)}<br>${test("Destroy", Scantype.Obliterate)}</div>`);
      if (item.isType("/obj/item/relic")) dat.push(test("Discover", Scantype.Discover));
      dat.push(`<b>${this.link("Eject", { function: "eject" })}`);
      // the boost check of the machine itself, not the item
      const listin = techwebItemBoostCheck(this.type);
      if (listin) {
        const output = ["<b><font color='purple'>Research Boost Data:</font></b>"];
        const res = ["<b><font color='blue'>Already researched:</font></b>"];
        const boosted = ["<b><font color='red'>Already boosted:</font></b>"];
        const sci = SSresearch.scienceTech;
        for (const nodeId of listin.keys()) {
          const N = SSresearch.techwebNodeById(nodeId);
          // listin[N] indexes by the node, not its id: nothing
          const str = `<b>${e(N.displayName)}</b>: points.</b>`;
          if (sci.researchedNodes.has(N.id!)) res.push(str);
          else if (sci.boostedNodes.has(N.id!)) boosted.push(str);
          // JOY OF DISCOVERY!
          if (sci.visibleNodes.has(N.id!)) output.push(str);
        }
        output.push(...boosted, ...res);
        dat.push(...output);
      }
    } else dat.push("<b>Nothing loaded.</b>");
    dat.push(this.link("Refresh", { function: "refresh" }));
    dat.push(`${this.link("Close", { close: 1 })}</center>`);
    return { html: dat.join("<br>") };
  }

  uiAct(user: Mob, action: string, ls: Record<string, unknown>) {
    if (action !== "topic") return false;
    // a Topic that stops part way (a runtime) doesn't refresh the window
    if (this.topic(user, ls)) this.updateUsrDialog();
    return true;
  }

  /** Topic(): false where the original returns early or runs into a runtime */
  topic(usr: Mob, ls: Record<string, unknown>): boolean {
    const scantype = ls.function === undefined ? null : String(ls.function);
    const process = this.contents.find((c) => String(c.id) === String(ls.item)) as Item | undefined;
    if (ls.close) {
      closeUIFor(usr, this);
      return false;
    }
    if (scantype === "search") {
      const D = world.oview(this, 3).find((a) => a.isType("/obj/machinery/computer/rdconsole"));
      if (D) this.linkedConsole = D as unknown as RndMachine["linkedConsole"];
    } else if (scantype === "eject") this.ejectItem();
    else if (scantype === "refresh") this.updateUsrDialog();
    else if (this.recentlyExperimented) usr.toChat(`<span class='warning'>${e(this.name)} has been used too recently!</span>`);
    else if (!this.loadedItem) usr.toChat(`<span class='warning'>${e(this.name)} is not currently loaded!</span>`);
    // Interface exploit protection (such as hrefs or swapping items with interface set to old item)
    else if (!process || process !== this.loadedItem) usr.toChat(`<span class='danger'>Interface failure detected in ${e(this.name)}. Please try again.</span>`);
    else {
      const dotype = text2num(scantype) === Scantype.Discover ? Scantype.Discover : this.matchReaction(process, scantype);
      if (!this.experiment(dotype, process, usr)) return false;
      this.usePowerOnce(750);
      if (dotype !== FAIL) {
        // pickweight() of node ids to point lists: any list for a weight is a type mismatch, and the Topic stops there
        const nodes = techwebItemBoostCheck(process.type);
        let total = 0;
        for (const [id, w] of nodes ?? []) {
          if (w) return false;
          nodes!.set(id, 1 as never); // if(!L[item]) L[item] = 1, in the shared list
          total += 1;
        }
        let picked: string | null = null;
        let r = rand(1, total);
        for (const id of nodes?.keys() ?? []) {
          r -= 1;
          if (r <= 0) {
            picked = id;
            break;
          }
        }
        const console = this.linkedConsole as (RndMachine["linkedConsole"] & { storedResearch: Techweb }) | null;
        if (console) console.storedResearch.boostWithPath(SSresearch.techwebNodeById(picked ?? ""), process.type);
      }
    }
    return true;
  }

  /** matchReaction() */
  matchReaction(D: Item | null, reaction: string | null) {
    if (!D || !this.itemReactions.has(D.type)) return FAIL;
    const tor = this.itemReactions.get(D.type)!;
    return tor === text2num(reaction) ? tor : FAIL;
  }

  /** get_turf(pick(view(1, src))): any atom in sight a step away, our own turf included */
  private aroundTurf() {
    return pick([this, ...world.oview(this, 1)]).getTurf();
  }
  /** get_turf(pick(oview(1, src))) */
  private oviewTurf() {
    return pick(world.oview(this, 1)).getTurf();
  }

  /** ejectItem(): drops the loaded item next to us (or deletes it), or spits out a copy in clone mode */
  ejectItem(del = false) {
    const item = this.loadedItem;
    if (!item) return;
    if (this.cloneMode) {
      this.visibleMessage(`<span class='notice'>A duplicate ${e(item.name)} pops out!</span>`);
      world.spawn(item.type, this.oviewTurf());
      this.cloneMode = false;
      return;
    }
    // Failsafe to prevent the object being lost in the void forever
    const dropturf = this.aroundTurf() ?? this.getTurf();
    item.forceMove(dropturf);
    if (del) item.qdel();
    this.loadedItem = null;
  }

  /** throwSmoke() */
  private throwSmoke(where: Atom | null) {
    new SmokeSpread().setUp(0, where).start();
  }

  /** A chem smoke of fifty units of one reagent, silent */
  private chemSmoke(chem: string) {
    const R = new Reagents(50, this);
    R.add(chem, 50);
    new ChemSmokeSpread().setUpChem(R, 0, this, true).start();
    this.playSound("sound/effects/smoke.ogg", 50, true, -3);
  }

  private livingIn(atoms: Atom[]) {
    return atoms.filter((m): m is Living => m instanceof Living);
  }

  /** Heats or chills a quarter of the air here by some energy, then merges it back */
  private leakAir(change: (temperature: number, heatCapacity: number) => number) {
    const env = airOf(this.getTurf());
    if (!env) return;
    const removed = env.remove(0.25 * env.totalMoles());
    if (removed) {
      let heatCapacity = removed.heatCapacity();
      if (!heatCapacity) heatCapacity = 1;
      removed.temperature = change(removed.temperature, heatCapacity);
    }
    env.merge(removed);
    airUpdate(this);
  }

  /** experiment(): false where a runtime stops it, the cooldown never ending */
  experiment(exp: number, expOn: Item, usr: Mob): boolean {
    this.recentlyExperimented = true;
    this.iconState = "h_lathe_wloop";
    const criticalReaction = CRITICAL_ITEMS.some((c) => expOn.isType(c));
    const src = e(this.name);
    const name = e(expOn.name);
    if (exp === Scantype.Poke) {
      this.visibleMessage(`${src} prods at ${name} with mechanical arms.`);
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`${name} is gripped in just the right way, enhancing its focus.`);
        this.badThingCoeff++;
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} malfunctions and destroys ${name}, lashing its arms out at nearby people!</span>`);
        for (const m of this.livingIn(world.oview(this, 1))) {
          m.applyDamage(15, "brute", pick(BODY_ZONES));
          investigateLog(this, `Experimentor dealt minor brute to ${escapeHtml(m.name)}.`, InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions!</span>`);
        exp = Scantype.Obliterate;
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} malfunctions, throwing the ${name}!</span>`);
        const target = this.livingIn(world.oview(this, 7))[0];
        if (target) {
          const throwing = this.loadedItem;
          investigateLog(this, `Experimentor has thrown ${this.loadedItem?.name ?? ""} at ${keyName(target)}`, InvestigateSubject.Experimentor);
          this.ejectItem();
          throwing?.throwAt(target, 10, 1);
        }
      }
    }
    if (exp === Scantype.Irradiate) {
      this.visibleMessage(`<span class='danger'>${src} reflects radioactive rays at ${name}!</span>`);
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`${name} has activated an unknown subroutine!`);
        this.cloneMode = true;
        investigateLog(this, `Experimentor has made a clone of ${escapeHtml(expOn.name)}`, InvestigateSubject.Experimentor);
        this.ejectItem();
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} malfunctions, melting ${name} and leaking radiation!</span>`);
        radiationPulse(this, 500);
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions, spewing toxic waste!</span>`);
        for (const T of world.oview(this, 1)) {
          if (!T.isTurf() || T.density) continue;
          if (prob(EFFECT_PROB_VERYHIGH) && !T.contents.some((c) => c.isType("/obj/effect/decal/cleanable/greenglow"))) {
            const reagentdecal = world.spawn<Atom & { reagents?: Reagents | null }>("/obj/effect/decal/cleanable/greenglow", T as Turf);
            reagentdecal.reagents!.add("/datum/reagent/uranium/radium", 7);
          }
        }
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        const savedName = expOn.name;
        this.ejectItem(true);
        const made = world.spawn<Item>(pickWeight(this.validItems)!, this);
        this.loadedItem = made;
        this.visibleMessage(`<span class='warning'>${src} malfunctions, transforming ${e(savedName)} into ${e(made.name)}!</span>`);
        investigateLog(this, `Experimentor has transformed ${savedName} into ${escapeHtml(made.name)}`, InvestigateSubject.Experimentor);
        if (made instanceof ChemGrenade) made.prime();
        this.ejectItem();
      }
    }
    if (exp === Scantype.Gas) {
      this.visibleMessage(`<span class='warning'>${src} fills its chamber with gas, ${name} included.</span>`);
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`${name} achieves the perfect mix!`);
        world.spawn("/obj/item/stack/sheet/mineral/plasma", this.oviewTurf());
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} destroys ${name}, leaking dangerous gas!</span>`);
        const chosenchem = pick(["/datum/reagent/carbon", "/datum/reagent/uranium/radium", "/datum/reagent/toxin", "/datum/reagent/consumable/condensedcapsaicin", "/datum/reagent/drug/mushroomhallucinogen", "/datum/reagent/drug/space_drugs", "/datum/reagent/consumable/ethanol", "/datum/reagent/consumable/ethanol/beepsky_smash"]);
        investigateLog(this, `Experimentor has released ${chosenchem} smoke.`, InvestigateSubject.Experimentor);
        this.chemSmoke(chosenchem);
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src}'s chemical chamber has sprung a leak!</span>`);
        const chosenchem = pick(["/datum/reagent/mutationtoxin/classic", "/datum/reagent/nanomachines", "/datum/reagent/toxin/acid"]);
        this.chemSmoke(chosenchem);
        this.ejectItem(true);
        this.warnAdmins(usr, `${chosenchem} smoke`);
        investigateLog(this, `Experimentor has released <font color='red'>${chosenchem}</font> smoke!`, InvestigateSubject.Experimentor);
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`${src} malfunctions, spewing harmless gas.`);
        this.throwSmoke(this.loc);
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} melts ${name}, ionizing the air around it!</span>`);
        empulse(this.loc, 4, 6);
        investigateLog(this, "Experimentor has generated an Electromagnetic Pulse.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      }
    }
    if (exp === Scantype.Heat) {
      this.visibleMessage(`${src} raises ${name}'s temperature.`);
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`<span class='warning'>${src}'s emergency coolant system gives off a small ding!</span>`);
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.suspiciousCoffee(pick(["/datum/reagent/toxin/plasma", "/datum/reagent/consumable/capsaicin", "/datum/reagent/consumable/ethanol"]));
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        const start = this.getTurf();
        const M = this.livingIn(world.oview(this, 3))[0];
        const MT = M?.getTurf();
        if (MT && start) {
          this.visibleMessage(`<span class='danger'>${src} dangerously overheats, launching a flaming fuel orb!</span>`);
          investigateLog(this, `Experimentor has launched a <font color='red'>fireball</font> at ${escapeHtml(M.name)}!`, InvestigateSubject.Experimentor);
          fireProjectile("/obj/item/projectile/magic/aoe/fireball", start, MT, null);
        }
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} malfunctions, melting ${name} and releasing a burst of flame!</span>`);
        explosion(this.loc, -1, 0, 0, 0, false, false, 2);
        investigateLog(this, "Experimentor started a fire.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions, melting ${name} and leaking hot air!</span>`);
        this.leakAir((t, hc) => Math.min((t * hc + 100000) / hc, 1000));
        investigateLog(this, "Experimentor has released hot air.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions, activating its emergency coolant systems!</span>`);
        this.throwSmoke(this.loc);
        for (const m of this.livingIn(world.oview(this, 1))) {
          m.applyDamage(5, "burn", pick(BODY_ZONES));
          investigateLog(this, `Experimentor has dealt minor burn damage to ${keyName(m)}`, InvestigateSubject.Experimentor);
        }
        this.ejectItem();
      }
    }
    if (exp === Scantype.Cold) {
      this.visibleMessage(`${src} lowers ${name}'s temperature.`);
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`<span class='warning'>${src}'s emergency coolant system gives off a small ding!</span>`);
        // Ding! Your death coffee is ready!
        this.playSound("sound/machines/ding.ogg", 50, true);
        this.suspiciousCoffee(pick(["/datum/reagent/uranium", "/datum/reagent/consumable/frostoil", "/datum/reagent/medicine/ephedrine"]));
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src} malfunctions, shattering ${name} and releasing a dangerous cloud of coolant!</span>`);
        investigateLog(this, "Experimentor has released frostoil gas.", InvestigateSubject.Experimentor);
        this.chemSmoke("/datum/reagent/consumable/frostoil");
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions, shattering ${name} and leaking cold air!</span>`);
        this.leakAir((t, hc) => (t * hc - 75000) / hc);
        investigateLog(this, "Experimentor has released cold air.", InvestigateSubject.Experimentor);
        this.ejectItem(true);
      } else if (prob(EFFECT_PROB_MEDIUM - this.badThingCoeff)) {
        this.visibleMessage(`<span class='warning'>${src} malfunctions, releasing a flurry of chilly air as ${name} pops out!</span>`);
        this.throwSmoke(this.loc);
        this.ejectItem();
      }
    }
    if (exp === Scantype.Obliterate) {
      this.visibleMessage(`<span class='warning'>${name} activates the crushing mechanism, ${name} is destroyed!</span>`);
      // linked_console.linked_lathe with no console is a runtime
      if (!this.linkedConsole) return false;
      const lathe = this.linkedConsole.linkedLathe as Production | null;
      if (lathe) {
        // the lathe's own container: none while it's on the silo
        const linkedMaterials = lathe.remoteMats.silo ? null : lathe.remoteMats.matContainer;
        for (const [material, n] of Object.entries(expOn.materials ?? {})) {
          if (!linkedMaterials) return false;
          linkedMaterials.insertAmountMat(Math.min(linkedMaterials.maxAmount - linkedMaterials.totalAmount, Number(n)), material);
        }
      }
      if (prob(EFFECT_PROB_LOW) && criticalReaction) {
        this.visibleMessage(`<span class='warning'>${src}'s crushing mechanism slowly and smoothly descends, flattening the ${name}!</span>`);
        world.spawn("/obj/item/stack/sheet/plasteel", this.oviewTurf());
      } else if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src}'s crusher goes way too many levels too high, crushing right through space-time!</span>`);
        this.playSound("sound/effects/supermatter.ogg", 50, true, -3);
        investigateLog(this, "Experimentor has triggered the 'throw things' reaction.", InvestigateSubject.Experimentor);
        for (const AM of this.unanchoredInView()) AM.throwAt(this, 10, 1);
      } else if (prob(EFFECT_PROB_LOW - this.badThingCoeff)) {
        this.visibleMessage(`<span class='danger'>${src}'s crusher goes one level too high, crushing right into space-time!</span>`);
        this.playSound("sound/effects/supermatter.ogg", 50, true, -3);
        investigateLog(this, "Experimentor has triggered the 'minor throw things' reaction.", InvestigateSubject.Experimentor);
        const throwAt = this.unanchoredInView();
        // every one but the last
        for (let counter = 0; counter < throwAt.length - 1; counter++) throwAt[counter].throwAt(pick(throwAt), 10, 1);
      }
      this.ejectItem(true);
    }
    if (exp === FAIL) {
      const a = pick(["rumbles", "shakes", "vibrates", "shudders"]);
      const b = pick(["crushes", "spins", "viscerates", "smashes", "insults"]);
      this.visibleMessage(`<span class='warning'>${name} ${a}, and ${b}, the experiment was a failure.</span>`);
    }
    if (exp === Scantype.Discover) {
      this.visibleMessage(`${src} scans the ${name}, revealing its true nature!`);
      this.playSound("sound/effects/supermatter.ogg", 50, true, -1);
      const R = this.loadedItem;
      // reveal() on anything but a relic (a forged href) is a runtime
      if (!(R instanceof Relic)) return false;
      R.reveal();
      investigateLog(this, `Experimentor has revealed a relic with <span class='danger'>${R.realProc}</span> effect.`, InvestigateSubject.Experimentor);
      this.ejectItem();
    }

    // Global reactions
    if (prob(EFFECT_PROB_VERYLOW - this.badThingCoeff) && this.loadedItem) {
      const globalMalf = rand(1, 100);
      if (globalMalf < 15) {
        this.visibleMessage(`<span class='warning'>${src}'s onboard detection system has malfunctioned!</span>`);
        this.itemReactions.set(expOn.type, pick(EXPERIMENTS));
        this.ejectItem();
      }
      if (globalMalf > 16 && globalMalf < 35) {
        this.visibleMessage(`<span class='warning'>${src} melts ${name}, ian-izing the air around it!</span>`);
        this.throwSmoke(this.loc);
        const ian = this.trackedIan && !this.trackedIan.destroyed ? this.trackedIan : null;
        if (ian) {
          this.throwSmoke(ian.loc);
          ian.forceMove(this.loc);
          // ...if anyone ever fixes it...
          investigateLog(this, "Experimentor has stolen Ian!", InvestigateSubject.Experimentor);
        } else {
          world.spawn("/mob/living/simple_animal/pet/dog/corgi", this.getTurf()!);
          investigateLog(this, "Experimentor has spawned a new corgi.", InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      }
      if (globalMalf > 36 && globalMalf < 50) {
        this.visibleMessage("<span class='warning'>Experimentor draws the life essence of those nearby!</span>");
        for (const m of this.livingIn([this, ...world.oview(this, 4)])) {
          m.toChat(`<span class='danger'>You feel your flesh being torn from you, mists of blood drifting to ${src}!</span>`);
          m.applyDamage(50, "brute", "chest");
          investigateLog(this, `Experimentor has taken 50 brute a blood sacrifice from ${escapeHtml(m.name)}`, InvestigateSubject.Experimentor);
        }
      }
      if (globalMalf > 51 && globalMalf < 75) {
        this.visibleMessage(`<span class='warning'>${src} encounters a run-time error!</span>`);
        this.throwSmoke(this.loc);
        const runtime = this.trackedRuntime && !this.trackedRuntime.destroyed ? this.trackedRuntime : null;
        if (runtime) {
          this.throwSmoke(runtime.loc);
          runtime.forceMove(this.getTurf());
          investigateLog(this, "Experimentor has stolen Runtime!", InvestigateSubject.Experimentor);
        } else {
          world.spawn("/mob/living/simple_animal/pet/cat", this.getTurf()!);
          investigateLog(this, "Experimentor failed to steal runtime, and instead spawned a new cat.", InvestigateSubject.Experimentor);
        }
        this.ejectItem(true);
      }
      if (globalMalf > 76) {
        this.visibleMessage(`<span class='warning'>${src} begins to smoke and hiss, shaking violently!</span>`);
        this.usePowerOnce(500000);
        investigateLog(this, "Experimentor has drained power from its APC", InvestigateSubject.Experimentor);
      }
    }
    this.addTimer(() => this.resetExp(), this.resetTime);
    return true;
  }

  /** reset_exp() */
  resetExp() {
    this.updateIcon();
    this.recentlyExperimented = false;
  }

  override updateIcon() {
    this.iconState = "h_lathe";
  }

  /** warn_admins() */
  warnAdmins(user: Mob, reactionName: string) {
    const T = user.getTurf();
    messageAdmins(`Experimentor reaction: ${reactionName} generated by ${keyName(user)} at ${areaCoord(T)}`);
    log(LogCategory.Game, `Experimentor reaction: ${reactionName} generated by ${keyName(user)} in ${areaCoord(T)}`);
  }

  /** The unanchored movables in oview(7) */
  private unanchoredInView(): Movable[] {
    return world.oview(this, 7).filter((a) => !a.isTurf() && !(a as Movable).anchored) as Movable[];
  }

  /** The coffee of a critical heat or cold reaction */
  private suspiciousCoffee(chosenchem: string) {
    const C = world.spawn<ReagentContainer>("/obj/item/reagent_containers/food/drinks/coffee", this.oviewTurf());
    C.reagents.removeAny(25);
    C.reagents.add(chosenchem, 50);
    C.name = "Cup of Suspicious Liquid";
    C.desc = "It has a large hazard symbol printed on the side in fading ink.";
    investigateLog(this, `Experimentor has made a cup of ${chosenchem} coffee.`, InvestigateSubject.Experimentor);
  }
}

/** text2num(): the leading number of a string, or null */
function text2num(s: string | null): number | null {
  if (s === null) return null;
  const n = parseFloat(s);
  return Number.isNaN(n) ? null : n;
}

// ---- strange objects ----
const RELIC_PROCS = ["teleport", "explode", "rapidDupe", "petSpray", "flash", "clean", "corgicannon"] as const;
const PET_SPRAY = ["/mob/living/simple_animal/parrot", "/mob/living/simple_animal/butterfly", "/mob/living/simple_animal/pet/cat", "/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/crab", "/mob/living/simple_animal/pet/fox", "/mob/living/simple_animal/hostile/lizard", "/mob/living/simple_animal/mouse", "/mob/living/simple_animal/pet/dog/pug", "/mob/living/simple_animal/hostile/bear", "/mob/living/simple_animal/hostile/poison/bees", "/mob/living/simple_animal/hostile/carp"];

export class Relic extends Item {
  override type = "/obj/item/relic";
  realName = "defined object";
  revealed = false;
  realProc: (typeof RELIC_PROCS)[number] | null = null;
  /** Milliseconds */
  cooldownMax = 6000;
  cooldown = false;
  override initialize() {
    super.initialize();
    this.iconState = pick(["shock_kit", "armor-igniter-analyzer", "infra-igniter0", "infra-igniter1", "radio-multitool", "prox-radio1", "radio-radio", "timer-multitool0", "radio-igniter-tank"]);
    this.realName = `${pick(["broken", "twisted", "spun", "improved", "silly", "regular", "badly made"])} ${pick(["device", "object", "toy", "illegal tech", "weapon"])}`;
  }
  reveal() {
    // Re-rolling your relics seems a bit overpowered, yes?
    if (this.revealed) return;
    this.revealed = true;
    this.name = this.realName;
    this.cooldownMax = rand(60, 300) * 100;
    this.realProc = pick([...RELIC_PROCS]);
  }
  override attackSelf(user: Mob) {
    if (!this.revealed) return user.toChat("<span class='notice'>You aren't quite sure what to do with this yet.</span>");
    if (this.cooldown) return user.toChat(`<span class='warning'>${e(this.name)} does not react!</span>`);
    if (this.loc !== user || !this.realProc) return;
    this.cooldown = true;
    this[this.realProc](user);
    this.addTimer(() => (this.cooldown = false), this.cooldownMax);
  }

  /** throwSmoke() */
  private throwSmoke(where: Atom | null) {
    new SmokeSpread().setUp(0, where?.getTurf() ?? null).start();
  }

  corgicannon(user: Mob) {
    this.playSound("sparks", rand(25, 50), true);
    const C = world.spawn<Movable>("/mob/living/simple_animal/pet/dog/corgi", user.getTurf()!);
    C.throwAt(pick(world.oview(user, 10)), 10, rand(3, 8), null, true, false, () => this.throwSmoke(C));
    this.warnAdmins(user, "Corgi Cannon", false);
  }
  clean(user: Mob) {
    this.playSound("sparks", rand(25, 50), true);
    world.spawn<Grenade>("/obj/item/grenade/chem_grenade/cleaner", user.getTurf()!).prime();
    this.warnAdmins(user, "Smoke", false);
  }
  flash(user: Mob) {
    this.playSound("sparks", rand(25, 50), true);
    world.spawn<Grenade>("/obj/item/grenade/flashbang", user.loc as Turf).prime();
    this.warnAdmins(user, "Flash");
  }
  petSpray(user: Mob) {
    const message = `<span class='danger'>${e(this.name)} begins to shake, and in the distance the sound of rampaging animals arises!</span>`;
    this.visibleMessage(message);
    user.toChat(message);
    const animals = rand(1, 25);
    for (let counter = 1; counter < animals; counter++) world.spawn(pick(PET_SPRAY), this.getTurf()!);
    this.warnAdmins(user, "Mass Mob Spawn");
    if (prob(60)) {
      user.toChat(`<span class='warning'>${e(this.name)} falls apart!</span>`);
      this.qdel();
    }
  }
  rapidDupe(user: Mob) {
    this.audibleMessage(`${e(this.name)} emits a loud pop!`);
    const dupes: Relic[] = [];
    const max = rand(5, 10);
    const t = this.getTurf()!;
    for (let counter = 1; counter < max; counter++) {
      const R = world.spawn<Relic>(this.type, t);
      R.name = this.name;
      R.desc = this.desc;
      R.realName = this.realName;
      R.realProc = this.realProc;
      R.revealed = true;
      if (!dupes.includes(R)) dupes.push(R);
      R.throwAt(pick(world.oview(t, 7)), 10, 1);
    }
    // QDEL_LIST_IN
    globalProc.addTimer(() => {
      for (const R of dupes) R.qdel();
    }, rand(10, 100) * 100);
    this.warnAdmins(user, "Rapid duplicator", false);
  }
  explode(user: Mob) {
    user.toChat(`<span class='danger'>${e(this.name)} begins to heat up!</span>`);
    this.addTimer(() => this.doExplode(user), rand(35, 100) * 100);
  }
  private doExplode(user: Mob) {
    if (this.loc !== user) return;
    this.visibleMessage(`<span class='notice'>${e(this.name)}'s top opens, releasing a powerful blast!</span>`);
    // the fifth roll lands on adminlog
    explosion(user.loc, 0, rand(1, 5), rand(1, 5), rand(1, 5), !!rand(1, 5), false, 2);
    this.warnAdmins(user, "Explosion");
    // Comment this line to produce a light grenade (the bomb that keeps on exploding when used)!!
    this.qdel();
  }
  teleport(user: Mob) {
    user.toChat(`<span class='notice'>${e(this.name)} begins to vibrate!</span>`);
    this.addTimer(() => this.doTheTeleport(user), rand(10, 30) * 100);
  }
  private doTheTeleport(user: Mob) {
    const userturf = user.getTurf()!;
    // Because Nuke Ops bringing this back on their shuttle, then looting the ERT area is 2fun4you!
    if (this.loc !== user || isCentcomLevel(userturf.z)) return;
    this.visibleMessage(`<span class='notice'>${e(this.name)} twists and bends, relocating itself!</span>`);
    this.throwSmoke(userturf);
    doTeleport(user, userturf, { precision: 8, asoundin: "sound/effects/phasein.ogg", channel: TELEPORT_CHANNEL_BLUESPACE });
    this.throwSmoke(user.getTurf());
    this.warnAdmins(user, "Teleport", false);
  }
  /** warn_admins(): for truly dangerous relics that may need an admin's attention */
  warnAdmins(user: Mob, relicType: string, priority = true) {
    const T = this.getTurf();
    const logMsg = `${relicType} relic used by ${keyName(user)} in ${areaCoord(T)}`;
    if (priority) messageAdmins(`${relicType} relic activated by ${keyName(user)} in ${areaCoord(T)}`);
    log(LogCategory.Game, logMsg);
    investigateLog(this, logMsg, InvestigateSubject.Experimentor);
  }
}

registerType("/obj/machinery/rnd/experimentor", Experimentor);
registerType("/obj/item/relic", Relic);
