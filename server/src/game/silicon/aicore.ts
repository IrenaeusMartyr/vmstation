// Building an AI core, and the intellicard. Ported from objects/structures/ai_core.dm and devices/aicard.dm.
// Frame -> circuit -> screw -> 5 cable -> brain (MMI or positronic) -> 2 reinforced glass -> screw = a new AI.
// An intellicard sucks a living AI out of its core (leaving a dead terminal) and can put it back in one later
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Structure } from "../objects/structures";
import { Observer } from "../mobs/observer";
import { AI, spawnSilicon } from "../mobs/silicon";
import { Posibrain } from "./assembly";
import { MMI } from "../medical/organs";
import { Stack } from "../items/items";
import { registerUI } from "../ui";
import { playersByCkey } from "../../net/room";
import { log, LogCategory } from "../../log";

export enum CoreState {
  Empty = 0,
  Circuit = 1,
  Screwed = 2,
  Cabled = 3,
  Glass = 4,
  AIReady = 5,
}

export class AICore extends Structure {
  override type = "/obj/structure/AIcore";
  state = CoreState.Empty;
  circuit: Item | null = null;
  brain: Item | null = null;
  battery = 200;
  override initialize() {
    super.initialize();
    if (this.isType("/obj/structure/AIcore/deactivated")) {
      this.state = CoreState.AIReady;
      this.anchored = true;
    }
    this.updateIcon();
  }
  override updateIconState() {
    this.iconState = ["0", "1", "2", this.brain ? "3b" : "3", "4", "ai-empty"][this.state];
  }
  override async attackBy(item: Item, user: Mob) {
    if (item.isTool("wrench") && this.state < CoreState.Glass) {
      this.anchored = !this.anchored;
      user.toChat(`<span class='notice'>You ${this.anchored ? "wrench" : "unwrench"} the frame.</span>`);
      return true;
    }
    switch (this.state) {
      case CoreState.Empty:
        if (item.isType("/obj/item/circuitboard/aicore")) {
          if (!user.transferItemTo(item, this)) return true;
          this.circuit = item;
          this.state = CoreState.Circuit;
          user.toChat("<span class='notice'>You place the circuit board inside the frame.</span>");
        } else if (item.isTool("welder") && !this.anchored) {
          user.toChat("<span class='notice'>You start to deconstruct the frame...</span>");
          if (!(await item.useTool(this, user, 20, 50)) || this.state !== CoreState.Empty) return true;
          world.spawn("/obj/item/stack/sheet/plasteel", this.getTurf(), { amount: 4 });
          this.qdel();
          return true;
        } else return super.attackBy(item, user);
        break;
      case CoreState.Circuit:
        if (item.isTool("screwdriver")) {
          this.state = CoreState.Screwed;
          user.toChat("<span class='notice'>You screw the circuit board into place.</span>");
        } else if (item.isTool("crowbar") && this.circuit) {
          this.circuit.forceMove(this.getTurf());
          this.circuit = null;
          this.state = CoreState.Empty;
          user.toChat("<span class='notice'>You remove the circuit board.</span>");
        } else return super.attackBy(item, user);
        break;
      case CoreState.Screwed:
        if (item.isTool("screwdriver")) {
          this.state = CoreState.Circuit;
          user.toChat("<span class='notice'>You unfasten the circuit board.</span>");
        } else if (item.isType("/obj/item/stack/cable_coil")) {
          const c = item as Stack;
          if (c.amount < 5) return user.toChat("<span class='warning'>You need five lengths of cable to wire the AI core!</span>"), true;
          user.toChat("<span class='notice'>You start to add cables to the frame...</span>");
          if (!(await user.doAfter(20, this)) || this.state !== CoreState.Screwed || !c.use(5)) return true;
          this.state = CoreState.Cabled;
          user.toChat("<span class='notice'>You add cables to the frame.</span>");
        } else return super.attackBy(item, user);
        break;
      case CoreState.Cabled:
        if (item.isTool("wirecutter") && !this.brain) {
          world.spawn("/obj/item/stack/cable_coil", this.getTurf(), { amount: 5 });
          this.state = CoreState.Screwed;
          user.toChat("<span class='notice'>You remove the cables.</span>");
        } else if (item.isType("/obj/item/stack/sheet/rglass")) {
          const g = item as Stack;
          if (g.amount < 2) return user.toChat("<span class='warning'>You need two sheets of reinforced glass to insert them into the AI core!</span>"), true;
          user.toChat("<span class='notice'>You start to put in the glass panel...</span>");
          if (!(await user.doAfter(20, this)) || this.state !== CoreState.Cabled || !g.use(2)) return true;
          this.state = CoreState.Glass;
          user.toChat("<span class='notice'>You put in the glass panel.</span>");
        } else if ((item instanceof MMI || item instanceof Posibrain) && !this.brain) {
          const ck = item instanceof Posibrain ? item.ghostCkey : item.brain?.ownerCkey ?? null;
          if (!ck) return user.toChat(`<span class='warning'>Sticking an inactive ${escapeHtml(item.name)} into the frame would sort of defeat the purpose.</span>`), true;
          if (!user.transferItemTo(item, this)) return true;
          this.brain = item;
          user.toChat(`<span class='notice'>You add ${escapeHtml(item.name)} to the frame.</span>`);
        } else if (item.isTool("crowbar") && this.brain) {
          this.brain.forceMove(this.getTurf());
          user.putInHands(this.brain);
          this.brain = null;
          user.toChat("<span class='notice'>You remove the brain.</span>");
        } else return super.attackBy(item, user);
        break;
      case CoreState.Glass:
        if (item.isTool("crowbar")) {
          world.spawn("/obj/item/stack/sheet/rglass", this.getTurf(), { amount: 2 });
          this.state = CoreState.Cabled;
          user.toChat("<span class='notice'>You remove the glass panel.</span>");
        } else if (item.isTool("screwdriver")) {
          user.toChat("<span class='notice'>You connect the monitor.</span>");
          if (this.brain) return this.finish(user), true;
          this.state = CoreState.AIReady;
        } else return super.attackBy(item, user);
        break;
      case CoreState.AIReady:
        if (item instanceof Intellicard) return item.transfer(this, user), true;
        if (item.isTool("screwdriver")) {
          this.state = CoreState.Glass;
          user.toChat("<span class='notice'>You disconnect the monitor.</span>");
        } else return super.attackBy(item, user);
        break;
    }
    this.updateIcon();
    return true;
  }
  /** A brain went in and the screen went on: boot the AI */
  finish(user: Mob) {
    const b = this.brain;
    const ck = b instanceof Posibrain ? b.ghostCkey : b instanceof MMI ? b.brain?.ownerCkey ?? null : null;
    const p = ck ? playersByCkey.get(ck) : undefined;
    const t = this.getTurf();
    if (!p || !t || (p.mob && !(p.mob instanceof Observer) && p.mob.stat !== Stat.Dead)) {
      this.state = CoreState.AIReady;
      this.updateIcon();
      return user.toChat("<span class='warning'>The brain doesn't respond. The core sits empty.</span>");
    }
    b?.qdel();
    const ai = spawnSilicon(p, "AI", t) as AI;
    ai.battery = this.battery;
    log(LogCategory.Game, `${user.ckey} built an AI core for ${p.ckey}`);
    this.qdel();
  }
}

