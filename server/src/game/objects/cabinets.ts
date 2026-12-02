// Wall cabinets and dispensers (game/objects/structures/extinguisher.dm, fireaxe.dm, tank_dispenser.dm, dresser.dm).
// The extinguisher cabinet opens and closes and holds one extinguisher; the fire axe cabinet keeps its axe behind
// glass that can be smashed, repaired or re-glazed, and its lock is toggled with a multitool or by the AI; the tank
// dispenser holds up to ten oxygen and ten plasma tanks; the dresser changes your underwear.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "./structures";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { accessories } from "../mobs/appearance_data";
import { prompts } from "../input";
import { openUI, type UIHost } from "../ui";

const e = escapeHtml;
const isBorgOrAlien = (m: Mob) => m.isType("/mob/living/silicon/robot") || m.isType("/mob/living/carbon/alien");

// ---- extinguisher.dm ----

/** /obj/structure/extinguisher_cabinet */
export class ExtinguisherCabinet extends Structure {
  override type = "/obj/structure/extinguisher_cabinet";
  override anchored = true;
  override density = false;
  override maxIntegrity = 200;
  override integrityFailure = 50;
  storedExtinguisher: Item | null = null;
  opened = false;
  broken = false;
  /** Initialize(mapload, ndir, building): built from a wall frame, it starts open and empty */
  building = false;

