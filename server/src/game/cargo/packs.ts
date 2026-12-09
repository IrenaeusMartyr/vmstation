// Supply packs (modules/cargo/packs.dm): every /datum/supply_pack with a contains list, keyed by its type, with the
// vars straight from the original. generate() makes the crate (a private one when someone paid out of pocket) and
// fill() puts the contents in; the packs that override either have a class of their own below
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import { globalProc } from "../../engine/datum";
import { subtypesOf, resolvedVars, parentOf } from "../../engine/typetree";
import type { Account } from "../economy";
import { Crate, OwnedCrate } from "../objects/crates";
import { PizzaBox, InfinitePizzaBox } from "../kitchen/pizzabox";
import { SimpleAnimal } from "../mobs/simple";
import { ARCADE_PRIZES } from "../machinery/arcade";
import { printCommandReport } from "../machinery/comms";
import { messageAdmins } from "../announce";
import { stationName } from "../station_name";
import { log, LogCategory } from "../../log";
import { pick, pickNTake, pickWeight, prob, rand } from "../util";

/** ADMIN_SPAWNED_1 */
export const ADMIN_SPAWNED_1 = 1 << 1;

/** Extra things vm/station stuffs into original crates (pack path -> item paths) */
export const PACK_EXTRAS: Record<string, string[]> = {};

const typePath = (v: unknown): string | null => (typeof v === "string" ? v : ((v as { $type?: string } | null)?.$type ?? null));

export class SupplyPack {
  name = "Crate";
  group = "";
  hidden = false;
  contraband = false;
  /** Minimum cost, or infinite points are possible */
  cost = 700;
  access = 0;
  accessAny: number[] | null = null;
  contains: string[] = [];
  crateName = "crate";
  desc = "";
  crateType = "/obj/structure/closet/crate";
  /** Should we message admins? */
  dangerous = false;
  /** Event, station goal or admin enabled packs */
  special = false;
  specialEnabled = false;
  /** Only usable by the Bluespace Drop Pod via the express cargo console */
  DropPodOnly = false;
  adminSpawned = false;
  /** Small items can be grouped into a single crate */
  smallItem = false;

  constructor(readonly id: string) {
    const v = resolvedVars(id);
    this.name = String(v.name ?? this.name);
    this.group = String(v.group ?? "");
    this.hidden = !!v.hidden;
    this.contraband = !!v.contraband;
    this.cost = Number(v.cost ?? this.cost);
    this.access = typeof v.access === "number" ? v.access : 0;
    this.accessAny = Array.isArray(v.accessAny) ? (v.accessAny as number[]) : null;
    this.contains = [...(v.contains as unknown[]), ...(PACK_EXTRAS[id] ?? [])].map(typePath).filter((p): p is string => !!p);
    this.crateName = String(v.crateName ?? this.crateName);
    this.desc = typeof v.desc === "string" ? v.desc : "";
    this.crateType = typePath(v.crateType) ?? this.crateType;
    this.dangerous = !!v.dangerous;
    this.special = !!v.special;
    this.specialEnabled = !!v.specialEnabled;
    this.DropPodOnly = !!v.DropPodOnly;
    this.adminSpawned = !!v.adminSpawned;
    this.smallItem = !!v.smallItem;
  }

  /** generate(): a private crate when it was bought out of pocket, the pack's own crate otherwise, then filled */
  generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    let C: Crate;
    if (payingAccount) {
      const O = world.spawn<OwnedCrate>("/obj/structure/closet/crate/secure/owned", A);
      O.buyerAccount = payingAccount;
      C = O;
      C.name = `${this.crateName} - Purchased by ${payingAccount.holder}`;
    } else {
      C = world.spawn<Crate>(this.crateType, A);
      C.name = this.crateName;
    }
    if (this.access) C.reqAccess = [this.access];
    if (this.accessAny) C.reqOneAccess = this.accessAny;
    this.fill(C);
    return C;
  }

  fill(C: Crate): void {
    for (const item of this.contains) {
      const A = world.spawn<Atom>(item, C);
      if (this.adminSpawned) A.flags1 |= ADMIN_SPAWNED_1;
    }
  }
}

/** Ten (or fifteen) picks from the list, rather than the list */
class PickedPack extends SupplyPack {
  protected picks = 10;
  override fill(C: Crate): void {
    for (let i = 0; i < this.picks; i++) world.spawn(pick(this.contains), C);
  }
}
class ChefPack extends PickedPack {
  protected override picks = 15;
}

/** /datum/supply_pack/organic/pizza: one box in a hundred (once a round) is the anomalous one */
class PizzaPack extends SupplyPack {
  private static anomalousBoxProvided = false;
  override fill(C: Crate): void {
    super.fill(C);
    if (PizzaPack.anomalousBoxProvided) return;
    for (const P of C.contents) {
      if (!(P instanceof PizzaBox)) continue;
      // 1% chance for each box, so 4% total chance per order
      if (!prob(1)) continue;
      const fourfiveeight = world.spawn<InfinitePizzaBox>("/obj/item/pizzabox/infinite", C);
      fourfiveeight.boxtag = P.boxtag;
      P.qdel();
      PizzaPack.anomalousBoxProvided = true;
      log(LogCategory.Game, "An anomalous pizza box was provided in a pizza crate at during cargo delivery");
      if (prob(50)) globalProc.addTimer(() => this.anomalousPizzaReport(), rand(300, 1800));
      else messageAdmins("An anomalous pizza box was silently created with no command report in a pizza crate delivery.");
      break;
    }
  }

