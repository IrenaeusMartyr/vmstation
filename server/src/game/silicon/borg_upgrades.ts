// Cyborg upgrade boards (items/robot/robot_upgrades.dm). Open a cyborg's cover and use one on it: a new name, an
// emergency reboot, ion thrusters, a diamond drill or bag of holding for miners, a bluespace trash bag and advanced
// mop for janitors, the syndicate's emag tools, lava-proofing, self-repair, expanded or piercing hyposprays,
// a defibrillator, surgical processor and crew pinpointer for medical units, an RPED for engineers, a size increase,
// and a module change (standard, or clown). The reusable ones stay in the cyborg and come out on a module reset
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Stat } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { resolvedVars, typeExists } from "../../engine/typetree";
import { world } from "../../engine/world";
import { Trait } from "../../engine/traits";
import { BorgNotify, Cyborg } from "../mobs/silicon";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { registerUI } from "../ui";
import { pick } from "../util";

const e = escapeHtml;
const pathOf = (v: unknown) => (typeof v === "string" ? v : (v as { $type?: string } | undefined)?.$type) ?? null;

export class BorgUpgrade extends Item {
  override type = "/obj/item/borg/upgrade";
  locked = false;
  requireModule = false;
  moduleType: string | null = null;
  oneUse = false;
  override initialize() {
    super.initialize();
    const v = resolvedVars(this.type);
    this.requireModule = !!v.requireModule;
    this.moduleType = pathOf(v.moduleType);
    this.oneUse = !!v.oneUse;
    this.locked = !!v.locked;
  }
  /** action(): checks, then the upgrade's effect */
  action(r: Cyborg, user: Mob): boolean {
    if (r.stat === Stat.Dead) {
      user.toChat(`<span class='notice'>${e(this.name)} will not function on a deceased cyborg.</span>`);
      return false;
    }
    if (this.moduleType && !r.moduleIs(this.moduleType)) {
      r.toChat("Upgrade mounting error!  No suitable hardpoint detected!");
      user.toChat("There's no mounting point for the module!");
      return false;
    }
    return this.apply(r, user);
  }
  apply(_r: Cyborg, _user: Mob): boolean {
    return true;
  }
  /** deactivate(): taken back out on a module reset */
  deactivate(r: Cyborg) {
    return r.upgrades.includes(this);
  }
  /** Swap a module tool for its upgraded version (and back) */
  swap(r: Cyborg, out: string[], into: string) {
    for (const it of [...r.moduleItems]) if (out.some((t) => it.isType(t) && !it.isType(into))) r.removeModuleItem(it);
    if (typeExists(into)) r.addModuleItem(world.spawn<Item>(into, r), true);
  }
  findTool(r: Cyborg, path: string) {
    return r.moduleItems.find((i) => i.isType(path)) ?? null;
  }
}

export class RenameBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/rename";
  heldname = "";
  override attackSelf(user: Mob) {
    user.client?.openWindow({ id: `textinput:borgrename${this.id}`, kind: "textinput", title: "Cyborg Reclassification", width: 300, height: 160, data: { ui: "borgrename", action: "set", arg: "text", extra: { b: this.id }, prompt: "Enter new robot name", maxLength: 42 } });
  }
  override apply(r: Cyborg) {
    const oldname = r.realName;
    r.customName = this.heldname;
    r.updateName();
    // The AI only hears of it when the name stayed the same
    if (oldname === r.realName) r.notifyAi(BorgNotify.Rename, oldname, r.realName);
    r.changed();
    return true;
  }
}
registerUI("borgrename", (p, _action, params) => {
  const b = world.get(Number(params.b));
  if (p.mob && b instanceof RenameBoard && p.mob.holds(b)) b.heldname = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 42).trim();
});

export class RestartBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/restart";
  override apply(r: Cyborg, user: Mob) {
    if (r.health < 0) {
      user.toChat("<span class='warning'>You have to repair the cyborg before using this module!</span>");
      return false;
    }
    r.revive();
    r.playSound("sound/voice/liveagain.ogg", 75, true);
    return true;
  }
}

export class DisablerCooler extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/disablercooler";
  override apply(r: Cyborg, user: Mob) {
    const gun = this.findTool(r, "/obj/item/gun/energy/disabler") as (Item & { chargeDelay?: number }) | null;
    if (!gun) return user.toChat("<span class='notice'>There's no disabler in this unit!</span>"), false;
    const delay = gun.chargeDelay ?? 8;
    if (delay <= 2) {
      r.toChat("<span class='notice'>A cooling unit is already installed!</span>");
      user.toChat("<span class='notice'>There's no room for another cooling unit!</span>");
      return false;
    }
    gun.chargeDelay = Math.max(2, delay - 4);
    return true;
  }
  override deactivate(r: Cyborg) {
    const gun = this.findTool(r, "/obj/item/gun/energy/disabler") as (Item & { chargeDelay?: number }) | null;
    if (gun) gun.chargeDelay = Number(resolvedVars(gun.type).chargeDelay ?? 8);
    return true;
  }
}

