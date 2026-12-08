// modules/antagonists/cult/cult_comms.dm: Communion and the spirits' Communion, the vote for a Master, and the Master's
// Final Reckoning, blood mark and Eldritch Pulse, with the ghosts' blood mark. Also the blood sense alert
// (_onclick/hud/alert.dm) that leads the cult to its target, and the Master's death rattle (status_effects/buffs.dm).
import { TimerFlag, deltimer, globalProc } from "../../engine/datum";
import { SOUTH } from "@vmstation/shared";
import { world } from "../../engine/world";
import { escapeHtml, type Atom } from "../../engine/atom";
import { Stat, type Mob } from "../../engine/mob";
import type { Turf } from "../../engine/turf";
import type { Movable } from "../../engine/movable";
import { SSprocessing } from "../../controllers/subsystems";
import { Human, isBlockedTurf } from "../mobs/human";
import { Living, registerScreenAlert, type AlertEntry, type ScreenAlert } from "../mobs/living";
import { Observer, followLink } from "../mobs/observer";
import { beam } from "../effects/beam";
import { livingSay, MAX_MESSAGE_LEN } from "../speech";
import { pollGroup } from "../ghost_poll";
import { prompts } from "../input";
import { ProcHolder } from "../spells/spell";
import { defineStatus } from "../status_effects";
import { addImage, removeImageEverywhere, type ViewerImage } from "../hallucination";
import { SSticker } from "../ticker";
import { log, LogCategory } from "../../log";
import { displayTimeText, englishList, getAngle, pick, pTheir, pThem, pTheyre } from "../util";
import type { Player } from "../../net/player";
import { CultAction } from "./cult_action";
import { cultHooks, Soulstone, type Construct } from "./constructs";
import { CultStructure } from "./cult_structures";
import { Cultist, CultMaster, CultTeam, EldergodObjective, SacrificeObjective, isCultist, removeCultist } from "./cult";

const e = escapeHtml;
/** CULT_POLL_WAIT: no Master in the round's first four minutes */
export const CULT_POLL_WAIT = 2400;
const ABOVE_MOB_LAYER = 4.1;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));
/** \the: proper names, the capitalised ones, go without */
const theName = (name: string) => (/^[A-Z]/.test(name) ? name : `the ${name}`);
/** get_dist() */
const getDist = (a: Turf, b: Turf) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/** The cultist datum on a mob's mind, the Master's included: has_antag_datum(/datum/antagonist/cult, TRUE) */
function cultDatumOf(M: Mob | null): Cultist | null {
  return M?.mind?.hasAntagDatum(Cultist) ?? null;
}

/** stripped_input(): trimmed, cut to length and HTML-encoded, or null for nothing */
function strippedInput(input: string | null): string | null {
  const text = input?.trim().slice(0, MAX_MESSAGE_LEN);
  return text ? e(text) : null;
}

/** What the cult hears, and the dead with a link to follow the speaker */
function cultBroadcast(user: Atom, message: string): void {
  for (const p of world.players) {
    const M = p.mob;
    if (!M) continue;
    if (isCultist(M)) M.toChat(message);
    else if (M instanceof Observer || M.stat === Stat.Dead) M.toChat(`${followLink(user)} ${message}`);
  }
}

/** /datum/action/innate/cult/comm */
export class CultComm extends CultAction {
  override name = "Communion";
  override desc = "Whispered words that all cultists can hear.<br><b>Warning:</b>Nearby non-cultists can still hear you.";
  override buttonIconState = "cult_comms";

  override activate(): void {
    void this.askMessage();
  }

  private async askMessage(): Promise<void> {
    const usr = this.owner;
    if (!usr) return;
    const input = strippedInput(await prompts.text(usr, "Voice of Blood", "Please choose a message to tell to the other acolytes.", MAX_MESSAGE_LEN));
    if (!input || !this.isAvailable()) return;
    this.cultistCommune(usr, input);
  }

