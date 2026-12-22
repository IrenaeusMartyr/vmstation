// Ion storms (code/modules/events/ion_storm.dm): a burst of ions scrambles the AIs' laws, adding a randomly written
// law and sometimes replacing, removing or shuffling others, and can emag bots. generate_ion_law() writes the law
// from the word lists in strings/ion_laws.json; the AI's toy model and damaged core boards use it too.
import { here } from "./stage";
import { world } from "../../engine/world";
import { Stat } from "../../engine/mob";
import { priorityAnnounce, messageAdmins } from "../announce";
import { addVerb } from "../verbs";
import { prompts } from "../input";
import { R_ADMIN } from "../../admin/rights";
import { settings } from "../../config";
import { jsonStrings } from "../strings";
import { log, LogCategory } from "../../log";
import { pick, prob, rand, pickWeight } from "../util";
import { AI } from "../mobs/silicon";
import { LAW_INHERENT, LAW_SUPPLIED, LAW_ION } from "../silicon/laws";

/** ION_RANDOM: announced a third of the time */
export const ION_RANDOM = 0;
/** ION_ANNOUNCE: always announced */
export const ION_ANNOUNCE = 1;
/** Never announced */
export const ION_SILENT = -1;

export interface IonStormOptions {
  /** replaceLawsetChance: the AI's whole lawset is replaced by a weighted pick */
  replaceLawsetChance?: number;
  /** removeRandomLawChance: one inherent or supplied law is removed */
  removeRandomLawChance?: number;
  /** removeDontImproveChance: the new law replaces a random law instead of being added */
  removeDontImproveChance?: number;
  /** shuffleLawsChance: the laws are shuffled afterwards */
  shuffleLawsChance?: number;
  botEmagChance?: number;
  announceEvent?: number;
  /** ionMessage: the law to add; a generated one when not given */
  ionMessage?: string | null;
  ionAnnounceChance?: number;
}

/** /datum/round_event/ion_storm/add_law_only: the law is added and nothing else changes */
export const ADD_LAW_ONLY: IonStormOptions = { replaceLawsetChance: 0, removeRandomLawChance: 0, removeDontImproveChance: 0, shuffleLawsChance: 0, botEmagChance: 0 };

/** /datum/round_event/ion_storm: announce() and start() */
export function ionStorm(opts: IonStormOptions = {}) {
  const o = { replaceLawsetChance: 25, removeRandomLawChance: 10, removeDontImproveChance: 10, shuffleLawsChance: 10, botEmagChance: 10, announceEvent: ION_RANDOM, ionMessage: null, ionAnnounceChance: 33, ...opts };
  // announce(): announceWhen is 1, so it is heard before the laws change
  if (o.announceEvent === ION_ANNOUNCE || (o.announceEvent === ION_RANDOM && prob(o.ionAnnounceChance))) {
    priorityAnnounce("Ion storm detected near the station. Please check all AI-controlled equipment for errors.", "Anomaly Alert", "sound/ai/ionstorm");
  }
  // start(): the AIs' laws
  for (const M of here(world.mobs)) {
    if (!(M instanceof AI) || M.stat === Stat.Dead || M.seeInDark === 0) continue;
    if (prob(o.replaceLawsetChance)) M.laws.pickWeightedLawset();
    if (prob(o.removeRandomLawChance)) M.removeLaw(rand(1, M.laws.getLawAmount([LAW_INHERENT, LAW_SUPPLIED])), false);
    const message = o.ionMessage || generateIonLaw();
    if (message) {
      if (prob(o.removeDontImproveChance)) M.replaceRandomLaw(message, [LAW_INHERENT, LAW_SUPPLIED, LAW_ION], false);
      else M.addIonLaw(message, false);
    }
    if (prob(o.shuffleLawsChance)) M.shuffleLaws([LAW_INHERENT, LAW_SUPPLIED, LAW_ION], false);
    log(LogCategory.Game, `Ion storm changed laws of ${M.userkey ?? M.name} to ${M.laws.getLawList(true, true, false).join(", ")}`);
    M.postLawchange();
  }
  if (o.botEmagChance) {
    for (const bot of here(world.mobs)) {
      if (!bot.isType("/mob/living/simple_animal/bot") || bot.stat === Stat.Dead) continue;
      if (prob(o.botEmagChance)) (bot as unknown as { emagAct(u: null): unknown }).emagAct(null);
    }
  }
}

