// The post_equip() procs of the outfits in modules/clothing/outfits/standard.dm, ert.dm and event.dm: ID cards named
// and given their access, radios locked to their channel or given a head's key, the mindshields, the assassin's
// briefcase and waistcoat, the psycho's blood and Santa's beard
import { world } from "../engine/world";
import type { Item } from "../engine/item";
import { Human } from "./mobs/human";
import { registerPostEquip } from "./jobs";
import { ACCESS, allStationAccess, centcomAccess, regionAccesses } from "./access";

/** get_region_accesses(7): Command */
const ACCESS_REGION_COMMAND = 7;
import { IdCard } from "./items/items";
import { Pda } from "./items/pda";
import { Radio, EncryptionKey } from "./radio";
import { FREQ_CENTCOM, FREQ_SYNDICATE } from "./communications";
import { Implant } from "./items/implants";
import { Storage } from "./items/storage";
import { Under, Accessory } from "./items/uniforms";
import { Spellbook } from "./antag/spellbook";
import { speciesHooks } from "./mobs/species";
import { fullyReplaceCharacterName } from "./mobs/naming";
import { ReagentContainer } from "./reagents/reagent_containers/reagent_container";

/** The worn ID card, named for its wearer with the given job and access (each left alone when not given) */
function nameCard(H: Human, assignment: string | null, access: number[] | null): void {
  const W = H.slots.wear_id;
  if (!(W instanceof IdCard)) return;
  if (access) W.access = access;
  if (assignment !== null) W.assignment = assignment;
  W.registeredName = H.realName;
  W.updateLabel();
}

/** The station's access and a CentCom job's on top */
function centcomCard(H: Human, job: string): void {
  nameCard(H, job, [...allStationAccess(), ...(centcomAccess(job) ?? [])]);
}

/** set_frequency() and freqlock on the worn radio */
function lockRadio(H: Human, frequency: number): void {
  const R = H.slots.ears;
  if (!(R instanceof Radio)) return;
  R.setFrequency(frequency);
  R.freqlock = true;
}

/** A PDA's owner and job, as update_label() shows them */
function namePda(pda: Item | null | undefined, owner: string, job: string): void {
  if (!(pda instanceof Pda)) return;
  pda.owner = owner;
  pda.ownjob = job;
  pda.updateLabel();
}

/** implant(H, null, 1) of a new mindshield */
function mindshield(H: Human): void {
  world.spawn<Implant>("/obj/item/implant/mindshield", H).implant(H, null, true);
}

registerPostEquip("/datum/outfit/tournament/janitor", (H, visualsOnly) => {
  if (visualsOnly) return;
  const bucket = H.held[0];
  if (bucket instanceof ReagentContainer) bucket.reagents.add("/datum/reagent/water", 70);
});

registerPostEquip("/datum/outfit/pirate", (H) => {
  if (!H.faction.includes("pirate")) H.faction.push("pirate");
  lockRadio(H, FREQ_SYNDICATE);
  nameCard(H, null, null);
});

registerPostEquip("/datum/outfit/tunnel_clown", (H, visualsOnly) => {
  if (visualsOnly) return;
  nameCard(H, "Tunnel Clown!", allStationAccess());
});

registerPostEquip("/datum/outfit/psycho", (H) => {
  // Oh yes, there will be blood...
  for (const I of H.getEquippedItems(true)) speciesHooks.addMobBlood(I, H);
  for (const I of H.held) if (I) speciesHooks.addMobBlood(I, H);
  H.updateIcon();
});

registerPostEquip("/datum/outfit/assassin", (H, visualsOnly) => {
  const U = H.slots.w_uniform;
  const waistcoat = world.spawn<Accessory>("/obj/item/clothing/accessory/waistcoat", H);
  if (U instanceof Under) U.attachAccessory(waistcoat, null);
  if (visualsOnly) return;
  // Could use a type
  const briefcase = H.held[0];
  if (briefcase instanceof Storage) {
    for (const I of [...briefcase.contents]) I.qdel();
    for (let i = 3; i >= 0; i--) briefcase.storageInsert(world.spawn<Item>("/obj/item/stack/spacecash/c1000", null), null, true, true);
    for (const path of ["/obj/item/gun/energy/kinetic_accelerator/crossbow", "/obj/item/gun/ballistic/revolver/mateba", "/obj/item/ammo_box/a357", "/obj/item/grenade/c4/x4"]) {
      briefcase.storageInsert(world.spawn<Item>(path, null), null, true, true);
    }
  }
  namePda(H.slots.belt, H.realName, "Reaper");
  nameCard(H, "Reaper", allStationAccess());
});

registerPostEquip("/datum/outfit/centcom/commander", (H, visualsOnly) => {
  if (!visualsOnly) centcomCard(H, "CentCom Commander");
});

