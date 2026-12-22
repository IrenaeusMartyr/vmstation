// Giant spiders (simple_animal/hostile/giant_spider.dm, effects/spiders.dm, events/spider_infestation.dm): poisonous
// bites, webs that snag anyone who isn't a spider, nurses that cocoon and feed on the fallen and lay eggs, the
// spiderlings those hatch into, and the broodmother who commands them all. Ghosts can take over what a player's eggs
// grow into.
import { stage } from "../../events/stage";
import type { ArmorType } from "../../../engine/obj";
import { stationName } from "../../station_name";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { CLICK_CD_BREAKOUT, Stat, type Mob } from "../../../engine/mob";
import { Movable } from "../../../engine/movable";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { AIStatus, HostileAnimal } from "../simple";
import { Obj } from "../../../engine/obj";
import { Machinery } from "../../machinery/machinery";
import { Living } from "../living";
import { followLink, notifyGhosts, Observer } from "../observer";
import { Structure } from "../../objects/structures";
import { Swarming } from "../../components/swarming";
import { ActionCheck, InnateAction } from "../../action";
import { ProcHolder } from "../../spells/spell";
import { prompts } from "../../input";
import { SSobj } from "../../../controllers/subsystems";
import { PROCESS_KILL } from "../../../controllers/master";
import { capitalize, displayTimeText, pick, pickNTake, prob, rand, sanitize, theName } from "../../util";
import { RoundEvent } from "../../events/round_event";
import { isStationLevel } from "../../levels";
import { VentPump } from "../../atmos/unary_devices";
import { log, LogCategory } from "../../../log";
import { registerEvent } from "../../events/events";
import { messageAdminsHtml, priorityAnnounce } from "../../announce";
import { keyName } from "../../investigate";
import { MAX_MESSAGE_LEN } from "../../speech";

const e = escapeHtml;
const SPIDER = "/mob/living/simple_animal/hostile/poison/giant_spider";
/** get_dist() */
const chebyshev = (a: Atom, b: Atom) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
/** urange(): the turfs in range and everything on them, the centre turf left out with orange */
function urange(dist: number, center: Atom, orange = false): Atom[] {
  const T = center.getTurf();
  if (!T) return [];
  const out: Atom[] = [];
  for (const t of world.turfsInRange(T, dist)) {
    if (orange && t === T) continue;
    out.push(t, ...t.contents);
  }
  return out;
}

/** /mob/living/simple_animal/hostile/poison: every bite injects its venom */
export class PoisonAnimal extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/poison";
  poisonPerBite = 5;
  poisonType: string | null = "/datum/reagent/toxin";
  /** AttackingTarget(): a landed bite injects the venom */
  override attackTarget(t: Atom): boolean {
    const r = super.attackTarget(t);
    if (r && this.poisonType && t instanceof Living) (t as Living & { reagents?: { add(p: string, n: number): void } }).reagents?.add(this.poisonType, this.poisonPerBite);
    return r;
  }
}

/** What a spider is doing */
const enum SpiderBusy {
  Idle,
  SpinningWeb,
  LayingEggs,
  MovingToTarget,
  SpinningCocoon,
}

const STICKY_WEB = "/obj/structure/spider/stickyweb";
const webOn = (T: Atom | null) => !!T?.contents.some((c) => c.isType(STICKY_WEB));
/** GLOB.spidermobs: every spider a player has been in */
const spiderMobs = new Set<GiantSpider>();

export class GiantSpider extends PoisonAnimal {
  override type = SPIDER;
  /** Message passed down to children, to relay the creator's orders */
  directive = "";
  playableSpider = false;
  busy: SpiderBusy = SpiderBusy.Idle;
  private readonly layWebAction = new LayWeb();

