// The transformation diseases (datums/diseases/transformation.dm, and the dragon transformation from
// mining/lavaland/necropolis_chests.dm). Each counts up five stages of flavour text and then turns its victim into
// something else, mind and all: a cyborg, a xenomorph, a slime, a corgi, a morph, a gondola, a lesser ash drake, or
// (Jungle Fever) a monkey. A player banned from the new form's role is replaced by a willing ghost. The reagents that
// carry them (nanomachines, xenomicrobes, advanced mutation toxin, gluttony's blessing, tranquility) and the bottle of
// dragon's blood are here too.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Stat, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Trait } from "../../engine/traits";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { transferMind } from "../mobs/observer";
import { Disease, registerDiseaseClass, forceContractDisease, makeDisease } from "./disease";
import { Reagent, ReagentMethod, registerReagent } from "../reagents/reagent";
import { enteredBody } from "../reagents/other_reagents";
import { createSpell, mindAddSpell } from "../spells/spell";
import { pollGhostCandidates } from "../ghost_poll";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

const pathOf = (v: unknown): string | null => (typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? null);
const lines = (v: unknown): string[] => (Array.isArray(v) ? (v as unknown[]).map(String) : []);

export class TransformationDisease extends Disease {
  stage1: string[] = [];
  stage2: string[] = [];
  stage3: string[] = [];
  stage4: string[] = [];
  stage5: string[] = [];
  newForm = "/mob/living/carbon/human";
  bantype: string | null = null;

  constructor(path = "/datum/disease/transformation") {
    super(path);
    const v = resolvedVars(this.path);
    this.stage1 = lines(v.stage1);
    this.stage2 = lines(v.stage2);
    this.stage3 = lines(v.stage3);
    this.stage4 = lines(v.stage4);
    this.stage5 = lines(v.stage5);
    this.newForm = pathOf(v.newForm) ?? this.newForm;
    this.bantype = typeof v.bantype === "string" ? v.bantype : null;
  }

  override copy(): TransformationDisease {
    const D = super.copy() as TransformationDisease;
    D.stage1 = [...this.stage1];
    D.stage2 = [...this.stage2];
    D.stage3 = [...this.stage3];
    D.stage4 = [...this.stage4];
    D.stage5 = [...this.stage5];
    // The original assigns the copy's own new_form to itself, so a copy keeps its type's form
    return D;
  }

  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 1:
        if (prob(this.stageProb) && this.stage1.length) M.toChat(pick(this.stage1));
        break;
      case 2:
        if (prob(this.stageProb) && this.stage2.length) M.toChat(pick(this.stage2));
        break;
      case 3:
        if (prob(this.stageProb * 2) && this.stage3.length) M.toChat(pick(this.stage3));
        break;
      case 4:
        if (prob(this.stageProb * 2) && this.stage4.length) M.toChat(pick(this.stage4));
        break;
      case 5:
        this.doDiseaseTransformation(M);
        break;
    }
  }

  /** do_disease_transformation(): everything dropped, a new body, the mind moved over */
  doDiseaseTransformation(M: Living) {
    if (!(M instanceof Carbon) || M.stat === Stat.Dead) return;
    if (this.stage5.length) M.toChat(pick(this.stage5));
    if (M.destroyed || M.notransform) return;
    M.notransform = true;
    const items = M instanceof Human ? M.allItems() : M.held.filter((i): i is Item => !!i);
    for (const W of items) M.dropItem(W);
    const newMob = world.spawn<Mob>(this.newForm, M.loc);
    if (newMob instanceof Living) {
      const banned = this.bantype && M.client?.isRoleBanned(this.bantype);
      newMob.intent = Intent.Harm;
      // Without a mind, new_mob.key = affected_mob.key: the player moves to the new body
      if (!transferMind(M, newMob)) {
        if (M.client) M.client.setMob(newMob);
        else newMob.userkey = M.userkey;
      }
      if (banned) void this.replaceBannedPlayer(M, newMob);
    }
    newMob.name = M.realName;
    (newMob as Mob & { realName?: string }).realName = newMob.name;
    log(LogCategory.Game, `${M.userkey ?? "npc"}/${M.realName} transformed into ${this.newForm}`);
    // The mind has moved on; deleting the old body must not ghost it
    M.userkey = null;
    M.qdel();
  }

  /** replace_banned_player(): a willing ghost takes over, or the new body dies */
  async replaceBannedPlayer(old: Living, newMob: Living) {
    const candidates = await pollGhostCandidates(`Do you want to play as ${old.name}?`, this.bantype, { beSpecialFlag: this.bantype, seconds: 5 });
    if (candidates.length) {
      const C = pick(candidates);
      newMob.toChat("Your mob has been taken over by a ghost! Appeal your job ban if you want to avoid this in the future!");
      messageAdmins(`${C.userkey} has taken control of (${newMob.userkey}) to replace a jobbanned player.`);
      newMob.ghostize(false);
      C.mob?.isType("/mob/dead") && C.mob.qdel();
      C.setMob(newMob);
      newMob.userkey = C.userkey;
    } else {
      newMob.toChat("Your mob has been claimed by death! Appeal your job ban if you want to avoid this in the future!");
      newMob.death();
      if (!newMob.destroyed) {
        newMob.ghostize(false);
        newMob.userkey = null;
      }
    }
  }
}

