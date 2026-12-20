// Clown operatives, from gamemodes/clown_ops: the bananium fission explosive, clown weapons and the mk-honk shoes.
// The clown ops mode itself is the nuclear mode with clown outfits (gamemodes/nuclear.ts). When the bananium bomb goes
// off on a level, everyone on it ends up in a clown suit, shoes and mask they can't take off, with the clown
// mutation and a lasting fear of clowns.
import { GrownItem } from "../botany/grown";
import { world } from "../../engine/world";
import { escapeHtml as e } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import type { ThrownThing } from "../../engine/movable";
import { Item, SuicideDamage } from "../../engine/item";
import { pick, pThem, pTheir, pTheyre } from "../util";
import { type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Carbon, Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { NukeOffStation, SyndicateNuke } from "./nukeops";
import { getDNA, hasDNA } from "../genetics/dna";
import { EnergySword } from "../items/transforming";
import { EnergyShield } from "../combat/shields";
import { ClownShoes } from "../items/shoes";
import { addSqueak } from "../components/squeak";
import { slip } from "../slippery";
import { makeSlippery, setSlipperyEnabled, GALOSHES_DONT_HELP } from "../components/slippery";
import { playCinematic } from "../cinematic";
import { gainTrauma, TRAUMA_RESILIENCE_LOBOTOMY } from "../medical/traumas";

// ---- the bananium fission explosive ----
export class BananiumBomb extends SyndicateNuke {
  override type = "/obj/machinery/nuclearbomb/syndicate/bananium";
  protected override iconBase = "bananiumbomb";

  /** The airhorn on the station, the miss nearby, and only a bikehorn when it's farther away */
  protected override getCinematicType(offStation: NukeOffStation): string {
    switch (offStation) {
      case NukeOffStation.OnStation:
        return "clownop";
      case NukeOffStation.NearMiss:
        return "nuke_miss";
      default:
        return "fake";
    }
  }

  /** really_actually_explode(): HONK. Everyone on the bomb's level is clowned instead of killed */
  protected override reallyActuallyExplode(offStation: NukeOffStation): void {
    void playCinematic(this.getCinematicType(offStation), "world");
    for (const H of [...world.instancesOf(Human)]) {
      if (H.getTurf()?.z !== this.z) continue;
      clownify(H);
    }
  }
}
/** Everyone on the level: clown suit, shoes and mask stuck on, the clown mutation and coulrophobia */
function clownify(h: Human) {
  h.stun(1000);
  for (const [slot, path] of [["w_uniform", "/obj/item/clothing/under/rank/civilian/clown"], ["shoes", "/obj/item/clothing/shoes/clown_shoes"], ["wear_mask", "/obj/item/clothing/mask/gas/clown_hat"]] as const) {
    const old = h.slots[slot];
    if (old && !h.dropItem(old)) continue;
    const c = world.spawn<Item>(path, null);
    // TRAIT_NODROP, CLOWN_NUKE_TRAIT
    c.itemFlags |= 2;
    h.equipToSlot(c, slot, true);
  }
  if (hasDNA(h)) getDNA(h).addMutation("/datum/mutation/human/clumsy");
  gainTrauma(h, "/datum/brain_trauma/mild/phobia/clowns", TRAUMA_RESILIENCE_LOBOTOMY);
}
registerType("/obj/machinery/nuclearbomb/syndicate/bananium", BananiumBomb);

// ---- the bananium sword ----
export class BananiumSword extends EnergySword {
  override type = "/obj/item/melee/transforming/energy/sword/bananium";
  nextTromboneAllowed = 0;
  override initialize() {
    super.initialize();
    makeSlippery(this, 6000, GALOSHES_DONT_HELP);
    setSlipperyEnabled(this, this.active);
  }
  /** ignition_effect(): it lights nothing */
  override ignitionEffect(): string {
    return "";
  }
  /** transform_weapon(): slippery only while lit */
  override transformWeapon(user: Mob, supressMessageText = false): boolean {
    super.transformWeapon(user, supressMessageText);
    setSlipperyEnabled(this, this.active);
    return false;
  }
  /** suicide_act(): lit, it slips off them harmlessly and they slip on it */
  override suicideAct(user: Mob): SuicideDamage {
    if (!this.active) this.transformWeapon(user, true);
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is ${pick([`slitting ${pTheir(user)} stomach open with`, "falling on"])} ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit seppuku, but the blade slips off of ${pThem(user)} harmlessly!</span>`);
    if (user instanceof Living) slip(user, 6000, this, GALOSHES_DONT_HELP);
    return SuicideDamage.Shame;
  }
  override attack(target: Mob, user: Mob) {
    if (user.playerOnHelpIntent) return;
    const r = super.attack(target, user);
    if (this.active) slip(target, 6000, this, GALOSHES_DONT_HELP);
    return r;
  }
  /** throw_impact(): lit, it slips whoever it hits */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    const caught = super.throwImpact(hit, TT);
    if (this.active && hit instanceof Living) slip(hit, 6000, this, GALOSHES_DONT_HELP);
    return caught;
  }
  override attackBy(item: Item, user: Mob) {
    if (item instanceof BananiumSword && world.time > this.nextTromboneAllowed) {
      this.nextTromboneAllowed = world.time + 5000;
      user.toChat("You slap the two swords together. Sadly, they do not seem to fit.");
      this.playSound("sound/misc/sadtrombone.ogg", 50, false);
      return true;
    }
    return super.attackBy(item, user);
  }
}
registerType("/obj/item/melee/transforming/energy/sword/bananium", BananiumSword);

// ---- the bananium energy shield: thrown, it slips whoever it hits and comes back ----
export class BananiumShield extends EnergyShield {
  override type = "/obj/item/shield/energy/bananium";
  override initialize() {
    super.initialize();
    makeSlippery(this, 6000, GALOSHES_DONT_HELP);
    setSlipperyEnabled(this, false);
    this.onForce = 0;
    this.onThrowforce = 0;
  }
  override attackSelf(user: Mob) {
    super.attackSelf(user);
    setSlipperyEnabled(this, this.active);
  }
  /** throw_at(): lit, the thrower gets ready to catch it on the way back */
  override throwAt(target: Atom | null, range: number, speed: number, thrower: Atom | null = null, spin = true, diagonalsFirst = false, callback: (() => void) | null = null, force?: number): boolean {
    if (this.active && thrower instanceof Carbon) thrower.throwModeOn();
    return super.throwAt(target, range, speed, thrower, spin, diagonalsFirst, callback, force);
  }
  /** throw_impact(): lit, it slips a carbon who doesn't catch it and flies back to its thrower */
  override throwImpact(hit: Atom, TT: ThrownThing | null): boolean {
    if (!this.active) return super.throwImpact(hit, TT);
    const caught = hit.hitby(this, false, false, false, TT);
    if (hit instanceof Carbon && !caught) slip(hit, 6000, this, GALOSHES_DONT_HELP);
    const thrower = this.thrownBy;
    if (thrower && !caught) this.addTimer(() => this.throwAt(thrower, this.throwRange + 2, this.throwSpeed, null, true), 100);
    return false;
  }
}
registerType("/obj/item/shield/energy/bananium", BananiumShield);

// ---- the bombanana peel: slippery, and it's a minibomb ----
export class BombananaPeel extends GrownItem {
  override type = "/obj/item/grown/bananapeel/bombanana";
  detTime = 5000;
  /** Whether the minibomb inside has gone off already */
  private bombSpent = false;
  /** suicide_act(): the minibomb inside primes with no delay */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is deliberately slipping on the ${e(this.name)}! It looks like ${pTheyre(user)} trying to commit suicide.</span>`);
    this.loc?.playSound("sound/misc/slip.ogg", 50, true, -1);
    this.playSound("sound/weapons/armbomb.ogg", 60, true);
    this.addTimer(() => this.detonateBomb(), 0);
    return SuicideDamage.Brute;
  }
  /** The minibomb's prime(): it only goes off once */
  private detonateBomb() {
    if (this.bombSpent) return;
    this.bombSpent = true;
    const t = this.getTurf();
    if (t) detonateMinibombAt(t);
  }
  override initialize() {
    super.initialize();
    makeSlippery(this, this.detTime);
    const holder = this.loc;
    if (holder instanceof Living) {
      holder.toChat(`${e(this.name)} begins to beep.`);
      holder.throwMode = true;
      holder.updateHud();
    }
    this.playSound("sound/weapons/armbomb.ogg", 60, true);
    // the syndicate minibomb inside
    this.addTimer(() => {
      if (this.bombSpent) return;
      this.detonateBomb();
      this.qdel();
    }, this.detTime);
  }
}
function detonateMinibombAt(t: import("../../engine/turf").Turf) {
  const g = world.spawn<Item & { detonate?(): void }>("/obj/item/grenade/syndieminibomb", t);
  g.detonate?.();
}
registerType("/obj/item/grown/bananapeel/bombanana", BombananaPeel);

