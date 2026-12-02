// Bot construction (mob/living/simple_animal/bot/construction.dm) and the items that start each assembly: a bucket
// and a proximity sensor (cleanbot), a toolbox and ten floor tiles (floorbot), a first aid kit and a robot arm
// (medibot), a security helmet and a signaler (securitron, in clothing), a fire extinguisher and a robot arm
// (firebot, in the extinguisher), a clown box and a robot arm (honkbot), and a robot frame and a sheet of metal
// (ED-209, in silicon/assembly). A pen names the bot.
import { world } from "../../../engine/world";
import { escapeHtml as e, type Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { NODROP } from "../../../engine/mob";
import { registerType } from "../../../engine/registry";
import { Stack } from "../../items/items";
import { prompts } from "../../input";
import { spawnMedbot, type Medbot } from "./medbot";
import { spawnFloorbot } from "./floorbot";
import { spawnED209 } from "./ed209";
import type { Bot } from "./bot";
import type { Secbot } from "./secbot";
import type { Honkbot } from "./honkbot";

export const ASSEMBLY_FIRST_STEP = 0, ASSEMBLY_SECOND_STEP = 1, ASSEMBLY_THIRD_STEP = 2, ASSEMBLY_FOURTH_STEP = 3, ASSEMBLY_FIFTH_STEP = 4;

const isRobotArm = (I: Item) => I.isType("/obj/item/bodypart/l_arm/robot") || I.isType("/obj/item/bodypart/r_arm/robot");
const isRobotLeg = (I: Item) => I.isType("/obj/item/bodypart/l_leg/robot") || I.isType("/obj/item/bodypart/r_leg/robot");
const isProx = (I: Item) => I.isType("/obj/item/assembly/prox_sensor");

/** temporarilyRemoveItemFromInventory(): out of the user's hands, unless it's stuck there */
function takeFrom(user: Mob, I: Item): boolean {
  if (user.isHolding(I)) {
    if (I.itemFlags & NODROP) return false;
    user.unequip(I, true);
  }
  return true;
}

export class BotAssembly extends Item {
  override type = "/obj/item/bot_assembly";
  createdName = "";
  buildStep = ASSEMBLY_FIRST_STEP;
  robotArm = "/obj/item/bodypart/r_arm/robot";

  override attackBy(I: Item, user: Mob) {
    if (I.isType("/obj/item/pen")) {
      void this.renameBot(user);
      return true;
    }
    return super.attackBy(I, user);
  }
  /** rename_bot() */
  async renameBot(user: Mob) {
    const t = (await prompts.text(user, this.name, "Enter new robot name", 42))?.replace(/[<>]/g, "").trim();
    if (!t) return;
    if (!user.adjacent(this) && this.loc !== user) return;
    this.createdName = t;
  }
  /** can_finish_build() */
  canFinishBuild(I: Item, user: Mob) {
    if (this.loc?.isType("/obj/item/storage/backpack")) {
      user.toChat(`<span class='warning'>You must take ${e(this.name)} out of ${e(this.loc.name)} first!</span>`);
      return false;
    }
    if (!I || !user || !takeFrom(user, I)) return false;
    return true;
  }
  dropLocation(): Atom | null {
    return this.getTurf();
  }
}

export class CleanbotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/cleanbot";
  override createdName = "Cleanbot";
  override attackBy(W: Item, user: Mob) {
    if (super.attackBy(W, user) && W.isType("/obj/item/pen")) return true;
    if (isRobotArm(W)) {
      if (!this.canFinishBuild(W, user)) return true;
      const A = world.spawn<Bot>("/mob/living/simple_animal/bot/cleanbot", this.dropLocation());
      A.name = this.createdName;
      A.robotArm = W.type;
      user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}. Beep boop!</span>`);
      W.qdel();
      this.qdel();
    }
    return true;
  }
}

export class ED209Assembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/ed209";
  // So a unique securitron keeps its name
  override createdName = "ED-209 Security Robot";
  lasercolor = "";
  vestType = "/obj/item/clothing/suit/armor/vest";
  private setState(state: string) {
    this.itemState = state;
    this.iconState = state;
  }
  override attackBy(W: Item, user: Mob) {
    if (super.attackBy(W, user) && W.isType("/obj/item/pen")) return true;
    switch (this.buildStep) {
      case ASSEMBLY_FIRST_STEP:
      case ASSEMBLY_SECOND_STEP:
        if (isRobotLeg(W)) {
          if (!takeFrom(user, W)) return true;
          user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
          W.qdel();
          this.name = "legs/frame assembly";
          this.setState(this.buildStep === ASSEMBLY_FIRST_STEP ? "ed209_leg" : "ed209_legs");
          this.buildStep++;
        }
        break;
      case ASSEMBLY_THIRD_STEP: {
        let newcolor = "";
        if (W.isType("/obj/item/clothing/suit/redtag")) newcolor = "r";
        else if (W.isType("/obj/item/clothing/suit/bluetag")) newcolor = "b";
        if (newcolor || W.isType("/obj/item/clothing/suit/armor/vest")) {
          if (!takeFrom(user, W)) return true;
          this.lasercolor = newcolor;
          this.vestType = W.type;
          user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
          W.qdel();
          this.name = "vest/legs/frame assembly";
          this.setState(`${this.lasercolor}ed209_shell`);
          this.buildStep++;
        }
        break;
      }
      case ASSEMBLY_FOURTH_STEP:
        if (W.isTool("welder")) {
          void W.useTool(this, user, 0, 40).then((ok) => {
            if (!ok || this.buildStep !== ASSEMBLY_FOURTH_STEP) return;
            this.name = "shielded frame assembly";
            user.toChat(`<span class='notice'>You weld the vest to ${e(this.name)}.</span>`);
            this.buildStep++;
          });
        }
        break;
      case ASSEMBLY_FIFTH_STEP: {
        const helmet = this.lasercolor === "b" ? "/obj/item/clothing/head/helmet/bluetaghelm" : this.lasercolor === "r" ? "/obj/item/clothing/head/helmet/redtaghelm" : "/obj/item/clothing/head/helmet";
        if (!W.isType(helmet)) return true;
        if (!takeFrom(user, W)) return true;
        user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
        W.qdel();
        this.name = "covered and shielded frame assembly";
        this.setState(`${this.lasercolor}ed209_hat`);
        this.buildStep++;
        break;
      }
      case 5:
        if (isProx(W)) {
          if (!takeFrom(user, W)) return true;
          this.buildStep++;
          user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
          W.qdel();
          this.name = "covered, shielded and sensored frame assembly";
          this.setState(`${this.lasercolor}ed209_prox`);
        }
        break;
      case 6:
        if (W.isType("/obj/item/stack/cable_coil") && W instanceof Stack) {
          if (W.amount < 1) return void user.toChat("<span class='warning'>You need one length of cable to wire the ED-209!</span>"), true;
          user.toChat(`<span class='notice'>You start to wire ${e(this.name)}...</span>`);
          void user.doAfter(40, this).then((ok) => {
            if (!ok || W.amount < 1 || this.buildStep !== 6) return;
            W.use(1);
            user.toChat(`<span class='notice'>You wire ${e(this.name)}.</span>`);
            this.name = "wired ED-209 assembly";
            this.buildStep++;
          });
        }
        break;
      case 7: {
        const gun = this.lasercolor === "b" ? "/obj/item/gun/energy/laser/bluetag" : this.lasercolor === "r" ? "/obj/item/gun/energy/laser/redtag" : this.lasercolor === "" ? "/obj/item/gun/energy/e_gun/dragnet" : null;
        if (!gun || !W.isType(gun)) return true;
        if (!takeFrom(user, W)) return true;
        this.name = `${W.name} ED-209 assembly`;
        user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
        this.setState(`${this.lasercolor}ed209_taser`);
        W.qdel();
        this.buildStep++;
        break;
      }
      case 8:
        if (W.isTool("screwdriver")) {
          user.toChat("<span class='notice'>You start attaching the gun to the frame...</span>");
          void W.useTool(this, user, 40, 100).then((ok) => {
            if (!ok || this.buildStep !== 8) return;
            this.name = `armed ${this.name}`;
            user.toChat("<span class='notice'>The gun is now securely fastened to the frame.</span>");
            this.buildStep++;
          });
        }
        break;
      case 9:
        if (W.isType("/obj/item/stock_parts/cell")) {
          if (!this.canFinishBuild(W, user)) return true;
          const B = spawnED209(this.dropLocation(), this.createdName, this.lasercolor);
          user.toChat("<span class='notice'>You complete the ED-209.</span>");
          B.cellType = W.type;
          W.qdel();
          B.vestType = this.vestType;
          this.qdel();
        }
        break;
    }
    return true;
  }
}

export class FloorbotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/floorbot";
  override createdName = "Floorbot";
  toolbox = "/obj/item/storage/toolbox/mechanical";
  /** Blank for blue, r for red, y for yellow and so on */
  toolboxColor = "";
  override initialize() {
    super.initialize();
    this.updateIcon();
  }
  override updateIconState() {
    if (this.buildStep === ASSEMBLY_FIRST_STEP) {
      this.desc = "It's a toolbox with tiles sticking out the top.";
      this.name = "tiles and toolbox";
      this.iconState = `${this.toolboxColor}toolbox_tiles`;
    } else if (this.buildStep === ASSEMBLY_SECOND_STEP) {
      this.desc = "It's a toolbox with tiles sticking out the top and a sensor attached.";
      this.name = "incomplete floorbot assembly";
      this.iconState = `${this.toolboxColor}toolbox_tiles_sensor`;
    }
  }
  override attackBy(W: Item, user: Mob) {
    if (super.attackBy(W, user) && W.isType("/obj/item/pen")) return true;
    if (this.buildStep === ASSEMBLY_FIRST_STEP) {
      if (isProx(W)) {
        if (!takeFrom(user, W)) return true;
        user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
        W.qdel();
        this.buildStep++;
        this.updateIcon();
      }
    } else if (this.buildStep === ASSEMBLY_SECOND_STEP) {
      if (isRobotArm(W)) {
        if (!this.canFinishBuild(W, user)) return true;
        const A = spawnFloorbot(this.dropLocation(), this.toolboxColor);
        A.name = this.createdName;
        A.robotArm = W.type;
        A.toolbox = this.toolbox;
        user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}. Boop beep!</span>`);
        W.qdel();
        this.qdel();
      }
    }
    return true;
  }
}

