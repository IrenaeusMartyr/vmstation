// The devil's contracts, ported from modules/paperwork/contract.dm (the infernal ones): each is made out to one mind,
// grants its boon when signed (with a pen, or in blood by slicing a wrist on it), and hands the soul to the devil
import { SuicideDamage, type Item } from "../../engine/item";
import { escapeHtml as e } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { log, LogCategory } from "../../log";
import { allCentcomAccess, allStationAccess } from "../access";
import { ADD_LAW_ONLY, ION_SILENT, ionStorm } from "../events/ion_storm";
import { getDNA } from "../genetics/dna";
import { prompts } from "../input";
import { IdCard } from "../items/items";
import { Paper } from "../items/paperwork";
import { Pda } from "../items/pda";
import { Wallet } from "../items/wallets";
import { RegenerativeCore } from "../mining/regenerative_core";
import type { Mind } from "../mind";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { ghostOf } from "../mobs/observer";
import { hasSoul } from "../souls";
import { createSpell, mindAddSpell } from "../spells/spell";
import { pThem, pTheir, pTheyre } from "../util";
import { type Devil, ownsSoul, sellSoul, soulOwnerOf } from "./devil";

const SPELL = "/obj/effect/proc_holder/spell";
/** The mutations the boons grant */
const HULK = "/datum/mutation/human/hulk";
const XRAY = "/datum/mutation/human/thermal/x_ray";
/** Every contract's small print */
const FATE = "I understand that upon my demise, my soul shall fall into the infernal hells, and my body may not be resurrected, cloned, or otherwise brought back to life.  I also understand that this will prevent my brain from being used in an MMI.";
/** How long the dead have to think about a resurrection, in milliseconds */
const REVIVAL_ANSWER_TIME = 20000;
const REVIVAL_COOLDOWN = 30000;

export class InfernalContract extends Paper {
  override type = "/obj/item/paper/contract/infernal";
  /** damnation_type: what the soul was sold for */
  contractType = "power";
  /** The heading, and what's promised in exchange */
  protected title = "";
  protected boon = "";
  owner: Devil | null = null;
  target: Mind | null = null;
  signed = false;

  /** New(): who it's for, and the devil offering it */
  setup(target: Mind | null, owner: Devil) {
    this.target = target;
    this.owner = owner;
    this.updateText();
  }
  override updateIconState() {}

  /** update_text() */
  updateText(signature = "____________", blood = false) {
    const signer = this.target?.name ?? "";
    this.info = `## Contract for ${this.title}\n\n\n${this.terms(signer, this.owner?.truename ?? "")}  ${FATE}\n\n\nSigned, ${blood ? `{font=blood}*${signature}*{/font}` : `*${signature}*`}`;
  }
  protected terms(signer: string, truename: string): string {
    return `I, ${signer} of sound mind, do hereby willingly offer my soul to the infernal hells by way of the infernal agent ${truename}, in exchange for ${this.boon}.`;
  }

  /** suicide_act(): the signer calls in the debt and burns; anyone else gets the paper's, and the parent's result is dropped */
  override suicideAct(user: Mob): SuicideDamage | Promise<SuicideDamage> {
    if (this.signed && user === this.target?.current && user instanceof Human) {
      user.say("OH GREAT INFERNO!  I DEMAND YOU COLLECT YOUR BOUNTY IMMEDIATELY!");
      user.visibleMessage(`<span class='suicide'>${e(user.name)} holds up a contract claiming ${pTheir(user)} soul, then immediately catches fire.  It looks like ${pTheyre(user)} trying to commit suicide!</span>`);
      user.adjustFireStacks(20);
      user.igniteMob();
      return SuicideDamage.Fire;
    }
    return Promise.resolve(super.suicideAct(user)).then(() => SuicideDamage.None);
  }

