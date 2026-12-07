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
import { AntagDatum, Objective, pickCandidates, possibleTargets } from "./antag";
import { cultHooks } from "./constructs";
import { registerMode } from "../gamemodes/modes";
import { registerUI } from "../ui";
import { priorityAnnounce } from "../announce";
import { log, LogCategory } from "../../log";
import { pick, shuffle, prob } from "../util";
import type { Player } from "../../net/player";
import { Stat } from "../../engine/mob";
import { Trait } from "../../engine/traits";
import { mindOf } from "../mind";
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

class SacrificeObjective extends Objective {
  explanation = "Sacrifice the target.";
  constructor(owner: AntagDatum) {
    super(owner);
    if (cultState.target) this.explanation = `Sacrifice ${cultState.target.realName}, the ${cultState.target.job}, via invoking an Offer rune with their body on it and three acolytes around it.`;
  }
  check() {
    return cultState.sacrificed || !cultState.target;
  }
}
class SummonObjective extends Objective {
  explanation = "Summon Nar'Sie by invoking the rune 'Summon Nar'Sie'. The summoning can only be done in one of the designated areas.";
  constructor(owner: AntagDatum) {
    super(owner);
    if (cultState.summonAreas.length) this.explanation = `Summon Nar'Sie by invoking the rune 'Summon Nar'Sie' in ${cultState.summonAreas.map((a) => world.areas.get(a)?.name ?? a).join(", ")}. It needs nine acolytes.`;
  }
  check() {
    return cultState.summoned;
  }
}

export class Cultist extends AntagDatum {
  protected override greetSound = "sound/ambience/antag/bloodcult";
  override name = "Cultist";
  override roleColor = "#960000";
  override onGain() {
    this.objectives.push(new SacrificeObjective(this), new SummonObjective(this));
    this.body!.grantLanguage("narsie");
    world.events.emit("cultistGained", this.body);
    super.onGain();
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

/** holy water slowly deconverts cultists, like the original */
world.events.on("metabolize", (m: Mob) => {
  if (!(m instanceof Human) || !isCultist(m)) return;
  const holy = (m as any).reagents?.amount("/datum/reagent/water/holywater") ?? 0;
  if (holy > 0 && prob(Math.min(30, holy * 2))) {
    m.mind?.removeAntagDatum(Cultist);
    world.events.emit("cultistLost", m);
    m.toChat("<span class='userdanger'>A cooling water washes over your mind. The whispers of the Geometer fade... You are free!</span>");
    log(LogCategory.Game, `${m.ckey} was deconverted from the cult with holy water`);
  }
});

/** cultists hear each other's ",n" speech (handled by languages) and their own chat channel */

registerMode("cult", () => ({
  name: "cult",
  publicName: "secret",
  minPlayers: 24,
  probability: 2,
  postSetup(crew: Player[]) {
    cultState.active = true;
    cultState.sacrificed = false;
    cultState.summoned = false;
    const cultists = pickCandidates(crew, "cultist", Math.max(2, Math.min(4, Math.floor(crew.length / 8))), ["Captain", "Head of Security", "Warden", "Security Officer", "Detective", "Chaplain", "AI", "Cyborg", "Head of Personnel"]);
    const targets = possibleTargets(cultists);
    cultState.target = shuffle(targets)[0] ?? null;
    const areas = shuffle([...world.areas.values()].filter((a) => a.turfs.length > 20 && a.turfs[0].z === world.stationZ && !a.type.includes("maintenance") && !a.type.includes("space"))).slice(0, 3);
    cultState.summonAreas = areas.map((a) => a.type);
    for (const h of cultists) {
      makeCultist(h);
      equipCultist(h);
    }
  },
  announce() {
    world.broadcast("<b>The current game mode is - Cult!</b><br><b>Some crewmembers are attempting to start a cult!<br>Cultists - complete your objectives. Convert crewmembers to your cause by using the offer rune. Remember - there is no you, there is only the cult.<br>Personnel - Do not let the cult succeed in its mission. Brainwashing them with holy water reverts them to whatever CentCom-allowed faith they had.</b>");
  },
}));
// Nar'Sie's arrival (antag/narsie.ts) decides how the round ends
// Soulstones and constructs (antag/constructs.ts) ask us who's in the cult
cultHooks.isCultist = isCultist;
cultHooks.makeCultist = (m) => void makeCultist(m);
cultHooks.isSacrificeTarget = (m) => m === cultState.target && !cultState.sacrificed;
cultHooks.narsieSummoned = () => cultState.summoned;
cultHooks.bloodTarget = () => cultState.bloodTarget;

// mind_transfer: a cultist's mind resists the swap
mindswapResistantRoles.push(Cultist);
