// POWERSUITS (issue #67). The endgame of R&D: a modular suit that lives in a backpack-sized control unit.
// Put it on your back, hit the button, and the whole suit deploys around you and seals shut (henshin!).
// slot modules into the control unit to make it better: armor plating, an arm cannon that turns your hand
// into a laser using the suit's own cell, a nanite interface that patches you up, servos that undo the slowdown.
// Once its sealed you can't take the parts off without retracting the whole thing, so nobody can steal your gloves
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { NODROP, Stat } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { defineType } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { Human, type SlotName } from "../mobs/human";
import { Cell, EnergyGun } from "../combat/weapons";
import { addProtolatheCategory } from "../research/production";
import { Design, PROTOLATHE, SSresearch, TECHWEB_POINT_TYPE_GENERIC, TechwebNode } from "../research/techweb";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";

const UNIT = "/obj/item/powersuit";
const MODULE = "/obj/item/powersuit_module";

interface ModuleDef {
  id: string;
  name: string;
  desc: string;
  /** cell drain per second while the suit is deployed */
  drain: number;
}
const MODULES: ModuleDef[] = [
  { id: "armor", name: "armor plating module", desc: "Thick plates bolted on to every part of the suit. Lots more armor.", drain: 2 },
  { id: "cannon", name: "arm cannon module", desc: "Turns one of your hands into a laser cannon powered by the suit's cell.", drain: 1 },
  { id: "nanite", name: "nanite interface module", desc: "Ties the suit into your body. Slowly repairs your bruises, burns and toxins.", drain: 8 },
  { id: "servo", name: "servo module", desc: "Motors in the legs. The suit stops slowing you down.", drain: 4 },
];

const PARTS: { slot: SlotName; path: string; name: string }[] = [
  { slot: "head", path: "/obj/item/clothing/head/helmet/space/hardsuit/rd", name: "powersuit helmet" },
  { slot: "wear_suit", path: "/obj/item/clothing/suit/space/hardsuit/rd", name: "powersuit chassis" },
  { slot: "gloves", path: "/obj/item/clothing/gloves/combat", name: "powersuit gauntlets" },
  { slot: "shoes", path: "/obj/item/clothing/shoes/combat", name: "powersuit boots" },
];
const SUIT_TINT = "#a8b8ff";

defineType(UNIT, "/obj/item", {
  name: "powersuit control unit",
  desc: "A heavy backpack with a big red button. Contains an entire powersuit folded up in a way that violates at least three laws of physics.",
  // hand-drawn to match the RD hardsuit it deploys (tools/scripts/art/make_powersuit.py)
  icon: "icons/vm/powersuit",
  iconState: "powersuit",
  itemState: "powersuit",
  mobOverlayIcon: "icons/vm/powersuit",
  wornIconState: "powersuit_worn",
  lefthandFile: "icons/vm/powersuit_lefthand",
  righthandFile: "icons/vm/powersuit_righthand",
  wClass: 4,
  slotFlags: 1024, // ITEM_SLOT_BACK
});
defineType(MODULE, "/obj/item", { name: "powersuit module", desc: "Goes in a powersuit.", icon: "icons/obj/module", iconState: "cyborg_upgrade3", wClass: 2 });
for (const m of MODULES) defineType(`${MODULE}/${m.id}`, MODULE, { name: m.name, desc: m.desc });

// The tech: needs advanced weapons, power and nanite bio research before you get to be iron man
const powersuitNode = new TechwebNode();
powersuitNode.id = "powersuits";
powersuitNode.displayName = "Powersuits";
powersuitNode.description = "Modular, self-deploying combat suits. The peak of the research tree.";
powersuitNode.prereqIds = ["adv_weaponry", "adv_power", "nanite_bio"];
powersuitNode.designIds = ["powersuit_unit", ...MODULES.map((m) => `powersuit_${m.id}`)];
powersuitNode.researchCosts = { [TECHWEB_POINT_TYPE_GENERIC]: 15000 };
SSresearch.addNode(powersuitNode);
addProtolatheCategory("Powersuits");
function powersuitDesign(id: string, name: string, materials: Record<string, number>, buildPath: string) {
  const D = new Design();
  D.id = id;
  D.name = name;
  D.buildType = PROTOLATHE;
  D.materials = materials;
  D.buildPath = buildPath;
  D.category = ["Powersuits"];
  SSresearch.addDesign(D);
}
powersuitDesign("powersuit_unit", "Powersuit Control Unit", { "/datum/material/iron": 20000, "/datum/material/glass": 5000, "/datum/material/silver": 6000, "/datum/material/gold": 4000, "/datum/material/titanium": 8000 }, UNIT);
for (const m of MODULES) powersuitDesign(`powersuit_${m.id}`, `Powersuit ${m.name}`, { "/datum/material/iron": 4000, "/datum/material/glass": 2000, "/datum/material/gold": 1500 }, `${MODULE}/${m.id}`);

