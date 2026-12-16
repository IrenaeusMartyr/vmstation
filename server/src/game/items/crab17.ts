// Protocol CRAB-17: the suspicious phone and the spacecoin market it drops on the station, which drains every account into
// its owner's until it's destroyed or everyone has cashed out. game/objects/items/crab17.dm
import type { Overlay } from "@vmstation/shared";
import { escapeHtml as e } from "../../engine/atom";
import { theStationAreas } from "../../engine/area";
import { Item } from "../../engine/item";
import type { Mob } from "../../engine/mob";
import { registerType } from "../../engine/registry";
import type { Turf } from "../../engine/turf";
import { world } from "../../engine/world";
import { SSfastprocess } from "../../controllers/subsystems";
import { priorityAnnounce } from "../announce";
import { accounts, getAccount } from "../bank_accounts";
import type { Account } from "../economy";
import { Effect } from "../effects/effects";
import { explosion } from "../explosion";
import { prompts } from "../input";
import { Human } from "../mobs/human";
import { processSpacemove } from "../mobs/spacemove";
import { Structure } from "../objects/structures";
import { deadchatBroadcast } from "../speech";
import { pick, rand } from "../util";
import { IdCard } from "./items";

/** get_safe_random_station_turf(): an open tile with nothing dense on it, in a station area picked at random */
function safeRandomStationTurf(): Turf | null {
  const types = theStationAreas();
  const areas = [...world.areas.values()].filter((A) => types.has(A.type));
  for (let i = 0; i < 5 && areas.length; i++) {
    const open = pick(areas).turfs.filter((T) => !T.density && !T.contents.some((O) => O.isType("/obj") && O.density));
    if (open.length) return pick(open);
  }
  return null;
}

/** /obj/item/suspiciousphone */
export class SuspiciousPhone extends Item {
  override type = "/obj/item/suspiciousphone";
  dumped = false;
  override attackSelf(user: Mob) {
    if (!(user instanceof Human)) return void user.toChat("<span class='warning'>This device is too advanced for you!</span>");
    if (this.dumped) return void user.toChat("<span class='warning'>You already activated Protocol CRAB-17.</span>");
    void this.dump(user);
  }
  private async dump(user: Human) {
    if ((await prompts.alert(user, "Are you sure you want to crash this market with no survivors?", "Protocol CRAB-17", ["Yes", "No"])) !== "Yes") return;
    // Not twice from two prompts
    if (this.dumped || this.destroyed) return;
    const T = safeRandomStationTurf();
    if (!T) return;
    world.spawn("/obj/effect/dumpeetTarget", T, { bogdanoff: user });
    this.dumped = true;
  }
}

/** How long each stage of the market unfolding takes, and what it does */
type Stage = [delay: number, run: (M: CheckoutMachine) => void];
const STAGES: Stage[] = [
  [10, (M) => (M.click(), M.cut("flaps"))],
  [10, (M) => (M.click(), M.cut("hatch"))],
  [
    30,
    (M) => {
      M.playSound("sound/machines/twobeep.ogg", 50);
      M.add("hologram", "holosign", "legs_extending");
      M.cut("legs_retracted");
      M.pixelZ += 4;
    },
  ],
  [
    5,
    (M) => {
      M.add("legs_extended");
      M.cut("legs_extending");
      M.pixelZ += 4;
    },
  ],
  [20, (M) => M.add("screen_lines")],
  [5, (M) => M.cut("screen_lines")],
  [5, (M) => M.add("screen_lines", "screen")],
  [5, (M) => (M.playSound("sound/machines/triple_beep.ogg", 50), M.add("text"))],
  [
    10,
    (M) => {
      M.cut("legs_extended", "screen", "screen_lines", "text");
      M.add("legs", "screen", "screen_lines", "text");
      SSfastprocess.processing.add(M);
    },
  ],
];
/** The parts that float above it */
const RAISED = new Set(["hologram", "holosign"]);

/** /obj/structure/checkoutmachine */
export class CheckoutMachine extends Structure {
  override type = "/obj/structure/checkoutmachine";
  accountsToRob: Account[] = [];
  /** Whoever called it down, whose account it all goes to */
  bogdanoff: Human | null = null;
  private readonly parts = new Set(["flaps", "hatch", "legs_retracted"]);

  override initialize() {
    super.initialize();
    this.updateIcon();
    this.addTimer(() => this.startUp(), 50);
    // It destroys itself after 8 minutes
    this.addTimer(() => this.qdel(), 4800);
  }
  override destroy() {
    for (const B of this.accountsToRob) B.beingDumped = false;
    SSfastprocess.processing.delete(this);
    priorityAnnounce(`The credit deposit machine at ${this.getTurf()?.area.name} has been destroyed. Station funds have stopped draining!`, "", "sound/ai/attention", null, "CRAB-17 Protocol");
    explosion(this, 0, 0, 1, null, true, false, 2);
    super.destroy();
  }
  override buildOverlays(): Overlay[] {
    return [...this.parts].map((state) => ({ icon: this.icon, state, ...(RAISED.has(state) && { py: 16 }) }));
  }
  add(...parts: string[]) {
    for (const p of parts) this.parts.add(p);
    this.updateIcon();
  }
  cut(...parts: string[]) {
    for (const p of parts) this.parts.delete(p);
    this.updateIcon();
  }
  click() {
    this.playSound("sound/machines/click.ogg", 15, true);
  }

