// Mecha wreckage (mecha_wreckage.dm)
import { escapeHtml as e } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { Structure } from "../objects/structures";
import { notifyGhostCloning } from "../mobs/observer";
import type { AI } from "../mobs/silicon";
import type { Intellicard } from "../silicon/aicore";
import { AI_TRANS_TO_CARD } from "../silicon/aicore";
import { pick, prob, rand } from "../util";

/** /obj/structure/mecha_wreckage */
export class MechWreckage extends Structure {
  override type = "/obj/structure/mecha_wreckage";
  welderSalvage: string[] = ["/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/metal", "/obj/item/stack/rods"];
  wirecuttersSalvage: string[] = ["/obj/item/stack/cable_coil"];
  crowbarSalvage: Movable[] = [];
  salvageNum = 5;
  /** AIs to be salvaged */
  AI: AI | null = null;
  /** Initialize(mapload, AI_pilot) */
  aiInWreck: AI | null = null;

  override initialize() {
    super.initialize();
    const AIPilot = this.aiInWreck;
    this.aiInWreck = null;
    // Type-checking for this is already done in mecha/Destroy()
    if (!AIPilot) return;

    this.AI = AIPilot;
    // Give the AI a bit of damage from the "shock" of being suddenly shut down
    this.AI.applyDamage(150, "burn");
    // The damage is not enough to kill the AI, but to be 'corrupted files' in need of repair.
    this.AI.death();
    // Put the dead AI inside the wreckage for recovery
    this.AI.forceMove(this);
    // Overlay for the recovery beacon
    this.addOverlay({ icon: "icons/obj/projectiles.dmi", state: "green_laser" });
    this.AI.controlledMech = null;
    this.AI.remoteControl = null;
  }

  /** the two rolls at 40% that put an intact limb into the welder salvage */
  protected salvageParts(parts: string[]) {
    for (let i = 0; i < 2; i++) {
      if (parts.length && prob(40)) {
        const part = pick(parts);
        this.welderSalvage.push(part);
        parts.splice(parts.indexOf(part), 1);
      }
    }
  }

  override examine(user: Mob): string[] {
    const ret = super.examine(user);
    if (this.AI) ret.push("<span class='notice'>The AI recovery beacon is active.</span>");
    return ret;
  }

  override async attackBy(I: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (I.toolBehaviour === "welder") {
      if (this.salvageNum <= 0 || !this.welderSalvage.length) {
        user.toChat(`<span class='warning'>You don't see anything that can be cut with ${e(I.name)}!</span>`);
        return true;
      }

      if (!(await I.useTool(this, user, 0, 50))) return true;

      const type = prob(70) ? pick(this.welderSalvage) : null;
      if (type) {
        const N = world.spawn(type, user.getTurf());
        user.visibleMessage(`${e(user.name)} cuts ${e(N.name)} from ${e(this.name)}.`, `<span class='notice'>You cut ${e(N.name)} from ${e(this.name)}.</span>`);
        if (N.isType("/obj/item/mecha_parts/part")) this.welderSalvage = this.welderSalvage.filter((t) => t !== type);
        this.salvageNum--;
      } else user.toChat(`<span class='warning'>You fail to salvage anything valuable from ${e(this.name)}!</span>`);
      return true;
    } else if (I.toolBehaviour === "wirecutter") {
      if (this.salvageNum <= 0) {
        user.toChat(`<span class='warning'>You don't see anything that can be cut with ${e(I.name)}!</span>`);
        return true;
      } else if (this.wirecuttersSalvage.length) {
        const type = prob(70) ? pick(this.wirecuttersSalvage) : null;
        if (type) {
          const N = world.spawn(type, user.getTurf());
          user.visibleMessage(`${e(user.name)} cuts ${e(N.name)} from ${e(this.name)}.`, `<span class='notice'>You cut ${e(N.name)} from ${e(this.name)}.</span>`);
          this.salvageNum--;
        } else user.toChat(`<span class='warning'>You fail to salvage anything valuable from ${e(this.name)}!</span>`);
      }
      return true;
    } else if (I.toolBehaviour === "crowbar") {
      if (this.crowbarSalvage.length) {
        const S = pick(this.crowbarSalvage);
        if (S) {
          S.forceMove(user.dropLocation());
          this.crowbarSalvage = this.crowbarSalvage.filter((x) => x !== S);
          user.visibleMessage(`${e(user.name)} pries ${e(S.name)} from ${e(this.name)}.`, `<span class='notice'>You pry ${e(S.name)} from ${e(this.name)}.</span>`);
        }
        return true;
      } else user.toChat(`<span class='warning'>You don't see anything that can be pried with ${e(I.name)}!</span>`);
      return true;
    }
    return super.attackBy(I, user, params);
  }