export class MedbotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/medbot";
  // So a unique medibot keeps its name
  override createdName = "Medibot";
  /** As the medibot's: "tox", "ointment" and so on */
  skin: string | null = null;
  healthanalyzer = "/obj/item/healthanalyzer";
  firstaid = "/obj/item/storage/firstaid";
  /** set_skin() */
  setSkin(skin: string | null) {
    this.skin = skin;
    if (skin) this.addOverlay({ icon: "icons/mob/aibots", state: `kit_skin_${skin}` });
  }
  override attackBy(W: Item, user: Mob) {
    if (super.attackBy(W, user) && W.isType("/obj/item/pen")) return true;
    if (this.buildStep === ASSEMBLY_FIRST_STEP) {
      if (W.isType("/obj/item/healthanalyzer")) {
        if (!takeFrom(user, W)) return true;
        this.healthanalyzer = W.type;
        user.toChat(`<span class='notice'>You add ${e(W.name)} to ${e(this.name)}.</span>`);
        W.qdel();
        this.name = "first aid/robot arm/health analyzer assembly";
        this.addOverlay({ icon: "icons/mob/aibots", state: "na_scanner" });
        this.buildStep++;
      }
    } else if (this.buildStep === ASSEMBLY_SECOND_STEP) {
      if (isProx(W)) {
        if (!this.canFinishBuild(W, user)) return true;
        W.qdel();
        const S: Medbot = spawnMedbot(this.dropLocation(), this.skin);
        user.toChat("<span class='notice'>You complete the Medbot. Beep boop!</span>");
        S.name = this.createdName;
        S.firstaid = this.firstaid;
        S.robotArm = this.robotArm;
        S.healthanalyzer = this.healthanalyzer;
        S.updateIcon();
        this.qdel();
      }
    }
    return true;
  }
}

