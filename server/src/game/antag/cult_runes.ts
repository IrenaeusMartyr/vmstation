// modules/antagonists/cult/runes.dm: the runes a cult scribes in blood, each its own type with its own invoke(); with
// ritual.dm's scribing with the ritual dagger and rune_spawn_action.dm's runes that constructs summon under themselves.
import { dirName, dirTo, type Overlay } from "@vmstation/shared";
import { world } from "../../engine/world";
import { ColourPriority, escapeHtml, type Atom } from "../../engine/atom";
import { Stat, Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import type { Movable } from "../../engine/movable";
import type { Turf } from "../../engine/turf";
import { Trait } from "../../engine/traits";
import { registerType } from "../../engine/registry";
import { resolvedVars, subtypesOf } from "../../engine/typetree";
import { game } from "../hooks";
import { Effect } from "../effects/effects";
import { beam } from "../effects/beam";
import { doTeleport, TELEPORT_CHANNEL_CULT } from "../effects/teleport";
import { isAwayLevel, isMiningLevel, isStationLevel } from "../levels";
import { Carbon, Human, isBlockedTurf } from "../mobs/human";
import { Living } from "../mobs/living";
import { Silicon, Cyborg } from "../mobs/silicon";
import { Observer, notifyGhosts } from "../mobs/observer";
import { takeOverallDamage } from "../mobs/bodyparts";
import { antiMagicCheck } from "../combat/anti_magic";
import { addDataHudTo, HudType, removeDataHudFrom } from "../huds";
import { displayTimeText, englishList, pick, rand } from "../util";
import { livingSay } from "../speech";
import { prompts } from "../input";
import { equipOutfit } from "../jobs";
import { isBannedFrom, pollGhostCandidates } from "../ghost_poll";
import { priorityAnnounce, messageAdmins } from "../announce";
import { empulse } from "../explosion";
import { SSevents } from "../events/events";
import { SSticker } from "../ticker";
import { applyStatus, defineStatus, hasStatus } from "../status_effects";
import { keyName } from "../investigate";
import { log, LogCategory } from "../../log";
import { mindOf } from "../mind";
import { addCultist, Cultist, isConvertableToCult, isCultist, SacrificeObjective } from "./cult";
import { CultSpiritComm, GhostMark } from "./cult_comms";
import { CultAction } from "./cult_action";
import { actionsOf } from "../action";
import { BloodMagic } from "./cult_magic";
import { Soulstone } from "./constructs";
import { CultBlade } from "./cult_items";
import { isServant } from "./clockcult";
import { SpecialRole } from "./roles";
import { Narsie } from "./narsie";

const e = escapeHtml;
const RUNE_COLOR_RED = "#FF0000";
const RUNE_COLOR_DARKRED = "#7D1717";
const RUNE_COLOR_MEDIUMRED = "#C80000";
/** SOULS_TO_REVIVE: the sacrifices each revive costs */
const SOULS_TO_REVIVE = 3;
const ABOVE_MOB_LAYER = 4.1;
/** SEE_INVISIBLE_OBSERVER */
const SEE_INVISIBLE_OBSERVER = 60;
const sleep = (ds: number) => new Promise<void>((r) => setTimeout(r, ds * 100));

/** GLOB.sacrificed: the minds, and the mindless mobs, given to the Geometer */
const sacrificed: unknown[] = [];
/** GLOB.teleport_runes */
const teleportRunes = new Set<TeleportRune>();
/** GLOB.wall_runes */
const wallRunes = new Set<WallRune>();

/** The cult datum of a mob's mind, the Master's included */
const cultDatumOf = (M: Mob | null | undefined) => M?.mind?.hasAntagDatum(Cultist) ?? null;

const pTheir = (M: Atom) => ({ male: "his", female: "her", plural: "their" } as Record<string, string>)[(M as { gender?: string }).gender ?? ""] ?? "its";
const pThem = (M: Atom) => ({ male: "him", female: "her", plural: "them" } as Record<string, string>)[(M as { gender?: string }).gender ?? ""] ?? "it";

/** The area's map_name */
const mapName = (A: { name: string } | null | undefined) => A?.name ?? "";

/** blood_volume */
const bloodVolumeOf = (L: Living) => (L as Living & { bloodVolume?: number }).bloodVolume ?? 0;

/** avoid_assoc_duplicate_keys(): a second "key" becomes "key (2)" */
function avoidAssocDuplicateKeys(inputKey: string, usedKeys: Map<string, number>): string {
  const used = usedKeys.get(inputKey);
  if (used) {
    usedKeys.set(inputKey, used + 1);
    return `${inputKey} (${used + 1})`;
  }
  usedKeys.set(inputKey, 1);
  return inputKey;
}

/** grab_ghost(): the body's ghost back into it, if it may re-enter */
function grabGhost(M: Mob): void {
  if (M.client) return;
  const ghost = [...world.players].find((p) => p.mob instanceof Observer && p.mob.body === M && p.mob.canReenter);
  ghost?.setMob(M);
}

/** uncuff(): handcuffs and legcuffs fall to the floor */
function uncuff(H: Human): void {
  for (const cuffs of [H.handcuffed, H.legcuffed]) {
    if (!cuffs) continue;
    H.unequip(cuffs, true);
    cuffs.forceMove(H.getTurf());
  }
}

/** take_overall_damage() */
function overallDamage(L: Living, brute: number, burn: number): void {
  if (L instanceof Carbon) takeOverallDamage(L, brute, burn);
  else {
    L.adjustBruteLoss(brute);
    L.adjustFireLoss(burn);
  }
}

/** /obj/effect/rune */
export class Rune extends Effect {
  override type = "/obj/effect/rune";
  cultistName = "basic rune";
  /** Shown to cultists who examine the rune */
  cultistDesc = "a basic rune with no function.";
  /** Said by every invoker */
  invocation: string | null = "Aiy ele-mayo!";
  /** How many cultists must be around it; with one, any cultist can invoke it */
  reqCultists = 1;
  reqCultistsText: string | null = null;
  runeInUse = false;
  scribeDelay = 40;
  scribeDamage = 0.1;
  invokeDamage = 0;
  /** Whether constructs can invoke it */
  constructInvoke = true;
  reqKeyword: boolean | number = 0;
  keyword: string | null = null;

  override initialize(): void {
    super.initialize();
    // atom/Initialize(): the starting colour is the fixed one
    if (this.color) this.addAtomColour(this.color, ColourPriority.Fixed);
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (isCultist(user) || user.stat === Stat.Dead) {
      out.push(`<b>Name:</b> ${e(this.cultistName)}\n<b>Effects:</b> ${e(this.cultistDesc.charAt(0).toUpperCase() + this.cultistDesc.slice(1))}\n<b>Required Acolytes:</b> ${e(this.reqCultistsText ? this.reqCultistsText : String(this.reqCultists))}`);
      if (this.reqKeyword && this.keyword) out.push(`<b>Keyword:</b> ${e(this.keyword)}`);
    }
    return out;
  }

  override attackBy(I: Item, user: Mob): boolean {
    if (I.isType("/obj/item/melee/cultblade/dagger") && isCultist(user)) {
      user.client?.sendSound({ file: "sound/items/sheath.ogg", volume: 100 });
      void user.doAfter(15, this).then((ok) => {
        if (!ok) return;
        user.toChat(`<span class='notice'>You carefully erase the ${e(this.cultistName.toLowerCase())} rune.</span>`);
        this.qdel();
      });
      return true;
    }
    if (I.isType("/obj/item/nullrod")) {
      if (user instanceof Living) livingSay(user, "BEGONE FOUL MAGIKS!!", { forced: "nullrod" });
      user.toChat(`<span class='danger'>You disrupt the magic of ${e(this.name)} with ${e(I.name)}.</span>`);
      this.qdel();
    }
    return true;
  }

  override attackHand(user: Mob): boolean {
    if (!isCultist(user)) {
      user.toChat(`<span class='warning'>You aren't able to understand the words of ${e(this.name)}.</span>`);
      return true;
    }
    if (!(user instanceof Living)) return true;
    const invokers = this.canInvoke(user);
    if (invokers.length >= this.reqCultists) void this.invoke(invokers);
    else {
      user.toChat(`<span class='danger'>You need ${this.reqCultists - invokers.length} more adjacent cultists to use this rune in such a manner.</span>`);
      this.failInvoke();
    }
    return true;
  }

  /** attack_animal(): shades and constructs invoke it, and the angelic ones purge it */
  attackAnimal(M: Living): boolean {
    if (!M.isType("/mob/living/simple_animal/shade") && !M.isType("/mob/living/simple_animal/hostile/construct")) return false;
    if (M.isType("/mob/living/simple_animal/hostile/construct/wraith/angelic") || M.isType("/mob/living/simple_animal/hostile/construct/armored/angelic") || M.isType("/mob/living/simple_animal/hostile/construct/builder/angelic")) {
      M.toChat("<span class='warning'>You purge the rune!</span>");
      this.qdel();
    } else if (this.constructInvoke || !isCultist(M)) this.attackHand(M);
    else M.toChat("<span class='warning'>You are unable to invoke the rune!</span>");
    return true;
  }

  /** conceal(): Conceal Presence */
  conceal(): void {
    this.visibleMessage(`<span class='danger'>${e(this.name)} fades away.</span>`);
    this.invisibility = SEE_INVISIBLE_OBSERVER;
    // To help ghosts distinguish hidden runes
    this.alpha = 100;
  }

  /** reveal() */
  reveal(): void {
    this.invisibility = 0;
    this.visibleMessage(`<span class='danger'>${e(this.name)} suddenly appears!</span>`);
    this.alpha = 255;
  }

  /** can_invoke(): the user, and with more than one needed (or to offer), every able cultist beside the rune */
  canInvoke(user: Living | null = null): Living[] {
    const invokers: Living[] = [];
    if (user) invokers.push(user);
    if (this.reqCultists > 1 || this instanceof ConvertRune) {
      const T = this.getTurf();
      for (const t of T ? world.turfsInRange(T, 1) : []) {
        for (const L of t.contents) {
          if (!(L instanceof Living) || !isCultist(L) || L === user) continue;
          if (L instanceof Human && (L.hasTrait(Trait.Mute) || L.silent)) continue;
          if (L.stat) continue;
          invokers.push(L);
        }
      }
    }
    return invokers;
  }

  /** invoke(): the chant, the price in blood and the glow; each rune's effects follow */
  invoke(invokers: Living[]): void | Promise<void> {
    for (const M of invokers) {
      if (this.invocation) livingSay(M, this.invocation, { language: "common", forced: "cult invocation" });
      if (this.invokeDamage) {
        M.applyDamage(this.invokeDamage, "brute");
        M.toChat(`<span class='cult italic'>${e(this.name)} saps your strength!</span>`);
      }
    }
    this.doInvokeGlow();
  }

  /** do_invoke_glow(): it fades out, then is back */
  doInvokeGlow(): void {
    this.alpha = 0;
    this.addTimer(() => (this.alpha = 255), 5);
  }

  /** fail_invoke(): a flash of red light, then dark */
  failInvoke(): void {
    this.visibleMessage("<span class='warning'>The markings pulse with a small flash of red light, then fall dark.</span>");
    this.color = RUNE_COLOR_RED;
    this.addTimer(() => this.updateAtomColour(), 5);
  }
}

/** /obj/effect/rune/malformed: drawn wrong; invoking it only hurts */
export class MalformedRune extends Rune {
  override type = "/obj/effect/rune/malformed";

  override initialize(): void {
    this.iconState = String(rand(1, 7));
    this.color = `#${[0, 0, 0].map(() => rand(0, 255).toString(16).padStart(2, "0")).join("")}`;
    super.initialize();
  }

  override invoke(invokers: Living[]): void {
    super.invoke(invokers);
    this.qdel();
  }
}

/** /obj/effect/rune/convert: Rite of Offering, which converts or sacrifices whoever is on it */
export class ConvertRune extends Rune {
  override type = "/obj/effect/rune/convert";

  override doInvokeGlow(): void {}

  override async invoke(invokers: Living[]): Promise<void> {
    if (this.runeInUse) return;
    const T = this.getTurf()!;
    const myriadTargets = T.contents.filter((M): M is Living => M instanceof Living && !isCultist(M));
    if (!myriadTargets.length) {
      this.failInvoke();
      log(LogCategory.Game, "Offer rune failed - no eligible targets");
      return;
    }
    this.runeInUse = true;
    this.visibleMessage(`<span class='warning'>${e(this.name)} pulses blood red!</span>`);
    this.color = RUNE_COLOR_DARKRED;
    const L = pick(myriadTargets);
    const isClock = isServant(L);
    const C = cultDatumOf(invokers[0]);
    const isConvertable = isConvertableToCult(L, C?.cultTeam ?? null);
    if (L.stat !== Stat.Dead && (isClock || isConvertable)) {
      this.invocation = "Mah'weyh pleggh at e'ntrath!";
      super.invoke(invokers);
      if (isClock) {
        L.visibleMessage(`<span class='warning'>${e(L.name)}'s eyes glow a defiant yellow!</span>`, "<span class='cultlarge'>\"Stop resisting. You <i>will</i> be mi-\"</span>\n<span class='large_brass'>\"Give up and you will feel pain unlike anything you've ever felt!\"</span>");
        L.paralyze(80);
      } else this.doConvert(L, invokers);
    } else {
      this.invocation = "Barhah hra zar'garis!";
      super.invoke(invokers);
      await this.doSacrifice(L, invokers);
    }
    this.addTimer(() => this.updateAtomColour(), 5);
    // The eyes glow, or the halos show, once the cult is large enough
    C?.cultTeam?.checkSize();
    this.runeInUse = false;
  }

  /** do_convert(): two invokers and an unshielded mind */
  private doConvert(convertee: Living, invokers: Living[]): boolean {
    if (invokers.length < 2) {
      for (const M of invokers) M.toChat(`<span class='warning'>You need at least two invokers to convert ${e(convertee.name)}!</span>`);
      log(LogCategory.Game, "Offer rune failed - tried conversion with one invoker");
      return false;
    }
    // Not chargecost, as it can be spammed
    if (antiMagicCheck(convertee, true, true, false, 0)) {
      for (const M of invokers) M.toChat(`<span class='warning'>Something is shielding ${e(convertee.name)}'s mind!</span>`);
      log(LogCategory.Game, "Offer rune failed - convertee had anti-magic");
      return false;
    }
    const brutedamage = convertee.getBruteLoss();
    const burndamage = convertee.getFireLoss();
    if (brutedamage || burndamage) {
      convertee.adjustBruteLoss(-(brutedamage * 0.75));
      convertee.adjustFireLoss(-(burndamage * 0.75));
    }
    convertee.visibleMessage(`<span class='warning'>${e(convertee.name)} writhes in pain ${brutedamage || burndamage ? `even as ${pTheir(convertee)} wounds heal and close` : `as the markings below ${pThem(convertee)} glow a bloody red`}!</span>`, "<span class='cultlarge'><i>AAAAAAAAAAAAAA-</i></span>");
    addCultist(convertee.mind, true);
    world.spawn("/obj/item/melee/cultblade/dagger", this.getTurf());
    if (convertee.mind) convertee.mind.specialRole = SpecialRole.Cultist;
    convertee.toChat("<span class='cult italic'><b>Your blood pulses. Your head throbs. The world goes red. All at once you are aware of a horrible, horrible, truth. The veil of reality has been ripped away and something evil takes root.</b></span>");
    convertee.toChat("<span class='cult italic'><b>Assist your new compatriots in their dark dealings. Your goal is theirs, and theirs is yours. You serve the Geometer above all else. Bring it back.</b></span>");
    if (convertee instanceof Human) {
      uncuff(convertee);
      convertee.stuttering = 0;
      convertee.cultslurring = 0;
    }
    return true;
  }

  /** do_sacrifice(): three for the living and the cult's target; the soul goes into a stone */
  private async doSacrifice(sacrificial: Living, invokers: Living[]): Promise<boolean> {
    const firstInvoker = invokers[0];
    if (!firstInvoker) return false;
    const C = cultDatumOf(firstInvoker);
    if (!C?.cultTeam) return false;
    let bigSac = false;
    if ((((sacrificial instanceof Human || sacrificial instanceof Cyborg) && sacrificial.stat !== Stat.Dead) || (!!sacrificial.mind && C.cultTeam.isSacrificeTarget(sacrificial.mind))) && invokers.length < 3) {
      for (const M of invokers) M.toChat(`<span class='cult italic'>${e(sacrificial.name)} is too greatly linked to the world! You need three acolytes!</span>`);
      log(LogCategory.Game, "Offer rune failed - not enough acolytes and target is living or sac target");
      return false;
    }
    if (sacrificial.mind) {
      sacrificed.push(sacrificial.mind);
      for (const sacObjective of C.cultTeam.objectives) {
        if (!(sacObjective instanceof SacrificeObjective) || sacObjective.target !== sacrificial.mind) continue;
        sacObjective.sacced = true;
        sacObjective.updateExplanationText();
        bigSac = true;
      }
    } else sacrificed.push(sacrificial);
    world.spawn("/obj/effect/temp_visual/cult/sac", this.getTurf());
    for (const M of invokers) {
      if (bigSac) M.toChat("<span class='cultlarge'>\"Yes! This is the one I desire! You have done well.\"</span>");
      else if (sacrificial instanceof Human || sacrificial instanceof Cyborg) M.toChat("<span class='cultlarge'>\"I accept this sacrifice.\"</span>");
      else M.toChat("<span class='cultlarge'>\"I accept this meager sacrifice.\"</span>");
    }
    const stone = world.spawn<Soulstone>("/obj/item/soulstone", this.getTurf());
    if (sacrificial.mind && !sacrificial.suiciding && sacrificial instanceof Human) {
      // So it's not picked up during the transfer
      stone.invisibility = 101;
      await stone.forceCapture(sacrificial, firstInvoker);
      stone.invisibility = 0;
    }
    if (sacrificial.destroyed) return true;
    if (sacrificial instanceof Cyborg) {
      sacrificial.playSound("sound/magic/disable_tech.ogg", 100, true);
      // So the MMI doesn't remain
      sacrificial.dust();
    } else {
      sacrificial.playSound("sound/magic/disintegrate.ogg", 100, true);
      sacrificial.gib();
    }
    return true;
  }
}

/** /obj/effect/rune/empower: more blood magic, prepared for less */
export class EmpowerRune extends Rune {
  override type = "/obj/effect/rune/empower";
  override constructInvoke = false;

  override invoke(invokers: Living[]): void {
    super.invoke(invokers);
    // The first invoker is always the user
    const user = invokers[0];
    for (const BM of actionsOf(user)) if (BM instanceof BloodMagic) BM.activate();
  }
}

/** /obj/effect/rune/teleport: warps everything on it to another teleport rune */
export class TeleportRune extends Rune {
  override type = "/obj/effect/rune/teleport";
  /** The portal "hint" for off-station teleportations */
  private innerPortal: Atom | null = null;
  private outerPortal: Atom | null = null;
  listkey = "";
  private portalTimer: ReturnType<typeof setTimeout> | null = null;

  override initialize(): void {
    super.initialize();
    const A = this.getTurf()?.area;
    const locname = A ? String(resolvedVars(A.type).name ?? A.name) : "";
    this.listkey = this.keyword ? `${this.keyword} ${locname}` : locname;
    teleportRunes.add(this);
  }

  override destroy(): void {
    teleportRunes.delete(this);
    if (this.portalTimer) clearTimeout(this.portalTimer);
    super.destroy();
  }

  override async invoke(invokers: Living[]): Promise<void> {
    const user = invokers[0];
    const potentialRunes = teleportDestinations(this);
    if (!potentialRunes.size) {
      user.toChat("<span class='warning'>There are no valid runes to teleport to!</span>");
      log(LogCategory.Game, "Teleport rune failed - no other teleport runes");
      this.failInvoke();
      return;
    }
    if (isAwayLevel(this.getTurf()!.z)) {
      user.toChat("<span class='cult italic'>You are not in the right dimension!</span>");
      log(LogCategory.Game, "Teleport rune failed - user in away mission");
      this.failInvoke();
      return;
    }
    const inputRuneKey = await prompts.choose(user, "Rune to Teleport to: Choose a rune to teleport to.", [...potentialRunes.keys()]);
    const actualSelectedRune = inputRuneKey === null ? null : potentialRunes.get(inputRuneKey) ?? null;
    if (!actualSelectedRune || !user.adjacent(this) || this.destroyed || user.incapacitated()) {
      this.failInvoke();
      return;
    }
    this.teleportTo(user, actualSelectedRune);
  }

  /** The rest of invoke(), with the destination picked */
  teleportTo(user: Living, actualSelectedRune: TeleportRune): void {
    const T = this.getTurf()!;
    const target = actualSelectedRune.getTurf()!;
    if (isBlockedTurf(target, true)) {
      user.toChat("<span class='warning'>The target rune is blocked. Attempting to teleport to it would be massively unwise.</span>");
      this.failInvoke();
      return;
    }
    let movedsomething = false;
    let moveuserlater = false;
    let movesuccess = false;
    for (const A of [...T.contents] as Movable[]) {
      if (A.isType("/obj/effect/dummy/phased_mob")) continue;
      if (A instanceof Mob) {
        // Not ghosts or AI eyes
        if (!(A instanceof Living)) continue;
        if (A instanceof Human) {
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase/out", T, { dir: A.dir });
          world.spawn("/obj/effect/temp_visual/dir_setting/cult/phase", target, { dir: A.dir });
        }
      }
      if (A === user) {
        moveuserlater = true;
        movedsomething = true;
        continue;
      }
      if (!A.anchored) {
        movedsomething = true;
        if (doTeleport(A, target, { forceMove: true, channel: TELEPORT_CHANNEL_CULT })) movesuccess = true;
      }
    }
    if (!movedsomething) {
      this.failInvoke();
      return;
    }
    super.invoke([user]);
    if (moveuserlater && doTeleport(user, target, { channel: TELEPORT_CHANNEL_CULT })) movesuccess = true;
    if (movesuccess) {
      this.visibleMessage("<span class='warning'>There is a sharp crack of inrushing air, and everything above the rune disappears!</span>");
      user.toChat(`<span class='cult'>You${moveuserlater ? "r vision blurs, and you suddenly appear somewhere else" : " send everything above the rune away"}.</span>`);
    } else user.toChat(`<span class='cult'>You${moveuserlater ? "r vision blurs briefly, but nothing happens" : "  try send everything above the rune away, but the teleportation fails"}.</span>`);
    // No effect if you stay on lavaland
    if (isMiningLevel(this.z) && !isMiningLevel(target.z)) actualSelectedRune.handlePortal("lava");
    else if (mapName(T.area) === "Space") actualSelectedRune.handlePortal("space", T);
    if (movesuccess) target.visibleMessage("<span class='warning'>There is a boom of outrushing air as something appears above the rune!</span>");
  }

  /** handle_portal(): the tear in reality that shows where something came from */
  handlePortal(portalType: "lava" | "space", origin: Turf | null = null): void {
    const T = this.getTurf()!;
    // To avoid stacking descriptions
    this.closePortal();
    T.playSound(pick(["sound/effects/sparks1.ogg", "sound/effects/sparks2.ogg", "sound/effects/sparks3.ogg", "sound/effects/sparks4.ogg"]), 100, true, 14);
    this.innerPortal = world.spawn("/obj/effect/temp_visual/cult/portal", T);
    if (portalType === "space") {
      this.lightColor = this.color ?? "#ffffff";
      this.desc = `${this.desc}<br><b>A tear in reality reveals a black void interspersed with dots of light... something recently teleported here from space.<br><u>The void feels like it's trying to pull you to the ${origin ? dirName(dirTo(T.x, T.y, origin.x, origin.y)) : ""}!</u></b>`;
    } else {
      this.innerPortal.iconState = "lava";
      // LIGHT_COLOR_FIRE
      this.lightColor = "#FAA019";
      this.desc = `${this.desc}<br><b>A tear in reality reveals a coursing river of lava... something recently teleported here from the Lavaland Mines!</b>`;
    }
    this.outerPortal = world.spawn("/obj/effect/temp_visual/cult/rune_spawn/rune2", T, { duration: 600, color: this.color });
    this.lightRange = 4;
    // TIMER_UNIQUE: the first timer stands
    this.portalTimer ??= setTimeout(() => {
      this.portalTimer = null;
      this.closePortal();
    }, 600 * 100);
  }

  /** close_portal() */
  closePortal(): void {
    if (this.innerPortal && !this.innerPortal.destroyed) this.innerPortal.qdel();
    if (this.outerPortal && !this.outerPortal.destroyed) this.outerPortal.qdel();
    this.innerPortal = this.outerPortal = null;
    this.desc = String(resolvedVars(this.type).desc ?? "");
    this.lightRange = 0;
  }
}

/** The teleport runes one can go to from `from` (on no away mission), by their listkey */
export function teleportDestinations(from: Atom | null): Map<string, TeleportRune> {
  const potentialRunes = new Map<string, TeleportRune>();
  const teleportnames = new Map<string, number>();
  for (const T of teleportRunes) if (T !== from && !isAwayLevel(T.z)) potentialRunes.set(avoidAssocDuplicateKeys(T.listkey, teleportnames), T);
  return potentialRunes;
}

/** /obj/effect/rune/narsie: the Ritual of Dimensional Rending */
export class NarsieRune extends Rune {
  override type = "/obj/effect/rune/narsie";
  used = false;

  /** You can't hide this, and you wouldn't want to */
  override conceal(): void {}

  override async invoke(invokers: Living[]): Promise<void> {
    if (this.used) return;
    if (!isStationLevel(this.z)) return;
    const user = invokers[0];
    const summonObjective = cultDatumOf(user)?.cultTeam?.summonObjective();
    if (!summonObjective) return;
    const place = this.getTurf()!.area;
    if (!summonObjective.summonSpots.includes(place)) {
      user.toChat(`<span class='cultlarge'>The Geometer can only be summoned where the veil is weak - in ${e(englishList(summonObjective.summonSpots.map((A) => A.name)))}!</span>`);
      return;
    }
    if ([...world.instancesOf(Narsie)].some((N) => !N.destroyed)) {
      for (const M of invokers) M.toChat("<span class='warning'>Nar'Sie is already on this plane!</span>");
      log(LogCategory.Game, "Nar'Sie rune failed - already summoned");
      return;
    }
    // Begin the summoning
    this.used = true;
    super.invoke(invokers);
    for (const p of world.players) p.sendSound({ file: "sound/effects/dimensional_rend.ogg", volume: 100 });
    const T = this.getTurf()!;
    await sleep(40);
    if (!this.destroyed) this.color = RUNE_COLOR_RED;
    // Nar'Sie comes even if the rune is gone
    world.spawn("/obj/singularity/narsie/large/cult", T);
  }

  /** Erasing it takes longer, and the admins hear of it */
  override attackBy(I: Item, user: Mob): boolean {
    if (I.isType("/obj/item/melee/cultblade/dagger") && isCultist(user)) {
      user.visibleMessage(`<span class='warning'>${e(user.name)} begins erasing ${e(this.name)}...</span>`, `<span class='notice'>You begin erasing ${e(this.name)}...</span>`);
      void user.doAfter(50, this).then((ok) => {
        if (!ok) return;
        log(LogCategory.Game, `Summon Narsie rune erased by ${keyName(user)} with ${I.name}`);
        messageAdmins(`${e(keyName(user))} erased a Narsie rune with ${e(I.name)}`);
        super.attackBy(I, user);
      });
      return true;
    }
    if (I.isType("/obj/item/nullrod")) {
      log(LogCategory.Game, `Summon Narsie rune erased by ${keyName(user)} using a null rod`);
      messageAdmins(`${e(keyName(user))} erased a Narsie rune with a null rod`);
      return super.attackBy(I, user);
    }
    return true;
  }
}

/** /obj/effect/rune/raise_dead: Rite of Resurrection, one revive for every three sacrifices after the first */
export class RaiseDeadRune extends Rune {
  override type = "/obj/effect/rune/raise_dead";
  /** revives_used: the cult gets its first revive free */
  static revivesUsed = -SOULS_TO_REVIVE;

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (isCultist(user) || user.stat === Stat.Dead) out.push(`<b>Revives Remaining:</b> ${sacrificed.length - RaiseDeadRune.revivesUsed}`);
    return out;
  }

  override async invoke(invokers: Living[]): Promise<void> {
    const T = this.getTurf()!;
    const user = invokers[0];
    if (this.runeInUse) return;
    this.runeInUse = true;
    const potentialReviveMobs = T.contents.filter((M): M is Living => M instanceof Living && isCultist(M) && (M.stat === Stat.Dead || !M.client || M.client.isAfk()));
    if (!potentialReviveMobs.length) {
      user.toChat("<span class='cult italic'>There are no dead cultists on the rune!</span>");
      log(LogCategory.Game, "Raise Dead rune failed - no cultists to revive");
      this.failInvoke();
      return;
    }
    let mobToRevive: Living | null;
    if (potentialReviveMobs.length > 1) {
      const names = new Map<string, Living>();
      const used = new Map<string, number>();
      for (const M of potentialReviveMobs) names.set(avoidAssocDuplicateKeys(M.name, used), M);
      const choice = await prompts.choose(user, "Cultist to Revive: Choose a cultist to revive.", [...names.keys()]);
      mobToRevive = choice === null ? null : names.get(choice) ?? null;
    } else mobToRevive = potentialReviveMobs[0];
    if (this.destroyed || !mobToRevive || !this.validnessChecks(mobToRevive, user)) {
      this.failInvoke();
      return;
    }
    this.invocation = user.name === "Herbert West" ? "To life, to life, I bring them!" : String(resolvedVars(this.type).invocation);
    super.invoke(invokers);
    if (mobToRevive.stat === Stat.Dead) {
      const diff = sacrificed.length - RaiseDeadRune.revivesUsed - SOULS_TO_REVIVE;
      if (diff < 0) {
        user.toChat(`<span class='warning'>Your cult must carry out ${Math.abs(diff)} more sacrifice${Math.abs(diff) === 1 ? "" : "s"} before it can revive another cultist!</span>`);
        this.failInvoke();
        return;
      }
      RaiseDeadRune.revivesUsed += SOULS_TO_REVIVE;
      // This removes traits and such, but the rune might see some use because of it
      mobToRevive.revive(true);
      grabGhost(mobToRevive);
    }
    if (!mobToRevive.client || mobToRevive.client.isAfk()) {
      const candidates = await pollGhostCandidates(`Do you want to play as a ${mobToRevive.name}, an inactive blood cultist?`, SpecialRole.Cultist, SpecialRole.Cultist, 5);
      if (!candidates.length) {
        this.failInvoke();
        return;
      }
      const C = pick(candidates);
      mobToRevive.toChat("Your physical form has been taken over by another soul due to your inactivity! Ahelp if you wish to regain your form.");
      messageAdmins(`${e(C.ckey)} has taken control of (${e(keyName(mobToRevive))}) to replace an AFK player.`);
      mobToRevive.ghostize(false);
      C.setMob(mobToRevive);
    }
    mobToRevive.client?.sendSound({ file: "sound/ambience/antag/bloodcult.ogg", volume: 100 });
    mobToRevive.toChat("<span class='cultlarge'>\"PASNAR SAVRAE YAM'TOTH. Arise.\"</span>");
    mobToRevive.visibleMessage(`<span class='warning'>${e(mobToRevive.name)} draws in a huge breath, red light shining from ${pTheir(mobToRevive)} eyes.</span>`, "<span class='cultlarge'>You awaken suddenly from the void. You're alive!</span>");
    this.runeInUse = false;
  }

  /** validness_checks() */
  private validnessChecks(targetMob: Living, user: Living): boolean {
    if (user.destroyed) return false;
    if (!user.adjacent(this) || user.incapacitated()) return false;
    if (targetMob.destroyed) return false;
    if (targetMob.loc !== this.getTurf()) {
      user.toChat("<span class='cult italic'>The cultist to revive has been moved!</span>");
      log(LogCategory.Game, "Raise Dead rune failed - revival target moved");
      return false;
    }
    return true;
  }

  override failInvoke(): void {
    super.failInvoke();
    this.runeInUse = false;
    const T = this.getTurf();
    for (const t of T ? world.turfsInRange(T, 1) : []) for (const M of t.contents) if (M instanceof Living && isCultist(M) && M.stat === Stat.Dead) M.visibleMessage(`<span class='warning'>${e(M.name)} twitches.</span>`);
  }
}

