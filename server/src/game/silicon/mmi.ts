// The Man-Machine Interface and the positronic brain (code/modules/mob/living/brain/MMI.dm, posibrain.dm).
// An MMI takes a brain with someone in it and wakes them up: they can talk (and use its radio) and go on to run a
// cyborg, an AI core or an exosuit. A positronic brain is an MMI with its own synthetic mind, filled by a ghost who
// answers its call. Each carries a lawset for the AI it may become; the Syndicate MMI's overrides the core's.
import { SpecialRole } from "../antag/roles";
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { BrainMob, type BrainContainer } from "../mobs/brain";
import { Brain } from "../medical/organs";
import { Observer, notifyGhosts, transferMind, ghostOf } from "../mobs/observer";
import { Living } from "../mobs/living";
import { Human } from "../mobs/human";
import { Radio } from "../radio";
import { AiLaws } from "./laws";
import { namesFile } from "../strings";
import { prompts } from "../input";
import { registerUI } from "../ui";
import { addVerb } from "../verbs";
import { pick, rand } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

const e = escapeHtml;

/** /obj/item/mmi */
export class MMI extends Item implements BrainContainer {
  override type = "/obj/item/mmi";
  /** braintype: what the cyborg it ends up in is called ("Cyborg", "Xenoborg", "Android") */
  braintype = "Cyborg";
  radio: Radio | null = null;
  /** brainmob: the current occupant */
  brainmob: BrainMob | null = null;
  /** The exosuit it pilots, if any */
  mecha: Item | null = null;
  /** The actual brain */
  brain: Brain | null = null;
  laws: AiLaws = new AiLaws();
  forceReplaceAiName = false;
  /** overrides_aicore_laws: whether its laws beat whatever was loaded into the AI core */
  overridesAicoreLaws = false;

  override initialize() {
    super.initialize();
    this.radio = world.spawn<Radio>("/obj/item/radio", this);
    // Researching radio MMIs turned the robotics fabricators into radios because this didn't start as off
    this.radio.broadcasting = false;
    this.laws.setLawsConfig();
  }

  override updateIconState() {
    if (!this.brain) {
      this.iconState = "mmi_off";
      return;
    }
    if (this.brain.isType("/obj/item/organ/brain/alien")) {
      this.iconState = "mmi_brain_alien";
      this.braintype = "Xenoborg";
    } else {
      this.iconState = "mmi_brain";
      this.braintype = "Cyborg";
    }
  }
  override buildOverlays() {
    const o = super.buildOverlays();
    if (this.brain) o.push({ icon: this.icon, state: this.brainmob && this.brainmob.stat !== Stat.Dead ? "mmi_alive" : "mmi_dead" });
    return o;
  }

  override attackBy(O: Item, user: Mob): boolean | Promise<boolean> {
    // Time to stick a brain in it
    if (O instanceof Brain) {
      const newbrain = O;
      if (this.brain) return user.toChat("<span class='warning'>There's already a brain in the MMI!</span>"), true;
      if (!newbrain.brainmob) return user.toChat("<span class='warning'>You aren't sure where this brain came from, but you're pretty sure it's a useless brain!</span>"), true;
      if (!user.transferItemTo(O, this)) return true;
      const B = newbrain.brainmob;
      if (!B.client) ghostOf(B)?.notifyCloning("Someone has put your brain in a MMI!", "sound/effects/genetics", this);
      user.visibleMessage(`${e(user.name)} sticks a ${e(newbrain.name)} into ${e(this.name)}.`, `<span class='notice'>${e(this.name)}'s indicator light turn on as you insert ${e(newbrain.name)}.</span>`);
      this.brainmob = B;
      newbrain.brainmob = null;
      B.forceMove(this);
      B.container = this;
      // A brain beaten to death that came from a suicide is beyond repair
      const fubarBrain = newbrain.brainDeath && newbrain.suicided && B.suiciding;
      if (!fubarBrain && !newbrain.failing) {
        // The brain mob is revived by hand
        B.stat = Stat.Conscious;
      } else if (!fubarBrain && newbrain.failing) {
        user.toChat(`<span class='warning'>${e(this.name)}'s indicator light turns yellow and its brain integrity alarm beeps softly. Perhaps you should check ${e(newbrain.name)} for damage.</span>`);
        this.playSound("sound/machines/synth_no.ogg", 5, true);
      } else {
        user.toChat(`<span class='warning'>${e(this.name)}'s indicator light turns red and its brainwave activity alarm beeps softly. Perhaps you should check ${e(newbrain.name)} again.</span>`);
        this.playSound("sound/weapons/smg_empty_alarm.ogg", 5, true);
      }
      B.client?.resetView();
      this.brain = newbrain;
      this.name = `${this.initialName()}: ${B.realName}`;
      SSblackbox.recordFeedback(FeedbackType.Amount, "mmis_filled", 1);
      this.updateIcon();
      return true;
    }
    if (this.brainmob) {
      O.attack(this.brainmob, user);
      return true;
    }
    return super.attackBy(O, user);
  }

