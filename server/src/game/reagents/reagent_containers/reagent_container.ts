// The reagent container, from modules/reagents/reagent_containers.dm: the holder made at Initialize (with blood
// carrying a spawned disease), cycling the transfer amount in hand, the mouth-covered check before anything is
// consumed, reagents reacting to explosions, fire and heat, and splashing whatever it lands on when thrown.
import { Item } from "../../../engine/item";
import type { Atom } from "../../../engine/atom";
import { escapeHtml as e } from "../../../engine/atom";
import { Mob, Intent } from "../../../engine/mob";
import type { ThrownThing } from "../../../engine/movable";
import { Trait } from "../../../engine/traits";
import { Carbon } from "../../mobs/human";
import { Living } from "../../mobs/living";
import { Reagents, reagentName } from "../holder";
import { ReagentMethod } from "../reagent";
import { ReagentFlag } from "../reagent_flags";
import { englishList, pTheir } from "../../util";
import { log, LogCategory, logCombat } from "../../../log";
import { messageAdmins } from "../../announce";
import { areaCoord, keyName } from "../../investigate";
import { registerType } from "../../../engine/registry";

/** Blood carrying a new disease of a spawned_disease type; set by disease/disease.ts */
export type DiseaseFactory = (path: string) => unknown;

/** english_list(reagents.reagent_list): each reagent by its name */
export function reagentNames(R: Reagents): string {
  return englishList(R.list.map((r) => reagentName(r.type)));
}

export class ReagentContainer extends Item {
  override type = "/obj/item/reagent_containers";
  /** new spawned_disease(): set by disease/disease.ts */
  static makeDisease: DiseaseFactory = () => null;
  amountPerTransferFromThis = 5;
  possibleTransferAmounts: number[] = [5, 10, 15, 20, 25, 30];
  volume = 30;
  /** reagent_flags: the holder's flags (OPENCONTAINER etc) */
  reagentFlags: number = ReagentFlag.None;
  listReagents: Record<string, number> | null = null;
  spawnedDisease: string | null = null;
  diseaseAmount = 20;
  spillable = false;
  reagents!: Reagents;

  /** Initialize(mapload, vol): a given volume comes in through the spawn's vars */
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.volume, this, this.reagentFlags);
    if (this.spawnedDisease) {
      const F = ReagentContainer.makeDisease(this.spawnedDisease);
      this.reagents.add("/datum/reagent/blood", this.diseaseAmount, { viruses: F ? [F] : [] });
    }
    this.addInitialReagents();
  }

  /** add_initial_reagents() */
  protected addInitialReagents(): void {
    if (this.listReagents) this.reagents.addMany(this.listReagents);
  }

  /** attack_self(): the next of the possible transfer amounts */
  override attackSelf(user: Mob) {
    const list = this.possibleTransferAmounts;
    if (!list.length) return;
    const i = list.indexOf(this.amountPerTransferFromThis);
    if (i < 0) return;
    this.amountPerTransferFromThis = i < list.length - 1 ? list[i + 1] : list[0];
    user.toChat(`<span class='notice'>${e(this.name)}'s transfer amount is now ${this.amountPerTransferFromThis} units.</span>`);
  }

  /** attack(): only a harmful hit is a hit */
  override attack(target: Mob, user: Mob): unknown {
    if (user.intent === Intent.Harm) return super.attack(target, user);
  }

  /** canconsume(): only carbons, and not through headgear or a mask */
  canConsume(eater: Mob, user: Mob | null): boolean {
    if (!(eater instanceof Carbon)) return false;
    let covered = "";
    if (eater.isMouthCovered(true)) covered = "headgear";
    else if (eater.isMouthCovered(false, true)) covered = "mask";
    if (covered) {
      const who = !user || eater === user ? "your" : pTheir(eater);
      user?.toChat(`<span class='warning'>You have to remove ${who} ${covered} first!</span>`);
      return false;
    }
    return true;
  }

  /** ex_act(): each reagent's on_ex_act() first */
  override exAct(severity: number, target?: Atom) {
    this.reagents?.exAct(severity);
    if (!this.destroyed) super.exAct(severity, target);
  }

  /** fire_act(): what's inside is heated */
  override fireAct(exposedTemperature: number, exposedVolume: number) {
    this.reagents?.exposeTemperature(exposedTemperature);
    return super.fireAct(exposedTemperature, exposedVolume);
  }

  override throwImpact(hitAtom: Atom, TT: ThrownThing | null): boolean {
    const r = super.throwImpact(hitAtom, TT);
    this.splashReagents(hitAtom, true);
    return r;
  }

  /** bartender_check(): a booze slider's throw lands it on the table unspilled */
  bartenderCheck(target: Atom): boolean {
    const T = this.getTurf();
    const thrower = this.thrownBy as Mob | null;
    return !!T && target.canPass(this, T, T) && thrower instanceof Living && thrower.hasTrait(Trait.BoozeSlider);
  }

  /** SplashReagents() */
  splashReagents(target: Atom, thrown = false) {
    if (!this.reagents || !this.reagents.total || !this.spillable) return;
    const thrower = this.thrownBy instanceof Mob ? this.thrownBy : null;
    if (target instanceof Mob && (target as Mob & { reagents?: Reagents }).reagents) {
      // thrown: total_volume *= rand(5,10) * 0.1, "not all of it makes contact", though only the total is scaled
      // and each reagent still touches with its whole volume
      target.visibleMessage(`<span class='danger'>${e(target.name)} has been splashed with something!</span>`, `<span class='userdanger'>${e(target.name)} has been splashed with something!</span>`);
      const R = this.reagents.list.map((A) => `${A.type}  (${A.volume}),`).join("");
      if (thrower) logCombat(thrower, target, "splashed", R);
      this.reagents.reaction(target, ReagentMethod.Touch);
    } else if (this.bartenderCheck(target) && thrown) {
      this.visibleMessage(`<span class='notice'>${e(this.name)} lands onto the ${e(target.name)} without spilling a single drop.</span>`);
      return;
    } else {
      if (target.isTurf() && this.reagents.list.length && thrower) {
        const names = reagentNames(this.reagents);
        logCombat(thrower, target, `splashed (thrown) ${names}`, `in ${areaCoord(target)}`);
        log(LogCategory.Game, `${keyName(thrower)} splashed (thrown) ${names} on ${target.name} in ${areaCoord(target)}.`);
        messageAdmins(`${keyName(thrower)} splashed (thrown) ${names} on ${target.name} in ${areaCoord(target)}.`);
      }
      this.visibleMessage(`<span class='notice'>${e(this.name)} spills its contents all over ${e(target.name)}.</span>`);
      this.reagents.reaction(target, ReagentMethod.Touch);
      if (this.destroyed) return;
    }
    this.reagents.clear();
  }

  /** microwave_act(): what's inside is heated */
  override microwaveAct(M: Atom | null): Item | null {
    this.reagents?.exposeTemperature(1000);
    return super.microwaveAct(M);
  }

  /** temperature_expose() */
  override temperatureExpose(_air: unknown, exposedTemperature: number, _exposedVolume: number) {
    this.reagents?.exposeTemperature(exposedTemperature);
  }
}
registerType("/obj/item/reagent_containers", ReagentContainer);