/** /obj/effect/rune/wall: Rite of the Corporeal Shield, an invisible wall until invoked again */
export class WallRune extends Rune {
  override type = "/obj/effect/rune/wall";
  private densityTimer: ReturnType<typeof setTimeout> | null = null;
  /** When the density timer runs out, in world.time */
  private densityTimerAt = 0;
  recharging = false;

  override initialize(): void {
    super.initialize();
    wallRunes.add(this);
  }

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (this.density && isCultist(user) && this.densityTimer) out.push(`<span class='cultitalic'>The air above this rune has hardened into a barrier that will last ${displayTimeText(this.densityTimerAt - world.time)}.</span>`);
    return out;
  }

  override destroy(): void {
    wallRunes.delete(this);
    if (this.densityTimer) clearTimeout(this.densityTimer);
    super.destroy();
  }

  /** BlockSuperconductivity(): the barrier holds the heat in while it stands */
  blockSuperconductivity(): boolean {
    return this.density;
  }

  override invoke(invokers: Living[]): void {
    if (this.recharging) return;
    const user = invokers[0];
    super.invoke(invokers);
    this.density = !this.density;
    this.updateState();
    if (this.density) this.spreadDensity();
    const carbonUser = user instanceof Carbon;
    user.visibleMessage(`<span class='warning'>${e(user.name)} ${carbonUser ? `places ${pTheir(user)} hands on` : "stares intently at"} ${e(this.name)}, and ${this.density ? "the air above it begins to shimmer" : "the shimmer above it fades"}.</span>`, `<span class='cult italic'>You channel ${carbonUser ? "your life " : ""}energy into ${e(this.name)}, ${this.density ? "temporarily preventing" : "allowing"} passage above it.</span>`);
    if (carbonUser) user.applyDamage(2, "brute", pick(["l_arm", "r_arm"]));
  }

  /** spread_density(): barrier runes within two tiles go up too */
  spreadDensity(): void {
    for (const W of wallRunes) {
      if (W.z === this.z && Math.max(Math.abs(W.x - this.x), Math.abs(W.y - this.y)) <= 2 && !W.density && !W.recharging) {
        W.density = true;
        W.updateState();
        W.spreadDensity();
      }
    }
    this.densityTimerAt = world.time + 3000;
    this.densityTimer = setTimeout(() => this.loseDensity(), 3000 * 100);
  }

  /** lose_density(): down, greyed out while it recharges */
  private loseDensity(): void {
    this.densityTimer = null;
    if (!this.density) return;
    this.recharging = true;
    this.density = false;
    this.updateState();
    this.addAtomColour("#696969", ColourPriority.Fixed);
    this.addTimer(() => this.recharge(), 50);
  }

  private recharge(): void {
    this.recharging = false;
    this.addAtomColour(RUNE_COLOR_MEDIUMRED, ColourPriority.Fixed);
  }

  /** update_state(): the shimmer while it stands */
  private updateState(): void {
    if (this.densityTimer) clearTimeout(this.densityTimer);
    this.densityTimer = null;
    world.events.emit("airUpdateTurf", this.getTurf());
    this.addAtomColour(this.density ? RUNE_COLOR_RED : RUNE_COLOR_MEDIUMRED, ColourPriority.Fixed);
    this.updateIcon();
  }

  override buildOverlays(): Overlay[] {
    const out = super.buildOverlays();
    if (this.density) out.push({ icon: "icons/effects/effects", state: "barriershimmer", layer: ABOVE_MOB_LAYER, alpha: 60, color: "#701414" });
    return out;
  }
}