export class HonkbotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/honkbot";
  override createdName = "Honkbot";
  override attackBy(I: Item, user: Mob) {
    if (super.attackBy(I, user) && I.isType("/obj/item/pen")) return true;
    if (this.buildStep === ASSEMBLY_FIRST_STEP) {
      if (isProx(I)) {
        if (!takeFrom(user, I)) return true;
        user.toChat(`<span class='notice'>You add the ${e(I.name)} to ${e(this.name)}!</span>`);
        this.iconState = "honkbot_proxy";
        this.name = "incomplete Honkbot assembly";
        I.qdel();
        this.buildStep++;
      }
    } else if (this.buildStep === ASSEMBLY_SECOND_STEP) {
      if (I.isType("/obj/item/bikehorn")) {
        if (!this.canFinishBuild(I, user)) return true;
        user.toChat(`<span class='notice'>You add the ${e(I.name)} to ${e(this.name)}! Honk!</span>`);
        const S = world.spawn<Honkbot>("/mob/living/simple_animal/bot/honkbot", this.dropLocation());
        S.name = this.createdName;
        // Only long enough to hear the first ping
        S.spamFlag = true;
        S.addTimer(() => S.reactPing(), 5);
        S.bikehorn = I.type;
        I.qdel();
        this.qdel();
      }
    }
    return true;
  }
}