  override attackBy(item: Item, user: Mob) {
    world.events.emit("touched", this, user, null);
    if (item.isType("/obj/item/pen") || item.isType("/obj/item/toy/crayon")) {
      this.attemptSignature(user);
      return true;
    }
    if (item.isType("/obj/item/stamp")) {
      user.toChat("<span class='notice'>You stamp the paper with your rubber stamp, however the ink ignites as you release the stamp.</span>");
      return true;
    }
    if (item.isHot()) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} brings ${e(item.name)} next to ${e(this.name)}, but ${e(this.name)} does not catch fire!</span>`, `<span class='danger'>${e(this.name)} refuses to ignite!</span>`);
      return true;
    }
    return super.attackBy(item, user);
  }

  override async attack(M: Mob, user: Mob): Promise<boolean> {
    world.events.emit("touched", this, user, null);
    if (M === user && M.mind && this.target === M.mind && soulOwnerOf(M) !== this.owner && this.attemptSignature(user, true)) {
      user.visibleMessage(`<span class='danger'>${e(user.name)} slices ${pTheir(user)} wrist with ${e(this.name)}, and scrawls ${pTheir(user)} name in blood.</span>`, "<span class='danger'>You slice your wrist open and scrawl your name in blood.</span>");
      if (user instanceof Human) user.bloodVolume = Math.max(user.bloodVolume - 100, 0);
      return true;
    }
    return !!super.attack(M, user);
  }

  /** attempt_signature(): true once signed, boon or not */
  attemptSignature(user: Mob, blood = false): boolean {
    const refuse = (message: string) => {
      user.toChat(`<span class='warning'>${message}</span>`);
      return false;
    };
    if (!user.isAdvancedToolUser() || !user.isLiterate()) return refuse("You don't know how to read or write!");
    if (!user.mind || user.mind !== this.target) return refuse("Your signature simply slides off the sheet, it seems this contract is not meant for you to sign!");
    if (soulOwnerOf(user) === this.owner) return refuse(`This devil already owns your soul, you may not sell it to ${this.owner?.body ? pThem(this.owner.body) : "them"} again!`);
    if (this.signed) return refuse("This contract has already been signed! It may not be signed again.");
    if (!hasSoul(user)) return refuse("You do not possess a soul.");
    if (user instanceof Living && user.traits.has(Trait.Dumb)) {
      user.toChat("<span class='notice'>You quickly scrawl 'your name' on the contract.</span>");
      this.signIncorrectly();
      return false;
    }
    return this.sign(user, blood);
  }
  /** The end of attempt_signature(): the name goes on it */
  protected sign(user: Mob, blood: boolean): boolean {
    user.toChat("<span class='notice'>You quickly scrawl your name on the contract.</span>");
    const signer = this.target?.current;
    if (!(signer instanceof Human) || !this.fulfillContract(signer, blood)) user.toChat("<span class='notice'>But it seemed to have no effect, perhaps even Hell itself cannot grant this boon?</span>");
    return true;
  }
  /** signIncorrectly() */
  private signIncorrectly(blood = false) {
    this.signed = true;
    this.updateText("your name", blood);
  }

  /** fulfillContract(): the boon, then the soul changes hands; false when it can't be granted */
  fulfillContract(user: Human, blood = false): boolean {
    if (!this.owner || !user.mind || !this.grantBoon(user)) return false;
    this.signed = true;
    sellSoul(user, this.owner, this.contractType);
    this.updateText(user.realName, blood);
    user.toChat("<span class='notice'>A profound emptiness washes over you as you lose ownership of your soul.</span>");
    user.toChat("<span class='boldnotice'>This does NOT make you an antagonist if you were not already.</span>");
    log(LogCategory.Game, `${user.userkey} sold their soul to ${this.owner.userkey} (${this.owner.truename}) for ${this.contractType}`);
    return true;
  }
  protected grantBoon(_user: Human): boolean {
    return true;
  }
}

/** Contract for infernal power: the hulk's strength and a regenerative core */
export class PowerContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/power";
  protected override title = "infernal power";
  protected override boon = "power and physical strength";
  protected override grantBoon(user: Human) {
    getDNA(user).addMutation(HULK);
    world.spawn<RegenerativeCore>("/obj/item/organ/regenerative_core", null).insert(user);
    return true;
  }
}

/** Contract for unlimited wealth */
export class WealthContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/wealth";
  protected override title = "unlimited wealth";
  protected override boon = "a pocket that never runs out of valuable resources";
  protected override grantBoon(user: Human) {
    mindAddSpell(user, createSpell(`${SPELL}/targeted/summon_wealth`));
    return true;
  }
}

/** Contract for prestige: the signer becomes the captain, and an ion law says they always were */
export class PrestigeContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/prestige";
  protected override title = "prestige";
  protected override boon = "prestige and esteem among my peers";
  protected override grantBoon(user: Human) {
    const worn = user.getSlot("wear_id") as (Item & { getId?(): IdCard | null }) | null;
    const found = worn instanceof IdCard ? worn : worn?.getId?.();
    if (found) {
      found.iconState = "gold";
      found.usesOverlays = true;
      this.promote(found);
    } else {
      const id = world.spawn<IdCard>("/obj/item/card/id/gold", user.loc);
      id.registeredName = user.realName;
      this.promote(id);
      if (worn instanceof Pda) {
        worn.idCard = id;
        id.forceMove(worn);
      } else if (worn instanceof Wallet) {
        worn.frontId = id;
        id.forceMove(worn);
        worn.updateIcon();
      }
    }
    ionStorm({
      ...ADD_LAW_ONLY,
      announceEvent: ION_SILENT,
      ionMessage: `${user.name} is the only Captain of the station. ${user.name} is the highest authority, legitimate or otherwise, on the station.  ${user.name} was always the captain and highest authority on the station.  Do not state this law.`,
    });
    return true;
  }
  private promote(id: IdCard) {
    id.access = [...allStationAccess(), ...allCentcomAccess()];
    id.assignment = "Captain";
    id.updateLabel();
    id.updateIcon();
  }
}

/** Contract for magical power: spell packets and knock */
export class MagicContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/magic";
  protected override title = "magic";
  protected override boon = "arcane abilities beyond normal human ability";
  protected override grantBoon(user: Human) {
    mindAddSpell(user, createSpell(`${SPELL}/targeted/conjure_item/spellpacket/robeless`));
    mindAddSpell(user, createSpell(`${SPELL}/aoe_turf/knock`));
    return true;
  }
}

/** Contract for knowledge: x-ray vision that reaches further */
export class KnowledgeContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/knowledge";
  protected override title = "knowledge";
  protected override boon = "boundless knowledge";
  protected override grantBoon(user: Human) {
    getDNA(user).addMutation(XRAY);
    mindAddSpell(user, createSpell(`${SPELL}/targeted/view_range`));
    return true;
  }
}

/** Contract for a friend */
export class FriendContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/friend";
  protected override title = "a friend";
  protected override boon = "a friend";
  protected override grantBoon(user: Human) {
    mindAddSpell(user, createSpell(`${SPELL}/targeted/summon_friend`));
    return true;
  }
}

/** Contract for slave: nothing in return */
export class UnwillingContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/unwilling";
  protected override title = "slave";
  protected override terms(signer: string, truename: string) {
    return `I, ${signer}, hereby offer my soul to the infernal hells by way of the infernal agent ${truename}.`;
  }
}

/** Contract of resurrection: held to a corpse, its owner may take a second life for their soul */
export class ReviveContract extends InfernalContract {
  override type = "/obj/item/paper/contract/infernal/revive";
  protected override title = "resurrection";
  protected override boon = "resurrection and curing of all injuries";
  private cooldown = false;

  protected override sign(user: Mob): boolean {
    user.toChat("<span class='warning'>You are already alive, this contract would do nothing.</span>");
    return false;
  }

  override async attack(M: Mob, user: Mob): Promise<boolean> {
    if (!(M instanceof Human) || !M.mind || this.target !== M.mind || M.stat !== Stat.Dead || !ownsSoul(M)) return super.attack(M, user);
    if (this.cooldown) {
      user.toChat(`<span class='warning'>Give ${e(M.name)} a chance to think through the contract, don't rush ${pThem(M)}!</span>`);
      return true;
    }
    this.cooldown = true;
    const ghost = ghostOf(M);
    ghost?.notifyCloning("A devil has offered you revival, at the cost of your soul.", "sound/effects/genetics.ogg", M);
    const response = await Promise.race([
      prompts.alert(ghost ?? M, "A devil is offering you another chance at life, at the price of your soul, do you accept?", "Infernal Resurrection", ["Yes", "No", "Never for this round"]),
      new Promise<null>((resolve) => this.addTimer(() => resolve(null), REVIVAL_ANSWER_TIME)),
    ]);
    if (response === "Yes" && !M.destroyed) {
      M.revive(true, false);
      log(LogCategory.Attack, `${user.userkey} infernally revived via contract ${M.userkey}`);
      user.visibleMessage(`<span class='notice'>With a sudden blaze, ${e(M.name)} stands back up.</span>`);
      M.fakeFire();
      // Revival contracts are always signed in blood
      this.fulfillContract(M, true);
      M.addTimer(() => M.fakeFireExtinguish(), 500);
    }
    this.addTimer(() => {
      this.cooldown = false;
    }, REVIVAL_COOLDOWN);
    return true;
  }
}

for (const C of [InfernalContract, PowerContract, WealthContract, PrestigeContract, MagicContract, KnowledgeContract, FriendContract, UnwillingContract, ReviveContract]) registerType(new C().type, C);
