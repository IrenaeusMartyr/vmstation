// The seed extractor, from modules/hydroponics/seed_extractor.dm, and the portable seed extractor's
// "Activate Seed Extraction" from objects/items/storage/bags.dm.
// Produce goes in and comes out as seeds (1-4, times the manipulator rating). Seeds are stored and listed in
// piles of identical stats, and vended one at a time.
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Machinery } from "../machinery/machinery";
import { componentParts } from "../machinery/construction";
import { updateUIs, type UIHost } from "../ui";
import { Seed, seedify } from "./seeds";
import { addVerb } from "../verbs";

interface SeedPile {
  name: string;
  lifespan: number;
  endurance: number;
  maturation: number;
  production: number;
  yield: number;
  potency: number;
  amount: number;
}
const sameStats = (O: Seed, N: SeedPile) => O.plantname === N.name && O.lifespan === N.lifespan && O.endurance === N.endurance && O.maturation === N.maturation && O.production === N.production && O.yield === N.yield && O.potency === N.potency;

export class SeedExtractor extends Machinery implements UIHost {
  override type = "/obj/machinery/seed_extractor";
  uiKind = "browse";
  uiSize: [number, number] = [700, 400];
  piles: SeedPile[] = [];
  maxSeeds = 1000;
  seedMultiplier = 1;
  override initialize() {
    super.initialize();
    this.refreshParts();
  }
  refreshParts() {
    for (const B of componentParts(this)) {
      const rating = Number(initial(B.type, "rating")) || 1;
      if (B.isType("/obj/item/stock_parts/matter_bin")) this.maxSeeds = 1000 * rating;
      else if (B.isType("/obj/item/stock_parts/manipulator")) this.seedMultiplier = rating;
    }
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (user.adjacent(this) || user.isType("/mob/dead/observer")) l.push(`<span class='notice'>The status display reads: Extracting <b>${this.seedMultiplier}</b> seed(s) per piece of produce.<br>Machine can store up to <b>${this.maxSeeds}%</b> seeds.</span>`);
    return l;
  }
  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O.isType("/obj/item/storage/bag/plants")) {
      let loaded = 0;
      for (const G of [...O.contents]) {
        if (!(G instanceof Seed)) continue;
        if (this.contents.length >= this.maxSeeds) break;
        loaded++;
        this.addSeed(G, user);
      }
      user.toChat(loaded ? `<span class='notice'>You put as many seeds from the ${e(O.name)} into ${e(this.name)} as you can.</span>` : `<span class='notice'>There are no seeds in the ${e(O.name)}.</span>`);
      return true;
    }
    if (seedify(O, -1, this, user)) {
      user.toChat("<span class='notice'>You extract some seeds.</span>");
      return true;
    }
    if (O instanceof Seed) {
      if (this.addSeed(O, user)) {
        user.toChat(`<span class='notice'>You add ${e(O.name)} to ${e(this.name)}.</span>`);
        updateUIs(this);
      }
      return true;
    }
    if (user.intent !== Intent.Harm) {
      user.toChat(`<span class='warning'>You can't extract any seeds from the ${e(O.name)}!</span>`);
      return true;
    }
    return super.attackBy(O, user, params);
  }
  /** add_seed() */
  addSeed(O: Seed, user: Mob | null): boolean {
    if (this.contents.length >= 999) {
      user?.toChat(`<span class='notice'>The ${e(this.name)} is full.</span>`);
      return false;
    }
    const holder = O.loc as (Item & { storageRemove?(i: Item, to: unknown): boolean }) | Mob | null;
    if (holder && "unequip" in holder) {
      if (!holder.unequip(O, true)) return false;
    }
    O.forceMove(this);
    const pile = this.piles.find((N) => sameStats(O, N));
    if (pile) pile.amount++;
    else this.piles.push({ name: O.plantname, lifespan: O.lifespan, endurance: O.endurance, maturation: O.maturation, production: O.production, yield: O.yield, potency: O.potency, amount: 1 });
    return true;
  }
  override attackHand(user: Mob) {
    if (this.stat) return false;
    return super.attackHand(user);
  }
  uiData() {
    let dat = "<b>Stored seeds:</b><br>";
    if (!this.contents.length) dat += "<font color='red'>No seeds</font>";
    else {
      dat += "<table cellpadding='3' style='text-align:center;'><tr><td>Name</td><td>Lifespan</td><td>Endurance</td><td>Maturation</td><td>Production</td><td>Yield</td><td>Potency</td><td>Stock</td></tr>";
      this.piles.forEach((O, i) => {
        dat += `<tr><td>${e(O.name)}</td><td>${O.lifespan}</td><td>${O.endurance}</td><td>${O.maturation}</td><td>${O.production}</td><td>${O.yield}</td><td>${O.potency}</td><td>`;
        dat += `<a href='#' data-act='vend' data-p='${e(JSON.stringify({ i }))}'>Vend</a> (${O.amount} left)</td></tr>`;
      });
      dat += "</table>";
    }
    return { html: dat };
  }
  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "vend") return false;
    const N = this.piles[Number(params.i)];
    if (!N || N.amount <= 0) return false;
    N.amount = Math.max(N.amount - 1, 0);
    if (N.amount <= 0) this.piles.splice(this.piles.indexOf(N), 1);
    const O = this.contents.find((c): c is Seed => c instanceof Seed && sameStats(c, N));
    O?.forceMove(this.getTurf());
    return true;
  }
}

/** bags.dm portaseeder: every piece of produce inside becomes one seed */
export function portaseederExtract(bag: Item) {
  for (const O of [...bag.contents]) if (O instanceof Item) seedify(O, 1);
}
const heldPortaseeder = (m: Mob | null) => m?.held.find((i): i is Item => !!i && i.isType("/obj/item/storage/bag/plants/portaseeder")) ?? null;
addVerb({
  name: "portaseeder",
  label: "Activate Seed Extraction",
  category: "Object",
  available: (p) => !!heldPortaseeder(p.mob),
  run: (p) => {
    const bag = heldPortaseeder(p.mob);
    if (!bag || p.mob?.incapacitated()) return;
    portaseederExtract(bag);
  },
});

registerType("/obj/machinery/seed_extractor", SeedExtractor);
