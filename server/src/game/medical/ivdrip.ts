// IV drips and blood packs, ported from machinery/iv_drip.dm and reagent_containers/blood_pack.dm. Hang a pack (or a
// beaker, food or chem pack), drag the drip onto someone with DNA, and it drips in, blood packs twice as fast; flip it
// and it draws their blood out instead. Wander more than a tile off and the needle rips out
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import type { Item } from "../../engine/item";
import { NODECONSTRUCT_1 } from "../../engine/obj";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { PROCESS_KILL } from "../../controllers/master";
import { SSmachines } from "../../controllers/subsystems";
import { ReagentContainer } from "../reagents/reagent_containers/reagent_container";
import { ReagentMethod } from "../reagents/reagent";
import { BLOOD_VOLUME_SAFE } from "../reagents/blood_types";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { hasDNA } from "../genetics/dna";
import { addFingerprint } from "../forensics";
import { prompts } from "../input";
import { logCombat, log, LogCategory } from "../../log";
import { pick, prob, strippedInput } from "../util";

/** /obj/item/reagent_containers/blood */
export class BloodPack extends ReagentContainer {
  override type = "/obj/item/reagent_containers/blood";
  override volume = 200;
  bloodType: string | null = null;
  /** unique_blood: what a pack of this type is filled with instead of blood */
  uniqueBlood: string | null = null;
  labelled = false;

  override initialize() {
    if (this.isType("/obj/item/reagent_containers/blood/random")) {
      this.iconState = "bloodpack";
      this.bloodType = pick(["A+", "A-", "B+", "B-", "O+", "O-", "L"]);
    }
    super.initialize();
    if (this.bloodType !== null) {
      this.reagents.add(this.uniqueBlood ?? "/datum/reagent/blood", 200, { donor: null, viruses: null, bloodDNA: null, bloodType: this.bloodType, resistances: null, traceChem: null });
      this.updateIcon();
    }
  }
  /** on_reagent_change(): the blood type of the blood in it */
  onReagentChange() {
    if (this.reagents) {
      const B = this.reagents.get("/datum/reagent/blood");
      this.bloodType = B?.data?.bloodType ? String(B.data.bloodType) : null;
    }
    this.updatePackName();
    this.updateIcon();
  }
  /** update_pack_name() */
  updatePackName() {
    if (this.labelled) return;
    this.name = this.bloodType ? `blood pack - ${this.bloodType}` : "blood pack";
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const v = Math.min(Math.floor((this.reagents.total / this.volume) * 10), 10);
    if (v > 0) o.push({ icon: "icons/obj/reagentfillings", state: `bloodpack${v}`, color: this.reagents.mixColor(), layer: 0.05 });
    return o;
  }
  /** attackby(): a pen or crayon writes on the label */
  override attackBy(I: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (!I.isType("/obj/item/pen") && !I.isType("/obj/item/toy/crayon")) return super.attackBy(I, user, params);
    if (!user.isLiterate()) {
      user.toChat(`<span class='notice'>You scribble illegibly on the label of ${e(this.name)}!</span>`);
      return true;
    }
    return (async () => {
      const t = strippedInput(await prompts.text(user, "What would you like to label the blood pack?", this.name, 53, ""), 53);
      if (!(user instanceof Living) || !user.canUseTopic(this, true)) return true;
      if (user.getActiveHeld() !== I) return true;
      if (t) {
        this.labelled = true;
        this.name = `blood pack - ${t}`;
      } else {
        this.labelled = false;
        this.updatePackName();
      }
      return true;
    })();
  }
}

/** drip_containers */
const DRIP_CONTAINERS = ["/obj/item/reagent_containers/blood", "/obj/item/reagent_containers/food", "/obj/item/reagent_containers/glass", "/obj/item/reagent_containers/chem_pack"];
/** mode */
const enum IVMode {
  Taking = 0,
  Injecting = 1,
}

