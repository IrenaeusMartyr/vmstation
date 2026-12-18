// Hilbert's Hotel, from modules/ruins/spaceruin_code/hilbertshotel.dm. A bluespace sphere with an infinite number
// of rooms: use it (or use it on someone) and pick a room number. Rooms are built on a level of their own the first
// time they're visited, kept as they were while anyone is inside, and packed away when the last guest leaves, to be
// unpacked just as they were on the next visit. The hotel doors lead back to the sphere, and the bluespace
// "windows" throw you out. The research facility ruin has Doctor Hilbert's notes, and his room.
import { Fullscreen } from "../../engine/fullscreen";
import { world } from "../../engine/world";
import type { Level } from "../../engine/world";
import { escapeHtml as e, type Atom } from "../../engine/atom";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { registerType } from "../../engine/registry";
import { IndestructibleClosedTurf, Space } from "../turfs/turfs";
import { Living } from "../mobs/living";
import { Observer } from "../mobs/observer";
import { GasAnalyzer } from "../atmos/machines";
import { Paper, paperFromHtml } from "../items/paperwork";
import { doSparks } from "../effects/effects";
import { findSafeTurf } from "../effects/teleport";
import { messageAdmins } from "../announce";
import { registerUI } from "../ui";
import { log, LogCategory } from "../../log";
import { prob, rand } from "../util";

/** SHORT_REAL_LIMIT */
const SHORT_REAL_LIMIT = 16777216;
/** abstracthotelstorage/Exited(): out of storage, and free to move again */
function unpack(a: Movable, to: Turf) {
  if (a instanceof Living) a.notransform = false;
  a.forceMove(to);
}
const ROOM_W = 16;
const ROOM_H = 15;
const LANDING_X = 2;
const LANDING_Y = 8;
/** the room number Doctor Hilbert hid in (set by his research logs) */
export let mysteryRoomNumber = 1337;

// ---- where the rooms are built (SSmapping block reservations) ----
const SLOT_W = ROOM_W + 2;
const SLOT_H = ROOM_H + 2;
const SLOTS_X = 8;
const SLOTS_Y = 8;
let hotelLevel: Level | null = null;
const freeSlots: number[] = [];
let nextSlot = 0;
function reserve(): { x0: number; y0: number; z: number; slot: number } | null {
  if (!hotelLevel) hotelLevel = world.addLevel("Hilbert's Hotel", "reserved", SLOT_W * SLOTS_X, SLOT_H * SLOTS_Y);
  const slot = freeSlots.length ? freeSlots.pop()! : nextSlot < SLOTS_X * SLOTS_Y ? nextSlot++ : -1;
  if (slot < 0) return null;
  return { x0: (slot % SLOTS_X) * SLOT_W + 2, y0: Math.floor(slot / SLOTS_X) * SLOT_H + 2, z: hotelLevel.z, slot };
}
function release(r: Room) {
  for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
    const t = world.turfAt(r.x0 + i, r.y0 + j, r.z);
    if (!t) continue;
    for (const c of [...t.contents]) (c as Movable).qdel();
    t.changeTurf("/turf/open/space");
  }
  freeSlots.push(r.slot);
}

interface Room {
  number: number;
  x0: number;
  y0: number;
  z: number;
  slot: number;
  sphere: HilbertsHotel;
}
/** which room a turf belongs to */
function roomAt(t: Turf | null): Room | null {
  if (!t || !hotelLevel || t.z !== hotelLevel.z) return null;
  for (const s of world.instancesOf(HilbertsHotel)) for (const r of s.openRooms.values()) if (t.x >= r.x0 && t.x < r.x0 + ROOM_W && t.y >= r.y0 && t.y < r.y0 + ROOM_H) return r;
  return null;
}
const landing = (r: Room) => world.turfAt(r.x0 + LANDING_X, r.y0 + LANDING_Y, r.z);

