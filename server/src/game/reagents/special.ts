// The "special" chemical reactions: the ones with no result reagent because the original did something in
// on_reaction() instead. Explosions, smoke, foam, flashes, EMPs, vortexes, and the ones that spit out items
// (dough, cheese, gold bars, soap...). Hand ported from modules/reagents/chemistry/recipes/*.dm
import { ChemSmokeSpread, SmokeSpread } from "../effects/smoke";
import { world } from "../../engine/world";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { Movable } from "../../engine/movable";
import type { Reagents, Reaction } from "./holder";
import { Living } from "../mobs/living";
import { explosion } from "../explosion";
import { settings } from "../../config";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";
import { Carbon } from "../mobs/human";
import { doSparks } from "../effects/effects";

/** Reaction id (path tail) -> [item path, how many per reaction unit] */
const MAKES_ITEMS: Record<string, [string, number]> = {
  dough: ["/obj/item/reagent_containers/food/snacks/dough", 1],
  cakebatter: ["/obj/item/reagent_containers/food/snacks/cakebatter", 1],
  "cakebatter/vegan": ["/obj/item/reagent_containers/food/snacks/cakebatter", 1],
  cheesewheel: ["/obj/item/reagent_containers/food/snacks/store/cheesewheel", 1],
  chocolate_bar: ["/obj/item/reagent_containers/food/snacks/chocolatebar", 1],
  chocolate_bar2: ["/obj/item/reagent_containers/food/snacks/chocolatebar", 1],
  goldsolidification: ["/obj/item/stack/sheet/mineral/gold", 1],
  plasmasolidification: ["/obj/item/stack/sheet/mineral/plasma", 1],
  plastic_polymers: ["/obj/item/stack/sheet/plastic", 10],
  soapification: ["/obj/item/soap/homemade", 1],
  // Ash and water make soap too (tgstation PR #27761, the dwarfs' soap)
  "soapification/two": ["/obj/item/soap/homemade", 1],
  candlefication: ["/obj/item/candle", 1],
  meatification: ["/obj/item/reagent_containers/food/snacks/meat/slab/meatproduct", 1],
  synthmeat: ["/obj/item/reagent_containers/food/snacks/meat/slab/synthmeat", 1],
  tofu: ["/obj/item/reagent_containers/food/snacks/tofu", 1],
  ricebowl: ["/obj/item/reagent_containers/food/snacks/salad/ricebowl", 1],
  imitationcarpmeat: ["/obj/item/reagent_containers/food/snacks/carpmeat/imitation", 1],
  corgium: ["/mob/living/simple_animal/pet/dog/corgi", 1],
};

function turfOf(holder: Reagents): Turf | null {
  return holder.owner?.getTurf() ?? null;
}

/** Spread the holder's reagents onto everyone near (smoke and foam both do this) */
export function dose(holder: Reagents, t: Turf, range: number, verb: string) {
  const victims = world.mobsInView(t, range).filter((m): m is Living => m instanceof Living);
  if (!victims.length || holder.total <= 0) return;
  const share = holder.total / (victims.length + 1);
  for (const m of victims) {
    const r = (m as unknown as { reagents?: Reagents }).reagents;
    if (r) holder.transferTo(r, Math.min(share, 10));
    m.toChat(`<span class='warning'>You ${verb}!</span>`);
  }
}

/** smoke_spread/chem: a spreading smoke carrying a copy of the holder's reagents (effects/smoke.ts) */
export function chemSmokeSpread(t: Turf, holder: Reagents, amount: number) {
  new ChemSmokeSpread().setUpChem(holder, Math.max(0, amount), t).start();
}

/** A short-lived visual effect cloud */
export function cloud(t: Turf, range: number, path: string, seconds: number) {
  if (!typeExists(path)) return;
  // Smoke is a real smoke spread, with its own lifetime
  if (path.startsWith("/obj/effect/particle_effect/smoke")) return void new SmokeSpread(path).setUp(range, t).start();
  for (const n of world.turfsInRange(t, range)) {
    if (n.density) continue;
    const e = world.spawn(path, n);
    setTimeout(() => e.destroyed || e.qdel(), seconds * 1000);
  }
}

