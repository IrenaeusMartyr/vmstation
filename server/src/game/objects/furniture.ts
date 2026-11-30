// the rest of the furniture: cabinets and cases that hold stuff, the tank dispenser, wooden/mineral doors,
// plastic flaps, transit tubes, mirrors and dressers. ported (simplified) from objects/structures/*.dm
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { Turf } from "../../engine/turf";
import type { Mob } from "../../engine/mob";
import type { Movable } from "../../engine/movable";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { typeExists } from "../../engine/typetree";
import { Structure } from "./structures";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { accessories } from "../mobs/appearance_data";
import { registerUI } from "../ui";

/** a structure that holds a few items of certain kinds. click to pick one out, click with one to put it in */
abstract class Holder extends Structure {
  abstract accepts: string[];
  /** what it starts with */
  starts: string[] = [];
  capacity = 10;
  override initialize() {
    super.initialize();
    for (const p of this.starts) if (typeExists(p)) world.spawn(p, this);
    this.updateIcon();
  }
  items(): Item[] {
    return this.contents.filter((c): c is Item => c instanceof Item);
  }
  canOpen(user: Mob): boolean {
    void user;
    return true;
  }
  override attackBy(item: Item, user: Mob) {
    if (this.accepts.some((p) => item.isType(p)) && this.items().length < this.capacity && this.canOpen(user)) {
      if (!user.transferItemTo(item, this)) return true;
      user.toChat(`<span class='notice'>You put ${escapeHtml(item.name)} in ${escapeHtml(this.name)}.</span>`);
      this.updateIcon();
      return true;
    }
    return super.attackBy(item, user);
  }
  override attackHand(user: Mob) {
    if (!this.canOpen(user)) return true;
    const items = this.items();
    if (!items.length) return user.toChat(`<span class='notice'>${escapeHtml(this.name)} is empty.</span>`), true;
    if (items.length === 1) return this.take(items[0], user), true;
    user.client?.openWindow({ id: `picker:holder${this.id}`, kind: "picker", title: this.name, width: 300, height: 320, data: { ui: "holder", action: "take", arg: "item", extra: { h: this.id }, options: items.map((i) => ({ id: String(i.id), name: i.name })) } });
    return true;
  }
  take(item: Item, user: Mob) {
    item.forceMove(this.getTurf());
    user.putInHand(item, user.activeHand);
    this.updateIcon();
  }
}
registerUI("holder", (p, action, params) => {
  const h = world.get(Number(params.h));
  const it = world.get(Number(params.item));
  if (h instanceof Holder && it instanceof Item && it.loc === h && p.mob?.adjacent(h)) h.take(it, p.mob);
});

export class ExtinguisherCabinet extends Holder {
  override type = "/obj/structure/extinguisher_cabinet";
  accepts = ["/obj/item/extinguisher"];
  override starts = ["/obj/item/extinguisher"];
  override capacity = 1;
  override updateIconState() {
    this.iconState = this.items().length ? "extinguisher_full" : "extinguisher_empty";
  }
}

/** the fire axe lives behind glass. break it (or have the right access) to get the axe */
export class FireaxeCabinet extends Holder {
  override type = "/obj/structure/fireaxecabinet";
  accepts = ["/obj/item/twohanded/fireaxe"];
  override starts = ["/obj/item/twohanded/fireaxe"];
  override capacity = 1;
  glassBroken = false;
  override canOpen(user: Mob) {
    if (this.glassBroken || this.allowed(user)) return true;
    user.toChat("<span class='warning'>The glass is in the way. Smash it, or get someone with access.</span>");
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.glassBroken && item.force >= 10 && !item.isType("/obj/item/twohanded/fireaxe")) {
      this.glassBroken = true;
      this.playSound("sound/effects/glassbr3.ogg", 60, true);
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} smashes the glass of ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}

