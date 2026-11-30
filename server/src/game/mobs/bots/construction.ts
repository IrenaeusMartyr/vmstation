// Building bots in robotics. Ported from mob/living/simple_animal/bot/construction.dm + the starter combos
// scattered around the original (bucket + prox sensor, toolbox + tiles, first aid kit + robot arm, helmet + signaler,
// extinguisher + robot arm, clown box + robot arm). Pen on an assembly to name the bot
import { world } from "../../../engine/world";
import { escapeHtml } from "../../../engine/atom";
import type { Atom } from "../../../engine/atom";
import type { Mob } from "../../../engine/mob";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { registerUI } from "../../ui";
import { log, LogCategory } from "../../../log";

const ROBOT_ARM = ["/obj/item/bodypart/l_arm/robot", "/obj/item/bodypart/r_arm/robot"];
const isArm = (i: Item) => ROBOT_ARM.some((p) => i.isType(p));
const isLeg = (i: Item) => i.isType("/obj/item/bodypart/l_leg/robot") || i.isType("/obj/item/bodypart/r_leg/robot");
const isProx = (i: Item) => i.isType("/obj/item/assembly/prox_sensor");

interface Step {
  /** Does this item advance the build */
  match(i: Item, a: BotAssembly): boolean;
  /** Runs when the step is taken (remember lasercolors and such) */
  apply?(i: Item, a: BotAssembly): void;
  /** icon state after this step (null = done, spawn the bot) */
  icon: string | null;
  msg?: string;
}
interface Recipe {
  assembly: string;
  bot: string;
  name: string;
  steps: Step[];
}
const RECIPES: Record<string, Recipe> = {
  cleanbot: { assembly: "/obj/item/bot_assembly/cleanbot", bot: "/mob/living/simple_animal/bot/cleanbot", name: "Cleanbot", steps: [{ match: isArm, icon: null }] },
  floorbot: { assembly: "/obj/item/bot_assembly/floorbot", bot: "/mob/living/simple_animal/bot/floorbot", name: "Floorbot", steps: [{ match: isProx, icon: "toolbox_tiles_sensor" }, { match: isArm, icon: null }] },
  medbot: { assembly: "/obj/item/bot_assembly/medbot", bot: "/mob/living/simple_animal/bot/medbot", name: "Medibot", steps: [{ match: (i) => i.isType("/obj/item/healthanalyzer"), icon: "firstaid_arm" }, { match: isProx, icon: null }] },
  secbot: { assembly: "/obj/item/bot_assembly/secbot", bot: "/mob/living/simple_animal/bot/secbot", name: "Securitron", steps: [
    { match: (i) => i.isTool("welder") && !!(i as Item & { welding?: boolean }).welding, icon: "hs_hole", msg: "You weld a hole in the helmet!" },
    { match: isProx, icon: "hs_eye" },
    { match: isArm, icon: "hs_arm" },
    { match: (i) => i.isType("/obj/item/melee/baton"), icon: null },
  ] },
  firebot: { assembly: "/obj/item/bot_assembly/firebot", bot: "/mob/living/simple_animal/bot/firebot", name: "Firebot", steps: [{ match: (i) => i.isType("/obj/item/clothing/head/hardhat/red"), icon: "firebot_helmet" }, { match: isProx, icon: null }] },
  // The long one. Original bot_assembly/ed209/attackby
  ed209: { assembly: "/obj/item/bot_assembly/ed209", bot: "/mob/living/simple_animal/bot/ed209", name: "ED-209 Security Robot", steps: [
    { match: isLeg, icon: "ed209_leg", msg: "You add the robot leg." },
    { match: isLeg, icon: "ed209_legs", msg: "You add the robot leg." },
    { match: (i) => i.isType("/obj/item/clothing/suit/armor/vest") || i.isType("/obj/item/clothing/suit/redtag") || i.isType("/obj/item/clothing/suit/bluetag"),
      apply: (i, a) => { a.lasercolor = i.isType("/obj/item/clothing/suit/redtag") ? "r" : i.isType("/obj/item/clothing/suit/bluetag") ? "b" : ""; a.vestType = i.type; }, icon: "@ed209_shell" },
    { match: (i) => i.isTool("welder") && !!(i as Item & { welding?: boolean }).welding, icon: "@ed209_shell", msg: "You weld the vest to the frame." },
    { match: (i, a) => i.isType(a.lasercolor === "b" ? "/obj/item/clothing/head/helmet/bluetaghelm" : a.lasercolor === "r" ? "/obj/item/clothing/head/helmet/redtaghelm" : "/obj/item/clothing/head/helmet"), icon: "@ed209_hat" },
    { match: isProx, icon: "@ed209_prox" },
    { match: (i) => i.isType("/obj/item/stack/cable_coil"), icon: "@ed209_prox", msg: "You wire the frame." },
    { match: (i, a) => i.isType(a.lasercolor === "b" ? "/obj/item/gun/energy/laser/bluetag" : a.lasercolor === "r" ? "/obj/item/gun/energy/laser/redtag" : "/obj/item/gun/energy/e_gun/dragnet"), icon: "@ed209_taser" },
    { match: (i) => i.isTool("screwdriver"), icon: "@ed209_taser", msg: "The gun is now securely fastened to the frame." },
    { match: (i) => i.isType("/obj/item/stock_parts/cell"), apply: (i, a) => void (a.cellType = i.type), icon: null },
  ] },
  honkbot: { assembly: "/obj/item/bot_assembly/honkbot", bot: "/mob/living/simple_animal/bot/honkbot", name: "Honkbot", steps: [{ match: isProx, icon: "honkbot_proxy" }, { match: (i) => i.isType("/obj/item/bikehorn"), icon: null }] },
};