export class Intellicard extends Item {
  override type = "/obj/item/aicard";
  ai: AI | null = null;
  flush = false;
  override updateIconState() {
    this.iconState = !this.ai ? "aicard" : this.ai.stat === Stat.Dead ? "aicard-404" : this.flush ? "aicard-404" : "aicard-full";
  }
  override afterAttack(target: Atom, user: Mob, proximity: boolean) {
    if (!proximity) return;
    if (target instanceof AI || target instanceof AICore) this.transfer(target, user);
    // Other holders of an AI (exosuit wreckage) handle the card themselves
    else (target as Atom & { transferAi?(card: Intellicard, user: Mob): void }).transferAi?.(this, user);
  }
  /** Original transfer_ai: AI core -> card, card -> empty core */
  transfer(target: AI | AICore, user: Mob) {
    if (this.flush) return user.toChat("<span class='boldannounce'>ERROR</span>: AI flush is in progress, cannot execute transfer protocol.");
    if (target instanceof AI) {
      if (this.ai) return user.toChat("<span class='warning'>The card already holds an AI!</span>");
      if (!target.ckey && !target.client) return user.toChat("<span class='warning'>No intelligence patterns detected.</span>");
      if (!target.canBeCarded) return user.toChat("<span class='boldwarning'>Transfer failed.</span>");
      // If the AI is controlling a borg, force the player back to core
      target.disconnectShell();
      const t = target.getTurf();
      if (!t) return;
      const core = world.spawn<AICore>("/obj/structure/AIcore/deactivated", t);
      core.battery = target.battery;
      target.controlDisabled = true;
      target.radioEnabled = false;
      if (target.aiEye) target.aiEye.forceMove(target.getTurf());
      target.forceMove(this);
      this.ai = target;
      target.toChat("You have been downloaded to a mobile storage device. Remote device connection severed.");
      user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${escapeHtml(target.name)} (${1000 + Math.floor(Math.random() * 9000)}.exe) removed from host terminal and stored within local memory.`);
      log(LogCategory.Game, `${user.ckey} carded AI ${target.ckey}`);
    } else if (this.ai && target.state === CoreState.AIReady) {
      const ai = this.ai;
      ai.controlDisabled = false;
      ai.radioEnabled = true;
      ai.forceMove(target.getTurf());
      if (ai.aiEye) ai.aiEye.forceMove(ai.getTurf());
      ai.battery = target.battery;
      ai.toChat("You have been uploaded to a stationary terminal. Remote device connection restored.");
      user.toChat(`<span class='boldnotice'>Transfer successful</span>: ${escapeHtml(ai.name)} installed and executed successfully. Local copy has been removed.`);
      this.ai = null;
      target.qdel();
      log(LogCategory.Game, `${user.ckey} uploaded AI ${ai.ckey} to a core`);
    } else user.toChat("There is no AI loaded on this card!");
    this.updateIcon();
  }
  override attackSelf(user: Mob) {
    const ai = this.ai;
    if (!ai) return user.toChat("<span class='notice'>The card is empty.</span>");
    const opts = [
      { id: "wireless", name: `Wireless activity: ${ai.controlDisabled ? "disabled" : "enabled"} (toggle)` },
      { id: "radio", name: `Subspace transceiver: ${ai.radioEnabled ? "enabled" : "disabled"} (toggle)` },
      { id: "wipe", name: this.flush ? "Wiping..." : "Wipe AI (this kills the AI)" },
    ];
    user.client?.openWindow({ id: `picker:aicard${this.id}`, kind: "picker", title: `${ai.name} - ${Math.max(0, Math.round(ai.health))}% integrity`, width: 320, height: 220, data: { ui: "aicard", action: "do", arg: "what", extra: { c: this.id }, options: opts } });
  }
  override examine(user: Mob) {
    const l = super.examine(user);
    if (this.ai) l.push(`It holds ${escapeHtml(this.ai.name)}.`);
    return l;
  }
}
registerUI("aicard", (p, _a, params) => {
  const c = world.get(Number(params.c));
  const m = p.mob;
  if (!(c instanceof Intellicard) || !c.ai || !m || c.loc !== m) return;
  const ai = c.ai;
  switch (String(params.what)) {
    case "wireless":
      ai.controlDisabled = !ai.controlDisabled;
      ai.toChat(`${escapeHtml(c.name)}'s wireless port has been ${ai.controlDisabled ? "disabled" : "enabled"}!`);
      break;
    case "radio":
      ai.radioEnabled = !ai.radioEnabled;
      ai.toChat(`Your Subspace Transceiver has been ${ai.radioEnabled ? "enabled" : "disabled"}!`);
      break;
    case "wipe":
      if (c.flush) return;
      c.flush = true;
      c.updateIcon();
      log(LogCategory.Attack, `${m.ckey} wiped AI ${ai.ckey} on an intellicard`);
      ai.toChat("Your core files are being wiped!");
      // Original: the AI loses health until it dies
      const tick = () => {
        if (!c.flush || c.ai !== ai || ai.stat === Stat.Dead) return void ((c.flush = false), c.updateIcon());
        ai.adjustOxyLoss(5);
        ai.updateHealth();
        setTimeout(tick, 500);
      };
      tick();
      break;
  }
});

registerType("/obj/structure/AIcore", AICore);
registerType("/obj/item/aicard", Intellicard);
