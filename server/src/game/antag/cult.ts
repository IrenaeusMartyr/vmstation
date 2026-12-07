// The cult of Nar'Sie. Ported from modules/antagonists/cult (2019 blood cult).
// Draw runes in your own blood with the ritual dagger, convert the crew, sacrifice the target, summon the geometer
import { world } from "../../engine/world";
import { escapeHtml } from "../../engine/atom";
import type { Mob } from "../../engine/mob";
import { Item } from "../../engine/item";
import { registerType } from "../../engine/registry";
import { Effect } from "../effects/effects";
import { Human } from "../mobs/human";
import { Living } from "../mobs/living";
import { AntagDatum, registerAntag } from "./antag";
import { AntagHudKind, joinAntagHud, leaveAntagHud } from "./antag_hud";
import { Objective } from "./objective";
import { cultHooks } from "./constructs";
import { registerUI } from "../ui";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, shuffle, pThey, pTheir } from "../util";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { minds, mindOf } from "../mind";
import { Silicon } from "../mobs/silicon";
import { Bot } from "../mobs/bots/bot";
import { isServant } from "./clockcult";
import { mindswapResistantRoles } from "../spells/wizard_spells";

export const cultState = {
  active: false,
  target: null as Human | null,
  sacrificed: false,
  summonAreas: [] as string[],
  summoned: false,
  /** GLOB.sacrificed: everyone offered so far (revives cost souls) */
  sacrifices: 0,
  /** Starts at minus one soul: the cult gets one free revive */
  revivesUsed: -1,
  /** The cult team (cult_comms.ts): the elected master, the vote, the blood mark and how far it has risen */
  master: null as Human | null,
  voteCalled: false,
  reckoningComplete: false,
  bloodTarget: null as import("../../engine/atom").Atom | null,
  risen: false,
  ascendent: false,
};
/** Shades, constructs and the like: cultists without a Human body to hang the datum on */
const cultMobs = new WeakSet<Mob>();

/** /datum/objective/sacrifice */
class SacrificeObjective extends Objective {
  override updateExplanationText(): void {
    const target = cultState.target;
    this.explanationText = target ? `Sacrifice ${target.realName}, the ${target.job}, via invoking an Offer rune with their body on it and three acolytes around it.` : "The veil has already been weakened here, proceed to the final objective.";
  }
  override checkCompletion(): boolean {
    return cultState.sacrificed || this.completed;
  }
}

/** /datum/objective/eldergod */
class SummonObjective extends Objective {
  override updateExplanationText(): void {
    this.explanationText = `Summon Nar'Sie by invoking the rune 'Summon Nar'Sie'. The summoning can only be accomplished in ${cultState.summonAreas.map((a) => world.areas.get(a)?.name ?? a).join(", ")} - where the veil is weak enough for the ritual to begin.`;
  }
  override checkCompletion(): boolean {
    return cultState.summoned || this.completed;
  }
}

/** The cult team's objectives, shared by every cultist */
const cultObjectives: Objective[] = [];

/** check_cult_victory(): every one of the cult's objectives done */
export function checkCultVictory(): boolean {
  return cultObjectives.every((O) => O.checkCompletion());
}

/** is_convertable_to_cult() */
export function isConvertableToCult(M: Mob): boolean {
  if (!(M instanceof Living) || !M.mind) return false;
  if (M instanceof Human && M.mind.isHoly) return false;
  if (M === cultState.target && !cultState.sacrificed) return false;
  if (M.mind.enslavedTo && !isCultist(M.mind.enslavedTo)) return false;
  if (M.mind.unconvertable) return false;
  // Machines, the mindshielded, the braindead and Ratvar's servants can't be converted
  if (M.hasTrait(Trait.Mindshield) || M instanceof Silicon || M instanceof Bot || M.isType("/mob/living/simple_animal/drone") || isServant(M) || !M.client) return false;
  return true;
}

/** /datum/team/cult/setup_objectives(): a sacrifice target nobody can convert, if there is one, then the summoning */
export function setupCultObjectives(): void {
  const living = [...world.players].map((p) => p.mob).filter((m): m is Human => m instanceof Human && !!m.mind && !isCultist(m) && m.stat !== Stat.Dead);
  let candidates = living.filter((m) => !isConvertableToCult(m));
  if (!candidates.length) {
    log(LogCategory.Admin, "Cult Sacrifice: Could not find unconvertible target, checking for convertible target.");
    candidates = living;
  }
  cultState.target = candidates.length ? pick(candidates) : null;
  cultObjectives.length = 0;
  if (cultState.target) {
    const sacrifice = new SacrificeObjective();
    sacrifice.updateExplanationText();
    cultObjectives.push(sacrifice);
  } else log(LogCategory.Admin, "Cult Sacrifice: Could not find unconvertible or convertible target. WELP!");
  const areas = shuffle([...world.areas.values()].filter((a) => a.turfs.length > 20 && a.turfs[0].z === world.stationZ && !a.type.includes("maintenance") && !a.type.includes("space"))).slice(0, 3);
  cultState.summonAreas = areas.map((a) => a.type);
  const summon = new SummonObjective();
  summon.updateExplanationText();
  cultObjectives.push(summon);
  for (const M of minds) M.hasAntagDatum(Cultist)?.objectives.push(...cultObjectives);
}

