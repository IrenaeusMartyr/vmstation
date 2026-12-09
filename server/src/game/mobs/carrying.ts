// People carrying people: the piggyback ride (drag yourself onto someone who has you in an aggressive grab), the
// fireman carry (drag someone lying down onto yourself while aggressively grabbing them), and riding cyborgs (drag
// yourself onto one). From carbon/human/human.dm, silicon/robot/robot.dm and datums/components/riding.dm
// (riding/human and riding/cyborg, with the offhand items that hold on).
import { world } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { resolvedVars } from "../../engine/typetree";
import { Living, GRAB_AGGRESSIVE } from "./living";
import { Human } from "./human";
import { Cyborg } from "./silicon";

/** HUMAN_CARRY_SLOWDOWN */
const HUMAN_CARRY_SLOWDOWN = 0.35;
const OBJ_LAYER = 3;
const MOB_LAYER = 4;
const ABOVE_MOB_LAYER = 4.1;
const DIRS: Record<number, string> = { 1: "north", 2: "south", 4: "east", 8: "west" };

interface Ride {
  /** lying across the shoulders (fireman carry) or sitting up (piggyback) */
  lying: boolean;
  /** riding/human ride_check_rider_restrained: piggyback riders need their hands */
  riderMustHold: boolean;
}
const rides = new WeakMap<Living, Ride>();

/** The offhand that holds on (a carrier's arm round you, or your arms round them). Let go and the ride ends */
export class RidingOffhand extends Item {
  override type = "/obj/item/riding_offhand";
  rider: Living | null = null;
  parentMob: Living | null = null;
  selfdeleting = false;
  override dropped(user: Mob) {
    super.dropped(user);
    this.selfdeleting = true;
    if (this.parentMob && this.rider && this.parentMob.buckledMobs.includes(this.rider)) unbuckleRider(this.parentMob, this.rider);
    this.qdel();
  }
}

/** equip_buckle_inhands() */
function equipOffhands(holder: Mob, amount: number, carrier: Living, rider: Living) {
  const made: RidingOffhand[] = [];
  for (let i = 0; i < amount; i++) {
    const o = world.spawn<RidingOffhand>("/obj/item/riding_offhand", null);
    o.rider = rider;
    o.parentMob = carrier;
    if (holder.putInHands(o, false)) made.push(o);
    else {
      o.qdel();
      break;
    }
  }
  if (made.length >= amount) return true;
  for (const o of made) {
    o.selfdeleting = true;
    holder.unequip(o, true);
    o.qdel();
  }
  return false;
}
function removeOffhands(m: Mob, carrier: Living) {
  for (const o of [...m.held]) if (o instanceof RidingOffhand && o.parentMob === carrier && !o.selfdeleting) {
    o.selfdeleting = true;
    m.unequip(o, true);
    o.qdel();
  }
}

function moduleVars(c: Cyborg) {
  return resolvedVars((c as Cyborg & { modulePath?: string }).modulePath ?? "/obj/item/robot_module");
}

/** handle_vehicle_offsets() and the layers for whoever's being carried */
function updateRide(carrier: Living) {
  const d = DIRS[carrier.dir] ?? "south";
  for (const m of carrier.buckledMobs) {
    const r = m as Living;
    r.dir = carrier.dir;
    r.layer = MOB_LAYER;
    if (carrier instanceof Cyborg) {
      const v = moduleVars(carrier);
      r.pixelX = Number((v.rideOffsetX as Record<string, number> | undefined)?.[d] ?? 0);
      r.pixelY = Number((v.rideOffsetY as Record<string, number> | undefined)?.[d] ?? 4);
    } else {
      const lying = rides.get(r)?.lying;
      const o: Record<string, [number, number]> = lying ? { north: [0, 6], south: [0, 6], east: [0, 6], west: [0, 6] } : { north: [0, 6], south: [0, 6], east: [-6, 4], west: [6, 4] };
      [r.pixelX, r.pixelY] = o[d];
    }
  }
  if (!carrier.buckledMobs.length) carrier.layer = MOB_LAYER;
  else if (carrier instanceof Cyborg) carrier.layer = carrier.dir === 2 ? ABOVE_MOB_LAYER : OBJ_LAYER;
  else if (!rides.get(carrier.buckledMobs[0] as Living)?.lying) carrier.layer = carrier.dir === 2 ? ABOVE_MOB_LAYER : OBJ_LAYER;
  else carrier.layer = carrier.dir === 1 ? OBJ_LAYER : ABOVE_MOB_LAYER;
}

