// Wall cabinets and dispensers (game/objects/structures/extinguisher.dm, fireaxe.dm, tank_dispenser.dm, dresser.dm).
// The extinguisher cabinet opens and closes and holds one extinguisher; the fire axe cabinet keeps its axe behind
// glass that can be smashed, repaired or re-glazed, and its lock is toggled with a multitool or by the AI; the tank
// dispenser holds up to ten oxygen and ten plasma tanks; the dresser changes your underwear.
import { SpeciesTrait } from "../mobs/species_defines";
import { ReagentFlag } from "../reagents/reagent_flags";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { Structure } from "./structures";
import type { Mop } from "./janitorial";
import type { TrashBag } from "../items/storage";
import type { LightReplacer } from "../items/lightreplacer";
import { Human } from "../mobs/human";
import { Stack } from "../items/items";
import { accessories } from "../mobs/appearance_data";
import { prompts } from "../input";
import { openUI, type UIHost } from "../ui";
import { Reagents } from "../reagents/holder";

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
  override broken = false;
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
    // A departure: the original's click takes the extinguisher out of a closed cabinet, opening it on the way. Here
    // the first click opens the cabinet and the next takes the extinguisher
    if (S && !this.opened) {
      this.toggleCabinet(user);
      return true;
    }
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
  override attackTk(user: Mob) {
    const S = this.storedExtinguisher;
    if (!S) return this.toggleCabinet(user);
    this.storedExtinguisher = null;
    S.forceMove(this.loc);
    user.toChat(`<span class='notice'>You telekinetically remove ${e(S.name)} from ${e(this.name)}.</span>`);
    this.opened = true;
    this.playSound("sound/machines/click.ogg", 15, true, -3);
    this.updateIcon();
  }
  override contentsExplosion(severity: number, target?: Atom) {
    this.storedExtinguisher?.exAct(severity, target);
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    if (A !== this.storedExtinguisher) return;
    this.storedExtinguisher = null;
    this.updateIcon();
  }
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override altClick(user: Mob) {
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
  override broken = false;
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
  override blobAct() {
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
  override attackPaw(user: Mob) {
    return this.attackHand(user);
  }
  override attackTk(user: Mob) {
    this.toggleOpen(user);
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
    if (H.species.has(SpeciesTrait.NoUnderwear)) {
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

// ---- filingcabinet.dm ----

/** /obj/structure/filingcabinet: papers, folders, photos and documents, taken back out from its list */
export class FilingCabinet extends Structure implements UIHost {
  /** attack_tk(): an anchored cabinet gives up a random paper */
  override attackTk(user: Mob) {
    if (this.anchored) this.attackSelfTk(user);
    else super.attackTk(user);
  }
  override attackSelfTk(user: Mob) {
    if (this.contents.length && Math.random() * 100 < 40 + this.contents.length * 5) {
      const I = this.contents[Math.floor(Math.random() * this.contents.length)] as Item;
      I.forceMove(this.loc);
      if (Math.random() < 0.25) I.step([1, 2, 4, 8][Math.floor(Math.random() * 4)]);
      user.toChat(`<span class='notice'>You pull ${escapeHtml(I.name)} out of ${escapeHtml(this.name)} at random.</span>`);
      return;
    }
    user.toChat(`<span class='notice'>You find nothing in ${escapeHtml(this.name)}.</span>`);
  }
  override type = "/obj/structure/filingcabinet";
  override density = true;
  override anchored = true;
  uiKind = "browse";
  uiSize: [number, number] = [350, 300];

  override initialize() {
    super.initialize();
    // Mapped papers on its tile are filed away
    if (world.mapload) for (const I of [...(this.loc?.contents ?? [])]) if (I instanceof Item && (I.isType("/obj/item/paper") || I.isType("/obj/item/folder") || I.isType("/obj/item/photo"))) I.forceMove(this);
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 2 });
      for (const I of [...this.contents]) (I as Item).forceMove(this.loc);
    }
    this.qdel();
  }
  /** The drawer opens for half a second */
  flickOpen() {
    const base = String(this.iconState).replace(/-open$/, "");
    this.iconState = `${base}-open`;
    this.addTimer(() => {
      this.iconState = base;
    }, 5);
  }
  override async attackBy(P: Item, user: Mob): Promise<boolean> {
    if (P.isType("/obj/item/paper") || P.isType("/obj/item/folder") || P.isType("/obj/item/photo") || P.isType("/obj/item/documents")) {
      if (!user.transferItemTo(P, this)) return true;
      user.toChat(`<span class='notice'>You put ${e(P.name)} in ${e(this.name)}.</span>`);
      this.flickOpen();
      return true;
    }
    if (P.isTool("wrench")) {
      user.toChat(`<span class='notice'>You begin to ${this.anchored ? "unwrench" : "wrench"} ${e(this.name)}.</span>`);
      if (await P.useTool(this, user, 20, 50)) {
        user.toChat(`<span class='notice'>You successfully ${this.anchored ? "unwrench" : "wrench"} ${e(this.name)}.</span>`);
        this.anchored = !this.anchored;
      }
      return true;
    }
    if (user.intent !== "harm") {
      user.toChat(`<span class='warning'>You can't put ${e(P.name)} in ${e(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(P, user);
  }
  override attackHand(user: Mob) {
    if (!this.contents.length) {
      user.toChat(`<span class='notice'>${e(this.name)} is empty.</span>`);
      return true;
    }
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    let dat = "<center><table>";
    for (let i = this.contents.length - 1; i >= 0; i--) {
      const P = this.contents[i];
      dat += `<tr><td><a href='#' data-act='retrieve' data-p='${e(JSON.stringify({ id: P.id }))}'>${e(P.name)}</a></td></tr>`;
    }
    return { html: `${dat}</table></center>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "retrieve") return false;
    const P = this.contents.find((c) => c.id === Number(params.id)) as Item | undefined;
    if (P && user.adjacent(this)) {
      user.putInHands(P);
      this.flickOpen();
    }
    return true;
  }
}

// ---- noticeboard.dm ----

/** /obj/structure/noticeboard: up to five notices, which those with access can add, write on and take down */
export class Noticeboard extends Structure implements UIHost {
  override type = "/obj/structure/noticeboard";
  override density = false;
  override anchored = true;
  override maxIntegrity = 150;
  notices = 0;
  uiKind = "browse";
  uiSize: [number, number] = [400, 400];

  override initialize() {
    super.initialize();
    if (world.mapload) {
      for (const I of [...(this.loc?.contents ?? [])]) {
        if (this.notices > 4) break;
        if (I instanceof Item && I.isType("/obj/item/paper")) {
          I.forceMove(this);
          this.notices++;
        }
      }
    }
    this.iconState = `nboard0${this.notices}`;
  }
  override attackBy(O: Item, user: Mob) {
    if (O.isType("/obj/item/paper") || O.isType("/obj/item/photo")) {
      if (!this.allowed(user)) return user.toChat("<span class='info'>You are not authorized to add notices</span>"), true;
      if (this.notices < 5) {
        if (!user.transferItemTo(O, this)) return true;
        this.notices++;
        this.iconState = `nboard0${this.notices}`;
        user.toChat(`<span class='notice'>You pin the ${e(O.name)} to the noticeboard.</span>`);
      } else user.toChat("<span class='notice'>The notice board is full</span>");
      return true;
    }
    return super.attackBy(O, user);
  }
  override attackHand(user: Mob) {
    openUI(user, this);
    return true;
  }
  uiTitle() {
    return "Notices";
  }
  uiData(user: Mob) {
    const auth = this.allowed(user);
    const a = (act: string, label: string, P: Item) => `<a href='#' data-act='${act}' data-p='${e(JSON.stringify({ id: P.id }))}'>${label}</a>`;
    let dat = `<B>${e(this.name)}</B><BR>`;
    for (const P of this.contents) {
      if (!(P instanceof Item)) continue;
      const paper = P.isType("/obj/item/paper");
      dat += `${a("read", e(P.name), P)} ${auth ? `${paper ? `${a("write", "Write", P)} ` : ""}${a("remove", "Remove", P)}` : ""}<BR>`;
    }
    return { html: dat };
  }
  async uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const I = this.contents.find((c) => c.id === Number(params.id)) as Item | undefined;
    if (!I || I.loc !== this) return false;
    // For someone handcuffed with the window still open
    if ((action === "remove" || action === "write") && (user.stat || user.restrained())) return false;
    if (action === "remove") {
      I.forceMove(user.loc);
      user.putInHands(I);
      this.notices--;
      this.iconState = `nboard0${this.notices}`;
    } else if (action === "write") {
      const pen = user.held.find((h) => h?.isType("/obj/item/pen"));
      if (pen) await I.attackBy(pen, user);
      else user.toChat("<span class='notice'>You'll need something to write with!</span>");
    } else if (action === "read") user.examinate(I);
    else return false;
    return true;
  }
  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.loc, { amount: 1 });
    this.qdel();
  }
}

