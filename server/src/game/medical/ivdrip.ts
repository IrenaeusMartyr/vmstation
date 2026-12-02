// IV drips and blood packs. Hang a pack (or a beaker), drag the drip onto someone, and it drips in. Flip it to
// draw blood out instead. Ported from machinery/iv_drip.dm and reagent_containers/blood_pack.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import type { Overlay } from "@vmstation/shared";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Machinery } from "../machinery/machinery";
import { ReagentContainer } from "../reagents/containers";
import { INJECT } from "../reagents/holder";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { log, LogCategory } from "../../log";
import { pick, prob } from "../util";

export class BloodPack extends ReagentContainer {
  override type = "/obj/item/reagent_containers/blood";
  bloodType: string | null = null;
  labelled = false;
  override initialize() {
    if (this.isType("/obj/item/reagent_containers/blood/random")) {
      this.iconState = "bloodpack";
      this.bloodType = pick(["A+", "A-", "B+", "B-", "O+", "O-", "L"]);
    }
    super.initialize();
    if (this.bloodType) this.reagents.add("/datum/reagent/blood", 200, { bloodType: this.bloodType, donor: null });
    this.onReagentChange();
  }
  override onReagentChange() {
    const b = this.reagents?.list.find((r) => r.path === "/datum/reagent/blood");
    this.bloodType = (b?.data?.bloodType as string | undefined) ?? null;
    if (!this.labelled) this.name = this.bloodType ? `blood pack - ${this.bloodType}` : "blood pack";
    super.onReagentChange();
  }
  override buildOverlays(): Overlay[] {
    const v = this.reagents ? Math.min(10, Math.round((this.reagents.total / this.volume) * 10)) : 0;
    return v > 0 ? [{ icon: "icons/obj/reagentfillings", state: `bloodpack${v}`, color: this.reagents.mixColor() }] : [];
  }
}

const DRIP_CONTAINERS = ["/obj/item/reagent_containers/blood", "/obj/item/reagent_containers/food", "/obj/item/reagent_containers/glass", "/obj/item/reagent_containers/chem_pack"];

