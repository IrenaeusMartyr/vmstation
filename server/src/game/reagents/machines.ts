// Chem machines: dispensers (chem, soda, booze), the chemmaster, and the big tanks (water, fuel).
import { logBomber } from "../../admin/secrets_logs";
import { BulletAct } from "../../engine/atom";
import type { Projectile } from "../combat/weapons";
import type { Overlay } from "@vmstation/shared";
import { Machinery, NOPOWER, BROKEN } from "../machinery/machinery";
import { Structure } from "../objects/structures";
import type { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { escapeHtml } from "../../engine/atom";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import type { UIHost } from "../ui";
import { openUI } from "../ui";
import { Reagents, REAGENTS, reagentName } from "./holder";
import { ReagentMethod } from "./reagent";
import { ReagentContainer, GlassContainer, Snack } from "./containers";
import { log, LogCategory } from "../../log";
import { clamp, prob, pTheir } from "../util";

const FUEL = "/datum/reagent/fuel";
import { explosion } from "../explosion";

export class ChemDispenser extends Machinery implements UIHost {
  override type = "/obj/machinery/chem_dispenser";
  /** A light blast leaves it be */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    if (severity < 3) super.exAct(severity, target);
  }
  dispensableReagents: string[] = [];
  emaggedReagents: string[] = [];
  beaker: ReagentContainer | null = null;
  amount = 30;
  energy = 100;
  maxEnergy = 100;
  powerefficiency = 0.1;
  uiKind = "chemdispenser";
  uiSize: [number, number] = [500, 560];

  override buildOverlays(): Overlay[] {
    const o: Overlay[] = [];
    if (this.beaker) o.push({ icon: this.icon, state: "disp_beaker", layer: 0.1 });
    return o;
  }

  override process() {
    super.process(2);
    // Recharge like the original recharge_amount
    if (!(this.stat & (NOPOWER | BROKEN))) this.energy = Math.min(this.maxEnergy, this.energy + 2);
    return undefined;
  }

  override attackBy(item: Item, user: Mob) {
    if (item instanceof ReagentContainer && !(item instanceof Snack)) {
      if (this.beaker) {
        user.toChat("<span class='warning'>A container is already loaded into the machine!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      user.toChat(`<span class='notice'>You add ${escapeHtml(item.name)} to ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      openUI(user, this);
      return true;
    }
    return super.attackBy(item, user);
  }

  uiData() {
    const list = [...this.dispensableReagents, ...(this.emagged ? this.emaggedReagents : [])];
    return {
      amount: this.amount,
      energy: Math.round(this.energy),
      maxEnergy: this.maxEnergy,
      reagents: list.filter((p) => REAGENTS.has(p)).map((p) => ({ id: p, name: reagentName(p) })),
      beaker: this.beaker ? { name: this.beaker.name, volume: this.beaker.reagents.total, max: this.beaker.reagents.maxVolume, contents: this.beaker.reagents.list.map((r) => ({ id: r.type, name: reagentName(r.type), volume: Math.round(r.volume * 10) / 10 })) } : null,
    };
  }

  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    switch (action) {
      case "amount":
        this.amount = clamp(Math.round(Number(params.amount) || 10), 1, 120);
        return true;
      case "dispense": {
        const id = String(params.reagent);
        if (!this.beaker || ![...this.dispensableReagents, ...(this.emagged ? this.emaggedReagents : [])].includes(id)) return false;
        if (this.stat & (NOPOWER | BROKEN)) return false;
        const want = Math.min(this.amount, this.beaker.reagents.free, this.energy / this.powerefficiency / 10);
        if (want <= 0) return false;
        const got = this.beaker.reagents.add(id, want);
        this.energy -= (got * this.powerefficiency) / 1;
        this.playSound("sound/machines/reagent_dispense.ogg", 25, true);
        return true;
      }
      case "remove": {
        if (!this.beaker) return false;
        const amount = Number(params.amount) || 0;
        this.beaker.reagents.removeAll(amount);
        return true;
      }
      case "eject": {
        if (!this.beaker) return false;
        const b = this.beaker;
        this.beaker = null;
        b.forceMove(this.getTurf());
        user.putInHands(b);
        this.updateIcon();
        return true;
      }
    }
    return false;
  }

  override emagAct(user: Mob | null) {
    if (this.emagged) return false;
    this.objFlags |= 1;
    user?.toChat(`<span class='warning'>You override ${escapeHtml(this.name)}'s safety protocols.</span>`);
    return true;
  }
}

/** ChemMaster 3000: pills, patches, bottles, and the buffer */
export class ChemMaster extends Machinery implements UIHost {
  override type = "/obj/machinery/chem_master";
  /** A light blast leaves it be */
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    if (severity < 3) super.exAct(severity, target);
  }
  /** blob_act() */
  override blobAct() {
    if (prob(50)) this.qdel();
    return undefined;
  }
  beaker: ReagentContainer | null = null;
  buffer = new Reagents(100, null);
  /** 1 = move buffer back to beaker, 0 = destroy */
  mode = 1;
  condi = false;
  uiKind = "chemmaster";
  uiSize: [number, number] = [480, 560];

  override updateIconState() {
    this.iconState = this.beaker ? "mixer1" : "mixer0";
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof ReagentContainer && !(item instanceof Snack)) {
      if (this.beaker) {
        user.toChat("<span class='warning'>A container is already loaded into the machine!</span>");
        return true;
      }
      if (!user.transferItemTo(item, this)) return true;
      this.beaker = item;
      this.updateIcon();
      openUI(user, this);
      return true;
    }
    return super.attackBy(item, user);
  }
  uiData() {
    const list = (r: Reagents) => r.list.map((e) => ({ id: e.type, name: reagentName(e.type), volume: Math.round(e.volume * 10) / 10 }));
    return {
      beaker: this.beaker ? { name: this.beaker.name, volume: this.beaker.reagents.total, contents: list(this.beaker.reagents) } : null,
      buffer: list(this.buffer),
      bufferTotal: this.buffer.total,
      mode: this.mode,
      condi: this.condi,
    };
  }
  uiAct(user: Mob, action: string, params: Record<string, unknown>) {
    const id = String(params.id ?? "");
    const amount = Math.max(0, Number(params.amount) || 0);
    const b = this.beaker;
    switch (action) {
      case "eject":
        if (!b) return false;
        this.beaker = null;
        b.forceMove(this.getTurf());
        user.putInHands(b);
        this.updateIcon();
        return true;
      case "toBuffer": {
        if (!b) return false;
        const vol = Math.min(amount || b.reagents.amount(id), b.reagents.amount(id), this.buffer.free);
        const data = b.reagents.get(id)?.data ?? null;
        b.reagents.remove(id, vol);
        this.buffer.add(id, vol, data, 300, true);
        return true;
      }
      case "fromBuffer": {
        const vol = Math.min(amount || this.buffer.amount(id), this.buffer.amount(id));
        this.buffer.remove(id, vol);
        if (this.mode === 1 && b) b.reagents.add(id, vol);
        return true;
      }
      case "mode":
        this.mode = this.mode ? 0 : 1;
        return true;
      case "create": {
        const kind = String(params.kind);
        const count = clamp(Math.round(Number(params.count) || 1), 1, 20);
        const per = Math.min(kind === "pill" ? 50 : kind === "patch" ? 40 : 30, this.buffer.total / count);
        if (per <= 0) return false;
        const name = String(params.name ?? "").replace(/[<>]/g, "").slice(0, 30) || this.buffer.list.map((e) => reagentName(e.type)).join("-").slice(0, 30);
        // The CondiMaster makes condiment packs and bottles instead of pills and bottles, and no patches
        if (this.condi) {
          if (kind === "patch") return false;
          const pack = kind === "pill";
          const c = world.spawn<ReagentContainer & { originalname: string }>(pack ? "/obj/item/reagent_containers/food/condiment/pack" : "/obj/item/reagent_containers/food/condiment", this.getTurf());
          c.originalname = name;
          this.buffer.transferTo(c.reagents, pack ? 10 : c.volume);
          c.name = `${name} ${pack ? "pack" : "bottle"}`;
          if (pack) c.desc = `A small condiment pack. The label says it contains ${name}.`;
          log(LogCategory.Game, `${user.ckey} made a condiment ${pack ? "pack" : "bottle"} (${name}) at the condimaster`);
          return true;
        }
        const path = kind === "pill" ? "/obj/item/reagent_containers/pill" : kind === "patch" ? "/obj/item/reagent_containers/pill/patch" : "/obj/item/reagent_containers/glass/bottle";
        for (let i = 0; i < count; i++) {
          const p = world.spawn<ReagentContainer>(path, this.getTurf());
          p.name = kind === "bottle" ? `${name} bottle` : `${name} ${kind} (${Math.round(per)}u)`;
          if (kind === "pill") p.iconState = `pill${(Math.floor(Math.random() * 20) + 1)}`;
          this.buffer.transferTo(p.reagents, per);
        }
        log(LogCategory.Game, `${user.ckey} made ${count} ${kind}s (${name}) at the chemmaster`);
        return true;
      }
      case "analyze": {
        const def = REAGENTS.get(id);
        if (def) user.toChat(`<span class='notice'><b>${escapeHtml(def.name)}</b>: ${escapeHtml(def.description)}${def.overdoseThreshold ? ` Overdose threshold: ${def.overdoseThreshold}u.` : ""}</span>`);
        return false;
      }
    }
    return false;
  }
}

