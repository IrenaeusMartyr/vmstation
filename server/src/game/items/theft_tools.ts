// Items for stealing the nuke's core, from game/objects/items/theft_tools.dm: the plutonium core, which pulses
// radiation until it's sealed away, the container that seals it, and the thin screwdriver that opens the terminal.
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import { Item, SuicideDamage } from "../../engine/item";
import { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { SSobj } from "../../controllers/subsystems";
import { radiationPulse } from "../radiation";
import { pThem, pTheyre } from "../util";

/** /obj/item/nuke_core: extremely radioactive */
export class NukeCore extends Item {
  override type = "/obj/item/nuke_core";
  /** cooldown: world.time of the last pulse */
  cooldown = 0;
  pulseicon = "plutonium_core_pulse";
  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }
  override attackBy(container: Item, user: Mob) {
    if (container instanceof NukeCoreContainer) {
      container.load(this, user);
      return true;
    }
    return super.attackBy(container, user);
  }
  process() {
    if (this.cooldown < world.time - 60) {
      this.cooldown = world.time;
      this.flick(this.pulseicon);
      radiationPulse(this, 400, 2);
    }
    return undefined;
  }
  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is rubbing ${e(this.name)} against ${pThem(user)}self! It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
    return SuicideDamage.Tox;
  }
}

/** /obj/item/nuke_core_container: a solid box that seals the core away for good */
export class NukeCoreContainer extends Item {
  override type = "/obj/item/nuke_core_container";
  core: NukeCore | null = null;
  override destroy() {
    this.core?.qdel();
    this.core = null;
    super.destroy();
  }
  /** load(): false if it's already holding a core */
  load(ncore: Item, user: Mob) {
    if (this.core || !(ncore instanceof NukeCore)) return false;
    ncore.forceMove(this);
    this.core = ncore;
    this.iconState = "core_container_loaded";
    this.updateIcon();
    user.toChat("<span class='warning'>Container is sealing...</span>");
    this.addTimer(() => this.seal(), 50);
    return true;
  }
  /** seal(): the core stops pulsing */
  seal() {
    if (!this.core) return;
    SSobj.processing.delete(this.core);
    this.iconState = "core_container_sealed";
    this.updateIcon();
    this.playSound("sound/items/deconstruct.ogg", 60, true);
    if (this.loc instanceof Mob) this.loc.toChat(`<span class='warning'>${e(this.name)} is permanently sealed, ${e(this.core.name)}'s radiation is contained.</span>`);
  }
  override attackBy(core: Item, user: Mob) {
    if (core instanceof NukeCore) {
      if (user.holds(core) && !user.unequip(core, true)) {
        user.toChat(`<span class='warning'>The ${e(core.name)} is stuck to your hand!</span>`);
        return true;
      }
      this.load(core, user);
      return true;
    }
    return super.attackBy(core, user);
  }
}

registerType("/obj/item/nuke_core", NukeCore);
registerType("/obj/item/nuke_core_container", NukeCoreContainer);
