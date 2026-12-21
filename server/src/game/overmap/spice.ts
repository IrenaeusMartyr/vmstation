// The orange spice of Saffra (a departure, docs/2026-12-20-space.md). It blooms in fields on the desert's sand and is
// scooped up by hand. Taken, it opens the mind: telepathy at once, mind reading as the dose grows, telekinesis at a
// strong one, and at the strongest the Voice, a command that others obey (the colossus' voice of god, weaker).
// Enough of it over time stains the eyes a deep blue for good. It is addictive, and too much at once is an overdose.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { Structure } from "../objects/structures";
import { Reagent, REAGENTS_METABOLISM, registerReagent, type ReagentMob } from "../reagents/reagent";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { getDNA } from "../genetics/dna";
import { MUT_OTHER, TELEPATHY, MINDREAD, TK } from "../genetics/mutation";
import { voiceOfGod } from "../medical/internal_organs/vocal_cords";
import { prompts } from "../input";
import { spiceDug } from "./planet_life";
import { prob } from "../util";

export const SPICE = "/datum/reagent/drug/spice";
const SPICE_ITEM = "/obj/item/reagent_containers/food/snacks/spice";
const SPICE_COLOR = "#E8731A";
/** Units taken over a lifetime before the eyes stay blue */
const BLUE_EYES_AT = 25;
const SPICE_BLUE = "#1f4bff";
/** The Voice's own cooldown on top of what the command costs */
const VOICE_COOLDOWN = 600;

defineType(SPICE, "/datum/reagent/drug", {
  name: "Spice",
  description: "A fine orange powder from the sands of Saffra. It smells of cinnamon and of something much older.",
  color: SPICE_COLOR,
  reagentState: 1,
  tasteDescription: "cinnamon and the desert wind",
});

defineType(SPICE_ITEM, "/obj/item/reagent_containers/food/snacks", {
  name: "handful of spice",
  desc: "Orange powder, scooped from the sand. It smells of cinnamon. Taking it is said to open the mind.",
  icon: "icons/obj/objects.dmi",
  iconState: "ash",
  color: SPICE_COLOR,
  listReagents: { [SPICE]: 5 },
  bitesize: 5,
  tastes: { "cinnamon": 1, "sand": 1 },
  fillingColor: SPICE_COLOR,
  grindResults: { [SPICE]: 5 },
});

defineType("/obj/item/paper/spice_journal", "/obj/item/paper", {
  name: "harvester's journal",
  info: "Day 12. The orange stuff is everywhere once you know to look. Taste of cinnamon. Hassan took a pinch and swore he heard me thinking.<br><br>Day 15. Took some myself. Heard all of them. Hassan's right, and it gets stronger the more you take. Moved a wrench without touching it.<br><br>Day 19. Can't stop. Without it everything is grey and quiet. Hassan's eyes have gone blue, all of them, even the whites.<br><br>Day 23. Engines gone. Water nearly gone. It doesn't matter. I said STOP to the sandstorm and for a moment I swear it listened.",
});

/** What the station's cargo pays for it: a handful is worth a crate of most things, and the price drops as it floods in */
defineType("/datum/export/spice", "/datum/export", {
  cost: 250,
  unitName: "handful of spice",
  message: "of the orange spice of Saffra",
  exportTypes: [{ $type: SPICE_ITEM }],
});

/** /obj/structure/spice_deposit: a patch of orange in the sand */
defineType("/obj/structure/spice_deposit", "/obj/structure", {
  name: "spice bloom",
  desc: "A patch of fine orange powder in the sand, smelling of cinnamon. It could be scooped up by hand.",
  icon: "icons/obj/objects.dmi",
  iconState: "ash",
  color: SPICE_COLOR,
  density: false,
  anchored: true,
  layer: 2.1,
});
export class SpiceDeposit extends Structure {
  override type = "/obj/structure/spice_deposit";
  /** Handfuls left in it */
  amount = 2;
  override initialize() {
    super.initialize();
    this.amount = 1 + Math.floor(Math.random() * 3);
  }
  override attackHand(user: Mob): boolean {
    if (!(user instanceof Living)) return false;
    void this.harvest(user);
    return true;
  }
  override attackBy(item: import("../../engine/item").Item, user: Mob): boolean {
    if (item.isType("/obj/item/shovel")) {
      void this.harvest(user);
      return true;
    }
    return super.attackBy(item, user) as boolean;
  }
  async harvest(user: Mob) {
    user.visibleMessage(`<span class='notice'>${e(user.name)} starts scooping up the spice.</span>`, "<span class='notice'>You start scooping up the spice.</span>");
    this.playSound("sound/effects/shovel_dig.ogg", 40, true);
    if (!(await user.doAfter(20, this))) return;
    if (this.destroyed || this.amount <= 0) return;
    this.amount--;
    const T = this.getTurf();
    const handful = world.spawn(SPICE_ITEM, T);
    // Digging carries through the sand, and something down there listens for it (planet_life.ts)
    if (T) spiceDug(T, user);
    user.putInHands?.(handful as never);
    user.toChat("<span class='notice'>You scoop up a handful of the orange spice. It smells of cinnamon.</span>");
    if (this.amount <= 0) this.qdel();
  }
}
registerType("/obj/structure/spice_deposit", SpiceDeposit);

/** How much spice each mob has ever taken: the eyes go blue past BLUE_EYES_AT */
const taken = new WeakMap<Mob, number>();
/** The powers the spice gave, so only those are taken away */
const granted = new WeakMap<Mob, Set<string>>();

