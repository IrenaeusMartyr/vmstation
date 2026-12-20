// The Timestream Eradication Device, ported from game/objects/items/chrono_eraser.dm. The backpack unfolds a gun whose
// beam folds its target into an eradication field. For as long as whoever fired it stands still, upright and within
// sight, the field wears away at them until they never existed; let go and they come back.
import { maskedIcon, type Overlay } from "@vmstation/shared";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { escapeHtml, type Atom, type BulletAct } from "../../engine/atom";
import { Item } from "../../engine/item";
import { NODROP, Stat, type Mob } from "../../engine/mob";
import { Structure } from "../objects/structures";
import type { Turf } from "../../engine/turf";
import { initial } from "../../engine/typetree";
import { SSobj } from "../../controllers/subsystems";
import { PROCESS_KILL } from "../../controllers/master";
import { MOLES_N2STANDARD, MOLES_O2STANDARD, T20C, GasMixture } from "../atmos/gas";
import { EnergyGun, Projectile } from "../combat/weapons";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { ghostize } from "../mobs/observer";
import type { Mind } from "../mind";

const e = escapeHtml;
const CHRONO_BEAM_RANGE = 3;
const CHRONO_FRAME_COUNT = 22;
/** The captured mob shows through from under the field */
const UNDERLAY_LAYER = -1;

/** /obj/item/chrono_eraser */
export class ChronoEraser extends Item {
  override type = "/obj/item/chrono_eraser";
  PA: ChronoGun | null = null;
  /** A collection of minds from the dead */
  readonly erasedMinds: Mind[] = [];

  passMind(M: Mind) {
    this.erasedMinds.push(M);
  }
  override dropped(user: Mob) {
    super.dropped(user);
    this.PA?.qdel();
  }
  override destroy() {
    this.PA?.qdel();
    super.destroy();
  }
  uiActionClick(user: Mob) {
    if (!(user instanceof Human) || user.slots.back !== this) return;
    if (this.PA) {
      this.PA.qdel();
      return;
    }
    this.PA = world.spawn<ChronoGun>("/obj/item/gun/energy/chrono_gun", this);
    user.putInHands(this.PA);
  }
}

/** /obj/item/gun/energy/chrono_gun */
export class ChronoGun extends EnergyGun {
  override type = "/obj/item/gun/energy/chrono_gun";
  TED: ChronoEraser | null = null;
  field: ChronoField | null = null;
  private startpos: Turf | null = null;

  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
    if (this.loc instanceof ChronoEraser) this.TED = this.loc;
    else {
      // An admin must have spawned it
      world.spawn("/obj/item/chrono_eraser", this.loc);
      this.qdel();
    }
  }
  override updateIcon() {}

  override processFire(target: Atom, user: Mob, message = true, params: Record<string, unknown> | null = null, zoneOverride: string | null = "", bonusSpread = 0) {
    if (this.field) this.fieldDisconnect(this.field);
    return super.processFire(target, user, message, params, zoneOverride, bonusSpread);
  }
  override destroy() {
    if (this.TED) {
      this.TED.PA = null;
      this.TED = null;
    }
    if (this.field) this.fieldDisconnect(this.field);
    super.destroy();
  }

  private tellHolder(F: ChronoField, html: (name: string) => string) {
    if (this.loc instanceof Living && F.captured) this.loc.toChat(html(e(F.captured.name)));
  }
  /** field_connect(): a field another gun already holds is cut loose instead */
  fieldConnect(F: ChronoField) {
    if (F.gun) {
      this.tellHolder(F, (name) => `<span class='alert'><b>FAIL: <i>${name}</i> already has an existing connection.</b></span>`);
      this.fieldDisconnect(F);
      return;
    }
    this.startpos = this.getTurf();
    this.field = F;
    F.gun = this;
    this.tellHolder(F, (name) => `<span class='notice'>Connection established with target: <b>${name}</b></span>`);
  }
  fieldDisconnect(F: ChronoField) {
    if (this.field === F) {
      if (F.gun === this) F.gun = null;
      this.tellHolder(F, (name) => `<span class='alert'>Disconnected from target: <b>${name}</b></span>`);
    }
    this.field = null;
    this.startpos = null;
  }
  /** field_check(): whoever holds us has to keep still, standing and conscious, with the field in view */
  fieldCheck(F: ChronoField): boolean {
    if (this.field === F) {
      const here = this.getTurf();
      const user = this.loc;
      if (here && here === this.startpos && world.inView(here, F, CHRONO_BEAM_RANGE) && user instanceof Living && !user.lying && user.stat === Stat.Conscious) return true;
    }
    this.fieldDisconnect(F);
    return false;
  }
  passMind(M: Mind) {
    this.TED?.passMind(M);
  }
}

