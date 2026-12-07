// The pyrotechnics (modules/reagents/chemistry/reagents/pyrotechnic_reagents.dm): thermite, chlorine trifluoride,
// black powder, the fire starters and fire stoppers, the reagents that heat or cool you with your oxygen, and teslium,
// which shocks you from the inside. The flash and smoke powders do their work as reactions (reagents/special.ts).
import { world } from "../../engine/world";
import type { Obj } from "../../engine/obj";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { Reagent, ReagentMethod, registerReagent } from "./reagent";
import type { Living } from "../mobs/living";
import { Carbon, Human } from "../mobs/human";
import { isJelly } from "../mobs/jellypeople";
import { luminescentOf } from "../mobs/luminescents";
import { Floor, OpenTurf, Plating, Space, Wall } from "../turfs/turfs";
import { addThermite } from "../turfs/thermite";
import { FirefightingFoam, Foam } from "../effects/foam";
import { T20C } from "../atmos/gas";
import { reagentsExplosion } from "./special";
import { prob, rand } from "../util";

const hasHotspot = (T: Turf) => T.contents.some((c) => c.isType("/obj/effect/hotspot"));

/** /datum/reagent/thermite: coats walls and floors, to be lit later */
class ThermiteReagent extends Reagent {
  override type = "/datum/reagent/thermite";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume >= 1) {
      addThermite(T, reacVolume);
    }
  }

  override onMobLife(M: Carbon): void {
    M.adjustFireLoss(1, false);
    super.onMobLife(M);
  }
}
registerReagent(ThermiteReagent);

/** /datum/reagent/clf3: sets you alight, and burns through floors and walls */
class Clf3Reagent extends Reagent {
  override type = "/datum/reagent/clf3";

  override onMobLife(M: Carbon): void {
    M.adjustFireStacks(2);
    const burndmg = Math.max(0.3 * M.fireStacks, 0.3);
    M.adjustFireLoss(burndmg, false);
    super.onMobLife(M);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (T instanceof Plating) {
      if (prob(10 + Number(T.burnt) + 5 * Number(T.broken))) { // broken or burnt plating is more susceptible to being destroyed
        T = T.scrapeAway();
      }
    }
    if (T instanceof Floor) {
      if (prob(reacVolume)) {
        T = T.makePlating();
      } else if (prob(reacVolume)) {
        T.burnTile();
      }
      // A fire starts on it if there is any tile around it not already burning
      if (T instanceof Floor && !hasHotspot(T) && [...world.turfsInRange(T, 1)].some((turf) => !hasHotspot(turf))) {
        world.spawn("/obj/effect/hotspot", T);
      }
    }
    if (T instanceof Wall) {
      if (prob(reacVolume)) {
        T.scrapeAway();
      }
    }
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0): boolean {
    if (method !== ReagentMethod.Ingest && method !== ReagentMethod.Inject) {
      M.adjustFireStacks(Math.min(reacVolume / 5, 10));
      M.igniteMob();
      const T = M.loc;
      if (T?.isTurf() && !hasHotspot(T as Turf)) {
        world.spawn("/obj/effect/hotspot", T);
      }
    }
    return true;
  }
}
registerReagent(Clf3Reagent);

/** /datum/reagent/blackpowder: goes off in an explosion. Plasmamen hallucinate on it */
class BlackpowderReagent extends Reagent {
  override type = "/datum/reagent/blackpowder";

  override onMobLife(M: Carbon): void {
    super.onMobLife(M);
    if (M instanceof Human && M.speciesId === "plasmaman") {
      M.hallucination += 5;
    }
  }

  override onExAct(): void {
    const location = this.holder?.owner?.getTurf();
    if (location) {
      reagentsExplosion(1 + Math.round(this.volume / 6), location, 0, false);
    }
    this.holder?.clear();
  }
}
registerReagent(BlackpowderReagent);

/** /datum/reagent/phlogiston: burns whoever it touches, and whoever has it in them */
class PhlogistonReagent extends Reagent {
  override type = "/datum/reagent/phlogiston";

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    M.adjustFireStacks(1);
    const burndmg = Math.max(0.3 * M.fireStacks, 0.3);
    M.adjustFireLoss(burndmg, false);
    M.igniteMob();
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }

  override onMobLife(M: Carbon): void {
    M.adjustFireStacks(1);
    const burndmg = Math.max(0.3 * M.fireStacks, 0.3);
    M.adjustFireLoss(burndmg, false);
    super.onMobLife(M);
  }
}
registerReagent(PhlogistonReagent);

/** /datum/reagent/napalm: makes you very flammable */
class NapalmReagent extends Reagent {
  override type = "/datum/reagent/napalm";

