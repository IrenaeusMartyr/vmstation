// The cyborg endoskeleton (game/objects/items/robot/robot_parts.dm). Fitted with two robotic arms and legs, a wired
// robotic chest holding a power cell, and a robotic head with two flashes for eyes, it takes an MMI (or positronic
// brain) and boots into a cyborg, or takes an AI shell board and becomes a shell for the AI. A multitool opens the boot
// debug window: designation, master AI, law and AI sync ports, servo motors and the panel lock. A bare frame and a
// sheet of metal start an ED-209 instead.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { AI, Cyborg } from "../mobs/silicon";
import { Bodypart, RobotChest, RobotHead } from "../mobs/bodyparts";
import { MMI, Posibrain } from "./mmi";
import { DEFAULT_AI_LAWID } from "./laws";
import { selectActiveAi } from "./upload";
import { prompts } from "../input";
import { openUI, type UIHost } from "../ui";
import { log, LogCategory } from "../../log";
import { rejectBadName } from "../util";
import { SSblackbox, FeedbackType } from "../blackbox";

export { Posibrain };
const e = escapeHtml;


/** /obj/item/robot_suit */
export class RobotSuit extends Item implements UIHost {
  override type = "/obj/item/robot_suit";
  lArm: Bodypart | null = null;
  rArm: Bodypart | null = null;
  lLeg: Bodypart | null = null;
  rLeg: Bodypart | null = null;
  chest: RobotChest | null = null;
  head: RobotHead | null = null;
  /** created_name: the designation the cyborg will have */
  createdName = "";
  forcedAi: AI | null = null;
  locomotion = true;
  lawsync = true;
  aisync = true;
  panelLocked = true;
  uiKind = "browse";
  uiSize: [number, number] = [310, 220];

  override initialize() {
    super.initialize();
    this.updateIcon();
  }

  override buildOverlays() {
    const o = super.buildOverlays();
    for (const P of [this.lArm, this.rArm, this.chest, this.lLeg, this.rLeg, this.head]) if (P) o.push({ icon: this.icon, state: `${String(P.iconState)}+o` });
    return o;
  }

  /** check_completion() */
  /** check_completion(): counted as a frame built every time a complete one is checked */
  checkCompletion() {
    if (!(this.lArm && this.rArm && this.lLeg && this.rLeg && this.chest && this.head)) return false;
    SSblackbox.recordFeedback(FeedbackType.Amount, "cyborg_frames_built", 1);
    return true;
  }

  /** wrench_act(): an unused frame comes apart; its flashes are still good */
  override async wrenchAct(user: Mob, I: Item) {
    const T = this.getTurf();
    if (this.lLeg || this.rLeg || this.chest || this.lArm || this.rArm || this.head) {
      if (await I.useTool(this, user, 5, 50)) {
        for (const k of ["lLeg", "rLeg", "lArm", "rArm"] as const) {
          this[k]?.forceMove(T);
          this[k] = null;
        }
        if (this.chest) {
          this.chest.cell?.forceMove(T);
          this.chest.cell = null;
          this.chest.forceMove(T);
          world.spawn("/obj/item/stack/cable_coil", T, { amount: 1 });
          this.chest.wired = false;
          this.chest = null;
        }
        if (this.head) {
          this.head.forceMove(T);
          this.head.flash1?.forceMove(T);
          this.head.flash1 = null;
          this.head.flash2?.forceMove(T);
          this.head.flash2 = null;
          this.head = null;
        }
        user.toChat("<span class='notice'>You disassemble the cyborg shell.</span>");
      }
    } else user.toChat("<span class='notice'>There is nothing to remove from the endoskeleton.</span>");
    this.updateIcon();
    return true;
  }

  /** put_in_hand_or_drop() */
  putInHandOrDrop(user: Mob, I: Item) {
    if (!user.putInHands(I)) {
      I.forceMove(this.getTurf());
      return false;
    }
    return true;
  }

