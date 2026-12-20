// antagonists/blood_contract and the necropolis chest's blood contract (mining/lavaland/necropolis_chests.dm): the
// victim is marked red and sent into a frenzy, and every other human player is handed a butcher's knife to kill them
import { world } from "../../engine/world";
import { ColourPriority, escapeHtml as e } from "../../engine/atom";
import { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Stat } from "../../engine/mob";
import { AntagDatum, registerAntag } from "./antag";
import { SurviveObjective } from "./objective";
import { Bloodbath } from "../objects/mines";
import { messageAdminsHtml } from "../announce";
import { prompts } from "../input";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { pThem, pThey, pTheyve, pWere } from "../util";

/** /datum/antagonist/blood_contract */
export class BloodContractTarget extends AntagDatum {
  override type = "/datum/antagonist/blood_contract";
  override name = "Blood Contract Target";
  override showInRoundend = false;
  override showNameInCheckAntagonists = true;
  /** How long the frenzy and the knives last */
  private readonly duration = 120000;

  override onGain(): void {
    super.onGain();
    this.giveObjective();
    this.startTheHunt();
  }

  private giveObjective(): void {
    this.objectives.push(new SurviveObjective(this.owner));
  }

  override greet(): void {
    super.greet();
    this.owner?.current?.toChat("<span class='userdanger'>You've been marked for death! Don't let the demons get you! KILL THEM ALL!</span>");
  }

  /** start_the_hunt() */
  private startTheHunt(): void {
    const H = this.owner?.current;
    if (!(H instanceof Human)) return;
    H.addAtomColour("#FF0000", ColourPriority.Admin);
    const B = world.spawn<Bloodbath>("/obj/effect/mine/pickup/bloodbath", H);
    B.duration = this.duration;
    void B.mineEffect(H);
    for (const p of world.players) {
      const P = p.mob;
      if (!(P instanceof Human) || P === H) continue;
      P.toChat(`<span class='userdanger'>You have an overwhelming desire to kill ${e(H.name)}. ${pTheyve(H, true)} been marked red! Whoever ${pThey(H)} ${pWere(H)}, friend or foe, go kill ${pThem(H)}!</span>`);
      const I = world.spawn<Item>("/obj/item/kitchen/knife/butcher", P.getTurf());
      if (!P.putInHands(I, false)) I.qdel();
      I.addTimer(() => I.qdel(), this.duration);
    }
  }
}

/** /obj/item/blood_contract: write a living player's name on it */
export class BloodContract extends Item {
  override type = "/obj/item/blood_contract";
  used = false;

  override attackSelf(user: Mob): void {
    if (this.used) return;
    this.used = true;
    void this.chooseVictim(user);
  }

  private async chooseVictim(user: Mob): Promise<void> {
    // GLOB.alive_mob_list & GLOB.player_list
    const daList = new Map<string, Living>();
    for (const L of world.mobs) if (L instanceof Living && L.stat !== Stat.Dead && L.client) daList.set(L.realName, L);
    const name = await prompts.choose(user, "Who do you want dead?", [...daList.keys()]);
    const choice = name === null ? undefined : daList.get(name);
    if (!choice) {
      this.used = false;
      return;
    }
    if (choice === user) {
      user.toChat("You feel like writing your own name into a cursed death warrant would be unwise.");
      this.used = false;
      return;
    }
    messageAdminsHtml(`<span class='adminnotice'>${e(keyName(choice))} has been marked for death by ${e(keyName(user))}!</span>`);
    choice.mind?.addAntagDatum(new BloodContractTarget());
    log(LogCategory.Attack, `${keyName(user)} took out a blood contract on ${keyName(choice)} (${this.name})`);
    this.qdel();
  }
}

registerType("/obj/item/blood_contract", BloodContract);
registerAntag(BloodContractTarget);