/** /obj/effect/rune/summon: Rite of Joined Souls, a single cultist brought to the rune */
export class SummonRune extends Rune {
  override type = "/obj/effect/rune/summon";

  override async invoke(invokers: Living[]): Promise<void> {
    const user = invokers[0];
    const cultists = new Map<string, Mob>();
    const used = new Map<string, number>();
    for (const M of SSticker.mode?.cult ?? []) {
      const current = M.current;
      if (current && !invokers.includes(current as Living) && current.stat !== Stat.Dead && ![...cultists.values()].includes(current)) cultists.set(avoidAssocDuplicateKeys(current.name, used), current);
    }
    const choice = await prompts.choose(user, `Followers of the Geometer: Who do you wish to call to ${this.name}?`, [...cultists.keys()]);
    if (!user.adjacent(this) || this.destroyed || user.incapacitated()) return;
    const cultistToSummon = choice === null ? null : cultists.get(choice) ?? null;
    if (!cultistToSummon) {
      user.toChat("<span class='cult italic'>You require a summoning target!</span>");
      this.failInvoke();
      log(LogCategory.Game, "Summon Cultist rune failed - no target");
      return;
    }
    if (cultistToSummon.stat === Stat.Dead) {
      user.toChat(`<span class='cult italic'>${e(cultistToSummon.name)} has died!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Summon Cultist rune failed - target died");
      return;
    }
    if (cultistToSummon.pulledBy || cultistToSummon.buckledTo) {
      user.toChat(`<span class='cult italic'>${e(cultistToSummon.name)} is being held in place!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Summon Cultist rune failed - target restrained");
      return;
    }
    if (!isCultist(cultistToSummon)) {
      user.toChat(`<span class='cult italic'>${e(cultistToSummon.name)} is not a follower of the Geometer!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Summon Cultist rune failed - target was deconverted");
      return;
    }
    if (isAwayLevel(cultistToSummon.z)) {
      user.toChat(`<span class='cult italic'>${e(cultistToSummon.name)} is not in our dimension!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Summon Cultist rune failed - target in away mission");
      return;
    }
    cultistToSummon.visibleMessage(`<span class='warning'>${e(cultistToSummon.name)} suddenly disappears in a flash of red light!</span>`, "<span class='cult italic'><b>Overwhelming vertigo consumes you as you are hurled through the air!</b></span>");
    super.invoke(invokers);
    this.visibleMessage(`<span class='warning'>A foggy shape materializes atop ${e(this.name)} and solidifes into ${e(cultistToSummon.name)}!</span>`);
    cultistToSummon.forceMove(this.getTurf());
    this.qdel();
  }
}

/** /obj/effect/rune/blood_boil: Rite of Boiling Blood, burning every unbeliever who can see it */
export class BloodBoilRune extends Rune {
  override type = "/obj/effect/rune/blood_boil";
  override constructInvoke = false;
  tickDamage = 25;

  override doInvokeGlow(): void {}

  override async invoke(invokers: Living[]): Promise<void> {
    if (this.runeInUse) return;
    super.invoke(invokers);
    this.runeInUse = true;
    const T = this.getTurf()!;
    this.visibleMessage(`<span class='warning'>${e(this.name)} turns a bright, glowing orange!</span>`);
    this.color = "#FC9B54";
    this.setLight(6, 1, this.color);
    for (const L of world.mobsInView(T, 7)) {
      if (!(L instanceof Living) || isCultist(L) || !bloodVolumeOf(L)) continue;
      const I = antiMagicCheck(L, true, false, false, 0);
      if (I) {
        if (I instanceof Item) L.toChat(`<span class='userdanger'>${e(I.name)} suddenly burns hotly before returning to normal!</span>`);
        continue;
      }
      L.toChat("<span class='cultlarge'>Your blood boils in your veins!</span>");
      if (isServant(L)) L.toChat("<span class='userdanger'>You feel an unholy darkness dimming the Justiciar's light!</span>");
    }
    this.color = "#FCB56D";
    await sleep(4);
    if (this.destroyed) return;
    this.doAreaBurn(T, 0.5);
    this.color = "#FFDF80";
    await sleep(5);
    if (this.destroyed) return;
    this.doAreaBurn(T, 1);
    this.color = "#FFFDF4";
    await sleep(6);
    if (this.destroyed) return;
    this.doAreaBurn(T, 1.5);
    world.spawn("/obj/effect/hotspot", T);
    this.qdel();
  }

  /** do_area_burn() */
  private doAreaBurn(T: Turf, multiplier: number): void {
    this.setLight(6, 1, this.color ?? "#ffffff");
    for (const L of world.mobsInView(T, 7)) {
      if (!(L instanceof Living) || isCultist(L) || !bloodVolumeOf(L)) continue;
      if (antiMagicCheck(L, true, false, false, 0)) continue;
      overallDamage(L, this.tickDamage * multiplier, this.tickDamage * multiplier);
      if (isServant(L)) L.adjustStaminaLoss(this.tickDamage * multiplier * 1.5);
    }
  }

  /** set_light() */
  private setLight(range: number, power: number, color: string): void {
    this.lightRange = range;
    this.lightPower = power;
    this.lightColor = color;
  }
}

// /datum/status_effect/cultghost: a manifested spirit sees the dead, and holy water won't stay in it
defineStatus({
  id: "cult_ghost",
  duration: -1,
  apply: (s) => {
    s.owner.seeInvisible = SEE_INVISIBLE_OBSERVER;
    s.owner.seeInDark = 2;
  },
  tick: (s) => {
    (s.owner as Living & { reagents?: { delReagent(p: string): void } }).reagents?.delReagent("/datum/reagent/water/holywater");
  },
});

/** /obj/effect/rune/manifest: Rite of Spectral Manifestation, a ghost made flesh or the invoker made spirit */
export class ManifestRune extends Rune {
  override type = "/obj/effect/rune/manifest";
  override constructInvoke = false;
  affecting: Living | null = null;
  ghostLimit = 3;
  ghosts = 0;

  override canInvoke(user: Living | null = null): Living[] {
    if (!user || user.loc !== this.getTurf()) {
      user?.toChat(`<span class='cult italic'>You must be standing on ${e(this.name)}!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Manifest rune failed - user not standing on rune");
      return [];
    }
    if (hasStatus(user, "cult_ghost")) {
      user.toChat("<span class='cult italic'>Ghosts can't summon more ghosts!</span>");
      this.failInvoke();
      log(LogCategory.Game, "Manifest rune failed - user is a ghost");
      return [];
    }
    return super.canInvoke(user);
  }

  override async invoke(invokers: Living[]): Promise<void> {
    super.invoke(invokers);
    const user = invokers[0];
    const T = this.getTurf()!;
    const choice = await prompts.alert(user, "You tear open a connection to the spirit realm...", "", ["Summon a Cult Ghost", "Ascend as a Dark Spirit", "Cancel"]);
    if (choice === "Summon a Cult Ghost") await this.summonGhost(user, T);
    else if (choice === "Ascend as a Dark Spirit") await this.ascend(user, T);
  }

  private async summonGhost(user: Living, T: Turf): Promise<void> {
    if (mapName(T.area) === "Space" || isMiningLevel(T.z)) {
      user.toChat("<span class='cultitalic'><b>The veil is not weak enough here to manifest spirits, you must be on station!</b></span>");
      return;
    }
    if (this.ghosts >= this.ghostLimit) {
      user.toChat("<span class='cultitalic'>You are sustaining too many ghosts to summon more!</span>");
      this.failInvoke();
      log(LogCategory.Game, "Manifest rune failed - too many summoned ghosts");
      return;
    }
    notifyGhosts(`Manifest rune invoked in ${T.area.name}.`, { sound: "sound/effects/ghost2.ogg", source: this });
    const ghostsOnRune = [...world.players].filter((p) => p.mob instanceof Observer && p.mob.loc === T && !isBannedFrom(p, SpecialRole.Cultist));
    if (!ghostsOnRune.length) {
      user.toChat(`<span class='cultitalic'>There are no spirits near ${e(this.name)}!</span>`);
      this.failInvoke();
      log(LogCategory.Game, "Manifest rune failed - no nearby ghosts");
      return;
    }
    const ghostToSpawn = pick(ghostsOnRune);
    const newHuman = world.spawn<Human>("/mob/living/carbon/human/cult_ghost", T);
    newHuman.realName = ghostToSpawn.mob!.realName;
    newHuman.name = newHuman.realName;
    // Translucent
    newHuman.alpha = 150;
    equipOutfit(newHuman, "/datum/outfit/ghost_cultist");
    applyStatus(newHuman, "cult_ghost");
    this.ghosts++;
    this.playSound("sound/magic/exit_blood.ogg", 50, true);
    this.visibleMessage(`<span class='warning'>A cloud of red mist forms above ${e(this.name)}, and from within steps... a ${newHuman.gender === "female" ? "wo" : ""}man.</span>`);
    user.toChat(`<span class='cultitalic'>Your blood begins flowing into ${e(this.name)}. You must remain in place and conscious to maintain the forms of those summoned. This will hurt you slowly but surely...</span>`);
    const N = world.spawn("/obj/structure/emergency_shield/invoker", T);
    ghostToSpawn.setMob(newHuman);
    addCultist(mindOf(newHuman), false);
    newHuman.toChat("<span class='cultitalic'><b>You are a servant of the Geometer. You have been made semi-corporeal by the cult of Nar'Sie, and you are to serve them at all costs.</b></span>");
    while (!this.destroyed && !user.destroyed && !newHuman.destroyed && user.loc === T) {
      if (user.stat || newHuman.inCritical()) break;
      user.applyDamage(0.1, "brute");
      await sleep(1);
    }
    if (!N.destroyed) N.qdel();
    this.ghosts--;
    if (newHuman.destroyed) return;
    newHuman.visibleMessage(`<span class='warning'>${e(newHuman.name)} suddenly dissolves into bones and ashes.</span>`, "<span class='cultlarge'>Your link to the world fades. Your form breaks apart.</span>");
    for (const I of [...newHuman.contents]) {
      if (!(I instanceof Item) || I.isType("/obj/item/organ") || I.isType("/obj/item/bodypart")) continue;
      newHuman.unequip(I, true);
      I.forceMove(newHuman.getTurf());
    }
    newHuman.dust();
  }

  private async ascend(user: Living, T: Turf): Promise<void> {
    const affecting = (this.affecting = user);
    affecting.addAtomColour(RUNE_COLOR_DARKRED, ColourPriority.Admin);
    affecting.visibleMessage(`<span class='warning'>${e(affecting.name)} freezes statue-still, glowing an unearthly red.</span>`, "<span class='cult'>You see what lies beyond. All is revealed. In this form you find that your voice booms louder and you can mark targets for the entire cult</span>");
    const G = affecting.ghostize(true);
    const CM = new CultSpiritComm();
    const GM = new GhostMark();
    if (G) {
      G.name = `Dark Spirit of ${G.name}`;
      G.color = "#FF0000";
      CM.grant(G);
      GM.grant(G);
    }
    while (!affecting.destroyed) {
      if (affecting.loc !== T) {
        affecting.visibleMessage(`<span class='warning'>A spectral tendril wraps around ${e(affecting.name)} and pulls ${pThem(affecting)} back to the rune!</span>`);
        beam(this, affecting, "drainbeam", "icons/effects/beam.dmi", 2);
        // No escape
        affecting.forceMove(this.getTurf());
      }
      if (affecting.client) {
        affecting.visibleMessage(`<span class='warning'>${e(affecting.name)} slowly relaxes, the glow around ${pThem(affecting)} dimming.</span>`, `<span class='danger'>You are re-united with your physical form. ${e(this.name)} releases its hold over you.</span>`);
        affecting.paralyze(40);
        break;
      }
      if (affecting.health <= 10) {
        G?.toChat("<span class='cultitalic'>Your body can no longer sustain the connection!</span>");
        break;
      }
      await sleep(5);
    }
    CM.remove(G);
    GM.remove(G);
    affecting.removeAtomColour(ColourPriority.Admin, RUNE_COLOR_DARKRED);
    grabGhost(affecting);
    this.affecting = null;
    this.runeInUse = false;
  }
}

/** An alternate appearance the Apocalypse rune puts on a mob: in its place, or over it */
interface ApocImage {
  on: Mob;
  /** basic/cult: only the cult sees it; basic/noncult: only the rest */
  shownToCult: boolean;
  icon: string;
  state: string;
  override: boolean;
  alpha: number;
}
const apocImages = new Set<ApocImage>();

/** /obj/effect/rune/apocalypse: burns out a summoning site; the weaker the cult, the harder it hits */
export class ApocalypseRune extends Rune {
  override type = "/obj/effect/rune/apocalypse";

  override invoke(invokers: Living[]): void {
    if (this.runeInUse) return;
    const place = this.getTurf()!.area;
    const user = invokers[0];
    const summonObjective = cultDatumOf(user)?.cultTeam?.summonObjective();
    if (!summonObjective) return;
    if (summonObjective.summonSpots.length <= 1) {
      user.toChat("<span class='cultlarge'>Only one ritual site remains - it must be reserved for the final summoning!</span>");
      return;
    }
    if (!summonObjective.summonSpots.includes(place)) {
      user.toChat(`<span class='cultlarge'>The Apocalypse rune will remove a ritual site, where Nar'Sie can be summoned, it can only be scribed in ${e(englishList(summonObjective.summonSpots.map((A) => A.name)))}!</span>`);
      return;
    }
    summonObjective.summonSpots.splice(summonObjective.summonSpots.indexOf(place), 1);
    this.runeInUse = true;
    super.invoke(invokers);
    const T = this.getTurf()!;
    world.spawn("/obj/effect/temp_visual/dir_setting/curse/grasp_portal/fading", T);
    const players = [...world.players].map((p) => p.mob).filter((M): M is Mob => !!M);
    let intensity = players.filter((M) => isCultist(M)).length;
    // Significantly lower for "winning" cults
    intensity = Math.max(60, 360 - 360 * (intensity / players.length + 0.3) ** 2);
    const duration = intensity * 10;
    T.playSound("sound/magic/enter_blood.ogg", 100, true);
    this.visibleMessage("<span class='warning'>A colossal shockwave of energy bursts from the rune, disintegrating it in the process!</span>");
    for (const t of world.turfsInRange(T, 3)) for (const L of t.contents) if (L instanceof Living) L.paralyze(30);
    empulse(T, 0.42 * intensity, 1);
    const images: ApocImage[] = [];
    for (const M of [...world.mobs]) {
      if (!(M instanceof Living) || M.stat === Stat.Dead || M.z !== T.z) continue;
      if (M instanceof Human) {
        if (!isCultist(M)) {
          removeDataHudFrom(M, HudType.Security);
          setTimeout(() => hudFix(M), duration * 100);
        }
        images.push({ on: M, shownToCult: false, icon: "icons/mob/mob", state: "cultist", override: true, alpha: 255 });
        M.client?.sendSound({ file: pick(["sound/ambience/antag/bloodcult.ogg", "sound/spookoween/ghost_whisper.ogg", "sound/spookoween/ghosty_wind.ogg"]), volume: 100 });
      } else images.push({ on: M, shownToCult: false, icon: "icons/mob/mob", state: pick(["floater", "artificer", "behemoth"]), override: true, alpha: 255 });
      if (!isCultist(M)) {
        if (M.client) images.push({ on: M, shownToCult: true, icon: "icons/effects/cult_effects", state: "bloodsparkles", override: false, alpha: 255 });
      } else {
        M.toChat(`<span class='cultlarge'>An Apocalypse Rune was invoked in the ${e(place.name)}, it is no longer available as a summoning site!</span>`);
        M.client?.sendSound({ file: "sound/effects/pope_entry.ogg", volume: 100 });
      }
    }
    for (const I of images) {
      apocImages.add(I);
      I.on.changed();
      setTimeout(() => {
        apocImages.delete(I);
        I.on.changed();
      }, duration * 100);
    }
    void imageHandler(images, duration);
    // The cult makes up less than 15% of the players
    if (intensity >= 285) {
      switch (Math.ceil(rand(1, 100) / 10)) {
        case 1:
          SSevents.trigger("disease_outbreak");
          SSevents.trigger("mice_migration");
          break;
        case 2:
          SSevents.trigger("radiation_storm");
          break;
        case 3:
          SSevents.trigger("brand_intelligence");
          break;
        case 4:
          for (let i = 0; i < 3; i++) SSevents.trigger("immovable_rod");
          break;
        case 5:
          SSevents.trigger("meteor_wave");
          break;
        case 6:
          SSevents.trigger("spider_infestation");
          break;
        case 7:
          // The anomalies are spawned on an empty list, which runtimes before the rune is deleted
          return;
        case 8:
          SSevents.trigger("spacevine");
          SSevents.trigger("grey_tide");
          break;
        default:
          SSevents.trigger("portal_storm_narsie");
      }
    }
    this.qdel();
  }
}

/** image_handler(): the images fade out to the true look and back, over and over */
async function imageHandler(images: ApocImage[], duration: number): Promise<void> {
  const end = Date.now() + duration * 100;
  const refresh = () => {
    for (const I of images) I.on.changed();
  };
  // Each animate() over 25 deciseconds turns at its midpoint
  while (end > Date.now()) {
    for (const I of images) I.override = false;
    refresh();
    await sleep(12);
    for (const I of images) I.alpha = 0;
    refresh();
    await sleep(35);
    for (const I of images) I.alpha = 255;
    refresh();
    await sleep(13);
    for (const I of images) if (I.state !== "bloodsparkles") I.override = true;
    refresh();
    await sleep(190);
  }
}

/** hudFix(): the security HUD back for those still wearing one */
function hudFix(target: Human): void {
  if (target.destroyed || !target.client) return;
  if (target.slots.glasses?.isType("/obj/item/clothing/glasses/hud/security")) addDataHudTo(target, HudType.Security);
}

// The alternate appearances: silicons see runes as blood, and the Apocalypse rune's visions
const baseViewerAppearance = game.viewerAppearance.bind(game);
game.viewerAppearance = (viewer, target, ap) => {
  let out = baseViewerAppearance(viewer, target, ap);
  if (viewer instanceof Silicon && target instanceof Rune) return { ...out, icon: "icons/effects/blood", state: "", overlays: undefined };
  for (const I of apocImages) {
    if (I.on !== target || I.shownToCult !== isCultist(viewer)) continue;
    if (I.override) out = { ...out, icon: I.icon, state: I.state, overlays: undefined };
    else out = { ...out, overlays: [...(out.overlays ?? []), { icon: I.icon, state: I.state, layer: ABOVE_MOB_LAYER, alpha: I.alpha }] };
  }
  return out;
};

/** GLOB.rune_types: every rune a ritual dagger can scribe, by its cultist name */
function runeTypes(): Map<string, string> {
  const out = new Map<string, string>();
  for (const path of subtypesOf("/obj/effect/rune")) {
    if (path === "/obj/effect/rune" || path === "/obj/effect/rune/malformed") continue;
    out.set(String(resolvedVars(path).cultistName), path);
  }
  return out;
}

/** /obj/item/melee/cultblade/dagger: the ritual dagger (ritual.dm) */
export class RitualDagger extends CultBlade {
  override type = "/obj/item/melee/cultblade/dagger";

  override examine(user: Mob): string[] {
    const out = super.examine(user);
    if (isCultist(user) || user instanceof Observer) out.push("<span class='cult'>The scriptures of the Geometer. Allows the scribing of runes and access to the knowledge archives of the cult of Nar'Sie.\n\n\t\tStriking a cult structure will unanchor or reanchor it.\n\n\t\tStriking another cultist with it will purge holy water from them.\n\n\t\tStriking a noncultist, however, will tear their flesh.</span>");
    return out;
  }

  /** attack(): a cultist struck has the holy water purged from them */
  override attack(M: Mob, user: Mob) {
    if (isCultist(M)) {
      const reagents = (M as Living & { reagents?: { amount(p: string): number; delReagent(p: string): void; add(p: string, n: number): number } }).reagents;
      const holy2unholy = reagents?.amount("/datum/reagent/water/holywater") ?? 0;
      if (reagents && holy2unholy > 0) {
        user.toChat(`<span class='cult'>You remove the taint from ${e(M.name)}.</span>`);
        reagents.delReagent("/datum/reagent/water/holywater");
        reagents.add("/datum/reagent/fuel/unholywater", holy2unholy);
        log(LogCategory.Attack, `${keyName(user)} smacked ${keyName(M)} with ${this.name} removing the holy water from them`);
      }
      return;
    }
    return super.attack(M, user);
  }

  override attackSelf(user: Mob) {
    if (!isCultist(user)) {
      user.toChat(`<span class='warning'>${e(this.name)} is covered in unintelligible shapes and markings.</span>`);
      return;
    }
    if (user instanceof Living) void this.scribeRune(user);
  }

  /** scribe_rune() */
  async scribeRune(user: Living): Promise<void> {
    let T = user.getTurf();
    let chosenKeyword: string | null = null;
    const shields: Atom[] = [];
    let A = this.getTurf()?.area;
    const team = cultDatumOf(user)?.cultTeam;
    if (!team || !T) return;
    if (!this.checkRuneTurf(T, user)) return;
    const types = runeTypes();
    const enteredRuneName = await prompts.choose(user, "Sigils of Power: Choose a rite to scribe.", [...types.keys()]);
    if (this.destroyed || !user.adjacent(this) || user.incapacitated() || !this.checkRuneTurf(T, user)) return;
    const runeToScribe = enteredRuneName === null ? null : types.get(enteredRuneName) ?? null;
    if (!runeToScribe) return;
    const initial = resolvedVars(runeToScribe);
    if (initial.reqKeyword) {
      const input = await prompts.text(user, "Words of Power", "Enter a keyword for the new rune.", 1024);
      chosenKeyword = input?.trim() ? e(input.trim()) : null;
      // Back a menu
      if (!chosenKeyword) return this.scribeRune(user);
    }
    // We may have moved
    T = user.getTurf();
    A = this.getTurf()?.area;
    if (!T || this.destroyed || !user.adjacent(this) || user.incapacitated() || !this.checkRuneTurf(T, user)) return;
    if (runeToScribe === "/obj/effect/rune/summon" && (!isStationLevel(T.z) || mapName(A) === "Space")) {
      user.toChat("<span class='cultitalic'><b>The veil is not weak enough here to summon a cultist, you must be on station!</b></span>");
      return;
    }
    if (runeToScribe === "/obj/effect/rune/apocalypse") {
      const since = (Date.now() - SSticker.roundStartedAt) / 100;
      if (since <= 6000) {
        user.toChat(`<span class='cult italic'>The veil is not yet weak enough for this rune - it will be available in ${displayTimeText(6000 - since)}.</span>`);
        return;
      }
      const summonObjective = team.summonObjective();
      if (!summonObjective || !A || !summonObjective.summonSpots.includes(A)) {
        user.toChat(`<span class='cultlarge'>The Apocalypse rune will remove a ritual site (where Nar'Sie can be summoned), it can only be scribed in ${e(englishList(summonObjective?.summonSpots.map((S) => S.name) ?? []))}!</span>`);
        return;
      }
      if (summonObjective.summonSpots.length < 2) {
        user.toChat("<span class='cultlarge'>Only one ritual site remains - it must be reserved for the final summoning!</span>");
        return;
      }
    }
    if (runeToScribe === "/obj/effect/rune/narsie") {
      const summonObjective = team.summonObjective();
      const sacObjective = team.sacrificeObjective();
      if (!summonObjective) {
        user.toChat("<span class='warning'>Nar'Sie does not wish to be summoned!</span>");
        return;
      }
      if (sacObjective && !sacObjective.checkCompletion()) {
        user.toChat("<span class='warning'>The sacrifice is not complete. The portal would lack the power to open if you tried!</span>");
        return;
      }
      if (summonObjective.checkCompletion()) {
        user.toChat("<span class='cultlarge'>\"I am already here. There is no need to try to summon me now.\"</span>");
        return;
      }
      const spots = () => e(englishList(summonObjective.summonSpots.map((S) => S.name)));
      if (!A || !summonObjective.summonSpots.includes(A)) {
        user.toChat(`<span class='cultlarge'>The Geometer can only be summoned where the veil is weak - in ${spots()}!</span>`);
        return;
      }
      const confirmFinal = await prompts.alert(user, "This is the FINAL step to summon Nar'Sie; it is a long, painful ritual and the crew will be alerted to your presence", "Are you prepared for the final battle?", ["My life for Nar'Sie!", "No"]);
      if (confirmFinal === "No") {
        user.toChat("<span class='cult'>You decide to prepare further before scribing the rune.</span>");
        return;
      }
      T = user.getTurf()!;
      A = this.getTurf()?.area;
      // Again, in case they moved
      if (!A || !summonObjective.summonSpots.includes(A)) {
        user.toChat(`<span class='cultlarge'>The Geometer can only be summoned where the veil is weak - in ${spots()}!</span>`);
        return;
      }
      priorityAnnounce(`Figments from an eldritch god are being summoned by ${user.name} into ${mapName(A)} from an unknown dimension. Disrupt the ritual at all costs!`, "Central Command Higher Dimensional Affairs", "sound/ai/spanomalies.ogg");
      for (const B of world.turfsInRange(T, 1)) if (B !== T) shields.push(world.spawn("/obj/structure/emergency_shield/sanguine", B));
    }
    const bloody = !!bloodVolumeOf(user);
    user.visibleMessage(`<span class='warning'>${e(user.name)} ${bloody ? `cuts open ${pTheir(user)} arm and begins writing in ${pTheir(user)} own blood` : "begins sketching out a strange design"}!</span>`, `<span class='cult'>You ${bloody ? "slice open your arm and " : ""}begin drawing a sigil of the Geometer.</span>`);
    if (bloody) user.applyDamage(Number(initial.scribeDamage), "brute", pick(["l_arm", "r_arm"]));
    let scribeMod = Number(initial.scribeDelay);
    if (user.getTurf()?.isType("/turf/open/floor/engine/cult") && runeToScribe !== "/obj/effect/rune/narsie") scribeMod *= 0.5;
    if (!(await user.doAfter(scribeMod, user.getTurf()))) {
      for (const S of shields) if (!S.destroyed) S.qdel();
      return;
    }
    if (!this.checkRuneTurf(T, user)) return;
    user.visibleMessage(`<span class='warning'>${e(user.name)} creates a strange circle${bloody ? ` in ${pTheir(user)} own blood` : ""}.</span>`, "<span class='cult'>You finish drawing the arcane markings of the Geometer.</span>");
    for (const S of shields) if (!S.destroyed) S.qdel();
    const R = world.spawn<Rune>(runeToScribe, T, { keyword: chosenKeyword });
    user.toChat(`<span class='cult'>The ${e(R.cultistName.toLowerCase())} rune ${R.cultistDesc}</span>`);
  }

  /** check_rune_turf() */
  private checkRuneTurf(T: Turf, user: Mob): boolean {
    if (T.isType("/turf/open/space")) {
      user.toChat("<span class='warning'>You cannot scribe runes in space!</span>");
      return false;
    }
    if (T.contents.some((R) => R instanceof Rune)) {
      user.toChat("<span class='cult'>There is already a rune here.</span>");
      return false;
    }
    if ((!isStationLevel(T.z) && !isMiningLevel(T.z)) || !T.area.blobAllowed) {
      user.toChat("<span class='warning'>The veil is not weak enough here.</span>");
      return false;
    }
    return true;
  }
}

/** /datum/action/innate/cult/create_rune: after a delay, a rune below the construct */
abstract class CreateRune extends CultAction {
  override name = "Summon Rune";
  override desc = "Summons a rune";
  override backgroundIconState = "bg_demon";
  protected abstract readonly runeType: string;
  cooldown = 0;
  private readonly baseCooldown = 1800;
  private readonly scribeTime = 60;
  private readonly damageInterrupt = true;
  private readonly actionInterrupt = true;
  protected abstract readonly runeWordType: string;
  protected abstract readonly runeInnerringType: string;
  protected abstract readonly runeCenterType: string;
  protected abstract readonly runeColor: string;

  override isAvailable(): boolean {
    if (this.cooldown > world.time) return false;
    return super.isAvailable();
  }

  /** turf_check() */
  private turfCheck(T: Turf | null): T is Turf {
    if (!T) return false;
    if (T.isType("/turf/open/space")) {
      this.owner?.toChat("<span class='warning'>You cannot scribe runes in space!</span>");
      return false;
    }
    if (T.contents.some((R) => R instanceof Rune)) {
      this.owner?.toChat("<span class='cult'>There is already a rune here.</span>");
      return false;
    }
    if (!isStationLevel(T.z) && !isMiningLevel(T.z)) {
      this.owner?.toChat("<span class='warning'>The veil is not weak enough here.</span>");
      return false;
    }
    return true;
  }

  override activate(): void {
    void this.create();
  }

  /** Activate(): the timer, the visuals, then the rune */
  protected async create(): Promise<Rune | null> {
    const owner = this.owner;
    const T = owner?.getTurf() ?? null;
    if (!owner || !this.turfCheck(T)) return null;
    let chosenKeyword: string | null = null;
    if (resolvedVars(this.runeType).reqKeyword) {
      const input = await prompts.text(owner, "Words of Power", "Enter a keyword for the new rune.", 1024);
      chosenKeyword = input?.trim() ? e(input.trim()) : null;
      if (!chosenKeyword) return null;
    }
    // The outer ring is the same for every rune
    const fx: Atom[] = [world.spawn("/obj/effect/temp_visual/cult/rune_spawn", T, { duration: this.scribeTime, color: this.runeColor })];
    for (const type of [this.runeWordType, this.runeInnerringType, this.runeCenterType]) fx.push(world.spawn(type, T, { duration: this.scribeTime, color: this.runeColor }));
    this.cooldown = this.baseCooldown + world.time;
    this.updateButtonIcon();
    owner.addTimer(() => this.updateButtonIcon(), this.baseCooldown);
    let health = owner instanceof Living ? owner.health : 0;
    let scribeMod = this.scribeTime;
    if (T.isType("/turf/open/floor/engine/cult")) scribeMod *= 0.5;
    T.playSound("sound/magic/enter_blood.ogg", 100, false);
    // break_do_after_checks(): any damage, or another action, breaks it
    const ok = await owner.doAfter(scribeMod, owner, {
      extraChecks: () => {
        if (this.damageInterrupt && owner instanceof Living) {
          if (owner.health < health) return false;
          health = owner.health;
        }
        return !(this.actionInterrupt && owner.nextMove > Date.now());
      },
    });
    if (ok) {
      const newRune = world.spawn<Rune>(this.runeType, owner.loc, { keyword: chosenKeyword });
      return newRune;
    }
    for (const R of fx) if (!R.destroyed) R.qdel();
    this.cooldown = 0;
    this.updateButtonIcon();
    return null;
  }
}

/** /datum/action/innate/cult/create_rune/tele */
export class CreateTeleportRune extends CreateRune {
  override name = "Summon Teleport Rune";
  override desc = "Summons a teleport rune to your location, as though it has been there all along...";
  override buttonIconState = "telerune";
  protected readonly runeType = "/obj/effect/rune/teleport";
  protected readonly runeWordType = "/obj/effect/temp_visual/cult/rune_spawn/rune2";
  protected readonly runeInnerringType = "/obj/effect/temp_visual/cult/rune_spawn/rune2/inner";
  protected readonly runeCenterType = "/obj/effect/temp_visual/cult/rune_spawn/rune2/center";
  protected readonly runeColor = "#551A8B";
}

/** /datum/action/innate/cult/create_rune/wall: the barrier comes up already standing */
export class CreateWallRune extends CreateRune {
  override name = "Summon Barrier Rune";
  override desc = "Summons an active barrier rune to your location, as though it has been there all along...";
  override buttonIconState = "barrier";
  protected readonly runeType = "/obj/effect/rune/wall";
  protected readonly runeWordType = "/obj/effect/temp_visual/cult/rune_spawn/rune4";
  protected readonly runeInnerringType = "/obj/effect/temp_visual/cult/rune_spawn/rune4/inner";
  protected readonly runeCenterType = "/obj/effect/temp_visual/cult/rune_spawn/rune4/center";
  protected readonly runeColor = RUNE_COLOR_DARKRED;

  protected override async create(): Promise<Rune | null> {
    const R = await super.create();
    if (R instanceof WallRune) {
      R.density = true;
      R.spreadDensity();
      R.addAtomColour(RUNE_COLOR_RED, ColourPriority.Fixed);
      R.updateIcon();
    }
    return R;
  }
}

/** /datum/action/innate/cult/create_rune/revive */
export class CreateReviveRune extends CreateRune {
  override name = "Summon Revive Rune";
  override desc = "Summons a revive rune to your location, as though it has been there all along...";
  override buttonIconState = "revive";
  protected readonly runeType = "/obj/effect/rune/raise_dead";
  protected readonly runeWordType = "/obj/effect/temp_visual/cult/rune_spawn/rune1";
  protected readonly runeInnerringType = "/obj/effect/temp_visual/cult/rune_spawn/rune1/inner";
  protected readonly runeCenterType = "/obj/effect/temp_visual/cult/rune_spawn/rune1/center";
  protected readonly runeColor = RUNE_COLOR_MEDIUMRED;
}

/** A construct's runetype, granted when it is made */
const CREATE_RUNE_ACTIONS: Record<string, new () => CreateRune> = {
  "/datum/action/innate/cult/create_rune/tele": CreateTeleportRune,
  "/datum/action/innate/cult/create_rune/wall": CreateWallRune,
  "/datum/action/innate/cult/create_rune/revive": CreateReviveRune,
};
world.events.on("constructCreated", (c: Living & { runetype: unknown }) => {
  const path = typeof c.runetype === "string" ? c.runetype : (c.runetype as { $type?: string } | null)?.$type;
  const R = path ? CREATE_RUNE_ACTIONS[path] : undefined;
  if (R) new R().grant(c);
});

registerType("/obj/effect/rune", Rune);
registerType("/obj/effect/rune/malformed", MalformedRune);
registerType("/obj/effect/rune/convert", ConvertRune);
registerType("/obj/effect/rune/empower", EmpowerRune);
registerType("/obj/effect/rune/teleport", TeleportRune);
registerType("/obj/effect/rune/narsie", NarsieRune);
registerType("/obj/effect/rune/raise_dead", RaiseDeadRune);
registerType("/obj/effect/rune/wall", WallRune);
registerType("/obj/effect/rune/summon", SummonRune);
registerType("/obj/effect/rune/blood_boil", BloodBoilRune);
registerType("/obj/effect/rune/manifest", ManifestRune);
registerType("/obj/effect/rune/apocalypse", ApocalypseRune);
registerType("/obj/item/melee/cultblade/dagger", RitualDagger);
