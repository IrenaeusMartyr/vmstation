// Cyborg upgrade boards (items/robot/robot_upgrades.dm). Open a cyborg's cover and use one on it: a new name, an
// emergency reboot, ion thrusters, a diamond drill or bag of holding for miners, a bluespace trash bag and advanced
// mop for janitors, the syndicate's emag tools, lava-proofing, self-repair, expanded or piercing hyposprays,
// a defibrillator, surgical processor and crew pinpointer for medical units, an RPED for engineers, a size increase,
// the AI shell board, and a module change (standard, or clown). The reusable ones stay in the cyborg and come out on
// a module reset
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { world } from "../../engine/world";
import type { Cyborg } from "../mobs/silicon";
import { BorgNotify } from "../mobs/robot_module";
import { SSobj } from "../../controllers/subsystems";
import { registerUI } from "../ui";
import { pick } from "../util";
import { BorgHypo } from "../reagents/reagent_containers/borghydro";
import { SmokeSpread } from "../effects/smoke";
import { grabGhost } from "../mobs/observer";

const e = escapeHtml;
/** MAX_NAME_LEN */
const MAX_NAME_LEN = 42;

/** locate() in a list: the first of the type */
const locateIn = <T extends Item = Item>(list: readonly unknown[], path: string): T | null => (list.find((I) => I instanceof Item && I.isType(path)) as T | undefined) ?? null;

export class BorgUpgrade extends Item {
  override type = "/obj/item/borg/upgrade";
  locked = false;
  requireModule: boolean | number = 0;
  moduleType: string | null = null;
  /** one_use: not stored in the robot to be ejected if the module is reset */
  oneUse = false;

  /** action(): a dead cyborg, or one without the module it mounts on, takes nothing */
  action(R: Cyborg, user: Mob): boolean {
    if (R.stat === Stat.Dead) {
      user.toChat(`<span class='notice'>${e(this.name)} will not function on a deceased cyborg.</span>`);
      return false;
    }
    if (this.moduleType && !R.module.isType(this.moduleType)) {
      R.toChat("Upgrade mounting error!  No suitable hardpoint detected!");
      user.toChat("There's no mounting point for the module!");
      return false;
    }
    return true;
  }

  /** deactivate(): only an upgrade the cyborg has */
  deactivate(R: Cyborg, _user: Mob | null = null): boolean {
    return R.upgrades.includes(this);
  }

  /** The module's tools of a type swapped for a new tool, as the replacement boards do */
  protected replaceTools(R: Cyborg, from: readonly unknown[], oldPaths: string[], newPath: string) {
    for (const I of [...from]) if (I instanceof Item && oldPaths.some((p) => I.isType(p))) R.module.removeModule(I, true);
    this.addTool(R, newPath);
  }
  /** new tool(R.module); basic_modules += it; add_module(it, FALSE, TRUE) */
  protected addTool(R: Cyborg, path: string): Item {
    const I = world.spawn<Item>(path, R.module);
    R.module.basicModules.push(I);
    R.module.addModule(I, false, true);
    return I;
  }
}

export class RenameBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/rename";
  heldname = "";
  override oneUse = true;
  /** attack_self(): stripped_input() for the new name */
  override attackSelf(user: Mob) {
    user.client?.openWindow({ id: `textinput:borgrename${this.id}`, kind: "textinput", title: "Cyborg Reclassification", width: 300, height: 160, data: { ui: "borgrename", action: "set", arg: "text", extra: { b: this.id }, prompt: "Enter new robot name", value: this.heldname, maxLength: MAX_NAME_LEN } });
  }
  /** The AI only hears of it when the name stayed the same */
  override action(R: Cyborg, user: Mob) {
    const ok = super.action(R, user);
    if (ok) {
      const oldname = R.realName;
      R.customName = this.heldname;
      R.updateName();
      if (oldname === R.realName) R.notifyAi(BorgNotify.Rename, oldname, R.realName);
    }
    return ok;
  }
}
registerUI("borgrename", (p, _action, params) => {
  const b = world.get(Number(params.b));
  if (p.mob && b instanceof RenameBoard && p.mob.holds(b)) b.heldname = String(params.text ?? "").replace(/[<>]/g, "").slice(0, MAX_NAME_LEN).trim();
});

export class RestartBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/restart";
  override oneUse = true;
  /** action(): no ..() and nothing returned after the revive, so the board then reports an upgrade error */
  override action(R: Cyborg, user: Mob) {
    if (R.health < 0) {
      user.toChat("<span class='warning'>You have to repair the cyborg before using this module!</span>");
      return false;
    }
    if (R.mind) {
      grabGhost(R);
      this.playSound("sound/voice/liveagain.ogg", 75, true);
    }
    R.revive();
    return false;
  }
}

