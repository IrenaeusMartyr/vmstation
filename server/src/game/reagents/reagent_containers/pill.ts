// Pills, from modules/reagents/reagent_containers/pill.dm: swallowed (or forced down someone) whole, dissolved
// into something refillable, the red pill's question now and then, and the floor pill of something random.
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { randomReagentId, type Reagents } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentContainer } from "./reagent_container";
import { jsonStrings } from "../../strings";
import { pick, prob, rand } from "../../util";

export class Pill extends ReagentContainer {
  override type = "/obj/item/reagent_containers/pill";
  override possibleTransferAmounts: number[] = [];
  override volume = 50;
  override grindResults: Record<string, number> | null = {};
  applyType = ReagentMethod.Ingest;
  applyMethod = "swallow";
  renameWithVolume = false;
  /** pills are instant, this is because patches inheret their aplication from pills */
  selfDelay = 0;
  dissolvable = true;

  override initialize() {
    super.initialize();
    if (!this.iconState) this.iconState = `pill${rand(1, 20)}`;
    if (this.reagents.total && this.renameWithVolume) this.name += ` (${this.reagents.total}u)`;
  }

  override attackSelf(_user: Mob) {}

  override async attack(M: Mob, user: Mob): Promise<boolean> {
    if (!this.canConsume(M, user)) return false;
    if (M === user) {
      M.visibleMessage(`<span class='notice'>${e(user.name)} attempts to ${this.applyMethod} ${e(this.name)}.</span>`);
      if (this.selfDelay && !(await user.doMob(M, this.selfDelay))) return false;
      M.toChat(`<span class='notice'>You ${this.applyMethod} ${e(this.name)}.</span>`);
    } else {
      M.visibleMessage(`<span class='danger'>${e(user.name)} attempts to force ${e(M.name)} to ${this.applyMethod} ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} attempts to force you to ${this.applyMethod} ${e(this.name)}.</span>`);
      if (!(await user.doMob(M))) return false;
      M.visibleMessage(`<span class='danger'>${e(user.name)} forces ${e(M.name)} to ${this.applyMethod} ${e(this.name)}.</span>`, `<span class='userdanger'>${e(user.name)} forces you to ${this.applyMethod} ${e(this.name)}.</span>`);
    }
    const makesMeThink = pick(jsonStrings<{ redpill_questions: string[] }>("redpill.json").redpill_questions);
    // you take the red pill - you stay in Wonderland, and I show you how deep the rabbit hole goes
    if (this.iconState === "pill4" && prob(5)) {
      await new Promise<void>((r) => this.addTimer(r, 5000));
      M.toChat(`<span class='notice'>${makesMeThink}</span>`);
    }
    const into = (M as Mob & { reagents?: Reagents | null }).reagents;
    if (this.reagents.total && into) this.reagents.transferTo(into, this.reagents.total, 1, true, false, this.applyType, true, false, user);
    this.qdel();
    return true;
  }

  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (!this.dissolvable || !target.isRefillable()) return;
    const other = (target as Atom & { reagents?: Reagents | null }).reagents;
    if (!other) return;
    if (target.isDrainable() && !other.total) {
      user.toChat(`<span class='warning'>${e(target.name)} is empty! There's nothing to dissolve ${e(this.name)} in.</span>`);
      return;
    }
    if (other.holderFull()) {
      user.toChat(`<span class='warning'>${e(target.name)} is full.</span>`);
      return;
    }
    user.visibleMessage(`<span class='warning'>${e(user.name)} slips something into ${e(target.name)}!</span>`, `<span class='notice'>You dissolve ${e(this.name)} in ${e(target.name)}.</span>`, undefined, undefined, 2);
    this.reagents.transferTo(other, this.reagents.total, 1, true, false, null, true, false, user);
    this.qdel();
  }
}

const FLOORPILL_NAMES = ["maintenance pill", "floorpill", "mystery pill", "suspicious pill", "strange pill"];
const FLOORPILL_DESCS = ["Your feeling is telling you no, but...", "Drugs are expensive, you can't afford not to eat any pills that you find.", "Surely, there's no way this could go bad."];

/** A pill of something random, found in maintenance */
export class FloorPill extends Pill {
  override type = "/obj/item/reagent_containers/pill/floorpill";
  override initialize() {
    this.listReagents = { [randomReagentId()]: rand(10, 50) };
    super.initialize();
    this.name = pick(FLOORPILL_NAMES);
    if (prob(20)) this.desc = pick(FLOORPILL_DESCS);
  }
}

registerType("/obj/item/reagent_containers/pill", Pill);
registerType("/obj/item/reagent_containers/pill/floorpill", FloorPill);