  /** cultist_commune(): the message comes HTML-encoded */
  cultistCommune(user: Mob, message: string): void {
    if (!message || !(user instanceof Living)) return;
    livingSay(user, `#O bidai nabora se${pick(["'", "`"])}sma!`, { language: "common" });
    livingSay(user, `#${decodeHtml(message)}`);
    let title = "Acolyte";
    let span = "cult italic";
    if (user.mind?.hasAntagDatum(CultMaster)) {
      span = "cultlarge";
      title = "Master";
    } else if (!(user instanceof Human)) title = "Construct";
    const who = user.name.includes(user.realName) ? e(user.name) : `${e(user.realName)} (as ${e(user.name)})`;
    cultBroadcast(user, `<span class='${span}'><b>${title} ${who}:</b> ${message}</span>`);
    log(LogCategory.Say, `[cult] ${user.ckey}/${user.name}: ${decodeHtml(message)}`);
  }
}

/** html_decode() */
function decodeHtml(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

/** /datum/action/innate/cult/comm/spirit: a Dark Spirit's voice */
export class CultSpiritComm extends CultComm {
  override name = "Spiritual Communion";
  override desc = "Conveys a message from the spirit realm that all cultists can hear.";

  /** Its body a cultist, the spirit needs nothing else */
  override isAvailable(): boolean {
    return isCultist(this.owner?.mind?.current);
  }

  override cultistCommune(user: Mob, message: string): void {
    if (!message) return;
    cultBroadcast(user, `<span class='cultboldtalic'>The ${e(user.name)}: ${message}</span>`);
  }
}

/** Every vote button there is, so a Master's election can take them all away */
const masterVotes = new Set<MasterVote>();

/** /datum/action/innate/cult/mastervote */
export class MasterVote extends CultAction {
  override name = "Assert Leadership";
  override buttonIconState = "cultvote";

  constructor() {
    super();
    masterVotes.add(this);
  }

  override isAvailable(): boolean {
    const C = cultDatumOf(this.owner);
    if (!C || C.cultTeam?.cultVoteCalled || !(this.owner instanceof Human)) return false;
    return super.isAvailable();
  }

  override activate(): void {
    void this.confirm();
  }

  private async confirm(): Promise<void> {
    const owner = this.owner;
    if (!owner) return;
    const choice = await prompts.alert(owner, "The mantle of leadership is heavy. Success in this role requires an expert level of communication and experience. Are you sure?", "", ["Yes", "No"]);
    if (choice !== "Yes" || !this.isAvailable()) return;
    const C = cultDatumOf(owner);
    if (C?.cultTeam && owner instanceof Living) void pollCultists(owner, C.cultTeam);
  }

  override destroy(): void {
    masterVotes.delete(this);
    super.destroy();
  }
}

/** pollCultists(): the cult votes on a Master; a majority of those asked makes one */
export async function pollCultists(nominee: Living, team: CultTeam): Promise<boolean> {
  if (world.time < CULT_POLL_WAIT) {
    nominee.toChat(`It would be premature to select a leader while everyone is still settling in, try again in ${displayTimeText(CULT_POLL_WAIT - world.time)}.`);
    return false;
  }
  // Somebody's trying to be a master; nobody else gets to try
  team.cultVoteCalled = true;
  for (const B of team.members) {
    const current = B.current;
    if (!current) continue;
    current.updateHud();
    if (current.incapacitated()) continue;
    current.client?.sendSound({ file: "sound/hallucinations/im_here1.ogg", volume: 100 });
    current.toChat(`<span class='cultlarge'>Acolyte ${e(nominee.name)} has asserted that ${pTheyre(nominee)} worthy of leading the cult. A vote will be called shortly.</span>`);
  }
  await sleep(100);
  const askedCultists: Mob[] = [];
  for (const B of team.members) {
    const current = B.current;
    if (!current || current === nominee || current.incapacitated()) continue;
    current.client?.sendSound({ file: "sound/magic/exit_blood.ogg", volume: 100 });
    askedCultists.push(current);
  }
  const asked = askedCultists.map((M) => M.client).filter((p): p is Player => !!p);
  const yesVoters = await pollGroup(`${nominee.name} seeks to lead your cult, do you support ${pThem(nominee)}?`, asked, 30);
  const fail = (message: string) => {
    team.cultVoteCalled = false;
    for (const B of team.members) {
      const current = B.current;
      if (!current) continue;
      current.updateHud();
      if (!current.incapacitated()) current.toChat(`<span class='cultlarge'>${message}</span>`);
    }
    return false;
  };
  if (nominee.destroyed || nominee.incapacitated()) return fail(`${e(nominee.name)} has died in the process of attempting to win the cult's support!`);
  if (!nominee.mind) return fail(`${e(nominee.name)} has gone catatonic in the process of attempting to win the cult's support!`);
  if (yesVoters.length <= askedCultists.length * 0.5) return fail(`${e(nominee.name)} could not win the cult's support and shall continue to serve as an acolyte.`);
  team.cultMaster = nominee;
  removeCultist(nominee.mind, true);
  nominee.mind.addAntagDatum(new CultMaster());
  for (const B of team.members) {
    const current = B.current;
    if (!current) continue;
    for (const vote of [...masterVotes]) if (vote.owner === current) vote.remove(current);
    if (!current.incapacitated()) current.toChat(`<span class='cultlarge'>${e(nominee.name)} has won the cult's support and is now their master. Follow ${pTheir(nominee)} orders to the best of your ability!</span>`);
  }
  return true;
}

/** /datum/action/innate/cult/master: the Master's, until Nar'Sie comes */
abstract class MasterAction extends CultAction {
  override isAvailable(): boolean {
    if (!this.owner?.mind?.hasAntagDatum(CultMaster) || cultHooks.cultNarsie?.()) return false;
    return super.isAvailable();
  }
}

const RECKONING_CHANTS = ["C'arta forbici!", "Pleggh e'ntrath!", "Barhah hra zar'garis!", "N'ath reth sh'yro eth d'rekkathnor!!!"];

/** /datum/action/innate/cult/master/finalreck: once, the whole living cult to the Master's side */
export class FinalReckoning extends MasterAction {
  override name = "Final Reckoning";
  override desc = "A single-use spell that brings the entire cult to the master's location.";
  override buttonIconState = "sintouch";

  override activate(): void {
    void this.reckoning();
  }

  private async reckoning(): Promise<void> {
    const owner = this.owner;
    const antag = cultDatumOf(owner);
    if (!owner || !antag?.cultTeam) return;
    for (let i = 1; i <= 4; i++) {
      this.chant(owner, i);
      const here = owner.getTurf();
      const destinations = here ? [...world.turfsInRange(here, 1)].filter((T) => T !== here && !isBlockedTurf(T, true)) : [];
      if (!destinations.length) {
        owner.toChat("<span class='warning'>You need more space to summon your cult!</span>");
        return;
      }
      if (!(await owner.doAfter(30, owner))) return;
      for (const B of antag.cultTeam.members) {
        const current = B.current;
        if (!current || current.stat === Stat.Dead) continue;
        const mobloc = current.getTurf();
        switch (i) {
          case 1:
            if (mobloc) world.spawn("/obj/effect/temp_visual/cult/sparks", mobloc, { dir: current.dir });
            mobloc?.playSound("sparks", 50, true);
            break;
          case 2:
            if (mobloc) world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", mobloc, { dir: current.dir });
            mobloc?.playSound("sparks", 75, true);
            break;
          case 3:
            if (mobloc) world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", mobloc, { dir: current.dir });
            mobloc?.playSound("sparks", 100, true);
            break;
          case 4: {
            mobloc?.playSound("sound/magic/exit_blood.ogg", 100, true);
            if (current === owner) break;
            const final = pick(destinations);
            if (current.loc instanceof Soulstone) current.loc.releaseShades(owner);
            current.dir = SOUTH;
            world.spawn("/obj/effect/temp_visual/cult/blood", final);
            current.addTimer(() => reckon(current, final), 10);
          }
        }
      }
    }
    antag.cultTeam.reckoningComplete = true;
    this.remove(owner);
  }

  private chant(owner: Mob, chantNumber: number): void {
    if (owner instanceof Living) livingSay(owner, RECKONING_CHANTS[chantNumber - 1], { language: "common", forced: "cult invocation" });
    if (chantNumber > 1) owner.getTurf()?.playSound("sound/magic/clockwork/narsie_attack.ogg", 25 + 25 * chantNumber, true);
  }
}

/** /mob/proc/reckon(): out of the blood beside the Master */
function reckon(M: Mob, final: Turf): void {
  const T = M.getTurf();
  if (T) world.spawn("/obj/effect/temp_visual/cult/blood/out", T);
  M.forceMove(final);
}

/** The glowing mark on the cult's target, for the cult's eyes only */
function bloodTargetImage(target: Atom): ViewerImage {
  // RESET_COLOR, and set against the target's own pixel offsets
  return { on: target, overlay: { icon: "icons/effects/cult_target", state: "glow", layer: ABOVE_MOB_LAYER, px: -target.pixelX, py: -target.pixelY } };
}

/** The cult hears of its new target and sees it marked */
function announceBloodTarget(team: CultTeam, marker: Mob): void {
  const target = team.bloodTarget!;
  const A = target.getTurf()?.area;
  for (const B of SSticker.mode?.cult ?? []) {
    const current = B.current;
    if (!current || current.stat === Stat.Dead || !current.client) continue;
    current.toChat(`<span class='cultlarge'><b>${e(marker.name)} has marked ${e(target.name)} in the ${e(A?.name ?? "")} as the cult's top priority, get there immediately!</b></span>`);
    current.client.sendSound({ file: pick(["sound/hallucinations/over_here2.ogg", "sound/hallucinations/over_here3.ogg"]), volume: 75 });
    addImage(current, team.bloodTargetImage!);
  }
}

/** reset_blood_target(): the mark expires */
export function resetBloodTarget(team: CultTeam): void {
  for (const B of team.members) {
    const current = B.current;
    if (!current || current.stat === Stat.Dead || !current.client) continue;
    if (team.bloodTarget) current.toChat("<span class='cultlarge'><b>The blood mark has expired!</b></span>");
  }
  // QDEL_NULL(): gone from every client that saw it
  if (team.bloodTargetImage) removeImageEverywhere(team.bloodTargetImage);
  team.bloodTargetImage = null;
  team.bloodTarget = null;
}

/** /datum/action/innate/cult/master/cultmark */
export class MasterCultMark extends MasterAction {
  override name = "Mark Target";
  override desc = "Marks a target for the cult.";
  override buttonIconState = "cult_mark";
  cooldown = 0;
  readonly baseCooldown = 1200;
  readonly CM = new CultMarkHolder(this);

  override isAvailable(): boolean {
    if (this.cooldown > world.time) {
      if (!this.CM.active) this.owner?.toChat(`<span class='cultlarge'><b>You need to wait ${displayTimeText(this.cooldown - world.time)} before you can mark another target!</b></span>`);
      return false;
    }
    return super.isAvailable();
  }

  protected override buttonAvailable(): boolean {
    return this.cooldown <= world.time && super.isAvailable();
  }

  override activate(): void {
    if (this.owner) this.CM.toggle(this.owner);
  }

  override destroy(): void {
    this.CM.qdel();
    super.destroy();
  }
}

/** /obj/effect/proc_holder/cultmark: the Master's next click marks the target */
class CultMarkHolder extends ProcHolder {
  override type = "/obj/effect/proc_holder/cultmark";
  override rangedMousepointer = "icons/effects/cult_target.dmi";
  override hasAction = false;

  constructor(private attachedAction: MasterCultMark | null) {
    super();
  }

  toggle(user: Mob): void {
    if (this.active) this.removeRangedAbility("<span class='cult'>You cease the marking ritual.</span>");
    else this.addRangedAbility(user, "<span class='cult'>You prepare to mark a target for your cult...</span>");
  }

  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    if (user.incapacitated()) {
      this.removeRangedAbility();
      return true;
    }
    const T = user.getTurf();
    if (!T) return false;
    const C = cultDatumOf(caller);
    const action = this.attachedAction;
    if (!world.inView(T, target, 7) || !C?.cultTeam || !action) return false;
    const team = C.cultTeam;
    if (team.bloodTarget) {
      user.toChat("<span class='cult'>The cult has already designated a target!</span>");
      return false;
    }
    team.bloodTarget = target;
    action.cooldown = world.time + action.baseCooldown;
    const owner = action.owner;
    owner?.addTimer(() => owner.updateHud(), action.baseCooldown);
    team.bloodTargetImage = bloodTargetImage(target);
    announceBloodTarget(team, user);
    owner?.updateHud();
    this.removeRangedAbility("<span class='cult'>The marking rite is complete! It will last for 90 seconds.</span>");
    team.bloodTargetResetTimer = globalProc.addTimer(() => resetBloodTarget(team), 900, TimerFlag.Stoppable);
    return false;
  }

  override destroy(): void {
    this.attachedAction = null;
    super.destroy();
  }
}

/** /datum/action/innate/cult/ghostmark: a Dark Spirit marks whatever it orbits */
export class GhostMark extends CultAction {
  override name = "Blood Mark your Target";
  override desc = "Marks whatever you are orbitting - for the entire cult to track.";
  override buttonIconState = "cult_mark";
  cooldown = 0;
  readonly baseCooldown = 600;