export class DisablerCooler extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/disablercooler";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    const T = locateIn<Item & { chargeDelay: number }>(R.module.modules, "/obj/item/gun/energy/disabler/cyborg");
    if (!T) {
      user.toChat("<span class='notice'>There's no disabler in this unit!</span>");
      return false;
    }
    if (T.chargeDelay <= 200) {
      R.toChat("<span class='notice'>A cooling unit is already installed!</span>");
      user.toChat("<span class='notice'>There's no room for another cooling unit!</span>");
      return false;
    }
    T.chargeDelay = Math.max(200, T.chargeDelay - 400);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    const T = locateIn<Item & { chargeDelay: number }>(R.module.modules, "/obj/item/gun/energy/disabler/cyborg");
    if (!T) return false;
    T.chargeDelay = Number(initial(T.type, "chargeDelay") ?? 4);
    return true;
  }
}

export class Thrusters extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/thrusters";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    if (R.ionpulse) {
      user.toChat("<span class='notice'>This unit already has ion thrusters installed!</span>");
      return false;
    }
    R.ionpulse = true;
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    R.ionpulse = false;
    return true;
  }
}

export class DiamondDrill extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/ddrill";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    this.replaceTools(R, R.module.contents, ["/obj/item/pickaxe/drill/cyborg", "/obj/item/shovel"], "/obj/item/pickaxe/drill/cyborg/diamond");
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    for (const DD of [...R.module.contents]) if (DD instanceof Item && DD.isType("/obj/item/pickaxe/drill/cyborg/diamond")) R.module.removeModule(DD, true);
    this.addTool(R, "/obj/item/pickaxe/drill/cyborg");
    this.addTool(R, "/obj/item/shovel");
    return true;
  }
}

export class SatchelOfHolding extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/soh";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    this.replaceTools(R, R.module.contents, ["/obj/item/storage/bag/ore/cyborg"], "/obj/item/storage/bag/ore/holding");
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    this.replaceTools(R, R.module.contents, ["/obj/item/storage/bag/ore/holding"], "/obj/item/storage/bag/ore/cyborg");
    return true;
  }
}

export class TrashBagOfHolding extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/tboh";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    this.replaceTools(R, R.module.modules, ["/obj/item/storage/bag/trash/cyborg"], "/obj/item/storage/bag/trash/bluespace/cyborg");
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    this.replaceTools(R, R.module.modules, ["/obj/item/storage/bag/trash/bluespace/cyborg"], "/obj/item/storage/bag/trash/cyborg");
    return true;
  }
}

export class AdvancedMop extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/amop";
  /** action(): the advanced mop goes in whether or not the module fits, as the original's indentation has it */
  override action(R: Cyborg, user: Mob) {
    const ok = super.action(R, user);
    if (ok) for (const M of [...R.module.modules]) if (M.isType("/obj/item/mop/cyborg")) R.module.removeModule(M, true);
    this.addTool(R, "/obj/item/mop/advanced/cyborg");
    return ok;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    this.replaceTools(R, R.module.modules, ["/obj/item/mop/advanced/cyborg"], "/obj/item/mop/cyborg");
    return true;
  }
}

export class SyndicateBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/syndicate";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    if (R.emagged) return false;
    R.setEmagged(true);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    R.setEmagged(false);
    return true;
  }
}

export class LavaProof extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/lavaproof";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    R.weatherImmunities.push("lava");
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    const i = R.weatherImmunities.indexOf("lava");
    if (i >= 0) R.weatherImmunities.splice(i, 1);
    return true;
  }
}