  override initialize() {
    super.initialize();
    if (this.building) {
      this.pixelX = this.dir & 3 ? 0 : this.dir === 4 ? -27 : 27;
      this.pixelY = this.dir & 3 ? (this.dir === 1 ? -30 : 30) : 0;
      this.opened = true;
    } else this.storedExtinguisher = world.spawn<Item>("/obj/item/extinguisher", this);
    this.updateIcon();
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>Alt-click to ${this.opened ? "close" : "open"} it.</span>`);
    return l;
  }
  override destroy() {
    this.storedExtinguisher?.qdel();
    this.storedExtinguisher = null;
    super.destroy();
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isTool("wrench") && !this.storedExtinguisher) {
      user.toChat(`<span class='notice'>You start unsecuring ${e(this.name)}...</span>`);
      I.playToolSound(this);
      if (await I.useTool(this, user, 60)) {
        this.playSound("sound/items/deconstruct.ogg", 50, true);
        user.toChat(`<span class='notice'>You unsecure ${e(this.name)}.</span>`);
        this.deconstruct(true);
      }
      return true;
    }
    if (isBorgOrAlien(user)) return true;
    if (I.isType("/obj/item/extinguisher")) {
      if (!this.storedExtinguisher && this.opened) {
        if (!user.transferItemTo(I, this)) return true;
        this.storedExtinguisher = I;
        user.toChat(`<span class='notice'>You place ${e(I.name)} in ${e(this.name)}.</span>`);
        this.updateIcon();
        return true;
      }
      this.toggleCabinet(user);
      return true;
    }
    if (user.intent !== "harm") {
      this.toggleCabinet(user);
      return true;
    }
    return super.attackBy(I, user);
  }
  override attackHand(user: Mob) {
    if (isBorgOrAlien(user)) return true;
    const S = this.storedExtinguisher;
    if (S) {
      user.putInHands(S);
      user.toChat(`<span class='notice'>You take ${e(S.name)} from ${e(this.name)}.</span>`);
      this.storedExtinguisher = null;
      if (!this.opened) {
        this.opened = true;
        this.playSound("sound/machines/click.ogg", 15, true, -3);
      }
      this.updateIcon();
    } else this.toggleCabinet(user);
    return true;
  }
  attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  altClick(user: Mob) {
    if (!user.adjacent(this) || user.incapacitated()) return false;
    this.toggleCabinet(user);
    return true;
  }
  /** toggle_cabinet() */
  toggleCabinet(user: Mob) {
    if (this.opened && this.broken) user.toChat(`<span class='warning'>${e(this.name)} is broken open.</span>`);
    else {
      this.playSound("sound/machines/click.ogg", 15, true, -3);
      this.opened = !this.opened;
      this.updateIcon();
    }
  }
  override updateIconState() {
    if (!this.opened) this.iconState = "extinguisher_closed";
    else if (this.storedExtinguisher) this.iconState = this.storedExtinguisher.isType("/obj/item/extinguisher/mini") ? "extinguisher_mini" : "extinguisher_full";
    else this.iconState = "extinguisher_empty";
  }
  /** obj_break(): it breaks open and drops what it held */
  override objBreak() {
    if (this.broken || this.flags1 & NODECONSTRUCT_1) return;
    this.broken = true;
    this.opened = true;
    if (this.storedExtinguisher) {
      this.storedExtinguisher.forceMove(this.loc);
      this.storedExtinguisher = null;
    }
    this.updateIcon();
  }
  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (disassembled) world.spawn("/obj/item/wallframe/extinguisher_cabinet", this.loc);
      else world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 2 });
      if (this.storedExtinguisher) {
        this.storedExtinguisher.forceMove(this.loc);
        this.storedExtinguisher = null;
      }
    }
    this.qdel();
  }
}

// ---- fireaxe.dm ----

/** /obj/structure/fireaxecabinet */
export class FireaxeCabinet extends Structure {
  override type = "/obj/structure/fireaxecabinet";
  override anchored = true;
  override density = false;
  override maxIntegrity = 150;
  override integrityFailure = 50;
  locked = true;
  open = false;
  broken = false;
  fireaxe: Item | null = null;

  override initialize() {
    super.initialize();
    this.fireaxe = world.spawn<Item>("/obj/item/twohanded/fireaxe", this);
    this.updateIcon();
  }
  override destroy() {
    this.fireaxe?.qdel();
    this.fireaxe = null;
    super.destroy();
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (user.isType("/mob/living/silicon/robot") || I.isTool("multitool")) {
      await this.toggleLock(user);
      return true;
    }
    if (I.isTool("welder") && user.intent === "help" && !this.broken) {
      if (this.objIntegrity < this.maxIntegrity) {
        if (!I.toolStartCheck(user, 2)) return true;
        user.toChat(`<span class='notice'>You begin repairing ${e(this.name)}.</span>`);
        if (await I.useTool(this, user, 40, 50, 2)) {
          this.objIntegrity = this.maxIntegrity;
          this.updateIcon();
          user.toChat(`<span class='notice'>You repair ${e(this.name)}.</span>`);
        }
      } else user.toChat(`<span class='warning'>${e(this.name)} is already in good condition!</span>`);
      return true;
    }
    if (I instanceof Stack && I.isType("/obj/item/stack/sheet/glass") && this.broken) {
      if (I.amount < 2) return user.toChat(`<span class='warning'>You need two glass sheets to fix ${e(this.name)}!</span>`), true;
      user.toChat(`<span class='notice'>You start fixing ${e(this.name)}...</span>`);
      if ((await user.doAfter(20, this)) && I.use(2)) {
        this.broken = false;
        this.objIntegrity = this.maxIntegrity;
        this.updateIcon();
      }
      return true;
    }
    if (this.open || this.broken) {
      if (I.isType("/obj/item/twohanded/fireaxe") && !this.fireaxe) {
        const F = I as Item & { wielded?: boolean };
        if (F.wielded) return user.toChat(`<span class='warning'>Unwield the ${e(F.name)} first.</span>`), true;
        if (!user.transferItemTo(F, this)) return true;
        this.fireaxe = F;
        user.toChat(`<span class='caution'>You place the ${e(F.name)} back in the ${e(this.name)}.</span>`);
        this.updateIcon();
        return true;
      }
      if (!this.broken) this.toggleOpen(user);
      return true;
    }
    return super.attackBy(I, user);
  }
  override playAttackSound(_amount: number, damageType: "brute" | "burn") {
    if (damageType === "brute") this.playSound(this.broken ? "sound/effects/hit_on_shattered_glass.ogg" : "sound/effects/glasshit.ogg", 90, true);
    else this.playSound("sound/items/welder.ogg", 100, true);
  }
  /** take_damage(): nothing happens to it while it stands open */
  override takeDamage(amount: number, damageType: "brute" | "burn" = "brute", flag: Parameters<Structure["takeDamage"]>[2] = "melee", sound = true): number {
    if (this.open) return 0;
    const r = super.takeDamage(amount, damageType, flag, sound);
    if (r) this.updateIcon();
    return r;
  }
  /** obj_break(): the glass shatters into two shards */
  override objBreak() {
    if (this.broken || this.flags1 & NODECONSTRUCT_1) return;
    this.updateIcon();
    this.broken = true;
    this.playSound("sound/effects/glassbr3.ogg", 100, true);
    world.spawn("/obj/item/shard", this.loc);
    world.spawn("/obj/item/shard", this.loc);
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      if (this.fireaxe && this.loc) {
        this.fireaxe.forceMove(this.loc);
        this.fireaxe = null;
      }
      world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 2 });
    }
    this.qdel();
  }
  blobAct() {
    if (this.fireaxe) {
      this.fireaxe.forceMove(this.loc);
      this.fireaxe = null;
    }
    this.qdel();
  }
  override attackHand(user: Mob) {
    if ((this.open || this.broken) && this.fireaxe) {
      user.putInHands(this.fireaxe);
      this.fireaxe = null;
      user.toChat(`<span class='caution'>You take the fire axe from the ${e(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (this.locked) {
      user.toChat(`<span class='warning'>The ${e(this.name)} won't budge!</span>`);
      return true;
    }
    this.open = !this.open;
    this.updateIcon();
    return true;
  }
  attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override attackAI(user: Mob) {
    void this.toggleLock(user);
    return true;
  }
  override updateIconState() {
    this.iconState = "fireaxe";
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    const add = (state: string) => o.push({ icon: this.icon, state });
    if (this.fireaxe) add("axe");
    if (!this.open) {
      const hpPercent = (this.objIntegrity / this.maxIntegrity) * 100;
      if (this.broken) add("glass4");
      else if (hpPercent <= 40) add("glass3");
      else if (hpPercent <= 60) add("glass2");
      else if (hpPercent <= 80) add("glass1");
      else add("glass");
      add(this.locked ? "locked" : "unlocked");
    } else add("glass_raised");
    return o;
  }
  /** toggle_lock() */
  async toggleLock(user: Mob) {
    user.toChat("<span class='caution'> Resetting circuitry...</span>");
    this.playSound("sound/machines/locktoggle.ogg", 50, true);
    if (await user.doAfter(20, this)) {
      user.toChat(`<span class='caution'>You ${this.locked ? "disable" : "re-enable"} the locking modules.</span>`);
      this.locked = !this.locked;
      this.updateIcon();
    }
  }
  /** The Open/Close verb */
  toggleOpen(user: Mob) {
    if (this.locked) {
      user.toChat(`<span class='warning'>The ${e(this.name)} won't budge!</span>`);
      return;
    }
    this.open = !this.open;
    this.updateIcon();
  }
}

// ---- tank_dispenser.dm ----

/** TANK_DISPENSER_CAPACITY */
const TANK_DISPENSER_CAPACITY = 10;

/** /obj/structure/tank_dispenser */
export class TankDispenser extends Structure implements UIHost {
  override type = "/obj/structure/tank_dispenser";
  override density = true;
  override anchored = true;
  override maxIntegrity = 300;
  oxygentanks = TANK_DISPENSER_CAPACITY;
  plasmatanks = TANK_DISPENSER_CAPACITY;
  uiKind = "browse";
  uiSize: [number, number] = [275, 100];

  override initialize() {
    super.initialize();
    for (let i = 0; i < this.oxygentanks; i++) world.spawn("/obj/item/tank/internals/oxygen", this);
    for (let i = 0; i < this.plasmatanks; i++) world.spawn("/obj/item/tank/internals/plasma", this);
    this.updateIcon();
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.oxygentanks >= 1 && this.oxygentanks <= 3) o.push({ icon: this.icon, state: `oxygen-${this.oxygentanks}` });
    else if (this.oxygentanks >= 4) o.push({ icon: this.icon, state: "oxygen-4" });
    if (this.plasmatanks >= 1 && this.plasmatanks <= 4) o.push({ icon: this.icon, state: `plasma-${this.plasmatanks}` });
    else if (this.plasmatanks >= 5) o.push({ icon: this.icon, state: "plasma-5" });
    return o;
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    let full = false;
    if (I.isType("/obj/item/tank/internals/plasma")) {
      if (this.plasmatanks < TANK_DISPENSER_CAPACITY) this.plasmatanks++;
      else full = true;
    } else if (I.isType("/obj/item/tank/internals/oxygen")) {
      if (this.oxygentanks < TANK_DISPENSER_CAPACITY) this.oxygentanks++;
      else full = true;
    } else if (I.isTool("wrench")) {
      await this.defaultUnfastenWrench(user, I, 20);
      return true;
    } else if (user.intent !== "harm") {
      user.toChat(`<span class='notice'>${e(I.name)} does not fit into ${e(this.name)}.</span>`);
      return true;
    } else return super.attackBy(I, user);
    if (full) return user.toChat(`<span class='notice'>${e(this.name)} can't hold any more of ${e(I.name)}.</span>`), true;
    if (!user.transferItemTo(I, this)) return true;
    user.toChat(`<span class='notice'>You put ${e(I.name)} in ${e(this.name)}.</span>`);
    this.updateIcon();
    return true;
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    const a = (act: string, label: string, n: number) => (n ? `<a href='#' data-act='${act}' data-p='{}'>${label}</a>` : `<span class='dim'>${label}</span>`);
    return { html: `Oxygen: ${this.oxygentanks} ${a("oxygen", "Dispense", this.oxygentanks)}<br>Plasma: ${this.plasmatanks} ${a("plasma", "Dispense", this.plasmatanks)}` };
  }
  uiAct(user: Mob, action: string) {
    if (action === "plasma") {
      const tank = this.contents.find((c) => c.isType("/obj/item/tank/internals/plasma")) as Item | undefined;
      if (tank && user.adjacent(this)) {
        user.putInHands(tank);
        this.plasmatanks--;
      }
    } else if (action === "oxygen") {
      const tank = this.contents.find((c) => c.isType("/obj/item/tank/internals/oxygen")) as Item | undefined;
      if (tank && user.adjacent(this)) {
        user.putInHands(tank);
        this.oxygentanks--;
      }
    } else return false;
    this.updateIcon();
    return true;
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      for (const I of [...this.contents]) (I as Item).forceMove(this.loc);
      world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 2 });
    }
    this.qdel();
  }
}

