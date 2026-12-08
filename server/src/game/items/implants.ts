// implants. Ported from modules/implants/*. implanters (and implant cases) put a little chip in someone; some sit
// quietly (mindshield, tracking), some get a button (freedom, adrenal, emp, microbomb, uplink, storage), some wait
// for a remote (chem implants, via the prisoner management console). Surgery's implant removal digs them out
import { unbrainwash } from "../antag/brainwashing";
import { resolvedVars } from "../../engine/typetree";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { Reagents } from "../reagents/holder";
import { Radio } from "../radio";
import { Trait } from "../../engine/traits";
import { explosion } from "../explosion";
import { HeadRevolutionary, Revolutionary } from "../antag/revolution";
import { isCultist } from "../antag/cult";
import { addUplink, uplinkOf } from "../uplink/uplink";
import { messageAdmins } from "../announce";
import { log, LogCategory } from "../../log";

export class Implant extends Item {
  override type = "/obj/item/implant";
  imp: Human | null = null;
  uses = -1;
  /** Gets an action button once implanted */
  activated: boolean | number = false;
  implant(target: Human, user: Mob | null, silent = false): boolean {
    if (target.contents.some((c) => c instanceof Implant && c.type === this.type && !this.allowDuplicates())) {
      user?.toChat("<span class='warning'>They already have one of those.</span>");
      return false;
    }
    this.forceMove(target);
    this.imp = target;
    if (this.activated) target.addAction({ id: `implant_${this.id}`, name: `Activate ${this.name}`, icon: "icons/mob/actions/actions_items", state: "hand", use: () => this.activate() } as MobAction);
    this.onImplant(target, silent);
    log(LogCategory.Attack, `${user?.ckey ?? "?"} implanted ${target.ckey ?? target.name} with ${this.name}`);
    return true;
  }
  allowDuplicates() {
    return false;
  }
  onImplant(_t: Human, _silent: boolean) {}
  removed(t: Human, silent = false) {
    t.removeAction(`implant_${this.id}`);
    this.imp = null;
    this.onRemove(t, silent);
  }
  onRemove(_t: Human, _silent = false) {}
  activate() {}
  useOnce(): boolean {
    if (this.uses === 0) return false;
    if (this.uses > 0 && --this.uses === 0 && this.imp) {
      this.imp.removeAction(`implant_${this.id}`);
      this.imp.toChat(`<span class='warning'>${escapeHtml(this.name)} is spent.</span>`);
    }
    return true;
  }
  override onLocChanged(old: import("../../engine/atom").Atom | null) {
    super.onLocChanged(old);
    if (old instanceof Human && this.loc !== old && this.imp === old) this.removed(old);
  }
}