export class SelfRepair extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/selfrepair";
  repairAmount = -1;
  repairTick = 1;
  msgCooldown = 0;
  on = false;
  powercost = 10;
  /** toggle_action: /datum/action/item_action/toggle, granted to the cyborg */
  toggleAction: (MobAction & { owner: Cyborg }) | null = null;

  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    // locate() in R: an installed board is in the cyborg's contents
    if (locateIn(R.contents, "/obj/item/borg/upgrade/selfrepair")) {
      user.toChat("<span class='warning'>This unit is already equipped with a self-repair module.</span>");
      return false;
    }
    this.iconState = "selfrepair_off";
    this.toggleAction = { id: `toggle_${this.id}`, name: `Toggle ${this.name}`, icon: this.icon, state: this.iconState, owner: R, use: () => this.uiActionClick() };
    R.addAction(this.toggleAction);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    if (this.toggleAction) R.removeAction(this.toggleAction.id);
    this.toggleAction = null;
    this.deactivateSr();
    return true;
  }
  /** ui_action_click() */
  uiActionClick() {
    const owner = this.toggleAction?.owner;
    if (this.on) {
      owner?.toChat("<span class='notice'>You deactivate the self-repair module.</span>");
      this.deactivateSr();
    } else {
      owner?.toChat("<span class='notice'>You activate the self-repair module.</span>");
      this.activateSr();
    }
  }
  /** update_icon(): the toggle's state, its button following */
  override updateIconState() {
    this.iconState = this.toggleAction ? `selfrepair_${this.on ? "on" : "off"}` : "cyborg_upgrade5";
    if (this.toggleAction) {
      this.toggleAction.state = this.iconState;
      this.toggleAction.owner.updateHud();
    }
  }
  activateSr() {
    SSobj.processing.add(this);
    this.on = true;
    this.updateIcon();
  }
  deactivateSr() {
    SSobj.processing.delete(this);
    this.on = false;
    this.updateIcon();
  }
  /** process(): every other tick, a little brute and burn repaired for the power, more in crit */
  process() {
    if (!this.repairTick) {
      this.repairTick = 1;
      return undefined;
    }
    const cyborg = this.toggleAction?.owner;
    if (cyborg && cyborg.isType("/mob/living/silicon/robot") && cyborg.stat !== Stat.Dead && this.on) {
      const cell = cyborg.cell;
      if (!cell) {
        cyborg.toChat("<span class='warning'>Self-repair module deactivated. Please, insert the power cell.</span>");
        this.deactivateSr();
        return undefined;
      }
      if (cell.charge < this.powercost * 2) {
        cyborg.toChat("<span class='warning'>Self-repair module deactivated. Please recharge.</span>");
        this.deactivateSr();
        return undefined;
      }
      if (cyborg.health < cyborg.maxHealth) {
        if (cyborg.health < 0) {
          this.repairAmount = -2.5;
          this.powercost = 30;
        } else {
          this.repairAmount = -1;
          this.powercost = 10;
        }
        cyborg.adjustBruteLoss(this.repairAmount);
        cyborg.adjustFireLoss(this.repairAmount);
        cyborg.updateHealth();
        cell.use(this.powercost);
      } else cell.use(5);
      this.repairTick = 0;
      if (world.time - 200000 > this.msgCooldown) {
        let msgmode = "standby";
        if (cyborg.health < 0) msgmode = "critical";
        else if (cyborg.health < cyborg.maxHealth) msgmode = "normal";
        cyborg.toChat(`<span class='notice'>Self-repair is active in <span class='boldnotice'>${msgmode}</span> mode.</span>`);
        this.msgCooldown = world.time;
      }
    } else this.deactivateSr();
    return undefined;
  }
}

export class HyposprayUpgrade extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/hypospray";
  additionalReagents: string[] = [];
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    for (const H of R.module.modules) if (H instanceof BorgHypo && H.acceptsReagentUpgrades) for (const re of this.additionalReagents) H.addReagent(re);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    for (const H of R.module.modules) if (H instanceof BorgHypo && H.acceptsReagentUpgrades) for (const re of this.additionalReagents) H.delReagent(re);
    return true;
  }
}

export class PiercingHypo extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/piercing_hypospray";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    let foundHypo = false;
    for (const H of R.module.modules) {
      if (!(H instanceof BorgHypo)) continue;
      H.bypassProtection = 1;
      foundHypo = true;
    }
    return foundHypo;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    for (const H of R.module.modules) if (H instanceof BorgHypo) H.bypassProtection = Number(initial(H.type, "bypassProtection") ?? 0);
    return true;
  }
}

/** The boards that add one tool to the module, and take it out again (locate() in R.module) */
class AddToolBoard extends BorgUpgrade {
  tool = "";
  /** The warning when the cyborg holds one already (locate() in R); none for boards that don't check */
  alreadyEquipped: string | null = null;
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    if (this.alreadyEquipped && locateIn(R.contents, this.tool)) {
      user.toChat(`<span class='warning'>This unit is already equipped with ${this.alreadyEquipped} module.</span>`);
      return false;
    }
    this.addTool(R, this.tool);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    const I = locateIn(R.module.contents, this.tool);
    if (I) R.module.removeModule(I, true);
    return true;
  }
}
export class DefibBoard extends AddToolBoard {
  override type = "/obj/item/borg/upgrade/defib";
  override tool = "/obj/item/twohanded/shockpaddles/cyborg";
}
export class ProcessorBoard extends AddToolBoard {
  override type = "/obj/item/borg/upgrade/processor";
  override tool = "/obj/item/surgical_processor";
}
export class RpedBoard extends AddToolBoard {
  override type = "/obj/item/borg/upgrade/rped";
  override tool = "/obj/item/storage/part_replacer/cyborg";
  override alreadyEquipped = "a RPED";
}
export class PinpointerBoard extends AddToolBoard {
  override type = "/obj/item/borg/upgrade/pinpointer";
  override tool = "/obj/item/pinpointer/crew";
  override alreadyEquipped = "a pinpointer";
}