/** The monkey antagonist's procs, installed by antag/monkey.ts */
export const monkeyHooks = {
  isMonkey: (_m: Mob): boolean => false,
  isMonkeyLeader: (_m: Mob): boolean => false,
  addMonkey: (_m: Mob): void => {},
  removeMonkey: (_m: Mob): void => {},
  monkeyize: (_h: Human): Carbon | null => null,
};

/** Jungle Fever: monkeys pass it on with a bite, and it turns humans into monkeys */
export class JungleFever extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/jungle_fever") {
    super(path);
  }
  override doDiseaseTransformation(M: Living) {
    if (!monkeyHooks.isMonkey(M)) monkeyHooks.addMonkey(M);
    if (M instanceof Human) {
      // TR_KEEPITEMS | TR_KEEPIMPLANTS | TR_KEEPORGANS | TR_KEEPDAMAGE | TR_KEEPVIRUS | TR_KEEPSTUNS | TR_KEEPREAGENTS | TR_KEEPSE
      const mk = monkeyHooks.monkeyize(M);
      // VENTCRAWLER_ALWAYS
      if (mk) (mk as Carbon & { ventcrawler?: number }).ventcrawler = 2;
    }
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    switch (this.stage) {
      case 2:
        if (prob(2)) M.toChat(`<span class='notice'>Your ${pick(["back", "arm", "leg", "elbow", "head"])} itches.</span>`);
        break;
      case 3:
        if (prob(4)) {
          M.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
          M.confused += 10;
        }
        break;
      case 4:
        if (prob(3)) M.say(pick(["Eeek, ook ook!", "Eee-eeek!", "Eeee!", "Ungh, ungh."]));
        break;
    }
  }
  override cure(addResistance = true) {
    if (this.affectedMob) monkeyHooks.removeMonkey(this.affectedMob);
    super.cure(addResistance);
  }
}

/** Patient zero's strain: no cure, and hidden from scanners on the monkey leaders */
export class JungleFeverMonkeymode extends JungleFever {
  constructor(path = "/datum/disease/transformation/jungle_fever/monkeymode") {
    super(path);
  }
  override afterAdd() {
    if (this.affectedMob && !monkeyHooks.isMonkeyLeader(this.affectedMob)) this.visibilityFlags = 0;
  }
}

export class RobotTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/robot") {
    super(path);
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (this.stage === 3) {
      if (prob(8)) M.say(pick(["Beep, boop", "beep, beep!", "Boop...bop"]));
      if (prob(4)) {
        M.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
        M.unconscious(40);
      }
    } else if (this.stage === 4 && prob(20)) M.say(pick(["beep, beep!", "Boop bop boop beep.", "kkkiiiill mmme", "I wwwaaannntt tttoo dddiiieeee..."]));
  }
}

export class XenoTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/xeno") {
    super(path);
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (this.stage === 3 && prob(4)) {
      M.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
      M.unconscious(40);
    } else if (this.stage === 4 && prob(20)) M.say(pick(["You look delicious.", "Going to... devour you...", "Hsssshhhhh!"]));
  }
}

const JELLY_KIN = ["slime", "stargazer", "lum"];
export class SlimeTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/slime") {
    super(path);
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!(M instanceof Human)) return;
    // Slimepeople skip ahead; everyone else becomes one on the way
    if (this.stage === 1 && JELLY_KIN.includes(M.speciesId)) this.stage = 5;
    else if (this.stage === 3 && !JELLY_KIN.includes(M.speciesId)) M.setSpecies("slime");
  }
}

export class CorgiTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/corgi") {
    super(path);
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M) return;
    if (this.stage === 3 && prob(8)) M.say(pick(["YAP", "Woof!"]));
    else if (this.stage === 4 && prob(20)) M.say(pick(["Bark!", "AUUUUUU"]));
  }
}

export class MorphTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/morph") {
    super(path);
    // cure_text is set to a reagent path in the original, which is what shows
    this.cureText = pathOf(resolvedVars(this.path).cureText) ?? this.cureText;
  }
}

export class GondolaTransformation extends TransformationDisease {
  constructor(path = "/datum/disease/transformation/gondola") {
    super(path);
  }
  override stageAct() {
    super.stageAct();
    const M = this.affectedMob;
    if (!M || this.stage < 2 || this.stage > 4) return;
    if (prob(5)) M.emote("smile");
    if (prob(20)) (M as Living & { reagents?: { add(p: string, n: number): number } }).reagents?.add("/datum/reagent/pax", 5);
    if (this.stage === 4 && prob(2)) {
      M.toChat("<span class='danger'>You let go of what you were holding.</span>");
      const I = M.getActiveHeld();
      if (I) M.dropItem(I);
    }
  }
}