/** a random spot on a crosslinked space level */
function randomSpace(): Turf | null {
  const levels = world.levels.filter((l) => l && (l.trait === "station" || l.trait === "space"));
  const lvl = levels[rand(0, levels.length - 1)];
  if (!lvl) return null;
  return world.turfAt(rand(8, lvl.width - 8), rand(8, lvl.height - 8), lvl.z);
}

export class HilbertsHotel extends Item {
  override type = "/obj/item/hilbertshotel";
  openRooms = new Map<number, Room>();
  /** packed-away rooms: everything that was on each tile, by position in the room */
  packedRooms = new Map<number, Movable[][]>();
  ruinSpawned = false;
  override initialize() {
    super.initialize();
    if (this.getTurf()?.area.type === "/area/ruin/space/has_grav/hilbertresearchfacility") this.ruinSpawned = true;
  }
  override attack(target: Mob, user: Mob) {
    if (target.userkey) {
      user.toChat(`<span class='notice'>You invite ${e(target.name)} to the hotel.</span>`);
      this.promptAndCheckIn(target);
    } else user.toChat(`<span class='warning'>${e(target.name)} is not intelligent enough to understand how to use this device!</span>`);
  }
  override attackSelf(user: Mob) {
    this.promptAndCheckIn(user);
  }
  promptAndCheckIn(user: Mob) {
    user.client?.openWindow({ id: `textinput:hilbert${this.id}`, kind: "textinput", title: "Room Number", width: 300, height: 160, data: { ui: "hilbertshotel", action: "checkin", arg: "text", extra: { sphere: this.id }, prompt: "What number room will you be checking into?", maxLength: 10 } });
  }
  checkIn(user: Mob, n: number) {
    if (!n) return;
    if (n > SHORT_REAL_LIMIT) return user.toChat(`<span class='warning'>You have to check out the first ${SHORT_REAL_LIMIT} rooms before you can go to a higher numbered one!</span>`);
    if (n < 1 || n !== Math.round(n)) return user.toChat("<span class='warning'>That is not a valid room number!</span>");
    // used from your own hands: the sphere drops where you stood
    if (this.loc === user) {
      user.unequip(this, true);
      this.forceMove(user.getTurf());
    }
    if (this.tryActiveRoom(n, user)) return;
    if (this.tryStoredRoom(n, user)) return;
    this.sendToNewRoom(n, user);
  }
  private arrive(user: Mob, r: Room) {
    const from = user.getTurf();
    if (from) doSparks(3, false, from);
    const t = landing(r);
    if (t) user.forceMove(t);
  }
  tryActiveRoom(n: number, user: Mob) {
    const r = this.openRooms.get(n);
    if (!r) return false;
    this.arrive(user, r);
    return true;
  }
  tryStoredRoom(n: number, user: Mob) {
    const stored = this.packedRooms.get(n);
    if (!stored) return false;
    const res = reserve();
    if (!res) return false;
    world.placeTemplate("templates/hilbertshotelempty.json", res.x0, res.y0, res.z);
    let k = 0;
    for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
      const t = world.turfAt(res.x0 + i, res.y0 + j, res.z);
      for (const a of stored[k] ?? []) if (!a.destroyed && a.loc === null && t) unpack(a, t);
      k++;
    }
    this.packedRooms.delete(n);
    const room = { number: n, ...res, sphere: this };
    this.openRooms.set(n, room);
    this.linkTurfs(room);
    this.arrive(user, room);
    return true;
  }
  sendToNewRoom(n: number, user: Mob) {
    const res = reserve();
    if (!res) return user.toChat("<span class='warning'>The hotel is full. Even infinity has its limits here.</span>");
    const lore = this.ruinSpawned && n === mysteryRoomNumber;
    world.placeTemplate(lore ? "templates/hilbertshotellore.json" : "templates/hilbertshotel.json", res.x0, res.y0, res.z);
    const room = { number: n, ...res, sphere: this };
    this.openRooms.set(n, room);
    this.linkTurfs(room);
    this.arrive(user, room);
  }
  /** linkTurfs(): the doors know their room number */
  linkTurfs(r: Room) {
    for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
      const t = world.turfAt(r.x0 + i, r.y0 + j, r.z);
      if (t instanceof HotelDoor) t.desc = `The door to this hotel room. The placard reads 'Room ${r.number}'. Strange, this door doesnt even seem openable. The doorknob, however, seems to buzz with unusual energy...<br /><span class='info'>Alt-Click to look through the peephole.</span>`;
    }
  }
  /** storeRoom(): the last guest left, so the room is packed away */
  storeRoom(r: Room) {
    const storage: Movable[][] = [];
    for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
      const t = world.turfAt(r.x0 + i, r.y0 + j, r.z);
      const here: Movable[] = [];
      for (const a of [...(t?.contents ?? [])] as Movable[]) {
        // no storing ghosts
        if (a.isType("/mob") && !(a instanceof Living)) continue;
        here.push(a);
        a.forceMove(null);
        // abstracthotelstorage/Entered(): whoever is packed away is held just as they are
        if (a instanceof Living) a.notransform = true;
      }
      storage.push(here);
    }
    this.packedRooms.set(r.number, storage);
    this.openRooms.delete(r.number);
    release(r);
  }
  /** ejectRooms(): the sphere breaks, and everyone in it goes into space */
  ejectRooms() {
    for (const r of [...this.openRooms.values()]) {
      for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
        const t = world.turfAt(r.x0 + i, r.y0 + j, r.z);
        for (const a of [...(t?.contents ?? [])] as Movable[]) {
          if ((a as Mob).userkey) (a as Mob).toChat("<span class='warning'>As the sphere breaks apart, you're suddenly ejected into the depths of space!</span>");
          const to = randomSpace();
          if (to) a.forceMove(to);
        }
      }
      release(r);
    }
    this.openRooms.clear();
    for (const list of this.packedRooms.values()) for (const tile of list) for (const a of tile) {
      const to = randomSpace();
      if (to && !a.destroyed) unpack(a, to);
    }
    this.packedRooms.clear();
  }
  override destroy() {
    this.ejectRooms();
    super.destroy();
  }
}
registerUI("hilbertshotel", (p, _action, params) => {
  const s = world.get(Number(params.sphere));
  const u = p.mob;
  if (!(s instanceof HilbertsHotel) || !u) return;
  if (!u.holds(s) && !u.adjacent(s) && s.loc !== u) return;
  s.checkIn(u, Number(String(params.text ?? "").trim()));
});