export class Cultist extends AntagDatum {
  override type = "/datum/antagonist/cult";
  protected override greetSound = "sound/ambience/antag/bloodcult";
  override name = "Cultist";
  override roleColor = "#960000";
  override onGain() {
    this.objectives.push(...cultObjectives);
    this.body!.grantLanguage("narsie");
    world.events.emit("cultistGained", this.body);
    super.onGain();
    // update_cult_icons_added()
    joinAntagHud(AntagHudKind.Cult, this.owner?.current ?? null, "cult");
  }
  override onRemoval() {
    // update_cult_icons_removed()
    leaveAntagHud(AntagHudKind.Cult, this.owner?.current ?? null);
    super.onRemoval();
  }
  override farewell() {
    const m = this.current!;
    m.visibleMessage(`<span class='big'>${escapeHtml(m.name)} looks like ${pThey(m)} just reverted to ${pTheir(m)} old faith!</span>`, undefined, undefined, m);
    m.toChat("<span class='userdanger'>An unfamiliar white light flashes through your mind, cleansing the taint of the Geometer and all your memories as her servant.</span>");
  }
  override greet() {
    this.announceRole();
    this.body?.toChat("<span class='cult'>You catch a glimpse of the Realm of Nar'Sie, The Geometer of Blood. You now see how flimsy your world is, you see that it should be open to the knowledge of Nar'Sie. Use your ritual dagger (use it in hand) to scribe runes, and Communion to whisper to the rest of the cult.</span>");
  }
}

/** equip_cultist(): a ritual dagger and ten sheets of runed metal, in the backpack or a pocket */
export function equipCultist(h: Human, metal = true) {
  const paths = ["/obj/item/melee/cultblade/dagger", ...(metal ? ["/obj/item/stack/sheet/runed_metal"] : [])];
  for (const path of paths) {
    const it = world.spawn<Item>(path, h.getTurf(), path.endsWith("runed_metal") ? { amount: 10 } : undefined);
    const where = (h.slots.back as any)?.storageInsert?.(it, null, true) ? "backpack" : h.equipToSlot(it, "l_store") ? "left pocket" : h.equipToSlot(it, "r_store") ? "right pocket" : h.putInHands(it, false) ? "hands" : null;
    if (where) h.toChat(`<span class='danger'>You have a ${escapeHtml(it.name)} in your ${where}.</span>`);
    else h.toChat(`<span class='userdanger'>Unfortunately, you weren't able to get a ${escapeHtml(it.name)}. This is very bad and you should adminhelp immediately (press F1).</span>`);
  }
}

export function isCultist(m: Mob | null | undefined) {
  if (!m) return false;
  return m instanceof Human ? !!m.mind?.hasAntagDatum(Cultist) : cultMobs.has(m);
}

export function makeCultist(h: Living) {
  if (isCultist(h)) return;
  if (!(h instanceof Human)) {
    cultMobs.add(h);
    h.grantLanguage("narsie");
    world.events.emit("cultistGained", h);
    return;
  }
  return mindOf(h).addAntagDatum(new Cultist());
}

/** remove_cultist(): holy water and deconversion. Stunned, the convert is out cold for ten seconds */
export function removeCultist(m: Mob, silent = false, stun = false): boolean {
  const datum = m.mind?.hasAntagDatum(Cultist);
  if (!datum) return false;
  datum.silent = silent;
  datum.onRemoval();
  world.events.emit("cultistLost", m);
  log(LogCategory.Game, `${m.ckey} has renounced the cult of Nar'Sie`);
  if (stun && m instanceof Living) m.unconscious(100);
  return true;
}

/** cultists hear each other's ",n" speech (handled by languages) and their own chat channel */

// Nar'Sie's arrival (antag/narsie.ts) decides how the round ends
// Soulstones and constructs (antag/constructs.ts) ask us who's in the cult
cultHooks.isCultist = isCultist;
cultHooks.makeCultist = (m) => void makeCultist(m);
cultHooks.isSacrificeTarget = (m) => m === cultState.target && !cultState.sacrificed;
cultHooks.narsieSummoned = () => cultState.summoned;
cultHooks.bloodTarget = () => cultState.bloodTarget;

// mind_transfer: a cultist's mind resists the swap
mindswapResistantRoles.push(Cultist);
registerAntag(Cultist);