// ---- guncase.dm ----

/** /obj/structure/guncase: a locker for guns of its category */
export class GunCase extends Structure implements UIHost {
  override type = "/obj/structure/guncase";
  override anchored = false;
  override density = true;
  /** case_type: the gun overlay drawn once per stored gun */
  caseType = "";
  gunCategory: unknown = "/obj/item/gun";
  open = true;
  capacity = 4;
  uiKind = "browse";
  uiSize: [number, number] = [350, 300];

  category() {
    const v = this.gunCategory;
    return typeof v === "string" ? v : (v as { $type?: string } | null)?.$type ?? "/obj/item/gun";
  }
  override initialize() {
    super.initialize();
    if (world.mapload) {
      for (const I of [...(this.loc?.contents ?? [])]) {
        if (I instanceof Item && I.isType(this.category())) I.forceMove(this);
        if (this.contents.length >= this.capacity) break;
      }
    }
    this.updateIcon();
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.caseType && this.contents.length) for (let i = 0; i < this.contents.length; i++) o.push({ icon: this.icon, state: this.caseType, px: 3 * i } as never);
    const base = String(this.iconState);
    o.push({ icon: this.icon, state: this.open ? `${base}_open` : `${base}_door` });
    return o;
  }
  override handleAtomDel(A: Atom) {
    super.handleAtomDel(A);
    this.updateIcon();
  }
  /** contents_explosion(): each gun shields the ones behind it */
  override contentsExplosion(severity: number, target?: Atom) {
    for (const A of [...this.contents]) A.exAct(severity++, target);
  }
  override attackBy(I: Item, user: Mob) {
    if (isBorgOrAlien(user)) return true;
    if (I.isType(this.category()) && this.open) {
      if (this.contents.length < this.capacity) {
        if (!user.transferItemTo(I, this)) return true;
        user.toChat(`<span class='notice'>You place ${e(I.name)} in ${e(this.name)}.</span>`);
        this.updateIcon();
      } else user.toChat(`<span class='warning'>${e(this.name)} is full.</span>`);
      return true;
    }
    if (user.intent !== "harm") {
      this.open = !this.open;
      this.updateIcon();
      return true;
    }
    return super.attackBy(I, user);
  }
  override attackHand(user: Mob) {
    if (isBorgOrAlien(user)) return true;
    if (this.contents.length && this.open) openUI(user, this);
    else {
      this.open = !this.open;
      this.updateIcon();
    }
    return true;
  }
  uiTitle() {
    return this.name;
  }
  uiData() {
    let dat = "<div class='block'><h3>Stored Guns</h3><table align='center'>";
    for (const I of this.contents) dat += `<tr><a href='#' data-act='retrieve' data-p='${e(JSON.stringify({ id: I.id }))}'>${e(I.name)}</a><br>`;
    return { html: `${dat}</table></div>` };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    if (action !== "retrieve") return false;
    const O = this.contents.find((c) => c.id === Number(params.id)) as Item | undefined;
    if (!O || !user.adjacent(this) || !this.open) return false;
    if (user instanceof Human && !user.putInHands(O)) O.forceMove(this.getTurf());
    this.updateIcon();
    return true;
  }
}