/** Water tanks, fuel tanks, beer kegs, pepper spray refillers... */
export class ReagentDispenserTank extends Structure {
  override type = "/obj/structure/reagent_dispensers";
  /** blob_act(): fuel tanks explode and beer kegs burst */
  override blobAct() {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
    else if (this.isType("/obj/structure/reagent_dispensers/beerkeg")) {
      const t = this.getTurf();
      if (t) explosion(t, 0, 3, 5, 7, true);
      if (!this.destroyed) this.qdel();
    }
    return undefined;
  }
  tankVolume = 1000;
  reagentId = "/datum/reagent/water";
  reagents!: Reagents;
  override initialize() {
    super.initialize();
    this.reagents = new Reagents(this.tankVolume, this);
    this.reagents.add(this.reagentId, this.tankVolume);
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`It contains ${Math.round(this.reagents.total)} units.`);
    return l;
  }
  /** tesla_act(): a fuel tank extends the zap, then goes up */
  override teslaAct(power: number, teslaFlags: number, shockedTargets: Set<import("../../engine/atom").Atom>) {
    super.teslaAct(power, teslaFlags, shockedTargets);
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
  }
  override exAct(severity: number, target?: import("../../engine/atom").Atom) {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) {
      this.boom();
      return;
    }
    super.exAct(severity, target);
  }
  override fireAct() {
    if (this.isType("/obj/structure/reagent_dispensers/fueltank")) this.boom();
  }
  /** The fuel tank go boom. Classic */
  boom() {
    if (this.destroyed) return;
    const t = this.getTurf();
    log(LogCategory.Game, `fuel tank exploded at ${t?.x},${t?.y}`);
    this.qdel();
    if (t) explosion(t, 0, 1, 5, null, true, false, 5);
  }
  /** fueltank/attackby(): an unlit welder is refilled, a lit one sets the tank off */
  override attackBy(I: Item, user: Mob) {
    if (!this.isType("/obj/structure/reagent_dispensers/fueltank") || I.toolBehaviour !== "welder") return super.attackBy(I, user);
    if (!this.reagents.has(FUEL)) {
      user.toChat(`<span class='warning'>${escapeHtml(this.name)} is out of fuel!</span>`);
      return true;
    }
    const W = I as Item & { welding: boolean; maxFuel: number; reagents: Reagents };
    if (!W.welding) {
      if (W.reagents.has(FUEL, W.maxFuel)) {
        user.toChat(`<span class='warning'>Your ${escapeHtml(W.name)} is already full!</span>`);
        return true;
      }
      this.reagents.transferTo(W.reagents, W.maxFuel);
      user.visibleMessage(`<span class='notice'>${escapeHtml(user.name)} refills ${pTheir(user)} ${escapeHtml(W.name)}.</span>`, `<span class='notice'>You refill ${escapeHtml(W.name)}.</span>`);
      this.playSound("sound/effects/refill.ogg", 50, true);
      W.updateIcon();
    } else {
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} catastrophically fails at refilling ${pTheir(user)} ${escapeHtml(W.name)}!</span>`, "<span class='userdanger'>That was stupid of you.</span>");
      log(LogCategory.Game, `${user.ckey ?? user.name} detonated a fuel tank via welding tool`);
      this.boom();
    }
    return true;
  }
  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    const r = super.bulletAct(P, defZone);
    // wasn't deleted by the projectile's effects
    if (this.isType("/obj/structure/reagent_dispensers/fueltank") && !this.destroyed && !P.nodamage && (P.damageType === "fire" || P.damageType === "brute")) {
      logBomber(`${P.firer?.ckey ?? "?"} detonated a ${this.name} via projectile at (${this.x},${this.y},${this.z})`);
      this.boom();
    }
    return r;
  }
}

/** Prison tofu, from the issue list: it used to be flagged GROSS (instant disgust + vomiting).
 * Now its just bland and sad, which is what prison food should be */
export class PrisonTofu extends Snack {
  override type = "/obj/item/reagent_containers/food/snacks/tofu/prison";
  override initialize() {
    super.initialize();
    this.foodtype = 0;
    this.tastes = { "bland, slightly soggy tofu": 1 };
    this.desc = "A soggy block of prison tofu. Bland, but it won't make you sick.";
  }
}

registerType("/obj/machinery/chem_dispenser", ChemDispenser);
registerType("/obj/machinery/chem_master", ChemMaster);
registerType("/obj/structure/reagent_dispensers", ReagentDispenserTank);
registerType("/obj/item/reagent_containers/food/snacks/tofu/prison", PrisonTofu);
void GlassContainer;