export class SecbotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/secbot";
  // So a unique securitron keeps its name
  override createdName = "Securitron";
  /** Energy swords attached, for General Beepsky */
  swordamt = 0;
  toyswordamt = 0;
  override attackBy(I: Item, user: Mob) {
    if (super.attackBy(I, user) && I.isType("/obj/item/pen")) return true;
    const Tsec = this.dropLocation();
    const hole = { icon: "icons/mob/aibots", state: "hs_hole" };
    const eye = { icon: "icons/mob/aibots", state: "hs_eye" };
    const arm = { icon: "icons/mob/aibots", state: "hs_arm" };
    switch (this.buildStep) {
      case ASSEMBLY_FIRST_STEP:
        if (I.isTool("welder")) {
          void I.useTool(this, user, 0, 40).then((ok) => {
            if (!ok || this.buildStep !== ASSEMBLY_FIRST_STEP) return;
            this.addOverlay(hole);
            user.toChat(`<span class='notice'>You weld a hole in ${e(this.name)}!</span>`);
            this.buildStep++;
          });
        } else if (I.isTool("screwdriver")) {
          // Take it apart
          world.spawn("/obj/item/assembly/signaler", Tsec);
          world.spawn("/obj/item/clothing/head/helmet/sec", Tsec);
          user.toChat("<span class='notice'>You disconnect the signaler from the helmet.</span>");
          this.qdel();
        }
        break;
      case ASSEMBLY_SECOND_STEP:
        if (isProx(I)) {
          if (!takeFrom(user, I)) return true;
          user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}!</span>`);
          this.addOverlay(eye);
          this.name = "helmet/signaler/prox sensor assembly";
          I.qdel();
          this.buildStep++;
        } else if (I.isTool("welder")) {
          void I.useTool(this, user, 0, 40).then((ok) => {
            if (!ok || this.buildStep !== ASSEMBLY_SECOND_STEP) return;
            this.cutOverlay(hole);
            user.toChat(`<span class='notice'>You weld the hole in ${e(this.name)} shut!</span>`);
            this.buildStep--;
          });
        }
        break;
      case ASSEMBLY_THIRD_STEP:
        if (isRobotArm(I)) {
          if (!takeFrom(user, I)) return true;
          user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(this.name)}!</span>`);
          this.name = "helmet/signaler/prox sensor/robot arm assembly";
          this.addOverlay(arm);
          this.robotArm = I.type;
          I.qdel();
          this.buildStep++;
        } else if (I.isTool("screwdriver")) {
          this.cutOverlay(eye);
          world.spawn("/obj/item/assembly/prox_sensor", Tsec);
          user.toChat(`<span class='notice'>You detach the proximity sensor from ${e(this.name)}.</span>`);
          this.buildStep--;
        }
        break;
      case ASSEMBLY_FOURTH_STEP:
        if (I.isType("/obj/item/melee/baton")) {
          if (!this.canFinishBuild(I, user)) return true;
          user.toChat("<span class='notice'>You complete the Securitron! Beep boop.</span>");
          const S = world.spawn<Secbot>("/mob/living/simple_animal/bot/secbot", Tsec);
          S.name = this.createdName;
          S.batonType = I.type;
          S.robotArm = this.robotArm;
          I.qdel();
          this.qdel();
        }
        if (I.isTool("wrench")) {
          user.toChat(`You adjust ${e(this.name)}'s arm slots to mount extra weapons`);
          this.buildStep++;
          return true;
        }
        if (I.isType("/obj/item/toy/sword")) {
          if (this.toyswordamt < 3 && this.swordamt <= 0) {
            if (!takeFrom(user, I)) return true;
            this.createdName = "General Beepsky";
            this.name = "helmet/signaler/prox sensor/robot arm/toy sword assembly";
            this.iconState = "grievous_assembly";
            user.toChat(`<span class='notice'>You superglue ${e(I.name)} onto one of ${e(this.name)}'s arm slots.</span>`);
            I.qdel();
            this.toyswordamt++;
          } else {
            if (!this.canFinishBuild(I, user)) return true;
            user.toChat("<span class='notice'>You complete the Securitron!...Something seems a bit wrong with it..?</span>");
            const S = world.spawn<Secbot>("/mob/living/simple_animal/bot/secbot/grievous/toy", Tsec);
            S.name = this.createdName;
            S.robotArm = this.robotArm;
            I.qdel();
            this.qdel();
          }
        } else if (I.isTool("screwdriver")) {
          this.cutOverlay(arm);
          const droppedArm = world.spawn<Item>(this.robotArm, Tsec);
          user.toChat(`<span class='notice'>You remove ${e(droppedArm.name)} from ${e(this.name)}.</span>`);
          this.buildStep--;
          if (this.toyswordamt > 0) {
            this.toyswordamt = 0;
            this.iconState = "helmet_signaler";
            user.toChat(`<span class='notice'>The superglue binding ${e(this.name)}'s toy swords to its chassis snaps!</span>`);
            // The original zeroes the count first, so no swords come back
            for (let i = 1; i <= this.toyswordamt; i++) world.spawn("/obj/item/toy/sword", Tsec);
          }
        }
        break;
      case ASSEMBLY_FIFTH_STEP:
        if (I.isType("/obj/item/melee/transforming/energy/sword/saber")) {
          if (this.swordamt < 3) {
            if (!takeFrom(user, I)) return true;
            this.createdName = "General Beepsky";
            this.name = "helmet/signaler/prox sensor/robot arm/energy sword assembly";
            this.iconState = "grievous_assembly";
            user.toChat(`<span class='notice'>You bolt ${e(I.name)} onto one of ${e(this.name)}'s arm slots.</span>`);
            I.qdel();
            this.swordamt++;
          } else {
            if (!this.canFinishBuild(I, user)) return true;
            user.toChat("<span class='notice'>You complete the Securitron!...Something seems a bit wrong with it..?</span>");
            const S = world.spawn<Secbot>("/mob/living/simple_animal/bot/secbot/grievous", Tsec);
            S.name = this.createdName;
            S.robotArm = this.robotArm;
            I.qdel();
            this.qdel();
          }
        } else if (I.isTool("screwdriver")) {
          this.buildStep--;
          this.swordamt = 0;
          this.iconState = "helmet_signaler";
          user.toChat(`<span class='notice'>You unbolt ${e(this.name)}'s energy swords</span>`);
          // The original zeroes the count first, so no swords come back
          for (let i = 1; i <= this.swordamt; i++) world.spawn("/obj/item/melee/transforming/energy/sword/saber", Tsec);
        }
        break;
    }
    return true;
  }
}

