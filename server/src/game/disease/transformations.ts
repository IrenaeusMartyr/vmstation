// The transformation diseases, from datums/diseases/transformation.dm (Jungle Fever lives with monkey mode in
// antag/monkey.ts): robotic, xenomorph, slime, corgi, morph, gondola and dragon. Each one counts up five stages of
// flavour text and then turns the victim into something else, mind and all. The reagents that carry them
// (nanomachines, xenomicrobes, advanced mutation toxin, gluttony's blessing, tranquility) and the dragon's blood
// bottle from the ash drake's chest are here too.
import { world } from "../../engine/world";
import type { Mob } from "../../engine/mob";
import { Stat, Intent } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { defineDisease, diseasesOf, infect } from "./disease";
import { registerReagentEffect } from "../reagents/effects";
import { INGEST, INJECT, PATCH, VAPOR } from "../reagents/holder";
import { shapeshiftInto } from "../antag/wizard";
import { log, LogCategory } from "../../log";
import { pick, prob, rand } from "../util";

interface Transformation {
  id: string;
  newForm: string;
  stages: string[][];
  /** stage_act() extras for a stage */
  extra?(m: Human, stage: number, inf: { stage: number }): void;
}

/** do_disease_transformation(): everything dropped, a new body, the mind moved over */
export function doTransformation(m: Human, newForm: string, stage5: string[]) {
  if (m.stat === Stat.Dead || m.destroyed || (m as Human & { notransform?: boolean }).notransform) return null;
  if (stage5.length) m.toChat(pick(stage5));
  (m as Human & { notransform?: boolean }).notransform = true;
  for (const i of [...m.allItems()]) m.dropItem(i);
  const created = world.spawn<Mob>(newForm, m.getTurf());
  if (created instanceof Living) {
    created.intent = Intent.Harm;
    for (const [id, a] of [...m.antags]) {
      m.antags.delete(id);
      const holder = created as Living & { antags?: Map<string, unknown> };
      holder.antags?.set(id, a);
      (a as { body?: unknown }).body = created;
    }
    const player = [...world.players].find((p) => p.mob === m);
    player?.setMob(created);
    // the mind's gone; deleting the old body mustn't ghost it
    if (player) m.ckey = null;
  }
  created.name = m.realName;
  (created as Mob & { realName?: string }).realName = m.realName;
  log(LogCategory.Game, `${m.ckey ?? "npc"}/${m.realName} transformed into ${newForm}`);
  m.qdel();
  return created;
}

function transformation(t: Transformation) {
  const id = `transformation/${t.id}`;
  // stage_prob comes from the datum (10 unless it says otherwise); stages 3 and 4 talk twice as often
  let stageProb = 10;
  defineDisease({
    id,
    severity: "BIOHAZARD",
    spread: "none",
    selfCure: 0,
    maxStages: 5,
    // One symptom that runs every tick and does what the current stage says
    symptoms: [[{ chance: 100, effect: (m) => {
      if (!(m instanceof Human)) return;
      const inf = diseasesOf(m).find((i) => i.def.id === id);
      if (!inf) return;
      stageProb = inf.def.stageProb;
      const s = inf.stage;
      if (s >= 5) {
        doTransformation(m, t.newForm, t.stages[4] ?? []);
        return;
      }
      const lines = t.stages[s - 1] ?? [];
      if (lines.length && prob(s >= 3 ? stageProb * 2 : stageProb)) m.toChat(pick(lines));
      t.extra?.(m, s, inf);
    } }]],
  }, `/datum/disease/transformation/${t.id}`);
}

const say = (m: Human, lines: string[]) => m.say(pick(lines));