  /** A spirit whose body has left the cult loses the button */
  override isAvailable(): boolean {
    if (this.owner instanceof Observer && isCultist(this.owner.mind?.current)) return true;
    this.qdel();
    return false;
  }

  /** reset_button() */
  private resetButton(): void {
    const owner = this.owner;
    if (!owner) return;
    this.name = "Blood Mark your Target";
    this.desc = "Marks whatever you are orbitting - for the entire cult to track.";
    this.buttonIconState = "cult_mark";
    this.updateButtonIcon();
    owner.client?.sendSound({ file: "sound/magic/enter_blood.ogg", volume: 100 });
    owner.toChat("<span class='cultbold'>Your previous mark is gone - you are now ready to create a new blood mark.</span>");
  }

  override activate(): void {
    const owner = this.owner as Observer;
    const team = cultDatumOf(owner)?.cultTeam;
    if (!team) return;
    if (team.bloodTarget) {
      if (this.cooldown > world.time) {
        resetBloodTarget(team);
        owner.toChat("<span class='cultbold'>You have cleared the cult's blood target!</span>");
        deltimer(team.bloodTargetResetTimer);
        return;
      }
      owner.toChat("<span class='cultbold'>The cult has already designated a target!</span>");
      return;
    }
    if (this.cooldown > world.time) {
      owner.toChat("<span class='cultbold'>You aren't ready to place another blood mark yet!</span>");
      return;
    }
    const target = owner.orbiting ?? owner.getTurf();
    if (!target) return;
    team.bloodTarget = target;
    this.cooldown = world.time + this.baseCooldown;
    owner.addTimer(() => owner.updateHud(), this.baseCooldown);
    team.bloodTargetImage = bloodTargetImage(target);
    owner.client?.sendSound({ file: pick(["sound/hallucinations/over_here2.ogg", "sound/hallucinations/over_here3.ogg"]), volume: 75 });
    addImage(owner, team.bloodTargetImage);
    announceBloodTarget(team, owner);
    owner.toChat(`<span class='cultbold'>You have marked the ${e(target.name)} for the cult! It will last for ${displayTimeText(this.baseCooldown)}.</span>`);
    this.name = "Clear the Blood Mark";
    this.desc = "Remove the Blood Mark you previously set.";
    this.buttonIconState = "emp";
    this.updateButtonIcon();
    team.bloodTargetResetTimer = globalProc.addTimer(() => resetBloodTarget(team), this.baseCooldown, TimerFlag.Stoppable);
    owner.addTimer(() => this.resetButton(), this.baseCooldown);
  }
}

/** /datum/action/innate/cult/master/pulse: seize a cultist or cult structure, then put it somewhere else */
export class MasterPulse extends MasterAction {
  override name = "Eldritch Pulse";
  override desc = "Seize upon a fellow cultist or cult structure and teleport it to a nearby location.";
  override iconIcon = "icons/mob/actions/actions_spells";
  override buttonIconState = "arcane_barrage";
  cooldown = 0;
  readonly baseCooldown = 150;
  throwing = false;
  throwee: Movable | null = null;
  readonly PM = new PulseHolder(this);

