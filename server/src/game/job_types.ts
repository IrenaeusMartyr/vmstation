// The jobs with procs of their own, from modules/jobs/job_types: their access, after_spawn() and announcements, and
// their outfits' pre_equip() and post_equip(). The chaplain's after_spawn() lives with the religion code
// (religion/religion.ts) and the mime's post_equip() with the mime's spells (mime.ts).
import { world } from "../engine/world";
import type { Mob } from "../engine/mob";
import { Item } from "../engine/item";
import { settings } from "../config";
import { ACCESS, allStationAccess } from "./access";
import { JOBS, Job, jobState, landmarks, registerJob, registerJobOutfit, registerPostEquip, runJobOutfitPost, type OutfitVars } from "./jobs";
import type { Human } from "./mobs/human";
import { Living } from "./mobs/living";
import { AI, Cyborg, makeJobSilicon } from "./mobs/silicon";
import { latejoinCoreAvailable, takeLatejoinCore } from "./silicon/aicore";
import { applyPrefName, CustomNameId, DEFAULT_CYBORG_NAME, fullyReplaceCharacterName } from "./mobs/naming";
import { minorAnnounce } from "./announce";
import { SSticker } from "./ticker";
import { isHoliday } from "./holidays";
import { newArt } from "./combat/martial";
import { Cigarette } from "./items/gear";
import { getDNA, hasDNA } from "./genetics/dna";
import { equipInOneOfSlots, SLOT_IN_BACKPACK } from "./items/storage";
import { IdCard } from "./items/items";
import { Accessory, Under } from "./items/uniforms";
import { subtypesOf } from "../engine/typetree";
import { namesFile } from "./strings";
import { SecurityDepartment, type Player } from "../net/player";
import { pick, pickNTake, prob } from "./util";

// ---- command ----

/** /datum/job/captain: every station access, and the crew told the captain is on deck */
class CaptainJob extends Job {
  override getAccess(): number[] {
    return allStationAccess();
  }
  override announce(H: Mob): void {
    super.announce(H);
    SSticker.onRoundstart(() => minorAnnounce(`Captain ${H.realName} on deck!`));
  }
}
registerJob("/datum/job/captain", CaptainJob);

/** /datum/outfit/job/hop/pre_equip(): Ian's birthday shirt on Ian's birthday */
registerJobOutfit("/datum/outfit/job/hop", {
  pre: (_H, v) => {
    if (isHoliday("Ian's Birthday")) v.undershirt = "/datum/sprite_accessory/undershirt/ian";
  },
});

// ---- civilian ----

/** /datum/job/assistant: maintenance access when the config gives it, or when access isn't minimal */
class AssistantJob extends Job {
  override getAccess(): number[] {
    const L = super.getAccess();
    if ((settings.game.assistantsHaveMaintAccess || !jobState.minimalAccess) && !L.includes(ACCESS.maint_tunnels)) L.push(ACCESS.maint_tunnels);
    return L;
  }
}
registerJob("/datum/job/assistant", AssistantJob);

/** /datum/outfit/job/assistant/pre_equip(): grey, or a random colour */
registerJobOutfit("/datum/outfit/job/assistant", {
  pre: (_H, v) => {
    v.uniform = settings.game.greyAssistants ? "/obj/item/clothing/under/color/grey" : "/obj/item/clothing/under/color/random";
  },
});

/** /datum/job/clown: the clown name from their preferences */
class ClownJob extends Job {
  override afterSpawn(H: Mob, M: Player | null, latejoin: boolean): void {
    super.afterSpawn(H, M, latejoin);
    applyPrefName(H, CustomNameId.Clown, M);
  }
}
registerJob("/datum/job/clown", ClownJob);