transformation({
  id: "robot",
  newForm: "/mob/living/silicon/robot",
  stages: [[], ["Your joints feel stiff.", "<span class='danger'>Beep...boop..</span>"], ["<span class='danger'>Your joints feel very stiff.</span>", "Your skin feels loose.", "<span class='danger'>You can feel something move...inside.</span>"], ["<span class='danger'>Your skin feels very loose.</span>", "<span class='danger'>You can feel... something...inside you.</span>"], ["<span class='danger'>Your skin feels as if it's about to burst off!</span>"]],
  extra: (m, s) => {
    if (s === 3) {
      if (prob(8)) say(m, ["Beep, boop", "beep, beep!", "Boop...bop"]);
      if (prob(4)) {
        m.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
        m.unconscious(40);
      }
    } else if (s === 4 && prob(20)) say(m, ["beep, beep!", "Boop bop boop beep.", "kkkiiiill mmme", "I wwwaaannntt tttoo dddiiieeee..."]);
  },
});
transformation({
  id: "xeno",
  newForm: "/mob/living/carbon/alien/humanoid/hunter",
  stages: [[], ["Your throat feels scratchy.", "<span class='danger'>Kill...</span>"], ["<span class='danger'>Your throat feels very scratchy.</span>", "Your skin feels tight.", "<span class='danger'>You can feel something move...inside.</span>"], ["<span class='danger'>Your skin feels very tight.</span>", "<span class='danger'>Your blood boils!</span>", "<span class='danger'>You can feel... something...inside you.</span>"], ["<span class='danger'>Your skin feels as if it's about to burst off!</span>"]],
  extra: (m, s) => {
    if (s === 3 && prob(4)) {
      m.toChat("<span class='danger'>You feel a stabbing pain in your head.</span>");
      m.unconscious(40);
    } else if (s === 4 && prob(20)) say(m, ["You look delicious.", "Going to... devour you...", "Hsssshhhhh!"]);
  },
});
const JELLY_KIN = new Set(["slime", "stargazer", "lum"]);
transformation({
  id: "slime",
  newForm: "/mob/living/simple_animal/slime/random",
  stages: [["You don't feel very well."], ["Your skin feels a little slimy."], ["<span class='danger'>Your appendages are melting away.</span>", "<span class='danger'>Your limbs begin to lose their shape.</span>"], ["<span class='danger'>You are turning into a slime.</span>"], ["<span class='danger'>You have become a slime.</span>"]],
  extra: (m, s, inf) => {
    // slimepeople go straight to the end; everyone else becomes a slimeperson on the way
    if (s === 1 && JELLY_KIN.has(m.speciesId)) inf.stage = 5;
    if (s === 3 && !JELLY_KIN.has(m.speciesId)) m.setSpecies("slime");
  },
});
transformation({
  id: "corgi",
  newForm: "/mob/living/simple_animal/pet/dog/corgi",
  stages: [["BARK."], ["You feel the need to wear silly hats."], ["<span class='danger'>Must... eat... chocolate....</span>", "<span class='danger'>YAP</span>"], ["<span class='danger'>Visions of washing machines assail your mind!</span>"], ["<span class='danger'>AUUUUUU!!!</span>"]],
  extra: (m, s) => {
    if (s === 3 && prob(8)) say(m, ["YAP", "Woof!"]);
    else if (s === 4 && prob(20)) say(m, ["Bark!", "AUUUUUU"]);
  },
});
transformation({
  id: "morph",
  newForm: "/mob/living/simple_animal/hostile/morph",
  stages: [["Your stomach rumbles."], ["Your skin feels saggy."], ["<span class='danger'>Your appendages are melting away.</span>", "<span class='danger'>Your limbs begin to lose their shape.</span>"], ["<span class='danger'>You're ravenous.</span>"], ["<span class='danger'>You have become a morph.</span>"]],
});
transformation({
  id: "gondola",
  newForm: "/mob/living/simple_animal/pet/gondola",
  stages: [["You seem a little lighter in your step."], ["You catch yourself smiling for no reason."], ["<span class='danger'>A cruel sense of calm overcomes you.</span>", "<span class='danger'>You can't feel your arms!</span>", "<span class='danger'>You let go of the urge to hurt clowns.</span>"], ["<span class='danger'>You can't feel your arms. It does not bother you anymore.</span>", "<span class='danger'>You forgive the clown for hurting you.</span>"], ["<span class='danger'>You have become a Gondola.</span>"]],
  extra: (m, s) => {
    if (s < 2) return;
    if (prob(5)) m.emote("smile", false);
    if (prob(20)) m.reagents?.add("/datum/reagent/pax", 5);
    if (s === 4 && prob(2)) {
      m.toChat("<span class='danger'>You let go of what you were holding.</span>");
      const held = m.held[m.activeHand];
      if (held) m.dropItem(held);
    }
  },
});
transformation({
  id: "dragon",
  newForm: "/mob/living/simple_animal/hostile/megafauna/dragon/lesser",
  stages: [["Your bones ache."], ["Your skin feels scaly."], ["<span class='danger'>You have an overwhelming urge to terrorize some peasants.</span>", "<span class='danger'>Your teeth feel sharper.</span>"], ["<span class='danger'>Your blood burns.</span>"], ["<span class='danger'>You're a fucking dragon. However, any previous allegiances you held still apply. It'd be incredibly rude to eat your still human friends for no reason.</span>"]],
});

