// Stabilized extracts (crossbreeding/stabilized.dm and the stabilized half of _status_effects.dm): a passive buff to
// whoever holds one, or carries it in a bag. The extract puts the status effect of its colour on its holder, and the
// effect ends itself once the extract has left them.
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Stat } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import type { Movable } from "../../../engine/movable";
import { registerType } from "../../../engine/registry";
import { Trait } from "../../../engine/traits";
import { pathOf, resolvedVars, subtypesOf } from "../../../engine/typetree";
import { world } from "../../../engine/world";
import { SSobj } from "../../../controllers/subsystems";
import { prompts } from "../../input";
import { setUserkey, type Mind } from "../../mind";
import { BODYTEMP_NORMAL } from "../../atmos/breathing";
import { explosion } from "../../explosion";
import { doSparks } from "../../effects/effects";
import { doTeleport, findSafeTurf, TELEPORT_CHANNEL_BLUESPACE } from "../../effects/teleport";
import { FRIENDLY_SPAWN } from "../../reagents/slime_reactions";
import { MonkeyCube } from "../../kitchen/snacks";
import { DehydratedCarp } from "../../items/plushes";
import type { Stack } from "../../items/items";
import { Snack } from "../../reagents/containers";
import { ON_FOOT, Living, GRAB_KILL } from "../../mobs/living";
import { Human, randomizeHuman } from "../../mobs/human";
import { SimpleAnimal } from "../../mobs/simple";
import { Slime } from "../../mobs/slime";
import { MAX_NAME_LEN } from "../../mobs/naming";
import { getDNA, updateappearance } from "../../genetics/dna";
import { applyStatus, defineStatus, endStatus, hasStatus, removeStatus, type StatusDef, type StatusEffect } from "../../status_effects";
import { pick, prob, pThem, pTheir } from "../../util";
import { makeClone, randomColour } from "./status_effects";
import { SlimeCross } from "./corecross";
import type { RegenerativeExtract } from "./regenerative";

/** MOVESPEED_ID_SEPIA */
const MOVESPEED_ID_SEPIA = "SEPIA";
/** MOVESPEED_ID_SLIME_STATUS */
const MOVESPEED_ID_SLIME_STATUS = "SLIME_STATUS";

/** The stabilized effects, in the original's type order, each by the extract colour it belongs to */
const STABILIZED_EFFECTS: { id: string; colour: string }[] = [];

/** /obj/item/slimecross/stabilized */
class StabilizedExtract extends SlimeCross {
  override type = "/obj/item/slimecross/stabilized";
  /** Never set by anything, so deleting the extract never ends its effect directly */
  linkedEffect: StatusEffect | null = null;
  owner: Living | null = null;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    if (this.linkedEffect) endStatus(this.linkedEffect);
    super.destroy();
  }

  process() {
    let humanfound: Human | null = null;
    if (this.loc instanceof Human) humanfound = this.loc;
    // Check if in backpack.
    if (this.loc?.loc instanceof Human) humanfound = this.loc.loc;
    if (!humanfound) return;
    const H = humanfound;
    const effect = STABILIZED_EFFECTS.find((X) => X.colour === this.colour)?.id ?? "stabilizedbase";
    if (!hasStatus(H, effect)) {
      const S = applyStatus(H, effect);
      this.owner = H;
      // The original sets it on what it got back, which isn't there if the effect wouldn't take
      if (!S) return;
      S.data.linkedExtract = this;
      SSobj.processing.delete(this);
    }
  }
}

const linkedExtract = (s: StatusEffect) => s.data.linkedExtract as StabilizedExtract;

/**
 * /datum/status_effect/stabilized: the effect of each colour. Its tick runs first, then the base check that the
 * extract is still on its holder (unless the tick says to skip it, where the original returns or runtimes first).
 */
function stabilized(colour: string, d: Omit<StatusDef, "duration" | "tick"> & { tick?(s: StatusEffect): boolean | void }) {
  STABILIZED_EFFECTS.push({ id: d.id, colour });
  defineStatus({
    ...d,
    duration: -1,
    tick: (s) => {
      if (d.tick?.(s) === false) return;
      stabilizedTick(s);
    },
  });
}

