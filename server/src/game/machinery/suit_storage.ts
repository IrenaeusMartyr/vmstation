// Suit storage units (machinery/suit_storage_unit.dm and datums/wires/suit_storage_unit.dm): where the EVA suits
// live. Open it and take the suit, helmet, mask and storage item; shut it and run the UV cycle to decontaminate
// them, burning whoever is inside if the safeties are off. The hack wire turns the cycle into one that destroys
// everything inside.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Mob, Stat, CLICK_CD_BREAKOUT } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Machinery, BROKEN } from "./machinery";
import { Living } from "../mobs/living";
import { openUI, updateUIs, type UIHost } from "../ui";
import { Wires, isWireTool, WIRE_HACK, WIRE_SAFETY, WIRE_ZAP } from "../wires";
import { electrocuteMob } from "../power/power";
import { doSparks } from "../effects/effects";
import { addFingerprint, CLEAN_STRONG } from "../forensics";
import { cleanseContamination } from "../radiation";
import { displayTimeText, pThem, prob, rand } from "../util";

/** The unit's four compartments, in the order the window lists them */
enum Compartment {
  Helmet = "helmet",
  Suit = "suit",
  Mask = "mask",
  Storage = "storage",
}
const COMPARTMENTS = [Compartment.Helmet, Compartment.Suit, Compartment.Mask, Compartment.Storage] as const;

/** /datum/wires/suit_storage_unit */
class SuitStorageUnitWires extends Wires {
  override holderType = "/obj/machinery/suit_storage_unit";
  override properName = "Suit Storage Unit";
  constructor(private readonly SSU: SuitStorageUnit) {
    super(SSU, [WIRE_HACK, WIRE_SAFETY, WIRE_ZAP]);
    this.addDuds(2);
    this.setup();
  }
  override interactable(_user: Mob) {
    return this.SSU.panelOpen;
  }
  override getStatus() {
    return [`The UV bulb is ${this.SSU.uvSuper ? "glowing" : "dim"}.`, `The service light is ${this.SSU.safeties ? "off" : "on"}.`];
  }
  override onPulse(wire: string, user: Mob | null = null) {
    switch (wire) {
      case WIRE_HACK:
        this.SSU.uvSuper = !this.SSU.uvSuper;
        break;
      case WIRE_SAFETY:
        this.SSU.safeties = !this.SSU.safeties;
        break;
      case WIRE_ZAP:
        if (user) this.SSU.shock(user);
        break;
    }
  }
  override onCut(wire: string, mend: boolean, user: Mob | null = null) {
    switch (wire) {
      case WIRE_HACK:
        this.SSU.uvSuper = !mend;
        break;
      case WIRE_SAFETY:
        this.SSU.safeties = mend;
        break;
      case WIRE_ZAP:
        if (user) this.SSU.shock(user);
        break;
    }
  }
}

export class SuitStorageUnit extends Machinery implements UIHost {
  override type = "/obj/machinery/suit_storage_unit";
  suit: Item | null = null;
  helmet: Item | null = null;
  mask: Item | null = null;
  storage: Item | null = null;
  /** What the unit starts with when spawned */
  suitType: string | null = null;
  helmetType: string | null = null;
  maskType: string | null = null;
  storageType: string | null = null;
  /** If the doors are locked closed: toggled from the window, and locked while the UV cycle runs */
  locked = false;
  /** Cut or pulsed, the safety wire lets the cycle run with someone inside, burning them every cycle */
  safeties = true;
  /** If the UV cycle is running (cook()) */
  uv = false;
  /** Cut or pulsed, the hack wire makes the cycle destroy everything inside and burn harder, and cuts every wire */
  uvSuper = false;
  /** How many cycles of the sequence remain */
  uvCycles = 6;
  /** Cooldown for the occupant's door messages (relaymove()) */
  messageCooldown = 0;
  breakoutTime = 30000;
  wires: SuitStorageUnitWires | null = null;
  uiKind = "ssu";
  uiSize: [number, number] = [400, 305];

  override initialize() {
    super.initialize();
    this.wires = new SuitStorageUnitWires(this);
    if (this.suitType && typeExists(this.suitType)) this.suit = world.spawn<Item>(this.suitType, this);
    if (this.helmetType && typeExists(this.helmetType)) this.helmet = world.spawn<Item>(this.helmetType, this);
    if (this.maskType && typeExists(this.maskType)) this.mask = world.spawn<Item>(this.maskType, this);
    if (this.storageType && typeExists(this.storageType)) this.storage = world.spawn<Item>(this.storageType, this);
    this.updateIcon();
  }