  override initialize() {
    super.initialize();
    this.layWebAction.grant(this);
  }
  override destroy() {
    this.layWebAction.qdel();
    spiderMobs.delete(this);
    super.destroy();
  }
  /** Login() */
  onLogin() {
    spiderMobs.add(this);
    if (!this.directive) return;
    const order = `<span class='spider'><b>${e(this.directive)}</b></span>`;
    this.toChat("<span class='spider'>Your mother left you a directive! Follow it at all costs.</span>");
    this.toChat(order);
    this.mind?.storeMemory(order);
  }
  override attackGhost(user: Mob): boolean {
    if (super.attackGhost(user)) return true;
    return this.humanizeSpider(user);
  }
  /** humanize_spider(): a ghost takes over a playable spider */
  private humanizeSpider(user: Mob): boolean {
    // Someone is in it, it's dead, or the fun police are shutting it down
    if (this.userkey || !this.playableSpider || this.stat) return false;
    void this.askToBecome(user);
    return true;
  }
  private async askToBecome(user: Mob) {
    const answer = await prompts.alert(user, "Become a spider?", "Are you australian?", ["Yes", "No"]);
    const player = user.client;
    if (answer !== "Yes" || this.destroyed || !player || !(user instanceof Observer)) return;
    if (this.userkey) return user.toChat("<span class='notice'>Someone else already took this spider.</span>");
    player.setMob(this);
    if (this.directive) log(LogCategory.Game, `${keyName(this)} took control of ${this.name} with the objective: '${this.directive}'.`);
  }
  /** handle_temperature_damage() */
  override handleTemperatureDamage() {
    if (this.bodytemperature < this.minbodytemp || this.bodytemperature > this.maxbodytemp) this.adjustBruteLoss(20);
  }
  /**
   * handle_automated_action(): it only gets past the hostile AI's own business on the cycle that sends it idle,
   * when it may skitter madly away for five seconds. Any other cycle it returns nothing
   */
  override handleAutomatedAction(): unknown {
    // AIStatus is off
    if (!super.handleAutomatedAction()) return 0;
    if (this.aiStatus !== AIStatus.Idle) return undefined;
    // 1% chance to skitter madly away
    if (!this.busy && prob(1)) {
      this.stopAutomatedMovement = 1;
      this.goto(pick(urange(20, this, true)), this.moveToDelay, 0);
      this.addTimer(() => {
        this.stopAutomatedMovement = 0;
        this.walk(0);
      }, 50);
    }
    return 1;
  }
  /** lay_web/Activate() */
  async layWeb() {
    const T = this.getTurf();
    if (!T || !this.loc?.isTurf()) return;
    if (webOn(T)) return this.toChat("<span class='warning'>There's already a web here!</span>");
    if (this.busy === SpiderBusy.SpinningWeb) return this.toChat("<span class='warning'>You're already spinning a web!</span>");
    this.busy = SpiderBusy.SpinningWeb;
    this.visibleMessage(`<span class='notice'>${e(this.name)} begins to secrete a sticky substance.</span>`, "<span class='notice'>You begin to lay a web.</span>");
    this.stopAutomatedMovement = 1;
    if ((await this.doAfter(40, T, { needHands: false })) && this.busy === SpiderBusy.SpinningWeb && this.loc === T) world.spawn(STICKY_WEB, T);
    this.settle();
  }
  /** Done with whatever it was busy at */
  protected settle() {
    this.busy = SpiderBusy.Idle;
    this.stopAutomatedMovement = 0;
  }
}
world.events.on("mobLogin", (M: Mob) => {
  if (M instanceof GiantSpider) M.onLogin();
});

// ---- the actions ----
/** /datum/action/innate/spider */
abstract class SpiderAction extends InnateAction {
  override iconIcon = "icons/mob/actions/actions_animal";
  override backgroundIconState = "bg_alien";
}

class LayWeb extends SpiderAction {
  override name = "Spin Web";
  override desc = "Spin a web to slow down potential prey.";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "lay_web";
  override activate() {
    if (this.owner instanceof GiantSpider) void this.owner.layWeb();
  }
}

class LayEggs extends SpiderAction {
  override name = "Lay Eggs";
  override desc = "Lay a cluster of eggs, which will soon grow into more spiders. You must wrap a living being to do this.";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "lay_eggs";
  override isAvailable(): boolean {
    return super.isAvailable() && this.owner instanceof NurseSpider && this.owner.fed > 0;
  }
  override activate() {
    if (this.owner instanceof NurseSpider) void this.owner.layEggs();
  }
}