/** The base tick: the extract gone or out of reach ends the effect, and the extract looks for a holder again */
function stabilizedTick(s: StatusEffect) {
  const X = linkedExtract(s);
  // Sanity checking
  if (!X || !X.loc) {
    endStatus(s);
    return;
  }
  if (X.loc !== s.owner && X.loc.loc !== s.owner) {
    X.linkedEffect = null;
    if (!X.destroyed) {
      X.owner = null;
      SSobj.processing.add(X);
    }
    endStatus(s);
  }
}

// The base stabilized extract effect, has no effect of its own.
defineStatus({ id: "stabilizedbase", duration: -1, tick: stabilizedTick });
// This shouldn't ever happen, but just in case.
stabilized("null", { id: "stabilizednull" });

stabilized("grey", {
  id: "stabilizedgrey",
  tick: (s) => {
    const U = s.owner.getTurf();
    if (!U) return;
    for (const S of world.inRange(U, 1))
      if (S instanceof Slime && !S.friends.has(s.owner)) {
        s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} pulses gently as it communicates with ${e(S.name)}</span>`);
        S.friends.set(s.owner, 1);
      }
  },
});

stabilized("orange", {
  id: "stabilizedorange",
  tick: (s) => {
    const bodyTemperatureDifference = BODYTEMP_NORMAL - s.owner.bodytemperature;
    s.owner.adjustBodytemperature(Math.min(5, bodyTemperatureDifference));
  },
});

stabilized("purple", {
  id: "stabilizedpurple",
  tick: (s) => {
    let isHealing = false;
    if (s.owner.getBruteLoss() > 0) {
      s.owner.adjustBruteLoss(-0.2);
      isHealing = true;
    }
    if (s.owner.getFireLoss() > 0) {
      s.owner.adjustFireLoss(-0.2);
      isHealing = true;
    }
    if (s.owner.toxLoss > 0) {
      s.owner.adjustToxLoss(-0.2, true, true); // Slimepeople should also get healed.
      isHealing = true;
    }
    if (isHealing) {
      s.examineText = "<span class='warning'>SUBJECTPRONOUN is regenerating slowly, purplish goo filling in small injuries!</span>";
      world.spawn("/obj/effect/temp_visual/heal", s.owner.getTurf(), { color: "#FF0000" });
    } else s.examineText = null;
  },
});

stabilized("blue", {
  id: "stabilizedblue",
  apply: (s) => void s.owner.traits.add(Trait.NoSlipWater, "slimestatus"),
  remove: (s) => void s.owner.traits.delete(Trait.NoSlipWater, "slimestatus"),
});

stabilized("metal", {
  id: "stabilizedmetal",
  apply: (s) => void (s.data.cooldown = 30),
  tick: (s) => {
    const maxCooldown = 30;
    if ((s.data.cooldown as number) > 0) s.data.cooldown = (s.data.cooldown as number) - 1;
    else {
      s.data.cooldown = maxCooldown;
      const sheets: Stack[] = [];
      for (const S of s.owner.getAllContents()) {
        if (!S.isType("/obj/item/stack/sheet")) continue;
        const sheet = S as Stack;
        if (sheet.amount < sheet.maxAmount) sheets.push(sheet);
      }
      if (sheets.length > 0) {
        const S = pick(sheets);
        S.amount++;
        s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} adds a layer of slime to ${e(S.name)}, which metamorphosizes into another sheet of material!</span>`);
      }
    }
  },
});