  override onMobLife(M: Carbon): void {
    M.adjustFireStacks(1);
    super.onMobLife(M);
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0): boolean {
    if (method !== ReagentMethod.Ingest && method !== ReagentMethod.Inject) {
      M.adjustFireStacks(Math.min(reacVolume / 4, 20));
    }
    return true;
  }
}
registerReagent(NapalmReagent);

/** /datum/reagent/cryostylane: uses up your oxygen to chill you. Poured on the floor, it hurts whoever stands there */
class CryostylaneReagent extends Reagent {
  override type = "/datum/reagent/cryostylane";

  override onMobLife(M: Carbon): void {
    if (M.reagents.has("/datum/reagent/oxygen")) {
      M.reagents.remove("/datum/reagent/oxygen", 0.5);
      M.adjustBodytemperature(-15);
    }
    super.onMobLife(M);
  }

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (reacVolume >= 5) {
      for (const M of T.contents) {
        if (M.isType("/mob/living")) {
          (M as Living).adjustToxLoss(rand(15, 30));
        }
      }
    }
  }
}
registerReagent(CryostylaneReagent);

/** /datum/reagent/pyrosium: uses up your oxygen to heat you */
class PyrosiumReagent extends Reagent {
  override type = "/datum/reagent/pyrosium";

  override onMobLife(M: Carbon): void {
    if (M.reagents.has("/datum/reagent/oxygen")) {
      M.reagents.remove("/datum/reagent/oxygen", 0.5);
      M.adjustBodytemperature(15);
    }
    super.onMobLife(M);
  }
}
registerReagent(PyrosiumReagent);

/** /datum/reagent/teslium: shocks you at random, and makes every shock hurt twice as much */
class TesliumReagent extends Reagent {
  override type = "/datum/reagent/teslium";
  /** Cycles since the last shock */
  protected shockTimer = 0;

  override onMobLife(M: Carbon): void {
    this.shockTimer++;
    if (this.shockTimer >= rand(5, 30)) { // Random shocks are wildly unpredictable
      this.shockTimer = 0;
      M.electrocuteAct(rand(5, 20), "Teslium in their body", 1, true); // Override because it's caused from INSIDE of you
      M.playSound("sparks", 50, true);
    }
    super.onMobLife(M);
  }

  override onMobMetabolize(L: Living): void {
    super.onMobMetabolize(L);
    if (L instanceof Human) {
      L.siemensMod *= 2;
    }
  }

  override onMobEndMetabolize(L: Living): void {
    super.onMobEndMetabolize(L);
    if (L instanceof Human) {
      L.siemensMod *= 0.5;
    }
  }
}
registerReagent(TesliumReagent);

/** /datum/reagent/teslium/energized_jelly: jellypeople are immune to its shocks, and recover on it */
class EnergizedJellyReagent extends TesliumReagent {
  override type = "/datum/reagent/teslium/energized_jelly";

  override onMobLife(M: Carbon): void {
    if (isJelly(M)) {
      this.shockTimer = 0; // immune to shocks
      M.adjustAllImmobility(-40);
      M.adjustStaminaLoss(-2, false);
      const luminescent = M.speciesId === "lum" ? luminescentOf(M) : null;
      if (luminescent) {
        luminescent.cooldown = Math.max(0, luminescent.cooldown - 20);
      }
    }
    super.onMobLife(M);
  }
}
registerReagent(EnergizedJellyReagent);

/** /datum/reagent/firefighting_foam: foams the floor, and puts out fires and whoever is burning */
class FirefightingFoamReagent extends Reagent {
  override type = "/datum/reagent/firefighting_foam";

  override reactionTurf(T: Turf, reacVolume: number): void {
    if (!(T instanceof OpenTurf)) {
      return;
    }
    if (reacVolume >= 1) {
      const F = T.contents.find((c) => c instanceof Foam);
      if (!F) {
        world.spawn("/obj/effect/particle_effect/foam/firefighting", T);
      } else if (F instanceof FirefightingFoam) {
        F.lifetime = initial<number>(F.type, "lifetime") ?? F.lifetime; // reduce object churn a little bit when using smoke by keeping existing foam alive a bit longer
      }
    }
    const hotspot = T.hotspot;
    if (hotspot && !(T instanceof Space) && T.air) {
      const G = T.air;
      if (G.temperature > T20C) {
        G.temperature = Math.max(G.temperature / 2, T20C);
      }
      G.react(this);
      hotspot.qdel();
    }
  }

  override reactionObj(O: Obj): void {
    (O as { extinguish?(): void }).extinguish?.();
  }

  override reactionMob(M: Living, method = ReagentMethod.Touch, reacVolume = 0, showMessage = true, touchProtection = 0): boolean {
    if (method === ReagentMethod.Vapor || method === ReagentMethod.Touch) {
      M.adjustFireStacks(-reacVolume);
      M.extinguish();
    }
    return super.reactionMob(M, method, reacVolume, showMessage, touchProtection);
  }
}
registerReagent(FirefightingFoamReagent);