  /** startUp(): it drains from the moment it lands, but takes a while to get going, so those nearby can reach it */
  private startUp() {
    const owner = this.bogdanoff?.getBankAccount();
    this.accountsToRob = [...accounts.values()].filter((B) => B !== owner);
    for (const B of this.accountsToRob) B.dumpeet();
    this.dump();
    let delay = 0;
    for (const [wait, run] of STAGES) this.addTimer(() => run(this), (delay += wait));
  }
  /** dump(): between 5% and 15% of what's left in each account, every 15 seconds */
  private dump() {
    const percent = rand(5, 15);
    const owner = this.bogdanoff?.getBankAccount();
    for (const B of this.accountsToRob) {
      const amount = (B.balance * percent) / 100;
      if (!B.beingDumped || !owner || !B.adjustMoney(-amount)) continue;
      owner.adjustMoney(amount);
      B.bankCardTalk(`You have lost ${percent}% of your funds! A spacecoin credit deposit machine is located at: ${this.getTurf()?.area.name}.`);
    }
    this.addTimer(() => this.dump(), 150);
  }
  process() {
    const dir = pick([1, 2, 4, 8]);
    if (processSpacemove(this, dir)) this.step(dir, true);
  }

  override examine(user: Mob) {
    return [...super.examine(user), `<span class='info'>It's integrated integrity meter reads: <b>HEALTH: ${this.objIntegrity}</b>.</span>`];
  }
  /** check_if_finished() */
  private finished() {
    return !this.accountsToRob.some((B) => B.beingDumped);
  }
  override async attackBy(W: Item, user: Mob, params?: Record<string, unknown>): Promise<boolean> {
    if (this.finished()) {
      this.qdel();
      return true;
    }
    if (!(W instanceof IdCard)) return super.attackBy(W, user, params);
    const account = getAccount(W.account);
    if (!account) user.toChat("<span class='warning'>This card does not have a registered account!</span>");
    else if (!account.beingDumped) user.toChat("<span class='warning'>It appears that your funds are safe from draining!</span>");
    else if ((await user.doAfter(40, this)) && account.beingDumped) {
      user.toChat("<span class='warning'>You quickly cash out your funds to a more secure banking location. Funds are safu.</span>");
      account.beingDumped = false;
      account.withdrawDelay = 0;
      if (this.finished()) this.qdel();
    }
    return true;
  }
}

/** /obj/effect/dumpeetTarget: where it's about to land */
export class DumpeetTarget extends Effect {
  override type = "/obj/effect/dumpeetTarget";
  bogdanoff: Human | null = null;
  override initialize() {
    super.initialize();
    this.addTimer(() => this.startLaunch(), 100);
    for (const p of world.players) if (p.mob && !p.mob.isType("/mob/dead/new_player")) p.playSoundLocal({ file: "sound/items/dump_it.ogg", volume: 20 });
    deadchatBroadcast("Protocol CRAB-17 has been activated. A space-coin market has been launched at the station!", "", { turf: this.getTurf() });
  }
  private startLaunch() {
    const T = this.getTurf();
    priorityAnnounce(`The spacecoin bubble has popped! Get to the credit deposit machine at ${e(T?.area.name ?? "")} and cash out before you lose all of your funds!`, "", "sound/ai/attention", null, "CRAB-17 Protocol");
    world.spawn("/obj/effect/dumpeetFall", T);
    this.playSound("sound/weapons/mortar_whistle.ogg", 70, true);
    this.addTimer(() => {
      this.playSound("explosion", 80, true);
      world.spawn("/obj/structure/checkoutmachine", T, { bogdanoff: this.bogdanoff });
      this.qdel();
    }, 5);
  }
}

/** /obj/effect/dumpeetFall: the market coming down, 300 pixels in half a second */
export class DumpeetFall extends Effect {
  override type = "/obj/effect/dumpeetFall";
  override initialize() {
    super.initialize();
    world.fx({ kind: "animate", id: this.id, offsets: [{ px: 0, py: 0, ms: 0 }, { px: 0, py: -8 - this.pixelZ, ms: 500 }] }, this);
    this.addTimer(() => this.qdel(), 5);
  }
}

registerType("/obj/item/suspiciousphone", SuspiciousPhone);
registerType("/obj/structure/checkoutmachine", CheckoutMachine);
registerType("/obj/effect/dumpeetTarget", DumpeetTarget);
registerType("/obj/effect/dumpeetFall", DumpeetFall);
