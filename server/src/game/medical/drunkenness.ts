// The drunkenness half of carbon/handle_status_effects() (carbon/life.dm): what being drunk does as it wears off, and
// the Ballmer peak, at which scientists have their best ideas and past which they have their worst.
import { hasTrade } from "../mind";
import { Carbon } from "../mobs/human";
import { prob, pick } from "../util";
import { Trait } from "../../engine/traits";
import { world } from "../../engine/world";
import { isStationLevel } from "../levels";
import { SSresearch, TECHWEB_POINT_TYPE_GENERIC } from "../research/techweb";
import { SSshuttle, ShuttleMode } from "../shuttle/emergency";

const BALLMER_POINTS = 5;
const BALLMER_GOOD = [
  "Hey guys, what if we rolled out a bluespace wiring system so mice can't destroy the powergrid anymore?",
  "Hear me out here. What if, and this is just a theory, we made R&D controllable from our PDAs?",
  "I'm thinking we should roll out a git repository for our research under the AGPLv3 license so that we can share it among the other stations freely.",
  "I dunno about you guys, but IDs and PDAs being separate is clunky as fuck. Maybe we should merge them into a chip in our arms? That way they can't be stolen easily.",
  "Why the fuck aren't we just making every pair of shoes into galoshes? We have the technology.",
];
const BALLMER_WINDOWS_ME = [
  "Yo man, what if, we like, uh, put a webserver that's automatically turned on with default admin passwords into every PDA?",
  "So like, you know how we separate our codebase from the master copy that runs on our consumer boxes? What if we merged the two and undid the separation between codebase and server?",
  "Dude, radical idea: H.O.N.K mechs but with no bananium required.",
  "Best idea ever: Disposal pipes instead of hallways.",
  "We should store bank records in a webscale datastore, like /dev/null.",
  "You ever wonder if /dev/null supports sharding?",
  "What if we use a language that was written on a napkin and created over 1 weekend for all of our servers?",
];
/** Where the peak lies, and how far to either side of it counts */
const BALLMER_PEAK = 13.35;
const BALLMER_LOW = 12.9;
const BALLMER_HIGH = 13.8;
/** By this point you're into Windows ME territory */
const WINDOWS_ME = 26;

function ballmerPeak(C: Carbon): void {
  const role = C.mind?.assignedRole;
  const tech = SSresearch.webFor(C);
  if ((!hasTrade(C, "Scientist") && role !== "Research Director") || !tech) return;
  if (C.drunkenness >= BALLMER_LOW && C.drunkenness <= BALLMER_HIGH) {
    C.drunkenness = Math.round(C.drunkenness * 100) / 100;
    const share = 1 - Math.abs(C.drunkenness - BALLMER_PEAK) / 0.9;
    if (prob(5)) C.say(pick(BALLMER_GOOD));
    tech.addPointList({ [TECHWEB_POINT_TYPE_GENERIC]: BALLMER_POINTS * share });
  }
  if (C.drunkenness > WINDOWS_ME && prob(5)) {
    tech.removePointList({ [TECHWEB_POINT_TYPE_GENERIC]: BALLMER_POINTS });
    C.say(pick(BALLMER_WINDOWS_ME));
  }
}

function handleDrunkenness(C: Carbon): void {
  C.drunkenness = Math.max(C.drunkenness - C.drunkenness * 0.04 - 0.01, 0);
  const heals = C.hasTrait(Trait.DrunkHealing);
  const heal = (brute: number, burn: number) => {
    if (!heals) return;
    C.adjustBruteLoss(-brute, false);
    C.adjustFireLoss(-burn, false);
  };
  if (C.drunkenness >= 6) {
    world.events.emit("moodEvent", C, "drunk", "drunk");
    // The Drunk alert, past tipsy (TIPSY_THRESHOLD): the original defines it and never throws it; current tgstation does
    C.throwAlert("drunk", "/obj/screen/alert/drunk");
    if (prob(25)) C.slurring += 2;
    C.jitteriness = Math.max(C.jitteriness - 3, 0);
    heal(0.12, 0.06);
  } else {
    world.events.emit("clearMoodEvent", C, "drunk");
    C.clearAlert("drunk");
  }
  if (C.drunkenness >= 11 && C.slurring < 5) C.slurring += 1.2;
  ballmerPeak(C);
  // The effects stack with the lower tiers
  if (C.drunkenness >= 41) {
    if (prob(25)) C.confused += 2;
    C.dizzy(10);
    heal(0.3, 0.15);
  }
  if (C.drunkenness >= 51) {
    if (prob(3)) {
      C.confused += 15;
      // Vomiting clears toxin damage, consider this a blessing
      C.vomit();
    }
    C.dizzy(25);
  }
  if (C.drunkenness >= 61) {
    if (prob(50)) C.blurEyes(5);
    heal(0.4, 0.2);
  }
  if (C.drunkenness >= 71) C.blurEyes(5);
  if (C.drunkenness >= 81) {
    C.adjustToxLoss(1);
    if (prob(5) && !C.stat) C.toChat("<span class='warning'>Maybe you should lie down for a bit...</span>");
  }
  if (C.drunkenness >= 91) {
    C.adjustToxLoss(1);
    C.adjustOrganLoss("brain", 0.4);
    if (prob(20) && !C.stat) {
      if (SSshuttle.mode === ShuttleMode.Docked && isStationLevel(C.z)) C.toChat("<span class='warning'>You're so tired... but you can't miss that shuttle...</span>");
      else {
        C.toChat("<span class='warning'>Just a quick nap...</span>");
        C.sleeping(900);
      }
    }
  }
  // Nobody should be alive by now
  if (C.drunkenness >= 101) C.adjustToxLoss(2);
}
Carbon.handleDrunkennessHook = handleDrunkenness;