/** /obj/machinery/iv_drip */
export class IVDrip extends Machinery {
  override type = "/obj/machinery/iv_drip";
  attached: Carbon | null = null;
  mode: IVMode = IVMode.Injecting;
  beaker: ReagentContainer | null = null;

  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override destroy() {
    this.attached = null;
    this.beaker?.qdel();
    this.beaker = null;
    super.destroy();
  }
  override updateIconState() {
    if (this.attached) this.iconState = this.mode ? "injecting" : "donating";
    else this.iconState = this.mode ? "injectidle" : "donateidle";
  }
  override buildOverlays(): Overlay[] {
    const o = super.buildOverlays();
    const b = this.beaker;
    if (!b) return o;
    o.push({ icon: this.icon, state: this.attached ? "beakeractive" : "beakeridle", layer: 0.1 });
    if (b.reagents.total) {
      const percent = Math.floor((b.reagents.total / b.volume) * 100);
      const st = percent <= 9 ? 0 : percent <= 24 ? 10 : percent <= 49 ? 25 : percent <= 74 ? 50 : percent <= 79 ? 75 : percent <= 90 ? 80 : 100;
      o.push({ icon: "icons/obj/iv_drip", state: `reagent${st}`, color: b.reagents.mixColor(), layer: 0.2 });
    }
    return o;
  }