/** /datum/outfit/job/clown/post_equip(): a clown name, and clumsiness mutadone can't cure */
registerJobOutfit("/datum/outfit/job/clown", {
  post: (H, _v, visualsOnly) => {
    if (visualsOnly) return;
    // Rename the mob after they're equipped so their ID gets updated properly
    fullyReplaceCharacterName(H, H.realName, pick(namesFile("clown")));
    if (!hasDNA(H)) return;
    const dna = getDNA(H);
    dna.addMutation("/datum/mutation/human/clumsy");
    for (const M of dna.mutations) if (M.type === "/datum/mutation/human/clumsy") M.mutadoneProof = true;
  },
});

/** /datum/job/mime: the mime name from their preferences */
class MimeJob extends Job {
  override afterSpawn(H: Mob, M: Player | null, _latejoin: boolean): void {
    applyPrefName(H, CustomNameId.Mime, M);
  }
}
registerJob("/datum/job/mime", MimeJob);

/** /datum/job/cook: the second cook on shift wears the apron and the soft cap */
class CookJob extends Job {
  cooks = 0;
  override resetRound(): void {
    super.resetRound();
    this.cooks = 0;
  }
}
registerJob("/datum/job/cook", CookJob);
registerJobOutfit("/datum/outfit/job/cook", {
  pre: (_H, v, visualsOnly) => {
    const J = jobOfType<CookJob>(v);
    if (!J) return;
    if (J.cooks > 0) {
      v.suit = "/obj/item/clothing/suit/apron/chef";
      v.head = "/obj/item/clothing/head/soft/mime";
    }
    if (!visualsOnly) J.cooks++;
  },
  post: (H, _v, visualsOnly) => {
    if (visualsOnly) return;
    // A box of ingredients, and Close Quarters Cooking
    const box = world.spawn<Item>(pick(subtypesOf("/obj/item/storage/box/ingredients")), null);
    equipInOneOfSlots(H, box, [["backpack", SLOT_IN_BACKPACK]]);
    newArt("under_siege")?.teach(H);
  },
});

/** /datum/job/lawyer: the second lawyer on shift wears purple */
class LawyerJob extends Job {
  lawyers = 0;
  override resetRound(): void {
    super.resetRound();
    this.lawyers = 0;
  }
}
registerJob("/datum/job/lawyer", LawyerJob);
registerJobOutfit("/datum/outfit/job/lawyer", {
  pre: (_H, v, visualsOnly) => {
    if (visualsOnly) return;
    const J = jobOfType<LawyerJob>(v);
    if (!J) return;
    J.lawyers++;
    if (J.lawyers > 1) {
      v.uniform = "/obj/item/clothing/under/rank/civilian/lawyer/purpsuit";
      v.suit = "/obj/item/clothing/suit/toggle/lawyer/purple";
    }
  },
});

/** /datum/outfit/job/curator/post_equip(): every language there is */
registerJobOutfit("/datum/outfit/job/curator", {
  post: (H, _v, visualsOnly) => {
    if (visualsOnly) return;
    H.grantAllLanguages(true);
  },
});

// ---- science, supply ----

/** /datum/outfit/job/scientist/pre_equip(): the rare horrible tie */
registerJobOutfit("/datum/outfit/job/scientist", {
  pre: (_H, v) => {
    if (prob(0.4)) v.neck = "/obj/item/clothing/neck/tie/horrible";
  },
});

/** /datum/outfit/job/miner/equipped/post_equip(): the explorer suit's hood up */
registerPostEquip("/datum/outfit/job/miner/equipped", (H, visualsOnly, outfit) => {
  runJobOutfitPost(H, visualsOnly, outfit);
  if (visualsOnly) return;
  const S = H.slots.wear_suit as (Item & { toggleHood?(): void }) | null;
  if (S?.isType("/obj/item/clothing/suit/hooded")) S.toggleHood?.();
});

// ---- security ----

/** /datum/outfit/job/detective/post_equip(): the cigarette's lit */
registerJobOutfit("/datum/outfit/job/detective", {
  post: (H) => {
    const cig = H.slots.wear_mask;
    // Some species specific changes can mess this up (plasmamen)
    if (cig instanceof Cigarette) cig.light(null);
  },
});