export class FirebotAssembly extends BotAssembly {
  override type = "/obj/item/bot_assembly/firebot";
  override createdName = "Firebot";
  override attackBy(I: Item, user: Mob) {
    if (super.attackBy(I, user) && I.isType("/obj/item/pen")) return true;
    if (this.buildStep === ASSEMBLY_FIRST_STEP) {
      if (I.isType("/obj/item/clothing/head/hardhat/red")) {
        if (!takeFrom(user, I)) return true;
        user.toChat(`<span class='notice'>You add the ${e(I.name)} to ${e(this.name)}!</span>`);
        this.iconState = "firebot_helmet";
        this.desc = "An incomplete firebot assembly with a fire helmet.";
        I.qdel();
        this.buildStep++;
      }
    } else if (this.buildStep === ASSEMBLY_SECOND_STEP) {
      if (isProx(I)) {
        if (!this.canFinishBuild(I, user)) return true;
        user.toChat(`<span class='notice'>You add the ${e(I.name)} to ${e(this.name)}! Beep Boop!</span>`);
        const F = world.spawn<Bot>("/mob/living/simple_animal/bot/firebot", this.dropLocation());
        F.name = this.createdName;
        I.qdel();
        this.qdel();
      }
    }
    return true;
  }
}

// ---- the items that start each assembly ----

/** Swap the starting item for its assembly, in the user's hands */
function replaceWith(user: Mob, src: Item, assembly: BotAssembly) {
  if (user.isHolding(src)) user.unequip(src, true);
  src.qdel();
  user.putInHands(assembly);
}

