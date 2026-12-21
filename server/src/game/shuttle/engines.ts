// The structures shuttles fly on, and the engines that push them (shuttle_engines.dm). A welded engine counts towards
// its shuttle's speed: flights take longer as engines are lost or cut free, and less time as more are welded on
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { SUCCESSFUL_UNFASTEN, FAILED_UNFASTEN } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { containingShuttle } from "./shuttle";

export enum EngineState {
  Unwrenched,
  Wrenched,
  Welded,
}
/** ENGINE_WELDTIME */
const WELD_TIME = 200;

/** /obj/structure/shuttle/engine */
export class ShuttleEngine extends Structure {
  override type = "/obj/structure/shuttle/engine";
  /** How much it adds to its shuttle while it is welded down; heaters and platforms add nothing */
  enginePower = 1;
  state = EngineState.Welded;

  override canBeUnfastenWrench(user: Mob, silent = false): number {
    if (this.state === EngineState.Welded) {
      if (!silent) user.toChat(`<span class='warning'>${escapeHtml(this.name)} is welded to the floor!</span>`);
      return FAILED_UNFASTEN;
    }
    return super.canBeUnfastenWrench(user, silent);
  }

  override async defaultUnfastenWrench(user: Mob, I: Item, time = 20): Promise<number> {
    const result = await super.defaultUnfastenWrench(user, I, time);
    if (result === SUCCESSFUL_UNFASTEN) this.state = this.anchored ? EngineState.Wrenched : EngineState.Unwrenched;
    return result;
  }

  override async wrenchAct(user: Mob, I: Item) {
    await this.defaultUnfastenWrench(user, I);
    return true;
  }

  override async welderAct(user: Mob, I: Item) {
    const name = escapeHtml(this.name);
    if (this.state === EngineState.Unwrenched) {
      user.toChat(`<span class='warning'>The ${name} needs to be wrenched to the floor!</span>`);
      return true;
    }
    if (!I.toolStartCheck(user, 0)) return true;
    const from = this.state;
    const welding = from === EngineState.Wrenched;
    const what = welding ? ["weld", "to"] : ["cut", "free from"];
    user.visibleMessage(`${escapeHtml(user.name)} starts to ${what[0]} the ${name} ${what[1]} the floor.`, `<span class='notice'>You start to ${what[0]} ${name} ${what[1]} the floor...</span>`, "<span class='italics'>You hear welding.</span>");
    if (!(await I.useTool(this, user, WELD_TIME, 50)) || this.state !== from) return true;
    this.state = welding ? EngineState.Welded : EngineState.Wrenched;
    user.toChat(`<span class='notice'>You ${what[0]} ${name} ${what[1]} the floor.</span>`);
    this.alterEnginePower(welding ? this.enginePower : -this.enginePower);
    return true;
  }

  override destroy() {
    if (this.state === EngineState.Welded) this.alterEnginePower(-this.enginePower);
    super.destroy();
  }

  /** alter_engine_power(): propagates the change to the shuttle it stands in */
  private alterEnginePower(mod: number) {
    if (mod && !world.mapload) containingShuttle(this)?.alterEngines(mod);
  }
}

registerType("/obj/structure/shuttle/engine", ShuttleEngine);