registerPostEquip("/datum/outfit/spec_ops", (H, visualsOnly) => {
  if (visualsOnly) return;
  centcomCard(H, "Special Ops Officer");
  lockRadio(H, FREQ_CENTCOM);
});

registerPostEquip("/datum/outfit/wizard", (H, visualsOnly) => {
  if (visualsOnly) return;
  const S = H.held.find((I) => I instanceof Spellbook) as Spellbook | undefined;
  if (S) S.owner = H;
});

registerPostEquip("/datum/outfit/soviet", (H, visualsOnly) => {
  if (!visualsOnly) centcomCard(H, "Admiral");
});

registerPostEquip("/datum/outfit/mobster", (H, visualsOnly) => {
  if (!visualsOnly) nameCard(H, "Assistant", null);
});

registerPostEquip("/datum/outfit/death_commando", (H, visualsOnly) => {
  if (visualsOnly) return;
  lockRadio(H, FREQ_CENTCOM);
  // Here you go Deuryn
  mindshield(H);
  // They get full station access, and their alloted CentCom access
  centcomCard(H, "Death Commando");
});

/** /datum/outfit/ert/post_equip(): the mindshield, the CentCom channel and the named card */
function postEquipErt(H: Human, visualsOnly: boolean): void {
  if (visualsOnly) return;
  mindshield(H);
  lockRadio(H, FREQ_CENTCOM);
  nameCard(H, null, null);
}
registerPostEquip("/datum/outfit/ert", postEquipErt);

/** Each ERT member's headset gets a department head's key in place of its own */
const ERT_KEYS: ReadonlyArray<readonly [string, string]> = [
  ["/datum/outfit/ert/commander", "/obj/item/encryptionkey/heads/captain"],
  ["/datum/outfit/ert/security", "/obj/item/encryptionkey/heads/hos"],
  ["/datum/outfit/ert/medic", "/obj/item/encryptionkey/heads/cmo"],
  ["/datum/outfit/ert/engineer", "/obj/item/encryptionkey/heads/ce"],
  ["/datum/outfit/ert/chaplain", "/obj/item/encryptionkey/heads/hop"],
  ["/datum/outfit/ert/janitor", "/obj/item/encryptionkey/headset_service"],
];
for (const [outfit, key] of ERT_KEYS) {
  registerPostEquip(outfit, (H, visualsOnly) => {
    postEquipErt(H, visualsOnly);
    if (visualsOnly) return;
    const R = H.slots.ears;
    if (!(R instanceof Radio)) return;
    // the old key is left where it was, as the original's assignment does
    R.keyslot = world.spawn<EncryptionKey>(key, null);
    R.recalculateChannels();
  });
}

registerPostEquip("/datum/outfit/centcom_official", (H, visualsOnly) => {
  if (visualsOnly) return;
  namePda(H.slots.r_store, H.realName, "CentCom Official");
  nameCard(H, "CentCom Official", [...(centcomAccess("CentCom Official") ?? []), ACCESS.weapons]);
});

/**
 * The interns, from the newer /tg/station's outfits (ert.dm) and ID trims (id_trim/centcom.dm): /datum/outfit/centcom
 * post_equip()'s mindshield and the card in the wearer's name. Interns have CentCom's general and living quarters
 * access and weapons permits; the head intern adds the station's common access, everything outside Command here.
 * This version has no intern jumpsuit or beancap sprites, so they wear the CentCom officer's jumpsuit and a green cap
 */
registerPostEquip("/datum/outfit/centcom/centcom_intern", (H, visualsOnly) => {
  if (visualsOnly) return;
  mindshield(H);
  nameCard(H, "CentCom Intern", [...(centcomAccess("CentCom Intern") ?? []), ACCESS.weapons]);
});
registerPostEquip("/datum/outfit/centcom/centcom_intern/leader", (H, visualsOnly) => {
  if (visualsOnly) return;
  mindshield(H);
  const command = new Set(regionAccesses(ACCESS_REGION_COMMAND));
  const common = allStationAccess().filter((a) => !command.has(a));
  nameCard(H, "CentCom Head Intern", [...new Set([...(centcomAccess("CentCom Head Intern") ?? []), ACCESS.weapons, ...common])]);
});

registerPostEquip("/datum/outfit/santa", (H, visualsOnly) => {
  if (visualsOnly) return;
  fullyReplaceCharacterName(H, H.realName, "Santa Claus");
  if (H.mind) {
    H.mind.assignedRole = "Santa";
    H.mind.specialRole = "Santa";
  }
  H.hairStyle = "Long Hair 3";
  H.facialHairStyle = "Beard (Full)";
  H.hairColor = "#ffffff";
  H.facialHairColor = "#ffffff";
  H.updateIcon();
});
