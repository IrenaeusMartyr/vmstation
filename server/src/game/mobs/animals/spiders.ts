// Giant spiders. Ported from modules/mob/living/simple_animal/hostile/giant_spider.dm and
// game/objects/effects/spiders.dm: poisonous bites, nurses that spin webs, cocoon the fallen (feeding on them),
// and lay egg clusters that hatch spiderlings that grow into more spiders. Webs snag anyone who isn't a spider.
// Player spiders get the original actions, and ghosts can take over spiders hatched from a player's eggs
import { stationName } from "../../station_name";
import { world } from "../../../engine/world";
import { escapeHtml, type Atom } from "../../../engine/atom";
import { Stat, type Mob, type MobAction } from "../../../engine/mob";
import type { Movable } from "../../../engine/movable";
import type { Turf } from "../../../engine/turf";
import { Item } from "../../../engine/item";
import { registerType } from "../../../engine/registry";
import { HostileAnimal } from "../simple";
import { Living } from "../living";
import { Observer } from "../observer";
import { Structure } from "../../objects/structures";
import { SSobj } from "../../../controllers/subsystems";
import { PROCESS_KILL } from "../../../controllers/master";
import { CARDINALS } from "@vmstation/shared";
import { pick, pickNTake, prob, rand } from "../../util";
import { RoundEvent } from "../../events/round_event";
import { isStationLevel } from "../../levels";
import { VentPump } from "../../atmos/unary_devices";
import { log, LogCategory } from "../../../log";
import { registerUI } from "../../ui";
import { registerEvent } from "../../events/events";
import { priorityAnnounce } from "../../announce";

const e = escapeHtml;
const SPIDER = "/mob/living/simple_animal/hostile/poison/giant_spider";
const anchored = (a: Atom) => !!(a as Movable).anchored;

/** /mob/living/simple_animal/hostile/poison: every bite injects its venom */
export class PoisonAnimal extends HostileAnimal {
  override type = "/mob/living/simple_animal/hostile/poison";
  poisonPerBite = 5;
  poisonType = "/datum/reagent/toxin";
  override attackTarget(t: Living) {
    const before = this.lastAttack;
    super.attackTarget(t);
    if (this.lastAttack === before) return;
    const r = (t as Living & { reagents?: { add(p: string, n: number): void } }).reagents;
    if (r && this.poisonPerBite) r.add(this.poisonType, this.poisonPerBite);
  }
}

export class GiantSpider extends PoisonAnimal {
  override type = SPIDER;
  directive = "";
  playableSpider = false;
  busy: "" | "moving" | "web" | "eggs" | "cocoon" = "";
  skitterUntil = 0;
  override initialize() {
    super.initialize();
    this.actions.push(spiderAction("lay_web", "Spin Web", "lay_web", (m) => void (m as GiantSpider).layWeb()));
  }
  /** attack_ghost(): a ghost can take over a playable spider */
  override attackGhost(user: Mob) {
    if (this.ckey || !this.playableSpider || this.stat !== Stat.Conscious) return false;
    const player = [...world.players].find((p) => p.mob === user);
    if (!player || !(user instanceof Observer)) return false;
    player.setMob(this);
    if (this.directive) {
      this.toChat("<span class='spider'>Your mother left you a directive! Follow it at all costs.</span>");
      this.toChat(`<span class='spider'><b>${e(this.directive)}</b></span>`);
      log(LogCategory.Game, `${player.ckey} took control of ${this.name} with the objective: '${this.directive}'`);
    }
    return true;
  }
  override aiTick() {
    if (!this.client && this.stat === Stat.Conscious && !this.target && !this.busy && world.time >= this.skitterUntil && prob(1)) {
      // 1% chance to skitter madly away
      this.skitterUntil = world.time + 50;
      const d = pick(CARDINALS);
      for (let i = 0; i < 5; i++) this.addTimer(() => this.step(d), i * 5);
      return;
    }
    super.aiTick();
  }
  async layWeb() {
    const t = this.getTurf();
    if (!t || !this.loc?.isTurf()) return;
    if (t.contents.some((c) => c.isType("/obj/structure/spider/stickyweb"))) return this.toChat("<span class='warning'>There's already a web here!</span>");
    if (this.busy === "web") return;
    this.busy = "web";
    this.visibleMessage(`<span class='notice'>${e(this.name)} begins to secrete a sticky substance.</span>`, "<span class='notice'>You begin to lay a web.</span>");
    if (await this.doAfter(40, t, { needHands: false })) {
      if (this.busy === "web" && this.getTurf() === t && !t.contents.some((c) => c.isType("/obj/structure/spider/stickyweb"))) world.spawn("/obj/structure/spider/stickyweb", t);
    }
    this.busy = "";
  }
}