export class PowersuitModule extends Item {
  override type = MODULE;
  get moduleId() {
    return this.type.split("/").pop()!;
  }
}

export class Powersuit extends Item {
  override type = UNIT;
  cell: Cell | null = null;
  modules: PowersuitModule[] = [];
  parts: Item[] = [];
  deployed = false;
  cannon: EnergyGun | null = null;
  maxModules = 4;

  override initialize() {
    super.initialize();
    this.cell = world.spawn<Cell>("/obj/item/stock_parts/cell/hyper", this);
  }
  override getCell() {
    return this.cell;
  }
  has(id: string) {
    return this.modules.some((m) => m.moduleId === id);
  }
  wearer(): Human | null {
    return this.loc instanceof Human && this.loc.slots.back === this ? this.loc : null;
  }

  /** worn on the back the unit can't be used in hand, so it has a button on the HUD */
  override equipped(user: Mob, slot: string) {
    super.equipped(user, slot);
    if (slot === "back") user.addAction({ id: `powersuit_${this.id}`, name: "Powersuit Controls", icon: this.icon, state: this.iconState, use: () => this.attackSelf(user) });
    else user.removeAction(`powersuit_${this.id}`);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    user.removeAction(`powersuit_${this.id}`);
  }

  override attackSelf(user: Mob) {
    const opts = [
      { id: "toggle", name: this.deployed ? "RETRACT the suit" : "DEPLOY the suit (wear me on your back first)" },
      ...(this.deployed && this.has("cannon") ? [{ id: "cannon", name: this.cannon?.loc === user ? "Retract arm cannon" : "Extend arm cannon" }] : []),
      ...this.modules.map((m) => ({ id: `eject:${m.id}`, name: `Remove ${m.name}` })),
    ];
    user.client?.openWindow({ id: `picker:psuit${this.id}`, kind: "picker", title: `Powersuit (cell ${this.cell ? Math.round(this.cell.percent()) : 0}%)`, width: 320, height: 260, data: { ui: "powersuit", action: "opt", arg: "opt", extra: { unit: this.id }, options: opts } });
  }