  override destroy() {
    for (const c of COMPARTMENTS) {
      const I = this[c];
      this[c] = null;
      I?.qdel();
    }
    this.wires?.destroy();
    this.wires = null;
    super.destroy();
  }

  override updateIconState() {}

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const add = (state: string) => o.push({ icon: this.icon, state });
    if (this.uv) {
      if (this.uvSuper) add("super");
      else if (this.occupant) add("uvhuman");
      else add("uv");
    } else if (this.stateOpen) {
      if (this.stat & BROKEN) add("broken");
      else {
        add("open");
        if (this.suit) add("suit");
        if (this.helmet) add("helm");
        if (this.storage) add("storage");
      }
    } else if (this.occupant) add("human");
    return o;
  }

  override powerChange() {
    super.powerChange();
    if (!this.isOperational() && this.stateOpen) {
      this.openMachine();
      this.dumpContents();
    }
    this.updateIcon();
  }

  /** dump_contents(): everything onto the floor */
  dumpContents() {
    this.dropContents();
    this.helmet = null;
    this.suit = null;
    this.mask = null;
    this.storage = null;
    this.occupant = null;
  }

  override deconstruct(_disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) {
      this.openMachine();
      this.dumpContents();
      const metal = world.spawn<Item & { amount: number }>("/obj/item/stack/sheet/metal", this.loc);
      metal.amount = 2;
    }
    this.qdel();
  }

  /** MouseDrop_T(): squeezing into it, or shoving someone in */
  override async mouseDrop(A: Atom, user: Mob) {
    if (!(user instanceof Living) || user.stat || !this.adjacent(user) || !this.adjacent(A) || !(A instanceof Living)) return false;
    if (user.lying) return false;
    const target = A;
    if (!this.stateOpen) return user.toChat("<span class='warning'>The unit's doors are shut!</span>"), true;
    if (!this.isOperational()) return user.toChat("<span class='warning'>The unit is not operational!</span>"), true;
    if (this.occupant || this.helmet || this.suit || this.storage) return user.toChat("<span class='warning'>It's too cluttered inside to fit in!</span>"), true;
    if (target === user) user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts squeezing into ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You start working your way into ${escapeHtml(this.name)}...</span>`);
    else target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} starts shoving ${escapeHtml(target.name)} into ${escapeHtml(this.name)}!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} starts shoving you into ${escapeHtml(this.name)}!</span>`);
    if (!(await user.doMob(target, 3000))) return true;
    if (this.occupant || this.helmet || this.suit || this.storage) return true;
    if (target === user) user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} slips into ${escapeHtml(this.name)} and closes the door behind ${pThem(user)}!</span>`, `<span class=notice'>You slip into ${escapeHtml(this.name)}'s cramped space and shut its door.</span>`);
    else target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} pushes ${escapeHtml(target.name)} into ${escapeHtml(this.name)} and shuts its door!</span>`, `<span class='userdanger'>${escapeHtml(user.name)} shoves you into ${escapeHtml(this.name)} and shuts the door!</span>`);
    this.closeMachine(target);
    addFingerprint(this, user);
    return true;
  }

  /**
   * cook(): the UV decontamination sequence, uv_cycles long. Normally it cleans and decontaminates everything
   * inside, burning anyone in there every cycle; hacked, it destroys the items, burns harder and cuts every wire.
   * Whatever is still inside at the end comes out
   */
  cook() {
    if (this.uvCycles) {
      this.uvCycles--;
      this.uv = true;
      this.locked = true;
      this.updateIcon();
      const mobOccupant = this.occupant;
      if (mobOccupant instanceof Living) {
        mobOccupant.adjustFireLoss(this.uvSuper ? rand(20, 36) : rand(10, 16));
        mobOccupant.emote("scream");
      }
      this.addTimer(() => this.cook(), 5000);
      return;
    }
    this.uvCycles = 6;
    this.uv = false;
    this.locked = false;
    if (this.uvSuper) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s door creaks open with a loud whining noise. A cloud of foul black smoke escapes from its chamber.</span>`);
      this.playSound("sound/machines/airlock_alien_prying.ogg", 50, true);
      // Everything but the occupant is nulled out before it's deleted, so it stays inside
      this.helmet = null;
      this.suit = null;
      this.mask = null;
      this.storage = null;
      // The wires get damaged too
      this.wires?.cutAll();
    } else {
      if (!this.occupant) this.visibleMessage(`<span class='notice'>${escapeHtml(this.name)}'s door slides open. The glowing yellow lights dim to a gentle green.</span>`);
      else this.visibleMessage(`<span class='warning'>${escapeHtml(this.name)}'s door slides open, barraging you with the nauseating smell of charred flesh.</span>`);
      this.playSound("sound/machines/airlockclose.ogg", 25, true);
      // Scorches away blood and forensic evidence, although the SSU itself is unaffected
      const thingsToClear: Atom[] = [];
      for (const A of [this.suit, this.helmet, this.mask, this.storage, this.occupant]) if (A) thingsToClear.push(A, ...A.getAllContents());
      for (const AM of thingsToClear) {
        world.events.emit("cleanAct", AM, CLEAN_STRONG);
        cleanseContamination(AM);
      }
    }
    this.openMachine(false);
    if (this.occupant) this.dumpContents();
    updateUIs(this);
  }

  /** shock(): sparks, and the jolt, when the chance fails (a wire's pulse passes no chance, so it always shocks) */
  shock(user: Mob, prb = 0) {
    if (prob(prb)) return false;
    doSparks(5, true, this);
    return !!electrocuteMob(user, this, this, 1, true);
  }

  relaymove(user: Mob) {
    if (this.locked) {
      if (this.messageCooldown <= world.time) {
        this.messageCooldown = world.time + 5000;
        user.toChat(`<span class='warning'>${escapeHtml(this.name)}'s door won't budge!</span>`);
      }
      return;
    }
    this.openMachine();
    this.dumpContents();
  }

  /** container_resist(): kicking the locked doors open; whatever happens, it then goes on as if they'd only started */
  containerResist(user: Living) {
    if (!this.locked) {
      this.openMachine();
      this.dumpContents();
      return;
    }
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.lastSpecial = world.time + CLICK_CD_BREAKOUT;
    user.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the doors of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You start kicking against the doors... (this will take about ${displayTimeText(this.breakoutTime)}.)</span>`, `<span class='italics'>You hear a thump from ${escapeHtml(this.name)}.</span>`);
    void (async () => {
      if (await user.doAfter(this.breakoutTime, this)) {
        if (user.stat !== Stat.Conscious || user.loc !== this) return;
        user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} successfully broke out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You successfully break out of ${escapeHtml(this.name)}!</span>`);
        this.openMachine();
        this.dumpContents();
      }
      addFingerprint(this, user);
      if (this.locked) {
        this.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} kicking against the doors of ${escapeHtml(this.name)}!</span>`, "<span class='notice'>You start kicking against the doors...</span>");
        this.addTimer(() => this.resistOpen(user), 30000);
      } else {
        this.openMachine();
        this.dumpContents();
      }
    })();
  }

  /** resist_open(): if they're still in there */
  resistOpen(user: Mob) {
    if (this.stateOpen || !this.occupant || user.loc !== this || user.stat !== Stat.Conscious) return;
    this.visibleMessage(`<span class='notice'>You see ${escapeHtml(user.name)} burst out of ${escapeHtml(this.name)}!</span>`, `<span class='notice'>You escape the cramped confines of ${escapeHtml(this.name)}!</span>`);
    this.openMachine();
  }

  /** attackby(): open and working, anything goes into its compartment (suits, headgear, masks, and the rest in storage) */
  override attackBy(I: Item, user: Mob) {
    if (this.stateOpen && this.isOperational()) {
      const c = I.isType("/obj/item/clothing/suit") ? Compartment.Suit : I.isType("/obj/item/clothing/head") ? Compartment.Helmet : I.isType("/obj/item/clothing/mask") ? Compartment.Mask : Compartment.Storage;
      if (this[c]) {
        user.toChat(c === Compartment.Suit ? "<span class='warning'>The unit already contains a suit!.</span>" : c === Compartment.Helmet ? "<span class='warning'>The unit already contains a helmet!</span>" : c === Compartment.Mask ? "<span class='warning'>The unit already contains a mask!</span>" : "<span class='warning'>The auxiliary storage compartment is full!</span>");
        return true;
      }
      if (!user.transferItemTo(I, this)) return true;
      this[c] = I;
      this.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} inserts ${escapeHtml(I.name)} into ${escapeHtml(this.name)}</span>`, `<span class='notice'>You load ${escapeHtml(I.name)} into ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    if (this.panelOpen && isWireTool(I)) {
      this.wires?.interact(user);
      return true;
    }
    if (!this.stateOpen && this.defaultDeconstructionScrewdriver(user, "panel", "close", I)) return true;
    if (this.defaultPryOpen(user, I)) {
      this.dumpContents();
      return true;
    }
    return super.attackBy(I, user);
  }

  /** The tools go through attackby() */
  override screwdriverAct(): boolean {
    return false;
  }
  override crowbarAct(): boolean {
    return false;
  }

  /** default_deconstruction_screwdriver(): not while it's running (tg issue #45036) */
  override defaultDeconstructionScrewdriver(user: Mob, iconStateOpen: string, iconStateClosed: string, I: Item): boolean {
    if (!(this.flags1 & NODECONSTRUCT_1) && I.toolBehaviour === "screwdriver" && this.uv) {
      user.toChat(`<span class='warning'>It might not be wise to fiddle with ${escapeHtml(this.name)} while it's running...</span>`);
      return true;
    }
    return super.defaultDeconstructionScrewdriver(user, iconStateOpen, iconStateClosed, I);
  }

  /** default_pry_open(): not while locked */
  override defaultPryOpen(user: Mob | null, I: Item): boolean {
    const ok = !(this.stateOpen || this.panelOpen || this.isOperational() || this.locked || this.flags1 & NODECONSTRUCT_1) && I.toolBehaviour === "crowbar";
    if (ok) {
      I.playToolSound(this, 50);
      this.visibleMessage(`<span class='notice'>${escapeHtml(user?.name ?? "")} pries open the ${escapeHtml(this.name)}.</span>`, `<span class='notice'>You pry open the ${escapeHtml(this.name)}.</span>`);
      this.openMachine();
    }
    return ok;
  }

  override attackHand(user: Mob) {
    if (!this.uiCanUse(user)) return false;
    openUI(user, this);
    return true;
  }

  /** notcontained_state */
  uiCanUse(user: Mob) {
    return user.loc !== this && (user.adjacent(this) || user.isType("/mob/living/silicon")) && !user.incapacitated();
  }

  uiData() {
    return {
      locked: this.locked,
      open: this.stateOpen,
      safeties: this.safeties,
      uv_active: this.uv,
      uv_super: this.uvSuper,
      helmet: this.helmet?.name ?? null,
      suit: this.suit?.name ?? null,
      mask: this.mask?.name ?? null,
      storage: this.storage?.name ?? null,
      occupied: this.occupant ? 1 : 0,
    };
  }

  uiAct(_user: Mob, action: string, params: Record<string, unknown>) {
    if (this.uv) return false;
    let handled = false;
    switch (action) {
      case "door":
        if (this.stateOpen) this.closeMachine();
        else {
          this.openMachine(false);
          // Dump out contents if someone is in there
          if (this.occupant) this.dumpContents();
        }
        handled = true;
        break;
      case "lock":
        if (this.stateOpen) return false;
        this.locked = !this.locked;
        handled = true;
        break;
      case "uv": {
        if (this.occupant && this.safeties) return false;
        if (!this.helmet && !this.mask && !this.suit && !this.storage && !this.occupant) return false;
        const mobOccupant = this.occupant;
        if (mobOccupant instanceof Living) mobOccupant.toChat(`<span class='userdanger'>${escapeHtml(this.name)}'s confines grow warm, then hot, then scorching. You're being burned ${!mobOccupant.stat ? "alive" : "away"}!</span>`);
        this.cook();
        handled = true;
        break;
      }
      case "dispense": {
        if (!this.stateOpen) return false;
        const c = COMPARTMENTS.find((x) => x === params.item);
        if (c) {
          const I = this[c];
          this[c] = null;
          I?.forceMove(this.loc);
        }
        handled = true;
        break;
      }
    }
    this.updateIcon();
    return handled;
  }
}

registerType("/obj/machinery/suit_storage_unit", SuitStorageUnit);