// ---- dresser.dm ----

/** /obj/structure/dresser */
export class Dresser extends Structure {
  override type = "/obj/structure/dresser";
  override density = true;
  override anchored = true;
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    if (I.isTool("wrench")) {
      user.toChat(`<span class='notice'>You begin to ${this.anchored ? "unwrench" : "wrench"} ${e(this.name)}.</span>`);
      if (await I.useTool(this, user, 20, 50)) {
        user.toChat(`<span class='notice'>You successfully ${this.anchored ? "unwrench" : "wrench"} ${e(this.name)}.</span>`);
        this.anchored = !this.anchored;
      }
      return true;
    }
    return super.attackBy(I, user);
  }
  override deconstruct(_disassembled = true) {
    world.spawn("/obj/item/stack/sheet/mineral/wood", this.loc, { amount: 10 });
    this.qdel();
  }
  override attackHand(user: Mob) {
    // No grooming from afar
    if (!user.adjacent(this)) return false;
    if (!(user instanceof Human)) return false;
    void this.change(user);
    return true;
  }
  private async change(H: Human) {
    if (H.species.noUnderwear) {
      H.toChat("<span class='warning'>You are not capable of wearing underwear.</span>");
      return;
    }
    const choice = await prompts.choose(H, "Underwear, Undershirt, or Socks?", ["Underwear", "Undershirt", "Socks"]);
    if (!H.adjacent(this) || !choice) return;
    const kind = choice === "Underwear" ? "underwear" : choice === "Undershirt" ? "undershirt" : "socks";
    const pick = await prompts.choose(H, `Select your ${choice.toLowerCase()}`, ["Nude", ...accessories(kind).map((a) => a.name)]);
    if (!pick) return;
    if (kind === "underwear") H.underwear = pick;
    else if (kind === "undershirt") H.undershirt = pick;
    else H.socks = pick;
    H.updateIcon();
  }
}

registerType("/obj/structure/extinguisher_cabinet", ExtinguisherCabinet);
registerType("/obj/structure/fireaxecabinet", FireaxeCabinet);
registerType("/obj/structure/tank_dispenser", TankDispenser);
registerType("/obj/structure/dresser", Dresser);