export class Thrusters extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/thrusters";
  override apply(r: Cyborg, user: Mob) {
    if (r.ionpulse) return user.toChat("<span class='notice'>This unit already has ion thrusters installed!</span>"), false;
    r.ionpulse = true;
    return true;
  }
  override deactivate(r: Cyborg) {
    r.ionpulse = false;
    return true;
  }
}

export class DiamondDrill extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/ddrill";
  override apply(r: Cyborg) {
    this.swap(r, ["/obj/item/pickaxe/drill/cyborg", "/obj/item/shovel"], "/obj/item/pickaxe/drill/cyborg/diamond");
    return true;
  }
}
export class SatchelOfHolding extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/soh";
  override apply(r: Cyborg) {
    this.swap(r, ["/obj/item/storage/bag/ore"], "/obj/item/storage/bag/ore/holding");
    return true;
  }
}
export class TrashBagOfHolding extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/tboh";
  override apply(r: Cyborg) {
    this.swap(r, ["/obj/item/storage/bag/trash/cyborg"], "/obj/item/storage/bag/trash/bluespace/cyborg");
    return true;
  }
}
export class AdvancedMop extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/amop";
  override apply(r: Cyborg) {
    this.swap(r, ["/obj/item/mop/cyborg"], "/obj/item/mop/advanced/cyborg");
    return true;
  }
}

export class SyndicateBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/syndicate";
  override apply(r: Cyborg) {
    if (r.emagged) return false;
    r.setEmagged(true);
    return true;
  }
  override deactivate(r: Cyborg) {
    r.setEmagged(false);
    return true;
  }
}

export class LavaProof extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/lavaproof";
  override apply(r: Cyborg) {
    r.traits.add(Trait.Lavaproof);
    return true;
  }
  override deactivate(r: Cyborg) {
    r.traits.delete(Trait.Lavaproof);
    return true;
  }
}

export class SelfRepair extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/selfrepair";
  on = false;
  repairTick = true;
  msgCooldown = 0;
  owner: Cyborg | null = null;
  override apply(r: Cyborg, user: Mob) {
    if (r.upgrades.some((u) => u instanceof SelfRepair)) {
      user.toChat("<span class='warning'>This unit is already equipped with a self-repair module.</span>");
      return false;
    }
    this.owner = r;
    r.upgradeActions.push({ id: `upg${this.id}`, name: "Toggle Self-Repair", icon: "icons/obj/module", state: "selfrepair_off", run: () => this.toggle() });
    r.updateHud();
    return true;
  }
  override deactivate(r: Cyborg) {
    r.upgradeActions = r.upgradeActions.filter((a) => a.id !== `upg${this.id}`);
    this.deactivateSr();
    this.owner = null;
    r.updateHud();
    return true;
  }
  toggle() {
    const r = this.owner;
    if (!r) return;
    if (this.on) {
      r.toChat("<span class='notice'>You deactivate the self-repair module.</span>");
      this.deactivateSr();
    } else {
      r.toChat("<span class='notice'>You activate the self-repair module.</span>");
      this.on = true;
      SSobj.processing.add(this);
    }
    const a = r.upgradeActions.find((x) => x.id === `upg${this.id}`);
    if (a) a.state = this.on ? "selfrepair_on" : "selfrepair_off";
    r.updateHud();
  }
  deactivateSr() {
    this.on = false;
    SSobj.processing.delete(this);
  }
  process() {
    if (!this.repairTick) {
      this.repairTick = true;
      return undefined;
    }
    const r = this.owner;
    if (!r || r.stat === Stat.Dead || !this.on) {
      this.deactivateSr();
      return PROCESS_KILL;
    }
    if (!r.cell) {
      r.toChat("<span class='warning'>Self-repair module deactivated. Please, insert the power cell.</span>");
      this.deactivateSr();
      return PROCESS_KILL;
    }
    let cost = 10;
    if (r.cell.charge < cost * 2) {
      r.toChat("<span class='warning'>Self-repair module deactivated. Please recharge.</span>");
      this.deactivateSr();
      return PROCESS_KILL;
    }
    if (r.health < r.maxHealth) {
      const amount = r.health < 0 ? -2.5 : -1;
      cost = r.health < 0 ? 30 : 10;
      r.adjustBruteLoss(amount);
      r.adjustFireLoss(amount);
      r.cell.use(cost);
    } else r.cell.use(5);
    this.repairTick = false;
    if (Date.now() - 200_000 > this.msgCooldown) {
      const mode = r.health < 0 ? "critical" : r.health < r.maxHealth ? "normal" : "standby";
      r.toChat(`<span class='notice'>Self-repair is active in <span class='boldnotice'>${mode}</span> mode.</span>`);
      this.msgCooldown = Date.now();
    }
    return undefined;
  }
}

