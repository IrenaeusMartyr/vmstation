// The chaplain's null rod and the holy weapons it can become (game/objects/items/holy_weapons.dm). The first time a
// holy person uses it in hand they pick the round's holy weapon theme, and every chaplain after them gets that
// weapon. Every holy weapon wards its holder from magic and holy power alike.
import type { Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Mob, NODROP } from "../../engine/mob";
import { Item, SuicideDamage, type AttackType } from "../../engine/item";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { initial, subtypesOf } from "../../engine/typetree";
import { holyWeaponTypeHook } from "./religion";
import { addAntiMagic } from "../combat/anti_magic";
import { SSobj } from "../../controllers/subsystems";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Shade } from "../antag/constructs";
import { mindOf } from "../mind";
import { pollGhostCandidates } from "../ghost_poll";
import { SpecialRole } from "../antag/roles";
import { prompts } from "../input";
import { registerUI } from "../ui";
import { pick, prob, pThem, pTheyre, rand, strippedInput } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;
const MAX_NAME_LEN = 42;

/** GLOB.holy_weapon_type: once chosen, nobody re-picks this round */
let holyWeaponType: string | null = null;
world.events.on("roundStart", () => (holyWeaponType = null));
holyWeaponTypeHook.get = () => holyWeaponType;

/** mind.isholy: the chaplain (and anyone the gods have marked) */
export function isHoly(m: Mob): boolean {
  return !!m.mind && mindOf(m).isHoly;
}

/** /obj/item/nullrod */
export class NullRod extends Item {
  override type = "/obj/item/nullrod";
  reskinned = false;
  chaplainSpawnable = true;
  /** The weapons a holy person can pick, by name */
  private choices = new Map<string, string>();

  override initialize() {
    super.initialize();
    addAntiMagic(this, true, true, false, null, null, false);
  }

  /** suicide_act() */
  override suicideAct(user: Mob): SuicideDamage {
    user.visibleMessage(`<span class='suicide'>${e(user.name)} is killing ${pThem(user)}self with ${e(this.name)}! It looks like ${pTheyre(user)} trying to get closer to god!</span>`);
    return SuicideDamage.Brute | SuicideDamage.Fire;
  }

  override attackSelf(user: Mob) {
    if (isHoly(user) && !this.reskinned) {
      this.reskinHolyWeapon(user);
    }
  }

  /** reskin_holy_weapon(): offers every chaplain-spawnable rod */
  private reskinHolyWeapon(M: Mob): void {
    if (holyWeaponType) {
      return;
    }
    this.choices.clear();
    for (const rodtype of ["/obj/item/nullrod", ...subtypesOf("/obj/item/nullrod")]) {
      if (initial(rodtype, "chaplainSpawnable") !== false && initial(rodtype, "chaplainSpawnable") !== 0) {
        this.choices.set(String(initial(rodtype, "name")), rodtype);
      }
    }
    M.client?.openWindow({ id: "picker:holyweapon", kind: "picker", title: "Holy Weapon Theme", width: 300, height: 480, data: { ui: "nullrod", action: "reskin", arg: "choice", extra: { rod: this.id }, prompt: "What theme would you like for your holy weapon?", options: [...this.choices.keys()].map((k) => ({ id: k, name: k })) } });
  }

  /** The rest of reskin_holy_weapon(), once a theme is picked */
  pickTheme(M: Mob, choice: string): void {
    const path = this.choices.get(choice);
    if (this.destroyed || !path || M.stat || !(M.adjacent(this) || M.holds(this)) || M.incapacitated() || this.reskinned || holyWeaponType) {
      return;
    }
    const holyWeapon = world.spawn<NullRod>(path, M.getTurf());
    holyWeaponType = holyWeapon.type;
    SSblackbox.recordFeedback(FeedbackType.Tally, "chaplain_weapon", 1, choice);
    holyWeapon.reskinned = true;
    M.unequip(this, true);
    this.qdel();
    M.putInHands(holyWeapon);
  }
}

/** A null rod that can't be let go of (the god hand, the possessed chainsaw, the arm blade) */
class StuckNullRod extends NullRod {
  override initialize() {
    super.initialize();
    this.itemFlags |= NODROP;
  }
}

/** /obj/item/nullrod/godhand */
export class GodHand extends StuckNullRod {
  override type = "/obj/item/nullrod/godhand";
}

/** /obj/item/nullrod/staff: its shield shows in hand */
export class HolyStaff extends NullRod {
  override type = "/obj/item/nullrod/staff";
  shieldIcon = "shield-red";

  /** worn_overlays(): its protective aura around whoever holds it */
  override inhandOverlays(hand: "l" | "r"): Overlay[] {
    return [...super.inhandOverlays(hand), { icon: "icons/effects/effects", state: this.shieldIcon }];
  }
}

/** /obj/item/nullrod/claymore: don't bring a sword to a gunfight */
export class HolyClaymore extends NullRod {
  override type = "/obj/item/nullrod/claymore";
  override hitReaction(owner: Mob, hitby: Atom, attackText: string, finalBlockChance: number, damage: number, attackType: AttackType): boolean {
    if (attackType === "projectile") finalBlockChance = 0;
    return super.hitReaction(owner, hitby, attackText, finalBlockChance, damage, attackType);
  }
}