export class IVDrip extends Machinery {
  override type = "/obj/machinery/iv_drip";
  attached: Living | null = null;
  /** true = injecting, false = taking blood */
  injecting = true;
  beaker: ReagentContainer | null = null;
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.attached ? (this.injecting ? "injecting" : "donating") : this.injecting ? "injectidle" : "donateidle";
  }
  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    const b = this.beaker;
    if (!b) return o;
    o.push({ icon: this.icon, state: this.attached ? "beakeractive" : "beakeridle" });
    if (b.reagents.total) {
      const pct = Math.round((b.reagents.total / b.volume) * 100);
      const st = pct < 10 ? 0 : pct < 25 ? 10 : pct < 50 ? 25 : pct < 75 ? 50 : pct < 80 ? 75 : pct <= 90 ? 80 : 100;
      o.push({ icon: this.icon, state: `reagent${st}`, color: b.reagents.mixColor() });
    }
    return o;
  }
  /** Dragging the drip onto someone hooks them up (or unhooks whoever's on it) */
  mouseDragTo(target: Atom, user: Mob) {
    if (!(user instanceof Human) || !user.adjacent(this) || user.incapacitated() || !(target instanceof Living)) return false;
    if (this.attached) {
      this.visibleMessage(`<span class='warning'>${escapeHtml(this.attached.name)} is detached from ${escapeHtml(this.name)}.</span>`);
      this.attached = null;
      this.updateIcon();
      return true;
    }
    if (!(target instanceof Human)) return user.toChat("<span class='danger'>The drip beeps: Warning, incompatible creature!</span>"), true;
    if (!this.adjacent(target) || !user.adjacent(target)) return true;
    if (!this.beaker) return user.toChat("<span class='warning'>There's nothing attached to the IV drip!</span>"), true;
    user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} attaches ${escapeHtml(this.name)} to ${escapeHtml(target.name)}.</span>`, `<span class='notice'>You attach ${escapeHtml(this.name)} to ${escapeHtml(target.name)}.</span>`, undefined, user);
    log(LogCategory.Attack, `${user.ckey} attached an IV drip to ${target.ckey ?? target.name} containing ${this.beaker.name}`);
    this.attached = target;
    this.updateIcon();
    return true;
  }
  adjacent(a: Atom) {
    return world.adjacent(this, a);
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof ReagentContainer && DRIP_CONTAINERS.some((p) => item.isType(p))) {
      if (this.beaker) return user.toChat("<span class='warning'>There is already a reagent container loaded!</span>"), true;
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      user.toChat(`<span class='notice'>You attach ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (this.beaker) {
      const b = this.beaker;
      this.beaker = null;
      b.forceMove(this.getTurf());
      user.putInHands(b);
      user.toChat(`<span class='notice'>You take ${escapeHtml(b.name)} off ${escapeHtml(this.name)}.</span>`);
    } else this.toggleMode(user);
    this.updateIcon();
    return true;
  }
  toggleMode(user: Mob) {
    this.injecting = !this.injecting;
    user.toChat(`The IV drip is now ${this.injecting ? "injecting" : "taking blood"}.`);
    this.updateIcon();
  }
  contextVerbs() {
    return [{ name: "mode", label: "Toggle Mode" }, { name: "eject", label: "Remove IV Container" }];
  }
  runContextVerb(user: Mob, name: string) {
    if (!user.adjacent(this) || user.incapacitated()) return;
    if (name === "mode") this.toggleMode(user);
    else if (name === "eject" && this.beaker) {
      const b = this.beaker;
      this.beaker = null;
      b.forceMove(this.getTurf());
      user.putInHands(b);
      this.updateIcon();
    }
  }
  override process() {
    const m = this.attached;
    if (!m) return;
    const t = m.getTurf();
    if (m.destroyed || !t || m.loc !== t || Math.max(Math.abs(m.x - this.x), Math.abs(m.y - this.y)) > 1 || m.z !== this.z) {
      // Walked off with the needle still in. Ouch
      m.toChat("<span class='userdanger'>The IV drip needle is ripped out of you!</span>");
      m.adjustBruteLoss(3);
      this.attached = null;
      this.updateIcon();
      return;
    }
    const b = this.beaker;
    if (!b) return;
    if (this.injecting) {
      if (!b.reagents.total) return;
      const n = b.isType("/obj/item/reagent_containers/blood") ? 10 : 5;
      const ratio = Math.min(1, n / b.reagents.total);
      b.reagents.reaction(m, INJECT, ratio);
      const r = (m as Living & { reagents?: import("../reagents/holder").Reagents }).reagents;
      if (r) b.reagents.transferTo(r, n, 1, INJECT);
      else b.reagents.remove("/datum/reagent/blood", n);
      // The blood went into your veins, not your stomach: don't let it sit in the reagent list forever
      if (r && b.isType("/obj/item/reagent_containers/blood")) r.remove("/datum/reagent/blood", n);
      this.updateIcon();
    } else if (m instanceof Human) {
      const n = Math.min(4, b.reagents.free);
      if (!n) {
        if (prob(5)) this.visibleMessage(`${escapeHtml(this.name)} pings.`);
        return;
      }
      if (m.bloodVolume < 500 && prob(5)) {
        this.visibleMessage(`${escapeHtml(this.name)} beeps loudly.`);
        this.playSound("sound/machines/twobeep_high.ogg", 50, true);
      }
      if (m.bloodVolume <= 0) return;
      m.bloodVolume -= n;
      const data: Record<string, unknown> = { donor: m.realName, bloodType: m.bloodType };
      world.events.emit("bloodData", m, data);
      b.reagents.add("/datum/reagent/blood", n, data);
      this.updateIcon();
    }
  }
  override qdel() {
    this.attached = null;
    super.qdel();
  }
}

registerType("/obj/item/reagent_containers/blood", BloodPack);
registerType("/obj/machinery/iv_drip", IVDrip);