/** /datum/job/warden: security maintenance access by config */
class WardenJob extends Job {
  override getAccess(): number[] {
    return [...new Set([...super.getAccess(), ...this.checkConfigForSecMaint()])];
  }
}
registerJob("/datum/job/warden", WardenJob);

/** What a department posting comes with: the headset, the armband, the extra access, the checkpoint */
const DEPARTMENT_POSTINGS: Readonly<Record<string, { ears: string; access: number[]; destination: string; spawnPoint: string; accessory: string }>> = {
  [SecurityDepartment.Supply]: {
    ears: "/obj/item/radio/headset/headset_sec/alt/department/supply",
    access: [ACCESS.mailsorting, ACCESS.mining, ACCESS.mining_station, ACCESS.cargo],
    destination: "/area/security/checkpoint/supply",
    spawnPoint: "/obj/effect/landmark/start/depsec/supply",
    accessory: "/obj/item/clothing/accessory/armband/cargo",
  },
  [SecurityDepartment.Engineering]: {
    ears: "/obj/item/radio/headset/headset_sec/alt/department/engi",
    access: [ACCESS.construction, ACCESS.engine, ACCESS.atmospherics],
    destination: "/area/security/checkpoint/engineering",
    spawnPoint: "/obj/effect/landmark/start/depsec/engineering",
    accessory: "/obj/item/clothing/accessory/armband/engine",
  },
  [SecurityDepartment.Medical]: {
    ears: "/obj/item/radio/headset/headset_sec/alt/department/med",
    access: [ACCESS.medical, ACCESS.morgue, ACCESS.surgery, ACCESS.cloning],
    destination: "/area/security/checkpoint/medical",
    spawnPoint: "/obj/effect/landmark/start/depsec/medical",
    accessory: "/obj/item/clothing/accessory/armband/medblue",
  },
  [SecurityDepartment.Science]: {
    ears: "/obj/item/radio/headset/headset_sec/alt/department/sci",
    access: [ACCESS.research, ACCESS.tox],
    destination: "/area/security/checkpoint/science",
    spawnPoint: "/obj/effect/landmark/start/depsec/science",
    accessory: "/obj/item/clothing/accessory/armband/science",
  },
};

/** /datum/job/officer: a department of their own while any are free */
class OfficerJob extends Job {
  /** GLOB.available_depts: the departments still without an officer this round */
  private readonly availableDepts: SecurityDepartment[] = [];
  constructor(path: string) {
    super(path);
    this.resetRound();
  }
  override resetRound(): void {
    super.resetRound();
    this.availableDepts.splice(0, this.availableDepts.length, SecurityDepartment.Engineering, SecurityDepartment.Medical, SecurityDepartment.Science, SecurityDepartment.Supply);
  }
  override getAccess(): number[] {
    return [...new Set([...super.getAccess(), ...this.checkConfigForSecMaint()])];
  }
  override afterSpawn(H: Mob, M: Player | null, latejoin: boolean): void {
    super.afterSpawn(H, M, latejoin);
    // Assign department security
    let department: SecurityDepartment | null = null;
    if (M) {
      department = M.prefs.preferedSecurityDepartment ?? SecurityDepartment.Random;
      if (!this.availableDepts.length || department === SecurityDepartment.None) return;
      if (this.availableDepts.includes(department)) this.availableDepts.splice(this.availableDepts.indexOf(department), 1);
      else department = pickNTake(this.availableDepts) ?? null;
    }
    const posting = department ? DEPARTMENT_POSTINGS[department] : null;
    if (posting && H instanceof Living) {
      const human = H as Human;
      const U = human.slots.w_uniform;
      const armband = world.spawn<Item>(posting.accessory, null);
      if (!(U instanceof Under && armband instanceof Accessory && U.attachAccessory(armband, null, false))) armband.qdel();
      human.slots.ears?.qdel();
      const ears = world.spawn<Item>(posting.ears, null);
      if (!human.equipToSlot(ears, "ears", true)) ears.qdel();
      const W = human.slots.wear_id;
      if (W instanceof IdCard) W.access = [...new Set([...W.access, ...posting.access])];
      if (!settings.game.secStartBrig) {
        const spawnPoint = landmarks(posting.spawnPoint)[0]?.getTurf();
        if (spawnPoint) H.forceMove(spawnPoint);
        else {
          const turfs = [...world.areas.values()].filter((A) => A.isType(posting.destination)).flatMap((A) => A.turfs);
          for (let safety = 0; safety < 25 && turfs.length; safety++) {
            const T = pick(turfs);
            if (!T.isBlocked()) {
              H.forceMove(T);
              break;
            }
          }
        }
      }
    }
    if (department) M?.toChat(`<b>You have been assigned to ${department}!</b>`);
    else M?.toChat("<b>You have not been assigned to any department. Patrol the halls and help where needed.</b>");
  }
}
registerJob("/datum/job/officer", OfficerJob);