/** /datum/reagent/drug/spice */
export class SpiceReagent extends Reagent {
  override type = SPICE;
  override name = "Spice";
  override metabolizationRate = 0.2 * REAGENTS_METABOLISM;
  override overdoseThreshold = 40;
  override addictionThreshold = 15;
  override tasteDescription = "cinnamon and the desert wind";

  override onMobAdd(M: ReagentMob) {
    if (!(M instanceof Living)) return;
    M.toChat("<span class='notice'>The world sharpens. You can hear minds, faintly, like voices in another room.</span>");
    M.playSoundLocal("sound/ambience/ambimystery.ogg", 40);
  }

  override onMobLife(M: ReagentMob): void {
    if (M instanceof Carbon) {
      const total = (taken.get(M) ?? 0) + this.metabolizationRate;
      taken.set(M, total);
      this.grant(M, TELEPATHY, 0);
      this.grant(M, MINDREAD, 5);
      this.grant(M, TK, 10);
      this.voice(M);
      if (M instanceof Human && total >= BLUE_EYES_AT && M.eyeColor !== SPICE_BLUE) {
        M.eyeColor = SPICE_BLUE;
        M.updateIcon();
        M.toChat("<span class='warning'>Your eyes burn, then cool. When you blink, the world has a blue edge to it.</span>");
      }
      if (prob(4)) M.toChat(`<span class='notice'>${["You smell cinnamon.", "You hear the sand shifting, very far away.", "For a moment you know what someone nearby is about to do.", "Everything is very clear."][Math.floor(Math.random() * 4)]}</span>`);
    }
    super.onMobLife(M);
  }

  /** A power while there is this much in the blood */
  private grant(M: Carbon, mutation: string, volume: number) {
    const has = granted.get(M) ?? new Set<string>();
    granted.set(M, has);
    const dna = getDNA(M);
    if (!dna) return;
    if (this.volume >= volume) {
      if (has.has(mutation) || dna.checkMutation(mutation)) return;
      // add_mutation() answers whether the mutation refused to take
      dna.addMutation(mutation, MUT_OTHER);
      if (dna.checkMutation(mutation)) has.add(mutation);
    } else if (has.has(mutation)) {
      dna.removeMutation(mutation);
      has.delete(mutation);
    }
  }

  /** The Voice, for a strong dose */
  private voice(M: Carbon) {
    const has = granted.get(M)!;
    if (this.volume >= 15 && !has.has("voice")) {
      has.add("voice");
      M.addAction({
        id: "spice_voice",
        name: "The Voice",
        icon: "icons/mob/actions/actions_spells",
        state: "voice_of_god",
        desc: "Speak a command that those who hear it cannot help but obey.",
        isAvailable: (m) => (voiceReady.get(m) ?? 0) <= world.time,
        use: (m) => void useVoice(m),
      });
      M.toChat("<span class='notice'>Your voice feels heavy with something. If you spoke now, they would listen.</span>");
    } else if (this.volume < 15 && has.has("voice")) {
      has.delete("voice");
      M.removeAction("spice_voice");
    }
  }

  override onMobEndMetabolize(M: ReagentMob): void {
    const has = granted.get(M as Mob);
    if (M instanceof Carbon && has) {
      const dna = getDNA(M);
      for (const mutation of has) if (mutation !== "voice") dna?.removeMutation(mutation);
      if (has.has("voice")) M.removeAction("spice_voice");
      has.clear();
      M.toChat("<span class='warning'>The voices fade. The world goes grey and quiet again.</span>");
    }
    super.onMobEndMetabolize(M);
  }

  override overdoseProcess(M: ReagentMob): void {
    if (M instanceof Carbon) {
      M.hallucination = Math.max(M.hallucination, 30);
      M.adjustOrganLoss("brain", 0.5);
      if (prob(10)) M.toChat("<span class='userdanger'>You see everything at once: every path, every ending. It is too much.</span>");
    }
    super.overdoseProcess(M);
  }

  override addictionActStage1(M: ReagentMob) {
    if (M instanceof Living && prob(5)) M.toChat("<span class='notice'>You think of cinnamon.</span>");
    super.addictionActStage1(M);
  }
  override addictionActStage3(M: ReagentMob) {
    if (M instanceof Carbon && prob(10)) {
      M.toChat("<span class='warning'>Everything is so quiet without the spice.</span>");
      M.jitteriness = Math.max(M.jitteriness, 10);
    }
    super.addictionActStage3(M);
  }
  override addictionActStage4(M: ReagentMob) {
    if (M instanceof Carbon && prob(15)) {
      M.toChat("<span class='danger'>You need the spice. You need it.</span>");
      M.adjustToxLoss(1);
      M.jitteriness = Math.max(M.jitteriness, 20);
    }
    super.addictionActStage4(M);
  }
}
registerReagent(SpiceReagent);

const voiceReady = new WeakMap<Mob, number>();
async function useVoice(m: Mob) {
  if (!(m instanceof Living) || (voiceReady.get(m) ?? 0) > world.time) return;
  const command = await prompts.text(m, "The Voice", "Speak a command", 64, "");
  if (!command || m.destroyed || m.stat || (voiceReady.get(m) ?? 0) > world.time) return;
  m.playSound("sound/magic/clockwork/invoke_general.ogg", 60, true, 4);
  const cost = voiceOfGod(command.toUpperCase(), m, ["colossus", "yell"], 0.5);
  voiceReady.set(m, world.time + VOICE_COOLDOWN + cost);
}

/** How much spice a mob has ever taken */
export function spiceTaken(m: Mob) {
  return taken.get(m) ?? 0;
}