function buckleRider(carrier: Living, rider: Living, ride: Ride) {
  carrier.stopPulling();
  rider.stopPulling();
  rider.forceMove(carrier.getTurf());
  rider.buckledTo = carrier;
  carrier.buckledMobs.push(rider);
  rides.set(rider, ride);
  if (ride.lying) rider.setResting(true, true);
  updateRide(carrier);
  rider.updateHud();
}

/** unbuckle_mob() for a mob carrying someone */
export function unbuckleRider(carrier: Living, rider: Living) {
  if (!carrier.buckledMobs.includes(rider)) return;
  carrier.buckledMobs = carrier.buckledMobs.filter((m) => m !== rider);
  rider.buckledTo = null;
  const ride = rides.get(rider);
  rides.delete(rider);
  // restore_position()
  rider.pixelX = 0;
  rider.pixelY = 0;
  rider.layer = MOB_LAYER;
  removeOffhands(rider, carrier);
  removeOffhands(carrier, carrier);
  if (ride?.lying) rider.setResting(false, true);
  updateRide(carrier);
  rider.updateHud();
}

// ---- humans ----
const CAN_RIDE_HUMAN = ["/mob/living/carbon/human", "/mob/living/simple_animal/slime", "/mob/living/simple_animal/parrot"];
export function canPiggyback(target: Mob) {
  return target instanceof Living && target.isType("/mob/living/carbon") && target.stat === Stat.Conscious;
}
export function canBeFiremanned(target: Mob) {
  return target instanceof Human && (target.resting || target.stat !== Stat.Conscious || target.incapacitated());
}
/** human buckle_mob(): force only, with the hands each side needs */
function humanCarry(carrier: Human, target: Living, lying: boolean, handsNeeded: number, targetHandsNeeded: number) {
  if (!CAN_RIDE_HUMAN.some((p) => target.isType(p))) {
    target.visibleMessage(`<span class='warning'>${e(target.name)} really can't seem to mount ${e(carrier.name)}...</span>`);
    return false;
  }
  if (carrier.buckledMobs.length || carrier.buckledTo) return false;
  if (handsNeeded && !equipOffhands(carrier, handsNeeded, carrier, target)) {
    carrier.visibleMessage(`<span class='warning'>${e(carrier.name)} can't get a grip on ${e(target.name)} because their hands are full!</span>`, `<span class='warning'>You can't get a grip on ${e(target.name)} because your hands are full!</span>`);
    return false;
  }
  if (targetHandsNeeded && !equipOffhands(target, targetHandsNeeded, carrier, target)) {
    removeOffhands(carrier, carrier);
    target.visibleMessage(`<span class='warning'>${e(target.name)} can't get a grip on ${e(carrier.name)} because their hands are full!</span>`, `<span class='warning'>You can't get a grip on ${e(carrier.name)} because your hands are full!</span>`);
    return false;
  }
  buckleRider(carrier, target, { lying, riderMustHold: targetHandsNeeded > 0 });
  return true;
}
/** A parrot on the shoulder: human/buckle_mob() forced, with no hands needed either side */
export function perchOnShoulder(carrier: Human, parrot: Living) {
  return humanCarry(carrier, parrot, false, 0, 0);
}
export async function firemanCarry(carrier: Human, target: Human) {
  if (!canBeFiremanned(target)) return carrier.toChat(`<span class='warning'>You can't fireman carry ${e(target.name)} while they're standing!</span>`);
  carrier.visibleMessage(`<span class='notice'>${e(carrier.name)} starts lifting ${e(target.name)} onto their back...</span>`, `<span class='notice'>You start lifting ${e(target.name)} onto your back...</span>`);
  if ((await carrier.doAfter(50, target)) && canBeFiremanned(target) && !carrier.incapacitated(false, true)) {
    humanCarry(carrier, target, true, 1, 0);
    return;
  }
  carrier.visibleMessage(`<span class='warning'>${e(carrier.name)} fails to fireman carry ${e(target.name)}!</span>`);
}
export async function piggyback(carrier: Human, target: Living) {
  if (!canPiggyback(target)) return target.toChat(`<span class='warning'>You can't piggyback ride ${e(carrier.name)} right now!</span>`);
  carrier.visibleMessage(`<span class='notice'>${e(target.name)} starts to climb onto ${e(carrier.name)}...</span>`);
  if (!(await target.doAfter(15, carrier))) return carrier.visibleMessage(`<span class='warning'>${e(target.name)} fails to climb onto ${e(carrier.name)}!</span>`);
  if (!canPiggyback(target)) return;
  if (target.incapacitated(false, true) || carrier.incapacitated(false, true)) return target.visibleMessage(`<span class='warning'>${e(target.name)} can't hang onto ${e(carrier.name)}!</span>`);
  humanCarry(carrier, target, false, 0, 2);
}