export class TankDispenser extends Holder {
  override type = "/obj/structure/tank_dispenser";
  accepts = ["/obj/item/tank/internals/oxygen", "/obj/item/tank/internals/plasma"];
  override capacity = 20;
  override initialize() {
    this.starts = [...Array(this.isType("/obj/structure/tank_dispenser/plasma") ? 0 : 10).fill("/obj/item/tank/internals/oxygen"), ...Array(this.isType("/obj/structure/tank_dispenser/oxygen") ? 0 : 10).fill("/obj/item/tank/internals/plasma")];
    super.initialize();
  }
}

export class FilingCabinet extends Holder {
  override type = "/obj/structure/filingcabinet";
  accepts = ["/obj/item/paper", "/obj/item/folder", "/obj/item/photo"];
  override capacity = 30;
}
export class Noticeboard extends Holder {
  override type = "/obj/structure/noticeboard";
  accepts = ["/obj/item/paper", "/obj/item/photo"];
  override capacity = 5;
}
export class GunCase extends Holder {
  override type = "/obj/structure/guncase";
  accepts = ["/obj/item/gun"];
  override capacity = 4;
}
export class DisplayCase extends Holder {
  override type = "/obj/structure/displaycase";
  accepts = ["/obj/item"];
  override capacity = 1;
  glassBroken = false;
  override canOpen(user: Mob) {
    if (this.glassBroken || this.allowed(user)) return true;
    user.toChat("<span class='warning'>It's locked behind glass.</span>");
    return false;
  }
  override attackBy(item: Item, user: Mob) {
    if (!this.glassBroken && item.force >= 10) {
      this.glassBroken = true;
      this.playSound("sound/effects/glassbr3.ogg", 60, true);
      user.visibleMessage(`<span class='warning'>${escapeHtml(user.name)} smashes ${escapeHtml(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }
}
export class JanitorialCart extends Holder {
  override type = "/obj/structure/janitorialcart";
  override anchored = false;
  accepts = ["/obj/item/mop", "/obj/item/reagent_containers/glass/bucket", "/obj/item/storage/bag/trash", "/obj/item/reagent_containers/spray", "/obj/item/lightreplacer", "/obj/item/caution"];
  override capacity = 8;
}

// ---- wooden / mineral doors ----
export class MineralDoor extends Structure {
  override type = "/obj/structure/mineral_door";
  override density = true;
  isOpen = false;
  nextToggle = 0;
  toggle(user: Mob | null) {
    if (Date.now() < this.nextToggle) return;
    this.nextToggle = Date.now() + 1000;
    this.isOpen = !this.isOpen;
    this.density = !this.isOpen;
    this.opacity = !this.isOpen && !this.isType("/obj/structure/mineral_door/transparent");
    const base = this.iconState.replace(/open$/, "");
    this.iconState = this.isOpen ? `${base}open` : base;
    this.playSound(this.isType("/obj/structure/mineral_door/wood") ? "sound/effects/doorcreaky.ogg" : "sound/effects/stonedoor_openclose.ogg", 40, true);
    void user;
  }
  override attackHand(user: Mob) {
    this.toggle(user);
    return true;
  }
  override bumpedBy(thing: Atom) {
    if (thing instanceof Living && !this.isOpen) this.toggle(thing);
  }
}

// ---- plastic flaps: crates go through, people don't (unless they crawl) ----
export class PlasticFlaps extends Structure {
  override type = "/obj/structure/plasticflaps";
  override density = false;
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover instanceof Living) return mover.lying || mover.isType("/mob/living/simple_animal/mouse") || mover.isType("/mob/living/simple_animal/bot");
    return super.canPass(mover, target, from);
  }
}

// ---- transit tubes: hop in at a station, pop out at the other end ----
export class TransitTubeStation extends Structure {
  override type = "/obj/structure/transit_tube/station";
  /** follow the tube segments to the next station */
  destination(): TransitTubeStation | null {
    const start = this.getTurf();
    if (!start) return null;
    const seen = new Set<Turf>([start]);
    let frontier: Turf[] = [start];
    for (let steps = 0; steps < 400 && frontier.length; steps++) {
      const next: Turf[] = [];
      for (const t of frontier) for (const d of [1, 2, 4, 8]) {
        const n = t.getStep(d);
        if (!n || seen.has(n)) continue;
        const tube = n.contents.find((c) => c.isType("/obj/structure/transit_tube"));
        if (!tube) continue;
        seen.add(n);
        if (tube instanceof TransitTubeStation && tube !== this) return tube;
        next.push(n);
      }
      frontier = next;
    }
    return null;
  }
  override attackHand(user: Mob) {
    return this.ride(user), true;
  }
  override bumpedBy(thing: Atom) {
    if (thing instanceof Living) this.ride(thing);
  }
  ride(who: Atom) {
    const dest = this.destination();
    if (!dest?.getTurf()) return;
    (who as Atom & { forceMove(a: Atom): void }).forceMove(dest.getTurf()!);
    dest.playSound("sound/machines/ding.ogg", 30, true);
  }
}

// ---- mirrors (barber time) and dressers (fresh underwear) ----
export class Mirror extends Structure {
  override type = "/obj/structure/mirror";
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return false;
    const options = [...["Bald", ...accessories("hair").map((a) => a.name)].map((n) => ({ id: `hair:${n}`, name: `Hair: ${n}` })), ...["Shaved", ...accessories("facial_hair").map((a) => a.name)].map((n) => ({ id: `face:${n}`, name: `Facial hair: ${n}` }))];
    user.client?.openWindow({ id: "picker:mirror", kind: "picker", title: "Mirror", width: 320, height: 420, data: { ui: "mirror", action: "style", arg: "s", extra: { m: this.id }, options } });
    return true;
  }
}
export class Dresser extends Structure {
  override type = "/obj/structure/dresser";
  override attackHand(user: Mob) {
    if (!(user instanceof Human)) return false;
    const options = [...["Nude", ...accessories("underwear").map((a) => a.name)].map((n) => ({ id: `underwear:${n}`, name: `Underwear: ${n}` })), ...["Nude", ...accessories("undershirt").map((a) => a.name)].map((n) => ({ id: `undershirt:${n}`, name: `Undershirt: ${n}` })), ...["Nude", ...accessories("socks").map((a) => a.name)].map((n) => ({ id: `socks:${n}`, name: `Socks: ${n}` }))];
    user.client?.openWindow({ id: "picker:dresser", kind: "picker", title: "Dresser", width: 320, height: 420, data: { ui: "mirror", action: "style", arg: "s", extra: { m: this.id }, options } });
    return true;
  }
}
registerUI("mirror", (p, action, params) => {
  const m = world.get(Number(params.m));
  const u = p.mob;
  if (!(u instanceof Human) || !m || !u.adjacent(m)) return;
  const [kind, value] = [String(params.s).split(":")[0], String(params.s).slice(String(params.s).indexOf(":") + 1)];
  if (kind === "hair") u.hairStyle = value;
  if (kind === "face") u.facialHairStyle = value;
  if (kind === "underwear") u.underwear = value;
  if (kind === "undershirt") u.undershirt = value;
  if (kind === "socks") u.socks = value;
  u.updateIcon();
});

registerType("/obj/structure/extinguisher_cabinet", ExtinguisherCabinet);
registerType("/obj/structure/fireaxecabinet", FireaxeCabinet);
registerType("/obj/structure/tank_dispenser", TankDispenser);
registerType("/obj/structure/filingcabinet", FilingCabinet);
registerType("/obj/structure/noticeboard", Noticeboard);
registerType("/obj/structure/guncase", GunCase);
registerType("/obj/structure/displaycase", DisplayCase);
registerType("/obj/structure/janitorialcart", JanitorialCart);
registerType("/obj/structure/mineral_door", MineralDoor);
registerType("/obj/structure/plasticflaps", PlasticFlaps);
registerType("/obj/structure/transit_tube/station", TransitTubeStation);
registerType("/obj/structure/mirror", Mirror);
registerType("/obj/structure/dresser", Dresser);