  /** screwdriver_act(): swaps the chest's cell for one held in the other hand */
  override screwdriverAct(user: Mob, _I: Item) {
    if (!this.chest) {
      user.toChat(`<span class='notice'>${e(this.name)} has no attached torso.</span>`);
      return true;
    }
    const tempCell = user.held.find((h) => h?.isType("/obj/item/stock_parts/cell")) ?? null;
    let swapFailed = false;
    if (!tempCell) swapFailed = true;
    else if (!user.transferItemTo(tempCell, this.chest)) {
      swapFailed = true;
      user.toChat(`<span class='warning'>${e(tempCell.name)} is stuck to your hand, you can't put it in ${e(this.name)}!</span>`);
    }
    const oldCell = this.chest.cell;
    // The chest's current cell comes out no matter what
    if (oldCell) this.putInHandOrDrop(user, oldCell);
    if (swapFailed) {
      if (oldCell) {
        user.toChat(`<span class='notice'>You remove ${e(oldCell.name)} from ${e(this.name)}.</span>`);
        this.chest.cell = null;
      } else user.toChat(`<span class='notice'>The power cell slot in ${e(this.name)}'s torso is empty.</span>`);
      return true;
    }
    user.toChat(`<span class='notice'>You ${oldCell ? `replace ${e(this.name)}'s ${e(oldCell.name)} with ${e(tempCell!.name)}` : `insert ${e(tempCell!.name)} into ${e(this.name)}`}.</span>`);
    this.chest.cell = tempCell;
    return true;
  }

  /** A robotic limb going into its socket */
  private fitLimb(W: Bodypart, user: Mob, slot: "lArm" | "rArm" | "lLeg" | "rLeg") {
    if (this[slot]) return true;
    if (!user.transferItemTo(W, this)) return true;
    // In case it is a dismembered robotic limb
    W.updateIcon();
    this[slot] = W;
    this.updateIcon();
    return true;
  }

  override async attackBy(W: Item, user: Mob): Promise<boolean> {
    if (W.isType("/obj/item/stack/sheet/metal")) {
      if (!this.lArm && !this.rArm && !this.lLeg && !this.rLeg && !this.chest && !this.head) {
        const M = W as Item & { use(n: number): boolean };
        if (M.use(1)) {
          const B = world.spawn<Item>("/obj/item/bot_assembly/ed209", this.getTurf());
          user.toChat("<span class='notice'>You arm the robot frame.</span>");
          const holdingThis = user.held.includes(this) && user.getActiveHeld() !== this;
          if (user.held.includes(this)) user.unequip(this, true);
          this.qdel();
          if (holdingThis) user.putInHands(B);
        } else user.toChat("<span class='warning'>You need one sheet of metal to start building ED-209!</span>");
      }
      return true;
    }
    if (W.isType("/obj/item/bodypart/l_leg/robot")) return this.fitLimb(W as Bodypart, user, "lLeg");
    if (W.isType("/obj/item/bodypart/r_leg/robot")) return this.fitLimb(W as Bodypart, user, "rLeg");
    if (W.isType("/obj/item/bodypart/l_arm/robot")) return this.fitLimb(W as Bodypart, user, "lArm");
    if (W.isType("/obj/item/bodypart/r_arm/robot")) return this.fitLimb(W as Bodypart, user, "rArm");
    if (W instanceof RobotChest) {
      const CH = W;
      if (this.chest) return true;
      if (CH.wired && CH.cell) {
        if (!user.transferItemTo(CH, this)) return true;
        CH.updateIcon();
        this.chest = CH;
        this.updateIcon();
      } else if (!CH.wired) user.toChat("<span class='warning'>You need to attach wires to it first!</span>");
      else user.toChat("<span class='warning'>You need to attach a cell to it first!</span>");
      return true;
    }
    if (W instanceof RobotHead) {
      const HD = W;
      if (HD.contents.some((X) => X.isType("/obj/item/organ"))) return user.toChat(`<span class='warning'>There are organs inside ${e(HD.name)}!</span>`), true;
      if (this.head) return true;
      if (HD.flash2 && HD.flash1) {
        if (!user.transferItemTo(HD, this)) return true;
        HD.updateIcon();
        this.head = HD;
        this.updateIcon();
      } else user.toChat("<span class='warning'>You need to attach a flash to it first!</span>");
      return true;
    }
    if (W.isTool("multitool")) {
      if (this.checkCompletion()) openUI(user, this);
      else user.toChat("<span class='warning'>The endoskeleton must be assembled before debugging can begin!</span>");
      return true;
    }
    if (W instanceof MMI) return this.insertMmi(W, user);
    if (W.isType("/obj/item/borg/upgrade/ai")) {
      if (!this.checkCompletion()) return true;
      if (!this.loc?.isTurf()) return user.toChat(`<span class='warning'>You cannot install${e(W.name)}, the frame has to be standing on the ground to be perfectly precise!</span>`), true;
      if (user.unequip(W) === null) return user.toChat(`<span class='warning'>${e(W.name)} is stuck to your hand!</span>`), true;
      W.qdel();
      const O = world.spawn<Cyborg>("/mob/living/silicon/robot/shell", this.getTurf());
      if (!this.aisync) {
        this.lawsync = false;
        O.connectedAi = null;
      } else {
        if (this.forcedAi) O.connectedAi = this.forcedAi;
        world.events.emit("notifyAiShell", O);
      }
      if (!this.lawsync) {
        O.lawupdate = false;
        O.makeLaws();
      }
      this.giveCell(O);
      O.locked = this.panelLocked;
      this.forceMove(O);
      O.robotSuit = this;
      if (!this.locomotion) {
        O.lockcharge = true;
        O.updateMobility();
      }
      log(LogCategory.Game, `${user.ckey} built an AI shell`);
      return true;
    }
    if (W.isType("/obj/item/pen")) {
      user.toChat(`<span class='warning'>You need to use a multitool to name ${e(this.name)}!</span>`);
      return true;
    }
    return super.attackBy(W, user);
  }

  /** The chest's cell becomes the cyborg's */
  private giveCell(O: Cyborg) {
    const cell = this.chest?.cell ?? null;
    O.cell?.qdel();
    O.cell = cell as Cyborg["cell"];
    if (cell) cell.forceMove(O);
    if (this.chest) this.chest.cell = null;
  }

  /** The MMI goes in last, and the brain in it becomes the cyborg */
  private insertMmi(M: MMI, user: Mob): boolean {
    if (!this.checkCompletion()) {
      user.toChat("<span class='warning'>The MMI must go in after everything else!</span>");
      return true;
    }
    if (!this.chest?.cell) return user.toChat("<span class='warning'>The endoskeleton still needs a power cell!</span>"), true;
    if (!this.loc?.isTurf()) return user.toChat(`<span class='warning'>You can't put ${e(M.name)} in, the frame has to be standing on the ground to be perfectly precise!</span>`), true;
    const BM = M.brainmob;
    if (!BM) return user.toChat(`<span class='warning'>Sticking an empty ${e(M.name)} into the frame would sort of defeat the purpose!</span>`), true;
    if (!BM.ckey) return user.toChat("<span class='warning'>The MMI indicates that their mind is completely unresponsive; there's no point!</span>"), true;
    // Braindead
    if (!BM.client) return user.toChat("<span class='warning'>The MMI indicates that their mind is currently inactive; it might change!</span>"), true;
    if (BM.stat === Stat.Dead || BM.suiciding || (M.brain && (M.brain.brainDeath || M.brain.suicided))) return user.toChat("<span class='warning'>Sticking a dead brain into the frame would sort of defeat the purpose!</span>"), true;
    if (M.brain?.failing) return user.toChat("<span class='warning'>The MMI indicates that the brain is damaged!</span>"), true;
    if (BM.client.roleBans.has("Cyborg") || this.destroyed || BM.destroyed || user.destroyed || M.destroyed || !user.adjacent(this)) {
      if (!M.destroyed) user.toChat(`<span class='warning'>This ${e(M.name)} does not seem to fit!</span>`);
      return true;
    }
    if (user.unequip(M) === null) return true;
    const T = this.getTurf()!;
    const p = BM.client;
    const O = world.spawn<Cyborg>("/mob/living/silicon/robot", T);
    if (BM.mind) BM.mind.transferTo(O, true);
    else p.setMob(O);
    let aisync = this.aisync;
    let lawsync = this.lawsync;
    // An MMI with its own lawset (a Syndicate MMI, a soul vessel) keeps it and stays unslaved
    if (M.laws.id !== DEFAULT_AI_LAWID) {
      aisync = lawsync = false;
      O.laws = M.laws;
    }
    O.customName = this.createdName;
    O.locked = this.panelLocked;
    if (!aisync) {
      lawsync = false;
      O.connectedAi = null;
    } else {
      O.connectedAi = this.forcedAi ?? [...world.mobs].filter((m): m is AI => m instanceof AI && m.stat !== Stat.Dead && !m.controlDisabled).sort((a, b) => a.connectedRobots.length - b.connectedRobots.length)[0] ?? null;
      if (O.connectedAi) O.connectedAi.toChat(`<br><br><span class='notice'>NOTICE - New cyborg connection detected: ${e(O.name)}</span><br>`);
    }
    if (!lawsync) {
      O.lawupdate = false;
      if (M.laws.id === DEFAULT_AI_LAWID) O.makeLaws();
    } else {
      O.lawupdate = true;
      O.lawsync();
    }
    // Antagonists who become cyborgs lose their antagonist status, and only Ratvar's laws keep a servant
    world.events.emit("removeAntagForBorging", O);
    if (M.laws.type !== "/datum/ai_laws/ratvar") world.events.emit("removeServantOfRatvar", O, true);
    this.giveCell(O);
    // The cyborg's own MMI makes way for the real one
    M.forceMove(O);
    if (O.mmi && O.mmi !== M) O.mmi.qdel();
    O.mmi = M;
    O.updateName();
    O.showLaws();
    if (O.isSpecialRole()) {
      O.toChat("<span class='userdanger'>You have been robotized!</span>");
      O.toChat("<span class='danger'>You must obey your silicon laws and master AI above all else. Your objectives will consider you to be dead.</span>");
    }
    SSblackbox.recordFeedback(FeedbackType.Amount, "cyborg_birth", 1);
    this.forceMove(O);
    O.robotSuit = this;
    if (!this.locomotion) {
      O.lockcharge = true;
      O.updateMobility();
      O.toChat("<span class='warning'>Error: Servo motors unresponsive.</span>");
    }
    world.events.emit("cyborgBuilt", O, M);
    log(LogCategory.Game, `${user.ckey} built cyborg ${O.name} for ${O.ckey}`);
    return true;
  }

  // ---- the boot debug window (Interact() and Topic()) ----
  uiTitle() {
    return "Cyborg Boot Debug";
  }
  uiData() {
    const a = (act: string, label: string) => `<a href='#' data-act='${act}' data-p='{}'>${label}</a>`;
    let t1 = `Designation: ${a("name", this.createdName ? e(this.createdName) : "Default Cyborg")}<br>\n`;
    t1 += `Master AI: ${a("master", this.forcedAi ? e(this.forcedAi.name) : "Automatic")}<br><br>\n`;
    t1 += `LawSync Port: ${a("law", this.lawsync ? "Open" : "Closed")}<br>\n`;
    t1 += `AI Connection Port: ${a("ai", this.aisync ? "Open" : "Closed")}<br>\n`;
    t1 += `Servo Motor Functions: ${a("loco", this.locomotion ? "Unlocked" : "Locked")}<br>\n`;
    t1 += `Panel Lock: ${a("panel", this.panelLocked ? "Engaged" : "Disengaged")}<br>\n`;
    return { html: t1 };
  }
  async uiAct(user: Mob, action: string) {
    if (user.incapacitated() || !user.adjacent(this)) return false;
    if (!user.getActiveHeld()?.isTool("multitool")) {
      user.toChat("<span class='warning'>You need a multitool!</span>");
      return false;
    }
    switch (action) {
      case "name": {
        const newName = rejectBadName(await prompts.text(user, "Cyborg Debug", "Enter new designation. Set to blank to reset to default.", 42));
        if (!user.adjacent(this) && this.loc !== user) return false;
        this.createdName = newName ?? "";
        break;
      }
      case "master":
        this.forcedAi = await selectActiveAi(user);
        if (!this.forcedAi) user.toChat("<span class='error'>No active AIs detected.</span>");
        break;
      case "law":
        this.lawsync = !this.lawsync;
        break;
      case "ai":
        this.aisync = !this.aisync;
        break;
      case "loco":
        this.locomotion = !this.locomotion;
        break;
      case "panel":
        this.panelLocked = !this.panelLocked;
        break;
      default:
        return false;
    }
    return true;
  }
}

/** /obj/item/robot_suit/prebuilt: a complete frame with a cell */
export class PrebuiltRobotSuit extends RobotSuit {
  override type = "/obj/item/robot_suit/prebuilt";
  override initialize() {
    this.lArm = world.spawn<Bodypart>("/obj/item/bodypart/l_arm/robot", this);
    this.rArm = world.spawn<Bodypart>("/obj/item/bodypart/r_arm/robot", this);
    this.lLeg = world.spawn<Bodypart>("/obj/item/bodypart/l_leg/robot", this);
    this.rLeg = world.spawn<Bodypart>("/obj/item/bodypart/r_leg/robot", this);
    this.head = world.spawn<RobotHead>("/obj/item/bodypart/head/robot", this);
    this.head.flash1 = world.spawn<Item>("/obj/item/assembly/flash/handheld", this.head);
    this.head.flash2 = world.spawn<Item>("/obj/item/assembly/flash/handheld", this.head);
    this.chest = world.spawn<RobotChest>("/obj/item/bodypart/chest/robot", this);
    this.chest.wired = true;
    this.chest.cell = world.spawn<Item>("/obj/item/stock_parts/cell/high/plus", this.chest);
    super.initialize();
  }
}

registerType("/obj/item/robot_suit", RobotSuit);
registerType("/obj/item/robot_suit/prebuilt", PrebuiltRobotSuit);