stabilized("yellow", {
  id: "stabilizedyellow",
  examineText: "<span class='warning'>Nearby electronics seem just a little more charged wherever SUBJECTPRONOUN goes.</span>",
  apply: (s) => void (s.data.cooldown = 10),
  tick: (s) => {
    const maxCooldown = 10;
    if ((s.data.cooldown as number) > 0) {
      s.data.cooldown = (s.data.cooldown as number) - 1;
      return;
    }
    s.data.cooldown = maxCooldown;
    const batteries: (Item & { charge: number; maxcharge: number })[] = [];
    for (const C of s.owner.getAllContents()) {
      if (!C.isType("/obj/item/stock_parts/cell")) continue;
      const cell = C as Item & { charge: number; maxcharge: number };
      if (cell.charge < cell.maxcharge) batteries.push(cell);
    }
    if (batteries.length) {
      const ToCharge = pick(batteries);
      ToCharge.charge += Math.min(ToCharge.maxcharge - ToCharge.charge, ToCharge.maxcharge / 10); // 10% of the cell, or to maximum.
      s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} discharges some energy into a device you have.</span>`);
    }
  },
});

/** /obj/item/hothands: the burning fingertips of a stabilized dark purple extract's holder */
class HotHands extends Item {
  override type = "/obj/item/hothands";
  /** Below what's required to ignite plasma. */
  override isHot() {
    return 290;
  }
}

stabilized("dark purple", {
  id: "stabilizeddarkpurple",
  examineText: "<span class='notice'>Their fingertips burn brightly!</span>",
  apply: (s) => {
    s.owner.traits.add(Trait.ResistHeatHands, "slimestatus");
    s.data.fire = world.spawn<HotHands>("/obj/item/hothands", s.owner);
  },
  tick: (s) => {
    const I = s.owner.getActiveHeld();
    if (I instanceof Snack) {
      if (pathOf(resolvedVars(I.type).cookedType)) {
        s.owner.toChat(`<span class='warning'>${e(linkedExtract(s).name)} flares up brightly, and your hands alone are enough cook ${e(I.name)}!</span>`);
        const result = I.microwaveAct(null);
        if (result instanceof Item) s.owner.putInHands(result);
      }
    } else {
      // An empty hand runtimes here, before the extract is checked on
      if (!I) return false;
      void I.attackBy(s.data.fire as HotHands, s.owner);
    }
  },
  remove: (s) => {
    s.owner.traits.delete(Trait.ResistHeatHands, "slimestatus");
    (s.data.fire as HotHands).qdel();
  },
});

stabilized("dark blue", {
  id: "stabilizeddarkblue",
  tick: (s) => {
    if (s.owner.fireStacks > 0 && prob(80)) {
      s.owner.fireStacks--;
      if (s.owner.fireStacks <= 0) s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} coats you in a watery goo, extinguishing the flames.</span>`);
    }
    const O = s.owner.getActiveHeld();
    if (O) {
      // All shamelessly copied from water's reaction_obj
      O.extinguish();
      O.acidLevel = 0;
    }
    // Monkey cube
    if (O instanceof MonkeyCube) {
      s.owner.toChat(`<span class='warning'>${e(linkedExtract(s).name)} kept your hands wet! It makes ${e(O.name)} expand!</span>`);
      O.expand();
    }
    // Dehydrated carp
    else if (O instanceof DehydratedCarp) {
      s.owner.toChat(`<span class='warning'>${e(linkedExtract(s).name)} kept your hands wet! It makes ${e(O.name)} expand!</span>`);
      O.swell(); // Makes a carp
    } else if (O?.isType("/obj/item/stack/sheet/hairlesshide")) {
      s.owner.toChat(`<span class='warning'>${e(linkedExtract(s).name)} kept your hands wet! It wets ${e(O.name)}!</span>`);
      world.spawn("/obj/item/stack/sheet/wetleather", O.getTurf(), { amount: (O as Stack).amount });
      O.qdel();
    }
  },
});

stabilized("silver", {
  id: "stabilizedsilver",
  apply: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.hungerMod *= 0.8; // 20% buff
  },
  remove: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.hungerMod /= 0.8;
  },
});