  /** transfer_ai(): proc called on the wreck by the AI card. */
  transferAi(interaction: number, user: Mob, _AI: AI | null, card: Intellicard) {
    // AIs can only be transferred in one direction, from the wreck to the card.
    if (interaction !== AI_TRANS_TO_CARD) return;
    const AI = this.AI;
    // No AI in the wreck
    if (!AI) {
      user.toChat("<span class='warning'>No AI backups found.</span>");
      return;
    }
    // Remove the recovery beacon overlay
    this.cutOverlays();
    // Move the dead AI to the card.
    AI.forceMove(card);
    card.AI = AI;
    // AI player is still in the dead AI and is connected
    if (AI.client) AI.toChat("The remains of your file system have been recovered on a mobile storage device.");
    // Give the AI a heads-up that it is probably going to get fixed.
    else notifyGhostCloning(AI, "You have been recovered from the wreckage!", "sound/effects/genetics", card);
    user.toChat(`<span class='boldnotice'>Backup files recovered</span>: ${e(AI.name)} (${rand(1000, 9999)}.exe) salvaged from ${e(this.name)} and stored within local memory.`);
  }
}

/** /obj/structure/mecha_wreckage/gygax */
class GygaxWreckage extends MechWreckage {
  override type = "/obj/structure/mecha_wreckage/gygax";

  override initialize() {
    super.initialize();
    this.salvageParts(["/obj/item/mecha_parts/part/gygax_torso", "/obj/item/mecha_parts/part/gygax_head", "/obj/item/mecha_parts/part/gygax_left_arm", "/obj/item/mecha_parts/part/gygax_right_arm", "/obj/item/mecha_parts/part/gygax_left_leg", "/obj/item/mecha_parts/part/gygax_right_leg"]);
  }
}

const RIPLEY_PARTS = ["/obj/item/mecha_parts/part/ripley_torso", "/obj/item/mecha_parts/part/ripley_left_arm", "/obj/item/mecha_parts/part/ripley_right_arm", "/obj/item/mecha_parts/part/ripley_left_leg", "/obj/item/mecha_parts/part/ripley_right_leg"];

/** /obj/structure/mecha_wreckage/ripley; the MK-II and the firefighter roll again after it */
class RipleyWreckage extends MechWreckage {
  override type = "/obj/structure/mecha_wreckage/ripley";

  override initialize() {
    super.initialize();
    this.salvageParts([...RIPLEY_PARTS]);
    if (this.isType("/obj/structure/mecha_wreckage/ripley/mkii")) this.salvageParts([...RIPLEY_PARTS]);
    else if (this.isType("/obj/structure/mecha_wreckage/ripley/firefighter")) this.salvageParts([...RIPLEY_PARTS, "/obj/item/clothing/suit/fire"]);
  }
}

/** /obj/structure/mecha_wreckage/honker */
class HonkerWreckage extends MechWreckage {
  override type = "/obj/structure/mecha_wreckage/honker";

  override initialize() {
    super.initialize();
    this.salvageParts(["/obj/item/mecha_parts/chassis/honker", "/obj/item/mecha_parts/part/honker_torso", "/obj/item/mecha_parts/part/honker_head", "/obj/item/mecha_parts/part/honker_left_arm", "/obj/item/mecha_parts/part/honker_right_arm", "/obj/item/mecha_parts/part/honker_left_leg", "/obj/item/mecha_parts/part/honker_right_leg"]);
  }
}

/** /obj/structure/mecha_wreckage/durand */
class DurandWreckage extends MechWreckage {
  override type = "/obj/structure/mecha_wreckage/durand";

  override initialize() {
    super.initialize();
    this.salvageParts(["/obj/item/mecha_parts/part/durand_torso", "/obj/item/mecha_parts/part/durand_head", "/obj/item/mecha_parts/part/durand_left_arm", "/obj/item/mecha_parts/part/durand_right_arm", "/obj/item/mecha_parts/part/durand_left_leg", "/obj/item/mecha_parts/part/durand_right_leg"]);
  }
}

/** /obj/structure/mecha_wreckage/odysseus */
class OdysseusWreckage extends MechWreckage {
  override type = "/obj/structure/mecha_wreckage/odysseus";

  override initialize() {
    super.initialize();
    this.salvageParts(["/obj/item/mecha_parts/part/odysseus_torso", "/obj/item/mecha_parts/part/odysseus_head", "/obj/item/mecha_parts/part/odysseus_left_arm", "/obj/item/mecha_parts/part/odysseus_right_arm", "/obj/item/mecha_parts/part/odysseus_left_leg", "/obj/item/mecha_parts/part/odysseus_right_leg"]);
  }
}

registerType("/obj/structure/mecha_wreckage", MechWreckage);
registerType("/obj/structure/mecha_wreckage/gygax", GygaxWreckage);
registerType("/obj/structure/mecha_wreckage/ripley", RipleyWreckage);
registerType("/obj/structure/mecha_wreckage/honker", HonkerWreckage);
registerType("/obj/structure/mecha_wreckage/durand", DurandWreckage);
registerType("/obj/structure/mecha_wreckage/odysseus", OdysseusWreckage);