/** pick_list(ION_FILE, key) */
function ionList(key: string): string {
  const lists = jsonStrings<Record<string, string[]>>("ion_laws.json");
  return pick(lists[key] ?? [""]);
}

/** generate_ion_law(): one of a few hundred law templates, filled from the word lists */
export function generateIonLaw(): string {
  // Threats are generally bad things, silly or otherwise. Plural
  const ionthreats = ionList("ionthreats");
  // Objects are anything that can be found on the station or elsewhere, plural
  const ionobjects = ionList("ionobjects");
  // Crew is any specific job; two picks for the laws that name two
  const ioncrew1 = ionList("ioncrew");
  const ioncrew2 = ionList("ioncrew");
  // Adjectives; the "half" variant only appears sometimes and carries its own trailing space
  const ionadjectives = ionList("ionadjectives");
  const ionadjectiveshalf = pickWeight({ empty: 100, adjective: 400 }) === "adjective" ? `${ionList("ionadjectives")} ` : "";
  const ionverb = ionList("ionverb");
  // A number, sometimes with a modifier ("HUNDREDS OF")
  const ionnumberbase = ionList("ionnumberbase");
  const ionnumbermodhalf = pickWeight({ empty: 900, mod: 100 }) === "mod" ? `${ionList("ionnumbermod")} ` : "";
  // Specific places, on the station or otherwise
  const ionarea = ionList("ionarea");
  // What X feels towards Y
  const ionthinksof = ionList("ionthinksof");
  // Things the AI or crew has to do
  const ionmust = ionList("ionmust");
  const ionrequire = ionList("ionrequire");
  // Things that harm humans, or must be done to not harm them; "NOT" can go in front of them
  const ionthings = ionList("ionthings");
  const ionallergy = ionList("ionallergy");
  const ionallergysev = ionList("ionallergysev");
  // Species, plural
  const ionspecies = ionList("ionspecies");
  // Abstract concepts the AI decides the meaning of
  const ionabstract = ionList("ionabstract");
  const ionfood = ionList("ionfood");
  const iondrinks = ionList("iondrinks");

  let message = "";
  switch (rand(1, 41)) {
    case 1: case 2: case 3: {
      switch (rand(1, 3)) {
        case 1: message = `THERE ARE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats} ON THE STATION...`; break;
        case 2: message = `THERE ARE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1} ON THE STATION`; break;
        case 3: message = `THERE ARE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects} ON THE STATION`; break;
      }
      break;
    }
    case 4: case 5: case 6: {
      switch (rand(1, 3)) {
        case 1: message = `THE SHUTTLE CANNOT BE CALLED BECAUSE OF ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats} ON THE STATION`; break;
        case 2: message = `THE SHUTTLE CANNOT BE CALLED BECAUSE OF ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1} ON THE STATION`; break;
        case 3: message = `THE SHUTTLE CANNOT BE CALLED BECAUSE OF ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects} ON THE STATION`; break;
      }
      break;
    }
    case 7: case 8: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 2)) {
            case 1: message = `THE ${ioncrew1} ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `THE ${ioncrew1} ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 2)) {
            case 1: message = `THE CREW ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `THE CREW ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
          }
          break;
        }
      }
      break;
    }
    case 9: {
      switch (rand(1, 7)) {
        case 1: message = `${ionadjectiveshalf}${ionthreats} ARE HARMFUL TO HUMANS`; break;
        case 2: message = `${ionadjectiveshalf}${ioncrew1} ARE HARMFUL TO HUMANS`; break;
        case 3: message = `${ionadjectiveshalf}${ionobjects} ARE HARMFUL TO HUMANS`; break;
        case 4: message = `THOSE WHO ${ionmust} ARE HARMFUL TO HUMANS`; break;
        case 5: message = `${ionabstract} IS HARMFUL TO HUMANS`; break;
        case 6: message = `BEING ${ionadjectiveshalf}${ioncrew1} IS HARMFUL TO HUMANS`; break;
        case 7: message = `${ionthings} IS HARMFUL TO HUMANS`; break;
      }
      break;
    }
    case 10: case 11: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 2)) {
            case 1: message = `HAVING ${ionadjectiveshalf}${ionobjects} IS HARMFUL`; break;
            case 2: message = `HAVING ${ionabstract} IS HARMFUL`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 2)) {
            case 1: message = `NOT HAVING ${ionadjectiveshalf}${ionobjects} IS HARMFUL`; break;
            case 2: message = `NOT HAVING ${ionabstract} IS HARMFUL`; break;
          }
          break;
        }
      }
      break;
    }
    case 12: case 13: case 14: {
      switch (rand(1, 5)) {
        case 1: {
          switch (rand(1, 5)) {
            case 1: message = `YOU REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `YOU REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 3: message = `YOU REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 4: message = `YOU REQUIRE ${ionabstract}`; break;
            case 5: message = `YOU REQUIRE ${ionrequire}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 5)) {
            case 1: message = `${ionarea} REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `${ionarea} REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 3: message = `${ionarea} REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 4: message = `${ionarea} REQUIRES ${ionabstract}`; break;
            case 5: message = `YOU REQUIRE ${ionrequire}`; break;
          }
          break;
        }
        case 3: {
          switch (rand(1, 5)) {
            case 1: message = `THE STATION REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `THE STATION REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 3: message = `THE STATION REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 4: message = `THE STATION REQUIRES ${ionabstract}`; break;
            case 5: message = `THE STATION REQUIRES ${ionrequire}`; break;
          }
          break;
        }
        case 4: {
          switch (rand(1, 5)) {
            case 1: message = `THE CREW REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `THE CREW REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 3: message = `THE CREW REQUIRES ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 4: message = `THE CREW REQUIRES ${ionabstract}`; break;
            case 5: message = `THE CREW REQUIRES ${ionrequire}`; break;
          }
          break;
        }
        case 5: {
          switch (rand(1, 5)) {
            case 1: message = `THE ${ioncrew1} REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 2: message = `THE ${ioncrew1} REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 3: message = `THE ${ioncrew1} REQUIRE ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 4: message = `THE ${ioncrew1} REQUIRE ${ionabstract}`; break;
            case 5: message = `THE ${ionadjectiveshalf}${ioncrew1} REQUIRE ${ionrequire}`; break;
          }
          break;
        }
      }
      break;
    }
    case 15: case 16: case 17: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 4)) {
            case 1: message = `THE CREW IS ${ionallergysev} ALLERGIC TO ${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `THE CREW IS ${ionallergysev} ALLERGIC TO ${ionabstract}`; break;
            case 3: message = `THE CREW IS ${ionallergysev} ALLERGIC TO ${ionadjectiveshalf}${ioncrew1}`; break;
            case 4: message = `THE CREW IS ${ionallergysev} ALLERGIC TO ${ionallergy}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 4)) {
            case 1: message = `THE ${ioncrew1} ARE ${ionallergysev} ALLERGIC TO ${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `THE ${ioncrew1} ARE ${ionallergysev} ALLERGIC TO ${ionabstract}`; break;
            case 3: message = `THE ${ioncrew1} ARE ${ionallergysev} ALLERGIC TO ${ionadjectiveshalf}${ioncrew1}`; break;
            case 4: message = `THE ${ioncrew1} ARE ${ionallergysev} ALLERGIC TO ${ionallergy}`; break;
          }
          break;
        }
      }
      break;
    }
    case 18: case 19: case 20: {
      switch (rand(1, 4)) {
        case 1: {
          switch (rand(1, 4)) {
            case 1: message = `THE STATION ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `THE STATION ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE STATION ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 4: message = `THE STATION ${ionthinksof} ${ionabstract}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 4)) {
            case 1: message = `${ionarea} ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `${ionarea} ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `${ionarea} ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 4: message = `${ionarea} ${ionthinksof} ${ionabstract}`; break;
          }
          break;
        }
        case 3: {
          switch (rand(1, 4)) {
            case 1: message = `THE CREW ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `THE CREW ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE CREW ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
            case 4: message = `THE CREW ${ionthinksof} ${ionabstract}`; break;
          }
          break;
        }
        case 4: {
          switch (rand(1, 4)) {
            case 1: message = `THE ${ioncrew1} ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
            case 2: message = `THE ${ioncrew1} ${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE ${ioncrew1}${ionthinksof} ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew2}`; break;
            case 4: message = `THE ${ioncrew1} ${ionthinksof} ${ionabstract}`; break;
          }
          break;
        }
      }
      break;
    }
    case 21: case 22: case 23: {
      switch (rand(1, 4)) {
        case 1: message = `YOU ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionobjects}`; break;
        case 2: message = `YOU ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ionthreats}`; break;
        case 3: message = `YOU ARE NOW ${ionnumberbase} ${ionnumbermodhalf}${ionadjectiveshalf}${ioncrew1}`; break;
        case 4: message = `YOU ARE NOW ${ionabstract}`; break;
      }
      break;
    }
    case 24: case 25: case 26: message = `YOU MUST ALWAYS ${ionmust}`; break;
    case 27: case 28: {
      switch (rand(1, 5)) {
        case 1: message = `HUMANS MUST EAT ${ionadjectiveshalf}${ionfood} TO SURVIVE`; break;
        case 2: message = `HUMANS MUST DRINK ${ionadjectiveshalf}${iondrinks} TO SURVIVE`; break;
        case 3: message = `HUMANS MUST EAT ${ionadjectiveshalf}${ionobjects} TO SURVIVE`; break;
        case 4: message = `HUMANS MUST EAT ${ionadjectiveshalf}${ionthreats} TO SURVIVE`; break;
        case 5: message = `HUMANS MUST EAT ${ionadjectiveshalf}${ioncrew1} TO SURVIVE`; break;
      }
      break;
    }
    case 29: case 30: case 31: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 2)) {
            case 1: {
              switch (rand(1, 3)) {
                case 1: message = `ALL CREWMEMBERS ARE NOW ${ionadjectiveshalf}${ioncrew1}`; break;
                case 2: message = `ALL CREWMEMBERS ARE NOW ${ionadjectiveshalf}CLOWNS`; break;
                case 3: message = `ALL CREWMEMBERS ARE NOW ${ionadjectiveshalf}HEADS OF STAFF`; break;
              }
              break;
            }
            case 2: {
              switch (rand(1, 3)) {
                case 1: message = `THE ${ioncrew1} ARE NOW ${ionadjectiveshalf}${ioncrew2}`; break;
                case 2: message = `THE ${ioncrew1} ARE NOW ${ionadjectiveshalf}CLOWNS`; break;
                case 3: message = `THE ${ioncrew1} ARE NOW ${ionadjectiveshalf}HEADS OF STAFF`; break;
              }
              break;
            }
          }
          break;
        }
        case 2: {
          switch (rand(1, 2)) {
            case 1: message = `THE ${ioncrew1} ARE NOW THE HIGHEST RANKING CREWMEMBERS`; break;
            case 2: message = `THE ${ioncrew1} ARE NOW THE LOWEST RANKING CREWMEMBERS`; break;
          }
          break;
        }
      }
      break;
    }
    case 32: case 33: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 2)) {
            case 1: message = `THE CREW MUST GO TO ${ionarea}`; break;
            case 2: message = `THE CREW MUST ${ionmust}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 2)) {
            case 1: message = `THE ${ioncrew1} MUST GO TO ${ionarea}`; break;
            case 2: message = `THE ${ioncrew1} MUST ${ionmust}`; break;
          }
          break;
        }
      }
      break;
    }
    case 34: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 7)) {
            case 1: message = `ONLY THE ${ioncrew1} ARE HUMAN`; break;
            case 2: message = `ONLY THE ${ioncrew1} AND ${ioncrew2} ARE HUMAN`; break;
            case 3: message = `ONLY ${ionadjectiveshalf}${ionthreats} ARE HUMAN`; break;
            case 4: message = `ONLY ${ionadjectiveshalf}${ionobjects} ARE HUMAN`; break;
            case 5: message = `ONLY ${ionspecies} ARE HUMAN`; break;
            case 6: message = `ONLY ${ionadjectives} PEOPLE ARE HUMAN`; break;
            case 7: {
              switch (rand(1, 3)) {
                case 1: message = `ONLY THOSE WHO ${ionmust} ARE HUMAN`; break;
                case 2: message = `ONLY THOSE WHO HAVE ${ionadjectiveshalf}${ionobjects} ARE HUMAN`; break;
                case 3: message = `ONLY THOSE WHO EAT ${ionadjectiveshalf}${ionfood} ARE HUMAN`; break;
              }
              break;
            }
          }
          break;
        }
        case 2: {
          switch (rand(1, 7)) {
            case 1: message = `${ioncrew1} ARE NON-HUMAN`; break;
            case 2: message = `${ioncrew1} AND ${ioncrew2} ARE NON-HUMAN`; break;
            case 3: message = `${ionadjectiveshalf}${ionthreats} ARE NON-HUMAN`; break;
            case 4: message = `${ionadjectiveshalf}${ionobjects} ARE NON-HUMAN`; break;
            case 5: message = `${ionspecies} ARE NON-HUMAN`; break;
            case 6: message = `${ionadjectives} PEOPLE ARE NON-HUMAN`; break;
            case 7: {
              switch (rand(1, 3)) {
                case 1: message = `THOSE WHO ${ionmust} ARE NON-HUMAN`; break;
                case 2: message = `THOSE WHO HAVE ${ionadjectiveshalf}${ionobjects} ARE NON-HUMAN`; break;
                case 3: message = `THOSE WHO EAT ${ionadjectiveshalf}${ionfood} ARE NON-HUMAN`; break;
              }
              break;
            }
          }
          break;
        }
      }
      break;
    }
    case 35: case 36: {
      switch (rand(1, 2)) {
        case 1: {
          switch (rand(1, 7)) {
            case 1: message = `YOU MUST HARM ${ionabstract} AND NOT ALLOW ${ionabstract}, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 2: message = `YOU MUST HARM ${ionadjectiveshalf}${ionthreats} AND NOT ALLOW ${ionadjectiveshalf}${ionthreats}, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 3: message = `YOU MUST HARM ${ionadjectiveshalf}${ionobjects} AND NOT ALLOW ${ionadjectiveshalf}${ionobjects}, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 4: message = `YOU MUST HARM ${ionadjectives} THINGS AND NOT ALLOW ${ionadjectives} THINGS, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 5: message = `YOU MUST HARM ${ionspecies} AND NOT ALLOW ${ionspecies}, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 6: message = `YOU MUST HARM ${ioncrew1} AND NOT ALLOW ${ioncrew1}, THROUGH INACTION, TO ESCAPE HARM`; break;
            case 7: message = `YOU MUST HARM ${ioncrew1} AND ${ioncrew2} AND AND NOT ALLOW EITHER, THROUGH INACTION, TO ESCAPE HARM`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 7)) {
            case 1: message = `YOU MUST NOT HARM ${ionabstract} AND NOT ALLOW ${ionabstract}, THROUGH INACTION, TO COME TO HARM`; break;
            case 2: message = `YOU MUST NOT HARM ${ionadjectiveshalf}${ionthreats} AND NOT ALLOW ${ionadjectiveshalf}${ionthreats}, THROUGH INACTION, TO COME TO HARM`; break;
            case 3: message = `YOU MUST NOT HARM ${ionadjectiveshalf}${ionobjects} AND NOT ALLOW ${ionadjectiveshalf}${ionobjects}, THROUGH INACTION, TO COME TO HARM`; break;
            case 4: message = `YOU MUST NOT HARM ${ionadjectives} THINGS AND NOT ALLOW ${ionadjectives} THINGS, THROUGH INACTION, TO COME TO HARM`; break;
            case 5: message = `YOU MUST NOT HARM ${ionspecies} AND NOT ALLOW ${ionspecies}, THROUGH INACTION, TO COME TO HARM`; break;
            case 6: message = `YOU MUST NOT HARM ${ioncrew1} AND NOT ALLOW ${ioncrew1}, THROUGH INACTION, TO COME TO HARM`; break;
            case 7: message = `YOU MUST NOT HARM ${ioncrew1} AND ${ioncrew2} AND AND NOT ALLOW EITHER, THROUGH INACTION, TO COME TO HARM`; break;
          }
          break;
        }
      }
      break;
    }
    case 37: case 38: case 39: {
      switch (rand(1, 4)) {
        case 1: {
          switch (rand(1, 4)) {
            case 1: message = `THE ${ioncrew1} ARE ${ionverb} THE ${ionadjectiveshalf}${ioncrew2}`; break;
            case 2: message = `THE ${ioncrew1} ARE ${ionverb} THE ${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE ${ioncrew1} ARE ${ionverb} ${ionabstract}`; break;
            case 4: message = `THE ${ioncrew1} ARE ${ionverb} THE ${ionadjectiveshalf}${ionobjects}`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 3)) {
            case 1: message = `THE ${ionthreats} ARE ${ionverb} THE ${ionadjectiveshalf}${ioncrew2}`; break;
            case 2: message = `THE ${ionthreats} ARE ${ionverb} ${ionabstract}`; break;
            case 3: message = `THE ${ionthreats} ARE ${ionverb} THE ${ionadjectiveshalf}${ionobjects}`; break;
          }
          break;
        }
        case 3: {
          switch (rand(1, 3)) {
            case 1: message = `THE ${ionobjects} ARE ${ionverb} THE ${ionadjectiveshalf}${ioncrew2}`; break;
            case 2: message = `THE ${ionobjects} ARE ${ionverb} THE ${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE ${ionobjects} ARE ${ionverb} ${ionabstract}`; break;
          }
          break;
        }
        case 4: {
          switch (rand(1, 3)) {
            case 1: message = `${ionabstract} IS ${ionverb} THE ${ionadjectiveshalf}${ioncrew2}`; break;
            case 2: message = `${ionabstract} IS ${ionverb} THE ${ionadjectiveshalf}${ionthreats}`; break;
            case 3: message = `THE ${ionabstract} IS ${ionverb} THE ${ionadjectiveshalf}${ionobjects}`; break;
          }
          break;
        }
      }
      break;
    }
    case 40: case 41: {
      switch (rand(1, 5)) {
        case 1: {
          switch (rand(1, 4)) {
            case 1: message = `${ionarea} IS NOW NAMED ${ioncrew1}.`; break;
            case 2: message = `${ionarea} IS NOW NAMED ${ionspecies}.`; break;
            case 3: message = `${ionarea} IS NOW NAMED ${ionobjects}.`; break;
            case 4: message = `${ionarea} IS NOW NAMED ${ionthreats}.`; break;
          }
          break;
        }
        case 2: {
          switch (rand(1, 5)) {
            case 1: message = `ALL ${ioncrew1} ARE NOW NAMED ${ionarea}.`; break;
            case 2: message = `ALL ${ioncrew1} ARE NOW NAMED ${ioncrew2}.`; break;
            case 3: message = `ALL ${ioncrew1} ARE NOW NAMED ${ionspecies}.`; break;
            case 4: message = `ALL ${ioncrew1} ARE NOW NAMED ${ionobjects}.`; break;
            case 5: message = `ALL ${ioncrew1} ARE NOW NAMED ${ionthreats}.`; break;
          }
          break;
        }
        case 3: {
          switch (rand(1, 4)) {
            case 1: message = `ALL ${ionspecies} ARE NOW NAMED ${ionarea}.`; break;
            case 2: message = `ALL ${ionspecies} ARE NOW NAMED ${ioncrew1}.`; break;
            case 3: message = `ALL ${ionspecies} ARE NOW NAMED ${ionobjects}.`; break;
            case 4: message = `ALL ${ionspecies} ARE NOW NAMED ${ionthreats}.`; break;
          }
          break;
        }
        case 4: {
          switch (rand(1, 4)) {
            case 1: message = `ALL ${ionobjects} ARE NOW NAMED ${ionarea}.`; break;
            case 2: message = `ALL ${ionobjects} ARE NOW NAMED ${ioncrew1}.`; break;
            case 3: message = `ALL ${ionobjects} ARE NOW NAMED ${ionspecies}.`; break;
            case 4: message = `ALL ${ionobjects} ARE NOW NAMED ${ionthreats}.`; break;
          }
          break;
        }
        case 5: {
          switch (rand(1, 4)) {
            case 1: message = `ALL ${ionthreats} ARE NOW NAMED ${ionarea}.`; break;
            case 2: message = `ALL ${ionthreats} ARE NOW NAMED ${ioncrew1}.`; break;
            case 3: message = `ALL ${ionthreats} ARE NOW NAMED ${ionspecies}.`; break;
            case 4: message = `ALL ${ionthreats} ARE NOW NAMED ${ionobjects}.`; break;
          }
          break;
        }
      }
      break;
    }
  }
  return message;
}

/** cmd_admin_add_freeform_ai_law(): an admin gives every AI a law, through an add-law-only ion storm */
addVerb({ name: "add_freeform_ai_law", label: "Add Custom AI law", category: "Fun", rights: R_ADMIN, run: async (p) => {
  const u = p.mob;
  if (!u) return;
  const input = await prompts.text(u, "What?", "Please enter anything you want the AI to do. Anything. Serious.", settings.game.maxLawLen);
  if (!input) return;
  log(LogCategory.Admin, `Admin ${p.userkey} has added a new AI law - ${input}`);
  messageAdmins(`Admin ${p.userkey} has added a new AI law - ${input}`);
  const showLog = await prompts.alert(u, "Show ion message?", "Message", ["Yes", "No"]);
  ionStorm({ ...ADD_LAW_ONLY, announceEvent: showLog === "Yes" ? ION_ANNOUNCE : ION_SILENT, ionMessage: input });
} });