function spiderAction(id: string, name: string, state: string, use: (m: Mob) => void): MobAction {
  return { id, name, icon: "icons/mob/actions/actions_animal.dmi", state, bg: "bg_alien", use };
}

/** Nurses: webs, cocoons, eggs */
export class NurseSpider extends GiantSpider {
  override type = `${SPIDER}/nurse`;
  fed = 0;
  cocoonTarget: Atom | null = null;
  consumed = new WeakSet<Living>();
  giveUpAt = 0;
  override initialize() {
    super.initialize();
    this.actions.push(
      spiderAction("wrap", "Wrap", "wrap_0", (m) => {
        const n = m as NurseSpider;
        // The original was a click-to-target ability: wrap whatever is next to us
        const t = [...world.inRange(n, 1)].find((a) => a !== n && !a.isTurf() && !anchored(a) && (a instanceof Item || a instanceof Living) && !(a instanceof GiantSpider));
        if (!t) return n.toChat("<span class='warning'>There's nothing to wrap!</span>");
        n.cocoonTarget = t;
        void n.cocoon();
      }),
      spiderAction("lay_eggs", "Lay Eggs", "lay_eggs", (m) => void (m as NurseSpider).layEggs()),
      spiderAction("directive", "Set Directive", "directive", (m) => {
        m.client?.openWindow({ id: "spiderdirective", kind: "textinput", title: "Set Directive", width: 320, height: 170, data: { ui: "spiderdirective", action: "set", arg: "text", extra: {}, prompt: "Enter the new directive for your children", maxLength: 256 } });
      }),
    );
  }
  override aiTick() {
    super.aiTick();
    if (this.client || this.stat !== Stat.Conscious || this.target) return;
    if (this.busy === "moving" && this.cocoonTarget) {
      if (this.adjacent(this.cocoonTarget)) void this.cocoon();
      else if (world.time > this.giveUpAt) {
        this.cocoonTarget = null;
        this.busy = "";
      } else this.stepToward(this.cocoonTarget);
      return;
    }
    if (this.busy || !prob(30)) return;
    // First, food nearby to cocoon
    for (const m of world.mobsInView(this, 10)) {
      if (m instanceof Living && m.stat !== Stat.Conscious && !(m instanceof GiantSpider) && !m.anchored && !(m.loc?.isType("/obj/structure/spider/cocoon"))) return this.goWrap(m);
    }
    const here = this.getTurf();
    // Second, a web on this tile, third eggs on it if we've eaten
    if (!here?.contents.some((c) => c.isType("/obj/structure/spider/stickyweb"))) return void this.layWeb();
    if (this.fed) return void this.layEggs();
    // Fourth, wrap up loose items so the pinkskins can't use them
    for (const a of world.inRange(this, 10)) {
      if (a.isTurf() || anchored(a) || !(a instanceof Item || a instanceof Structure) || a.isType("/obj/structure/spider")) continue;
      if (!world.inView(this, a, 10)) continue;
      return this.goWrap(a);
    }
  }
  goWrap(a: Atom) {
    this.cocoonTarget = a;
    this.busy = "moving";
    this.giveUpAt = world.time + 100;
  }
  stepToward(a: Atom) {
    const dx = Math.sign(a.x - this.x), dy = Math.sign(a.y - this.y);
    const d = (dy > 0 ? 1 : dy < 0 ? 2 : 0) | (dx > 0 ? 4 : dx < 0 ? 8 : 0);
    if (d) this.step(d);
  }
  async cocoon() {
    const t = this.cocoonTarget;
    if (this.stat === Stat.Dead || !t || anchored(t)) return this.resetBusy();
    if (t === this) return this.toChat("<span class='warning'>You can't wrap yourself!</span>"), this.resetBusy();
    if (t instanceof GiantSpider) return this.toChat("<span class='warning'>You can't wrap other spiders!</span>"), this.resetBusy();
    if (!this.adjacent(t)) return this.toChat(`<span class='warning'>You can't reach ${e(t.name)}!</span>`), this.resetBusy();
    if (this.busy === "cocoon") return this.toChat("<span class='warning'>You're already spinning a cocoon!</span>");
    this.busy = "cocoon";
    this.visibleMessage(`<span class='notice'>${e(this.name)} begins to secrete a sticky substance around ${e(t.name)}.</span>`, `<span class='notice'>You begin wrapping ${e(t.name)} into a cocoon.</span>`);
    if ((await this.doAfter(50, t, { needHands: false })) && this.busy === "cocoon" && !t.destroyed && t.loc) {
      const c = world.spawn<Cocoon>("/obj/structure/spider/cocoon", t.getTurf());
      if (t instanceof Living) {
        if ((t as Living & { bloodVolume?: number }).bloodVolume !== 0 && (t.stat !== Stat.Dead || !this.consumed.has(t))) {
          this.consumed.add(t);
          this.fed++;
          this.visibleMessage(`<span class='danger'>${e(this.name)} sticks a proboscis into ${e(t.name)} and sucks a viscous substance out.</span>`, `<span class='notice'>You suck the nutriment out of ${e(t.name)}, feeding you enough to lay a cluster of eggs.</span>`);
          t.death();
        } else this.toChat(`<span class='warning'>${e(t.name)} cannot sate your hunger!</span>`);
      }
      (t as Movable).forceMove(c);
      if (t.density || t instanceof Living) c.iconState = pick(["cocoon_large1", "cocoon_large2", "cocoon_large3"]);
    }
    this.resetBusy();
  }
  resetBusy() {
    this.cocoonTarget = null;
    this.busy = "";
  }
  async layEggs() {
    const t = this.getTurf();
    if (!t) return;
    if (t.contents.some((c) => c instanceof EggCluster)) return this.toChat("<span class='warning'>There is already a cluster of eggs here!</span>");
    if (!this.fed) return this.toChat("<span class='warning'>You are too hungry to do this!</span>");
    if (this.busy === "eggs") return;
    this.busy = "eggs";
    this.visibleMessage(`<span class='notice'>${e(this.name)} begins to lay a cluster of eggs.</span>`, "<span class='notice'>You begin to lay a cluster of eggs.</span>");
    if ((await this.doAfter(50, t, { needHands: false })) && this.busy === "eggs" && this.loc?.isTurf() && !t.contents.some((c) => c instanceof EggCluster)) {
      const c = world.spawn<EggCluster>("/obj/structure/spider/eggcluster", t);
      c.playerSpiders = !!this.ckey;
      c.directive = this.directive;
      c.poisonType = this.poisonType;
      c.poisonPerBite = this.poisonPerBite;
      c.faction = [...this.faction];
      this.fed--;
    }
    this.busy = "";
  }
}