const asDisease = (C: unknown) => C as new (path?: string) => Disease;
registerDiseaseClass("/datum/disease/transformation", asDisease(TransformationDisease));
registerDiseaseClass("/datum/disease/transformation/jungle_fever", asDisease(JungleFever));
registerDiseaseClass("/datum/disease/transformation/jungle_fever/monkeymode", asDisease(JungleFeverMonkeymode));
registerDiseaseClass("/datum/disease/transformation/robot", asDisease(RobotTransformation));
registerDiseaseClass("/datum/disease/transformation/xeno", asDisease(XenoTransformation));
registerDiseaseClass("/datum/disease/transformation/slime", asDisease(SlimeTransformation));
registerDiseaseClass("/datum/disease/transformation/corgi", asDisease(CorgiTransformation));
registerDiseaseClass("/datum/disease/transformation/morph", asDisease(MorphTransformation));
registerDiseaseClass("/datum/disease/transformation/gondola", asDisease(GondolaTransformation));
registerDiseaseClass("/datum/disease/transformation/dragon", asDisease(TransformationDisease));

// ---- the reagents that carry them (reagents/other_reagents.dm) ----
/** ForceContractDisease(new type(), FALSE, TRUE) */
const contract = (L: Living, path: string) => void forceContractDisease(L, makeDisease(path), false);

/** /datum/reagent/nanomachines: robotic transformation, once they get into you */
class NanomachinesReagent extends Reagent {
  override type = "/datum/reagent/nanomachines";

  override reactionMob(L: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (enteredBody(method, reacVolume, touchProtection)) {
      contract(L, "/datum/disease/transformation/robot");
    }
    return true;
  }
}
registerReagent(NanomachinesReagent);

/** /datum/reagent/xenomicrobes: xenomorph transformation, once they get into you */
class XenomicrobesReagent extends Reagent {
  override type = "/datum/reagent/xenomicrobes";

  override reactionMob(L: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (enteredBody(method, reacVolume, touchProtection)) {
      contract(L, "/datum/disease/transformation/xeno");
    }
    return true;
  }
}
registerReagent(XenomicrobesReagent);

/** /datum/reagent/tranquility: gondola transformation, once it gets into you */
class TranquilityReagent extends Reagent {
  override type = "/datum/reagent/tranquility";

  override reactionMob(L: Living, method = ReagentMethod.Touch, reacVolume = 0, _showMessage = true, touchProtection = 0): boolean {
    if (enteredBody(method, reacVolume, touchProtection)) {
      contract(L, "/datum/disease/transformation/gondola");
    }
    return true;
  }
}
registerReagent(TranquilityReagent);

/** /datum/reagent/aslimetoxin: slime transformation, any way but a splash */
class AslimetoxinReagent extends Reagent {
  override type = "/datum/reagent/aslimetoxin";

  override reactionMob(L: Living, method = ReagentMethod.Touch): boolean {
    if (method !== ReagentMethod.Touch) {
      contract(L, "/datum/disease/transformation/slime");
    }
    return true;
  }
}
registerReagent(AslimetoxinReagent);

/** /datum/reagent/gluttonytoxin: morph transformation, however it reaches you */
class GluttonytoxinReagent extends Reagent {
  override type = "/datum/reagent/gluttonytoxin";

  override reactionMob(L: Living): boolean {
    contract(L, "/datum/disease/transformation/morph");
    return true;
  }
}
registerReagent(GluttonytoxinReagent);

// ---- the bottle of dragon's blood ----
export class DragonsBlood extends Item {
  override type = "/obj/item/dragons_blood";
  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    switch (rand(1, 4)) {
      case 1:
        user.toChat("<span class='danger'>Your appearance morphs to that of a very small humanoid ash dragon! You get to look like a freak without the cool abilities.</span>");
        user.features = { mcolor: "A02720", tail_lizard: "Dark Tiger", tail_human: "None", snout: "Sharp", horns: "Curled", ears: "None", wings: "None", frills: "None", spines: "Long", body_markings: "Dark Tiger Body", legs: "Digitigrade Legs" };
        user.eyeColor = "#fee5a3";
        user.setSpecies("/datum/species/lizard");
        break;
      case 2:
        user.toChat("<span class='danger'>Your flesh begins to melt! Miraculously, you seem fine otherwise.</span>");
        user.setSpecies("skeleton");
        break;
      case 3:
        user.toChat("<span class='danger'>Power courses through you! You can now shift your form at will.</span>");
        mindAddSpell(user, createSpell("/obj/effect/proc_holder/spell/targeted/shapeshift/dragon"));
        break;
      case 4:
        user.toChat("<span class='danger'>You feel like you could walk straight through lava now.</span>");
        user.traits.add(Trait.Lavaproof);
        break;
    }
    user.playSound("sound/items/drink.ogg", rand(10, 50), true);
    log(LogCategory.Game, `${user.userkey ?? "npc"}/${user.realName} drank dragon's blood`);
    this.qdel();
  }
}
registerType("/obj/item/dragons_blood", DragonsBlood);