/** The hotel door: leave the room, or look through the peephole at wherever the sphere is */
export class HotelDoor extends IndestructibleClosedTurf {
  override type = "/turf/closed/indestructible/hoteldoor";
  promptExit(user: Mob) {
    if (!(user instanceof Living) || !user.userkey) return;
    const room = roomAt(this);
    if (!room) return user.toChat("<span class='warning'>The door seems to be malfunctioning and refuses to operate!</span>");
    user.client?.openWindow({ id: `picker:hoteldoor${this.x}_${this.y}`, kind: "picker", title: "Exit", width: 380, height: 220, data: { ui: "hoteldoor", action: "exit", arg: "choice", extra: { x: this.x, y: this.y, z: this.z }, prompt: "Hilbert's Hotel would like to remind you that while we will do everything we can to protect the belongings you leave behind, we make no guarantees of their safety while you're gone, especially that of the health of any living creatures. With that in mind, are you ready to leave?", options: [{ id: "Leave", name: "Leave" }, { id: "Stay", name: "Stay" }] } });
  }
  leave(user: Mob) {
    const room = roomAt(this);
    // no teleporting around if they're dead or moved away during the prompt
    if (!room || !user.canMove() || Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 1) return;
    const to = room.sphere.getTurf();
    if (!to) return;
    user.forceMove(to);
    doSparks(3, false, to);
  }
  override attackHand(user: Mob) {
    this.promptExit(user);
    return true;
  }
  override attackSlime(user: Mob): boolean {
    this.promptExit(user);
    return false;
  }
  override attackGhost(user: Mob) {
    const room = roomAt(this);
    const to = room?.sphere.getTurf();
    if (user instanceof Observer && to) user.forceMove(to);
    return true;
  }
  override attackBy(_item: Item, user: Mob) {
    this.promptExit(user);
    return true;
  }
  /** the bluespace peephole */
  override altClick(user: Mob) {
    if (Math.max(Math.abs(user.x - this.x), Math.abs(user.y - this.y)) > 1) return false;
    const room = roomAt(this);
    if (!room) return true;
    user.toChat("<span class='notice'>You peak through the door's bluespace peephole...</span>");
    user.resetPerspective(room.sphere);
    user.client?.resetView();
    user.overlayFullscreen("remote_view", Fullscreen.Impaired, 1);
    user.addAction({ id: "peephole_cancel", name: "Cancel View", icon: "icons/mob/actions/actions_minor", state: "cancel_peephole", use: (m) => stopPeeping(m) });
    peepers.set(user, this);
    return true;
  }
}
const peepers = new Map<Mob, HotelDoor>();
function stopPeeping(m: Mob) {
  m.toChat("<span class='warning'>You move away from the peephole.</span>");
  m.resetPerspective(null);
  m.client?.resetView();
  m.clearFullscreen("remote_view", 0);
  m.removeAction("peephole_cancel");
  peepers.delete(m);
}
registerUI("hoteldoor", (p, _action, params) => {
  const t = world.turfAt(Number(params.x), Number(params.y), Number(params.z));
  if (t instanceof HotelDoor && p.mob && params.choice === "Leave") t.leave(p.mob);
});