// ---- the mk-honk shoes: leave a trail of banana peels, paid for in bananium ----
const MINERAL_MATERIAL_AMOUNT = 2000;
export class BananaShoes extends ClownShoes {
  override type = "/obj/item/clothing/shoes/clown_shoes/banana_shoes";
  on = false;
  alwaysNoslip = false;
  bananium = 0;
  maxRecharge = 0;
  rechargeRate = 0;
  override initialize() {
    super.initialize();
    addSqueak(this, { "sound/items/bikehorn.ogg": 1 }, 75);
    if (this.isType("/obj/item/clothing/shoes/clown_shoes/banana_shoes/combat")) {
      this.alwaysNoslip = true;
      // 30 peels worth, about a third of a peel a tick
      this.maxRecharge = 3000;
      this.rechargeRate = 34;
      this.bananium = this.maxRecharge;
      this.addTimer(() => this.recharge(), 2000);
    }
    if (this.alwaysNoslip) this.clothingFlags |= 16;
    this.updateIcon();
  }
  recharge() {
    if (this.destroyed) return;
    this.addTimer(() => this.recharge(), 2000);
    if (this.bananium < this.maxRecharge) this.bananium += Math.min(this.rechargeRate, this.maxRecharge - this.bananium);
  }
  override updateIconState() {
    this.iconState = this.on ? "clown_prototype_on" : "clown_prototype_off";
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>The shoes are ${this.on ? "enabled" : "disabled"}.</span>`);
    return l;
  }
  /** ui_action_click(): toggle */
  toggle(user: Mob) {
    if (!this.bananium) return user.toChat("<span class='warning'>You need bananium to turn the prototype shoes on!</span>");
    this.on = !this.on;
    this.updateIcon();
    user.toChat(`<span class='notice'>You ${this.on ? "activate" : "deactivate"} the prototype shoes.</span>`);
    if (!this.alwaysNoslip) this.clothingFlags = this.on ? this.clothingFlags | 16 : this.clothingFlags & ~16;
  }
  /** attack_self(): the combat ones toggle, the prototypes give their bananium back */
  override attackSelf(user: Mob) {
    if (this.maxRecharge) return this.toggle(user);
    const sheets = Math.floor(this.bananium / MINERAL_MATERIAL_AMOUNT);
    if (!sheets) return user.toChat("<span class='warning'>You cannot retrieve any bananium from the prototype shoes!</span>");
    world.spawn("/obj/item/stack/sheet/mineral/bananium", user.getTurf(), { amount: sheets });
    this.bananium -= sheets * MINERAL_MATERIAL_AMOUNT;
    user.toChat(`<span class='notice'>You retrieve ${sheets} sheets of bananium from the prototype shoes.</span>`);
  }
  override attackBy(item: Item, user: Mob) {
    // material_container: bananium sheets go in
    if (item.isType("/obj/item/stack/sheet/mineral/bananium")) {
      const st = item as Item & { amount: number; use(n: number): boolean };
      const n = st.amount;
      if (st.use(n)) {
        this.bananium += n * MINERAL_MATERIAL_AMOUNT;
        user.toChat(`<span class='notice'>You insert ${n} sheets of bananium into ${e(this.name)}.</span>`);
      }
      return true;
    }
    return super.attackBy(item, user);
  }
  /** step_action(): the squeak, then a synthesized peel dropped behind */
  override stepAction() {
    super.stepAction();
    const wearer = this.loc;
    if (!(wearer instanceof Human)) return;
    if (!this.on) return;
    if (this.bananium < 100) {
      this.on = false;
      if (!this.alwaysNoslip) this.clothingFlags &= ~16;
      this.updateIcon();
      wearer.toChat("<span class='warning'>You ran out of bananium!</span>");
      return;
    }
    const back = wearer.getTurf()?.getStep(({ 1: 2, 2: 1, 4: 8, 8: 4 } as Record<number, number>)[wearer.dir] ?? 2);
    if (back) world.spawn("/obj/item/grown/bananapeel/specialpeel", back);
    this.bananium -= 100;
  }
}
registerType("/obj/item/clothing/shoes/clown_shoes/banana_shoes", BananaShoes);

/** The prototype and combat shoes get a toggle button */
world.events.on("equipChanged", (h: Human) => {
  const s = h.slots.shoes;
  if (s instanceof BananaShoes) h.addAction({ id: "banana_shoes", name: "Toggle Shoes", icon: "icons/obj/clothing/shoes", state: s.iconState, use: (u) => s.toggle(u) });
  else if (h.actions.some((a) => a.id === "banana_shoes")) h.removeAction("banana_shoes");
});