/** /obj/item/nullrod/claymore/multiverse: its sharpness fluctuates wildly */
export class ExtradimensionalBlade extends HolyClaymore {
  override type = "/obj/item/nullrod/claymore/multiverse";
  override attack(target: Mob, user: Mob) {
    this.force = rand(1, 30);
    return super.attack(target, user);
  }
}

/** /obj/item/nullrod/scythe/talking: a ghost can wake as the blade's spirit, and name it */
export class PossessedBlade extends NullRod {
  override type = "/obj/item/nullrod/scythe/talking";
  private possessed = false;

  override async attackSelf(user: Mob) {
    if (this.possessed) {
      return;
    }
    user.toChat("You attempt to wake the spirit of the blade...");
    this.possessed = true;
    const candidates = await pollGhostCandidates(`Do you want to play as the spirit of ${user.realName}'s blade?`, SpecialRole.PAI, { pollTime: 10000, ignoreCategory: "possessed_blade" });
    if (!candidates.length) {
      user.toChat("The blade is dormant. Maybe you can try again later.");
      this.possessed = false;
      return;
    }
    const C = pick(candidates);
    const S = world.spawn<Shade>("/mob/living/simple_animal/shade", this);
    C.setMob(S);
    S.realName = S.name = `The spirit of ${this.name}`;
    S.traits.add(Trait.Godmode);
    S.languageHolder = user.getLanguageHolder(false).copy(S);
    const input = strippedInput(await prompts.text(S, "What are you named?", "What are you named?", MAX_NAME_LEN), MAX_NAME_LEN);
    if (!this.destroyed && input) {
      this.name = input;
      S.realName = S.name = `The spirit of ${input}`;
    }
  }

  /** relaymove(): stops buckled message spam for the ghost */
  relaymove(): void {}

  override destroy() {
    for (const S of this.contents.filter((c): c is Shade => c instanceof Shade)) {
      S.toChat("You were destroyed!");
      S.qdel();
    }
    super.destroy();
  }
}

/** /obj/item/nullrod/chainsaw: part of your arm */
export class HolyChainsaw extends StuckNullRod {
  override type = "/obj/item/nullrod/chainsaw";
}

/** /obj/item/nullrod/armblade */
export class HolyArmblade extends StuckNullRod {
  override type = "/obj/item/nullrod/armblade";
}

/** /obj/item/nullrod/pride_hammer: sometimes passes your reagents on to whoever it hits */
export class PrideHammer extends NullRod {
  override type = "/obj/item/nullrod/pride_hammer";

  override afterAttack(A: Atom, user: Mob, proximity: boolean, params?: Record<string, unknown>) {
    super.afterAttack(A, user, proximity, params);
    if (!proximity || !prob(30) || !(A instanceof Human)) {
      return;
    }
    const R = (user as Mob & { reagents?: import("../reagents/holder").Reagents | null }).reagents;
    if (R && A.reagents) R.transferTo(A.reagents, R.total, 1, true, false);
    user.toChat(`<span class='notice'>Your pride reflects on ${e(A.name)}.</span>`);
    A.toChat(`<span class='userdanger'>You feel insecure, taking on ${e(user.name)}'s burden.</span>`);
  }
}

/** /obj/item/nullrod/carp: one blessing from Carp-Sie, and the wild carp leave you be */
export class CarpRod extends NullRod {
  override type = "/obj/item/nullrod/carp";
  private usedBlessing = false;

  override attackSelf(user: Mob) {
    if (this.usedBlessing) {
      return;
    }
    if (isHoly(user) && user instanceof Living) {
      user.toChat("You are blessed by Carp-Sie. Wild space carp will no longer attack you.");
      const faction = (user as Living & { faction?: string[] }).faction;
      if (faction && !faction.includes("carp")) {
        faction.push("carp");
      }
      this.usedBlessing = true;
    }
  }
}

/** /obj/item/nullrod/tribal_knife: never quite the same weight twice */
export class TribalKnife extends NullRod {
  override type = "/obj/item/nullrod/tribal_knife";

  override initialize() {
    super.initialize();
    SSobj.processing.add(this);
  }

  override destroy() {
    SSobj.processing.delete(this);
    super.destroy();
  }

  process() {
    this.slowdown = rand(-2, 2) * 100;
  }
}

registerUI("nullrod", (p, action, params) => {
  const rod = world.get(Number(params.rod));
  if (action === "reskin" && p.mob && rod instanceof NullRod) {
    rod.pickTheme(p.mob, String(params.choice));
  }
});

registerType("/obj/item/nullrod", NullRod);
registerType("/obj/item/nullrod/godhand", GodHand);
registerType("/obj/item/nullrod/staff", HolyStaff);
registerType("/obj/item/nullrod/claymore", HolyClaymore);
registerType("/obj/item/nullrod/claymore/multiverse", ExtradimensionalBlade);
registerType("/obj/item/nullrod/scythe/talking", PossessedBlade);
registerType("/obj/item/nullrod/chainsaw", HolyChainsaw);
registerType("/obj/item/nullrod/armblade", HolyArmblade);
registerType("/obj/item/nullrod/pride_hammer", PrideHammer);
registerType("/obj/item/nullrod/carp", CarpRod);
registerType("/obj/item/nullrod/tribal_knife", TribalKnife);