class SetDirective extends SpiderAction {
  override name = "Set Directive";
  override desc = "Set a directive for your children to follow.";
  override checkFlags = ActionCheck.Conscious;
  override buttonIconState = "directive";
  override isAvailable(): boolean {
    return super.isAvailable() && this.owner instanceof GiantSpider && !this.owner.playableSpider;
  }
  override activate() {
    void this.ask();
  }
  private async ask() {
    const S = this.owner;
    if (!(S instanceof NurseSpider) || S.playableSpider) return;
    const directive = sanitize((await prompts.text(S, "Create directive", "Enter the new directive", MAX_MESSAGE_LEN, S.directive)) ?? "");
    if (S.destroyed) return;
    S.directive = directive;
    messageAdminsHtml(`${e(keyName(S))} set its directive to: '${e(directive)}'.`);
    log(LogCategory.Game, `${keyName(S)} set its directive to: '${directive}'.`);
  }
}

/** /datum/action/innate/spider/comm: the broodmother's word to every spider */
class SpiderCommand extends SpiderAction {
  override name = "Command";
  override desc = "Send a command to all living spiders.";
  override buttonIconState = "command";
  override isAvailable(): boolean {
    return this.owner instanceof Broodmother;
  }
  override trigger(): boolean {
    void this.ask();
    return true;
  }
  private async ask() {
    const user = this.owner;
    if (!user) return;
    const input = sanitize((await prompts.text(user, "Command", "Input a command for your legions to follow.", MAX_MESSAGE_LEN)) ?? "");
    if (this.destroyed || !input || !this.isAvailable()) return;
    spiderCommand(user, input);
  }
}
/** spider_command() */
function spiderCommand(user: Mob, message: string) {
  const line = `<span class='spider'><b>Command from ${e(user.name)}:</b> ${e(message)}</span>`;
  for (const M of spiderMobs) M.toChat(line);
  for (const M of world.mobs) if (M instanceof Observer || M.stat === Stat.Dead) M.toChat(`${followLink(user)} ${line}`);
  log(LogCategory.Say, `${keyName(user)} (spider command): ${message}`);
}

/** /obj/effect/proc_holder/wrap: the nurse's next click is what she wraps */
class Wrap extends ProcHolder {
  override type = "/obj/effect/proc_holder/wrap";
  override name = "Wrap";
  override panel = "Spider";
  override desc = "Wrap something or someone in a cocoon. If it's a living being, you'll also consume them, allowing you to lay eggs.";
  override rangedMousepointer = "icons/effects/wrap_target";
  override actionIcon = "icons/mob/actions/actions_animal";
  override actionIconState = "wrap_0";
  override actionBackgroundIconState = "bg_alien";

  override updateIcon() {
    this.actionIconState = `wrap_${this.active ? 1 : 0}`;
    this.updateButtonIcon();
  }
  override click(user: Mob) {
    if (!(user instanceof NurseSpider)) return;
    if (this.active) this.removeRangedAbility("<span class='notice'>You no longer prepare to wrap something in a cocoon.</span>");
    else this.addRangedAbility(user, "<span class='notice'>You prepare to wrap something in a cocoon. <B>Left-click your target to start wrapping!</B></span>", true);
  }
  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target)) return false;
    const user = this.rangedAbilityUser;
    if (!(user instanceof NurseSpider) || user.incapacitated()) {
      this.removeRangedAbility();
      return false;
    }
    if (!user.adjacent(target) || !(target instanceof Movable) || target.anchored) return false;
    user.cocoonTarget = target;
    void user.cocoon();
    this.removeRangedAbility();
    return true;
  }
  override onLose() {
    this.removeRangedAbility();
  }
}

/** Nurses: webs, cocoons, eggs */
export class NurseSpider extends GiantSpider {
  override type = `${SPIDER}/nurse`;
  cocoonTarget: Movable | null = null;
  fed = 0;
  private readonly wrap = new Wrap();
  private readonly layEggsAction = new LayEggs();
  private readonly setDirective = new SetDirective();
  /** consumed_mobs: whoever any nurse has already fed on */
  private static readonly consumedMobs = new WeakSet<Living>();

