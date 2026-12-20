// Riding people and cyborgs: datum/component/riding/human and riding/cyborg (datums/components/riding.dm), with the
// offhand items that hold on. The component lives while someone is up there; vehicles have their own, with their code.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Item, ABSTRACT, DROPDEL } from "../../engine/item";
import { NOBLUDGEON, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { getEdgeTargetTurf } from "../util";
import { Living } from "./living";

const OBJ_LAYER = 3;
const MOB_LAYER = 4;
const ABOVE_MOB_LAYER = 4.1;
const NORTH = 1, SOUTH = 2;
const DIR_NAMES: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west" };

/** The offhand that holds on: an arm round whoever is carried, or a rider's arms round the carrier. Let go and the ride ends */
export class RidingOffhand extends Item {
  override type = "/obj/item/riding_offhand";
  override itemFlags = ABSTRACT | DROPDEL | NOBLUDGEON;
  rider: Living | null = null;
  /** parent: who is ridden */
  carrier: Living | null = null;
  /** Set once it's the hand letting go, rather than the ride ending */
  selfdeleting = false;
  override dropped(user: Mob) {
    this.selfdeleting = true;
    super.dropped(user);
  }
  override equipped(user: Mob, slot: string) {
    if (this.loc !== this.rider && this.loc !== this.carrier) {
      this.selfdeleting = true;
      this.qdel();
      return;
    }
    super.equipped(user, slot);
  }
  override destroy() {
    const { carrier, rider } = this;
    if (this.selfdeleting && carrier && rider && carrier.buckledMobs.includes(rider)) carrier.unbuckleMob(rider);
    super.destroy();
  }
}

/** /datum/component/riding, as someone living has it */
export abstract class LivingRide {
  constructor(protected readonly carrier: Living) {}

  /** vehicle_mob_buckle() */
  onBuckle(_M: Mob) {
    this.handleOffsets();
  }
  /** vehicle_mob_unbuckle() */
  onUnbuckle(M: Mob) {
    M.pixelX = 0;
    M.pixelY = 0;
    M.client?.resetView();
    this.unequipInhands(M);
    if (!this.carrier.buckledMobs.length) this.handleLayer();
  }
  /** vehicle_moved() */
  onMoved() {
    for (const M of [...this.carrier.buckledMobs]) this.rideCheck(M as Living);
    this.handleOffsets();
    this.handleLayer();
  }

  protected abstract rideCheck(M: Living): void;
  protected abstract offsets(): [number, number];
  /** force_dismount() */
  abstract forceDismount(M: Living): void;
  abstract handleLayer(): void;

  /** handle_vehicle_offsets(): the riders face our way, and sit where that puts them */
  protected handleOffsets() {
    const [x, y] = this.offsets();
    for (const M of this.carrier.buckledMobs) {
      M.dir = this.carrier.dir;
      M.pixelX = x;
      M.pixelY = y;
    }
  }

  /** equip_buckle_inhands(): as many offhands as it takes, or none */
  equipInhands(user: Living, amount: number, rider: Living): boolean {
    for (let equipped = 0; equipped < amount; equipped++) {
      const inhand = world.spawn<RidingOffhand>("/obj/item/riding_offhand", user);
      inhand.rider = rider;
      inhand.carrier = this.carrier;
      if (user.putInHands(inhand, false)) continue;
      inhand.qdel();
      this.unequipInhands(user);
      return false;
    }
    return true;
  }
  /** unequip_buckle_inhands() */
  unequipInhands(user: Mob) {
    for (const O of user.held.filter((x): x is RidingOffhand => x instanceof RidingOffhand && x.carrier === this.carrier && !x.selfdeleting)) {
      user.unequip(O, true);
      O.qdel();
    }
  }
}

/** /datum/component/riding/human */
export class HumanRide extends LivingRide {
  /** ride_check_rider_restrained: piggybackers need their arms */
  riderHolds = false;

  protected rideCheck(M: Living) {
    if (!this.riderHolds || !M.restrained(true)) return;
    const m = escapeHtml(M.name), it = escapeHtml(this.carrier.name);
    M.visibleMessage(`<span class='warning'>${m} falls off of ${it}!</span>`, `<span class='warning'>You fall off of ${it}!</span>`);
    this.carrier.unbuckleMob(M);
  }
  protected offsets(): [number, number] {
    if (this.carrier.buckleLying) return [0, 6];
    return ({ 4: [-6, 4], 8: [6, 4] } as Record<number, [number, number]>)[this.carrier.dir] ?? [0, 6];
  }
  handleLayer() {
    const C = this.carrier;
    if (!C.buckledMobs.length) {
      if (!C.lying) C.layer = MOB_LAYER;
      return;
    }
    for (const M of C.buckledMobs) M.layer = MOB_LAYER;
    if (C.buckleLying) C.layer = C.dir === NORTH ? OBJ_LAYER : ABOVE_MOB_LAYER;
    else C.layer = C.dir === SOUTH ? ABOVE_MOB_LAYER : OBJ_LAYER;
  }
  forceDismount(M: Living) {
    this.carrier.unbuckleMob(M);
    M.paralyze(6000);
    const it = escapeHtml(this.carrier.name), them = Living.pronounThem(this.carrier);
    M.visibleMessage(`<span class='warning'>${it} pushes ${escapeHtml(M.name)} off of ${them}!</span>`, `<span class='warning'>${it} pushes you off of ${them}!</span>`);
  }
}

/** The module's say in how a cyborg is ridden */
export interface RiddenModule {
  rideAllowIncapacitated: boolean;
  rideOffsetX: Record<string, number>;
  rideOffsetY: Record<string, number>;
}

/** /datum/component/riding/cyborg */
export class CyborgRide extends LivingRide {
  constructor(carrier: Living, private readonly module: () => RiddenModule) {
    super(carrier);
  }
  protected rideCheck(M: Living) {
    const it = escapeHtml(this.carrier.name);
    if (M.incapacitated() && !this.module().rideAllowIncapacitated) {
      M.toChat(`<span class='userdanger'>You fall off of ${it}!</span>`);
      this.carrier.unbuckleMob(M);
    } else if (M.isType("/mob/living/carbon") && !M.getNumArms()) {
      this.carrier.unbuckleMob(M);
      M.toChat(`<span class='warning'>You can't grab onto ${it} with no hands!</span>`);
    }
  }
  protected offsets(): [number, number] {
    const d = DIR_NAMES[this.carrier.dir] ?? "south", { rideOffsetX, rideOffsetY } = this.module();
    return [rideOffsetX[d] ?? 0, rideOffsetY[d] ?? 0];
  }
  handleLayer() {
    const C = this.carrier;
    C.layer = !C.buckledMobs.length ? MOB_LAYER : C.dir === SOUTH ? ABOVE_MOB_LAYER : OBJ_LAYER;
  }
  forceDismount(M: Living) {
    const C = this.carrier;
    C.unbuckleMob(M);
    const target = getEdgeTargetTurf(C, C.dir);
    M.step(C.dir);
    const it = escapeHtml(C.name);
    M.visibleMessage(`<span class='warning'>${escapeHtml(M.name)} is thrown clear of ${it}!</span>`, `<span class='warning'>You're thrown clear of ${it}!</span>`);
    M.throwAt(target, 14, 5, C);
    M.paralyze(6000);
  }
}

registerType("/obj/item/riding_offhand", RidingOffhand);