  override isAvailable(): boolean {
    if (!this.owner?.mind?.hasAntagDatum(CultMaster)) return false;
    if (this.cooldown > world.time) {
      if (!this.PM.active) this.owner.toChat(`<span class='cultlarge'><b>You need to wait ${displayTimeText(this.cooldown - world.time)} before you can pulse again!</b></span>`);
      return false;
    }
    return super.isAvailable();
  }

  protected override buttonAvailable(): boolean {
    return !!this.owner?.mind?.hasAntagDatum(CultMaster) && this.cooldown <= world.time && super.isAvailable();
  }

  override activate(): void {
    if (this.owner) this.PM.toggle(this.owner);
  }

  override destroy(): void {
    this.PM.qdel();
    super.destroy();
  }
}

/** /obj/effect/proc_holder/pulse: one click to seize, another to send */
class PulseHolder extends ProcHolder {
  override type = "/obj/effect/proc_holder/pulse";
  override rangedMousepointer = "icons/effects/throw_target.dmi";
  override hasAction = false;

  constructor(private attachedAction: MasterPulse | null) {
    super();
  }

  toggle(user: Mob): void {
    if (this.active) {
      this.removeRangedAbility("<span class='cult'>You cease your preparations...</span>");
      if (this.attachedAction) this.attachedAction.throwing = false;
    } else this.addRangedAbility(user, "<span class='cult'>You prepare to tear through the fabric of reality...</span>");
  }