/** /obj/item/projectile/energy/chrono_beam */
export class ChronoBeam extends Projectile {
  override type = "/obj/item/projectile/energy/chrono_beam";

  override onHit(target: Atom): BulletAct | false {
    if (this.firedFrom instanceof ChronoGun && target instanceof Living && target.loc) {
      const F = world.spawn<ChronoField>("/obj/structure/chrono_field", target.loc);
      F.capture(target);
      this.firedFrom.fieldConnect(F);
    }
    return false;
  }
}

/** /obj/structure/chrono_field */
export class ChronoField extends Structure {
  override type = "/obj/structure/chrono_field";
  captured: Living | null = null;
  gun: ChronoGun | null = null;
  tickstokill = 15;
  /** mob_underlay: the captured as they looked, before any of it is erased */
  private snapshot: Overlay[] = [];
  /** RPpos: the frame of the erasing animation they're at */
  private erasingFrame = 0;

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }
  override destroy() {
    SSobj.processing.delete(this);
    if (this.gun?.fieldCheck(this)) this.gun.fieldDisconnect(this);
    super.destroy();
  }

  capture(target: Living) {
    this.captured = target;
    const look = target.appearance();
    this.snapshot = [...(look.overlays ?? [])];
    if (look.icon && look.state) this.snapshot.push({ icon: look.icon, state: look.state, layer: 0, color: look.color });
    this.snapshot.sort((a, b) => (a.layer ?? 0) - (b.layer ?? 0));
    this.snapshot = this.snapshot.map((o) => ({ ...o, dir: o.dir || look.dir }));
    target.forceMove(this);
    this.desc = `${initial<string>(this.type, "desc")}<br><span class='info'>It appears to contain ${e(target.name)}.</span>`;
    this.updateErasing();
  }

  /** update_icon(): the further gone they are, the less of them is left under the field */
  private updateErasing() {
    const gone = 1 - this.tickstokill / initial<number>(this.type, "tickstokill")!;
    const frame = Math.min(Math.max(Math.ceil(gone * CHRONO_FRAME_COUNT), 1), CHRONO_FRAME_COUNT);
    if (frame === this.erasingFrame) return;
    this.erasingFrame = frame;
    this.updateIcon();
  }
  override buildOverlays(): Overlay[] {
    const under = this.snapshot.map((o, i) => ({
      ...o,
      icon: maskedIcon(o.icon, o.state, "icons/obj/chronos", "erasing", this.erasingFrame - 1),
      layer: UNDERLAY_LAYER - (this.snapshot.length - i) / 100,
    }));
    return [...under, ...super.buildOverlays()];
  }

  process(): void | typeof PROCESS_KILL {
    const target = this.captured;
    if (!target || target.destroyed) {
      this.qdel();
      return PROCESS_KILL;
    }
    if (this.tickstokill > initial<number>(this.type, "tickstokill")!) {
      const out = this.dropLocation();
      for (const AM of [...this.contents]) AM.forceMove(out);
      this.qdel();
      return PROCESS_KILL;
    }
    if (this.tickstokill <= 0) {
      this.erase(target);
      return PROCESS_KILL;
    }
    target.unconscious(8000);
    if (target.loc !== this) target.forceMove(this);
    this.updateErasing();
    if (this.gun?.fieldCheck(this)) this.tickstokill--;
    else {
      this.gun = null;
      this.tickstokill++;
    }
  }

  private erase(target: Living) {
    target.toChat("<span class='boldnotice'>As the last essence of your being is erased from time, you are taken back to your most enjoyable memory. You feel happy...</span>");
    const { mind } = target;
    const ghost = ghostize(target, true);
    if (mind) {
      if (ghost) ghost.mind = null;
      this.gun?.passMind(mind);
    }
    target.qdel();
    this.qdel();
  }

  override bulletAct(P: Projectile, defZone: string | null = null): BulletAct | false {
    if (!(P instanceof ChronoBeam)) return super.bulletAct(P, defZone);
    if (P.firedFrom instanceof ChronoGun) P.firedFrom.fieldConnect(this);
    return false;
  }

  /** return_air(): always nominal air and temperature */
  returnAir(): GasMixture {
    const air = new GasMixture();
    air.gases = { o2: MOLES_O2STANDARD, n2: MOLES_N2STANDARD };
    air.temperature = T20C;
    return air;
  }
  override singularityAct(): number {
    return 0;
  }
  override singularityPull() {}
  override exAct() {}
  override blobAct() {}
}

registerType("/obj/item/chrono_eraser", ChronoEraser);
registerType("/obj/item/gun/energy/chrono_gun", ChronoGun);
registerType("/obj/item/projectile/energy/chrono_beam", ChronoBeam);
registerType("/obj/structure/chrono_field", ChronoField);
