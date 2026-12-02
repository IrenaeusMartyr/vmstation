// Building cyborgs. Ported (simplified) from modules/mob/living/silicon/robot/robot_parts.dm + posibrain.dm.
// robot suit + the six robot limbs + a power cell + an occupied positronic brain (or an MMI with a real
// brain in it, see medical/organs.ts) = a new cyborg.
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { initial } from "../../engine/typetree";
import { Observer } from "../mobs/observer";
import { AI, Cyborg, spawnSilicon } from "../mobs/silicon";
import { Cell } from "../combat/weapons";
import { MMI, Posibrain } from "./mmi";
import { DEFAULT_AI_LAWID } from "./laws";
export { Posibrain };
import { registerUI } from "../ui";
import { playersByCkey } from "../../net/room";
import { log, LogCategory } from "../../log";

const LIMBS = ["chest", "head", "l_arm", "r_arm", "l_leg", "r_leg"];

export class RobotSuit extends Item {
  override type = "/obj/item/robot_suit";
  limbs = new Set<string>();
  cell: Cell | null = null;

  limbOf(item: Item) {
    const m = item.type.match(/^\/obj\/item\/bodypart\/(\w+)\/robot/);
    return m && LIMBS.includes(m[1]) ? m[1] : null;
  }

  override attackBy(item: Item, user: Mob) {
    // a bare frame + a metal sheet = the start of an ED-209
    if (item.isType("/obj/item/stack/sheet/metal") && !this.limbs.size && !this.cell) {
      const st = item as Item & { use(n: number): boolean };
      if (!st.use(1)) return user.toChat("<span class='warning'>You need one sheet of metal to start building ED-209!</span>"), true;
      const t = this.getTurf();
      const held = user.isHolding(this);
      if (held) user.unequip(this, true);
      this.qdel();
      if (!t) return true;
      const a = world.spawn<Item>("/obj/item/bot_assembly/ed209", t);
      if (held) user.putInHands(a);
      user.toChat("<span class='notice'>You arm the robot frame.</span>");
      return true;
    }
    const limb = this.limbOf(item);
    if (limb) {
      if (this.limbs.has(limb)) return user.toChat("<span class='warning'>That part is already attached.</span>"), true;
      user.unequip(item);
      item.qdel();
      this.limbs.add(limb);
      user.toChat(`<span class='notice'>You attach the ${limb.replace("_", " ")}. (${this.limbs.size}/6)</span>`);
      return true;
    }
    if (item instanceof Cell && !this.cell) {
      if (!user.transferItemTo(item, this)) return true;
      this.cell = item;
      user.toChat("<span class='notice'>You put the power cell in the chest.</span>");
      return true;
    }
    // An AI shell board instead of a brain: a body for the AI to deploy into
    if (item.isType("/obj/item/borg/upgrade/ai")) {
      if (this.limbs.size < 6 || !this.cell) return user.toChat(`<span class='warning'>The frame isn't finished: ${[...LIMBS.filter((l) => !this.limbs.has(l)), ...(this.cell ? [] : ["a power cell"])].join(", ")} missing.</span>`), true;
      const t = this.loc?.isTurf() ? this.loc : null;
      if (!t) return user.toChat(`<span class='warning'>You cannot install ${escapeHtml(item.name)}, the frame has to be standing on the ground to be perfectly precise!</span>`), true;
      if (user.unequip(item) === null) return user.toChat(`<span class='warning'>${escapeHtml(item.name)} is stuck to your hand!</span>`), true;
      item.qdel();
      const borg = world.spawn<Cyborg>("/mob/living/silicon/robot/shell", t);
      borg.cell?.qdel();
      borg.cell = this.cell;
      this.cell.forceMove(borg);
      this.cell = null;
      const ai = [...world.mobs].find((m): m is AI => m instanceof AI && m.stat !== Stat.Dead);
      if (ai) {
        borg.laws = ai.laws.copy();
        borg.lawupdate = true;
      }
      log(LogCategory.Game, `${user.ckey} built an AI shell`);
      this.qdel();
      return true;
    }
    if (item instanceof MMI) {
      if (this.limbs.size < 6 || !this.cell) return user.toChat(`<span class='warning'>The frame isn't finished: ${[...LIMBS.filter((l) => !this.limbs.has(l)), ...(this.cell ? [] : ["a power cell"])].join(", ")} missing.</span>`), true;
      if (!this.loc?.isTurf()) return user.toChat(`<span class='warning'>You can't put ${escapeHtml(item.name)} in, the frame has to be standing on the ground to be perfectly precise!</span>`), true;
      const BM = item.brainmob;
      if (!BM) return user.toChat(`<span class='warning'>Sticking an empty ${escapeHtml(item.name)} into the frame would sort of defeat the purpose!</span>`), true;
      if (!BM.ckey) return user.toChat("<span class='warning'>The MMI indicates that their mind is completely unresponsive; there's no point!</span>"), true;
      // Braindead
      if (!BM.client) return user.toChat("<span class='warning'>The MMI indicates that their mind is currently inactive; it might change!</span>"), true;
      if (BM.stat === Stat.Dead || BM.suiciding || (item.brain && (item.brain.brainDeath || item.brain.suicided))) return user.toChat("<span class='warning'>Sticking a dead brain into the frame would sort of defeat the purpose!</span>"), true;
      if (item.brain?.failing) return user.toChat("<span class='warning'>The MMI indicates that the brain is damaged!</span>"), true;
      if (BM.client.roleBans.has("Cyborg") || !user.adjacent(this)) return user.toChat(`<span class='warning'>This ${escapeHtml(item.name)} does not seem to fit!</span>`), true;
      const p = BM.client;
      const t = this.getTurf() ?? user.getTurf();
      if (!t) return true;
      user.unequip(item);
      user.unequip(this, true);
      const borg = spawnSilicon(p, "Cyborg", t) as Cyborg;
      // The brain goes in with it, and the frame's own cell powers it (the nocell subtype)
      item.forceMove(borg);
      // The MMI the cyborg made for itself makes way for the real one
      borg.mmi?.qdel();
      borg.mmi = item;
      if (this.cell) {
        borg.cell?.qdel();
        borg.cell = this.cell;
        this.cell.forceMove(borg);
        this.cell = null;
      }
      // An MMI with its own lawset (a Syndicate MMI) keeps it and stays unslaved
      if (item.laws.id !== DEFAULT_AI_LAWID) {
        borg.laws = item.laws;
        borg.lawupdate = false;
        borg.connectedAi = null;
      } else {
        // Fresh borgs come slaved to the AI if there's one
        const ai = [...world.mobs].find((m): m is AI => m instanceof AI && m.stat !== Stat.Dead);
        if (ai) {
          borg.connectedAi = ai;
          borg.lawupdate = true;
          borg.lawsync();
          borg.showLaws();
        }
      }
      world.events.emit("cyborgBuilt", borg, item);
      log(LogCategory.Game, `${user.ckey} built cyborg ${borg.name} for ${p.ckey}`);
      this.qdel();
      return true;
    }
    return super.attackBy(item, user);
  }

  override examine(user: Mob) {
    const l = super.examine(user);
    l.push(`Parts: ${this.limbs.size}/6${this.cell ? ", cell installed" : ", no cell"}.`);
    return l;
  }
}

registerType("/obj/item/robot_suit", RobotSuit);
