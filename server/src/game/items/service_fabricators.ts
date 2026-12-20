// The service and peacekeeper cyborgs' fabricators: game/objects/items/RSF.dm
import { escapeHtml, type Atom } from "../../engine/atom";
import type { ReagentContainer } from "../reagents/reagent_containers/reagent_container";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { world } from "../../engine/world";
import { EMAGGED } from "../../engine/obj";
import { Cyborg } from "../mobs/silicon";

const e = escapeHtml;

/** What the fabricators dispense onto: tables and floors */
const dispensesOnto = (A: Atom) => A.isType("/obj/structure/table") || A.isType("/turf/open/floor");

/** The RSF's modes in the order attack_self() goes through them: what each makes, and the cell charge it costs a cyborg */
const RSF_MODES = [
  { mode: "Drinking Glass", dispensing: "Drinking Glass", path: "/obj/item/reagent_containers/food/drinks/drinkingglass", charge: 20 },
  { mode: "Paper", dispensing: "Paper Sheet", path: "/obj/item/paper", charge: 10 },
  { mode: "Pen", dispensing: "Pen", path: "/obj/item/pen", charge: 50 },
  { mode: "Dice Pack", dispensing: "Dice Pack", path: "/obj/item/storage/pill_bottle/dice", charge: 200 },
  { mode: "Cigarette", dispensing: "Cigarette", path: "/obj/item/clothing/mask/cigarette", charge: 10 },
];

/** /obj/item/rsf: the Rapid-Service-Fabricator */
export class RapidServiceFabricator extends Item {
  override type = "/obj/item/rsf";
  matter = 0;
  /** 1 to 5, see RSF_MODES */
  mode = 1;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It currently holds ${this.matter}/30 fabrication-units.</span>`);
    return out;
  }
  override attackBy(W: Item, user: Mob, params?: Record<string, unknown>) {
    if (!W.isType("/obj/item/rcd_ammo")) return super.attackBy(W, user, params);
    if (this.matter + 10 > 30) {
      user.toChat("The RSF can't hold any more matter.");
      return true;
    }
    W.qdel();
    this.matter += 10;
    this.playSound("sound/machines/click.ogg", 10, true);
    user.toChat(`The RSF now holds ${this.matter}/30 fabrication-units.`);
    return true;
  }
  override attackSelf(user: Mob) {
    this.playSound("sound/effects/pop.ogg", 50);
    this.mode = (this.mode % RSF_MODES.length) + 1;
    user.toChat(`Changed dispensing mode to '${RSF_MODES[this.mode - 1].mode}'`);
  }
  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity || !dispensesOnto(A)) return;
    if (user instanceof Cyborg) {
      if (!user.cell || user.cell.charge < 200) return user.toChat(`<span class='warning'>You do not have enough power to use ${e(this.name)}.</span>`);
    } else if (this.matter < 1) return user.toChat(`<span class='warning'>The ${e(this.name)} doesn't have enough matter left.</span>`);
    const T = A.getTurf();
    this.playSound("sound/machines/click.ogg", 10, true);
    const making = RSF_MODES[this.mode - 1];
    user.toChat(`Dispensing ${making.dispensing}...`);
    world.spawn(making.path, T);
    this.useMatter(making.charge, user);
  }
  /** use_matter() */
  useMatter(charge: number, user: Mob) {
    if (user instanceof Cyborg) {
      if (user.cell) user.cell.charge -= charge;
      return;
    }
    this.matter--;
    user.toChat(`The RSF now holds ${this.matter}/30 fabrication-units.`);
  }
}

/** /obj/item/cookiesynth: cookies for the crew, drugged ones when it's been emagged (its matter never comes back, as in the original) */
export class CookieSynthesizer extends Item {
  override type = "/obj/item/cookiesynth";
  matter = 10;
  toxin = false;
  /** world.time it can fabricate again */
  cooldown = 0;
  cooldowndelay = 1000;
  override examine(user: Mob) {
    const out = super.examine(user);
    out.push(`<span class='notice'>It currently holds ${this.matter}/10 cookie-units.</span>`);
    return out;
  }
  override attackBy() {
    return true;
  }
  override emagAct(user: Mob | null) {
    this.objFlags ^= EMAGGED;
    if (this.objFlags & EMAGGED) user?.toChat(`<span class='warning'>You short out ${e(this.name)}'s reagent safety checker!</span>`);
    else {
      user?.toChat(`<span class='warning'>You reset ${e(this.name)}'s reagent safety checker!</span>`);
      this.toxin = false;
    }
    return true;
  }
  override attackSelf(user: Mob) {
    const P = user instanceof Cyborg ? user : null;
    if ((this.objFlags & EMAGGED || P?.emagged) && !this.toxin) {
      this.toxin = true;
      user.toChat("Cookie Synthesizer Hacked");
    } else if (P) {
      this.toxin = false;
      user.toChat("Cookie Synthesizer Reset");
    }
  }
  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (this.cooldown > world.time || !proximity || !dispensesOnto(A)) return;
    if (this.matter < 1) return user.toChat(`<span class='warning'>${e(this.name)} doesn't have enough matter left. Wait for it to recharge!</span>`);
    if (user instanceof Cyborg && (!user.cell || user.cell.charge < 400)) return user.toChat(`<span class='warning'>You do not have enough power to use ${e(this.name)}.</span>`);
    this.playSound("sound/machines/click.ogg", 10, true);
    user.toChat("Fabricating Cookie..");
    const cookie = world.spawn<ReagentContainer>("/obj/item/reagent_containers/food/snacks/cookie", A.getTurf());
    if (this.toxin) cookie.reagents.add("/datum/reagent/toxin/chloralhydrate", 10);
    if (user instanceof Cyborg) user.cell!.charge -= 100;
    else this.matter--;
    this.cooldown = world.time + this.cooldowndelay;
  }
}

registerType("/obj/item/rsf", RapidServiceFabricator);
registerType("/obj/item/cookiesynth", CookieSynthesizer);
