// What makes people happy or sad: the COMSIG_ADD_MOOD_EVENT / COMSIG_CLEAR_MOOD_EVENT call sites from the
// original, gathered in one place. game/mood.ts holds the mood component itself.
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import type { Atom } from "../engine/atom";
import { Human } from "./mobs/human";
import { addMoodEvent, clearMoodEvent, moodOf, SANITY_GREAT, SANITY_DISTURBED } from "./mood";
import { addictionsOf } from "./reagents/addiction";
import { REAGENTS } from "./reagents/holder";

// area/Entered -> check_area_mood: the chapel, the bar and friends have a mood_bonus
world.events.on("mobMoved", (m: Mob, old: Atom | null) => {
  if (!(m instanceof Human)) return;
  const a = m.getTurf()?.area;
  if (!a || old?.getTurf()?.area === a) return;
  if (a.moodBonus) addMoodEvent(m, "area", "area", [a.moodBonus, a.moodMessage]);
  else clearMoodEvent(m, "area");
});

// carbon/help_shake_act: hugs, and the Friendly quirk's better hugs
world.events.on("hugged", (target: Mob, user: Mob) => {
  addMoodEvent(target, "hug", "hug");
  if (user instanceof Human && user.hasTrait("friendly" as never)) {
    const mood = moodOf(user);
    if (mood && mood.sanity >= SANITY_GREAT) addMoodEvent(target, "friendly_hug", "besthug", user);
    else if (mood && mood.sanity >= SANITY_DISTURBED) addMoodEvent(target, "friendly_hug", "betterhug", user);
  }
});

world.events.on("honked", (target: Mob) => addMoodEvent(target, "honk", "honk"));
world.events.on("slipped", (m: Mob) => addMoodEvent(m, "slipped", "slipped"));
// Throwing up over yourself is worse; flypeople don't mind vomiting
world.events.on("vomited", (m: Mob, overSelf: boolean) => {
  if (overSelf) addMoodEvent(m, "vomit", "vomitself");
  else if ((m as Mob & { speciesId?: string }).speciesId !== "fly") addMoodEvent(m, "vomit", "vomit");
});

// the ongoing states, checked every life tick like carbon/life.dm does
const WITHDRAWAL = ["", "withdrawal_light", "withdrawal_medium", "withdrawal_severe", "withdrawal_critical"];
world.events.on("lifeEnvironment", (m: Mob) => {
  if (!(m instanceof Human)) return;
  // drunk: "Everything just feels better after a drink or two."
  if (m.drunkenness >= 6) addMoodEvent(m, "drunk", "drunk");
  else clearMoodEvent(m, "drunk");
  // on fire
  if (m.onFire) addMoodEvent(m, "on_fire", "on_fire");
  else clearMoodEvent(m, "on_fire");
  // handcuffed
  if (m.handcuffed) addMoodEvent(m, "handcuffed", "handcuffed");
  else clearMoodEvent(m, "handcuffed");
  // breathing failed
  if (m.losebreath > 0) addMoodEvent(m, "suffocation", "suffocation");
  else clearMoodEvent(m, "suffocation");
  // BODYTEMP_HEAT_DAMAGE_LIMIT / BODYTEMP_COLD_DAMAGE_LIMIT
  if (m.bodytemperature > 360.15) addMoodEvent(m, "hot", "hot");
  else clearMoodEvent(m, "hot");
  if (m.bodytemperature < 260.15) addMoodEvent(m, "cold", "cold");
  else clearMoodEvent(m, "cold");
  // withdrawal moods follow the addiction stage (addiction_act_stage1-4)
  for (const a of addictionsOf(m)) {
    const cat = `${a.path}_overdose`;
    const tier = a.stage < 1 ? 0 : a.stage < 10 ? 1 : a.stage < 20 ? 2 : a.stage < 30 ? 3 : 4;
    if (tier) addMoodEvent(m, cat, WITHDRAWAL[tier], REAGENTS.get(a.path)?.name ?? "it");
    else clearMoodEvent(m, cat);
  }
});

/** a generic COMSIG_ADD_MOOD_EVENT for code that can't import mood directly (food, items) */
world.events.on("moodEvent", (m: Mob, category: string, type: string, param?: unknown) => addMoodEvent(m, category, type, param));
world.events.on("clearMoodEvent", (m: Mob, category: string) => clearMoodEvent(m, category));