  /** initial(name) */
  initialName() {
    return String(initial(this.type, "name") ?? "Man-Machine Interface").trim();
  }

  override attackSelf(user: Mob) {
    if (!this.brain) {
      if (this.radio) this.radio.on = !this.radio.on;
      user.toChat(`<span class='notice'>You toggle ${e(this.name)}'s radio system ${this.radio?.on ? "on" : "off"}.</span>`);
    } else {
      this.ejectBrain(user);
      this.updateIcon();
      this.name = this.initialName();
      user.toChat(`<span class='notice'>You unlock and upend ${e(this.name)}, spilling the brain onto the floor.</span>`);
    }
  }

  /** eject_brain(): the brain mob goes back into the brain organ, dead again */
  ejectBrain(user: Mob | null) {
    const B = this.brainmob;
    const brain = this.brain;
    if (!brain) return;
    if (B) {
      B.container = null;
      B.forceMove(brain);
      B.stat = Stat.Dead;
      B.empDamage = 0;
      B.client?.resetView();
      brain.brainmob = B;
    }
    this.brainmob = null;
    if (user) {
      brain.forceMove(user.getTurf());
      user.putInHands(brain);
    } else brain.forceMove(this.getTurf());
    this.brain = null;
  }

  /** transfer_identity(): someone becomes the MMI directly (a human turned into a cyborg) */
  transferIdentity(L: Living) {
    if (!this.brainmob) this.brainmob = world.spawn<BrainMob>("/mob/living/brain", this);
    const B = this.brainmob;
    B.name = L.realName || L.name;
    B.realName = B.name;
    B.storedDna = { realName: B.realName, bloodType: (L as Human).bloodType, species: (L as Human).species?.id };
    B.container = this;
    if (L instanceof Human) {
      const newbrain = L.contents.find((c): c is Brain => c instanceof Brain) ?? null;
      if (newbrain) {
        newbrain.forceMove(this);
        this.brain = newbrain;
      }
    }
    if (!this.brain) {
      this.brain = world.spawn<Brain>("/obj/item/organ/brain", this);
      this.brain.name = `${L.realName || L.name}'s brain`;
    }
    this.name = `${this.initialName()}: ${B.realName}`;
    this.updateIcon();
  }

  /** replacement_ai_name() */
  replacementAiName() {
    return this.brainmob?.name ?? this.name;
  }

  override empAct(severity: number) {
    super.empAct(severity);
    const B = this.brainmob;
    if (!B || this.loc?.isType("/mob/living/silicon/robot")) return;
    if (severity === 1) B.empDamage = Math.min(B.empDamage + rand(20, 30), 30);
    else if (severity === 2) B.empDamage = Math.min(B.empDamage + rand(10, 20), 30);
    else B.empDamage = Math.min(B.empDamage + rand(0, 10), 30);
    B.emote("alarm");
  }

  override destroy() {
    const borg = this.loc as (Item & { mmi?: unknown }) | null;
    if (borg?.isType("/mob/living/silicon/robot") && borg.mmi === this) borg.mmi = null;
    this.brainmob?.qdel();
    this.brainmob = null;
    this.brain?.qdel();
    this.brain = null;
    this.mecha = null;
    this.radio?.qdel();
    this.radio = null;
    super.destroy();
  }

  /** deconstruct(): the brain comes out first */
  override deconstruct() {
    if (this.brain) this.ejectBrain(null);
    this.qdel();
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`<span class='notice'>There is a switch to toggle the radio system ${this.radio?.on ? "off" : "on"}.${this.brain ? ` It is currently being covered by ${e(this.brain.name)}.` : ""}</span>`);
    const B = this.brainmob;
    if (B) {
      if ((!B.client && !ghostOf(B)) || B.stat === Stat.Dead) l.push("<span class='warning'>The MMI indicates the brain is completely unresponsive.</span>");
      else if (!B.client) l.push("<span class='warning'>The MMI indicates the brain is currently inactive; it might change.</span>");
      else l.push("<span class='notice'>The MMI indicates the brain is active.</span>");
    }
    return l;
  }

  /** relaymove(): an MMI doesn't complain that it can't move */
  relaymove() {
    return 500;
  }
}