  override initialize() {
    super.initialize();
    this.wrap.init().grant(this);
    this.layEggsAction.grant(this);
    this.setDirective.grant(this);
  }
  override destroy() {
    this.wrap.qdel();
    this.layEggsAction.qdel();
    this.setDirective.qdel();
    super.destroy();
  }
  /**
   * handle_automated_action(): on the cycle it goes idle, a three in ten chance it goes for something unconscious
   * to cocoon, spins a web, lays eggs once fed, or makes for every loose item, structure and machine it can see (the
   * last one it sees winning). Heading for a cocoon target, it wraps it once close. Any cycle it stays awake for,
   * it forgets what it was doing
   */
  override handleAutomatedAction(): unknown {
    if (!super.handleAutomatedAction()) {
      this.settle();
      return undefined;
    }
    const canSee = urange(10, this).filter((A) => world.inView(this, A, 10));
    if (!this.busy && prob(30)) {
      // First, check for potential food nearby to cocoon
      for (const C of canSee) {
        if (C instanceof Living && C.stat && !(C instanceof GiantSpider) && !C.anchored) {
          this.headFor(C);
          return undefined;
        }
      }
      // Second, spin a sticky spiderweb on this tile
      if (!webOn(this.getTurf())) void this.layWeb();
      // Third, lay an egg cluster there
      else if (this.fed) void this.layEggs();
      else {
        // Fourthly, cocoon any nearby items so those pesky pinkskins can't use them
        for (const O of canSee) {
          if (!(O instanceof Obj) || O.anchored) continue;
          if (O instanceof Item || O instanceof Structure || O instanceof Machinery) {
            this.stopAutomatedMovement = 1;
            this.headFor(O);
          }
        }
      }
    } else if (this.busy === SpiderBusy.MovingToTarget && this.cocoonTarget && chebyshev(this, this.cocoonTarget) <= 1) void this.cocoon();
    return undefined;
  }
  private headFor(C: Movable) {
    this.cocoonTarget = C;
    this.busy = SpiderBusy.MovingToTarget;
    this.goto(C, this.moveToDelay, 0);
    this.giveUp(C);
  }
  /** GiveUp(): still heading for it ten seconds on, it stops */
  private giveUp(C: Atom) {
    this.addTimer(() => {
      if (this.busy === SpiderBusy.MovingToTarget) {
        if (this.cocoonTarget === C && chebyshev(this, C) > 1) this.cocoonTarget = null;
        this.settle();
      }
    }, 100);
  }
  /** cocoon() */
  async cocoon() {
    const target = this.cocoonTarget;
    if (this.stat !== Stat.Dead && target && !target.anchored) {
      if (target === this) return this.toChat("<span class='warning'>You can't wrap yourself!</span>");
      if (target instanceof GiantSpider) return this.toChat("<span class='warning'>You can't wrap other spiders!</span>");
      if (!this.adjacent(target)) return this.toChat(`<span class='warning'>You can't reach ${e(theName(target.name))}!</span>`);
      // We're already doing this, don't cancel out or anything
      if (this.busy === SpiderBusy.SpinningCocoon) return this.toChat("<span class='warning'>You're already spinning a cocoon!</span>");
      this.busy = SpiderBusy.SpinningCocoon;
      this.visibleMessage(`<span class='notice'>${e(this.name)} begins to secrete a sticky substance around ${e(theName(target.name))}.</span>`, `<span class='notice'>You begin wrapping ${e(theName(target.name))} into a cocoon.</span>`);
      this.stopAutomatedMovement = 1;
      this.walk(0);
      if ((await this.doAfter(50, target, { needHands: false })) && this.busy === SpiderBusy.SpinningCocoon) {
        const C = world.spawn<Cocoon>("/obj/structure/spider/cocoon", target.loc);
        if (target instanceof Living) this.feedOn(target);
        target.forceMove(C);
        if (target.density || target instanceof Living) C.iconState = pick(["cocoon_large1", "cocoon_large2", "cocoon_large3"]);
      }
    }
    this.cocoonTarget = null;
    this.settle();
  }
  private feedOn(L: Living) {
    const consumed = NurseSpider.consumedMobs;
    // If they're not dead, you can consume them anyway
    if (!(L as Living & { bloodVolume?: number }).bloodVolume || (L.stat === Stat.Dead && consumed.has(L))) return this.toChat(`<span class='warning'>${e(L.name)} cannot sate your hunger!</span>`);
    consumed.add(L);
    this.fed++;
    this.layEggsAction.updateButtonIcon();
    this.visibleMessage(`<span class='danger'>${e(this.name)} sticks a proboscis into ${e(L.name)} and sucks a viscous substance out.</span>`, `<span class='notice'>You suck the nutriment out of ${e(L.name)}, feeding you enough to lay a cluster of eggs.</span>`);
    // You just ate them, they're dead.
    L.death();
  }
  /** lay_eggs/Activate() */
  async layEggs() {
    const T = this.getTurf();
    if (!T) return;
    const eggsHere = () => !!this.getTurf()?.contents.some((c) => c instanceof EggCluster);
    if (eggsHere()) return this.toChat("<span class='warning'>There is already a cluster of eggs here!</span>");
    if (!this.fed) return this.toChat("<span class='warning'>You are too hungry to do this!</span>");
    if (this.busy === SpiderBusy.LayingEggs) return;
    this.busy = SpiderBusy.LayingEggs;
    this.visibleMessage(`<span class='notice'>${e(this.name)} begins to lay a cluster of eggs.</span>`, "<span class='notice'>You begin to lay a cluster of eggs.</span>");
    this.stopAutomatedMovement = 1;
    if ((await this.doAfter(50, T, { needHands: false })) && this.busy === SpiderBusy.LayingEggs && (!eggsHere() || !this.loc?.isTurf())) {
      const C = world.spawn<EggCluster>("/obj/structure/spider/eggcluster", this.getTurf());
      if (this.userkey) C.playerSpiders = true;
      C.directive = this.directive;
      C.faction = [...this.faction];
      this.fed--;
      this.layEggsAction.updateButtonIcon();
    }
    this.settle();
  }
}