  override interceptClickOn(caller: Mob, params: Record<string, unknown>, target: Atom): boolean {
    if (super.interceptClickOn(caller, params, target)) return true;
    const user = this.rangedAbilityUser!;
    if (user.incapacitated()) {
      this.removeRangedAbility();
      return true;
    }
    const T = user.getTurf();
    const action = this.attachedAction;
    if (!T || !action || !world.inView(T, target, 7)) return false;
    if ((!(isCultist(target as Mob) || target instanceof CultStructure) || target === caller) && !action.throwing) return false;
    if (!action.throwing) {
      action.throwing = true;
      action.throwee = target as Movable;
      user.client?.sendSound({ file: "sound/weapons/thudswoosh.ogg", volume: 100 });
      user.toChat(`<span class='cult'><b>You reach through the veil with your mind's eye and seize ${e(target.name)}!</b></span>`);
      return false;
    }
    const throwee = action.throwee!;
    const from = throwee.getTurf();
    if (from) world.spawn("/obj/effect/temp_visual/cult/sparks", from, { dir: user.dir });
    const to = target.getTurf();
    if (!from || !to || getDist(from, to) >= 16) return false;
    // No volume given, so the sound plays at none
    target.playSound("sound/magic/exit_blood.ogg", 0);
    beam(throwee, target, "sendbeam", "icons/effects/beam.dmi", 4);
    throwee.forceMove(to);
    world.spawn("/obj/effect/temp_visual/cult/sparks", to, { dir: user.dir });
    action.throwing = false;
    action.cooldown = world.time + action.baseCooldown;
    this.removeRangedAbility(`<span class='cult'>A pulse of blood magic surges through you as you shift ${e(throwee.name)} through time and space.</span>`);
    caller.updateHud();
    caller.addTimer(() => caller.updateHud(), action.baseCooldown);
    return false;
  }