/** /obj/item/mmi/syndie: Syndicate laws that override the core's */
export class SyndieMMI extends MMI {
  override type = "/obj/item/mmi/syndie";
  override overridesAicoreLaws = true;
  override initialize() {
    super.initialize();
    this.laws = AiLaws.create("/datum/ai_laws/syndicate_override");
    if (this.radio) this.radio.on = false;
  }
}

// Toggle Listening: the brain in an MMI turns its radio's speaker on and off
addVerb({ name: "mmi_toggle_listening", label: "Toggle Listening", category: "MMI", available: (p) => p.mob instanceof BrainMob && p.mob.container instanceof MMI, run: (p) => {
  const B = p.mob as BrainMob;
  const mmi = B.container as MMI;
  if (B.stat) B.toChat("<span class='warning'>Can't do that while incapacitated or dead!</span>");
  if (!mmi.radio?.on) return B.toChat("<span class='warning'>Your radio is disabled!</span>");
  mmi.radio.listening = !mmi.radio.listening;
  B.toChat(`<span class='notice'>Radio is ${mmi.radio.listening ? "now" : "no longer"} receiving broadcast.</span>`);
} });

// ---- the positronic brain ----

/** GLOB.posibrain_notify_cooldown */
let posibrainNotifyCooldown = 0;

/** /obj/item/mmi/posibrain */
export class Posibrain extends MMI {
  override type = "/obj/item/mmi/posibrain";
  nextAsk = 0;
  /** askDelay: a minute between calls for a ghost */
  askDelay = 60000;
  searching = false;
  override braintype = "Android";
  /** autoping: it calls for a ghost as soon as it is made */
  autoping = true;
  beginActivationMessage = "<span class='notice'>You carefully locate the manual activation switch and start the positronic brain's boot process.</span>";
  successMessage = "<span class='notice'>The positronic brain pings, and its lights start flashing. Success!</span>";
  failMessage = "<span class='notice'>The positronic brain buzzes quietly, and the golden lights fade away. Perhaps you could try again?</span>";
  newRole = "Positronic Brain";
  welcomeMessage = "<span class='warning'>ALL PAST LIVES ARE FORGOTTEN.</span>\n<b>You are a positronic brain, brought into existence aboard Space Station 13.\nAs a synthetic intelligence, you answer to all crewmembers and the AI.\nRemember, the purpose of your existence is to serve the crew and the station. Above all else, do no harm.</b>";
  newMobMessage = "<span class='notice'>The positronic brain chimes quietly.</span>";
  deadMessage = "<span class='deadsay'>It appears to be completely inactive. The reset light is blinking.</span>";
  rechargeMessage = "<span class='warning'>The positronic brain isn't ready to activate again yet! Give it some time to recharge.</span>";
  /** possible_names: when empty, the global positronic brain names */
  possibleNames: string[] = [];

  override initialize() {
    super.initialize();
    const B = world.spawn<BrainMob>("/mob/living/brain", this);
    this.brainmob = B;
    const newName = this.possibleNames.length ? pick(this.possibleNames) : pick(namesFile("posibrain"));
    B.name = `${newName}-${rand(100, 999)}`;
    B.realName = B.name;
    B.container = this;
    if (this.autoping) this.pingGhosts("created", true);
    this.updateIcon();
  }

  /** ping_ghosts() */
  pingGhosts(msg: string, newlymade: boolean) {
    if (!newlymade && posibrainNotifyCooldown > world.time) return;
    const area = this.getTurf()?.area.name ?? "an unknown location";
    notifyGhosts(`${e(this.name)} ${msg} in ${e(area)}!`, {
      sound: newlymade ? undefined : "sound/effects/ghost2.ogg",
      volume: 75,
      enterLink: `<a href='#' data-action='ui' data-ui='posibrain' data-act='activate' data-brain='${this.id}'>(Click to enter)</a>`,
      source: this,
      action: "attack",
      ignoreKey: "posibrain",
    });
    if (!newlymade) posibrainNotifyCooldown = world.time + this.askDelay;
  }

  override attackSelf(user: Mob) {
    if (!this.brainmob) this.brainmob = world.spawn<BrainMob>("/mob/living/brain", this);
    if (this.isOccupied()) return user.toChat(`<span class='warning'>This ${e(this.name)} is already active!</span>`);
    if (this.nextAsk > world.time) return user.toChat(this.rechargeMessage);
    // Start the process of requesting a new ghost
    user.toChat(this.beginActivationMessage);
    this.pingGhosts("requested", false);
    this.nextAsk = world.time + this.askDelay;
    this.searching = true;
    this.updateIcon();
    this.addTimer(() => this.checkSuccess(), this.askDelay);
  }