  /** The suit also has buttons on the hud when worn. The picker calls into here */
  handle(user: Mob, opt: string) {
    if (!(user instanceof Human)) return;
    if (opt === "toggle") return this.deployed ? this.retract(user) : this.deploy(user);
    if (opt === "cannon") return this.toggleCannon(user);
    if (opt.startsWith("eject:")) {
      if (this.deployed) return user.toChat("<span class='warning'>Retract the suit first.</span>");
      const m = this.modules.find((x) => x.id === Number(opt.slice(6)));
      if (!m) return;
      this.modules = this.modules.filter((x) => x !== m);
      m.forceMove(user.getTurf());
      user.putInHand(m, user.activeHand);
    }
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof PowersuitModule) {
      if (this.deployed) return user.toChat("<span class='warning'>Retract the suit first.</span>"), true;
      if (this.modules.length >= this.maxModules || this.has(item.moduleId)) return user.toChat("<span class='warning'>There's no room for that.</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.modules.push(item);
      user.toChat(`<span class='notice'>You slot ${escapeHtml(item.name)} into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    if (item instanceof Cell && !this.deployed) {
      if (!user.transferItemTo(item, this)) return true;
      if (this.cell) user.putInHand(this.cell, user.activeHand) || this.cell.forceMove(user.getTurf());
      this.cell = item;
      user.toChat("<span class='notice'>You swap the suit's power cell.</span>");
      return true;
    }
    return super.attackBy(item, user);
  }

  async deploy(user: Human) {
    if (this.wearer() !== user) return user.toChat("<span class='warning'>Wear the control unit on your back first!</span>");
    if (!this.cell || this.cell.charge < 100) return user.toChat("<span class='warning'>The suit doesn't have enough power.</span>");
    const blocked = PARTS.filter((p) => user.slots[p.slot]);
    if (blocked.length) return user.toChat(`<span class='warning'>Take off your ${blocked.map((p) => p.slot.replace("wear_", "")).join(", ")} first.</span>`);
    user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} slams the button on ${escapeHtml(this.name)}. Plates unfold and snap into place around them!</span>`);
    this.playSound("sound/mecha/mechmove03.ogg", 60, true);
    if (!(await user.doAfter(30, null, { needHands: false }))) return;
    if (this.wearer() !== user || this.deployed) return;
    for (const p of PARTS) {
      const it = world.spawn<Item>(p.path, null);
      it.name = p.name;
      it.color = SUIT_TINT;
      it.itemFlags |= NODROP;
      if (this.has("armor")) {
        const a = { ...((it.armor as Record<string, number>) ?? {}) };
        for (const k of ["melee", "bullet", "laser", "energy", "bomb"]) a[k] = Math.max(a[k] ?? 0, Math.min(90, (a[k] ?? 0) + 30));
        it.armor = a as any;
      }
      if (this.has("servo")) it.slowdown = 0;
      else it.slowdown = p.slot === "wear_suit" ? 1 : 0;
      user.equipToSlot(it, p.slot, true);
      this.parts.push(it);
    }
    this.deployed = true;
    this.itemFlags |= NODROP;
    SSobj.processing.add(this);
    user.toChat("<span class='notice'>Suit sealed. All systems nominal.</span>");
    log(LogCategory.Game, `${user.userkey} deployed a powersuit (${this.modules.map((m) => m.moduleId).join(",") || "no modules"})`);
  }

  retract(user: Human | null) {
    if (!this.deployed) return;
    // Unseal first or the tryUnequip guard below blocks our own retraction
    this.deployed = false;
    if (this.cannon) {
      this.cannon.loc && (this.cannon.loc as Mob).unequip?.(this.cannon, true);
      this.cannon.forceMove(this);
    }
    for (const it of this.parts) {
      const h = it.loc as Human;
      h?.unequip?.(it, true);
      it.qdel();
    }
    this.parts = [];
    this.itemFlags &= ~NODROP;
    user?.visibleMessage(`<span class='notice'>${escapeHtml(user.name)}'s powersuit folds back into ${escapeHtml(this.name)}.</span>`);
    this.playSound("sound/mecha/mechmove01.ogg", 60, true);
  }

  toggleCannon(user: Human) {
    if (!this.deployed || !this.has("cannon") || !this.cell) return;
    if (this.cannon && this.cannon.loc === user) {
      user.unequip(this.cannon, true);
      this.cannon.forceMove(this);
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)}'s arm cannon folds back into their gauntlet.</span>`);
      return;
    }
    if (user.getActiveHeld()) return user.toChat("<span class='warning'>Empty your hand first.</span>");
    if (!this.cannon) {
      this.cannon = world.spawn<EnergyGun>("/obj/item/gun/energy/laser", this);
      this.cannon.name = "arm cannon";
      this.cannon.desc = "Your hand, but it's a laser now.";
      this.cannon.color = SUIT_TINT;
      this.cannon.itemFlags |= NODROP;
      // The trick: the cannon runs off the suit's own cell
      this.cannon.cell?.qdel();
      this.cannon.cell = this.cell;
    }
    user.putInHand(this.cannon, user.activeHand);
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)}'s gauntlet unfolds into a cannon!</span>`);
    this.playSound("sound/mecha/mechmove04.ogg", 50, true);
  }

  process(seconds: number) {
    const user = this.wearer();
    if (!this.deployed) return PROCESS_KILL;
    if (!user) {
      this.retract(null);
      return PROCESS_KILL;
    }
    const drain = (1 + this.modules.reduce((a, m) => a + (MODULES.find((d) => d.id === m.moduleId)?.drain ?? 0), 0)) * seconds;
    if (!this.cell || !this.cell.use(drain)) {
      user.toChat("<span class='userdanger'>Your powersuit runs out of power and peels open!</span>");
      this.retract(user);
      return PROCESS_KILL;
    }
    if (this.has("nanite") && user.stat !== Stat.Dead) {
      user.adjustBruteLoss(-0.5 * seconds);
      user.adjustFireLoss(-0.5 * seconds);
      user.adjustToxLoss(-0.25 * seconds);
    }
    return undefined;
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Cell: ${this.cell ? `${Math.round(this.cell.percent())}%` : "none"}. Modules (${this.modules.length}/${this.maxModules}): ${this.modules.map((m) => escapeHtml(m.name)).join(", ") || "none"}.`);
    return l;
  }
}

// The suit's sealed parts don't come off by hand
world.events.on("tryUnequip", (h: Human, item: Item, result: { blocked: boolean }) => {
  const back = h.slots.back;
  if (back instanceof Powersuit && back.deployed && (back.parts.includes(item) || item === back || item === back.cannon)) result.blocked = true;
});

registerUI("powersuit", (p, action, params) => {
  const unit = world.get(Number(params.unit));
  if (action === "opt" && unit instanceof Powersuit && p.mob && p.mob.holds(unit)) unit.handle(p.mob, String(params.opt ?? ""));
});

registerType(UNIT, Powersuit);
registerType(MODULE, PowersuitModule);