// Bluespace has an icon because it's kinda active.
stabilized("bluespace", {
  id: "stabilizedbluespace",
  alert: "bluespaceslime",
  alertState: (s) => (s.data.alertState as string | undefined) ?? "slime_bluespace_on",
  alertDesc: (s) => (s.data.alertDesc as string | undefined) ?? "You shouldn't see this, since we set it to change automatically!",
  tick: (s) => {
    if (hasStatus(s.owner, "stabilizedbluespacecooldown")) {
      s.data.alertDesc = "The stabilized bluespace extract is still aligning you with the bluespace axis.";
      s.data.alertState = "slime_bluespace_off";
      s.owner.updateHud();
      return;
    }
    s.data.alertDesc = "The stabilized bluespace extract will try to redirect you from harm!";
    s.data.alertState = "slime_bluespace_on";
    s.owner.updateHud();
    const healthcheck = s.data.healthcheck as number | undefined;
    if (healthcheck && healthcheck - s.owner.health > 5) {
      s.owner.visibleMessage(`<span class='warning'>${e(linkedExtract(s).name)} notices the sudden change in ${e(s.owner.name)}'s physical health, and activates!</span>`);
      doSparks(5, false, s.owner);
      let F = findSafeTurf(null, [s.owner.z], true);
      let range = 0;
      if (!F) {
        F = s.owner.getTurf();
        range = 50;
      }
      if (F && doTeleport(s.owner, F, { precision: range, channel: TELEPORT_CHANNEL_BLUESPACE })) {
        s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} will take some time to re-align you on the bluespace axis.</span>`);
        doSparks(5, false, s.owner);
        applyStatus(s.owner, "stabilizedbluespacecooldown");
      }
    }
    s.data.healthcheck = s.owner.health;
  },
});

stabilized("sepia", {
  id: "stabilizedsepia",
  apply: (s) => void (s.data.mod = 0),
  tick: (s) => {
    const mod = s.data.mod as number;
    if (prob(50) && mod > -1) {
      s.data.mod = mod - 1;
      s.owner.addMovespeedModifier(MOVESPEED_ID_SEPIA, -1, ON_FOOT);
    } else if (mod < 1) {
      s.data.mod = mod + 1;
      // yeah a value of 0 does nothing but replacing the trait in place is cheaper than removing and adding repeatedly
      s.owner.addMovespeedModifier(MOVESPEED_ID_SEPIA, 0, ON_FOOT);
    }
  },
  remove: (s) => s.owner.removeMovespeedModifier(MOVESPEED_ID_SEPIA),
});

stabilized("cerulean", {
  id: "stabilizedcerulean",
  apply: (s) => void (s.data.clone = makeClone(s.owner)),
  tick: (s) => {
    if (s.owner.stat !== Stat.Dead) return;
    const X = linkedExtract(s);
    let clone = s.data.clone as Living | null;
    if (clone && clone.stat !== Stat.Dead) {
      s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} blazes with brilliant light, ${e(X.name)} whisking ${pTheir(s.owner)} soul away.</span>`, `<span class='notice'>You feel a warm glow from ${e(X.name)}, and you open your eyes... elsewhere.</span>`);
      s.owner.mind?.transferTo(clone);
      clone = s.data.clone = null;
      X.qdel();
    }
    // Even after it moved them, as the clone it just let go of is no longer there
    if (!clone || clone.stat === Stat.Dead) {
      s.owner.toChat(`<span class='notice'>${e(X.name)} desperately tries to move your soul to a living body, but can't find one!</span>`);
      X.qdel();
    }
  },
  remove: (s) => {
    const clone = s.data.clone as Living | null;
    if (clone) {
      clone.visibleMessage(`<span class='warning'>${e(clone.name)} dissolves into a puddle of goo!</span>`);
      clone.unequipEverything();
      clone.qdel();
    }
  },
});

stabilized("pyrite", {
  id: "stabilizedpyrite",
  apply: (s) => void (s.data.originalcolor = s.owner.color),
  tick: (s) => void (s.owner.color = randomColour()),
  remove: (s) => void (s.owner.color = s.data.originalcolor as string | null),
});

stabilized("red", {
  id: "stabilizedred",
  apply: (s) => s.owner.ignoreSlowdown("slimestatus"),
  remove: (s) => s.owner.unignoreSlowdown("slimestatus"),
});

/** The identity a stabilized green extract keeps to put back: the copy_dna() of the original */
interface SavedIdentity {
  uniqueEnzymes: string;
  uniIdentity: string;
  bloodType: string;
  speciesId: string;
  features: Record<string, string>;
  realName: string;
}