/** Tarantulas are slowed down by webs (MOVESPEED_ID_TARANTULA_WEB) */
export class Tarantula extends GiantSpider {
  override type = `${SPIDER}/tarantula`;
  override afterMove(oldLoc: Atom | null, dir: number) {
    super.afterMove(oldLoc, dir);
    const slowed = !!this.getTurf()?.contents.some((c) => c.isType("/obj/structure/spider/stickyweb"));
    this.moveToDelay = slowed ? 8 : 5;
  }
}

// ---- the structures ----
export class SpiderStructure extends Structure {
  override type = "/obj/structure/spider";
}

/** Sticky webs: spiders (and whoever they're dragging) pass, everyone else gets stuck half the time */
export class StickyWeb extends SpiderStructure {
  override type = "/obj/structure/spider/stickyweb";
  override initialize() {
    super.initialize();
    if (prob(50)) this.iconState = "stickyweb2";
  }
  override canPass(mover: Movable, target: Turf, from: Turf | null) {
    if (mover instanceof GiantSpider) return true;
    if (mover instanceof Living) {
      if (mover.pulledBy instanceof GiantSpider) return true;
      if (prob(50)) {
        mover.toChat(`<span class='danger'>You get stuck in ${e(this.name)} for a moment.</span>`);
        return false;
      }
    } else if (mover.isType("/obj/item/projectile")) return prob(30);
    void target;
    void from;
    return true;
  }
}

export class EggCluster extends SpiderStructure {
  override type = "/obj/structure/spider/eggcluster";
  amountGrown = 0;
  playerSpiders = false;
  directive = "";
  poisonType = "/datum/reagent/toxin";
  poisonPerBite = 5;
  faction = ["spiders"];
  override initialize() {
    super.initialize();
    this.pixelX = rand(-3, 3);
    this.pixelY = rand(-3, 3);
    SSobj.processing.add(this);
  }
  process() {
    this.amountGrown += rand(0, 2);
    if (this.amountGrown < 100) return;
    for (let i = 0, n = rand(3, 12); i < n; i++) {
      const s = world.spawn<Spiderling>("/obj/structure/spider/spiderling", this.getTurf());
      s.faction = [...this.faction];
      s.directive = this.directive;
      s.playerSpiders = this.playerSpiders;
    }
    this.qdel();
    return PROCESS_KILL;
  }
}