  private anomalousPizzaReport(): void {
    printCommandReport(`${stationName()}, our anomalous materials divison has reported a missing object that is highly likely to have been sent to your station during a routine cargo delivery. Please search all crates and manifests provided with the delivery and return the object if is located. The object resembles a standard <b>[DATA EXPUNGED]</b> and is to be considered <b>[REDACTED]</b> and returned at your leisure. Note that objects the anomaly produces are specifically attuned exactly to the individual opening the anomaly; regardless of species, the individual will find the object edible and it will taste great according to their personal definitions, which vary significantly based on person and species.`);
  }
}

/** /datum/supply_pack/critter/parrot: four more, and maybe a clock hawk */
class ParrotPack extends SupplyPack {
  override generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    const C = super.generate(A, payingAccount);
    for (let i = 0; i < 4; i++) world.spawn("/mob/living/simple_animal/parrot", C);
    if (prob(1)) world.spawn("/mob/living/simple_animal/parrot/clock_hawk", C);
    return C;
  }
}

/** Butterflies and crabs: forty-nine more */
class SwarmPack extends SupplyPack {
  override generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    const C = super.generate(A, payingAccount);
    const what = this.contains[0];
    for (let i = 0; i < 49; i++) world.spawn(what, C);
    return C;
  }
}

/** /datum/supply_pack/critter/cat: half the time it's Proc */
class CatPack extends SupplyPack {
  override generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    const C = super.generate(A, payingAccount);
    if (prob(50)) {
      C.contents.find((c) => c.isType("/mob/living/simple_animal/pet/cat"))?.qdel();
      world.spawn("/mob/living/simple_animal/pet/cat/Proc", C);
    }
    return C;
  }
}

/** /datum/supply_pack/critter/corgi: half the time a girl is Lisa */
class CorgiPack extends SupplyPack {
  override generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    const C = super.generate(A, payingAccount);
    if (prob(50)) {
      const D = C.contents.find((c): c is SimpleAnimal => c instanceof SimpleAnimal && c.isType("/mob/living/simple_animal/pet/dog/corgi"))!;
      if (D.gender === "female") {
        D.qdel();
        world.spawn("/mob/living/simple_animal/pet/dog/corgi/Lisa", C);
      }
    }
    return C;
  }
}

/** /datum/supply_pack/costumes_toys/randomised: num_contained different things from the list */
class RandomisedPack extends SupplyPack {
  numContained = Number(resolvedVars(this.id).numContained ?? 0);
  override fill(C: Crate): void {
    const L = [...this.contains];
    for (let i = 0; i < this.numContained; i++) {
      const item = pickNTake(L);
      // new null(C) makes nothing
      if (item) world.spawn(item, C);
    }
  }
}

/** /datum/supply_pack/costumes_toys/randomised/toys: arcade prizes or plushies */
class ToysPack extends RandomisedPack {
  override generate(A: Atom | null, payingAccount: Account | null = null): Crate {
    const C = super.generate(A, payingAccount);
    for (let i = 0; i < this.numContained; i++) {
      const theToy = prob(50) ? pickWeight(ARCADE_PRIZES) : pick(subtypesOf("/obj/item/toy/plush"));
      if (theToy) world.spawn(theToy, C);
    }
    return C;
  }
}

/** The packs with overriding procs, by the type that overrides them */
const PACK_CLASSES = new Map<string, new (id: string) => SupplyPack>([
  ["/datum/supply_pack/security/armory/russian", PickedPack],
  ["/datum/supply_pack/medical/supplies", PickedPack],
  ["/datum/supply_pack/organic/randomized/chef", ChefPack],
  ["/datum/supply_pack/organic/pizza", PizzaPack],
  ["/datum/supply_pack/critter/parrot", ParrotPack],
  ["/datum/supply_pack/critter/butterfly", SwarmPack],
  ["/datum/supply_pack/critter/cat", CatPack],
  ["/datum/supply_pack/critter/corgi", CorgiPack],
  ["/datum/supply_pack/critter/crab", SwarmPack],
  ["/datum/supply_pack/costumes_toys/randomised", RandomisedPack],
  ["/datum/supply_pack/costumes_toys/randomised/toys", ToysPack],
]);

function packClass(p: string): new (id: string) => SupplyPack {
  for (let cur: string | null = p; cur; cur = parentOf(cur)) {
    const C = PACK_CLASSES.get(cur);
    if (C) return C;
  }
  return SupplyPack;
}

let packs: Map<string, SupplyPack> | null = null;
/** SSshuttle.supply_packs: every pack that has a contains list, by type */
export function supplyPackMap(): Map<string, SupplyPack> {
  if (packs) return packs;
  packs = new Map();
  for (const p of subtypesOf("/datum/supply_pack")) {
    if (!Array.isArray(resolvedVars(p).contains)) continue;
    const Cls = packClass(p);
    packs.set(p, new Cls(p));
  }
  return packs;
}
export function supplyPacks(): SupplyPack[] {
  return [...supplyPackMap().values()];
}