/** The bluespace hyperzone outside the windows: anything that goes in comes out where the sphere is */
export class BluespaceTurf extends Space {
  override type = "/turf/open/space/bluespace";
  override initialize() {
    super.initialize();
    this.icon = "icons/turf/space";
    this.iconState = "bluespace";
  }
  override entered(thing: Movable, oldLoc: Atom | null) {
    if (world.loading) return;
    const room = roomAt(this);
    const to = room?.sphere.getTurf();
    if (!to) return super.entered(thing, oldLoc);
    thing.forceMove(to);
    doSparks(3, false, to);
  }
}

/** The custom rigged analyzer: also lists the sphere's occupied and vacated rooms */
export class HilbertsAnalyzer extends GasAnalyzer {
  override type = "/obj/item/analyzer/hilbertsanalyzer";
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    super.afterAttack?.(target, user, proximity);
    if (!(target instanceof HilbertsHotel)) return;
    if (!proximity) return user.toChat("<span class='warning'>It's to far away to scan!</span>");
    if (target.openRooms.size) {
      user.toChat("Currently Occupied Rooms:");
      for (const n of target.openRooms.keys()) user.toChat(String(n));
    } else user.toChat("No currenty occupied rooms.");
    if (target.packedRooms.size) {
      user.toChat("Vacated Rooms:");
      for (const n of target.packedRooms.keys()) user.toChat(String(n));
    } else user.toChat("No vacated rooms.");
  }
}