world.events.on("itemUsedOn", (I: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (out.handled || !(target instanceof Item)) return;
  // reagent_containers/glass/bucket/attackby(): a proximity sensor makes a cleanbot assembly
  if (target.isType("/obj/item/reagent_containers/glass/bucket") && isProx(I)) {
    out.handled = true;
    user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(target.name)}.</span>`);
    if (user.isHolding(I)) user.unequip(I, true);
    I.qdel();
    replaceWith(user, target, world.spawn<BotAssembly>("/obj/item/bot_assembly/cleanbot", user.getTurf()));
    return;
  }
  // storage/toolbox/attackby(): ten plasteel tiles in an empty toolbox make a floorbot assembly
  if (target.isType("/obj/item/storage/toolbox") && I.isType("/obj/item/stack/tile/plasteel") && I instanceof Stack) {
    out.handled = true;
    const allowed = ["/obj/item/storage/toolbox/emergency", "/obj/item/storage/toolbox/electrical", "/obj/item/storage/toolbox/mechanical", "/obj/item/storage/toolbox/artistic", "/obj/item/storage/toolbox/syndicate"];
    if (!allowed.some((t) => target.isType(t)) && target.type !== "/obj/item/storage/toolbox") return;
    if (target.contents.length >= 1) return void user.toChat("<span class='warning'>They won't fit in, as there is already stuff inside!</span>");
    if (!I.use(10)) return void user.toChat("<span class='warning'>You need 10 floor tiles to start building a floorbot!</span>");
    const B = world.spawn<FloorbotAssembly>("/obj/item/bot_assembly/floorbot", user.getTurf());
    B.toolbox = target.type;
    const colors: Record<string, string> = { "/obj/item/storage/toolbox": "r", "/obj/item/storage/toolbox/emergency": "r", "/obj/item/storage/toolbox/electrical": "y", "/obj/item/storage/toolbox/artistic": "g", "/obj/item/storage/toolbox/syndicate": "s" };
    B.toolboxColor = colors[target.type] ?? "";
    B.updateIcon();
    user.toChat(`<span class='notice'>You add the tiles into the empty ${e(target.name)}. They protrude from the top.</span>`);
    replaceWith(user, target, B);
    return;
  }
  // storage/firstaid/attackby(): a robot arm on an empty kit makes a medibot assembly
  if (target.isType("/obj/item/storage/firstaid") && isRobotArm(I)) {
    out.handled = true;
    if (target.contents.length >= 1) return void user.toChat(`<span class='warning'>You need to empty ${e(target.name)} out first!</span>`);
    const A = world.spawn<MedbotAssembly>("/obj/item/bot_assembly/medbot", user.getTurf());
    if (target.isType("/obj/item/storage/firstaid/fire")) A.setSkin("ointment");
    else if (target.isType("/obj/item/storage/firstaid/toxin")) A.setSkin("tox");
    else if (target.isType("/obj/item/storage/firstaid/o2")) A.setSkin("o2");
    else if (target.isType("/obj/item/storage/firstaid/brute")) A.setSkin("brute");
    user.toChat(`<span class='notice'>You add ${e(I.name)} to ${e(target.name)}.</span>`);
    A.robotArm = I.type;
    A.firstaid = target.type;
    if (user.isHolding(I)) user.unequip(I, true);
    I.qdel();
    replaceWith(user, target, A);
    return;
  }
  // storage/box/clown/attackby(): a robot arm gives it wheels
  if (target.isType("/obj/item/storage/box/clown") && isRobotArm(I)) {
    out.handled = true;
    if (target.contents.length) return void user.toChat(`<span class='warning'>You need to empty ${e(target.name)} out first!</span>`);
    if (!takeFrom(user, I)) return;
    I.qdel();
    user.toChat(`<span class='notice'>You add some wheels to the ${e(target.name)}! You've got a honkbot assembly now! Honk!</span>`);
    replaceWith(user, target, world.spawn<BotAssembly>("/obj/item/bot_assembly/honkbot", user.getTurf()));
  }
});

registerType("/obj/item/bot_assembly", BotAssembly);
registerType("/obj/item/bot_assembly/cleanbot", CleanbotAssembly);
registerType("/obj/item/bot_assembly/ed209", ED209Assembly);
registerType("/obj/item/bot_assembly/floorbot", FloorbotAssembly);
registerType("/obj/item/bot_assembly/medbot", MedbotAssembly);
registerType("/obj/item/bot_assembly/honkbot", HonkbotAssembly);
registerType("/obj/item/bot_assembly/secbot", SecbotAssembly);
registerType("/obj/item/bot_assembly/firebot", FirebotAssembly);