stabilized("green", {
  id: "stabilizedgreen",
  apply: (s) => {
    s.owner.toChat("<span class='warning'>You feel different...</span>");
    if (s.owner instanceof Human) {
      const H = s.owner;
      const D = getDNA(H);
      const originalDNA: SavedIdentity = { uniqueEnzymes: D.uniqueEnzymes, uniIdentity: D.uniIdentity, bloodType: D.bloodType, speciesId: H.speciesId, features: { ...H.features }, realName: D.realName };
      s.data.originalDNA = originalDNA;
      s.data.originalname = H.realName;
      randomizeHuman(H);
    }
  },
  // Only occasionally give examiners a warning.
  tick: (s) => {
    if (prob(50)) s.examineText = "<span class='warning'>SUBJECTPRONOUN looks a bit green and gooey...</span>";
    else s.examineText = null;
  },
  remove: (s) => {
    s.owner.toChat("<span class='notice'>You feel more like yourself.</span>");
    if (s.owner instanceof Human) {
      const H = s.owner;
      const originalDNA = s.data.originalDNA as SavedIdentity;
      // transfer_identity()
      const D = getDNA(H);
      D.uniqueEnzymes = originalDNA.uniqueEnzymes;
      D.uniIdentity = originalDNA.uniIdentity;
      D.bloodType = originalDNA.bloodType;
      H.setSpecies(originalDNA.speciesId);
      H.features = { ...originalDNA.features };
      D.realName = originalDNA.realName;
      D.temporaryMutations = new Map();
      H.realName = s.data.originalname as string;
      updateappearance(H, true, true);
    }
  },
});

stabilized("pink", {
  id: "stabilizedpink",
  apply: (s) => {
    s.data.mobs = new Set<SimpleAnimal>();
    s.data.factionName = s.owner.realName;
  },
  tick: (s) => {
    const mobs = s.data.mobs as Set<SimpleAnimal>;
    const factionName = s.data.factionName as string;
    const U = s.owner.getTurf();
    const inView = new Set(U ? world.view(U, 7) : []);
    for (const M of inView)
      if (M instanceof SimpleAnimal && !mobs.has(M)) {
        mobs.add(M);
        applyStatus(M, "pinkdamagetracker");
        if (!M.faction.includes(factionName)) M.faction.push(factionName);
      }
    for (const M of [...mobs]) {
      if (!inView.has(M)) {
        M.faction = M.faction.filter((f) => f !== factionName);
        removeStatus(M, "pinkdamagetracker");
        mobs.delete(M);
      }
      const C = hasStatus(M, "pinkdamagetracker");
      if (C && (C.data.damage as number) > 0) {
        C.data.damage = 0;
        applyStatus(s.owner, "brokenpeace");
      }
    }
    const HasFaction = s.owner.faction.includes(factionName);
    if (HasFaction && hasStatus(s.owner, "brokenpeace")) {
      s.owner.faction = s.owner.faction.filter((f) => f !== factionName);
      s.owner.toChat("<span class='userdanger'>The peace has been broken! Hostile creatures will now react to you!</span>");
    }
    if (!HasFaction && !hasStatus(s.owner, "brokenpeace")) {
      s.owner.toChat(`<span class='notice'>${e(linkedExtract(s).name)} pulses, generating a fragile aura of peace.</span>`);
      s.owner.faction.push(factionName);
    }
  },
  remove: (s) => {
    const factionName = s.data.factionName as string;
    for (const M of s.data.mobs as Set<SimpleAnimal>) {
      M.faction = M.faction.filter((f) => f !== factionName);
      removeStatus(M, "pinkdamagetracker");
    }
    s.owner.faction = s.owner.faction.filter((f) => f !== factionName);
  },
});

stabilized("oil", {
  id: "stabilizedoil",
  examineText: "<span class='warning'>SUBJECTPRONOUN smells of sulfer and oil!</span>",
  tick: (s) => {
    if (s.owner.stat === Stat.Dead) explosion(s.owner.getTurf(), 1, 2, 4, null, true, false, 5);
  },
});

