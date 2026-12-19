// Choice beacons (game/objects/items/miscellaneous.dm, devices/instruments.dm, holy_weapons.dm): pick something from
// the beacon's list and it arrives by bluespace supply pod (augments are transported straight to your feet). The
// curator's heroic kits, the musician's instruments, the augment beacon, and the chaplain's armaments, which hold
// one choice for the whole round.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { launchPod, type SupplyPod } from "../cargo/supplypod";
import { mindOf } from "../mind";
import { registerUI } from "../ui";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

/** typesof(path) as initial(name) = path */
function namesOf(paths: readonly string[]): Map<string, string> {
  return new Map(paths.map((p) => [String(initial(p, "name") ?? p), p]));
}

/** /obj/item/choice_beacon */
export class ChoiceBeacon extends Item {
  override type = "/obj/item/choice_beacon";
  uses = 1;

  override attackSelf(user: Mob) {
    if (this.canUseBeacon(user)) {
      this.generateOptions(user);
    }
  }

  /** generate_display_names(): name to type */
  protected generateDisplayNames(): Map<string, string> {
    return new Map();
  }

  /** canUseBeacon(): able to act, and next to it or holding it */
  protected canUseBeacon(user: Mob): boolean {
    if (!user.incapacitated() && (user.adjacent(this) || user.holds(this))) {
      return true;
    }
    this.playSound("sound/machines/buzz-sigh.ogg", 40, true);
    return false;
  }

  private generateOptions(M: Mob): void {
    const displayNames = this.generateDisplayNames();
    if (!displayNames.size) {
      return;
    }
    M.client?.openWindow({ id: `picker:choicebeacon${this.id}`, kind: "picker", title: "Select an Item", width: 320, height: 360, data: { ui: "choicebeacon", action: "pick", arg: "choice", extra: { src: this.id }, prompt: "Which item would you like to order?", options: [...displayNames.keys()].map((k) => ({ id: k, name: k })) } });
  }

  /** The rest of generate_options(), once something is picked */
  choose(M: Mob, choice: string): void {
    const path = this.generateDisplayNames().get(choice);
    if (!path || this.destroyed || M.incapacitated() || !(M.adjacent(this) || M.holds(this))) {
      return;
    }
    this.spawnOption(path, M);
    this.uses--;
    if (!this.uses) {
      this.qdel();
    } else {
      M.toChat(`<span class='notice'>${this.uses} use${this.uses > 1 ? "s" : ""} remaining on the ${e(this.name)}.</span>`);
    }
  }

  /** spawn_option(): down it comes in a bluespace pod */
  protected spawnOption(choice: string, M: Mob): void {
    const newItem = world.spawn<Item>(choice, null);
    const pod = world.spawn<SupplyPod>("/obj/structure/closet/supplypod/bluespacepod", null);
    pod.explosionSize = [0, 0, 0, 0];
    let msg = "<span class=danger>After making your selection, you notice a strange target on the ground. It might be best to step back!</span>";
    if (M instanceof Human && M.slots.ears?.isType("/obj/item/radio/headset")) {
      msg = "You hear something crackle in your ears for a moment before a voice speaks.  \"Please stand by for a message from Central Command.  Message as follows: <span class='bold'>Item request received. Your package is inbound, please stand back from the landing site.</span> Message ends.\"";
    }
    M.toChat(msg);
    const T = this.getTurf();
    if (T) {
      launchPod(T, pod, newItem);
    }
  }
}

/** /obj/item/choice_beacon/hero: the curator's heroic costumes */
export class HeroBeacon extends ChoiceBeacon {
  override type = "/obj/item/choice_beacon/hero";

  protected override generateDisplayNames() {
    return namesOf(["/obj/item/storage/box/hero", ...subtypesOf("/obj/item/storage/box/hero")]);
  }
}

/** /obj/item/choice_beacon/augments: cyberimplants range from a nice bonus to broken, so a fixed list */
export class AugmentBeacon extends ChoiceBeacon {
  override type = "/obj/item/choice_beacon/augments";
  override uses = 3;

  protected override generateDisplayNames() {
    return namesOf(["/obj/item/organ/cyberimp/brain/anti_drop", "/obj/item/organ/cyberimp/arm/toolset", "/obj/item/organ/cyberimp/arm/surgery", "/obj/item/organ/cyberimp/chest/thrusters", "/obj/item/organ/lungs/cybernetic/upgraded", "/obj/item/organ/liver/cybernetic/upgraded"]);
  }

  protected override spawnOption(choice: string, M: Mob): void {
    world.spawn(choice, M.getTurf());
    M.toChat("You hear something crackle from the beacon for a moment before a voice speaks.  \"Please stand by for a message from S.E.L.F. Message as follows: <span class='bold'>Item request received. Your package has been transported, use the autosurgeon supplied to apply the upgrade.</span> Message ends.\"");
  }
}

/** /obj/item/choice_beacon/music */
export class MusicBeacon extends ChoiceBeacon {
  override type = "/obj/item/choice_beacon/music";

  protected override generateDisplayNames() {
    return namesOf(["/obj/item/instrument/violin", "/obj/item/instrument/piano_synth", "/obj/item/instrument/guitar", "/obj/item/instrument/eguitar", "/obj/item/instrument/glockenspiel", "/obj/item/instrument/accordion", "/obj/item/instrument/trumpet", "/obj/item/instrument/saxophone", "/obj/item/instrument/trombone", "/obj/item/instrument/recorder", "/obj/item/instrument/harmonica"]);
  }
}

/** GLOB.holy_armor_type: the chaplain armour picked this round */
let holyArmorType: string | null = null;
world.events.on("roundStart", () => (holyArmorType = null));

/** /obj/item/choice_beacon/holy: the chaplain's armaments, one kit per round */
export class HolyBeacon extends ChoiceBeacon {
  override type = "/obj/item/choice_beacon/holy";

  protected override canUseBeacon(user: Mob): boolean {
    if (user.mind && mindOf(user).isHoly) {
      return super.canUseBeacon(user);
    }
    this.playSound("sound/machines/buzz-sigh.ogg", 40, true);
    return false;
  }

  protected override generateDisplayNames() {
    return namesOf(["/obj/item/storage/box/holy", ...subtypesOf("/obj/item/storage/box/holy")]);
  }

  protected override spawnOption(choice: string, M: Mob): void {
    if (holyArmorType) {
      M.toChat("<span class='warning'>A selection has already been made. Self-Destructing...</span>");
      return;
    }
    super.spawnOption(choice, M);
    this.playSound("sound/effects/pray_chaplain.ogg", 40, true);
    SSblackbox.recordFeedback(FeedbackType.Tally, "chaplain_armor", 1, choice);
    holyArmorType = choice;
  }
}

registerUI("choicebeacon", (p, action, params) => {
  const B = world.get(Number(params.src));
  if (action === "pick" && p.mob && B instanceof ChoiceBeacon) {
    B.choose(p.mob, String(params.choice));
  }
});

registerType("/obj/item/choice_beacon", ChoiceBeacon);
registerType("/obj/item/choice_beacon/hero", HeroBeacon);
registerType("/obj/item/choice_beacon/augments", AugmentBeacon);
registerType("/obj/item/choice_beacon/music", MusicBeacon);
registerType("/obj/item/choice_beacon/holy", HolyBeacon);