/** Doctor Hilbert's research logs: they say (in hex) which room he hid in */
export class HilbertLogs extends Paper {
  override type = "/obj/item/paper/crumpled/docslogs";
  override initialize() {
    super.initialize();
    mysteryRoomNumber = rand(1, SHORT_REAL_LIMIT);
    this.info = paperFromHtml(`<h4><center>Research Logs</center></h4>
I might just be onto something here!<br>
The strange space-warping properties of bluespace have been known about for awhile now, but I might be on the verge of discovering a new way of harnessing it.<br>
It's too soon to say for sure, but this might be the start of something quite important!<br>
I'll be sure to log any major future breakthroughs. This might be a lot more than I can manage on my own, perhaps I should hire that secretary after all...<br>
<h4>Breakthrough!</h4>
I can't believe it, but I did it! Just when I was certain it couldn't be done, I made the final necessary breakthrough.<br>
Exploiting the effects of space dilation caused by specific bluespace structures combined with a precise use of geometric calculus, I've discovered a way to correlate an infinite amount of space within a finite area!<br>
While the potential applications are endless, I utilized it in quite a nifty way so far by designing a system that recursively constructs subspace rooms and spatially links them to any of the infinite infinitesimally distinct points on the spheres surface.<br>
I call it: Hilbert's Hotel!<br>
<h4>Goodbye</h4>
I can't take this anymore. I know what happens next, and the fear of what is coming leaves me unable to continue working.<br>
Any fool in my field has heard the stories. It's not that I didn't believe them, it's just... I guess I underestimated the importance of my own research...<br>
Robert has reported a further increase in frequency of the strange, prying visitors who ask questions they have no business asking. I've requested him to keep everything on strict lockdown and have permanently dismissed all other assistants.<br>
I've also instructed him to use the encryption method we discussed for any important quantitative data. The poor lad... I don't think he truly understands what he's gotten himself into...<br>
It's clear what happens now. One day they'll show up uninvited, and claim my research as their own, leaving me as nothing more than a bullet ridden corpse floating in space.<br>
I can't stick around to the let that happen.<br>
I'm escaping into the very thing that brought all this trouble to my doorstep in the first place - my hotel.<br>
I'll be in <u>${mysteryRoomNumber.toString(16).toUpperCase()}</u> (That will make sense to anyone who should know)<br>
I'm sorry that I must go like this. Maybe one day things will be different and it will be safe to return... maybe...<br>
Goodbye<br>
<br>
<i>Doctor Hilbert</i>`);
  }
}

// area/hilbertshotel Entered(): the sphere carried into one of its own rooms shoots back out into space
world.events.on("mobMoved", (m: Mob) => checkSelfEntry(m));
function checkSelfEntry(a: Movable) {
  const room = roomAt(a.getTurf());
  if (!room) return;
  const inside: Atom[] = [];
  const walk = (x: Atom) => {
    for (const c of x.contents) {
      inside.push(c);
      walk(c);
    }
  };
  walk(a);
  if (a === room.sphere || inside.includes(room.sphere)) relocate(room.sphere);
}
function relocate(h: HilbertsHotel) {
  // because screw you
  if (prob(0.135685)) {
    h.qdel();
    return;
  }
  const target = findSafeTurf();
  if (!target) return;
  const t = h.getTurf();
  log(LogCategory.Game, `${h.name} entered itself. Moving it to ${target.x},${target.y},${target.z}.`);
  messageAdmins(`${h.name} entered itself. Moving it to ${target.x},${target.y},${target.z}.`);
  if (t) for (const m of world.mobsInView(t, 7)) if (roomAt(m.getTurf())) m.toChat(`<span class='danger'>${e(h.name)} almost implodes in upon itself, but quickly rebounds, shooting off into a random point in space!</span>`);
  h.forceMove(target);
}

// area/hilbertshotel Exited(): when the last person leaves, the room is packed away; and peepers who walk off stop
world.events.on("mobMoved", (m: Mob, old: Atom | null) => {
  const peeping = peepers.get(m);
  if (peeping && Math.max(Math.abs(m.x - peeping.x), Math.abs(m.y - peeping.y)) >= 2) stopPeeping(m);
  const from = roomAt((old as Turf | null)?.getTurf?.() ?? null);
  if (!from || roomAt(m.getTurf()) === from || !m.userkey) return;
  vacateIfEmpty(from);
});
export function vacateIfEmpty(r: Room) {
  for (let i = 0; i < ROOM_W; i++) for (let j = 0; j < ROOM_H; j++) {
    const t = world.turfAt(r.x0 + i, r.y0 + j, r.z);
    const anyone = (a: Atom): boolean => a.contents.some((c) => (c instanceof Living && !!c.userkey) || anyone(c));
    if (t && anyone(t)) return;
  }
  r.sphere.storeRoom(r);
}
registerType("/obj/item/hilbertshotel", HilbertsHotel);
registerType("/turf/closed/indestructible/hoteldoor", HotelDoor);
registerType("/turf/open/space/bluespace", BluespaceTurf);
registerType("/obj/item/analyzer/hilbertsanalyzer", HilbertsAnalyzer);
registerType("/obj/item/paper/crumpled/docslogs", HilbertLogs);