world.events.on("reaction", (holder: Reagents, rx: Reaction, mult: number) => {
  const id = rx.path.replace("/datum/chemical_reaction/", "");
  const t = turfOf(holder);
  if (!t) return;

  // ---- things that pop out of the beaker ----
  const item = MAKES_ITEMS[id];
  if (item && typeExists(item[0])) {
    const n = Math.max(1, Math.min(20, Math.floor(mult)));
    for (let i = 0; i < n; i++) {
      const it = world.spawn(item[0], t);
      if (item[1] > 1) (it as Atom & { amount?: number }).amount = item[1];
    }
    return;
  }

  // ---- booms ----
  if (id.startsWith("reagent_explosion")) {
    const v = resolvedVars(rx.path);
    if (id.includes("teslium")) {
      // Teslium: lightning instead of a boom
      for (const m of world.mobsInView(t, 3)) if (m instanceof Living) {
        m.adjustFireLoss(Math.min(40, mult * 2));
        m.knockdown(40);
        m.toChat("<span class='danger'>You get zapped by a bolt of lightning!</span>");
      }
      return;
    }
    const power = Number(v.modifier ?? 0) + Math.round(mult / Math.max(1, Number(v.strengthdiv ?? 10)));
    if (power <= 0) return;
    const cap = settings.game.bombCap;
    const dev = Math.min(cap.devastation, Math.floor(power / 40));
    const heavy = Math.min(cap.heavy, Math.floor(power / 20));
    const light = Math.min(cap.light, Math.max(1, Math.floor(power / 10)));
    log(LogCategory.Attack, `chemical explosion (${id}) power ${power} at ${t.x},${t.y},${t.z}`);
    holder.clear();
    explosion(t, dev, heavy, light, Math.min(cap.flash, light + 2));
    return;
  }

  switch (id) {
    case "smoke_powder":
    case "smoke_powder_smoke": {
      // smoke_powder makes three units a reaction and is stopped by a stabilizing agent; heating it smokes regardless
      if (id === "smoke_powder" && holder.has("/datum/reagent/stabilizing_agent")) return;
      const created = id === "smoke_powder" ? mult * 3 : mult;
      if (id === "smoke_powder") holder.remove("/datum/reagent/smoke_powder", created * 3);
      const smokeRadius = Math.round(id === "smoke_powder" ? Math.sqrt(created * 1.5) : Math.sqrt(created / 2));
      const S = new ChemSmokeSpread();
      S.attach(t);
      world.playSound(t, "sound/effects/smoke.ogg", 50, true, -3);
      S.setUpChem(holder, smokeRadius, t, false);
      S.start();
      if (holder.owner) holder.clear();
      return;
    }
    case "foam":
    case "smart_foam": {
      const range = Math.max(1, Math.min(4, Math.round(mult / 10)));
      t.visibleMessage("<span class='warning'>The solution spews out foam!</span>");
      cloud(t, range, "/obj/effect/particle_effect/foam", 8);
      dose(holder, t, range, "get covered in foam");
      for (const m of world.mobsInView(t, range)) if (m instanceof Living) m.extinguish();
      return;
    }
    case "ironfoam":
    case "metalfoam": {
      const range = Math.max(1, Math.min(3, Math.round(mult / 15)));
      t.visibleMessage("<span class='warning'>The solution spews out a metallic foam!</span>");
      for (const n of world.turfsInRange(t, range)) if (!n.density && n !== t && typeExists("/obj/structure/foamedmetal")) world.spawn("/obj/structure/foamedmetal", n);
      return;
    }
    case "flash_powder_flash": {
      doSparks(2, t);
      const range = mult / 10;
      for (const C of world.mobsInView(t, Math.floor(range))) {
        if (!(C instanceof Carbon) || !C.flashAct()) continue;
        if (Math.max(Math.abs(C.x - t.x), Math.abs(C.y - t.y)) < 4) C.paralyze(60);
        else C.stun(100);
      }
      return;
    }
    case "sonic_powder_deafen": {
      t.playSound("sound/effects/bang.ogg", 25, true);
      for (const C of world.mobsInView(t, Math.floor(mult / 10))) if (C instanceof Carbon) C.soundbangAct(1, 100, rand(0, 5));
      return;
    }
    case "emp_pulse": {
      const range = Math.max(1, Math.min(8, Math.round(mult / 12)));
      for (const n of world.turfsInRange(t, range)) for (const c of n.contents) c.empAct(Math.max(1, Math.min(2, Math.round(Math.hypot(n.x - t.x, n.y - t.y) / range) + 1)));
      t.visibleMessage("<span class='danger'>The solution releases an electromagnetic pulse!</span>");
      return;
    }
    case "sorium_vortex":
    case "ldm_vortex": {
      // Sorium pushes everything away, liquid dark matter pulls it in
      const pull = id === "ldm_vortex";
      for (const n of world.turfsInRange(t, 4)) for (const c of [...n.contents]) {
        if (!(c instanceof Movable) || c.anchored) continue;
        const dx = Math.sign(n.x - t.x) * (pull ? -1 : 1);
        const dy = Math.sign(n.y - t.y) * (pull ? -1 : 1);
        const dest = world.turfAt(n.x + dx * 2, n.y + dy * 2, n.z);
        if (dest && !dest.density) c.forceMove(dest);
      }
      return;
    }
    case "life":
    case "life_friendly": {
      const pool = id === "life" ? ["/mob/living/simple_animal/hostile/carp", "/mob/living/simple_animal/hostile/bear", "/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/mouse"] : ["/mob/living/simple_animal/pet/dog/corgi", "/mob/living/simple_animal/chicken", "/mob/living/simple_animal/mouse", "/mob/living/simple_animal/pet/cat"];
      const n = Math.max(1, Math.min(5, Math.round(mult / 10)));
      for (let i = 0; i < n; i++) {
        const p = pick(pool);
        if (typeExists(p)) world.spawn(p, t);
      }
      t.visibleMessage("<span class='warning'>The solution bubbles and something crawls out!</span>");
      return;
    }
    case "beesplosion": {
      for (let i = 0; i < Math.max(1, Math.min(6, Math.round(mult / 10))); i++) if (typeExists("/mob/living/simple_animal/hostile/poison/bees")) world.spawn("/mob/living/simple_animal/hostile/poison/bees", t);
      t.visibleMessage("<span class='danger'>The solution bubbles and BEES burst out!</span>");
      return;
    }
  }
});