// ---- cyborgs ----
export function rideCyborg(borg: Cyborg, m: Living) {
  if (!m.isType("/mob/living/carbon/human")) {
    m.visibleMessage(`<span class='warning'>${e(m.name)} really can't seem to mount ${e(borg.name)}...</span>`);
    return false;
  }
  if (borg.buckledMobs.length || borg.stat || borg.incapacitated()) return false;
  if ((borg.moduleAllowRiding ?? moduleVars(borg).allowRiding) === false) {
    m.visibleMessage(`<span class='boldwarning'>Unfortunately, ${e(m.name)} just can't seem to hold onto ${e(borg.name)}!</span>`);
    return false;
  }
  if (!m.incapacitated() && !equipOffhands(m, 1, borg, m)) {
    const arms = m instanceof Human ? ["l_arm", "r_arm"].filter((l) => !m.missingLimbs.has(l)).length : 2;
    m.visibleMessage(arms <= 0 ? `<span class='boldwarning'>${e(m.name)} can't climb onto ${e(borg.name)} because they don't have any usable arms!</span>` : `<span class='boldwarning'>${e(m.name)} can't climb onto ${e(borg.name)} because their hands are full!</span>`);
    return false;
  }
  buckleRider(borg, m, { lying: false, riderMustHold: false });
  return true;
}

// MouseDrop_T(): dragging onto a carrier or a cyborg
world.events.on("mouseDropOnto", (from: Atom, to: Atom, user: Mob, out: { handled: boolean }) => {
  if (out.handled || !(from instanceof Living)) return;
  if (to instanceof Human && to.pulling === from && to.grabState >= GRAB_AGGRESSIVE && to.stat === Stat.Conscious) {
    if (user === from && canPiggyback(from)) {
      out.handled = true;
      void piggyback(to, from);
    } else if (user === to && from instanceof Human && canBeFiremanned(from)) {
      out.handled = true;
      void firemanCarry(to, from);
    }
    return;
  }
  if (to instanceof Cyborg && !to.buckledMobs.includes(from) && user === from && user.adjacent(to)) {
    out.handled = true;
    rideCyborg(to, from);
  }
});

// the rider resists: off they get
world.events.on("resist", (m: Living, out: { handled: boolean }) => {
  const carrier = m.buckledTo;
  if (!(carrier instanceof Living) || out.handled) return;
  out.handled = true;
  unbuckleRider(carrier, m);
  m.visibleMessage(`${e(m.name)} gets off ${e(carrier.name)}.`);
});

// ride_check() as the carrier moves: riders who can't hold on fall off
world.events.on("mobMoved", (carrier: Mob) => {
  if (!(carrier instanceof Living) || !carrier.buckledMobs.length) return;
  for (const m of [...carrier.buckledMobs]) {
    const r = m as Living;
    const ride = rides.get(r);
    let fall = false;
    if (carrier instanceof Cyborg) {
      if (r.incapacitated() && moduleVars(carrier).rideAllowIncapacitated === false) fall = true;
      if (r instanceof Human && !["l_arm", "r_arm"].some((l) => !r.missingLimbs.has(l))) {
        r.toChat(`<span class='warning'>You can't grab onto ${e(carrier.name)} with no hands!</span>`);
        fall = true;
      }
    } else if (ride?.riderMustHold && r.restrained()) fall = true;
    if (fall) {
      r.visibleMessage(`<span class='warning'>${e(r.name)} falls off of ${e(carrier.name)}!</span>`, `<span class='warning'>You fall off of ${e(carrier.name)}!</span>`);
      unbuckleRider(carrier, r);
    }
  }
  updateRide(carrier);
});

// carrying someone slows you down
world.events.on("humanMovementDelay", (h: Human, out: { delay: number }) => {
  if (h.buckledMobs.some((m) => m instanceof Living)) out.delay += HUMAN_CARRY_SLOWDOWN;
});

// on_host_unarmed_melee(): a disarm on your rider pushes them off
world.events.on("preAttackHand", (target: Atom, mob: Mob, out: { handled: boolean }) => {
  if (!(mob instanceof Human) || mob.intent !== "disarm" || !(target instanceof Living) || !mob.buckledMobs.includes(target)) return;
  out.handled = true;
  unbuckleRider(mob, target);
  target.paralyze(60);
  target.visibleMessage(`<span class='warning'>${e(mob.name)} pushes ${e(target.name)} off of them!</span>`, `<span class='warning'>${e(mob.name)} pushes you off of them!</span>`);
});

// whoever dies or is knocked out drops what they carry
world.events.on("mobDeath", (m: Mob) => {
  if (m instanceof Living) for (const r of [...m.buckledMobs]) if (r instanceof Living) unbuckleRider(m, r);
});

registerType("/obj/item/riding_offhand", RidingOffhand);