  override destroy(): void {
    this.attachedAction = null;
    super.destroy();
  }
}

/** /obj/screen/alert/bloodsense: where the cult must go next, turning to point at its target */
class BloodsenseAlert implements ScreenAlert {
  private iconState = "cult_sense";
  private desc = "Allows you to sense blood that is manipulated by dark magicks.";
  /** The arrow's turn, in degrees clockwise */
  private angle = 0;
  private overlays: NonNullable<AlertEntry["image"]> = [];
  /** A construct following its master instead */
  cviewer: Construct | null = null;
  destroyed = false;
  private shown = "";

  constructor(private readonly mobViewer: Living) {
    SSprocessing.processing.add(this);
  }

  hudEntry(): Partial<AlertEntry> {
    return { state: this.iconState, desc: this.desc, angle: this.angle || undefined, image: this.overlays.length ? this.overlays : undefined };
  }

  process(): void {
    this.sense();
    const shown = JSON.stringify(this.hudEntry());
    if (shown === this.shown) return;
    this.shown = shown;
    this.mobViewer.updateHud();
  }

  private sense(): void {
    if (!this.mobViewer.mind) return;
    const antag = cultDatumOf(this.mobViewer);
    const team = antag?.cultTeam;
    if (!team) return;
    const sacObjective = team.objectives.find((O): O is SacrificeObjective => O instanceof SacrificeObjective);
    let bloodTarget: Atom | null = null;
    if (team.bloodTarget) {
      if (!team.bloodTarget.getTurf()) team.bloodTarget = null;
      else bloodTarget = team.bloodTarget;
    }
    const C = this.cviewer;
    if (C?.seeking && C.master) {
      bloodTarget = C.master;
      this.desc = `Your blood sense is leading you to ${e(C.master.name)}`;
    }
    if (!bloodTarget) {
      if (sacObjective && !sacObjective.checkCompletion()) {
        if (this.iconState === "runed_sense0") return;
        this.angle = 0;
        this.iconState = "runed_sense0";
        this.desc = `Nar'Sie demands that ${e(sacObjective.target?.name ?? "")} be sacrificed before the summoning ritual can begin.`;
        // The flattened target, shifted and cropped to fit
        this.overlays = (sacObjective.sacImage ?? []).map((L) => ({ ...L, px: 1, py: -3, crop: [5, 0, 20, 25] as [number, number, number, number] }));
        return;
      }
      const summonObjective = team.objectives.find((O): O is EldergodObjective => O instanceof EldergodObjective);
      if (!summonObjective) return;
      this.desc = `The sacrifice is complete, summon Nar'Sie! The summoning can only take place in ${e(englishList(summonObjective.summonSpots.map((A) => A.name)))}!`;
      if (this.iconState === "runed_sense1") return;
      this.angle = 0;
      this.iconState = "runed_sense1";
      this.overlays = [{ icon: "icons/mob/screen_alert", state: "mini_nar" }];
      return;
    }
    const P = bloodTarget.getTurf();
    const Q = this.mobViewer.getTurf();
    // On another level, the target is past sensing; the arrow keeps its turn
    if (!P || !Q || P.z !== Q.z) {
      this.iconState = "runed_sense2";
      this.desc = "You can no longer sense your target's presence.";
      return;
    }
    const areaName = e(P.area?.name ?? "");
    if (bloodTarget instanceof Living) this.desc = `You are currently tracking ${e(bloodTarget.realName)} in ${areaName}.`;
    else this.desc = `You are currently tracking ${e(bloodTarget.name)} in ${areaName}.`;
    const targetDist = getDist(P, Q);
    this.overlays = [];
    if (targetDist <= 1) this.iconState = "runed_sense2";
    else if (targetDist <= 64) this.iconState = `arrow${8 - Math.floor((targetDist - 2) / 7)}`;
    else if (targetDist <= 400) this.iconState = "arrow";
    this.angle = getAngle(Q, P);
  }