/** The AI shell board (B.O.R.I.S.): only an empty body can become a shell */
export class AiShellBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/ai";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    if (R.shell) {
      user.toChat("<span class='warning'>This unit is already an AI shell!</span>");
      return false;
    }
    // You cannot replace a player unless the key is completely removed.
    if (R.userkey) {
      user.toChat(`<span class='warning'>Intelligence patterns detected in this ${e(R.braintype)}. Aborting.</span>`);
      return false;
    }
    R.makeShell(this);
    return true;
  }
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    if (R.shell) {
      R.undeploy();
      R.notifyAi(BorgNotify.AiShell);
    }
    return true;
  }
}

export class ExpandBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/expand";
  /** action(): the cyborg held still in a puff of smoke while the tools work, then twice the size */
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    if (R.hasExpanded) {
      user.toChat("<span class='notice'>This unit already has an expand module installed!</span>");
      return false;
    }
    R.notransform = true;
    const prevLockcharge = R.lockcharge;
    R.setLockdown(true);
    R.anchored = true;
    new SmokeSpread().setUp(1, R.loc).start();
    const sounds = ["sound/items/drill_use.ogg", "sound/items/jaws_cut.ogg", "sound/items/jaws_pry.ogg", "sound/items/welder.ogg", "sound/items/ratchet.ogg"];
    for (let i = 0; i < 4; i++) R.addTimer(() => R.playSound(pick(sounds), 80, true, -1), 2 + i * 12);
    R.addTimer(() => {
      if (!prevLockcharge) R.setLockdown(false);
      R.anchored = false;
      R.notransform = false;
      R.resize = 2;
      R.hasExpanded = true;
    }, 200 + 400 * 12);
    return true;
  }
  /** deactivate(): resize = 0.5 halves the doubled size */
  override deactivate(R: Cyborg, user: Mob | null = null) {
    if (!super.deactivate(R, user)) return false;
    if (R.hasExpanded) {
      R.hasExpanded = false;
      R.resize = 1;
    }
    return true;
  }
}

export class TransformBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/transform";
  newModule = "/obj/item/robot_module/standard";
  override action(R: Cyborg, user: Mob) {
    if (!super.action(R, user)) return false;
    void R.module.transformTo(this.newModule);
    return true;
  }
}

registerType("/obj/item/borg/upgrade", BorgUpgrade);
registerType("/obj/item/borg/upgrade/rename", RenameBoard);
registerType("/obj/item/borg/upgrade/restart", RestartBoard);
registerType("/obj/item/borg/upgrade/disablercooler", DisablerCooler);
registerType("/obj/item/borg/upgrade/thrusters", Thrusters);
registerType("/obj/item/borg/upgrade/ddrill", DiamondDrill);
registerType("/obj/item/borg/upgrade/soh", SatchelOfHolding);
registerType("/obj/item/borg/upgrade/tboh", TrashBagOfHolding);
registerType("/obj/item/borg/upgrade/amop", AdvancedMop);
registerType("/obj/item/borg/upgrade/syndicate", SyndicateBoard);
registerType("/obj/item/borg/upgrade/lavaproof", LavaProof);
registerType("/obj/item/borg/upgrade/selfrepair", SelfRepair);
registerType("/obj/item/borg/upgrade/hypospray", HyposprayUpgrade);
registerType("/obj/item/borg/upgrade/piercing_hypospray", PiercingHypo);
registerType("/obj/item/borg/upgrade/defib", DefibBoard);
registerType("/obj/item/borg/upgrade/processor", ProcessorBoard);
registerType("/obj/item/borg/upgrade/rped", RpedBoard);
registerType("/obj/item/borg/upgrade/pinpointer", PinpointerBoard);
registerType("/obj/item/borg/upgrade/ai", AiShellBoard);
registerType("/obj/item/borg/upgrade/expand", ExpandBoard);
registerType("/obj/item/borg/upgrade/transform", TransformBoard);
