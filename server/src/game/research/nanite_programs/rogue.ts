// Programs generated through degradation of other complex programs (nanite_programs/rogue.dm).
// They generally cause minor damage or annoyance. "Glitch", the last stop, only eats nanites and needs no class
import { escapeHtml } from "../../../engine/atom";
import { Carbon } from "../../mobs/human";
import { locationAccessible } from "../../medical/surgery";
import { pick, prob, pTheir, rand } from "../../util";
import { NaniteProgram, registerProgram } from "../nanites";

/** Necrosis: what generic body-affecting programs decay into */
class Necrotic extends NaniteProgram {
  override activeEffect() {
    this.host.adjustBruteLoss(0.75, true);
    if (prob(1)) this.host.toChat("<span class='warning'>You feel a mild ache from somewhere inside you.</span>");
  }
}

/** Toxin Buildup: what programs that don't directly interact with the body decay into */
class Toxic extends NaniteProgram {
  override activeEffect() {
    this.host.adjustToxLoss(0.5);
    if (prob(1)) this.host.toChat("<span class='warning'>You feel a bit sick.</span>");
  }
}

/** Hypoxemia: what generic blood-affecting programs decay into */
class Suffocating extends NaniteProgram {
  override activeEffect() {
    this.host.adjustOxyLoss(3, false);
    if (prob(1)) this.host.toChat("<span class='warning'>You feel short of breath.</span>");
  }
}

/** Neuro-Necrosis: what generic brain-affecting programs decay into */
class BrainDecay extends NaniteProgram {
  override activeEffect() {
    if (prob(4)) this.host.hallucination = Math.min(15, this.host.hallucination);
    this.host.adjustOrganLoss("brain", 1);
  }
}

/** Brain Misfire: what they can also decay into */
class BrainMisfire extends NaniteProgram {
  override activeEffect() {
    if (!prob(10)) return;
    const host = this.host;
    switch (rand(1, 4)) {
      case 1: host.hallucination += 15; break;
      case 2: host.confused += 10; break;
      case 3: host.drowsyness += 10; break;
      case 4: host.slurring += 10; break;
    }
  }
}

/** Dermalysis: what generic skin-affecting programs decay into */
class SkinDecay extends NaniteProgram {
  override activeEffect() {
    const host = this.host;
    host.adjustBruteLoss(0.25);
    if (!prob(5)) return;
    const zone = pick(["head", "chest", "r_arm", "l_arm", "r_leg", "l_leg"]);
    const part = host instanceof Carbon ? host.getBodypart(zone) : null;
    if (!part) return;
    const canScratch = !host.incapacitated() && locationAccessible(host, zone);
    const itch = `<span class='warning'>Your ${escapeHtml(part.name)} itches. ${canScratch ? " You scratch it." : ""}</span>`;
    if (canScratch) host.visibleMessage(`<span class='warning'>${escapeHtml(host.name)} scratches ${pTheir(host)} ${escapeHtml(part.name)}.</span>`, itch);
    else host.toChat(itch);
  }
}

/** Nerve Decay: what generic nerve-affecting programs decay into */
class NerveDecay extends NaniteProgram {
  override activeEffect() {
    const host = this.host;
    if (prob(5)) {
      host.toChat("<span class='warning'>You feel unbalanced!</span>");
      host.confused += 10;
    } else if (prob(4)) {
      host.toChat("<span class='warning'>You can't feel your hands!</span>");
      host.dropAllHeld();
    } else if (prob(4)) {
      host.toChat("<span class='warning'>You can't feel your legs!</span>");
      host.paralyze(3000);
    }
  }
}

registerProgram("necrotic", Necrotic);
registerProgram("toxic", Toxic);
registerProgram("suffocating", Suffocating);
registerProgram("brain_decay", BrainDecay);
registerProgram("brain_misfire", BrainMisfire);
registerProgram("skin_decay", SkinDecay);
registerProgram("nerve_decay", NerveDecay);