stabilized("black", {
  id: "stabilizedblack",
  apply: (s) => void (s.data.messagedelivered = false),
  tick: (s) => {
    const healAmount = 1;
    const M = s.owner.pulling;
    if (M instanceof Living && s.owner.grabState === GRAB_KILL) {
      if (M.stat === Stat.Dead) return false;
      if (!s.data.messagedelivered) {
        s.owner.toChat(`<span class='notice'>You feel your hands melt around ${e(M.name)}'s neck and start to drain ${pThem(M)} of life.</span>`);
        M.toChat(`<span class='userdanger'>${e(s.owner.name)}'s hands melt around your neck, and you can feel your life starting to drain away!</span>`);
        s.data.messagedelivered = true;
      }
      s.examineText = `<span class='warning'>SUBJECTPRONOUN is draining health from ${e(M.name)}!</span>`;
      const healingTypes: ("brute" | "burn" | "tox" | "clone")[] = [];
      if (s.owner.getBruteLoss() > 0) healingTypes.push("brute");
      if (s.owner.getFireLoss() > 0) healingTypes.push("burn");
      if (s.owner.toxLoss > 0) healingTypes.push("tox");
      if (s.owner.cloneLoss > 0) healingTypes.push("clone");
      // Nothing to heal: the original's pick() from the empty list runtimes, and the tick goes no further
      if (!healingTypes.length) return false;
      // apply_damage_type()
      switch (pick(healingTypes)) {
        case "brute":
          s.owner.adjustBruteLoss(-healAmount);
          break;
        case "burn":
          s.owner.adjustFireLoss(-healAmount);
          break;
        case "tox":
          s.owner.adjustToxLoss(-healAmount);
          break;
        case "clone":
          s.owner.adjustCloneLoss(-healAmount);
          break;
      }
      if (s.owner instanceof Human) s.owner.adjustNutrition(3);
      M.adjustCloneLoss(healAmount * 1.2); // This way, two people can't just convert each other's damage away.
    } else {
      s.data.messagedelivered = false;
      s.examineText = null;
    }
  },
});

stabilized("light pink", {
  id: "stabilizedlightpink",
  apply: (s) => void s.owner.addMovespeedModifier(MOVESPEED_ID_SLIME_STATUS, -1, ON_FOOT),
  tick: (s) => {
    const U = s.owner.getTurf();
    if (!U) return;
    for (const H of [...world.inRange(U, 1)])
      if (H instanceof Human && H !== s.owner && H.stat !== Stat.Dead && H.health <= 0 && !H.reagents.has("/datum/reagent/medicine/epinephrine")) {
        s.owner.toChat(`${e(linkedExtract(s).name)} pulses in sync with ${e(H.name)}'s heartbeat, trying to keep ${pThem(H)} alive.`);
        H.reagents.add("/datum/reagent/medicine/epinephrine", 5);
      }
  },
  remove: (s) => s.owner.removeMovespeedModifier(MOVESPEED_ID_SLIME_STATUS),
});

stabilized("adamantine", {
  id: "stabilizedadamantine",
  examineText: "<span class='warning'>SUBJECTPRONOUN has a strange metallic coating on their skin.</span>",
  apply: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.damageResistance += 5;
  },
  remove: (s) => {
    if (s.owner instanceof Human) s.owner.physiology.damageResistance -= 5;
  },
});

stabilized("gold", {
  id: "stabilizedgold",
  tick: (s) => {
    const linked = linkedExtract(s) as StabilizedGold;
    let familiar = s.data.familiar as SimpleAnimal | null | undefined;
    if (!familiar || familiar.destroyed) {
      familiar = world.spawn<SimpleAnimal>(linked.mobType, s.owner.loc?.getTurf() ?? null);
      s.data.familiar = familiar;
      familiar.name = linked.mobName;
      familiar.delOnDeath = 1;
      familiar.copyKnownLanguagesFrom(s.owner, false);
      if (linked.savedMind) {
        linked.savedMind.transferTo(familiar);
        setUserkey(familiar, linked.savedMind.userkey);
      }
    } else if (familiar.mind) linked.savedMind = familiar.mind;
  },
  remove: (s) => {
    const familiar = s.data.familiar as SimpleAnimal | null | undefined;
    if (familiar) familiar.qdel();
  },
});