export class BotAssembly extends Item {
  override type = "/obj/item/bot_assembly";
  kind = "";
  buildStep = 0;
  createdName = "";
  /** Medibots remember which first aid kit they were */
  skin: string | null = null;
  /** ed-209 bits: lasertag team and what went into it */
  lasercolor = "";
  vestType = "/obj/item/clothing/suit/armor/vest";
  cellType = "/obj/item/stock_parts/cell";
  override initialize() {
    super.initialize();
    const k = Object.keys(RECIPES).find((r) => this.isType(RECIPES[r].assembly));
    if (k) {
      this.kind = k;
      this.createdName = RECIPES[k].name;
    }
  }
  override attackBy(item: Item, user: Mob) {
    if (item.isType("/obj/item/pen")) {
      user.client?.openWindow({ id: `botname${this.id}`, kind: "textinput", title: "Name your bot", width: 300, height: 160, data: { ui: "botassembly", action: "name", arg: "text", extra: { a: this.id }, prompt: "Enter new robot name", maxLength: 42 } });
      return true;
    }
    const r = RECIPES[this.kind];
    const st = r?.steps[this.buildStep];
    if (!r || !st || !st.match(item, this)) return super.attackBy(item, user);
    // Tools stay in your hand, cable gets measured out, everything else goes into the bot
    if (item.isType("/obj/item/stack")) {
      if (!(item as Item & { use(n: number): boolean }).use(1)) return true;
    } else if (!item.isTool("welder") && !item.isTool("screwdriver")) {
      if (!user.isHolding(item)) return true;
      user.unequip(item, true);
      item.qdel();
    }
    user.toChat(`<span class='notice'>${st.msg ?? `You add ${escapeHtml(item.name)} to ${escapeHtml(this.name)}!`}</span>`);
    st.apply?.(item, this);
    this.buildStep++;
    if (st.icon) {
      this.iconState = st.icon.startsWith("@") ? this.lasercolor + st.icon.slice(1) : st.icon;
      return true;
    }
    const t = this.getTurf();
    if (!t) return true;
    const bot = world.spawn(r.bot, t);
    bot.name = this.createdName || r.name;
    if (this.skin) (bot as Atom & { skin?: string | null; updateIcon(): void }).skin = this.skin, bot.updateIcon();
    if (this.kind === "ed209") Object.assign(bot, { lasercolor: this.lasercolor, vestType: this.vestType, cellType: this.cellType }), (bot as Atom & { applyLasercolor(): void }).applyLasercolor();
    user.toChat("<span class='notice'>You complete the bot! Beep boop.</span>");
    log(LogCategory.Game, `${user.ckey} built ${bot.name} (${r.bot})`);
    if (user.isHolding(this)) user.unequip(this, true);
    this.qdel();
    return true;
  }
}
registerUI("botassembly", (p, _a, params) => {
  const a = world.get(Number(params.a));
  const n = String(params.text ?? "").replace(/[<>]/g, "").trim().slice(0, 42);
  if (a instanceof BotAssembly && p.mob?.adjacent(a) && n) a.createdName = n;
});