  /** check_success() */
  checkSuccess() {
    this.searching = false;
    this.updateIcon();
    const B = this.brainmob;
    if (!B || B.destroyed) return;
    if (B.client) {
      this.visibleMessage(this.successMessage);
      this.playSound("sound/machines/ping.ogg", 15, true);
    } else this.visibleMessage(this.failMessage);
  }

  override attackGhost(user: Mob) {
    void this.activate(user);
    return true;
  }

  /** is_occupied() */
  isOccupied() {
    if (this.brainmob?.userkey) return true;
    const R = this.loc as (Item & { mmi?: unknown }) | null;
    return !!R?.isType("/mob/living/silicon/robot") && R.mmi === this;
  }

  /** activate(): the ghost notification link, or a ghost clicking the brain */
  async activate(user: Mob) {
    const B = this.brainmob;
    if (!B || B.destroyed || this.destroyed || user.destroyed) return;
    if (this.isOccupied() || user.client?.isRoleBanned(SpecialRole.Posibrain)) return;
    // Those who suicided are out for good
    if ((user as Living).suiciding || (user instanceof Observer && (user.body as Living | null)?.suiciding)) {
      user.toChat(`<span class='warning'>${e(this.name)} fizzles slightly. Sadly it doesn't take those who suicided!</span>`);
      return;
    }
    const posiAsk = await prompts.alert(user, `Become a ${this.name}? (Warning, You can no longer be cloned, and all past lives will be forgotten!)`, "Are you positive?", ["Yes", "No"]);
    if (posiAsk !== "Yes" || this.destroyed) return;
    // Clear the suicide status if the old occupant suicided
    if (B.suiciding) B.suiciding = false;
    this.transferPersonality(user);
  }

  /** transfer_identity(): a human turned into a positronic brain keeps their name but loses their past */
  override transferIdentity(C: Living) {
    const B = this.brainmob ?? (this.brainmob = world.spawn<BrainMob>("/mob/living/brain", this));
    this.name = `${this.initialName()} (${C.name})`;
    B.name = C.realName || C.name;
    B.realName = B.name;
    B.storedDna = { realName: B.realName, bloodType: (C as Human).bloodType, species: (C as Human).species?.id };
    B.timeOfHostDeath = C.timeOfDeath;
    B.stat = Stat.Conscious;
    transferMind(C, B);
    world.events.emit("removeAllAntag", B);
    B.mind?.wipeMemory();
    this.updateIcon();
  }

  /** transfer_personality(): a ghost (or anyone) takes the brain over */
  transferPersonality(candidate: Mob): boolean {
    const B = this.brainmob;
    if (!B || B.destroyed) return false;
    // Two ghosts can get the link for the same brain
    if (this.isOccupied()) {
      candidate.toChat(`<span class='warning'>This ${e(this.name)} was taken over before you could get to it! Perhaps it might be available later?</span>`);
      return false;
    }
    if (candidate instanceof Observer) {
      const p = candidate.client;
      if (!p) return false;
      B.userkey = p.userkey;
      p.setMob(B);
      candidate.qdel();
    } else if (!transferMind(candidate, B)) B.userkey = candidate.userkey;
    this.name = `${this.initialName()} (${B.name})`;
    B.toChat(this.welcomeMessage.replace(/\n/g, "<br>"));
    B.stat = Stat.Conscious;
    this.visibleMessage(this.newMobMessage);
    this.checkSuccess();
    return true;
  }

  override examine(user: Mob) {
    const l = Item.prototype.examine.call(this, user);
    const B = this.brainmob;
    if (B && B.userkey) {
      if (B.stat === Stat.Conscious && !B.client) l.push("It appears to be in stand-by mode.");
      else if (B.stat === Stat.Dead) l.push("<span class='deadsay'>It appears to be completely inactive.</span>");
    } else l.push(this.deadMessage);
    return l;
  }

  /** Positronic brains take no brains */
  override attackBy(_O: Item, _user: Mob) {
    return true;
  }

  override updateIconState() {
    const base = String(initial(this.type, "iconState") ?? "posibrain");
    if (this.searching) this.iconState = `${base}-searching`;
    else if (this.brainmob?.userkey) this.iconState = `${base}-occupied`;
    else this.iconState = base;
  }
  override buildOverlays() {
    return Item.prototype.buildOverlays.call(this);
  }
}

registerUI("posibrain", (p, action, params) => {
  const b = world.get(Number(params.brain));
  if (action !== "activate" || !(b instanceof Posibrain) || !(p.mob instanceof Observer)) return;
  void b.activate(p.mob);
});

registerType("/obj/item/mmi", MMI);
registerType("/obj/item/mmi/syndie", SyndieMMI);
registerType("/obj/item/mmi/posibrain", Posibrain);