/** Broodmothers are the queen of the spiders, can send messages to all them */
export class Broodmother extends NurseSpider {
  override type = `${SPIDER}/nurse/midwife`;
  private readonly letMeTalk = new SpiderCommand();
  override initialize() {
    super.initialize();
    this.letMeTalk.grant(this);
  }
  override destroy() {
    this.letMeTalk.qdel();
    super.destroy();
  }
}

/** MOVESPEED_ID_TARANTULA_WEB */
const TARANTULA_WEB = "TARANTULA_WEB";
/** Tarantulas are really tanky, hulky monsters, slow already and slower still on webs */
export class Tarantula extends GiantSpider {
  override type = `${SPIDER}/tarantula`;
  private slowedByWebs = false;
  /** Moved(): however it got there */
  override setLoc(dest: Atom | null, glide: boolean) {
    super.setLoc(dest, glide);
    const onWeb = webOn(this.loc);
    if (onWeb === this.slowedByWebs) return;
    this.slowedByWebs = onWeb;
    if (onWeb) this.addMovespeedModifier(TARANTULA_WEB, 3);
    else this.removeMovespeedModifier(TARANTULA_WEB);
  }
}

// ---- the structures (effects/spiders.dm) ----
export class SpiderStructure extends Structure {
  override type = "/obj/structure/spider";
  /** play_attack_sound(): the stickiness of the web mutes all attack sounds except fire damage type */
  override playAttackSound(_damageAmount: number, damageType: string) {
    if (damageType === "burn") this.playSound("sound/items/welder.ogg", 100, true);
  }
  /** run_obj_armor(): webs burn easily and shrug off blows */
  override runObjArmor(amount: number, damageType: "brute" | "burn", flag: ArmorType | null, attackDir = 0, armourPenetration = 0): number {
    if (flag === "melee") {
      if (damageType === "burn") amount *= 2;
      else if (damageType === "brute") amount *= 0.25;
    }
    return super.runObjArmor(amount, damageType, flag, attackDir, armourPenetration);
  }
  override temperatureExpose(_air: unknown, exposedTemperature: number) {
    if (exposedTemperature > 300) this.takeDamage(5, "burn", null, false);
  }
}

/** Sticky webs: spiders (and whoever they're dragging) pass, everyone else gets stuck half the time */
export class StickyWeb extends SpiderStructure {
  override type = STICKY_WEB;
  override initialize() {
    if (prob(50)) this.iconState = "stickyweb2";
    super.initialize();
  }
  override canPass(mover: Movable) {
    if (mover instanceof GiantSpider) return true;
    if (mover instanceof Living) {
      if (mover.pulledBy instanceof GiantSpider) return true;
      if (!prob(50)) return true;
      mover.toChat(`<span class='danger'>You get stuck in ${e(theName(this.name))} for a moment.</span>`);
      return false;
    }
    return mover.isType("/obj/item/projectile") ? prob(30) : true;
  }
}

