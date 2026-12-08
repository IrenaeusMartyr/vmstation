// Exosuit wreckage, from code/game/mecha/mecha_wreckage.dm. Welders cut sheets, rods and sometimes a limb out of it,
// wirecutters pull cable, a crowbar pries out whatever equipment, cell and tank survived. An AI that was piloting the
// mech is left dead inside with a recovery beacon, and an intelliCard can pull it back out.
import { ghostOf } from "../mobs/observer";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Living } from "../mobs/living";
import { AI } from "../mobs/silicon";
import { pick, prob } from "../util";

/** The limbs each wreck might still have intact. Two rolls at 40% move one into the welder salvage */
const WRECK_PARTS: Record<string, string[]> = {
  gygax: ["gygax_torso", "gygax_head", "gygax_left_arm", "gygax_right_arm", "gygax_left_leg", "gygax_right_leg"],
  ripley: ["ripley_torso", "ripley_left_arm", "ripley_right_arm", "ripley_left_leg", "ripley_right_leg"],
  mkii: ["ripley_torso", "ripley_left_arm", "ripley_right_arm", "ripley_left_leg", "ripley_right_leg"],
  firefighter: ["ripley_torso", "ripley_left_arm", "ripley_right_arm", "ripley_left_leg", "ripley_right_leg", "/obj/item/clothing/suit/fire"],
  honker: ["/obj/item/mecha_parts/chassis/honker", "honker_torso", "honker_head", "honker_left_arm", "honker_right_arm", "honker_left_leg", "honker_right_leg"],
  durand: ["durand_torso", "durand_head", "durand_left_arm", "durand_right_arm", "durand_left_leg", "durand_right_leg"],
  odysseus: ["odysseus_torso", "odysseus_head", "odysseus_left_arm", "odysseus_right_arm", "odysseus_left_leg", "odysseus_right_leg"],
};

export class MechWreckage extends Structure {
  override type = "/obj/structure/mecha_wreckage";
  override density = true;
  override anchored = false;
  welderSalvage = ["/obj/item/stack/sheet/plasteel", "/obj/item/stack/sheet/metal", "/obj/item/stack/rods"];
  wirecuttersSalvage = ["/obj/item/stack/cable_coil"];
  crowbarSalvage: Movable[] = [];
  salvageNum = 5;
  /** A dead AI pilot waiting to be recovered */
  ai: Living | null = null;

  override initialize() {
    super.initialize();
    const parts = [...(WRECK_PARTS[this.type.split("/").pop()!] ?? [])].map((p) => (p.startsWith("/") ? p : `/obj/item/mecha_parts/part/${p}`));
    for (let i = 0; i < 2; i++) {
      if (parts.length && prob(40)) {
        const part = pick(parts);
        this.welderSalvage.push(part);
        parts.splice(parts.indexOf(part), 1);
      }
    }
  }

  /** Initialize(mapload, AI_pilot): the shock of the shutdown leaves the AI's files corrupted */
  takeAi(ai: Living) {
    this.ai = ai;
    ai.adjustFireLoss(150);
    if (ai.stat !== Stat.Dead) ai.death();
    ai.forceMove(this);
    this.updateIcon();
    if (ai instanceof AI) ai.controlledMech = null;
    ai.remoteControl = null;
  }

  override buildOverlays(): Overlay[] {
    return this.ai ? [{ icon: "icons/obj/projectiles.dmi", state: "green_laser" } as Overlay] : [];
  }

  override examine(user: Mob): string[] {
    const l = super.examine(user);
    if (this.ai) l.push("<span class='notice'>The AI recovery beacon is active.</span>");
    return l;
  }

  override attackBy(item: Item, user: Mob): boolean | Promise<boolean> {
    if (item.toolBehaviour === "welder") return this.cut(item, user, this.welderSalvage, true);
    if (item.toolBehaviour === "wirecutter") return this.cut(item, user, this.wirecuttersSalvage, false);
    if (item.toolBehaviour === "crowbar") {
      if (!this.crowbarSalvage.length) {
        user.toChat(`<span class='warning'>You don't see anything that can be pried with ${e(item.name)}!</span>`);
        return true;
      }
      const s = pick(this.crowbarSalvage);
      this.crowbarSalvage = this.crowbarSalvage.filter((x) => x !== s);
      if (s.loc === this) {
        s.forceMove(user.getTurf());
        user.visibleMessage(`${e(user.name)} pries ${e(s.name)} from ${e(this.name)}.`, `<span class='notice'>You pry ${e(s.name)} from ${e(this.name)}.</span>`);
      }
      return true;
    }
    return super.attackBy(item, user);
  }

  private async cut(item: Item, user: Mob, list: string[], welder: boolean): Promise<boolean> {
    if (this.salvageNum <= 0 || !list.length) {
      user.toChat(`<span class='warning'>You don't see anything that can be cut with ${e(item.name)}!</span>`);
      return true;
    }
    if (welder && !(await item.useTool(this, user, 0, 50))) return true;
    const type = prob(70) ? pick(list) : null;
    if (!type) {
      user.toChat(`<span class='warning'>You fail to salvage anything valuable from ${e(this.name)}!</span>`);
      return true;
    }
    const t = user.getTurf();
    if (!t) return true;
    const n = world.spawn(type, t);
    user.visibleMessage(`${e(user.name)} cuts ${e(n.name)} from ${e(this.name)}.`, `<span class='notice'>You cut ${e(n.name)} from ${e(this.name)}.</span>`);
    if (type.startsWith("/obj/item/mecha_parts/part")) list.splice(list.indexOf(type), 1);
    this.salvageNum--;
    return true;
  }

  /** transfer_ai(): AIs only go one way, from the wreck to the card */
  transferAi(interaction: number, user: Mob, _AI: Living | null, card: Item & { ai: Living | null; updateIcon(): void }) {
    if (interaction !== 1) return;
    // No AI in the wreck
    if (!this.ai) return user.toChat("<span class='warning'>No AI backups found.</span>");
    const ai = this.ai;
    this.ai = null;
    // The recovery beacon overlay goes
    this.updateIcon();
    ai.forceMove(card);
    card.ai = ai;
    // A connected AI player hears about it; otherwise their ghost gets a heads-up that it is probably going to be fixed
    if (ai.client) ai.toChat("The remains of your file system have been recovered on a mobile storage device.");
    else ghostOf(ai)?.notifyCloning("You have been recovered from the wreckage!", "sound/effects/genetics", card);
    user.toChat(`<span class='boldnotice'>Backup files recovered</span>: ${e(ai.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) salvaged from ${e(this.name)} and stored within local memory.`);
  }
}

registerType("/obj/structure/mecha_wreckage", MechWreckage);