export class MindshieldImplant extends Implant {
  override type = "/obj/item/implant/mindshield";
  override implant(target: Human, user: Mob | null, silent = false): boolean {
    if (!super.implant(target, user, silent)) return false;
    const mind = target.mind;
    if (!mind) {
      target.traits.add(Trait.Mindshield);
      return true;
    }
    unbrainwash(target);
    if (mind.hasAntagDatum(HeadRevolutionary) || mind.unconvertable) {
      if (!silent) target.visibleMessage(`<span class='warning'>${escapeHtml(target.name)} seems to resist the implant!</span>`, "<span class='warning'>You feel something interfering with your mental conditioning, but you resist it!</span>", undefined, target);
      this.removed(target, true);
      // The implant is still used up
      this.qdel();
      return true;
    }
    mind.hasAntagDatum(Revolutionary)?.removeRevolutionary(false, user);
    if (!silent) {
      if (isCultist(target)) target.toChat("<span class='warning'>You feel something interfering with your mental conditioning, but you resist it!</span>");
      else target.toChat("<span class='notice'>You feel a sense of peace and security. You are now protected from brainwashing.</span>");
    }
    target.traits.add(Trait.Mindshield);
    return true;
  }
  override onRemove(t: Human, silent = false) {
    t.traits.delete(Trait.Mindshield);
    if (t.stat !== Stat.Dead && !silent) t.toChat("<span class='boldnotice'>Your mind suddenly feels terribly vulnerable. You are no longer safe from brainwashing.</span>");
  }
}
export class TrackingImplant extends Implant {
  override type = "/obj/item/implant/tracking";
}
export class ChemImplant extends Implant {
  override type = "/obj/item/implant/chem";
  chems = new Reagents(50, this);
  /** The console's inject button (or dying) dumps some/all of it in */
  inject(amount: number) {
    const t = this.imp;
    if (!t) return;
    this.chems.transferTo(t.reagents, amount);
    t.toChat("<span class='italics'>You hear a faint beep.</span>");
    if (this.chems.total <= 0) this.qdel();
  }
  override attackBy(item: Item, user: Mob) {
    const r = (item as Item & { reagents?: Reagents }).reagents;
    if (r?.total && item.isType("/obj/item/reagent_containers/syringe")) {
      const n = r.transferTo(this.chems, 5);
      user.toChat(`<span class='notice'>You inject ${n} units into ${escapeHtml(this.name)}.</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}
export class ExplosiveImplant extends Implant {
  override type = "/obj/item/implant/explosive";
  override activated = true;
  heavy = 0.4;
  medium = 0.8;
  weak = 2;
  private going = false;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/item/implant/explosive/macro")) {
      this.heavy = 2.5;
      this.medium = 5;
      this.weak = 10;
    }
  }
  override allowDuplicates() {
    return true;
  }
  override activate() {
    const t = this.imp;
    if (!t || this.going) return;
    this.going = true;
    const big = this.weak > 5;
    t.toChat(`<span class='userdanger'>You activate your ${escapeHtml(this.name)}.</span>`);
    messageAdmins(`${t.ckey} activated a ${this.name} at ${t.getTurf()?.area?.name ?? "?"}`);
    log(LogCategory.Attack, `${t.ckey} activated ${this.name}`);
    const boom = () => {
      const tt = this.imp?.getTurf() ?? this.getTurf();
      if (!tt) return;
      explosion(tt, Math.round(this.heavy), Math.round(this.medium), Math.round(this.weak), Math.round(this.weak));
      if (this.imp && !this.imp.destroyed) this.imp.gib();
      this.qdel();
    };
    if (big) {
      t.visibleMessage(`<span class='warning'>${escapeHtml(t.name)} starts beeping ominously!</span>`);
      this.playSound("sound/items/timer.ogg", 30, false);
      this.addTimer(boom, 70);
    } else boom();
  }
}
// Microbombs go off when you die, like the original death trigger
world.events.on("mobDeath", (m: Living) => {
  if (!(m instanceof Human)) return;
  for (const c of [...m.contents]) {
    if (c instanceof ExplosiveImplant && c.weak <= 5) c.activate();
    if (c instanceof ChemImplant) c.inject(c.chems.total);
    if (c.isType("/obj/item/implant/sad_trombone")) m.playSound("sound/misc/sadtrombone.ogg", 50, false);
  }
});
export class FreedomImplant extends Implant {
  override type = "/obj/item/implant/freedom";
  override activated = true;
  override uses = 4;
  override activate() {
    const t = this.imp;
    if (!t || !t.slots.handcuffed && !t.slots.legcuffed) return void t?.toChat("<span class='warning'>You aren't restrained.</span>");
    if (!this.useOnce()) return;
    for (const s of ["handcuffed", "legcuffed"] as const) {
      const c = t.slots[s];
      if (c) {
        t.unequip(c, true);
        c.forceMove(t.getTurf());
      }
    }
    t.toChat("<span class='notice'>You feel a faint click.</span>");
  }
}
export class AdrenalImplant extends Implant {
  override type = "/obj/item/implant/adrenalin";
  override activated = true;
  override uses = 3;
  override activate() {
    const t = this.imp;
    if (!t || !this.useOnce()) return;
    t.toChat("<span class='notice'>You feel a sudden surge of energy!</span>");
    t.stunnedUntil = t.knockdownUntil = 0;
    (t as Living & { paralyzedUntil: number; unconsciousUntil: number }).paralyzedUntil = 0;
    (t as Living & { paralyzedUntil: number; unconsciousUntil: number }).unconsciousUntil = 0;
    t.adjustStaminaLoss?.(-100);
    for (const [r, n] of [["/datum/reagent/medicine/synaptizine", 10], ["/datum/reagent/medicine/omnizine", 10], ["/datum/reagent/medicine/stimulants", 10]] as const) if (typeExists(r)) t.reagents.add(r, n);
    t.updateMobility();
  }
}
export class EmpImplant extends Implant {
  override type = "/obj/item/implant/emp";
  override activated = true;
  override uses = 3;
  override activate() {
    const t = this.imp?.getTurf();
    if (!t || !this.useOnce()) return;
    for (const n of world.turfsInRange(t, 5)) {
      const d = Math.max(Math.abs(n.x - t.x), Math.abs(n.y - t.y));
      for (const c of n.contents) c.empAct(d <= 3 ? 1 : 2);
    }
  }
}
/** /obj/item/implant/uplink: an uplink under the skin, opened with the implant's button */
export class UplinkImplant extends Implant {
  override type = "/obj/item/implant/uplink";
  override activated = true;

  override initialize() {
    super.initialize();
    // starting_tc: the precharged implant comes with ten
    addUplink(this, { lockable: true, enabled: false, startingTc: this.isType("/obj/item/implant/uplink/precharged") ? 10 : 0 });
  }

  override implant(target: Human, user: Mob | null, silent = false): boolean {
    const U = uplinkOf(this);
    // COMSIG_IMPLANT_IMPLANTING: the uplink is the implanter's
    U?.implanting(user);
    // COMSIG_IMPLANT_OTHER: an uplink implant already there takes this one's telecrystals instead
    for (const existing of target.contents) {
      if (!(existing instanceof Implant) || existing === this) continue;
      const other = uplinkOf(existing);
      if (!other || !U) continue;
      other.absorbImplant(U);
      this.qdel();
      return true;
    }
    return super.implant(target, user, silent);
  }

  /** COMSIG_IMPLANT_ACTIVATED */
  override activate() {
    uplinkOf(this)?.implantActivated(this.imp);
  }
}
export class RadioImplant extends Implant {
  override type = "/obj/item/implant/radio";
  radio: Radio | null = null;
  override onImplant(t: Human) {
    const r = world.spawn<Radio & { internal?: boolean }>(this.isType("/obj/item/implant/radio/syndicate") ? "/obj/item/radio/headset/syndicate/alt" : "/obj/item/radio/headset", t);
    r.internal = true;
    r.name = "internal radio";
    // radio_key: the encryption key it comes with (mining gets supply, the slime one science)
    const key = resolvedVars(this.type).radioKey as { $type?: string } | string | undefined;
    const keyPath = typeof key === "string" ? key : key?.$type;
    if (keyPath && !this.isType("/obj/item/implant/radio/syndicate")) {
      const channels = resolvedVars(keyPath).channels as Record<string, number> | undefined;
      for (const ch of Object.keys(channels ?? {})) r.channels[ch] = true;
    }
    this.radio = r;
  }
  override onRemove() {
    this.radio?.qdel();
    this.radio = null;
  }
}
/** A bluespace pocket: two small things, hidden inside you */
export class StorageImplant extends Implant {
  override type = "/obj/item/implant/storage";
  override activated = true;
  override activate() {
    const t = this.imp;
    if (!t) return;
    const opts = [{ id: "put", name: "Stash what's in my hand" }, ...this.contents.map((c) => ({ id: String(c.id), name: `Take out ${c.name}` }))];
    t.client?.openWindow({ id: `picker:stor${this.id}`, kind: "picker", title: "Storage implant", width: 280, height: 220, data: { ui: "implantstorage", action: "pick", arg: "what", extra: { i: this.id }, options: opts } });
  }
}
import { registerUI } from "../ui";
registerUI("implantstorage", (p, _a, params) => {
  const imp = world.get(Number(params.i));
  const m = p.mob;
  if (!(imp instanceof StorageImplant) || imp.imp !== m || !m) return;
  if (params.what === "put") {
    const it = m.getActiveHeld();
    if (!it || it.wClass > 2) return m.toChat("<span class='warning'>That won't fit.</span>");
    if (imp.contents.length >= 2) return m.toChat("<span class='warning'>It's full.</span>");
    m.transferItemTo(it, imp);
  } else {
    const it = world.get(Number(params.what));
    if (it instanceof Item && it.loc === imp) {
      it.forceMove(m.getTurf());
      m.putInHands(it);
    }
  }
});
export class StealthImplant extends Implant {
  override type = "/obj/item/implant/stealth";
  override activated = true;
  override activate() {
    // Original S3 implant: pop out a cardboard box to hide in
    const t = this.imp;
    if (!t) return;
    const box = world.spawn("/obj/structure/closet/cardboard/agent", t.getTurf());
    t.forceMove(box);
  }
}
export class WeaponsAuthImplant extends Implant {
  override type = "/obj/item/implant/weapons_auth";
}
export class SadTromboneImplant extends Implant {
  override type = "/obj/item/implant/sad_trombone";
}
export class ExileImplant extends Implant {
  override type = "/obj/item/implant/exile";
}
export class HealthImplant extends Implant {
  override type = "/obj/item/implant/health";
  healthstring = "";
  /** sensehealth(): the implantee's damage, as the cloning console shows it */
  senseHealth() {
    const L = this.imp;
    if (!L) return "ERROR";
    this.healthstring = `<small>Oxygen Deprivation Damage => ${Math.round(L.oxyLoss)}<br />Fire Damage => ${Math.round(L.getFireLoss())}<br />Toxin Damage => ${Math.round(L.toxLoss)}<br />Brute Force Damage => ${Math.round(L.getBruteLoss())}</small>`;
    return this.healthstring || "ERROR";
  }
}

// ---- implanters and cases ----
export class Implanter extends Item {
  override type = "/obj/item/implanter";
  impType: unknown = null;
  implantInside(): Implant | null {
    return this.contents.find((c): c is Implant => c instanceof Implant) ?? null;
  }
  override initialize() {
    super.initialize();
    const p = String((this.impType as { $type?: string } | null)?.$type ?? this.impType ?? "");
    if (p && typeExists(p)) world.spawn(p, this);
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = this.implantInside() ? "implanter1" : "implanter0";
  }
  override async attack(target: Mob, user: Mob) {
    const imp = this.implantInside();
    if (!(target instanceof Human) || !imp) return void user.toChat("<span class='warning'>The implanter is empty.</span>");
    if (target !== user) {
      target.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} is attempting to implant ${escapeHtml(target.name)}.</span>`);
      if (!(await user.doAfter(50, target))) return;
    }
    if (this.implantInside() !== imp) return;
    if (imp.implant(target, user)) {
      target.visibleMessage(`<span class='notice'>${escapeHtml(target.name)} has been implanted by ${escapeHtml(user.name)}.</span>`);
      this.updateIcon();
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof ImplantCase) {
      const here = this.implantInside();
      const there = item.implantInside();
      if (!here && there) there.forceMove(this);
      else if (here && !there) here.forceMove(item);
      this.updateIcon();
      item.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
}
export class ImplantCase extends Implanter {
  override type = "/obj/item/implantcase";
  override updateIconState() {
    this.iconState = this.implantInside() ? "implantcase-b" : "implantcase-0";
  }
  /** Cases don't implant people, they just hold the chip */
  override async attack(target: Mob, user: Mob) {
    void target;
    user.toChat("<span class='warning'>You need an implanter for that.</span>");
    return undefined;
  }
  override attackBy(item: Item, user: Mob) {
    // Fill a chem implant through the case
    const imp = this.implantInside();
    if (imp instanceof ChemImplant && item.isType("/obj/item/reagent_containers/syringe")) return imp.attackBy(item, user);
    return super.attackBy(item, user);
  }
}

world.events.on("outfitImplants", (h: Human, paths: string[]) => {
  for (const p of paths) world.spawn<Implant>(p, null).implant(h, null, true);
});
export function implantsOf(h: Human) {
  return h.contents.filter((c): c is Implant => c instanceof Implant);
}

registerType("/obj/item/implant", Implant);
registerType("/obj/item/implant/mindshield", MindshieldImplant);
registerType("/obj/item/implant/tracking", TrackingImplant);
registerType("/obj/item/implant/chem", ChemImplant);
registerType("/obj/item/implant/explosive", ExplosiveImplant);
registerType("/obj/item/implant/freedom", FreedomImplant);
registerType("/obj/item/implant/adrenalin", AdrenalImplant);
registerType("/obj/item/implant/emp", EmpImplant);
registerType("/obj/item/implant/uplink", UplinkImplant);
registerType("/obj/item/implant/radio", RadioImplant);
registerType("/obj/item/implant/storage", StorageImplant);
registerType("/obj/item/implant/stealth", StealthImplant);
registerType("/obj/item/implant/weapons_auth", WeaponsAuthImplant);
registerType("/obj/item/implant/sad_trombone", SadTromboneImplant);
registerType("/obj/item/implant/exile", ExileImplant);
registerType("/obj/item/implant/health", HealthImplant);
registerType("/obj/item/implanter", Implanter);
registerType("/obj/item/implantcase", ImplantCase);