export class EggCluster extends SpiderStructure {
  override type = "/obj/structure/spider/eggcluster";
  amountGrown = 0;
  playerSpiders = false;
  /** Message from the mother */
  directive = "";
  faction = ["spiders"];
  override initialize() {
    this.pixelX = rand(-3, 3);
    this.pixelY = rand(-3, 3);
    SSobj.processing.add(this);
    super.initialize();
  }
  process() {
    this.amountGrown += rand(0, 2);
    if (this.amountGrown < 100) return undefined;
    for (let i = 0, num = rand(3, 12); i < num; i++) {
      const S = world.spawn<Spiderling>("/obj/structure/spider/spiderling", this.loc);
      S.faction = [...this.faction];
      S.directive = this.directive;
      if (this.playerSpiders) S.playerSpiders = true;
    }
    this.qdel();
    return PROCESS_KILL;
  }
}

/** Spiderlings never stay still for long: they scurry to whatever they see, sometimes through the vents, and grow up */
export class Spiderling extends SpiderStructure {
  override type = "/obj/structure/spider/spiderling";
  override anchored = false;
  amountGrown = 0;
  growAs: string | null = null;
  entryVent: VentPump | null = null;
  travellingInVent = false;
  playerSpiders = false;
  /** Message from the mother */
  directive = "";
  faction = ["spiders"];
  private readonly swarming = new Swarming(this);

  override initialize() {
    super.initialize();
    this.pixelX = rand(-6, 6);
    this.pixelY = rand(-6, 6);
    SSobj.processing.add(this);
  }
  override destroy() {
    world.spawn("/obj/item/reagent_containers/food/snacks/spiderling", this.getTurf());
    this.swarming.dispose();
    super.destroy();
  }
  override crossed(AM: Movable, oldLoc: Atom | null) {
    super.crossed(AM, oldLoc);
    this.swarming.joinSwarm(AM);
  }
  override uncrossed(AM: Movable) {
    super.uncrossed(AM);
    this.swarming.leaveSwarm(AM);
  }
  /** Bump(): up onto tables */
  override bump(thing: Atom): boolean {
    if (!thing.isType("/obj/structure/table") || !thing.loc) return super.bump(thing);
    this.forceMove(thing.loc);
    return false;
  }
  process() {
    if (this.travellingInVent) {
      if (this.loc?.isTurf()) {
        this.travellingInVent = false;
        this.entryVent = null;
      }
    } else if (this.entryVent) {
      if (chebyshev(this, this.entryVent) <= 1) void this.ventcrawl(this.entryVent);
    } else if (prob(33)) {
      const nearby = urange(10, this, true).filter((A) => world.inView(this, A, 10));
      if (nearby.length) {
        this.walkTo(pick(nearby));
        if (prob(40)) this.visibleMessage(`<span class='notice'>${e(capitalize(theName(this.name)))} skitters${pick([" away", " around", ""])}.</span>`);
      }
    } else if (prob(10)) {
      // Ventcrawl!
      for (const v of urange(7, this)) {
        if (!(v instanceof VentPump) || v.welded || !world.inView(this, v, 7)) continue;
        this.entryVent = v;
        this.walkTo(v, 1);
        break;
      }
    }
    if (!this.loc?.isTurf()) return undefined;
    this.amountGrown += rand(0, 2);
    if (this.amountGrown < 100) return undefined;
    this.growUp();
    return PROCESS_KILL;
  }
  /** In through one vent and out of another on the same pipes, unless that one is welded shut */
  private async ventcrawl(entry: VentPump) {
    const vents = [...(entry.parents[0]?.otherAtmosmch ?? [])].filter((M): M is VentPump => M instanceof VentPump);
    if (!vents.length) {
      this.entryVent = null;
      return;
    }
    const exit = pick(vents);
    if (prob(50)) this.visibleMessage(`<B>${e(this.name)} scrambles into the ventilation ducts!</B>`, undefined, "<span class='italics'>You hear something scampering through the ventilation ducts.</span>");
    const backOut = () => {
      if (!exit.destroyed && !exit.welded) return false;
      this.forceMove(entry);
      this.entryVent = null;
      return true;
    };
    await this.sleep(rand(20, 60));
    if (this.destroyed) return;
    this.forceMove(exit);
    const travelTime = Math.floor(chebyshev(this, exit) / 2);
    await this.sleep(travelTime);
    if (this.destroyed || backOut()) return;
    if (prob(50)) this.audibleMessage("<span class='italics'>You hear something scampering through the ventilation ducts.</span>");
    await this.sleep(travelTime);
    if (this.destroyed || backOut()) return;
    this.forceMove(exit.loc);
    this.entryVent = null;
  }
  private sleep(ds: number): Promise<void> {
    return new Promise((resolve) => this.addTimer(resolve, ds));
  }
  private growUp() {
    this.growAs ??= prob(3)
      ? pick([`${SPIDER}/tarantula`, `${SPIDER}/hunter/viper`, `${SPIDER}/nurse/midwife`])
      : pick([SPIDER, `${SPIDER}/hunter`, `${SPIDER}/nurse`]);
    const S = world.spawn<GiantSpider>(this.growAs, this.loc);
    S.faction = [...this.faction];
    S.directive = this.directive;
    if (this.playerSpiders) {
      S.playableSpider = true;
      notifyGhosts(`Spider ${e(S.name)} can be controlled`, { source: S, action: "attack", ignoreKey: "spider" });
    }
    this.qdel();
  }
}