/** Spiderlings skitter about, sometimes vanish into a vent and pop out of another, and grow up */
export class Spiderling extends SpiderStructure {
  override type = "/obj/structure/spider/spiderling";
  override anchored = false;
  amountGrown = 0;
  growAs: string | null = null;
  playerSpiders = false;
  directive = "";
  faction = ["spiders"];
  override initialize() {
    super.initialize();
    this.pixelX = rand(-6, 6);
    this.pixelY = rand(-6, 6);
    SSobj.processing.add(this);
  }
  process() {
    if (!this.loc?.isTurf()) return;
    if (prob(33)) {
      const d = pick([1, 2, 4, 8, 5, 6, 9, 10]);
      this.step(d);
      if (prob(40)) this.visibleMessage(`<span class='notice'>${e(this.name)} skitters${pick([" away", " around", ""])}.</span>`);
    } else if (prob(10)) {
      // Ventcrawl: into a nearby unwelded vent, out of another one on the same level
      const vent = [...world.inRange(this, 7)].find((a) => a.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && !(a as Atom & { welded?: boolean }).welded);
      if (vent) {
        const exits = [...world.atoms.values()].filter((a) => a !== vent && a.z === vent.z && a.isType("/obj/machinery/atmospherics/components/unary/vent_pump") && !(a as Atom & { welded?: boolean }).welded);
        if (exits.length) {
          if (prob(50)) this.visibleMessage(`<b>${e(this.name)} scrambles into the ventilation ducts!</b>`);
          const exit = pick(exits);
          this.forceMove(null);
          this.addTimer(() => {
            if (!this.destroyed) this.forceMove(exit.getTurf());
          }, rand(20, 60));
        }
      }
    }
    this.amountGrown += rand(0, 2);
    if (this.amountGrown < 100) return;
    if (!this.growAs) this.growAs = prob(3) ? pick([`${SPIDER}/tarantula`, `${SPIDER}/hunter/viper`, `${SPIDER}/nurse/midwife`]) : pick([SPIDER, `${SPIDER}/hunter`, `${SPIDER}/nurse`]);
    const s = world.spawn<GiantSpider>(this.growAs, this.getTurf());
    s.faction = [...this.faction];
    s.directive = this.directive;
    if (this.playerSpiders) {
      s.playableSpider = true;
      for (const p of world.players) if (p.mob instanceof Observer) p.toChat(`<span class='ghostalert'>Spider ${e(s.name)} can be controlled. Click it to play.</span>`);
    }
    this.qdel();
    return PROCESS_KILL;
  }
}

/** Something wrapped in silky spider web. Struggle out (a minute) or break it open */
export class Cocoon extends SpiderStructure {
  override type = "/obj/structure/spider/cocoon";
  override initialize() {
    super.initialize();
    this.iconState = pick(["cocoon1", "cocoon2", "cocoon3"]);
  }
  async containerResist(user: Mob) {
    user.toChat("<span class='notice'>You struggle against the tight bonds... (This will take about a minute.)</span>");
    this.visibleMessage(`You see something struggling and writhing in ${e(this.name)}!`);
    if ((await user.doAfter(600, this, { needHands: false })) && user.stat === Stat.Conscious && user.loc === this) this.qdel();
  }
  override qdel() {
    const t = this.getTurf();
    if (t && !this.destroyed) {
      this.visibleMessage(`<span class='warning'>${e(this.name)} splits open.</span>`);
      for (const a of [...this.contents]) (a as Movable).forceMove(t);
    }
    super.qdel();
  }
}

registerUI("spiderdirective", (p, _a, params) => {
  const m = p.mob;
  if (m instanceof GiantSpider) m.directive = String(params.text ?? "").replace(/[<>]/g, "").slice(0, 256);
});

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
      if (tempVent.destroyed || !isStationLevel(tempVent.z) || tempVent.welded) continue;
      const tempVentParent = tempVent.parents[0];
      if (tempVentParent && tempVentParent.otherAtmosmch.size > 20) vents.push(tempVent);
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
registerType(`${SPIDER}/tarantula`, Tarantula);
registerType("/obj/structure/spider", SpiderStructure);
registerType("/obj/structure/spider/stickyweb", StickyWeb);
registerType("/obj/structure/spider/eggcluster", EggCluster);
registerType("/obj/structure/spider/spiderling", Spiderling);
registerType("/obj/structure/spider/cocoon", Cocoon);