  /** MouseDrop(): dragging the drip onto someone hooks them up, or unhooks whoever's on it */
  mouseDragTo(target: Atom, user: Mob) {
    if (!(user instanceof Human) || !user.canUseTopic(this, true) || !(target instanceof Living)) return false;
    if (this.attached) {
      this.visibleMessage(`<span class='warning'>${e(this.attached.name)} is detached from ${e(this.name)}.</span>`);
      this.attached = null;
      this.updateIcon();
      return true;
    }
    if (!(target instanceof Carbon) || !hasDNA(target)) {
      user.toChat("<span class='danger'>The drip beeps: Warning, incompatible creature!</span>");
      return true;
    }
    if (this.adjacent(target) && user.adjacent(target)) {
      if (this.beaker) {
        user.visibleMessage(`<span class='warning'>${e(user.name)} attaches ${e(this.name)} to ${e(target.name)}.</span>`, `<span class='notice'>You attach ${e(this.name)} to ${e(target.name)}.</span>`);
        logCombat(user, target, "attached", this, `containing: ${this.beaker.name} - (${this.beaker.reagents.logList()})`);
        addFingerprint(this, user);
        this.attached = target;
        SSmachines.processing.add(this);
        this.updateIcon();
      } else user.toChat("<span class='warning'>There's nothing attached to the IV drip!</span>");
    }
    return true;
  }

  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>): boolean | Promise<boolean> {
    if (DRIP_CONTAINERS.some((p) => W.isType(p)) && W instanceof ReagentContainer) {
      if (this.beaker) {
        user.toChat("<span class='warning'>There is already a reagent container loaded!</span>");
        return true;
      }
      if (!user.transferItemTo(W, this)) return true;
      this.beaker = W;
      user.toChat(`<span class='notice'>You attach ${e(W.name)} to ${e(this.name)}.</span>`);
      log(LogCategory.Attack, `${user.userkey ?? user.name} attached a ${W.name} to ${this.name} at ${this.x},${this.y},${this.z} containing (${this.beaker.reagents.logList()})`);
      addFingerprint(this, user);
      this.updateIcon();
      return true;
    }
    return super.attackBy(W, user, params);
  }

  override deconstruct(disassembled = true) {
    if (!(this.flags1 & NODECONSTRUCT_1)) world.spawn("/obj/item/stack/sheet/metal", this.loc);
    this.qdel();
    void disassembled;
  }

  override process(): unknown {
    const attached = this.attached;
    if (!attached) return PROCESS_KILL;
    if (!(Math.max(Math.abs(attached.x - this.x), Math.abs(attached.y - this.y)) <= 1 && attached.z === this.z && attached.loc?.isTurf())) {
      attached.toChat("<span class='userdanger'>The IV drip needle is ripped out of you!</span>");
      attached.applyDamage(3, "brute", pick(["r_arm", "l_arm"]));
      this.attached = null;
      this.updateIcon();
      return PROCESS_KILL;
    }
    const beaker = this.beaker;
    if (!beaker) return;
    if (this.mode) {
      // Give blood
      if (beaker.reagents.total) {
        // speed up transfer on blood packs
        const transferAmount = beaker.isType("/obj/item/reagent_containers/blood") ? 10 : 5;
        // make reagents react, but don't spam messages
        beaker.reagents.transferTo(attached.reagents, transferAmount, 1, true, false, ReagentMethod.Inject, false);
        this.updateIcon();
      }
    } else {
      // Take blood
      const amount = Math.min(beaker.reagents.maxVolume - beaker.reagents.total, 4);
      // If the beaker is full, ping
      if (!amount) {
        if (prob(5)) this.visibleMessage(`${e(this.name)} pings.`);
        return;
      }
      // If the human is losing too much blood, beep
      if ((attached as Carbon & { bloodVolume: number }).bloodVolume < BLOOD_VOLUME_SAFE && prob(5)) {
        this.visibleMessage(`${e(this.name)} beeps loudly.`);
        this.playSound("sound/machines/twobeep_high.ogg", 50, true);
      }
      attached.transferBloodTo(beaker, amount);
      this.updateIcon();
    }
  }

  override attackHand(user: Mob) {
    if (super.attackHand(user)) return true;
    if (!(user instanceof Human)) return false;
    if (this.attached) {
      this.visibleMessage(`${e(this.attached.name)} is detached from ${e(this.name)}`);
      this.attached = null;
      this.updateIcon();
      return true;
    } else if (this.beaker) this.ejectBeaker(user);
    else this.toggleMode(user);
    return true;
  }

  /** Remove IV Container */
  ejectBeaker(user: Mob) {
    if (!(user instanceof Living)) return user.toChat("<span class='warning'>You can't do that!</span>");
    if (user.incapacitated()) return;
    if (this.beaker) {
      this.beaker.forceMove(this.dropLocation());
      this.beaker = null;
      this.updateIcon();
    }
  }
  /** Toggle Mode */
  toggleMode(user: Mob) {
    if (!(user instanceof Living)) return user.toChat("<span class='warning'>You can't do that!</span>");
    if (user.incapacitated()) return;
    this.mode = this.mode ? IVMode.Taking : IVMode.Injecting;
    user.toChat(`The IV drip is now ${this.mode ? "injecting" : "taking blood"}.`);
    this.updateIcon();
  }
  contextVerbs() {
    return [
      { name: "eject", label: "Remove IV Container" },
      { name: "mode", label: "Toggle Mode" },
    ];
  }
  runContextVerb(user: Mob, name: string) {
    // set src in view(1)
    if (Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 1 || user.z !== this.z) return;
    if (name === "mode") this.toggleMode(user);
    else if (name === "eject") this.ejectBeaker(user);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    if (Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 2) return l;
    l.push(`${e(this.name)} is ${this.mode ? "injecting" : "taking blood"}.`);
    if (this.beaker) {
      if (this.beaker.reagents?.list.length) l.push(`<span class='notice'>Attached is a ${e(this.beaker.name)} with ${this.beaker.reagents.total} units of liquid.</span>`);
      else l.push(`<span class='notice'>Attached is an empty ${e(this.beaker.name)}.</span>`);
    } else l.push("<span class='notice'>No chemicals are attached.</span>");
    l.push(`<span class='notice'>${this.attached ? e(this.attached.name) : "No one"} is attached.</span>`);
    return l;
  }
}

/** /obj/machinery/iv_drip/saline: an all-you-can-drip canister that can't be taken off or switched to drawing */
export class SalineDrip extends IVDrip {
  override type = "/obj/machinery/iv_drip/saline";
  override initialize() {
    super.initialize();
    this.beaker = world.spawn<ReagentContainer>("/obj/item/reagent_containers/glass/saline", this);
  }
  override updateIconState() {}
  override buildOverlays(): Overlay[] {
    return [];
  }
  override ejectBeaker() {}
  override toggleMode() {}
}

registerType("/obj/item/reagent_containers/blood", BloodPack);
registerType("/obj/machinery/iv_drip", IVDrip);
registerType("/obj/machinery/iv_drip/saline", SalineDrip);