/** Something wrapped in silky spider web. Struggle out or break it open */
export class Cocoon extends SpiderStructure {
  override type = "/obj/structure/spider/cocoon";
  override initialize() {
    this.iconState = pick(["cocoon1", "cocoon2", "cocoon3"]);
    super.initialize();
  }
  async containerResist(user: Mob) {
    const breakoutTime = 600;
    user.changeNextMove(CLICK_CD_BREAKOUT);
    user.toChat(`<span class='notice'>You struggle against the tight bonds... (This will take about ${displayTimeText(breakoutTime)}.)</span>`);
    this.visibleMessage(`You see something struggling and writhing in ${e(theName(this.name))}!`);
    if ((await user.doAfter(breakoutTime, this, { needHands: false })) && user.stat === Stat.Conscious && user.loc === this) this.qdel();
  }
  override destroy() {
    const T = this.getTurf();
    this.visibleMessage(`<span class='warning'>${e(capitalize(theName(this.name)))} splits open.</span>`);
    for (const A of [...this.contents]) if (A instanceof Movable) A.forceMove(T);
    super.destroy();
  }
}

/** events/spider_infestation.dm: spiderlings, mostly nurses, crawl out of the station's vents */
class SpiderInfestation extends RoundEvent {
  static override readonly TYPE = "/datum/round_event/spider_infestation";
  override announceWhen = 400;
  spawncount = 1;

  override setup() {
    this.announceWhen = rand(this.announceWhen, this.announceWhen + 50);
    this.spawncount = rand(5, 8);
  }

  override announce(_fake: boolean) {
    priorityAnnounce(`Unidentified lifesigns detected coming aboard ${stationName()}. Secure any exterior access, including ducting and ventilation.`, "Lifesign Alert", "sound/ai/aliens");
  }

  override start() {
    const vents: VentPump[] = [];
    for (const tempVent of world.instancesOf(VentPump)) {
      if (tempVent.destroyed || !(stage()?.has(tempVent) ?? isStationLevel(tempVent.z)) || tempVent.welded) continue;
      const tempVentParent = tempVent.parents[0];
      if (tempVentParent && tempVentParent.otherAtmosmch.size > (stage()?.floors() ? 5 : 20)) vents.push(tempVent);
    }
    while (this.spawncount >= 1 && vents.length) {
      const vent = pickNTake(vents)!;
      const spawnType = prob(66) ? "/obj/structure/spider/spiderling/nurse" : "/obj/structure/spider/spiderling";
      this.announceToGhosts(world.spawn(spawnType, vent.getTurf()));
      this.spawncount--;
    }
  }
}
registerEvent({ id: "spider_infestation", name: "Spider Infestation", path: "/datum/round_event_control/spider_infestation", fallbackWeight: 5, maxOccurrences: 1, minPlayers: 15, event: SpiderInfestation });

registerType("/mob/living/simple_animal/hostile/poison", PoisonAnimal);
registerType(SPIDER, GiantSpider);
registerType(`${SPIDER}/nurse`, NurseSpider);
registerType(`${SPIDER}/nurse/midwife`, Broodmother);
registerType(`${SPIDER}/tarantula`, Tarantula);
registerType("/obj/structure/spider", SpiderStructure);
registerType("/obj/structure/spider/stickyweb", StickyWeb);
registerType("/obj/structure/spider/eggcluster", EggCluster);
registerType("/obj/structure/spider/spiderling", Spiderling);
registerType("/obj/structure/spider/cocoon", Cocoon);