// ---- silicons ----

/** /datum/job/ai: downloaded into a networked core when joining late */
class AIJob extends Job {
  override equip(H: Human, _visualsOnly = false, _announce = true, latejoin = false, _outfitOverride: string | null = null, p: Player | null = null): Mob {
    return makeJobSilicon(H, this.title, latejoin, p);
  }
  override afterSpawn(H: Mob, M: Player | null, latejoin: boolean): void {
    super.afterSpawn(H, M, latejoin);
    if (!(H instanceof AI)) return;
    if (latejoin) takeLatejoinCore(H);
    applyPrefName(H, CustomNameId.AI, M);
    // We may have been created after our borg
    if (!SSticker.setupDone) for (const R of world.instancesOf(Cyborg)) if (!R.connectedAi) R.tryConnectToAi();
    if (latejoin) this.announce(H);
  }
  override overrideLatejoinSpawn(): boolean {
    return true;
  }
  override specialCheckLatejoin(): boolean {
    return latejoinCoreAvailable();
  }
  override announce(AI_: Mob): void {
    super.announce(AI_);
    const T = AI_.getTurf();
    SSticker.onRoundstart(() => minorAnnounce(`${AI_.name} has been downloaded to an empty bluespace-networked AI core at ${T ? `${T.area.name} (${T.x}, ${T.y}, ${T.z})` : "nullspace"}.`));
  }
}
registerJob("/datum/job/ai", AIJob);

/** /datum/job/cyborg: the human is borged on the spot */
class CyborgJob extends Job {
  override equip(H: Human, _visualsOnly = false, _announce = true, latejoin = false, _outfitOverride: string | null = null, p: Player | null = null): Mob {
    return makeJobSilicon(H, this.title, latejoin, p);
  }
  override afterSpawn(R: Mob, M: Player | null): void {
    if (!(R instanceof Cyborg)) return;
    // updatename(): their preferred cyborg name, unless they kept the default
    const custom = M?.prefs.customNames?.[CustomNameId.Cyborg];
    if (!R.customName && custom && custom !== DEFAULT_CYBORG_NAME && applyPrefName(R, CustomNameId.Cyborg, M)) {
      if (R.builtInCamera) R.builtInCamera.cTag = R.realName;
    } else R.updateName();
    (R as Mob & { gender?: string }).gender = "neuter";
  }
  override radioHelpMessage(M: Mob): void {
    M.toChat("<b>Prefix your message with :b to speak with other cyborgs and AI.</b>");
  }
}
registerJob("/datum/job/cyborg", CyborgJob);

/** SSjob.GetJobType(jobtype): the job an outfit is for */
function jobOfType<T extends Job>(v: OutfitVars): T | null {
  const path = (v.jobtype as { $type?: string } | string | null) ?? null;
  const p = typeof path === "string" ? path : path?.$type;
  for (const J of JOBS.values()) if (J.path === p) return J as T;
  return null;
}