const EXPANDED_HYPO = ["/datum/reagent/medicine/mannitol", "/datum/reagent/medicine/oculine", "/datum/reagent/medicine/inacusiate", "/datum/reagent/medicine/mutadone", "/datum/reagent/medicine/haloperidol", "/datum/reagent/medicine/oxandrolone", "/datum/reagent/medicine/sal_acid", "/datum/reagent/medicine/rezadone", "/datum/reagent/medicine/pen_acid"];
type BorgHypo = Item & { reagentIds?: string[]; bypassProtection?: boolean; acceptsReagentUpgrades?: boolean };
export class HyposprayUpgrade extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/hypospray";
  extra() {
    return this.isType("/obj/item/borg/upgrade/hypospray/expanded") ? EXPANDED_HYPO : [];
  }
  hypos(r: Cyborg) {
    return r.moduleItems.filter((i) => i.isType("/obj/item/reagent_containers/borghypo")) as BorgHypo[];
  }
  override apply(r: Cyborg) {
    for (const h of this.hypos(r)) if (h.acceptsReagentUpgrades !== false) h.reagentIds = [...new Set([...(h.reagentIds ?? []), ...this.extra()])];
    return true;
  }
  override deactivate(r: Cyborg) {
    for (const h of this.hypos(r)) h.reagentIds = (h.reagentIds ?? []).filter((x) => !this.extra().includes(x));
    return true;
  }
}
export class PiercingHypo extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/piercing_hypospray";
  override apply(r: Cyborg) {
    const hypos = r.moduleItems.filter((i) => i.isType("/obj/item/reagent_containers/borghypo")) as BorgHypo[];
    for (const h of hypos) h.bypassProtection = true;
    return hypos.length > 0;
  }
  override deactivate(r: Cyborg) {
    for (const h of r.moduleItems.filter((i) => i.isType("/obj/item/reagent_containers/borghypo")) as BorgHypo[]) h.bypassProtection = false;
    return true;
  }
}

/** Boards that add one tool (and take it away again) */
class AddToolBoard extends BorgUpgrade {
  tool = "";
  unique = false;
  override apply(r: Cyborg, user: Mob) {
    if (this.unique && this.findTool(r, this.tool)) {
      user.toChat(`<span class='warning'>This unit is already equipped with ${this.isType("/obj/item/borg/upgrade/rped") ? "a RPED" : "a pinpointer"} module.</span>`);
      return false;
    }
    if (typeExists(this.tool)) r.addModuleItem(world.spawn<Item>(this.tool, r), true);
    return true;
  }
  override deactivate(r: Cyborg) {
    const t = this.findTool(r, this.tool);
    if (t) r.removeModuleItem(t);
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
  override unique = true;
}
export class PinpointerBoard extends AddToolBoard {
  override type = "/obj/item/borg/upgrade/pinpointer";
  override tool = "/obj/item/pinpointer/crew";
  override unique = true;
}

export class ExpandBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/expand";
  override apply(r: Cyborg) {
    if (r.hasExpanded) {
      r.toChat("<span class='notice'>This unit already has an expand module installed!</span>");
      return false;
    }
    const prev = r.lockcharge;
    r.setLockdown(true);
    world.spawn("/obj/effect/particle_effect/smoke", r.getTurf());
    for (let i = 0; i < 4; i++) r.addTimer(() => r.playSound(pick(["sound/items/drill_use.ogg", "sound/items/jaws_cut.ogg", "sound/items/jaws_pry.ogg", "sound/items/welder.ogg", "sound/items/ratchet.ogg"]), 80, true, -1), 2 + i * 12);
    r.addTimer(() => {
      if (!prev) r.setLockdown(false);
      r.hasExpanded = true;
      r.resize = 2;
    }, 50);
    return true;
  }
  override deactivate(r: Cyborg) {
    if (r.hasExpanded) {
      r.hasExpanded = false;
      r.resize = 1;
    }
    return true;
  }
}

export class TransformBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/transform";
  override apply(r: Cyborg) {
    r.transformTo(pathOf(resolvedVars(this.type).newModule) ?? "/obj/item/robot_module/standard");
    return true;
  }
}

/** The AI shell board: turns an empty cyborg into a body the AI can deploy into (silicon/ai_shells.ts) */
export class AiShellBoard extends BorgUpgrade {
  override type = "/obj/item/borg/upgrade/ai";
  override apply(r: Cyborg, user: Mob) {
    const out = { ok: false };
    world.events.emit("aiShellBoard", r, user, out);
    return out.ok;
  }
  override deactivate(r: Cyborg) {
    if (!super.deactivate(r)) return false;
    if (r.shell) world.events.emit("aiShellUndeploy", r);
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
registerType("/obj/item/borg/upgrade/expand", ExpandBoard);
registerType("/obj/item/borg/upgrade/transform", TransformBoard);
registerType("/obj/item/borg/upgrade/ai", AiShellBoard);