  destroy(): void {
    this.cviewer = null;
    this.destroyed = true;
    SSprocessing.processing.delete(this);
  }
}
registerScreenAlert("/obj/screen/alert/bloodsense", (viewer) => new BloodsenseAlert(viewer));

/** deathrattle(): the cult hears where its Master fell, unless Nar'Sie is here */
function masterDeathrattle(owner: Living): void {
  if (cultHooks.cultNarsie?.()) return;
  const A = owner.getTurf()?.area;
  for (const B of SSticker.mode?.cult ?? []) {
    const M = B.current;
    if (!(M instanceof Living)) continue;
    M.client?.sendSound({ file: "sound/hallucinations/veryfar_noise.ogg", volume: 100 });
    M.toChat(`<span class='cultlarge'>The Cult's Master, ${e(owner.name)}, has fallen in ${e(theName(A?.name ?? ""))}!</span>`);
  }
}

// /datum/status_effect/cult_master: the death rattle, on death and when the mastery ends
defineStatus({
  id: "cult_master",
  duration: -1,
  onRemoveOnMobDelete: true,
  apply: (s) => {
    s.data.alive = true;
  },
  tick: (s) => {
    if (s.owner.stat !== Stat.Dead && !s.data.alive) {
      s.data.alive = true;
      return;
    }
    if (s.owner.stat === Stat.Dead && s.data.alive) {
      s.data.alive = false;
      masterDeathrattle(s.owner);
    }
  },
  remove: (s) => masterDeathrattle(s.owner),
});