// ---- the reagents that carry them ----
const injected = (method: number, vol: number) => method === PATCH || method === INGEST || method === INJECT || (method === VAPOR && prob(Math.min(vol, 100)));
registerReagentEffect("/datum/reagent/nanomachines", { touch: (m, method, vol) => { if (injected(method, vol)) infect(m, "transformation/robot", true); } });
registerReagentEffect("/datum/reagent/xenomicrobes", { touch: (m, method, vol) => { if (injected(method, vol)) infect(m, "transformation/xeno", true); } });
registerReagentEffect("/datum/reagent/tranquility", { touch: (m, method, vol) => { if (injected(method, vol)) infect(m, "transformation/gondola", true); } });
// TOUCH is 1: anything but a splash
registerReagentEffect("/datum/reagent/aslimetoxin", { touch: (m, method) => { if (method !== 1) infect(m, "transformation/slime", true); } });
registerReagentEffect("/datum/reagent/gluttonytoxin", { touch: (m) => void infect(m, "transformation/morph", true) });

// ---- the bottle of dragon's blood ----
export class DragonsBlood extends Item {
  override type = "/obj/item/dragons_blood";
  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return;
    switch (rand(1, 4)) {
      case 1:
        user.toChat("<span class='danger'>Your appearance morphs to that of a very small humanoid ash dragon! You get to look like a freak without the cool abilities.</span>");
        user.mutantColor = "#a02720";
        user.features = { ...user.features, tail: "Dark Tiger", snout: "Sharp", horns: "Curled", frills: "None", spines: "Long" };
        user.eyeColor = "#fee5a3";
        user.setSpecies("lizard");
        break;
      case 2:
        user.toChat("<span class='danger'>Your flesh begins to melt! Miraculously, you seem fine otherwise.</span>");
        user.setSpecies("skeleton");
        break;
      case 3:
        user.toChat("<span class='danger'>Power courses through you! You can now shift your form at will.</span>");
        // shapeshift/dragon
        user.addAction({ id: "dragon_shift", name: "Dragon Form", icon: "icons/mob/actions/actions_spells", state: "shapeshift", bg: "bg_spell", use: () => {
          const u = user as Human & { nextDragonShift?: number };
          if ((u.nextDragonShift ?? -1) > world.time) return user.toChat("<span class='warning'>Dragon Form is still recharging!</span>");
          u.nextDragonShift = world.time + 200;
          user.say("RAAAAAAAAWR!");
          shapeshiftInto(user, "/mob/living/simple_animal/hostile/megafauna/dragon/lesser");
        } });
        break;
      case 4:
        user.toChat("<span class='danger'>You feel like you could walk straight through lava now.</span>");
        user.traits.add(Trait.Lavaproof);
        break;
    }
    user.playSound("sound/items/drink.ogg", rand(10, 50), true);
    log(LogCategory.Game, `${user.ckey ?? "npc"}/${user.realName} drank dragon's blood`);
    this.qdel();
  }
}
registerType("/obj/item/dragons_blood", DragonsBlood);