stabilized("rainbow", {
  id: "stabilizedrainbow",
  tick: (s) => {
    if (s.owner.health > 0) return;
    const X = linkedExtract(s);
    if (X instanceof StabilizedRainbow && X.regencore) {
      X.regencore.afterAttack(s.owner, s.owner, true);
      X.regencore = null;
      s.owner.visibleMessage(`<span class='warning'>${e(s.owner.name)} flashes a rainbow of colors, and ${pTheir(s.owner)} skin is coated in a milky regenerative goo!</span>`);
      endStatus(s);
      X.qdel();
    }
  },
});

/** The simple animals a gold core might make friendly */
let mobSpawnPets: string[] = [];

/** /obj/item/slimecross/stabilized/gold */
class StabilizedGold extends StabilizedExtract {
  override type = "/obj/item/slimecross/stabilized/gold";
  mobType = "";
  savedMind: Mind | null = null;
  mobName = "Familiar";

  private generateMobtype() {
    if (mobSpawnPets.length <= 0)
      mobSpawnPets = ["/mob/living/simple_animal", ...subtypesOf("/mob/living/simple_animal")].filter((T) => Number(resolvedVars(T).goldCoreSpawnable ?? 0) === FRIENDLY_SPAWN);
    this.mobType = pick(mobSpawnPets);
  }

  override initialize() {
    super.initialize();
    this.generateMobtype();
  }

  override async attackSelf(user: Mob) {
    const choice = await prompts.choose(user, "Familiar Adjustment: Which do you want to reset?", ["Familiar Location", "Familiar Species", "Familiar Sentience", "Familiar Name"]);
    if (!(user instanceof Living) || !user.canUseTopic(this, true)) return;
    if (hasStatus(user, "stabilizedgold")) removeStatus(user, "stabilizedgold");
    if (choice === "Familiar Location") {
      user.toChat(`<span class='notice'>You prod ${e(this.name)}, and it shudders slightly.</span>`);
      SSobj.processing.add(this);
    }
    if (choice === "Familiar Species") {
      user.toChat(`<span class='notice'>You squeeze ${e(this.name)}, and a shape seems to shift around inside.</span>`);
      this.generateMobtype();
      SSobj.processing.add(this);
    }
    if (choice === "Familiar Sentience") {
      user.toChat(`<span class='notice'>You poke ${e(this.name)}, and it lets out a glowing pulse.</span>`);
      this.savedMind = null;
      SSobj.processing.add(this);
    }
    if (choice === "Familiar Name") {
      const newname = (await prompts.text(user, "Name change", `Would you like to change the name of ${this.mobName}`, MAX_NAME_LEN, this.mobName))?.slice(0, MAX_NAME_LEN - 1);
      if (newname) this.mobName = newname;
      user.toChat(`<span class='notice'>You speak softly into ${e(this.name)}, and it shakes slightly in response.</span>`);
      SSobj.processing.add(this);
    }
  }
}

/** /obj/item/slimecross/stabilized/rainbow: holds a regenerative extract to use on its holder when they go down */
class StabilizedRainbow extends StabilizedExtract {
  override type = "/obj/item/slimecross/stabilized/rainbow";
  regencore: RegenerativeExtract | null = null;

  override attackBy(O: Item, user: Mob, params?: Record<string, unknown>) {
    if (O.isType("/obj/item/slimecross/regenerative") && !this.regencore) {
      user.toChat(`<span class='notice'>You place ${e(O.name)} in ${e(this.name)}, prepping the extract for automatic application!</span>`);
      this.regencore = O as RegenerativeExtract;
      (O as Movable).forceMove(this);
      return false;
    }
    return super.attackBy(O, user, params);
  }
}

registerType("/obj/item/slimecross/stabilized", StabilizedExtract);
registerType("/obj/item/slimecross/stabilized/gold", StabilizedGold);
registerType("/obj/item/slimecross/stabilized/rainbow", StabilizedRainbow);
registerType("/obj/item/hothands", HotHands);