// ---- janicart.dm ----

/** /obj/structure/janitorialcart: a water bucket with places for a trash bag, mop, spray, light replacer and four signs */
export class JanitorialCart extends Structure implements UIHost {
  override type = "/obj/structure/janitorialcart";
  override anchored = false;
  override density = true;
  amountPerTransferFromThis = 5;
  mybag: Item | null = null;
  mymop: Item | null = null;
  myspray: Item | null = null;
  myreplacer: Item | null = null;
  signs = 0;
  readonly maxSigns = 4;
  reagents!: Reagents;
  uiKind = "browse";
  uiSize: [number, number] = [240, 160];

  override initialize() {
    this.reagents = new Reagents(100, this, ReagentFlag.OpenContainer);
    super.initialize();
  }
  /** wet_mop() */
  wetMop(mop: Item & { reagents: Reagents; mopcap?: number }, user: Mob): boolean {
    if (this.reagents.total < 1) {
      user.toChat(`<span class='warning'>${e(this.name)} is out of water!</span>`);
      return false;
    }
    this.reagents.transferTo(mop.reagents, mop.mopcap ?? 5);
    user.toChat(`<span class='notice'>You wet ${e(mop.name)} in ${e(this.name)}.</span>`);
    this.playSound("sound/effects/slosh.ogg", 25, true);
    return true;
  }
  /** put_in_cart() */
  putInCart(I: Item, user: Mob): boolean {
    if (!user.transferItemTo(I, this)) return false;
    user.toChat(`<span class='notice'>You put ${e(I.name)} into ${e(this.name)}.</span>`);
    return true;
  }
  override async attackBy(I: Item, user: Mob): Promise<boolean> {
    const failMsg = `<span class='warning'>There is already one of those in ${e(this.name)}!</span>`;
    if (I.isType("/obj/item/mop")) {
      const m = I as Item & { reagents: Reagents };
      if (m.reagents.total < m.reagents.maxVolume && this.wetMop(m, user)) return true;
      if (!this.mymop) (m as unknown as Mop).janicartInsert(user, this);
      else user.toChat(failMsg);
    } else if (I.isType("/obj/item/storage/bag/trash")) {
      if (!this.mybag) (I as TrashBag).janicartInsert(user, this);
      else user.toChat(failMsg);
    } else if (I.isType("/obj/item/reagent_containers/spray/cleaner")) {
      if (!this.myspray) {
        if (this.putInCart(I, user)) this.myspray = I;
      } else user.toChat(failMsg);
    } else if (I.isType("/obj/item/lightreplacer")) {
      if (!this.myreplacer) (I as LightReplacer).janicartInsert(user, this);
      else user.toChat(failMsg);
    } else if (I.isType("/obj/item/clothing/suit/caution")) {
      if (this.signs < this.maxSigns) {
        if (this.putInCart(I, user)) this.signs++;
      } else user.toChat(`<span class='warning'>${e(this.name)} can't hold any more signs!</span>`);
    } else if (I.isRefillable()) {
      // Not in the original, where the container is swung at the cart first (or put in its trash bag): it pours in
      // through its afterattack, as at a water tank
      return false;
    } else if (this.mybag) await this.mybag.attackBy(I, user);
    else if (I.isTool("crowbar")) {
      user.visibleMessage(`${e(user.name)} begins to empty the contents of ${e(this.name)}.`, `<span class='notice'>You begin to empty the contents of ${e(this.name)}...</span>`);
      if (await I.useTool(this, user, 30)) {
        user.toChat(`<span class='notice'>You empty the contents of ${e(this.name)}'s bucket onto the floor.</span>`);
        if (this.loc) this.reagents.reaction(this.loc, 1);
        this.reagents.clear();
      }
    } else return super.attackBy(I, user);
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
    const a = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='{}'>${label}</a><br>`;
    let dat = "";
    if (this.mybag) dat += a("garbage", e(this.mybag.name));
    if (this.mymop) dat += a("mop", e(this.mymop.name));
    if (this.myspray) dat += a("spray", e(this.myspray.name));
    if (this.myreplacer) dat += a("replacer", e(this.myreplacer.name));
    if (this.signs) dat += a("sign", `${this.signs} sign${this.signs === 1 ? "" : "s"}`);
    return { html: dat };
  }
  uiAct(user: Mob, action: string) {
    if (!user.adjacent(this) || !user.isType("/mob/living")) return false;
    const take = (key: "mybag" | "mymop" | "myspray" | "myreplacer") => {
      const I = this[key];
      if (!I) return;
      user.putInHands(I);
      user.toChat(`<span class='notice'>You take ${e(I.name)} from ${e(this.name)}.</span>`);
      this[key] = null;
    };
    switch (action) {
      case "garbage": take("mybag"); break;
      case "mop": take("mymop"); break;
      case "spray": take("myspray"); break;
      case "replacer": take("myreplacer"); break;
      case "sign":
        if (this.signs) {
          const Sign = this.contents.find((c) => c.isType("/obj/item/clothing/suit/caution")) as Item | undefined;
          if (Sign) {
            user.putInHands(Sign);
            user.toChat(`<span class='notice'>You take a ${e(Sign.name)} from ${e(this.name)}.</span>`);
            this.signs--;
          } else this.signs = 0;
        }
        break;
      default:
        return false;
    }
    this.updateIcon();
    return true;
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    const add = (state: string) => o.push({ icon: this.icon, state });
    if (this.mybag) add("cart_garbage");
    if (this.mymop) add("cart_mop");
    if (this.myspray) add("cart_spray");
    if (this.myreplacer) add("cart_replacer");
    if (this.signs) add(`cart_sign${this.signs}`);
    if (this.reagents?.total > 0) add("cart_water");
    return o;
  }
}

registerType("/obj/structure/filingcabinet", FilingCabinet);
registerType("/obj/structure/noticeboard", Noticeboard);
registerType("/obj/structure/guncase", GunCase);
registerType("/obj/structure/janitorialcart", JanitorialCart);