/** Swap the base item in your hand for an assembly */
function start(kind: string, base: Item, part: Item, user: Mob, extra?: (a: BotAssembly) => void) {
  const t = user.getTurf();
  if (!t) return;
  if (user.isHolding(part)) user.unequip(part, true);
  part.qdel();
  const held = user.isHolding(base);
  if (held) user.unequip(base, true);
  base.qdel();
  const a = world.spawn<BotAssembly>(RECIPES[kind].assembly, t);
  extra?.(a);
  user.putInHands(a);
  user.toChat(`<span class='notice'>You add ${escapeHtml(part.name)} to ${escapeHtml(base.name)}.</span>`);
}

world.events.on("itemUsedOn", (item: Item, user: Mob, target: Atom, out: { handled: boolean }) => {
  if (!(target instanceof Item) || !(user.isHolding(target) || user.adjacent(target))) return;
  const empty = target.contents.filter((c) => c instanceof Item).length === 0;
  let kind: string | null = null;
  let extra: ((a: BotAssembly) => void) | undefined;
  if (target.isType("/obj/item/reagent_containers/glass/bucket") && isProx(item)) kind = "cleanbot";
  else if (target.isType("/obj/item/storage/toolbox") && item.isType("/obj/item/stack/tile/plasteel")) {
    if (!empty) return void user.toChat("<span class='warning'>They won't fit, as there is already stuff inside!</span>");
    const st = item as Item & { amount: number; use(n: number): boolean };
    if (st.amount < 10) return void user.toChat("<span class='warning'>You need 10 floor tiles to start building a floorbot!</span>"), (out.handled = true);
    st.use(10);
    kind = "floorbot";
    // Original: toolbox colours give the gfloorbot etc. The assembly just remembers
    if (target.isType("/obj/item/storage/toolbox/emergency")) extra = (a) => void (a.iconState = "toolbox_tiles");
    out.handled = true;
    const t = user.getTurf();
    if (!t) return;
    const held = user.isHolding(target);
    if (held) user.unequip(target, true);
    target.qdel();
    const a = world.spawn<BotAssembly>(RECIPES.floorbot.assembly, t);
    extra?.(a);
    user.putInHands(a);
    user.toChat("<span class='notice'>You add the tiles into the empty toolbox. They protrude from the top.</span>");
    return;
  } else if (target.isType("/obj/item/storage/firstaid") && isArm(item)) {
    if (!empty) return void user.toChat("<span class='warning'>You need to empty the first aid kit first!</span>"), (out.handled = true);
    kind = "medbot";
    const skin = target.isType("/obj/item/storage/firstaid/fire") ? "ointment" : target.isType("/obj/item/storage/firstaid/toxin") ? "tox" : target.isType("/obj/item/storage/firstaid/o2") ? "o2" : target.isType("/obj/item/storage/firstaid/brute") ? "brute" : null;
    extra = (a) => void (a.skin = skin);
  } else if (target.isType("/obj/item/clothing/head/helmet/sec") && item.isType("/obj/item/assembly/signaler")) kind = "secbot";
  else if (target.isType("/obj/item/extinguisher") && isArm(item)) kind = "firebot";
  else if (target.isType("/obj/item/storage/box/clown") && isArm(item)) kind = "honkbot";
  if (!kind) return;
  out.handled = true;
  start(kind, target, item, user, extra);
});

registerType("/obj/item/bot_assembly", BotAssembly);
